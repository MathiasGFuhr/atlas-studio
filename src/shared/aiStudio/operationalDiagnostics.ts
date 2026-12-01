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
  const nowIso = new Date().toISOString()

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

  // 6. Resultado remoto incerto / timeout de rede
  if (/\b(remote_result_uncertain|econnrefused|econnreset|etimedout|fetch failed|502|503|504|timeout|socket hang up|flowpilot_start_failed)\b/.test(hay)) {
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

  // 9. Reprovação artística explícita do QC (SOMENTE quando comprovadamente QC artístico)
  if (input.isArtisticQcRejection || /\b(reprovad[oa] pelo qc|likeness|identidade divergente|descaracterizad|qc_rejected)\b/.test(hay)) {
    return build({
      service: 'visual_qc',
      failureDomain: 'artistic_qc',
      code: 'ARTISTIC_QC_REJECTION',
      provedOrProbableCause: `Reprovação de qualidade artística/identidade verificada pelo QC: ${raw.slice(0, 180)}`,
      recoverable: true,
      automaticActionTaken: input.automaticActionTaken || 'Prompt/ingredientes ajustados conforme motivo do QC para regenerar somente o item afetado.',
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
