import { comfyDurationSeconds } from './lipSyncRefs'
import {
  DEFAULT_RUNPOD_SELECTION_STRATEGY,
  RUNPOD_ABSOLUTE_MAX_USD_PER_HOUR,
  clampRunpodMaxUsdPerHour,
  isLegacyLtx25VolumeName,
  isDedicatedLipsyncPodName,
  normalizeRunpodSelectionStrategy,
  type RunpodSelectionStrategy,
} from './runpodGpuSelection'
import {
  COMFY_BUILT_IN_PRESETS,
  COMFY_WORKFLOW_PRESET_LABELS,
  DEFAULT_COMFY_WORKFLOW_PRESET,
  LTX_2_3_WORKFLOW,
  LTX_2_3_HQ_A_WORKFLOW,
  LTX_2_3_HQ_B_WORKFLOW,
  LTX_2_3_HQ_C_WORKFLOW,
  getBuiltInComfyWorkflowTemplate,
  isComfyBuiltInPreset,
  isComfyWorkflowPreset,
  normalizeComfyWorkflowPreset,
  tryConvertComfyUiWorkflowToApi,
  type ComfyBuiltInPreset,
  type ComfyWorkflowPreset,
} from './comfyWorkflows'

export {
  COMFY_BUILT_IN_PRESETS,
  COMFY_WORKFLOW_PRESET_LABELS,
  DEFAULT_COMFY_WORKFLOW_PRESET,
  LTX_2_3_WORKFLOW,
  LTX_2_3_HQ_A_WORKFLOW,
  LTX_2_3_HQ_B_WORKFLOW,
  LTX_2_3_HQ_C_WORKFLOW,
  getBuiltInComfyWorkflowTemplate,
  isComfyBuiltInPreset,
  isComfyWorkflowPreset,
  normalizeComfyWorkflowPreset,
  tryConvertComfyUiWorkflowToApi,
  type ComfyBuiltInPreset,
  type ComfyWorkflowPreset,
}

/** Workflow do ComfyUI exportado em "formato API" (Workflow → Export (API)). */
export type ComfyApiNode = {
  inputs: Record<string, unknown>
  class_type: string
  _meta?: { title?: string }
}

export type ComfyApiWorkflow = Record<string, ComfyApiNode>

/** Quais nós do workflow recebem os dados de cada cena. */
export type ComfyWorkflowMapping = {
  imageNode: string
  audioNode: string
  promptNode: string
  promptField: string
  durationNode: string
  /** Nós adicionais que também recebem a duração inteira da cena (ex.: ComfyNumberConvert do áudio no LTX 2.5). */
  extraDurationNodes?: string[]
  saveNode: string
  seedNodes: Array<{ node: string; field: string }>
  /** Nó booleano do "Prompt Enhance"; o Atlas sempre o desliga. */
  enhanceNode: string | null
}

export type ComfyConfig = {
  baseUrl: string
  /** Trabalhos mantidos na fila do ComfyUI ao mesmo tempo (1 renderizando + o resto aguardando). */
  queueSize: number
  /** Segundos somados à parte inteira do áudio no campo Duration. */
  durationPadding: number
  /** Se true, o download corta o vídeo no tempo real do áudio. */
  trimToAudio: boolean
  /** Se true, recorta saídas 1920×1088 (ex.: HQ-B Cinematic) para 1920×1080 centralizado sem reescalar. */
  cropTo1080p?: boolean
  /** Qual workflow está ativo: HQ-A (1600×896), HQ-B (1920×1088), HQ-C (Ultra DEV), Original (1280×704) ou JSON personalizado. */
  workflowPreset: ComfyWorkflowPreset
  workflowName: string
  workflowMapping: ComfyWorkflowMapping | null
  /** A chave em si nunca vai para o renderer. */
  hasRunpodApiKey: boolean
  /** Indica se há senha/token do ComfyUI salvo (o segredo nunca vai ao renderer). */
  hasComfyAuth?: boolean
  /** Indica se há token do Hugging Face (`HF_TOKEN`) salvo para auto-download dos modelos LTX 2.5. */
  hasHfToken?: boolean
  /**
   * Gerenciador automático de infraestrutura RunPod (Fases 2+).
   * Sempre false por padrão — não liga GPU na abertura do Atlas.
   */
  runpodAutoInfraEnabled: boolean
  /** Contratação por projeto, exclusivamente quando o usuário inicia um lote LipSync. */
  lipsyncRunpodAutomatic?: boolean
  /** Pod preferido para start/monitoramento (Fase 2). */
  runpodPreferredPodId: string
  /** Quando true (padrão), desliga e APAGA o Pod RunPod da URL manual ao concluir o clipe. */
  runpodAutoStopManualPod?: boolean
  /**
   * Quando true (padrão), "Iniciar Pod" só simula o fluxo sem POST de cobrança.
   * Desligue explicitamente + confirme custo para start real.
   */
  runpodDryRunStarts: boolean
  /**
   * Quando false (padrão), o AI Studio opera sem Network Volume usando disco local efêmero do Pod
   * temporário, liberando GPUs ≥ 48 GB (L40S, RTX PRO 5000 Blackwell, RTX 6000 Ada) em qualquer
   * datacenter sem custo mensal fixo de storage. Quando true, monta e reutiliza o Network Volume
   * persistente configurado (ex.: `AtlasStudio-LTX23`).
   */
  runpodUseNetworkVolume: boolean
  /** Nome do Network Volume persistente reutilizado no RunPod quando `runpodUseNetworkVolume` está ativo. */
  runpodNetworkVolumeName: string
  /** ID explícito opcional do Network Volume persistente (ex.: `c05obl06ss`) para vínculo inequívoco na API RunPod. */
  runpodNetworkVolumeId?: string
  /** Campo legado de configuração. Novos Pods automáticos não usam Global Volume desde 2.0.72. */
  runpodUseGlobalVolume: boolean
  /** Nome do RunPod Global Volume compatível com LTX-2.3 (padrão `AtlasStudio-LTX23-Global`). */
  runpodGlobalVolumeName: string
  /** ID explícito opcional do RunPod Global Volume (auto pelo nome quando vazio). */
  runpodGlobalVolumeId?: string
  /** Preço máximo por hora (US$) permitido na seleção automática de GPU (teto absoluto: US$ 1,11/h). */
  runpodMaxUsdPerHour: number
  /** Limites conservadores aplicados ao provisionamento de produções automáticas. */
  runpodMaxConcurrentPods?: number
  runpodMaxAggregateUsdPerHour?: number
  runpodRequirePersistentModels?: boolean
  /** Estratégia da seleção automática de GPUs RunPod. */
  runpodSelectionStrategy: RunpodSelectionStrategy
  /**
   * Onde o Clipe com IA gera as performances: `runpod_auto` (padrão) contrata, prepara e desliga uma GPU RunPod
   * sozinho; `own_url` envia as cenas direto para o ComfyUI do link `aiStudioComfyUrl`, sem criar Pod nem custo.
   */
  aiStudioComfyMode: AiStudioComfyMode
  /** Link (rota) do ComfyUI do usuário usado quando `aiStudioComfyMode` é `own_url`. */
  aiStudioComfyUrl: string
}

