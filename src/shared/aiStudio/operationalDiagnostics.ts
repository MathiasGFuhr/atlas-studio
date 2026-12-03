import crypto from 'node:crypto'

export type OperationalStageKind =
  | 'music_analysis'
  | 'creative_direction'
  | 'art_direction'
  | 'references'
  | 'storyboard'
  | 'frames'
  | 'broll'
  | 'performances'
  | 'qc'
  | 'editing'
  | 'export'
  | 'storage'
  | 'queue'
  | 'runtime'

export type OperationalServiceKind =
  | 'google_flow'
  | 'flowpilot'
  | 'comfyui_runpod'
  | 'visual_qc'
  | 'ffmpeg'
  | 'sqlite'
  | 'storage'
  | 'antigravity_internal'
  | 'orchestrator'

export type OperationalFailureDomain =
  | 'infrastructure'
  | 'provider_transient'
  | 'provider_quota_or_auth'
  | 'storage'
  | 'artistic_qc'
  | 'validation'

export type OperationalOccurrenceStatus =
  | 'auto_recovering'
  | 'resolved'
  | 'action_required'

export interface OperationalDiagnosticRecord {
  id: string
  timestamp: string
  runId: string
  projectId: string | null
  projectName: string | null
  stage: OperationalStageKind
  service: OperationalServiceKind
  sceneNumber: number | null
  sceneId: string | null
  jobId: string | null
  failureDomain: OperationalFailureDomain
  code: string
  provedOrProbableCause: string
  recoverable: boolean
  nextRetryAt: string | null
  automaticActionTaken: string
  needsHumanIntervention: boolean
  recommendedHumanAction: string | null
  rawErrorExcerpt: string | null
  /** Estado atual desta ocorrência no ciclo de vida da produção (sem nunca apagar o histórico). */
  occurrenceStatus?: OperationalOccurrenceStatus
  /** Timestamp em que a ocorrência foi superada/resolvida, quando aplicável. */
  resolvedAt?: string | null
  /** Nota objetiva explicando por que a ocorrência foi classificada como resolvida ou em recuperação. */
  resolutionNote?: string | null
  /** True quando se trata de proteção preventiva contra cobrança/custo inesperado no provedor. */
  isUnexpectedCostAlert?: boolean
}

export interface ClassifyOperationalFailureInput {
  runId: string
  projectId?: string | null
  projectName?: string | null
  stage: OperationalStageKind
  serviceHint?: OperationalServiceKind
  sceneNumber?: number | null
  sceneId?: string | null
  jobId?: string | null
  errorMessage: string
  errorCode?: string | null
  timestamp?: string | null
  nextRetryAt?: string | null
  automaticActionTaken?: string | null
  isArtisticQcRejection?: boolean
}

/**
 * Classifica qualquer falha operacional do Atlas em um diagnóstico estruturado e acionável (Seção 9):
 * - Nunca apresenta falha de infraestrutura como reprovação artística do QC.
 * - Nunca retorna mensagem genérica sem causa comprovada/provável, recuperabilidade e próxima ação.
 * - Correlaciona produção (`runId`), etapa, serviço, cena e job.
 */