export type AiStudioComfyMode = 'runpod_auto' | 'own_url'

/** URL do ComfyUI escolhida pelo usuário para o Clipe com IA, ou `null` quando o modo é automático (RunPod). */
export function resolveAiStudioOwnComfyUrl(config: Pick<ComfyConfig, 'aiStudioComfyMode' | 'aiStudioComfyUrl'>): string | null {
  if (config.aiStudioComfyMode !== 'own_url') return null
  return normalizeComfyBaseUrl(config.aiStudioComfyUrl) || null
}

export type ComfyConfigPatch = Partial<
  Pick<
    ComfyConfig,
    | 'baseUrl'
    | 'queueSize'
    | 'durationPadding'
    | 'trimToAudio'
    | 'cropTo1080p'
    | 'workflowPreset'
    | 'runpodAutoInfraEnabled'
    | 'lipsyncRunpodAutomatic'
    | 'runpodAutoStopManualPod'
    | 'runpodPreferredPodId'
    | 'runpodDryRunStarts'
    | 'runpodUseNetworkVolume'
    | 'runpodNetworkVolumeName'
    | 'runpodNetworkVolumeId'
    | 'runpodUseGlobalVolume'
    | 'runpodGlobalVolumeName'
    | 'runpodGlobalVolumeId'
    | 'runpodMaxUsdPerHour'
    | 'runpodMaxConcurrentPods'
    | 'runpodMaxAggregateUsdPerHour'
    | 'runpodRequirePersistentModels'
    | 'runpodSelectionStrategy'
    | 'aiStudioComfyMode'
    | 'aiStudioComfyUrl'
  >
> & {
  /** Vazio remove a chave salva. `undefined` não mexe. */
  runpodApiKey?: string
  /** Senha (`usuario:senha` / senha) ou token do ComfyUI no Pod. Vazio remove; `undefined` não mexe. */
  comfyAuthToken?: string
  /** Token do Hugging Face (`hf_...`) para baixar modelos gated (LTX 2.5) automaticamente. Vazio remove. */
  hfToken?: string
}

export type IntegrationCredentialStatus =
  | 'connected_authorized'
  | 'invalid_token'
  | 'insufficient_permissions'
  | 'license_pending'
  | 'service_unavailable'
  | 'not_configured'

export const INTEGRATION_CREDENTIAL_STATUS_LABELS: Record<IntegrationCredentialStatus, string> = {
  connected_authorized: 'Conectado e autorizado',
  invalid_token: 'Token inválido ou revogado',
  insufficient_permissions: 'Permissões insuficientes',
  license_pending: 'Licença do modelo pendente',
  service_unavailable: 'Serviço indisponível',
  not_configured: 'Não configurado',
}

export type HuggingFaceModelAccessItem = {
  id: string
  filename: string
  hfRepo: string
  gated: boolean
  ok: boolean
  httpStatus: number | null
  errorCode: string | null
}

export type HuggingFaceCredentialValidation = {
  configured: boolean
  ok: boolean
  status: IntegrationCredentialStatus
  statusLabel: string
  accountName: string | null
  tokenType: string | null
  modelsCheckedCount: number
  modelsAuthorizedCount: number
  models: HuggingFaceModelAccessItem[]
  message: string
  checkedAt: string
}

export type RunpodCredentialValidation = {
  configured: boolean
  ok: boolean
  status: IntegrationCredentialStatus
  statusLabel: string
  httpStatus: number | null
  podsCount: number | null
  networkVolumesCount: number | null
  atlasVolumeFound: boolean
  atlasVolumeSummary: string | null
  message: string
  checkedAt: string
}

export type ComfyCredentialsValidationReport = {
  checkedAt: string
  runpod: RunpodCredentialValidation
  huggingFace: HuggingFaceCredentialValidation
  allReadyForLtx25: boolean
}

export const COMFY_RUNPOD_PORT = 8188
/** Credencial HTTP Basic padrão dos templates ComfyUI / LTX 2.5 usados no RunPod. */
export const DEFAULT_COMFY_HTTP_AUTH = 'admin:comfyui_password'

export type RunpodPodCandidate = {
  id: string
  name: string
  /** GraphQL / v1. */
  desiredStatus?: string | null
  /** REST v2. */
  status?: string | null
  /** Portas configuradas no pod v2, ex.: "8188/http". */
  ports?: string[] | null
  gpuType?: string | null
  dataCenterId?: string | null
  costPerHr?: number | null
  runtime?: { ports?: Array<{ privatePort?: number; type?: string | null }> | null } | null
}


export const COMFY_QUEUE_SIZE_DEFAULT = 5
export const COMFY_QUEUE_SIZE_MAX = 10
export const COMFY_DURATION_PADDING_MAX = 5

export const DEFAULT_COMFY_CONFIG: ComfyConfig = {
  baseUrl: '',
  queueSize: COMFY_QUEUE_SIZE_DEFAULT,
  durationPadding: 1,
  trimToAudio: false,
  cropTo1080p: false,
  workflowPreset: DEFAULT_COMFY_WORKFLOW_PRESET,
  workflowName: 'LTX-2.3 High Quality HQ-A (IA2V · 1600×896)',
  workflowMapping: null,
  hasRunpodApiKey: false,
  hasComfyAuth: false,
  hasHfToken: false,
  runpodAutoInfraEnabled: false,
  lipsyncRunpodAutomatic: false,
  runpodAutoStopManualPod: true,
  runpodPreferredPodId: '',
  runpodDryRunStarts: true,
  runpodUseNetworkVolume: false,
  runpodNetworkVolumeName: 'AtlasStudio-LTX23',
  runpodNetworkVolumeId: '',
  runpodUseGlobalVolume: false,
  runpodGlobalVolumeName: 'AtlasStudio-LTX23-Global',
  runpodGlobalVolumeId: '',
  runpodMaxUsdPerHour: RUNPOD_ABSOLUTE_MAX_USD_PER_HOUR,
  runpodMaxConcurrentPods: 3,
  runpodMaxAggregateUsdPerHour: 3.33,
  runpodRequirePersistentModels: false,
  runpodSelectionStrategy: DEFAULT_RUNPOD_SELECTION_STRATEGY,
  aiStudioComfyMode: 'runpod_auto',
  aiStudioComfyUrl: '',
}

export type ComfyJobStatus =
  | 'pending'
  | 'uploading'
  | 'queued'
  | 'downloading'
  | 'done'
  | 'error'
  | 'canceled'

export type ComfyBatchStatus = 'running' | 'paused' | 'done' | 'canceled'

export type ComfyJob = {
  id: string
  batchId: string
  refId: string
  sceneNumber: number
  imagePath: string
  audioPath: string
  prompt: string
  duration: number
  seed: number
  status: ComfyJobStatus
  promptId: string | null
  outputPath: string | null
  error: string | null
  attempts: number
  createdAt: string
  updatedAt: string
}

export type ComfyBatch = {
  id: string
  projectId: string | null
  outputDir: string
  status: ComfyBatchStatus
  lastError: string | null
  createdAt: string
  updatedAt: string
}

export type ComfyTiming = {
  elapsedMs: number
  /** null enquanto nenhuma cena terminou (ainda não há média). */
  remainingMs: number | null
  finished: boolean
}

export type ComfyBatchView = {
  managedRunpod?: boolean
  batch: ComfyBatch
  jobs: ComfyJob[]
  counts: Record<ComfyJobStatus, number>
  projectName: string | null
  timing: ComfyTiming
}

export type ComfyStartResult = {
  view: ComfyBatchView
  /** Cenas que ficaram de fora por falta de imagem, áudio ou prompt. */
  skipped: string[]
}

export type ComfyConnectionInfo = {
  ok: boolean
  message: string
  gpu?: string
  vramTotalGb?: number
  comfyVersion?: string
}

export type ComfyDiscoverResult = {
  ok: boolean
  changed: boolean
  baseUrl: string
  podId: string
  podName: string
  message: string
  connection: ComfyConnectionInfo | null
}

/** Arquivo de saída como aparece no `/history` do ComfyUI. */
export type ComfyOutputFile = {
  filename: string
  subfolder: string
  type: string
}

export const COMFY_ACTIVE_STATUSES: ComfyJobStatus[] = ['uploading', 'queued']
export const COMFY_TERMINAL_STATUSES: ComfyJobStatus[] = ['done', 'error', 'canceled']