export function classifyOperationalFailure(
  input: ClassifyOperationalFailureInput,
): OperationalDiagnosticRecord {
  const raw = String(input.errorMessage ?? '').trim()
  const codeRaw = String(input.errorCode ?? '').trim()
  const hay = `${codeRaw} ${raw}`.toLowerCase()
  const nowIso = input.timestamp?.trim() || new Date().toISOString()

  const build = (partial: Omit<
    OperationalDiagnosticRecord,
    'id' | 'timestamp' | 'runId' | 'projectId' | 'projectName' | 'stage' | 'sceneNumber' | 'sceneId' | 'jobId' | 'nextRetryAt' | 'rawErrorExcerpt'
  >): OperationalDiagnosticRecord => ({
    id: crypto.randomUUID(),
    timestamp: nowIso,
    runId: input.runId,
    projectId: input.projectId ?? null,
    projectName: input.projectName ?? null,
    stage: input.stage,
    sceneNumber: input.sceneNumber ?? null,
    sceneId: input.sceneId ?? null,
    jobId: input.jobId ?? null,
    nextRetryAt: input.nextRetryAt ?? null,
    rawErrorExcerpt: raw ? raw.slice(0, 320) : null,
    ...partial,
  })

  // 1. Falha de espaço em disco / armazenamento (infraestrutura local)
  if (
    input.stage === 'storage' ||
    /\b(enospc|no space left|disk full|storage_insufficient)\b|espa[cç]o\s+(em\s+disco|cr[ií]tico|baixo|insuficiente)/i.test(
      hay,
    )
  ) {
    return build({
      service: 'storage',
      failureDomain: 'storage',
      code: 'STORAGE_INSUFFICIENT_SPACE',
      provedOrProbableCause: 'Espaço livre insuficiente no volume de armazenamento da produção.',
      recoverable: false,
      automaticActionTaken: input.automaticActionTaken || 'Operação bloqueada preventivamente para evitar corrupção de arquivos ou banco.',
      needsHumanIntervention: true,
      recommendedHumanAction: 'Liberar espaço no disco C: ou escolher outro volume saudável nas configurações de armazenamento (sem apagar mídias automaticamente).',
    })
  }

  // 2. Sessão Google Flow / FlowPilot ocupada
  if (/\b(flow_session_busy|session_busy|sessao ocupada|sessão ocupada|another job is running)\b/.test(hay)) {
    return build({
      service: 'flowpilot',
      failureDomain: 'provider_transient',
      code: 'FLOW_SESSION_BUSY',
      provedOrProbableCause: 'A sessão única do Google Flow / FlowPilot está ocupada processando outro envio ou renderização.',
      recoverable: true,
      automaticActionTaken: input.automaticActionTaken || 'Reagendado automaticamente na fila do FlowDispatchGovernor com backoff adaptativo sem consumir tentativa artística.',
      needsHumanIntervention: false,
      recommendedHumanAction: null,
    })
  }

  // 3. Rate limit / cota temporária
  if (/\b(429|rate[ _-]?limit|too many requests|quota|limite temporario|limite temporário)\b/.test(hay)) {
    return build({
      service: input.serviceHint ?? 'google_flow',
      failureDomain: 'provider_transient',
      code: 'PROVIDER_RATE_LIMITED',
      provedOrProbableCause: 'O provedor aplicou limitação temporária de taxa (HTTP 429 / rate limit).',
      recoverable: true,
      automaticActionTaken: input.automaticActionTaken || 'Capacidade do governador reduzida temporariamente com cooldown automático antes da nova tentativa.',
      needsHumanIntervention: false,
      recommendedHumanAction: null,
    })
  }

  // 4. Isolamento de projeto violado
  if (/\b(flow_project_mismatch|workspace remoto|projeto remoto incorreto)\b/.test(hay)) {
    return build({
      service: 'google_flow',
      failureDomain: 'infrastructure',
      code: 'FLOW_PROJECT_MISMATCH',
      provedOrProbableCause: 'O projeto remoto aberto no Google Flow não corresponde ao workspace vinculado a esta produção.',
      recoverable: true,
      automaticActionTaken: input.automaticActionTaken || 'Envio abortado preventivamente para impedir contaminação entre artistas; reconciliação de vínculo necessária.',
      needsHumanIntervention: true,
      recommendedHumanAction: 'Verificar no FlowPilot o projeto vinculado a esta produção e revalidar a associação antes de retomar.',
    })
  }

  // 5. Falha de download (mídia já gerada remotamente — não reenviar POST /jobs!)
  if (/\b(flow_download_failed|download_failed|falha no download|erro ao baixar)\b/.test(hay)) {
    return build({
      service: 'flowpilot',
      failureDomain: 'provider_transient',
      code: 'FLOW_DOWNLOAD_FAILED',
      provedOrProbableCause: 'A geração remota concluiu, mas a transferência local do arquivo falhou temporariamente.',
      recoverable: true,
      automaticActionTaken: input.automaticActionTaken || 'Rebaixamento direto da mídia remota agendado sem criar novo job duplicado.',
      needsHumanIntervention: false,
      recommendedHumanAction: null,
    })
  }

  // 6. Resultado remoto incerto / timeout de rede / polling preservado para reconciliação automática
  if (
    /\b(remote_result_uncertain|flow_remote_result_uncertain|flow_poll_timeout|flow_video_poll_timeout|flowpilot_poll_timeout|poll_timeout|generation_timeout|submit_transport_timeout|transport_timeout_reconcile_first|flow_transport_error|econnrefused|econnreset|etimedout|fetch failed|502|503|504|timeout|socket hang up|flowpilot_start_failed)\b|tempo\s+limite(?:\s*\([^)]*\))?\s+atingido|excedeu\s+o\s+tempo\s+limite|preservado\s+para\s+reconcilia[cç][aã]o\s+autom[aá]tica/i.test(
      hay,
    )
  ) {
    const isRunpod = /\b(runpod|comfy|pod|cuda|ltx)\b/.test(hay) || input.serviceHint === 'comfyui_runpod'
    return build({
      service: isRunpod ? 'comfyui_runpod' : input.serviceHint ?? 'flowpilot',
      failureDomain: 'provider_transient',
      code: isRunpod ? 'COMFY_TRANSIENT_CONNECTION' : 'FLOW_TRANSIENT_CONNECTION',
      provedOrProbableCause: isRunpod
        ? 'Instabilidade temporária de conexão/proxy (502/503/timeout) com o Pod ComfyUI na RunPod.'
        : 'Falha temporária de conexão ou timeout na comunicação com o FlowPilot/Google Flow.',
      recoverable: true,
      automaticActionTaken: input.automaticActionTaken || 'Reconciliação remota obrigatória agendada antes de qualquer reenvio para evitar duplicações.',
      needsHumanIntervention: false,
      recommendedHumanAction: null,
    })
  }

  // 7. Falha do avaliador de QC (INFRAESTRUTURA — JAMAIS reprovação artística!)
  if (/\b(evaluator_failed|evaluatorfailure|qc_evaluator|avaliador.*indispon|antigravity.*offline|antigravity.*nao.*conectado)\b/.test(hay)) {
    return build({
      service: 'visual_qc',
      failureDomain: 'infrastructure',
      code: 'QC_EVALUATOR_INFRASTRUCTURE_FAILURE',
      provedOrProbableCause: 'O serviço interno de avaliação de QC ficou temporariamente indisponível — a mídia gerada NÃO foi reprovada artisticamente.',
      recoverable: true,
      automaticActionTaken: input.automaticActionTaken || 'Mídia preservada sem consumir tentativa artística; reavaliação do mesmo arquivo agendada.',
      needsHumanIntervention: false,
      recommendedHumanAction: null,
    })
  }

  // 7a. Proteção de orçamento RunPod (GPU USD — preservada intacta pela simplificação do Google Flow)
  if (/\b(budget_limit_reached|budget_authorization_required)\b/i.test(hay)) {
    const isLimitReached = /\bbudget_limit_reached\b/i.test(hay)
    return build({
      service: 'comfyui_runpod',
      failureDomain: 'provider_quota_or_auth',
      code: isLimitReached ? 'BUDGET_LIMIT_REACHED' : 'BUDGET_AUTHORIZATION_REQUIRED',
      provedOrProbableCause: isLimitReached
        ? 'Proteção de orçamento RunPod ativada: o custo projetado de GPU ultrapassaria o limite USD autorizado para esta produção.'
        : 'Autorização de orçamento USD do RunPod necessária antes de iniciar renderização paga de performances em GPU.',
      recoverable: true,
      automaticActionTaken:
        input.automaticActionTaken ||
        'Execução de GPU pausada preventivamente antes de ultrapassar o orçamento USD autorizado; mídias já concluídas foram preservadas.',
      needsHumanIntervention: true,
      recommendedHumanAction:
        'Abra a produção para revisar ou ampliar o orçamento USD autorizado do RunPod antes de continuar.',
      isUnexpectedCostAlert: true,
    })
  }

  // 7b. Impedimento financeiro real reportado pelo próprio Google Flow (saldo insuficiente / benefício esgotado / limite de uso)
  if (
    /\b(flow_insufficient_credits|flow_plan_benefit_exhausted|insufficient_provider_balance|provider_flow_balance_insufficient)\b/i.test(
      hay,
    )
  ) {
    const isBenefitExhausted = /\bflow_plan_benefit_exhausted\b/i.test(hay)
    return build({
      service: 'google_flow',
      failureDomain: 'provider_quota_or_auth',
      code: isBenefitExhausted ? 'FLOW_PLAN_BENEFIT_EXHAUSTED' : 'FLOW_INSUFFICIENT_CREDITS',
      provedOrProbableCause: isBenefitExhausted
        ? 'O Google Flow informou que o benefício do plano para esta modalidade se esgotou na conta conectada.'
        : 'O Google Flow informou saldo insuficiente de créditos na conta conectada para concluir esta geração.',
      recoverable: true,
      automaticActionTaken:
        input.automaticActionTaken ||
        'Apenas a faixa afetada foi pausada com segurança; tarefas independentes seguem em execução e nenhuma troca silenciosa de modelo foi feita.',
      needsHumanIntervention: true,
      recommendedHumanAction:
        'Escolha outro modelo disponível nas configurações da produção ou adicione créditos à conta Google Flow antes de retomar.',
      isUnexpectedCostAlert: false,
    })
  }

  if (/\bflow_quota_or_limit_reached\b/i.test(hay)) {
    return build({
      service: 'google_flow',
      failureDomain: 'provider_quota_or_auth',
      code: 'FLOW_QUOTA_OR_LIMIT_REACHED',
      provedOrProbableCause:
        'O Google Flow atingiu um limite temporário de uso nesta conta.',
      recoverable: true,
      automaticActionTaken:
        input.automaticActionTaken ||
        'Aguardando liberação segura do limite de uso para retomar automaticamente sem duplicar gerações.',
      needsHumanIntervention: false,
      recommendedHumanAction: null,
      isUnexpectedCostAlert: false,
    })
  }

  // 7c. Registro histórico legado de bloqueio financeiro artificial anterior (não bloqueia mais o Google Flow)
  if (
    /\b(free_modality_became_paid|free_modality_unavailable|cost_guard_free_became_paid|unexpected_cost)\b|passou\s+a\s+cobrar|custo\s+inesperado|modalidade\s+gratuita.*cobran/i.test(
      hay,
    )
  ) {
    const isUnavailable = /\bfree_modality_unavailable\b/i.test(hay)
    return build({
      service: input.serviceHint ?? 'google_flow',
      failureDomain: 'provider_quota_or_auth',
      code: isUnavailable ? 'FREE_MODALITY_UNAVAILABLE' : 'FREE_MODALITY_BECAME_PAID',
      provedOrProbableCause: isUnavailable
        ? 'Registro histórico de indisponibilidade de modalidade gratuita no Google Flow.'
        : 'Registro histórico de variação de cobrança detectada em versão anterior da integração Google Flow.',
      recoverable: true,
      automaticActionTaken:
        input.automaticActionTaken ||
        'Ocorrência preservada apenas no histórico; a política simplificada permite seguir conforme os modelos escolhidos pelo usuário.',
      needsHumanIntervention: false,
      recommendedHumanAction: null,
      isUnexpectedCostAlert: false,
    })
  }

  // 8. Autenticação / autorização / créditos
  if (/\b(unauthorized|401|403|not authenticated|hf_token|paid_gpu_authorization_required|creditos insuficientes|créditos insuficientes)\b/.test(hay)) {
    const isGpu = /\b(gpu|runpod|hf_token|pod)\b/.test(hay) || input.serviceHint === 'comfyui_runpod'
    return build({
      service: isGpu ? 'comfyui_runpod' : input.serviceHint ?? 'google_flow',
      failureDomain: 'provider_quota_or_auth',
      code: 'PROVIDER_AUTH_OR_APPROVAL_REQUIRED',
      provedOrProbableCause: isGpu
        ? 'Credencial (RunPod/HF_TOKEN) ausente ou autorização explícita de GPU paga ainda pendente.'
        : 'Sessão autenticada expirada ou credencial/autorização necessária no provedor.',
      recoverable: false,
      automaticActionTaken: input.automaticActionTaken || 'Execução pausada em estado seguro sem gerar custos nem descartar progresso.',
      needsHumanIntervention: true,
      recommendedHumanAction: isGpu
        ? 'Revisar autorização de GPU paga e credenciais RunPod/Hugging Face nas Configurações.'
        : 'Reconectar a sessão do provedor e retomar a fila.',
    })
  }

  // 9. Reprovação artística ou técnica explícita do QC (regeneração automática controlada)
  if (
    input.isArtisticQcRejection ||
    /\b(reprovad[oa] pelo qc|likeness|identidade divergente|descaracterizad|qc_rejected|performance_qc_rejected)\b|qc\s+t[eé]cnico\s+reprovou/i.test(
      hay,
    )
  ) {
    return build({
      service: 'visual_qc',
      failureDomain: 'artistic_qc',
      code: /performance_qc_rejected|qc\s+t[eé]cnico\s+reprovou/i.test(hay)
        ? 'PERFORMANCE_QC_REJECTED'
        : 'ARTISTIC_QC_REJECTION',
      provedOrProbableCause: `Reprovação de qualidade verificada pelo QC: ${raw.slice(0, 180)}`,
      recoverable: true,
      automaticActionTaken: input.automaticActionTaken || 'Prompt/ingredientes ajustados conforme motivo do QC para regenerar somente o item afetado.',
      needsHumanIntervention: false,
      recommendedHumanAction: null,
    })
  }

  // 9b. Reconciliação limpa sem cobrança (confirmado inexistente no Google Flow -> reenvio seguro automático)
  if (
    /\b(flow_remote_job_confirmed_not_found|reconciled_interrupted_job_no_media)\b|confirmado\s+inexistente\s+no\s+google\s+flow|reserva\s+liberada.*reenvio\s+seguro/i.test(
      hay,
    )
  ) {
    return build({
      service: 'google_flow',
      failureDomain: 'provider_transient',
      code: 'FLOW_REMOTE_JOB_CONFIRMED_NOT_FOUND',
      provedOrProbableCause: 'Reconciliação remota confirmou que o job não existe no Google Flow e liberou a reserva com 0 créditos.',
      recoverable: true,
      automaticActionTaken: input.automaticActionTaken || 'Reenvio automático seguro liberado sem duplicação nem cobrança.',
      needsHumanIntervention: false,
      recommendedHumanAction: null,
    })
  }

  // 9c. Colisão interna de retry no ledger de custos (corrigida e auto-recuperável)
  if (/unique\s+constraint\s+failed:\s*ai_studio_cost_ledger/i.test(hay)) {
    return build({
      service: 'sqlite',
      failureDomain: 'infrastructure',
      code: 'LEDGER_RETRY_RECOVERED',
      provedOrProbableCause: 'Colisão interna de reenvio no ledger local já protegida por idempotência automática.',
      recoverable: true,
      automaticActionTaken: input.automaticActionTaken || 'Reserva idempotente reconciliada automaticamente sem duplicar custos.',
      needsHumanIntervention: false,
      recommendedHumanAction: null,
    })
  }

  // 9d. Instabilidades transitórias de Pod RunPod / ComfyUI (404 após reinício, host sem GPU livre, timeout de boot)
  if (
    /respondeu\s+404|404\s+em\s+\/upload|host\s+sem\s+capacidade|n[aã]o\s+h[aá]\s+gpu\s+livre|disponibilidade\s+no\s+cat[aá]logo\s+runpod|n[aã]o\s+ficou\s+pronto\s+dentro\s+do\s+prazo|\bcomfy_lipsync_failed\b/i.test(
      hay,
    )
  ) {
    return build({
      service: 'comfyui_runpod',
      failureDomain: 'provider_transient',
      code: codeRaw || 'COMFY_TRANSIENT_POD_RECOVERY',
      provedOrProbableCause:
        raw.slice(0, 220) || 'Instabilidade temporária do Pod GPU RunPod/ComfyUI durante a renderização.',
      recoverable: true,
      automaticActionTaken:
        input.automaticActionTaken ||
        'Sessão GPU invalidada automaticamente e reconexão em novo Pod saudável agendada sem perder progresso.',
      needsHumanIntervention: false,
      recommendedHumanAction: null,
    })
  }

  // 9e. Glitches transitórios do Google Flow / FlowPilot (Internal error, popovers de UI, aborto de operação, anexo temporário)
  if (
    /\b(flow_generation_failed|flow_video_generation_failed|flow_remote_job_failed|flow_ingredients_attachment_failed)\b|internal\s+error|settings\s+popover\s+did\s+not\s+open|add\s+media\s+dialog\s+did\s+not\s+open|flow\s+does\s+not\s+offer\s+(?:mode|ratio|outputs|aspect|count)\b|this\s+operation\s+was\s+aborted/i.test(
      hay,
    )
  ) {
    return build({
      service: 'google_flow',
      failureDomain: 'provider_transient',
      code: codeRaw || 'FLOW_TRANSIENT_GENERATION_ERROR',
      provedOrProbableCause:
        raw.slice(0, 220) || 'Erro interno temporário da interface/servidor do Google Flow.',
      recoverable: true,
      automaticActionTaken:
        input.automaticActionTaken ||
        'Nova tentativa automática agendada com backoff adaptativo sem perder mídias já aprovadas.',
      needsHumanIntervention: false,
      recommendedHumanAction: null,
    })
  }

  // 10. Erro FFmpeg / mídia corrompida
  if (/\b(ffmpeg|ffprobe|moov atom|invalid data found|codec|corrompid)\b/.test(hay) || input.serviceHint === 'ffmpeg') {
    return build({
      service: 'ffmpeg',
      failureDomain: 'infrastructure',
      code: 'MEDIA_FFMPEG_PROCESSING_ERROR',
      provedOrProbableCause: `Falha de processamento/leitura audiovisual pelo FFmpeg: ${raw.slice(0, 180)}`,
      recoverable: true,
      automaticActionTaken: input.automaticActionTaken || 'Mídia sinalizada para verificação/regeneração pontual sem alterar o áudio master.',
      needsHumanIntervention: true,
      recommendedHumanAction: 'Inspecionar o arquivo de cena citado e regenerar apenas a cena afetada.',
    })
  }

  // 11. Validação estrutural (versão LTX inválida, cena sem frame, etc.)
  return build({
    service: input.serviceHint ?? 'orchestrator',
    failureDomain: 'validation',
    code: codeRaw || 'OPERATIONAL_VALIDATION_ERROR',
    provedOrProbableCause: raw || `Falha operacional registrada na etapa "${input.stage}".`,
    recoverable: false,
    automaticActionTaken: input.automaticActionTaken || 'Estado da produção preservado em checkpoint seguro sem perda de mídias.',
    needsHumanIntervention: true,
    recommendedHumanAction: 'Revisar o detalhe técnico correlacionado abaixo antes de retomar a etapa.',
  })
}

export class OperationalDiagnosticsRegistry {
  private readonly records: OperationalDiagnosticRecord[] = []

  constructor(private readonly maxRecords = 250) {}

  recordFailure(input: ClassifyOperationalFailureInput): OperationalDiagnosticRecord {
    const rec = classifyOperationalFailure(input)
    this.records.unshift(rec)
    if (this.records.length > this.maxRecords) {
      this.records.length = this.maxRecords
    }
    return rec
  }

  list(filter: { runId?: string; sceneId?: string; jobId?: string; limit?: number } = {}): OperationalDiagnosticRecord[] {
    let out = this.records
    if (filter.runId) out = out.filter((r) => r.runId === filter.runId)
    if (filter.sceneId) out = out.filter((r) => r.sceneId === filter.sceneId)
    if (filter.jobId) out = out.filter((r) => r.jobId === filter.jobId)
    return out.slice(0, Math.max(1, Math.min(200, filter.limit ?? 50)))
  }

  clearForTests(): void {
    this.records.length = 0
  }
}

export const sharedOperationalDiagnostics = new OperationalDiagnosticsRegistry()