export function normalizeComfyBaseUrl(raw: string): string {
  let value = raw.trim()
  if (!value) return ''
  if (!/^https?:\/\//i.test(value)) value = `https://${value}`
  return value.replace(/\/+$/, '')
}

function inferPresetFromLegacyName(workflowName: string): ComfyWorkflowPreset {
  if (!workflowName.trim()) return DEFAULT_COMFY_WORKFLOW_PRESET
  if (/hq[-_\s]*c|ultra.*dev/i.test(workflowName) && /ltx[_\-\s.]*2[._]3/i.test(workflowName)) return 'ltx-2.3-hq-c'
  if (/hq[-_\s]*b|1920/i.test(workflowName) && /ltx[_\-\s.]*2[._]3/i.test(workflowName)) return 'ltx-2.3-hq-b'
  if (/hq[-_\s]*a|1600/i.test(workflowName) && /ltx[_\-\s.]*2[._]3/i.test(workflowName)) return 'ltx-2.3-hq-a'
  if (/ltx[_\-\s.]*2[._]3/i.test(workflowName)) return 'ltx-2.3'
  if (/ltx[_\-\s.]*2[._]5/i.test(workflowName)) return DEFAULT_COMFY_WORKFLOW_PRESET
  return 'custom'
}

export function getBuiltInComfyWorkflow(preset: ComfyBuiltInPreset): {
  preset: ComfyBuiltInPreset
  name: string
  workflow: ComfyApiWorkflow
  mapping: ComfyWorkflowMapping
} {
  const template = getBuiltInComfyWorkflowTemplate(preset)
  return {
    ...template,
    mapping: detectComfyWorkflowMapping(template.workflow),
  }
}

export function normalizeComfyConfig(input: Partial<ComfyConfig> | null | undefined): ComfyConfig {
  const queueSize = Math.round(Number(input?.queueSize))
  const padding = Math.round(Number(input?.durationPadding))
  const rawName = String(input?.workflowName ?? '')
  const rawPresetStr = typeof input?.workflowPreset === 'string' ? input.workflowPreset.trim().toLowerCase() : ''
  const isLegacyRemoved25 = rawPresetStr === 'ltx-2.5' || /ltx[_\-\s.]*2[._]5/i.test(rawName)
  const explicitPreset = isComfyWorkflowPreset(input?.workflowPreset) ? input.workflowPreset : undefined

  let workflowPreset: ComfyWorkflowPreset
  let workflowName: string
  let workflowMapping: ComfyWorkflowMapping | null

  if (isComfyBuiltInPreset(explicitPreset)) {
    const builtIn = getBuiltInComfyWorkflow(explicitPreset)
    workflowPreset = explicitPreset
    workflowName = builtIn.name
    workflowMapping = builtIn.mapping
  } else if (explicitPreset === 'custom') {
    workflowPreset = 'custom'
    workflowName = rawName
    workflowMapping = input?.workflowMapping ?? null
  } else if (isLegacyRemoved25) {
    // Migração não-destrutiva de configurações salvas com LTX-2.5 removido → LTX-2.3 HQ-A aprovado
    const builtIn = getBuiltInComfyWorkflow(DEFAULT_COMFY_WORKFLOW_PRESET)
    workflowPreset = builtIn.preset
    workflowName = builtIn.name
    workflowMapping = builtIn.mapping
  } else if (input?.workflowMapping) {
    workflowPreset = inferPresetFromLegacyName(rawName)
    if (isComfyBuiltInPreset(workflowPreset)) {
      const builtIn = getBuiltInComfyWorkflow(workflowPreset)
      workflowName = rawName || builtIn.name
      workflowMapping = input.workflowMapping
    } else {
      workflowName = rawName
      workflowMapping = input.workflowMapping
    }
  } else {
    const inferred = inferPresetFromLegacyName(rawName)
    const fallbackPreset: ComfyBuiltInPreset = isComfyBuiltInPreset(inferred)
      ? inferred
      : DEFAULT_COMFY_WORKFLOW_PRESET
    const builtIn = getBuiltInComfyWorkflow(fallbackPreset)
    workflowPreset = builtIn.preset
    workflowName = builtIn.name
    workflowMapping = builtIn.mapping
  }

  return {
    baseUrl: normalizeComfyBaseUrl(String(input?.baseUrl ?? '')),
    queueSize: Number.isFinite(queueSize)
      ? Math.min(COMFY_QUEUE_SIZE_MAX, Math.max(1, queueSize))
      : COMFY_QUEUE_SIZE_DEFAULT,
    durationPadding: Number.isFinite(padding)
      ? Math.min(COMFY_DURATION_PADDING_MAX, Math.max(0, padding))
      : DEFAULT_COMFY_CONFIG.durationPadding,
    trimToAudio: Boolean(input?.trimToAudio),
    cropTo1080p: Boolean(input?.cropTo1080p),
    workflowPreset,
    workflowName,
    workflowMapping,
    hasRunpodApiKey: Boolean(input?.hasRunpodApiKey),
    hasComfyAuth: Boolean(input?.hasComfyAuth),
    hasHfToken: Boolean(input?.hasHfToken),
    runpodAutoInfraEnabled: Boolean(input?.runpodAutoInfraEnabled),
    lipsyncRunpodAutomatic: input?.lipsyncRunpodAutomatic === true,
    runpodAutoStopManualPod: input?.runpodAutoStopManualPod === undefined ? true : Boolean(input.runpodAutoStopManualPod),
    runpodPreferredPodId: String(input?.runpodPreferredPodId ?? '').trim(),
    // Padrão seguro: dry-run ligado se o campo ainda não existir no JSON antigo.
    runpodDryRunStarts: input?.runpodDryRunStarts === undefined ? true : Boolean(input.runpodDryRunStarts),
    runpodUseNetworkVolume:
      input?.runpodUseNetworkVolume === undefined ? false : Boolean(input.runpodUseNetworkVolume),
    runpodNetworkVolumeName: (() => {
      const name = String(input?.runpodNetworkVolumeName ?? '').trim()
      if (!name || isLegacyLtx25VolumeName(name)) return DEFAULT_COMFY_CONFIG.runpodNetworkVolumeName
      return name
    })(),
    runpodNetworkVolumeId: (() => {
      const id = String(input?.runpodNetworkVolumeId ?? '').trim()
      // Proteção contra vínculo órfão ao volume antigo fjs5vmf8c2 (LTX-2.5) já excluído
      if (!id || id.toLowerCase() === 'fjs5vmf8c2') return ''
      return id
    })(),
    // Migração não destrutiva: ignorar a ativação antiga sem apagar IDs ou volumes da conta.
    runpodUseGlobalVolume: false,
    runpodGlobalVolumeName: (() => {
      const name = String(input?.runpodGlobalVolumeName ?? '').trim()
      if (!name || isLegacyLtx25VolumeName(name)) return DEFAULT_COMFY_CONFIG.runpodGlobalVolumeName
      return name
    })(),
    runpodGlobalVolumeId: String(input?.runpodGlobalVolumeId ?? '').trim(),
    runpodMaxUsdPerHour: clampRunpodMaxUsdPerHour(input?.runpodMaxUsdPerHour),
    runpodMaxConcurrentPods: normalizeRunpodConcurrentPods(input?.runpodMaxConcurrentPods),
    runpodMaxAggregateUsdPerHour: normalizeRunpodAggregateUsd(input?.runpodMaxAggregateUsdPerHour),
    // Exigência de persistência só se aplica ao Network Volume regional explicitamente ativo.
    runpodRequirePersistentModels: Boolean(input?.runpodUseNetworkVolume && input?.runpodRequirePersistentModels),
    runpodSelectionStrategy: normalizeRunpodSelectionStrategy(input?.runpodSelectionStrategy),
    aiStudioComfyMode: input?.aiStudioComfyMode === 'own_url' ? 'own_url' : 'runpod_auto',
    aiStudioComfyUrl: normalizeComfyBaseUrl(String(input?.aiStudioComfyUrl ?? '')),
  }
}

export function normalizeRunpodConcurrentPods(value: unknown): number {
  const n = Number(value)
  return value == null || !Number.isFinite(n) || n <= 0 ? 3 : Math.max(1, Math.min(10, Math.floor(n)))
}
export function normalizeRunpodAggregateUsd(value: unknown): number {
  const n = Number(value)
  return value == null || !Number.isFinite(n) || n <= 0 ? 3.33 : Math.max(0.1, Math.min(11.1, Math.round(n * 100) / 100))
}
export function runpodAutomaticSlotLimit(config: Pick<ComfyConfig, 'runpodMaxConcurrentPods' | 'runpodMaxAggregateUsdPerHour' | 'runpodMaxUsdPerHour'>): number {
  // Reserva o teto individual antes da criação, sem depender de preço/telemetria tardios.
  return Math.min(normalizeRunpodConcurrentPods(config.runpodMaxConcurrentPods),
    Math.floor((normalizeRunpodAggregateUsd(config.runpodMaxAggregateUsdPerHour) + 1e-8) / clampRunpodMaxUsdPerHour(config.runpodMaxUsdPerHour)))
}

export function comfyRunpodProxyUrl(podId: string, port = COMFY_RUNPOD_PORT): string {
  return `https://${podId.trim()}-${port}.proxy.runpod.net`
}

export function podIdFromComfyUrl(url: string): string | null {
  const normalized = normalizeComfyBaseUrl(url)
  if (!normalized) return null
  try {
    const parsed = new URL(normalized)
    const hostMatch = parsed.hostname.match(/^([a-z0-9]+)-(\d+)\.proxy\.runpod\.net$/i)
    if (hostMatch?.[1]) return hostMatch[1]
  } catch {
    // fallback regex below
  }
  const match = normalized.match(/^https?:\/\/(?:[^/@]+@)?([a-z0-9]+)-(\d+)\.proxy\.runpod\.net(?:[/?#]|$)/i)
  return match?.[1] ?? null
}

function runpodHttpPorts(pod: RunpodPodCandidate): number[] {
  const fromConfig = (pod.ports ?? [])
    .map((entry) => {
      const [port, type] = entry.split('/')
      if (type && type.toLowerCase() !== 'http') return NaN
      return Number(port)
    })
    .filter((port) => Number.isFinite(port) && port > 0)
  if (fromConfig.length > 0) return fromConfig
  return (pod.runtime?.ports ?? [])
    .filter((port) => !port.type || port.type.toLowerCase() === 'http')
    .map((port) => Number(port.privatePort))
    .filter((port) => Number.isFinite(port) && port > 0)
}

function isRunpodPodRunning(pod: RunpodPodCandidate): boolean {
  const status = (pod.status ?? pod.desiredStatus ?? '').toUpperCase()
  if (status) return status === 'RUNNING'
  return Boolean(pod.runtime)
}

/** Escolhe o pod do ComfyUI (porta 8188) entre os que estão ligados. */
export function pickRunpodComfyPod(
  pods: RunpodPodCandidate[],
  preferredId?: string | null,
): { id: string; name: string; port: number } | null {
  const running = pods.filter((pod) => pod.id.trim() && !isDedicatedLipsyncPodName(pod.name) && isRunpodPodRunning(pod))
  if (running.length === 0) return null

  const withComfyPort = running.filter((pod) => runpodHttpPorts(pod).includes(COMFY_RUNPOD_PORT))
  const withHttp = running.filter((pod) => runpodHttpPorts(pod).length > 0)
  const pool = withComfyPort.length > 0 ? withComfyPort : withHttp.length > 0 ? withHttp : running

  const preferred = preferredId ? pool.find((pod) => pod.id === preferredId) : undefined
  const named = pool.find((pod) => /comfy/i.test(pod.name))
  const picked = preferred ?? (pool.length === 1 ? pool[0] : named) ?? pool[0]
  const ports = runpodHttpPorts(picked)
  const port = ports.includes(COMFY_RUNPOD_PORT) ? COMFY_RUNPOD_PORT : (ports[0] ?? COMFY_RUNPOD_PORT)
  return { id: picked.id, name: picked.name || picked.id, port }
}

function title(node: ComfyApiNode): string {
  return node._meta?.title?.trim() ?? ''
}

function nodesOf(workflow: ComfyApiWorkflow, classType: string): string[] {
  return Object.keys(workflow).filter((id) => workflow[id]?.class_type === classType)
}

/** Lê o JSON exportado no formato API ou converte do formato UI (com subgrafos) quando disponível. */
export function parseComfyWorkflow(text: string): ComfyApiWorkflow {
  let data: unknown
  try {
    data = JSON.parse(text)
  } catch {
    throw new Error('O arquivo não é um JSON válido.')
  }
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    throw new Error('O arquivo não é um workflow do ComfyUI.')
  }
  const record = data as Record<string, unknown>
  if (Array.isArray(record.nodes) && Array.isArray(record.links)) {
    const converted = tryConvertComfyUiWorkflowToApi(record)
    if (converted) return converted
    throw new Error('Este é o workflow normal. No ComfyUI, use Workflow → Export (API).')
  }
  const entries = Object.entries(record)
  const valid =
    entries.length > 0 &&
    entries.every(
      ([, node]) =>
        node &&
        typeof node === 'object' &&
        typeof (node as ComfyApiNode).class_type === 'string' &&
        typeof (node as ComfyApiNode).inputs === 'object',
    )
  if (!valid) throw new Error('O arquivo não está no formato API do ComfyUI.')
  return record as ComfyApiWorkflow
}

function single(workflow: ComfyApiWorkflow, classType: string, label: string): string {
  const ids = nodesOf(workflow, classType)
  if (ids.length === 0) throw new Error(`O workflow não tem o nó ${classType} (${label}).`)
  if (ids.length > 1) {
    throw new Error(`O workflow tem ${ids.length} nós ${classType}; deixe só um para ${label}.`)
  }
  return ids[0]
}

function findByTitle(
  workflow: ComfyApiWorkflow,
  pattern: RegExp,
  accept: (node: ComfyApiNode) => boolean,
): string | null {
  return Object.keys(workflow).find((id) => pattern.test(title(workflow[id])) && accept(workflow[id])) ?? null
}

function findDurationValueNodes(workflow: ComfyApiWorkflow): string[] {
  const found: string[] = []
  const add = (id: string) => {
    if (!found.includes(id)) found.push(id)
  }

  for (const [id, node] of Object.entries(workflow)) {
    if (!/^duration$/i.test(title(node))) continue
    if (typeof node.inputs.value === 'number') {
      add(id)
      continue
    }
    if (Array.isArray(node.inputs.value) && typeof node.inputs.value[0] === 'string') {
      const sourceId = node.inputs.value[0]
      const sourceNode = workflow[sourceId]
      if (sourceNode && typeof sourceNode.inputs.value === 'number') {
        add(sourceId)
      }
    }
  }
  return found
}

/** Encontra os nós pelo tipo e pelo título, não pelo número (os IDs mudam quando o workflow é remontado). */
export function detectComfyWorkflowMapping(workflow: ComfyApiWorkflow): ComfyWorkflowMapping {
  const imageNode = single(workflow, 'LoadImage', 'a imagem da cena')
  const audioNode = single(workflow, 'LoadAudio', 'o áudio da cena')
  const saveNode = single(workflow, 'SaveVideo', 'salvar o vídeo')

  const isText = (node: ComfyApiNode) => typeof node.inputs.value === 'string'
  let promptNode = findByTitle(workflow, /^prompt$/i, isText)
  if (!promptNode) {
    const multiline = nodesOf(workflow, 'PrimitiveStringMultiline')
    if (multiline.length === 1) promptNode = multiline[0]
  }
  if (!promptNode) throw new Error('Não encontrei o nó de texto com título "Prompt".')

  const [durationNode, ...extraDurationNodes] = findDurationValueNodes(workflow)
  if (!durationNode) throw new Error('Não encontrei o nó numérico com título "Duration".')

  const seedNodes: ComfyWorkflowMapping['seedNodes'] = []
  for (const [id, node] of Object.entries(workflow)) {
    if (typeof node.inputs.noise_seed === 'number') seedNodes.push({ node: id, field: 'noise_seed' })
    else if (typeof node.inputs.seed === 'number') seedNodes.push({ node: id, field: 'seed' })
  }

  const enhanceNode = findByTitle(
    workflow,
    /enhance/i,
    (node) => node.class_type === 'PrimitiveBoolean' && typeof node.inputs.value === 'boolean',
  )

  return {
    imageNode,
    audioNode,
    promptNode,
    promptField: 'value',
    durationNode,
    ...(extraDurationNodes.length > 0 ? { extraDurationNodes } : {}),
    saveNode,
    seedNodes,
    enhanceNode,
  }
}

export type ComfySceneInput = {
  imageName: string
  audioName: string
  prompt: string
  duration: number
  seed: number
  outputPrefix: string
}

function setInput(workflow: ComfyApiWorkflow, nodeId: string, field: string, value: unknown) {
  const node = workflow[nodeId]
  if (!node) throw new Error(`O nó ${nodeId} não existe mais no workflow. Importe o workflow de novo.`)
  node.inputs[field] = value
}

export function buildComfySceneWorkflow(
  template: ComfyApiWorkflow,
  mapping: ComfyWorkflowMapping,
  scene: ComfySceneInput,
): ComfyApiWorkflow {
  const workflow = structuredClone(template)
  setInput(workflow, mapping.imageNode, 'image', scene.imageName)
  setInput(workflow, mapping.audioNode, 'audio', scene.audioName)
  setInput(workflow, mapping.promptNode, mapping.promptField, scene.prompt)
  setInput(workflow, mapping.durationNode, 'value', scene.duration)
  const extraDurations = mapping.extraDurationNodes ?? findDurationValueNodes(workflow).filter((id) => id !== mapping.durationNode)
  for (const extraNodeId of extraDurations) {
    setInput(workflow, extraNodeId, 'value', scene.duration)
  }
  setInput(workflow, mapping.saveNode, 'filename_prefix', scene.outputPrefix)
  mapping.seedNodes.forEach((entry, index) => {
    setInput(workflow, entry.node, entry.field, scene.seed + index)
  })
  if (mapping.enhanceNode) setInput(workflow, mapping.enhanceNode, 'value', false)
  return workflow
}

/** Seed aleatória dentro do inteiro seguro do JS e do limite do ComfyUI. */
export function randomComfySeed(random: () => number = Math.random): number {
  return Math.floor(random() * 2 ** 48)
}

export function sceneStem(sceneNumber: number): string {
  return `cena-${String(sceneNumber).padStart(2, '0')}`
}

/** Subpasta dos vídeos gerados, dentro da pasta vinculada do projeto (Puxar da pasta). */
export const COMFY_DOWNLOAD_SUBDIR = 'lipsync'

function safeOutputExt(ext: string): string {
  return ext.startsWith('.') ? ext.toLowerCase() : `.${ext.toLowerCase()}`
}

/** Nome preferido na pasta lipsync: `1.mp4` para a cena 1. */
export function sceneOutputFileName(sceneNumber: number, ext = '.mp4'): string {
  return `${sceneNumber}${safeOutputExt(ext)}`
}

/**
 * Nomes já ocupados na pasta, inclusive o destino de um `.part` em andamento.
 * Assim um download incompleto não libera o mesmo nome para outro vídeo.
 */
export function reservedOutputFileNames(names: Iterable<string>): string[] {
  const reserved: string[] = []
  for (const name of names) {
    reserved.push(name)
    if (name.toLowerCase().endsWith('.part')) reserved.push(name.slice(0, -5))
  }
  return reserved
}

/**
 * Primeiro nome livre: `1.mp4`, ou `1 1.mp4`, `1 2.mp4`… se o preferido já existir.
 * Nunca reaproveita um arquivo que já está na pasta.
 */
export function uniqueOutputFileName(baseName: string, ext: string, taken: Iterable<string>): string {
  const safeExt = safeOutputExt(ext)
  const takenLower = new Set([...taken].map((name) => name.toLowerCase()))
  const preferred = `${baseName}${safeExt}`
  if (!takenLower.has(preferred.toLowerCase())) return preferred
  for (let index = 1; index <= 9999; index += 1) {
    const candidate = `${baseName} ${index}${safeExt}`
    if (!takenLower.has(candidate.toLowerCase())) return candidate
  }
  throw new Error('Não foi possível gravar um nome único para este vídeo.')
}

export function uniqueSceneOutputFileName(
  sceneNumber: number,
  ext: string,
  taken: Iterable<string>,
): string {
  return uniqueOutputFileName(String(sceneNumber), ext, taken)
}

export function comfyUploadName(batchId: string, sceneNumber: number, ext: string): string {
  return `atlas_${batchId.slice(0, 8)}_${sceneStem(sceneNumber)}${ext.toLowerCase()}`
}

export function comfyOutputPrefix(batchId: string, sceneNumber: number): string {
  return `atlas/${batchId.slice(0, 8)}/${sceneStem(sceneNumber)}`
}

/**
 * Quantos e quais trabalhos pendentes entram na fila agora, em ordem de entrada (`createdAt`) e depois de cena.
 * Cenas do lote inicial compartilham o mesmo `createdAt` (seguem `sceneNumber`); cenas reenviadas durante a
 * execução ganham `createdAt` posterior e vão sempre para o final da fila, na ordem em que foram pedidas.
 * `occupiedElsewhere` conta cenas de outros projetos que já estão no ComfyUI (a janela é global).
 */
export function jobsToSubmit<T extends Pick<ComfyJob, 'status' | 'sceneNumber'> & { createdAt?: string }>(
  jobs: T[],
  queueSize: number,
  occupiedElsewhere = 0,
): T[] {
  const active = jobs.filter((job) => COMFY_ACTIVE_STATUSES.includes(job.status)).length
  const free = Math.max(0, queueSize - active - Math.max(0, occupiedElsewhere))
  if (free === 0) return []
  return jobs
    .filter((job) => job.status === 'pending')
    .sort((a, b) => {
      const ta = a.createdAt ? Date.parse(a.createdAt) : 0
      const tb = b.createdAt ? Date.parse(b.createdAt) : 0
      if (Number.isFinite(ta) && Number.isFinite(tb) && ta !== tb) return ta - tb
      return a.sceneNumber - b.sceneNumber
    })
    .slice(0, free)
}

export function formatComfyDuration(ms: number): string {
  const total = Math.max(0, Math.round(ms / 1000))
  const hours = Math.floor(total / 3600)
  const minutes = Math.floor((total % 3600) / 60)
  const seconds = total % 60
  if (hours > 0) return minutes > 0 ? `${hours} h ${minutes} min` : `${hours} h`
  if (minutes > 0) return seconds > 0 && minutes < 10 ? `${minutes} min ${seconds} s` : `${minutes} min`
  return `${seconds} s`
}

export function estimateComfyTiming(
  batch: Pick<ComfyBatch, 'createdAt' | 'updatedAt' | 'status'>,
  jobs: Array<Pick<ComfyJob, 'status' | 'updatedAt'>>,
  now = Date.now(),
): ComfyTiming {
  const created = Date.parse(batch.createdAt) || now
  const finished = batch.status === 'done' || batch.status === 'canceled'
  const elapsedMs = Math.max(0, (finished ? Date.parse(batch.updatedAt) || now : now) - created)
  if (finished) return { elapsedMs, remainingMs: 0, finished: true }
  const done = jobs.filter((job) => job.status === 'done').length
  const remainingJobs = jobs.filter((job) => !COMFY_TERMINAL_STATUSES.includes(job.status)).length
  if (done === 0 || remainingJobs === 0) {
    return { elapsedMs, remainingMs: remainingJobs === 0 ? 0 : null, finished: false }
  }
  return { elapsedMs, remainingMs: Math.round((elapsedMs / done) * remainingJobs), finished: false }
}

export function isComfyBatchInProgress(status: ComfyBatchStatus): boolean {
  return status === 'running' || status === 'paused'
}

/** Lotes que estavam gerando e agora acabaram (não vale cancelamento). */
export function comfyBatchesJustFinished<T extends { batch: Pick<ComfyBatch, 'id' | 'status'> }>(
  previousInProgressIds: Iterable<string>,
  views: T[],
  previousViews: T[] = [],
): T[] {
  const previous = new Set(previousInProgressIds)
  const stillActive = new Set(
    views.filter((view) => isComfyBatchInProgress(view.batch.status)).map((view) => view.batch.id),
  )
  const finished: T[] = []
  for (const id of previous) {
    if (stillActive.has(id)) continue
    const current = views.find((view) => view.batch.id === id)
    if (current) {
      if (current.batch.status === 'done') finished.push(current)
      continue
    }
    const previousView = previousViews.find((view) => view.batch.id === id)
    if (previousView && previousView.batch.status !== 'canceled') finished.push(previousView)
  }
  return finished
}

const VIDEO_EXT = /\.(mp4|webm|mov|mkv|gif)$/i

/** Procura o vídeo gerado nas saídas do `/history`, preferindo o nó SaveVideo do workflow. */
export function pickComfyVideoOutput(
  outputs: Record<string, unknown> | null | undefined,
  saveNode: string,
): ComfyOutputFile | null {
  if (!outputs) return null
  const files = (nodeOutput: unknown): ComfyOutputFile[] => {
    if (!nodeOutput || typeof nodeOutput !== 'object') return []
    const found: ComfyOutputFile[] = []
    for (const value of Object.values(nodeOutput as Record<string, unknown>)) {
      if (!Array.isArray(value)) continue
      for (const entry of value) {
        if (entry && typeof entry === 'object' && typeof (entry as ComfyOutputFile).filename === 'string') {
          const file = entry as Partial<ComfyOutputFile>
          found.push({ filename: file.filename!, subfolder: file.subfolder ?? '', type: file.type ?? 'output' })
        }
      }
    }
    return found
  }
  const preferred = files(outputs[saveNode]).find((file) => VIDEO_EXT.test(file.filename))
  if (preferred) return preferred
  for (const nodeOutput of Object.values(outputs)) {
    const video = files(nodeOutput).find((file) => VIDEO_EXT.test(file.filename))
    if (video) return video
  }
  return null
}

export type ComfyScenePlan = {
  refId: string
  sceneNumber: number
  imagePath: string
  audioPath: string
  prompt: string
  duration: number
}

/** Cena N é a posição N na fila de cenas; só entra quem tem imagem, áudio e prompt. */
export function planComfyScenes(
  refs: Array<{ id: string; imagePath: string; audioPath: string; audioDuration: number | null; prompt: string }>,
  durationPadding: number,
  options?: { refIds?: Iterable<string> },
): { scenes: ComfyScenePlan[]; problems: string[] } {
  const scenes: ComfyScenePlan[] = []
  const problems: string[] = []
  const wanted = options?.refIds ? new Set(options.refIds) : null
  refs.forEach((ref, index) => {
    if (wanted && !wanted.has(ref.id)) return
    const sceneNumber = index + 1
    const missing: string[] = []
    if (!ref.imagePath.trim()) missing.push('imagem')
    if (!ref.audioPath.trim()) missing.push('áudio')
    if (!ref.prompt.trim()) missing.push('prompt')
    const duration = comfyDurationSeconds(ref.audioDuration, durationPadding)
    if (ref.audioPath.trim() && duration === null) missing.push('duração do áudio')
    if (missing.length > 0 || duration === null) {
      problems.push(`Cena ${String(sceneNumber).padStart(2, '0')}: falta ${missing.join(', ')}`)
      return
    }
    scenes.push({
      refId: ref.id,
      sceneNumber,
      imagePath: ref.imagePath,
      audioPath: ref.audioPath,
      prompt: ref.prompt.trim(),
      duration,
    })
  })
  return { scenes, problems }
}

/**
 * O Comfy gera com folga (segundos inteiros) para nada ficar de fora. No download, corta no
 * tempo real do áudio. `null` = o arquivo já está no tamanho certo (ou não dá para cortar).
 */
export function comfyOutputTrimSeconds(
  videoDuration: number | null | undefined,
  audioDuration: number | null | undefined,
  epsilonSeconds = 0.05,
): number | null {
  if (audioDuration == null || !Number.isFinite(audioDuration) || audioDuration <= 0) return null
  if (
    videoDuration != null &&
    Number.isFinite(videoDuration) &&
    videoDuration > 0 &&
    videoDuration <= audioDuration + epsilonSeconds
  ) {
    return null
  }
  return audioDuration
}

export function emptyComfyCounts(): Record<ComfyJobStatus, number> {
  return { pending: 0, uploading: 0, queued: 0, downloading: 0, done: 0, error: 0, canceled: 0 }
}

export function countComfyJobs(jobs: Pick<ComfyJob, 'status'>[]): Record<ComfyJobStatus, number> {
  const counts = emptyComfyCounts()
  for (const job of jobs) counts[job.status] += 1
  return counts
}
