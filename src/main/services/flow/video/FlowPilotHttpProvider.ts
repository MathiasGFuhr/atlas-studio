import { identifyFlowDownloadPlan, type FlowRemoteDownloadQuality } from '../../../../shared/flowAssetDownload'
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { startFlowPerfTimer } from '../../../../shared/flowPerf'
import { getUserDataPath } from '../../../paths'
import { buildFlowProjectUrl } from '../../aiStudio/remoteFlowReconciliation'
import {
  GOOGLE_FLOW_FALLBACK_IMAGE_MODELS,
  GOOGLE_FLOW_FALLBACK_VIDEO_MODELS,
  mergeUniqueModelOptions,
  resolveEffectiveFlowDirectVideoDuration,
  type FlowPilotCreditsSummary,
  type FlowPilotDoctorReport,
  type FlowPilotMediaItem,
  type FlowPilotProjectSummary,
  type FlowPilotSelftestReport,
  type FlowProjectGridTelemetry,
  type FlowProjectImageItem,
  type FlowProjectMediaInspection,
  type FlowProviderCapabilities,
  type FlowProviderModelOption,
} from '../../../../shared/flowVideo'
import type {
  FlowDownloadedAssetInfo,
  FlowImageEditSubmitRequest,
  FlowImageSubmitRequest,
  FlowJobSubmission,
  FlowProvider,
  FlowProviderConnectionStatus,
  FlowProviderJobResult,
  FlowProviderJobTimings,
  FlowRemoteAssetRef,
  FlowVideoSubmitRequest,
} from './FlowProvider'
import { reserveFlowGenerationRequest, type FlowGenerationSubmission } from '../flowGenerationRequestLimit'
import { isLoopbackHttpUrl } from './McpFlowProvider'

export interface FlowPilotActiveJobHealthInfo {
  id: string
  lane: string
  type: string
  projectId: string | null
  startedAt: string
  lastActivityAt?: string | null
  elapsedMs: number
  inactivityMs?: number
  stage: string
  stagnant: boolean
}

export interface FlowPilotStagePercentileInfo {
  count: number
  avgMs: number
  p50Ms: number
  p95Ms: number
  maxMs: number
}

export interface FlowPilotHealthConcurrencyTelemetry {
  maxConcurrency?: number
  sameProjectImageConcurrency?: number
  sameProjectVideoConcurrency?: number
  sameProjectVideoCorrelated?: number
  sameProjectVideoFallbacks?: number
  supportsImageEdit?: boolean
  supportsReferencePrewarm?: boolean
  referencePrewarmsSucceeded?: number
  surgicalEditsRun?: number
  surgicalEditsSucceeded?: number
  surgicalEditsFailed?: number
  sameProjectNetworkCorrelated?: number
  sameProjectPipelineFallbacks?: number
  peakSameProjectImages?: number
  activeLanes?: number
  activeImageGenerations?: number
  openTabs?: number
  gatePatched?: boolean
  completedJobs?: number
  failedJobs?: number
  submitGateWaitMsTotal?: number
  submitGateHeldMsTotal?: number
  focusChecksTotal?: number
  focusFailures?: number
  focusAcquireMsTotal?: number
  clearComposerMsTotal?: number
  applySettingsMsTotal?: number
  referencesAttachMsTotal?: number
  referenceUploadMsTotal?: number
  fillPromptMsTotal?: number
  gridSettleMsTotal?: number
  submitMsTotal?: number
  referencesReusedTotal?: number
  referencesUploadedTotal?: number
  gridSettlesSkipped?: number
  clickPrimaryOk?: number
  clickForceFallback?: number
  clickDomFallback?: number
  clickFailures?: number
  directImageDownloads?: number
  viewerFallbackDownloads?: number
  reapedStagnantJobs?: number
  queuedCount?: number
  oldestQueuedAgeMs?: number | null
  activeJobs?: FlowPilotActiveJobHealthInfo[]
  stagePercentiles?: Record<string, FlowPilotStagePercentileInfo>
  recentTimings?: Array<FlowProviderJobTimings & { recordedAt?: string }>
}

export const DEFAULT_FLOWPILOT_HTTP_URL = 'http://127.0.0.1:47820'

export type FlowPilotProviderConfig = {
  /** URL HTTP local do FlowPilot (estritamente 127.0.0.1 / localhost). */
  httpUrl: string
  /** Token manual salvo criptografado no Atlas (opcional; sobrescreve token em disco). */
  authToken?: string | null
  /** Timeout padrão de chamadas HTTP rápidas (ms). */
  timeoutMs?: number
  /** Função opcional para validar que caminhos locais enviados pertencem ao Atlas. */
  isAllowedLocalFile?: (candidatePath: string) => boolean
}

type FlowPilotModelDto = {
  id?: string
  name?: string
  model?: string
  label?: string
  displayName?: string
  kind?: 'image' | 'video' | string
  type?: 'image' | 'video' | string
  mode?: string
  mediaType?: string
  category?: string
  ratios?: string[]
  aspectRatios?: string[]
  resolutions?: string[]
  durations?: number[]
  maxOutputs?: number
  maxVariants?: number
  credits?: number | Record<string, number>
  audio?: boolean
}

export function normalizeFlowPilotModelsPayload(raw: unknown): FlowPilotModelDto[] {
  const toDto = (entry: unknown, defaultKind?: 'image' | 'video'): FlowPilotModelDto | null => {
    if (typeof entry === 'string' && entry.trim()) {
      return { name: entry.trim(), ...(defaultKind ? { kind: defaultKind } : {}) }
    }
    if (entry && typeof entry === 'object' && !Array.isArray(entry)) {
      const dto = { ...(entry as FlowPilotModelDto) }
      if (defaultKind && !dto.kind && !dto.type && !dto.mode && !dto.mediaType && !dto.category) {
        dto.kind = defaultKind
      }
      return dto
    }
    return null
  }

  const fromArray = (arr: unknown[], defaultKind?: 'image' | 'video'): FlowPilotModelDto[] =>
    arr.map((item) => toDto(item, defaultKind)).filter((x): x is FlowPilotModelDto => Boolean(x))

  if (Array.isArray(raw)) {
    return fromArray(raw)
  }
  if (raw && typeof raw === 'object') {
    const obj = raw as Record<string, unknown>
    for (const key of ['models', 'items', 'data']) {
      if (Array.isArray(obj[key])) {
        return fromArray(obj[key] as unknown[])
      }
    }
    const grouped: FlowPilotModelDto[] = []
    if (Array.isArray(obj.image)) grouped.push(...fromArray(obj.image as unknown[], 'image'))
    if (Array.isArray(obj.images)) grouped.push(...fromArray(obj.images as unknown[], 'image'))
    if (Array.isArray(obj.video)) grouped.push(...fromArray(obj.video as unknown[], 'video'))
    if (Array.isArray(obj.videos)) grouped.push(...fromArray(obj.videos as unknown[], 'video'))
    if (grouped.length > 0) return grouped
  }
  return []
}

function inferFlowModelKind(dto: FlowPilotModelDto, resolvedId: string): 'image' | 'video' {
  const rawKind = String(
    dto.kind ?? dto.type ?? dto.mode ?? dto.mediaType ?? dto.category ?? '',
  )
    .trim()
    .toLowerCase()
  if (
    rawKind === 'image' ||
    rawKind === 'images' ||
    rawKind === 'img' ||
    rawKind === 'photo' ||
    rawKind === 'text_to_image' ||
    rawKind === 't2i'
  ) {
    return 'image'
  }
  if (
    rawKind === 'video' ||
    rawKind === 'videos' ||
    rawKind === 'vid' ||
    rawKind === 'text_to_video' ||
    rawKind === 'image_to_video' ||
    rawKind === 't2v' ||
    rawKind === 'i2v'
  ) {
    return 'video'
  }
  if (/\b(nano\s*banana|imagen|image|img|flux|recraft)\b/i.test(resolvedId)) {
    return 'image'
  }
  return 'video'
}

export function mapFlowPilotModelDto(m: FlowPilotModelDto): FlowProviderModelOption | null {
  const id = String(m.name ?? m.id ?? m.model ?? m.label ?? '').trim()
  if (!id) return null
  const kind = inferFlowModelKind(m, id)
  const baseLabel = String(m.label ?? m.displayName ?? m.name ?? id).trim() || id
  const suffix = m.audio && !/áudio|audio/i.test(baseLabel) ? ' (com áudio)' : ''
  const rawRatios =
    Array.isArray(m.ratios) && m.ratios.length > 0
      ? m.ratios
      : Array.isArray(m.aspectRatios) && m.aspectRatios.length > 0
        ? m.aspectRatios
        : kind === 'image'
          ? ['16:9', '9:16', '1:1']
          : ['16:9', '9:16']
  const rawMaxVariants = Number(m.maxOutputs ?? m.maxVariants)
  return {
    id,
    label: `${baseLabel}${suffix}`,
    supportsImage: kind === 'image',
    supportsVideo: kind === 'video',
    supportsDirectVideo: kind === 'video',
    supportsImageToVideo: kind === 'video',
    supportsReferenceImages: true,
    durations: Array.isArray(m.durations) ? m.durations.map(Number).filter(Number.isFinite) : [],
    aspectRatios: rawRatios.map(String),
    resolutions: Array.isArray(m.resolutions) ? m.resolutions.map(String) : [],
    maxImageVariants:
      Number.isFinite(rawMaxVariants) && rawMaxVariants > 0
        ? Math.min(4, Math.max(1, Math.floor(rawMaxVariants)))
        : kind === 'image'
          ? 4
          : 1,
    credits: m.credits,
    audio: Boolean(m.audio),
    discoveredFromProvider: true,
  }
}

type FlowPilotDoctorDto = {
  chromeRunning?: boolean
  connected?: boolean
  signedIn?: boolean
  profileDir?: string
  planName?: string
  plan?: string
  tier?: string
  benefits?: string[]
  message?: string
}

type FlowPilotJobDto = {
  id?: string
  status?: string
  createdAt?: string
  startedAt?: string
  finishedAt?: string
  request?: {
    type?: string
    model?: string
    prompt?: string
    project?: string
    startFrame?: string
  }
  credits?: number
  balance?: number
  modelUsed?: string
  note?: string
  results?: Array<{ path?: string; type?: string; mediaId?: string }>
  error?: { code?: string; message?: string; detail?: string }
}

type FlowPilotProjectDto = Partial<FlowPilotProjectSummary> & { name?: string }

const FLOW_PROJECT_ID_IN_URL_RE = /\/project\/([0-9a-f-]{8,})/i

export function extractFlowProjectIdFromDto(job?: FlowPilotJobDto | null): string | null {
  const fromReq = job?.request?.project?.trim()
  if (fromReq) return fromReq
  if (job?.note?.startsWith('atlas-image:')) {
    try {
      const receipt = JSON.parse(job.note.slice('atlas-image:'.length)) as { projectId?: unknown }
      if (typeof receipt.projectId === 'string' && receipt.projectId.trim()) {
        return receipt.projectId.trim()
      }
    } catch {
      // ignora recibo malformado e continua fallback
    }
  }
  const fromErr = FLOW_PROJECT_ID_IN_URL_RE.exec(job?.error?.message ?? '')?.[1]?.trim()
  if (fromErr) return fromErr
  return null
}

/** Extrai telemetria granular de subetapas gravada pelo hook `6.8.0` no recibo `atlas-image:{...}`. */
export function extractProviderJobTimingsFromDto(job?: FlowPilotJobDto | null): FlowProviderJobTimings | null {
  if (!job?.note?.startsWith('atlas-image:')) return null
  try {
    const receipt = JSON.parse(job.note.slice('atlas-image:'.length)) as {
      timings?: Record<string, unknown>
    }
    const raw = receipt?.timings
    if (!raw || typeof raw !== 'object') return null
    const num = (v: unknown): number | undefined =>
      typeof v === 'number' && Number.isFinite(v) && v >= 0 ? Math.round(v) : undefined
    const out: FlowProviderJobTimings = {}
    const msFields = [
      'gateWaitMs',
      'focusAcquireMs',
      'clearComposerMs',
      'applySettingsMs',
      'referencesAttachMs',
      'referenceUploadMs',
      'fillPromptMs',
      'gridSettleMs',
      'submitMs',
      'preSubmitTotalMs',
      'generationMs',
      'downloadMs',
      'totalMs',
      'referencesTotalCount',
      'referencesReusedCount',
      'referencesUploadedCount',
    ] as const
    let anyField = false
    for (const field of msFields) {
      const val = num(raw[field])
      if (val !== undefined) {
        out[field] = val
        anyField = true
      }
    }
    if (typeof raw.submitConfirmed === 'boolean') {
      out.submitConfirmed = raw.submitConfirmed
      anyField = true
    }
    return anyField ? out : null
  } catch {
    return null
  }
}

/** O Flow confirmou as mídias antes de o download do FlowPilot falhar ou ser interrompido. */
function recoverGeneratedImages(job: FlowPilotJobDto): FlowRemoteAssetRef[] | undefined {
  if (job.request?.type !== 'image' || !['failed', 'interrupted'].includes(job.status ?? '') ||
      !job.note?.startsWith('atlas-image:')) return undefined
  try {
    const receipt = JSON.parse(job.note.slice('atlas-image:'.length))
    if (typeof receipt.projectId !== 'string' || !receipt.projectId || !Array.isArray(receipt.mediaIds) ||
        !receipt.mediaIds.length || !receipt.mediaIds.every((id: unknown) => typeof id === 'string' && id)) return undefined
    return receipt.mediaIds.map((id: string) => ({
      id, uri: '', mimeType: 'image/png',
      metadata: { flowpilotJobId: job.id, mediaId: id, downloadFromProject: receipt.projectId },
    }))
  } catch {
    return undefined
  }
}

function extractStartFrameBaseName(startFrame?: string | null): string | null {
  const clean = startFrame?.trim()
  if (!clean) return null
  return path.basename(clean) || null
}

function normalizeFlowPilotMediaItem(raw: unknown): FlowPilotMediaItem | null {
  if (!raw || typeof raw !== 'object') return null
  const obj = raw as Record<string, unknown>
  const mediaId = String(obj.mediaId ?? obj.id ?? '').trim()
  if (!mediaId) return null
  const rawType = String(obj.type ?? obj.kind ?? 'image').trim().toLowerCase()
  const type: 'image' | 'video' = rawType === 'video' ? 'video' : 'image'
  const title = typeof obj.title === 'string' ? obj.title : undefined
  const prompt = typeof obj.prompt === 'string' && obj.prompt.trim() ? obj.prompt.trim() : undefined
  const createdAt = typeof obj.createdAt === 'string' ? obj.createdAt : undefined
  const thumbnailUrl = typeof obj.thumbnailUrl === 'string' ? obj.thumbnailUrl : undefined
  return {
    mediaId,
    id: mediaId,
    type,
    ...(title !== undefined ? { title } : {}),
    ...(prompt !== undefined ? { prompt } : {}),
    ...(createdAt !== undefined ? { createdAt } : {}),
    ...(thumbnailUrl !== undefined ? { thumbnailUrl } : {}),
  }
}

/**
 * Resolve o caminho padrão do arquivo de token local do FlowPilot conforme src/core/paths.ts:
 * - Windows: %APPDATA%\FlowPilot\token
 * - macOS: ~/Library/Application Support/FlowPilot/token
 * - Linux: $XDG_CONFIG_HOME/flowpilot/token ou ~/.config/flowpilot/token
 */
export function resolveFlowPilotTokenPath(
  opts: { platform?: NodeJS.Platform; env?: Record<string, string | undefined>; home?: string } = {},
): string {
  const platform = opts.platform ?? process.platform
  const env = opts.env ?? process.env
  const home = opts.home ?? os.homedir()
  if (platform === 'win32') {
    const appData = env.APPDATA || path.win32.join(home, 'AppData', 'Roaming')
    return path.win32.join(appData, 'FlowPilot', 'token')
  }
  if (platform === 'darwin') {
    return path.posix.join(home, 'Library', 'Application Support', 'FlowPilot', 'token')
  }
  return path.posix.join(env.XDG_CONFIG_HOME || path.posix.join(home, '.config'), 'flowpilot', 'token')
}

export function resolveFlowPilotToken(
  explicitToken?: string | null,
  tokenFilePath: string = resolveFlowPilotTokenPath(),
): { token: string | null; source: 'saved' | 'flowpilot_file' | 'none' } {
  const cleanExplicit = explicitToken?.trim()
  if (cleanExplicit) {
    return { token: cleanExplicit, source: 'saved' }
  }
  try {
    if (fs.existsSync(tokenFilePath)) {
      const fromFile = fs.readFileSync(tokenFilePath, 'utf8').trim()
      if (fromFile) return { token: fromFile, source: 'flowpilot_file' }
    }
  } catch {
    /* ignora erro de leitura; tratado como ausente */
  }
  return { token: null, source: 'none' }
}

export function translateFlowPilotError(
  code?: string | null,
  message?: string | null,
  statusCode?: number,
): string {
  const c = (code ?? '').trim().toLowerCase()
  switch (c) {
    case 'signed_out':
      return 'Sessão Google Flow não autenticada no FlowPilot. Execute o login oficial no Chrome do FlowPilot antes de gerar.'
    case 'chrome_not_found':
      return 'Google Chrome não encontrado para o FlowPilot. Verifique a instalação do Chrome.'
    case 'job_running':
      return 'O FlowPilot está executando outro job no navegador (1 por vez). Aguarde a conclusão.'
    case 'job_not_cancellable':
      return 'Este job já está em execução ou download no navegador e não pode ser interrompido pelo FlowPilot.'
    case 'option_not_available':
      return `Opção não disponível no modelo/tela atual do Google Flow: ${message || 'ajuste modelo, duração, proporção ou resolução.'}`
    case 'settings_not_applied':
      return `Não foi possível aplicar todas as configurações no Google Flow: ${message || 'tente novamente.'}`
    case 'credits_over_job_limit':
      return `Custo do job excede o limite máximo configurado por job no FlowPilot (${message || 'ajuste maxCreditsPerJob ou confirme manualmente'}).`
    case 'credits_over_monthly_limit':
      return `Limite mensal de créditos do FlowPilot atingido (${message || ''}).`
    case 'upload_rights_not_accepted':
      return 'O Google Flow solicitou confirmação dos direitos de upload da imagem e acceptUploadRights está desativado por segurança.'
    case 'agent_mode_on':
      return 'O Google Flow está com o modo Agent ativado, ocultando os controles clássicos. Feche/desative o painel Agent na aba do Flow.'
    case 'references_not_attached':
    case 'character_not_found':
      return `Falha ao anexar imagem/referência no Google Flow: ${message || code}. Confirme se o Chrome do FlowPilot está na tela de criação de um projeto (e se o modelo/modo atual aceita referências anexadas).`
    case 'generation_timeout':
      return message?.trim()
        ? `Tempo limite excedido aguardando a geração no Google Flow (generation_timeout): ${message.trim()}`
        : 'Tempo limite excedido aguardando a geração no Google Flow (generation_timeout).'
    case 'rate_limited':
      // O FlowPilot acrescenta "credits were spent" a toda falha pós-envio; numa recusa o Flow não gera nem cobra.
      return 'O Google Flow recusou o pedido por atividade incomum ou excesso de requisições (rate_limited). Nada foi gerado, e o Flow informa que não cobra por pedidos recusados. Aguarde alguns minutos antes de tentar novamente.'
    case 'post_submit_uncertain':
      return 'O envio pode ter gerado mídia no Flow, mas o resultado exato não foi confirmado. Reconcilie antes de repetir.'
    case 'video_lane_uncertain':
      return 'Geração não enviada: há um vídeo anterior com resultado não confirmado. Confira o Flow e reconecte o conector.'
    case 'submit_not_ready':
      return 'O botão "Start generation" não ficou habilitado no Google Flow (nenhuma geração foi enviada e nenhum crédito foi gasto). Verifique modelo, duração e referências.'
    case 'submit_click_not_received':
      return 'O clique em "Start generation" foi interceptado na aba do Google Flow e nenhum pedido foi enviado (0 créditos gastos). Tente gerar novamente.'
    case 'generation_failed':
      return `O Google Flow falhou ao gerar o resultado: ${message || 'erro desconhecido'}`
    default:
      if (statusCode === 401) {
        return 'Token Bearer do FlowPilot inválido ou ausente (HTTP 401). Verifique %APPDATA%\\FlowPilot\\token.'
      }
      if (statusCode === 403) {
        return 'Host HTTP rejeitado pelo FlowPilot (HTTP 403). Use apenas 127.0.0.1 ou localhost.'
      }
      if (statusCode === 409) {
        return message || 'Conflito no FlowPilot (HTTP 409 — job já ativo).'
      }
      return message?.trim() || (c ? `Erro FlowPilot (${c})` : `Erro HTTP ${statusCode ?? 500}`)
  }
}

export function validateDownloadedMediaBuffer(
  buf: Buffer,
  contentType: string | null | undefined,
  expectedKind: 'image' | 'video',
): { valid: boolean; mimeType: string; reason?: string } {
  if (!buf || buf.length === 0) {
    return { valid: false, mimeType: 'application/octet-stream', reason: 'Arquivo retornado está vazio (0 bytes).' }
  }
  const headAscii = buf.subarray(0, Math.min(64, buf.length)).toString('utf8').trimStart().toLowerCase()
  if (headAscii.startsWith('<!doctype') || headAscii.startsWith('<html') || headAscii.startsWith('{')) {
    return {
      valid: false,
      mimeType: contentType || 'text/plain',
      reason: 'O endpoint retornou HTML/JSON de erro em vez do arquivo de mídia.',
    }
  }

  const isPng =
    buf.length >= 8 &&
    buf[0] === 0x89 &&
    buf[1] === 0x50 &&
    buf[2] === 0x4e &&
    buf[3] === 0x47
  const isJpeg = buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff
  const isWebp =
    buf.length >= 12 &&
    buf.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buf.subarray(8, 12).toString('ascii') === 'WEBP'
  const isGif =
    buf.length >= 6 &&
    (buf.subarray(0, 6).toString('ascii') === 'GIF89a' || buf.subarray(0, 6).toString('ascii') === 'GIF87a')
  const isMp4 = buf.length >= 12 && buf.subarray(4, 8).toString('ascii') === 'ftyp'
  const isWebm =
    buf.length >= 4 &&
    buf[0] === 0x1a &&
    buf[1] === 0x45 &&
    buf[2] === 0xdf &&
    buf[3] === 0xa3

  if (expectedKind === 'image') {
    if (isPng) return { valid: true, mimeType: 'image/png' }
    if (isJpeg) return { valid: true, mimeType: 'image/jpeg' }
    if (isWebp) return { valid: true, mimeType: 'image/webp' }
    if (isGif) return { valid: true, mimeType: 'image/gif' }
    if (contentType?.toLowerCase().startsWith('image/')) {
      return { valid: true, mimeType: contentType.split(';')[0]!.trim() }
    }
    return { valid: false, mimeType: contentType || 'application/octet-stream', reason: 'Assinatura de imagem inválida.' }
  }

  if (isMp4) return { valid: true, mimeType: 'video/mp4' }
  if (isWebm) return { valid: true, mimeType: 'video/webm' }
  if (contentType?.toLowerCase().startsWith('video/')) {
    return { valid: true, mimeType: contentType.split(';')[0]!.trim() }
  }
  return { valid: false, mimeType: contentType || 'application/octet-stream', reason: 'Assinatura de vídeo inválida.' }
}

function emptyDisconnectedCapabilities(error: string): FlowProviderCapabilities {
  return {
    providerId: 'flowpilot',
    providerKind: 'local_http',
    providerLabel: 'Google Flow via FlowPilot (HTTP Local)',
    isMock: false,
    connected: false,
    authenticated: false,
    authHint: error,
    supportsCancelJob: true,
    supportsQueuedCancelOnly: true,
    requiresFlowProjectSelection: true,
    requiresUploadRightsConsent: true,
    acceptUploadRights: false,
    busyWithRunningJob: false,
    chromeRunning: false,
    flowPilotVersion: null,
    flowProjects: [],
    credits: null,
    maxConcurrency: 1,
    maxReferenceImages: 0,
    maxReferenceSizeBytes: 0,
    supportedReferenceMimeTypes: [],
    supportsPriority: false,
    priorities: [],
    directVideo: {
      supported: false,
      supportsReferenceImages: false,
      models: GOOGLE_FLOW_FALLBACK_VIDEO_MODELS,
      durations: [5, 8],
      aspectRatios: ['16:9', '9:16'],
      resolutions: ['720p', '1080p'],
    },
    image: {
      supported: false,
      supportsReferenceImages: false,
      models: GOOGLE_FLOW_FALLBACK_IMAGE_MODELS,
      aspectRatios: ['16:9', '9:16', '1:1'],
      maxVariants: 4,
    },
    imageToVideo: {
      supported: false,
      models: GOOGLE_FLOW_FALLBACK_VIDEO_MODELS,
      durations: [5, 8],
      aspectRatios: ['16:9', '9:16'],
      resolutions: ['720p', '1080p'],
    },
    discoveredAt: new Date().toISOString(),
    error,
  }
}

function isTransientLoopbackSocketError(error: unknown): boolean {
  if (!error || error instanceof FlowPilotHttpError) return false
  const errObj = error as { name?: unknown; message?: unknown; code?: unknown; cause?: unknown }
  const causeObj =
    errObj.cause && typeof errObj.cause === 'object'
      ? (errObj.cause as { code?: unknown; message?: unknown })
      : null
  const name = typeof errObj.name === 'string' ? errObj.name : ''
  if (name === 'AbortError') return false
  const combined = `${String(errObj.message ?? '')} ${String(errObj.code ?? '')} ${String(causeObj?.code ?? '')} ${String(causeObj?.message ?? '')}`
  return /fetch\s+failed|econnreset|und_err_socket|other\s+side\s+closed|socket\s+hang\s+up|epipe|broken\s+pipe/i.test(
    combined,
  )
}

export class FlowPilotHttpError extends Error {
  constructor(
    readonly status: number,
    readonly code: string | null,
    message: string,
  ) {
    super(message)
  }
}

interface SharedConsentedJobsBucket {
  pendingSubmits: number
  activeJobIds: Set<string>
}

/**
 * Rastreamento em nível de módulo (compartilhado entre TODAS as instâncias de `FlowPilotHttpProvider` no processo),
 * indexado pela URL normalizada do FlowPilot. Impede que uma instância resete `acceptUploadRights=false`
 * enquanto outra fila/produção possui um job consentido pendente ou ativo no mesmo endpoint.
 */
const sharedConsentedJobsByUrl = new Map<string, SharedConsentedJobsBucket>()

export function normalizeFlowPilotHttpUrlKey(rawUrl: string): string {
  const clean = (rawUrl || DEFAULT_FLOWPILOT_HTTP_URL).trim()
  try {
    const parsed = new URL(clean)
    const host = parsed.hostname.toLowerCase() === 'localhost' ? '127.0.0.1' : parsed.hostname.toLowerCase()
    const port = parsed.port ? `:${parsed.port}` : ''
    const pathname = parsed.pathname.replace(/\/+$/, '')
    return `${parsed.protocol}//${host}${port}${pathname}`
  } catch {
    return clean.replace(/\/+$/, '').toLowerCase()
  }
}

function getSharedConsentedBucket(rawUrl: string): SharedConsentedJobsBucket {
  const key = normalizeFlowPilotHttpUrlKey(rawUrl)
  let bucket = sharedConsentedJobsByUrl.get(key)
  if (!bucket) {
    bucket = { pendingSubmits: 0, activeJobIds: new Set<string>() }
    sharedConsentedJobsByUrl.set(key, bucket)
  }
  return bucket
}

export function hasPendingConsentedFlowJobs(httpUrl: string = DEFAULT_FLOWPILOT_HTTP_URL): boolean {
  const bucket = sharedConsentedJobsByUrl.get(normalizeFlowPilotHttpUrlKey(httpUrl))
  if (!bucket) return false
  return bucket.pendingSubmits > 0 || bucket.activeJobIds.size > 0
}

/** Somente testes: limpa o rastreamento compartilhado de jobs consentidos. */
export function resetSharedConsentedFlowJobsForTests(): void {
  sharedConsentedJobsByUrl.clear()
}

/**
 * Provedor real do módulo Atlas Flow conectado ao FlowPilot local via HTTP loopback (127.0.0.1:47820).
 * - Nunca expõe Bearer token no renderer, logs ou erros.
 * - Impõe acceptUploadRights=false por padrão e exige consentimento explícito por referência.
 * - Mapeia modelos reais, créditos, projetos do Flow e jobs sequenciais (1 por vez).
 */
// Coalesce only reads that are already in flight. Never cache or replay a generation
// submission, and never share responses across token, endpoint or injected transport.
const flowPilotReads = new WeakMap<typeof fetch, Map<string, Promise<unknown>>>()

/** O FlowPilot recusa o pedido inteiro quando a mesma imagem chega em dois arquivos: mantém só a primeira. */
function dropRepeatedReferenceFiles(paths: string[]): string[] {
  const seen = new Set<string>()
  return paths.filter((file) => {
    let key = file
    try {
      key = createHash('sha256').update(fs.readFileSync(file)).digest('hex')
    } catch {
      /* a validação de arquivo já ocorreu; sem leitura, compara pelo caminho */
    }
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })
}

export class FlowPilotHttpProvider implements FlowProvider {
  readonly id = 'flowpilot'
  readonly kind = 'local_http' as const
  readonly isMock = false
  readonly label = 'Google Flow via FlowPilot (HTTP Local)'

  private readonly fetchImpl: typeof fetch
  private readonly tokenFilePath: string
  private cachedModels: FlowPilotModelDto[] = []
  private cachedProjects: FlowPilotProjectSummary[] = []
  private cachedCredits: FlowPilotCreditsSummary | null = null
  private lastDoctor: FlowPilotDoctorDto | null = null
  private lastCapabilities: FlowProviderCapabilities | null = null
  private lastCapabilitiesAt = 0
  private capabilitiesKey: string | null = null
  private dispatchHealthInFlight: Promise<FlowProviderCapabilities> | null = null
  private lastDispatchHealthAt = 0
  private capabilitiesInFlight: Promise<FlowProviderCapabilities> | null = null

  private static readonly CAPABILITIES_CACHE_TTL_MS = 20_000
  private static readonly DISPATCH_DISCOVERY_TTL_MS = 120_000
  private static readonly DISPATCH_HEALTH_TTL_MS = 5_000

  private getConsentedBucket(): SharedConsentedJobsBucket {
    return getSharedConsentedBucket(this.getConfig().httpUrl || DEFAULT_FLOWPILOT_HTTP_URL)
  }

  getCachedCapabilities(): FlowProviderCapabilities | null {
    if (this.capabilitiesKey !== this.getCapabilitiesKey()) return null
    return this.lastCapabilities
  }

  getLastKnownProfileDir(): string | null {
    if (this.capabilitiesKey !== this.getCapabilitiesKey()) return null
    return this.lastDoctor?.profileDir?.trim() || null
  }

  invalidateCapabilitiesCache(): void {
    this.lastCapabilitiesAt = 0
    this.lastDispatchHealthAt = 0
  }

  invalidateCreditsCache(): void {
    this.cachedCredits = null
    // A geração pode alterar o saldo, mas não torna obsoletos os modelos/projetos.
    // Não exiba um saldo anterior como se fosse atualizado.
    if (this.lastCapabilities) this.lastCapabilities = { ...this.lastCapabilities, credits: null }
  }

  async capabilitiesForDispatch(): Promise<FlowProviderCapabilities> {
    const key = this.getCapabilitiesKey()
    const cached = this.getCachedCapabilities()
    const now = Date.now()
    if (!cached?.connected || !cached.authenticated || !this.lastCapabilitiesAt ||
        now - this.lastCapabilitiesAt >= FlowPilotHttpProvider.DISPATCH_DISCOVERY_TTL_MS) {
      return this.capabilities({ probeMode: 'quick' })
    }
    if (now - Math.max(this.lastDispatchHealthAt, this.lastCapabilitiesAt) <
        FlowPilotHttpProvider.DISPATCH_HEALTH_TTL_MS) return cached
    if (this.dispatchHealthInFlight) return this.dispatchHealthInFlight

    const promise = (async () => {
      let health: Awaited<ReturnType<FlowPilotHttpProvider['getHealth']>>
      try {
        health = await this.getHealth()
      } catch {
        const caps = emptyDisconnectedCapabilities('Serviço FlowPilot local não está respondendo.')
        if (key === this.getCapabilitiesKey()) {
          this.invalidateCapabilitiesCache()
          this.lastCapabilities = caps
        }
        return caps
      }
      if (!health.ok) {
        const caps = emptyDisconnectedCapabilities('FlowPilot /health retornou status inválido.')
        if (key === this.getCapabilitiesKey()) {
          this.invalidateCapabilitiesCache()
          this.lastCapabilities = caps
        }
        return caps
      }
      if (key !== this.getCapabilitiesKey() || !this.lastCapabilitiesAt ||
          health.version !== (cached.flowPilotVersion ?? null) || health.atlasCompat?.healthy === false) {
        return this.capabilities({ probeMode: 'quick', forceRefresh: true })
      }
      // /health não toca a aba do Google Flow. O catálogo mantém sua data real de descoberta.
      const latest = this.getCachedCapabilities()
      if (!latest?.connected || !latest.authenticated) return this.capabilities({ probeMode: 'quick' })
      const maxConcurrency = Math.max(1, Math.floor(Number(health.atlasConcurrency?.maxConcurrency ?? 1)) || 1)
      const caps = {
        ...latest,
        maxConcurrency,
        sameProjectImageConcurrency: Math.max(1, Math.min(maxConcurrency,
          Math.floor(Number(health.atlasConcurrency?.sameProjectImageConcurrency ?? 1)) || 1)),
        sameProjectVideoConcurrency: Math.max(1, Math.min(3, maxConcurrency, Math.floor(Number(health.atlasConcurrency?.sameProjectVideoConcurrency ?? 1)) || 1)),
        supportsImageEdit: Boolean(health.atlasConcurrency?.supportsImageEdit),
      }
      this.lastDispatchHealthAt = Date.now()
      this.lastCapabilities = caps
      return caps
    })().finally(() => {
      if (this.dispatchHealthInFlight === promise) this.dispatchHealthInFlight = null
    })
    this.dispatchHealthInFlight = promise
    return promise
  }

  constructor(
    private readonly getConfig: () => FlowPilotProviderConfig,
    options: { fetchImpl?: typeof fetch; tokenFilePath?: string } = {},
  ) {
    this.fetchImpl = options.fetchImpl ?? globalThis.fetch
    this.tokenFilePath = options.tokenFilePath ?? resolveFlowPilotTokenPath()
  }

  private getValidatedBaseUrl(): URL {
    const raw = (this.getConfig().httpUrl || DEFAULT_FLOWPILOT_HTTP_URL).trim()
    if (!isLoopbackHttpUrl(raw)) {
      throw new Error(
        'Por segurança, o FlowPilot HTTP aceita apenas URL local loopback (127.0.0.1 ou localhost).',
      )
    }
    const parsed = new URL(raw)
    if (parsed.pathname !== '/' && parsed.pathname !== '') {
      parsed.pathname = parsed.pathname.replace(/\/+$/, '')
    }
    return parsed
  }

  private getCapabilitiesKey(): string {
    return JSON.stringify([this.getConfig().httpUrl, this.resolveBearerToken()])
  }

  private resolveBearerToken(): string | null {
    return resolveFlowPilotToken(this.getConfig().authToken, this.tokenFilePath).token
  }

  private requestJson<T>(
    routePath: string,
    opts: {
      method?: 'GET' | 'POST' | 'PUT' | 'DELETE'
      body?: unknown
      requireAuth?: boolean
      timeoutMs?: number
      generation?: FlowGenerationSubmission
    } = {},
  ): Promise<T> {
    const method = opts.method ?? 'GET'
    const shareable = method === 'GET' && !opts.generation &&
      (routePath === '/models' || routePath === '/projects' || routePath === '/credits' || /^\/jobs(?:\/[^/?]+|\?.*)?$/.test(routePath))
    if (!shareable) return this.requestJsonUnshared<T>(routePath, opts)
    let reads = flowPilotReads.get(this.fetchImpl)
    if (!reads) {
      reads = new Map()
      flowPilotReads.set(this.fetchImpl, reads)
    }
    const key = JSON.stringify([this.getValidatedBaseUrl().origin, this.resolveBearerToken(), routePath,
      opts.timeoutMs ?? this.getConfig().timeoutMs ?? 15_000, opts.requireAuth ?? true])
    const current = reads.get(key)
    if (current) return current as Promise<T>
    const promise = this.requestJsonUnshared<T>(routePath, opts).finally(() => {
      if (reads?.get(key) === promise) reads.delete(key)
    })
    reads.set(key, promise)
    return promise
  }

  private async requestJsonUnshared<T>(
    routePath: string,
    opts: {
      method?: 'GET' | 'POST' | 'PUT' | 'DELETE'
      body?: unknown
      requireAuth?: boolean
      timeoutMs?: number
      generation?: FlowGenerationSubmission
    } = {},
  ): Promise<T> {
    const base = this.getValidatedBaseUrl()
    const url = `${base.origin}${routePath}`
    const requireAuth = opts.requireAuth ?? true
    const headers: Record<string, string> = {
      Accept: 'application/json',
      Host: base.host,
    }
    if (requireAuth) {
      const token = this.resolveBearerToken()
      if (!token) {
        throw new FlowPilotHttpError(
          401,
          'missing_token',
          'Token Bearer do FlowPilot não encontrado. Inicie o serviço FlowPilot ou informe o token nas configurações.',
        )
      }
      headers.Authorization = `Bearer ${token}`
    }
    let bodyText: string | undefined
    if (opts.body !== undefined) {
      headers['Content-Type'] = 'application/json'
      bodyText = JSON.stringify(opts.body)
    }

    const method = opts.method ?? 'GET'
    const isIdempotentGet = method === 'GET'
    const maxTransportAttempts = isIdempotentGet ? 2 : 1
    const timeoutMs = opts.timeoutMs ?? this.getConfig().timeoutMs ?? 15_000

    for (let attempt = 1; attempt <= maxTransportAttempts; attempt += 1) {
      const controller = new AbortController()
      const timer =
        timeoutMs > 0 && Number.isFinite(timeoutMs)
          ? setTimeout(() => controller.abort(), timeoutMs)
          : null
      try {
        if (opts.generation) reserveFlowGenerationRequest(path.join(getUserDataPath(), 'flow-generation-limits'), opts.generation)
        const res = await this.fetchImpl(url, {
          method,
          headers,
          body: bodyText,
          ...(timer ? { signal: controller.signal } : {}),
          redirect: 'error',
        })
        const rawText = await res.text()
        let parsed: unknown = null
        try {
          parsed = rawText ? JSON.parse(rawText) : null
        } catch {
          parsed = null
        }
        if (!res.ok) {
          const errObj =
            parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : null
          const nested =
            errObj?.error && typeof errObj.error === 'object'
              ? (errObj.error as Record<string, unknown>)
              : null
          const code =
            (typeof nested?.code === 'string' && nested.code) ||
            (typeof errObj?.code === 'string' && errObj.code) ||
            (typeof errObj?.error === 'string' && errObj.error) ||
            null
          const detailMsg =
            (typeof nested?.message === 'string' && nested.message) ||
            (typeof errObj?.message === 'string' && errObj.message) ||
            rawText.slice(0, 200)
          if (res.status === 401 || code === 'signed_out') {
            this.invalidateCapabilitiesCache()
            this.lastCapabilities = null
          }
          throw new FlowPilotHttpError(
            res.status,
            code,
            translateFlowPilotError(code, detailMsg, res.status),
          )
        }
        return parsed as T
      } catch (err) {
        if (attempt < maxTransportAttempts && isTransientLoopbackSocketError(err)) {
          const retryMs = process.env.VITEST === 'true' ? 10 : 250
          await new Promise((r) => setTimeout(r, retryMs))
          continue
        }
        throw err
      } finally {
        if (timer) clearTimeout(timer)
      }
    }
    throw new Error(`Falha inesperada na requisição HTTP para ${routePath}.`)
  }

  /**
   * Garante que `acceptUploadRights` permaneça false no FlowPilot quando não houver job consentido
   * pendente/ativo em NENHUMA instância deste processo para o mesmo endpoint (mesmo com `force=true`).
   */
  async ensureSafeAcceptUploadRightsFalse(_force = false): Promise<boolean> {
    const bucket = this.getConsentedBucket()
    if (bucket.pendingSubmits > 0 || bucket.activeJobIds.size > 0) {
      return true
    }
    try {
      const cfg = await this.requestJson<Record<string, unknown>>('/config')
      const raw = cfg?.acceptUploadRights
      if (raw === false || raw === 'false') return false
      await this.requestJson('/config/acceptUploadRights', {
        method: 'PUT',
        body: { value: 'false' },
      })
      return false
    } catch {
      return false
    }
  }

  private async setAcceptUploadRightsForConsentedUpload(enabled: boolean): Promise<void> {
    await this.requestJson('/config/acceptUploadRights', {
      method: 'PUT',
      body: { value: enabled ? 'true' : 'false' },
    })
  }

  async getHealth(): Promise<{
    ok: boolean
    version: string | null
    compatHeader?: string | null
    atlasCompat?: {
      hookVersion?: string
      headerValue?: string
      patchedModules?: string[]
      appliedRules?: string[]
      unmatchedRules?: string[]
      healthy?: boolean
    } | null
    atlasConcurrency?: FlowPilotHealthConcurrencyTelemetry | null
  }> {
    const base = this.getValidatedBaseUrl()
    const healthTimeoutMs = this.getConfig().timeoutMs && this.getConfig().timeoutMs! > 0
      ? this.getConfig().timeoutMs!
      : 8_000
    let lastErr: unknown = null
    let abortedByTimeout = false
    for (let attempt = 1; attempt <= 2; attempt += 1) {
      const controller = new AbortController()
      const timer = setTimeout(() => {
        abortedByTimeout = true
        controller.abort()
      }, healthTimeoutMs)
      try {
        const res = await this.fetchImpl(`${base.origin}/health`, {
          method: 'GET',
          redirect: 'error',
          headers: { Accept: 'application/json', Host: base.host },
          signal: controller.signal,
        })
        const rawText = await res.text()
        if (!res.ok) {
          throw new FlowPilotHttpError(
            res.status,
            null,
            translateFlowPilotError(null, rawText.slice(0, 200), res.status),
          )
        }
        const parsed = rawText
          ? (JSON.parse(rawText) as {
            ok?: boolean
            version?: string
            atlasCompat?: {
              hookVersion?: string
              headerValue?: string
              patchedModules?: string[]
              appliedRules?: string[]
              unmatchedRules?: string[]
              healthy?: boolean
            } | null
            atlasConcurrency?: FlowPilotHealthConcurrencyTelemetry | null
          })
          : null
        return {
          ok: Boolean(parsed?.ok),
          version: typeof parsed?.version === 'string' ? parsed.version : null,
          compatHeader: res.headers.get('x-atlas-flowpilot-compat'),
          atlasCompat: parsed?.atlasCompat ?? null,
          atlasConcurrency: parsed?.atlasConcurrency ?? null,
        }
      } catch (err) {
        lastErr = err
        // O AbortError do AbortController pode ter message vazia e `instanceof Error` falha entre
        // realms (mocks/undici); o erro precisa permanecer identificável como timeout (gate 1.2).
        const errName = (err as { name?: unknown })?.name
        const isAbort = errName === 'AbortError' || /abort|timeout/i.test(String((err as Error)?.message ?? ''))
        if (attempt < 2 && (isAbort || isTransientLoopbackSocketError(err))) {
          const retryMs = process.env.VITEST === 'true' ? 10 : 250
          await new Promise((r) => setTimeout(r, retryMs))
          continue
        }
        throw err
      } finally {
        clearTimeout(timer)
      }
    }
    if (abortedByTimeout) {
      throw new Error(
        `FlowPilot não respondeu ao GET /health dentro do tempo limite (${healthTimeoutMs} ms).`,
      )
    }
    throw lastErr
  }

  private resetCapabilitiesIdentity(key: string): void {
    if (this.capabilitiesKey === key) return
    this.cachedModels = []
    this.cachedProjects = []
    this.cachedCredits = null
    this.lastDoctor = null
    this.lastCapabilities = null
    this.lastCapabilitiesAt = 0
    this.lastDispatchHealthAt = 0
    this.capabilitiesKey = key
  }

  async runDoctor(): Promise<FlowPilotDoctorReport> {
    const key = this.getCapabilitiesKey()
    if (this.capabilitiesKey !== key && this.capabilitiesInFlight) {
      await this.capabilitiesInFlight.catch(() => undefined)
    }
    if (key !== this.getCapabilitiesKey()) throw new Error('Configuração do FlowPilot alterada durante o diagnóstico.')
    // The preflight may run doctor before capabilities. Associate the result with
    // the current URL/token so the next discovery can reuse it without crossing profiles.
    this.resetCapabilitiesIdentity(key)
    const acceptUploadRights = await this.ensureSafeAcceptUploadRightsFalse()
    const doc = await this.requestJson<FlowPilotDoctorDto>('/doctor', {
      method: 'POST',
      timeoutMs: Math.max(this.getConfig().timeoutMs ?? 0, 60_000),
    })
    if (key !== this.getCapabilitiesKey() || this.capabilitiesKey !== key) {
      throw new Error('Configuração do FlowPilot alterada durante o diagnóstico.')
    }
    this.lastDoctor = doc
    this.invalidateCapabilitiesCache()
    return {
      chromeRunning: Boolean(doc?.chromeRunning),
      connected: Boolean(doc?.connected),
      signedIn: Boolean(doc?.signedIn),
      profileDir: doc?.profileDir ?? null,
      planName: doc?.planName ?? doc?.plan ?? doc?.tier ?? null,
      benefits: Array.isArray(doc?.benefits) ? doc.benefits.map(String) : undefined,
      message: doc?.message || (doc?.signedIn ? 'Sessão Google Flow pronta.' : 'Login Google necessário.'),
      acceptUploadRights,
      flowpilotVersion: null,
    }
  }

  async runSelftest(timeoutMs = 75_000): Promise<FlowPilotSelftestReport> {
    try {
      const res = await this.requestJson<{
        ok?: boolean
        passed?: boolean
        checks?: Array<{ name?: string; passed?: boolean; ok?: boolean; detail?: string; message?: string }>
        message?: string
      }>('/selftest', {
        method: 'POST',
        timeoutMs: Math.max(15_000, timeoutMs),
      })
      const checks = Array.isArray(res?.checks)
        ? res.checks.map((c) => ({
          name: String(c.name ?? 'check'),
          passed: Boolean(c.passed ?? c.ok),
          detail: c.detail ?? c.message,
        }))
        : []
      return {
        passed: Boolean(res?.passed ?? res?.ok ?? (checks.length > 0 && checks.every((c) => c.passed))),
        checks,
        message: res?.message,
      }
    } catch (error) {
      if (error instanceof FlowPilotHttpError && error.code === 'job_running') {
        return {
          passed: false,
          busyWithRunningJob: true,
          checks: [],
          message: 'Selftest indisponível enquanto um job está em execução no FlowPilot.',
        }
      }
      const msg = error instanceof Error ? error.message : String(error ?? '')
      const isTransient =
        (error instanceof FlowPilotHttpError && (error.status === 502 || error.status === 503 || error.status === 504)) ||
        /abort|timeout|timed?\s*out|excedeu\s+o\s+tempo\s+limite|fetch\s+failed|econnrefused|econnreset|etimedout|socket/i.test(
          msg,
        )
      if (isTransient) {
        return {
          passed: false,
          transientError: true,
          checks: [],
          message: `Falha temporária de comunicação ao verificar a interface do Google Flow (${msg || 'tempo limite excedido'}).`,
        }
      }
      throw error
    }
  }

  async getCredits(readFlowBalance = false): Promise<FlowPilotCreditsSummary | null> {
    try {
      const route = readFlowBalance ? '/credits?flow=1' : '/credits'
      const timeoutMs = readFlowBalance
        ? Math.max(this.getConfig().timeoutMs ?? 25_000, 25_000)
        : 15_000
      const raw = await this.requestJson<FlowPilotCreditsSummary>(route, { timeoutMs })
      this.cachedCredits = raw
      return raw
    } catch (error) {
      if (error instanceof FlowPilotHttpError && error.code === 'job_running' && this.cachedCredits) {
        return this.cachedCredits
      }
      return this.cachedCredits
    }
  }

  getKnownAccountPlanName(): string | null {
    const candidates = [this.cachedCredits?.planName, this.cachedCredits?.plan, this.cachedCredits?.tier,
      this.lastDoctor?.planName, this.lastDoctor?.plan, this.lastDoctor?.tier]
    return candidates.find(value => identifyFlowDownloadPlan(value) !== 'unknown')?.trim() ?? candidates.find((value) => typeof value === 'string' && value.trim())?.trim() ?? null
  }

  async createEmptyFlowProject(requestId: string, title: string): Promise<import('../../../../shared/flowVideo').FlowProjectProvisionReceipt> {
    const receipt = await this.requestJson<import('../../../../shared/flowVideo').FlowProjectProvisionReceipt>('/projects/atlas-create', {
      method: 'POST', body: { requestId, title }, timeoutMs: 120_000,
    })
    if (receipt?.status === 'linked' && receipt.id?.trim() && receipt.title === title) {
      this.cachedProjects = [{ id: receipt.id, title, url: buildFlowProjectUrl(receipt.id)! },
        ...this.cachedProjects.filter(project => project.id !== receipt.id)]
      this.invalidateCapabilitiesCache()
      return receipt
    }
    if (receipt?.status === 'pending' || receipt?.status === 'review') return receipt
    return { status: 'review', reason: 'invalid_receipt' }
  }

  async listFlowProjects(opts?: { requireFresh?: boolean }): Promise<FlowPilotProjectSummary[]> {
    try {
      const res = await this.requestJson<
        | FlowPilotProjectDto[]
        | { projects?: FlowPilotProjectDto[]; items?: FlowPilotProjectDto[] }
      >('/projects', { timeoutMs: 25_000 })
      const list = Array.isArray(res)
        ? res
        : Array.isArray(res?.projects)
          ? res.projects
          : Array.isArray(res?.items)
            ? res.items
            : null
      if (!list && opts?.requireFresh) throw new Error('O FlowPilot não retornou a lista de projetos.')
      if (list) {
        const projects = list.flatMap((project) => {
          const id = project?.id?.trim()
          const title = project?.title?.trim() || project?.name?.trim()
          if (!id || !title) return []
          return [{ ...project, id, title, url: project.url || buildFlowProjectUrl(id)! }]
        })
        if (opts?.requireFresh && projects.length !== list.length) {
          throw new Error('O FlowPilot retornou uma lista incompleta de projetos.')
        }
        this.cachedProjects = projects
      }
      return this.cachedProjects
    } catch (error) {
      if (!opts?.requireFresh && error instanceof FlowPilotHttpError && error.code === 'job_running') {
        return this.cachedProjects
      }
      throw error
    }
  }

  async listProjectMedia(flowProjectId: string, limit = 20): Promise<FlowPilotMediaItem[]> {
    const inspected = await this.inspectProjectMedia(flowProjectId, { limit })
    return inspected.media
  }

  async inspectProjectMedia(
    flowProjectId: string,
    opts: { limit?: number; stopAfterTitle?: string } = {},
  ): Promise<FlowProjectMediaInspection> {
    const limit = Math.max(1, Math.min(100, Math.floor(opts.limit ?? 24)))
    const qs = new URLSearchParams({ project: flowProjectId, limit: String(limit) })
    if (opts.stopAfterTitle?.trim()) {
      qs.set('stopAfterTitle', opts.stopAfterTitle.trim())
    }
    const timeoutMs = Math.min(150_000, Math.max(60_000, limit * 2_500))
    const res = await this.requestJson<
      | {
        project?: { id?: string; name?: string } | string
        items?: unknown[]
        media?: unknown[]
        reachedEnd?: boolean
        queued?: boolean
        gridState?: FlowProjectGridTelemetry | null
      }
      | unknown[]
    >(`/media?${qs.toString()}`, { timeoutMs })

    if (Array.isArray(res)) {
      const media = res
        .map(normalizeFlowPilotMediaItem)
        .filter((item): item is FlowPilotMediaItem => Boolean(item))
      return {
        projectId: flowProjectId,
        media,
        reachedEnd: media.length < limit,
        queued: false,
        gridState: null,
      }
    }

    const rawList = Array.isArray(res?.media)
      ? res.media
      : Array.isArray(res?.items)
        ? res.items
        : []
    const media = rawList
      .map(normalizeFlowPilotMediaItem)
      .filter((item): item is FlowPilotMediaItem => Boolean(item))

    const projObj = res?.project && typeof res.project === 'object' ? res.project : null
    const resolvedProjectId = projObj?.id?.trim() || flowProjectId
    const projectName = projObj?.name?.trim() || undefined
    const reachedEnd =
      typeof res?.reachedEnd === 'boolean' ? res.reachedEnd : media.length < limit
    const gridState: FlowProjectGridTelemetry | null =
      res?.gridState && typeof res.gridState === 'object'
        ? {
          inProgressCount: Math.max(0, Number(res.gridState.inProgressCount) || 0),
          failedTileCount: Math.max(0, Number(res.gridState.failedTileCount) || 0),
          failedMessages: Array.isArray(res.gridState.failedMessages)
            ? res.gridState.failedMessages.map(String).filter(Boolean).slice(0, 6)
            : [],
          videoTileCount: Math.max(0, Number(res.gridState.videoTileCount) || 0),
          checkedAt:
            typeof res.gridState.checkedAt === 'string'
              ? res.gridState.checkedAt
              : new Date().toISOString(),
        }
        : null

    return {
      projectId: resolvedProjectId,
      ...(projectName ? { projectName } : {}),
      media,
      reachedEnd,
      queued: Boolean(res?.queued),
      gridState,
    }
  }

  async downloadExistingMedia(
    mediaId: string,
    flowProjectId: string | undefined,
    destPath: string,
    upscale?: FlowRemoteDownloadQuality,
    options?: { timeoutMs?: number; free1080pOnly?: boolean },
  ): Promise<FlowDownloadedAssetInfo> {
    if (options?.free1080pOnly) {
      if (upscale !== '1080p' || identifyFlowDownloadPlan(this.getKnownAccountPlanName()) === 'free') {
        throw new Error('Aprimoramento automático Full HD indisponível no plano atual.')
      }
      const health = await this.getHealth()
      if (!health.ok || health.atlasCompat?.healthy !== true ||
        !health.atlasCompat.appliedRules?.includes('download.verifyFree1080p')) {
        throw new Error('O FlowPilot ainda não confirmou a proteção de download sem créditos.')
      }
    }
    fs.mkdirSync(path.dirname(destPath), { recursive: true })
    // Usa pasta temporária isolada para que o FlowPilot nunca deixe cópias órfãs (`...-media-<id>.jpg` de 8–11 MB)
    // abandonadas dentro de `06_Imagens` ou `04_Referencias`.
    const stagingDir = fs.mkdtempSync(path.join(os.tmpdir(), options?.free1080pOnly ? 'atlas-flow-free1080-' : 'atlas-flow-dl-'))
    try {
      const res = await this.requestJson<{
        id?: string
        status?: string
        path?: string
        type?: string
      }>('/media/download', {
        method: 'POST',
        body: {
          mediaId,
          ...(flowProjectId ? { project: flowProjectId } : {}),
          outDir: stagingDir,
          ...(upscale ? { upscale } : {}),
        },
        timeoutMs: 120_000,
      })

      // FlowPilot v0.1.x enfileira um job assíncrono de download (HTTP 201 `{ id, status: "queued" }`)
      if (!res?.path && res?.id) {
        const dlJobId = res.id.trim()
        const dlTimeoutMs =
          typeof options?.timeoutMs === 'number' && Number.isFinite(options.timeoutMs) && options.timeoutMs > 0
            ? options.timeoutMs
            : 180_000
        const dlDeadline = Date.now() + dlTimeoutMs
        let lastObservedStatus = 'queued'
        let consecutivePollErrs = 0
        while (Date.now() < dlDeadline) {
          let jobState: FlowProviderJobResult
          try {
            jobState = await this.getJob(dlJobId)
            consecutivePollErrs = 0
          } catch (pollErr) {
            const status = pollErr instanceof FlowPilotHttpError ? pollErr.status : null
            if (status === 404 || status === 401 || status === 403) {
              throw pollErr
            }
            consecutivePollErrs += 1
            if (consecutivePollErrs >= 4) {
              if (lastObservedStatus === 'queued') {
                await this.cancelJob(dlJobId).catch(() => false)
              }
              throw pollErr
            }
            const errWaitMs = process.env.VITEST === 'true' ? 15 : 800 * consecutivePollErrs
            await new Promise((r) => setTimeout(r, errWaitMs))
            continue
          }
          lastObservedStatus = jobState.status
          if (jobState.status === 'completed') {
            if (jobState.assets && jobState.assets.length > 0) {
              return await this.downloadAsset(jobState.assets[0]!, destPath)
            }
            throw new Error(
              `Download assíncrono da mídia "${mediaId}" concluiu no FlowPilot sem arquivos anexados.`,
            )
          }
          if (jobState.status === 'failed' || jobState.status === 'cancelled') {
            throw new Error(
              jobState.errorMessage ||
              `Download assíncrono da mídia "${mediaId}" falhou no FlowPilot (${jobState.status}).`,
            )
          }
          const pollWaitMs =
            process.env.VITEST === 'true'
              ? 20
              : jobState.providerRawStatus === 'downloading'
                ? 500
                : 1_000
          await new Promise((r) => setTimeout(r, pollWaitMs))
        }
        // Evita acumular downloads órfãos na fila do FlowPilot caso o prazo de espera expire enquanto ainda está em queued.
        if (lastObservedStatus === 'queued') {
          await this.cancelJob(dlJobId).catch(() => false)
        }
        throw new Error(
          `Tempo limite (${Math.round(dlTimeoutMs / 1000)}s) aguardando download assíncrono da mídia "${mediaId}" no FlowPilot (${dlJobId}).`,
        )
      }

      const downloadedPath = res?.path?.trim()
      if (!downloadedPath || !fs.existsSync(downloadedPath)) {
        throw new Error('FlowPilot não gravou o arquivo de mídia baixado no disco.')
      }
      const buf = fs.readFileSync(downloadedPath)
      const validation = validateDownloadedMediaBuffer(
        buf,
        undefined,
        res?.type === 'image' ? 'image' : 'video',
      )
      if (!validation.valid) {
        throw new Error(validation.reason || 'Arquivo baixado do FlowPilot inválido.')
      }
      if (path.resolve(downloadedPath).toLowerCase() !== path.resolve(destPath).toLowerCase()) {
        const tmpCopy = `${destPath}.${process.pid}.${Date.now()}.part`
        try {
          fs.copyFileSync(downloadedPath, tmpCopy)
          fs.renameSync(tmpCopy, destPath)
        } catch (err) {
          fs.rmSync(tmpCopy, { force: true })
          throw err
        }
      }
      return {
        filePath: destPath,
        mimeType: validation.mimeType,
        fileSize: buf.length,
      }
    } finally {
      fs.rmSync(stagingDir, { recursive: true, force: true })
    }
  }

  async getStatus(): Promise<FlowProviderConnectionStatus> {
    const caps = await this.capabilities()
    return {
      providerId: this.id,
      kind: this.kind,
      label: this.label,
      isMock: false,
      connected: caps.connected,
      authenticated: caps.authenticated,
      message:
        caps.error ||
        caps.authHint ||
        (caps.connected ? 'FlowPilot conectado ao Google Flow.' : 'FlowPilot desconectado.'),
    }
  }

  async capabilities(
    options: {
      forceRefresh?: boolean
      probeMode?: 'quick' | 'full'
      skipProjects?: boolean
      skipDoctor?: boolean
      knownHealth?: { ok: boolean; version: string | null } | null
    } = {},
  ): Promise<FlowProviderCapabilities> {
    const key = this.getCapabilitiesKey()
    if (this.capabilitiesKey !== key) {
      if (this.capabilitiesInFlight) await this.capabilitiesInFlight.catch(() => undefined)
      if (key !== this.getCapabilitiesKey()) throw new Error('Conexão Flow alterada durante a consulta; atualize as capacidades.')
      this.resetCapabilitiesIdentity(key)
    }
    const now = Date.now()
    if (
      !options.forceRefresh &&
      this.lastCapabilities &&
      now - this.lastCapabilitiesAt < FlowPilotHttpProvider.CAPABILITIES_CACHE_TTL_MS
    ) {
      return this.lastCapabilities
    }
    // Single-flight estrito: mesmo com forceRefresh, nunca dispara duas sondagens concorrentes na mesma aba do Chrome
    if (this.capabilitiesInFlight) {
      return this.capabilitiesInFlight
    }

    const probeMode = options.probeMode ?? 'full'
    const skipProjects = Boolean(options.skipProjects)
    const skipDoctor = Boolean(options.skipDoctor)
    const knownHealth = options.knownHealth ?? null
    const promise = this.fetchCapabilitiesFresh(probeMode, skipProjects, skipDoctor, knownHealth).then((caps) => {
      if (key !== this.getCapabilitiesKey()) {
        this.lastCapabilitiesAt = 0
        throw new Error('Conexão Flow alterada durante a consulta; atualize as capacidades.')
      }
      return caps
    }).finally(() => {
      if (this.capabilitiesInFlight === promise) {
        this.capabilitiesInFlight = null
      }
    })
    this.capabilitiesInFlight = promise
    return promise
  }

  private async fetchCapabilitiesFresh(
    probeMode: 'quick' | 'full',
    skipProjects = false,
    skipDoctor = false,
    knownHealth: { ok: boolean; version: string | null } | null = null,
  ): Promise<FlowProviderCapabilities> {
    const donePerf = startFlowPerfTimer(`flowpilot.capabilities.${probeMode}`)
    try {
      try {
        this.getValidatedBaseUrl()
      } catch (error) {
        const caps = emptyDisconnectedCapabilities(error instanceof Error ? error.message : String(error))
        this.lastCapabilities = caps
        this.lastCapabilitiesAt = Date.now()
        return caps
      }

      let health: {
        ok: boolean
        version: string | null
        atlasConcurrency?: FlowPilotHealthConcurrencyTelemetry | null
      }
      if (knownHealth && knownHealth.ok) {
        health = knownHealth
      } else {
        try {
          health = await this.getHealth()
        } catch {
          const caps = emptyDisconnectedCapabilities(
            'Serviço FlowPilot local não está respondendo em 127.0.0.1:47820. Inicie o serviço FlowPilot antes de conectar.',
          )
          this.lastCapabilities = caps
          this.lastCapabilitiesAt = Date.now()
          return caps
        }
      }

      if (!health.ok) {
        const caps = emptyDisconnectedCapabilities('FlowPilot /health retornou status inválido.')
        this.lastCapabilities = caps
        this.lastCapabilitiesAt = Date.now()
        return caps
      }

      const token = this.resolveBearerToken()
      if (!token) {
        const caps = emptyDisconnectedCapabilities(
          `FlowPilot ativo (v${health.version ?? '?'}), mas o token Bearer não foi encontrado em ${this.tokenFilePath}.`,
        )
        caps.flowPilotVersion = health.version
        this.lastCapabilities = caps
        this.lastCapabilitiesAt = Date.now()
        return caps
      }

      let acceptUploadRights = false
      let doctor: FlowPilotDoctorDto | null = this.lastDoctor
      let busyWithRunningJob = false
      let credits: FlowPilotCreditsSummary | null = this.cachedCredits
      let signedOutError: string | null = null

      if (probeMode === 'quick') {
        // /config não usa Chrome; todas as consultas que tocam a página do Flow (/models, /credits, /projects)
        // rodam ESTRITAMENTE SEQUENCIAIS para evitar contenção na fila única `onPage` do FlowPilot!
        acceptUploadRights = await this.ensureSafeAcceptUploadRightsFalse().catch(() => false)

        const configuredTimeout = this.getConfig().timeoutMs
        const modelsTimeoutMs =
          typeof configuredTimeout === 'number' && Number.isFinite(configuredTimeout) && configuredTimeout > 0
            ? configuredTimeout
            : 95_000
        let modelsTransportError: Error | null = null

        const modelsOutcome = await this.requestJson<unknown>('/models', {
          timeoutMs: modelsTimeoutMs,
        }).then(
          (value) => ({ ok: true as const, value }),
          (reason) => ({ ok: false as const, reason }),
        )
        if (modelsOutcome.ok) {
          const parsedModels = normalizeFlowPilotModelsPayload(modelsOutcome.value)
          if (parsedModels.length > 0) {
            this.cachedModels = parsedModels
          }
        } else if (modelsOutcome.reason instanceof FlowPilotHttpError) {
          if (modelsOutcome.reason.code === 'job_running') busyWithRunningJob = true
          else if (modelsOutcome.reason.code === 'signed_out') {
            signedOutError = modelsOutcome.reason.message
          }
        } else {
          const reasonErr =
            modelsOutcome.reason instanceof Error
              ? modelsOutcome.reason
              : new Error(String(modelsOutcome.reason ?? 'Falha transitória ao consultar /models'))
          modelsTransportError = reasonErr
        }

        // Se /models sofreu timeout/abort sem cache de modelos, evita empilhar /doctor + 2ª chamada /models
        // sobre a fila única `onPage` do Chrome — propaga o erro transitório para backoff progressivo!
        if (modelsTransportError && this.cachedModels.length === 0) {
          const rawReason = modelsTransportError.message || 'timeout'
          const isAbort =
            modelsTransportError.name === 'AbortError' || /abort|timeout|timed?\s*out/i.test(rawReason)
          throw new Error(
            isAbort
              ? `Consulta de modelos do Google Flow (/models) excedeu o tempo limite (${Math.round(modelsTimeoutMs / 1000)}s).`
              : `Falha temporária de comunicação ao consultar modelos do Google Flow (/models): ${rawReason}`,
          )
        }

        if (!signedOutError && !busyWithRunningJob) {
          const freshCredits = await this.getCredits(false).catch(() => null)
          if (freshCredits) credits = freshCredits
        }

        if (!skipProjects && !signedOutError && !busyWithRunningJob) {
          const projectsOutcome = await this.listFlowProjects().then(
            (value) => ({ ok: true as const, value }),
            (reason) => ({ ok: false as const, reason }),
          )
          if (!projectsOutcome.ok && projectsOutcome.reason instanceof FlowPilotHttpError) {
            if (projectsOutcome.reason.code === 'job_running') busyWithRunningJob = true
            else if (projectsOutcome.reason.code === 'signed_out' && !signedOutError) {
              signedOutError = projectsOutcome.reason.message
            }
          }
        }

        if (signedOutError) {
          this.cachedModels = []
          this.cachedProjects = []
          this.cachedCredits = null
          credits = null
          doctor = { signedIn: false, connected: false, chromeRunning: true, message: signedOutError }
          this.lastDoctor = doctor
        }
        const hasLiveSession =
          !signedOutError &&
          (this.cachedModels.length > 0 || this.cachedProjects.length > 0 || busyWithRunningJob)

        if (!hasLiveSession && !doctor) {
          try {
            doctor = await this.requestJson<FlowPilotDoctorDto>('/doctor', {
              method: 'POST',
              timeoutMs: Math.max(25_000, Math.min(modelsTimeoutMs, 45_000)),
            })
            this.lastDoctor = doctor
            if (doctor?.signedIn && this.cachedModels.length === 0) {
              const rawModels = await this.requestJson<unknown>('/models', {
                timeoutMs: modelsTimeoutMs,
              }).catch(() => null)
              const parsedModels = normalizeFlowPilotModelsPayload(rawModels)
              if (parsedModels.length > 0) {
                this.cachedModels = parsedModels
              }
              if (!skipProjects) {
                await this.listFlowProjects().catch(() => undefined)
              }
              const postDoctorCredits = await this.getCredits(false).catch(() => null)
              if (postDoctorCredits) credits = postDoctorCredits
            }
          } catch {
            /* mantém status rápido sem travar UI */
          }
        } else if (hasLiveSession) {
          doctor = {
            ...this.lastDoctor,
            chromeRunning: true,
            connected: true,
            signedIn: true,
            profileDir: this.lastDoctor?.profileDir,
            message: `Google Flow conectado via FlowPilot (v${health.version ?? '0.1.x'}).`,
          }
          this.lastDoctor = doctor
        }
      } else {
        if (skipDoctor && this.lastDoctor?.signedIn) {
          doctor = this.lastDoctor
          acceptUploadRights = hasPendingConsentedFlowJobs(
            this.getConfig().httpUrl || DEFAULT_FLOWPILOT_HTTP_URL,
          )
        } else {
          const [rightsVal, doctorResult] = await Promise.all([
            this.ensureSafeAcceptUploadRightsFalse().catch(() => false),
            this.requestJson<FlowPilotDoctorDto>('/doctor', {
              method: 'POST',
              timeoutMs: this.getConfig().timeoutMs ?? 45_000,
            })
              .then((doc) => ({ ok: true as const, doc }))
              .catch((error) => ({ ok: false as const, error })),
          ])
          acceptUploadRights = rightsVal

          if (doctorResult.ok) {
            doctor = doctorResult.doc
            this.lastDoctor = doctor
          } else if (doctorResult.error instanceof FlowPilotHttpError) {
            if (doctorResult.error.code === 'job_running' || doctorResult.error.status === 409) {
              busyWithRunningJob = true
              doctor = this.lastDoctor ?? {
                chromeRunning: true,
                connected: true,
                signedIn: true,
                message: doctorResult.error.message,
              }
            } else {
              const caps = emptyDisconnectedCapabilities(doctorResult.error.message)
              caps.flowPilotVersion = health.version
              this.lastCapabilities = caps
              this.lastCapabilitiesAt = Date.now()
              return caps
            }
          } else {
            doctor = this.lastDoctor
          }
        }

        if (doctor?.signedIn) {
          const loadBrowserMeta = async () => {
            try {
              const rawModels = await this.requestJson<unknown>('/models', {
                timeoutMs: Math.max(60_000, this.getConfig().timeoutMs ?? 60_000),
              })
              const parsedModels = normalizeFlowPilotModelsPayload(rawModels)
              if (parsedModels.length > 0) {
                this.cachedModels = parsedModels
              }
            } catch (err) {
              if (err instanceof FlowPilotHttpError && (err.code === 'job_running' || err.status === 409)) {
                busyWithRunningJob = true
              }
            }
            if (!skipProjects) {
              try {
                await this.listFlowProjects()
              } catch (err) {
                if (err instanceof FlowPilotHttpError && (err.code === 'job_running' || err.status === 409)) {
                  busyWithRunningJob = true
                }
              }
            }
          }

          const [, creditsVal] = await Promise.all([loadBrowserMeta(), this.getCredits(false)])
          credits = creditsVal
        } else {
          const [rawModels, creditsVal] = await Promise.all([
            this.requestJson<unknown>('/models', { timeoutMs: 8_000 }).catch(() => null),
            this.getCredits(false),
          ])
          const parsedModels = normalizeFlowPilotModelsPayload(rawModels)
          if (parsedModels.length > 0) {
            this.cachedModels = parsedModels
          }
          credits = creditsVal
        }
      }

      const mappedModels: FlowProviderModelOption[] = this.cachedModels
        .map(mapFlowPilotModelDto)
        .filter((m): m is FlowProviderModelOption => Boolean(m))

      const discoveredVideoModels = mappedModels.filter((m) => m.supportsVideo)
      const discoveredImageModels = mappedModels.filter((m) => m.supportsImage)

      const videoModels = mergeUniqueModelOptions(
        discoveredVideoModels,
        GOOGLE_FLOW_FALLBACK_VIDEO_MODELS,
      )
      const imageModels = mergeUniqueModelOptions(
        discoveredImageModels,
        GOOGLE_FLOW_FALLBACK_IMAGE_MODELS,
      )

      const unionNums = (lists: Array<number[] | undefined>) =>
        [...new Set(lists.flatMap((l) => l ?? []))].sort((a, b) => a - b)
      const unionStrs = (lists: Array<string[] | undefined>, fallback: string[]) => {
        const merged = [...new Set(lists.flatMap((l) => l ?? []))]
        return merged.length > 0 ? merged : fallback
      }

      const signedIn = Boolean(doctor?.signedIn)
      const caps: FlowProviderCapabilities = {
        providerId: this.id,
        providerKind: this.kind,
        providerLabel: this.label,
        isMock: false,
        connected: Boolean(health.ok && (doctor?.connected || signedIn)),
        authenticated: signedIn,
        authHint: signedIn
          ? doctor?.message || `Google Flow conectado via FlowPilot (v${health.version ?? '0.1.x'}).`
          : doctor?.message ||
          'Chrome do FlowPilot sem sessão autenticada no Google Flow. Faça login manualmente pelo FlowPilot antes de gerar.',
        supportsCancelJob: true,
        supportsQueuedCancelOnly: true,
        requiresFlowProjectSelection: true,
        requiresUploadRightsConsent: true,
        acceptUploadRights,
        busyWithRunningJob,
        chromeRunning: Boolean(doctor?.chromeRunning),
        profileDir: doctor?.profileDir ?? this.getLastKnownProfileDir() ?? null,
        flowPilotVersion: health.version,
        flowProjects: this.cachedProjects,
        credits,
        // Máximo EFETIVO informado pelo hook de concorrência do FlowPilot (1 quando desligado ou sem o hook).
        maxConcurrency: Math.max(1, Math.floor(Number(health.atlasConcurrency?.maxConcurrency ?? 1)) || 1),
        sameProjectImageConcurrency: Math.max(
          1,
          Math.min(
            Math.max(1, Math.floor(Number(health.atlasConcurrency?.maxConcurrency ?? 1)) || 1),
            Math.floor(Number(health.atlasConcurrency?.sameProjectImageConcurrency ?? 1)) || 1,
          ),
        ),
        sameProjectVideoConcurrency: Math.max(1, Math.min(3,
          Math.floor(Number(health.atlasConcurrency?.maxConcurrency ?? 1)) || 1,
          Math.floor(Number(health.atlasConcurrency?.sameProjectVideoConcurrency ?? 1)) || 1)),
        supportsImageEdit: Boolean(health.atlasConcurrency?.supportsImageEdit),
        maxReferenceImages: 10,
        maxReferenceSizeBytes: 25 * 1024 * 1024,
        supportedReferenceMimeTypes: ['image/png', 'image/jpeg', 'image/webp'],
        supportsPriority: false,
        priorities: [],
        directVideo: {
          supported: signedIn,
          supportsReferenceImages: true,
          models: videoModels,
          discoveredModels: discoveredVideoModels,
          durations: unionNums(videoModels.map((m) => m.durations)),
          aspectRatios: unionStrs(videoModels.map((m) => m.aspectRatios), ['16:9', '9:16']),
          resolutions: unionStrs(videoModels.map((m) => m.resolutions), ['720p', '1080p']),
        },
        image: {
          supported: signedIn,
          supportsReferenceImages: true,
          models: imageModels,
          discoveredModels: discoveredImageModels,
          aspectRatios: unionStrs(imageModels.map((m) => m.aspectRatios), ['16:9', '9:16', '1:1']),
          maxVariants: 4,
        },
        imageToVideo: {
          supported: signedIn,
          models: videoModels,
          discoveredModels: discoveredVideoModels,
          durations: unionNums(videoModels.map((m) => m.durations)),
          aspectRatios: unionStrs(videoModels.map((m) => m.aspectRatios), ['16:9', '9:16']),
          resolutions: unionStrs(videoModels.map((m) => m.resolutions), ['720p', '1080p']),
        },
        discoveredAt: new Date().toISOString(),
        error: signedIn ? null : doctor?.message || 'Login no Google Flow necessário no FlowPilot.',
      }
      this.lastCapabilities = caps
      this.lastCapabilitiesAt = Date.now()
      return caps
    } finally {
      donePerf()
    }
  }

  private validateLocalReferenceFile(filePath: string, label: string): string {
    const clean = filePath?.trim()
    if (!clean || !path.isAbsolute(clean)) {
      throw new Error(`Caminho inválido para ${label}: apenas arquivos locais autorizados são aceitos.`)
    }
    const allowedFn = this.getConfig().isAllowedLocalFile
    if (allowedFn && !allowedFn(clean)) {
      throw new Error(`Acesso negado a ${label} fora dos registros do projeto no Atlas.`)
    }
    if (!fs.existsSync(clean) || !fs.statSync(clean).isFile()) {
      throw new Error(`Arquivo de ${label} não encontrado no disco: ${path.basename(clean)}`)
    }
    return path.resolve(clean)
  }

  /** Optional, non-generating upload. Older sidecars simply keep the normal attach path. */
  async prepareProjectReferences(project: string, refs: readonly FlowProjectImageItem[]): Promise<boolean> {
    if (!/^[A-Za-z0-9-]{1,128}$/.test(project) || !refs.length || refs.length > 4 ||
      refs.some(ref => ref.approvalStatus !== 'approved' || !ref.reusable || !ref.uploadRightsConsented || !ref.exists)) return false
    const ingredients = refs.map(ref => this.validateLocalReferenceFile(ref.localPath, ref.name))
    const health = await this.getHealth()
    if (!health.ok || health.atlasConcurrency?.supportsReferencePrewarm !== true) return false
    const result = await this.requestJson<{ prepared?: boolean; count?: number }>('/media/prepare-references', {
      method: 'POST', body: { project, ingredients, acceptUploadRights: true }, timeoutMs: 120_000,
    })
    return result?.prepared === true && result.count === ingredients.length
  }

  private buildProjectFields(flowProjectId?: string | null, flowNewProjectTitle?: string | null) {
    if (flowProjectId?.trim()) {
      return { project: flowProjectId.trim() }
    }
    if (flowNewProjectTitle?.trim()) {
      return { newProject: flowNewProjectTitle.trim() }
    }
    throw new Error(
      'Selecione explicitamente um projeto existente do Google Flow ou marque "Criar novo projeto no Flow" antes de enviar.',
    )
  }

  async submitImage(req: FlowImageSubmitRequest): Promise<FlowJobSubmission> {
    const ingredientPaths = dropRepeatedReferenceFiles(req.references.map((r) => {
      if (!r.uploadRightsConsented) {
        throw new Error(
          `Consentimento de direitos de upload obrigatório para a referência "${r.name}" antes de enviar ao Google Flow.`,
        )
      }
      return this.validateLocalReferenceFile(r.localPath, `referência "${r.name}"`)
    }))

    if (ingredientPaths.length > 0 && !req.uploadRightsConsented) {
      throw new Error(
        'Confirme os direitos de upload das referências antes de enviar ao FlowPilot.',
      )
    }

    const projectField = this.buildProjectFields(req.flowProjectId, req.flowNewProjectTitle)
    const bucket = this.getConsentedBucket()

    // Só ativa temporariamente durante o envio/execução do job se TODAS as referências tiverem consentimento explícito;
    // mantém ativo enquanto o job roda no FlowPilot e restaura para false ao concluir/falhar (quando nenhum outro job consentido estiver ativo).
    let temporarilyAcceptedRights = false
    let pendingSlotClaimed = false
    if (ingredientPaths.length > 0 && req.uploadRightsConsented) {
      bucket.pendingSubmits += 1
      pendingSlotClaimed = true
      try {
        await this.setAcceptUploadRightsForConsentedUpload(true)
        temporarilyAcceptedRights = true
      } catch (err) {
        bucket.pendingSubmits = Math.max(0, bucket.pendingSubmits - 1)
        pendingSlotClaimed = false
        throw err
      }
    } else {
      await this.ensureSafeAcceptUploadRightsFalse()
    }

    try {
      // Sem `upscale`, o FlowPilot escolhe 4K primeiro (upscaler lento no servidor do Flow, 15-25s+).
      // `original` baixa na resolução nativa instantânea (~1376x768) em <1s.
      const payload: Record<string, unknown> = {
        type: 'image',
        prompt: req.prompt,
        outputs: Math.max(1, Math.min(4, Math.floor(req.variants || 1))),
        ...projectField,
        ...(req.settings.imageModel ? { model: req.settings.imageModel } : {}),
        ...(req.settings.aspectRatio ? { ratio: req.settings.aspectRatio } : {}),
        upscale: 'original',
        ...(ingredientPaths.length > 0 ? { ingredients: ingredientPaths } : {}),
        ...(() => {
          const maxCredits = req.maxCreditsPerJob ?? req.settings.maxCreditsPerJob
          return typeof maxCredits === 'number' && Number.isFinite(maxCredits) && maxCredits >= 0 ? { maxCredits } : {}
        })(),
      }

      const job = await this.requestJson<FlowPilotJobDto>('/jobs', {
        method: 'POST',
        body: payload,
        timeoutMs: 30_000,
        generation: { projectId: req.projectId, flowProjectId: projectField.project, requestId: req.idempotencyKey, kind: 'image' },
      })

      if (!job?.id) {
        throw new Error('[UNCERTAIN_SUBMIT] FlowPilot não retornou um ID de job após POST /jobs.')
      }

      if (temporarilyAcceptedRights) {
        bucket.activeJobIds.add(job.id)
      }

      return {
        externalJobId: job.id,
        acceptedAt: new Date().toISOString(),
        status: job.status === 'queued' || job.status === 'running' ? job.status : undefined,
        resolvedFlowProjectId: extractFlowProjectIdFromDto(job) ?? projectField.project,
        resolvedFlowProjectTitle: projectField.newProject ?? null,
      }
    } catch (error) {
      if (pendingSlotClaimed) {
        bucket.pendingSubmits = Math.max(0, bucket.pendingSubmits - 1)
        pendingSlotClaimed = false
      }
      if (temporarilyAcceptedRights) {
        await this.ensureSafeAcceptUploadRightsFalse()
      }
      throw error
    } finally {
      if (pendingSlotClaimed) {
        bucket.pendingSubmits = Math.max(0, bucket.pendingSubmits - 1)
        pendingSlotClaimed = false
      }
    }
  }

  async submitImageEdit(req: FlowImageEditSubmitRequest): Promise<FlowJobSubmission> {
    const cleanProjectId = req.flowProjectId?.trim()
    const cleanMediaId = req.sourceMediaId?.trim()
    const cleanPrompt = req.prompt?.trim()
    if (!cleanProjectId || !cleanMediaId || !cleanPrompt) {
      throw new Error(
        'Edição cirúrgica no Google Flow exige flowProjectId, sourceMediaId e instrução de correção.',
      )
    }

    const ingredientPaths = (req.references ?? []).map((r) => {
      if (!r.uploadRightsConsented) {
        throw new Error(
          `Consentimento de direitos de upload obrigatório para a referência "${r.name}" antes de editar no Google Flow.`,
        )
      }
      return this.validateLocalReferenceFile(r.localPath, `referência "${r.name}"`)
    })

    if (ingredientPaths.length > 0 && !req.uploadRightsConsented) {
      throw new Error(
        'Confirme os direitos de upload das referências antes de enviar a edição cirúrgica ao FlowPilot.',
      )
    }

    const bucket = this.getConsentedBucket()
    let temporarilyAcceptedRights = false
    let pendingSlotClaimed = false
    if (ingredientPaths.length > 0 && req.uploadRightsConsented) {
      bucket.pendingSubmits += 1
      pendingSlotClaimed = true
      try {
        await this.setAcceptUploadRightsForConsentedUpload(true)
        temporarilyAcceptedRights = true
      } catch (err) {
        bucket.pendingSubmits = Math.max(0, bucket.pendingSubmits - 1)
        pendingSlotClaimed = false
        throw err
      }
    } else {
      await this.ensureSafeAcceptUploadRightsFalse()
    }

    try {
      const resolvedMaxCredits =
        typeof req.maxCreditsPerJob === 'number' && Number.isFinite(req.maxCreditsPerJob) && req.maxCreditsPerJob >= 0
          ? req.maxCreditsPerJob
          : typeof req.settings.maxCreditsPerJob === 'number' &&
              Number.isFinite(req.settings.maxCreditsPerJob) &&
              req.settings.maxCreditsPerJob >= 0
            ? req.settings.maxCreditsPerJob
            : 0

      const payload: Record<string, unknown> = {
        project: cleanProjectId,
        mediaId: cleanMediaId,
        prompt: cleanPrompt,
        upscale: 'original',
        maxCredits: resolvedMaxCredits,
        ...(req.settings.imageModel ? { model: req.settings.imageModel } : {}),
        ...(ingredientPaths.length > 0 ? { ingredients: ingredientPaths } : {}),
      }

      const job = await this.requestJson<FlowPilotJobDto>('/media/edit', {
        method: 'POST',
        body: payload,
        timeoutMs: 30_000,
        generation: { projectId: req.projectId, flowProjectId: cleanProjectId, requestId: req.idempotencyKey, kind: 'image_edit' },
      })

      if (!job?.id) {
        throw new Error('[UNCERTAIN_SUBMIT] FlowPilot não retornou um ID de job após POST /media/edit.')
      }

      if (temporarilyAcceptedRights) {
        bucket.activeJobIds.add(job.id)
      }

      return {
        externalJobId: job.id,
        acceptedAt: new Date().toISOString(),
        status: job.status === 'queued' || job.status === 'running' ? job.status : undefined,
        resolvedFlowProjectId: extractFlowProjectIdFromDto(job) ?? cleanProjectId,
        resolvedFlowProjectTitle: null,
      }
    } catch (error) {
      if (pendingSlotClaimed) {
        bucket.pendingSubmits = Math.max(0, bucket.pendingSubmits - 1)
        pendingSlotClaimed = false
      }
      if (temporarilyAcceptedRights) {
        await this.ensureSafeAcceptUploadRightsFalse()
      }
      throw error
    } finally {
      if (pendingSlotClaimed) {
        bucket.pendingSubmits = Math.max(0, bucket.pendingSubmits - 1)
        pendingSlotClaimed = false
      }
    }
  }

  async submitVideo(req: FlowVideoSubmitRequest): Promise<FlowJobSubmission> {
    const projectField = this.buildProjectFields(req.flowProjectId, req.flowNewProjectTitle)
    const bucket = this.getConsentedBucket()

    let startFramePath: string | undefined
    let ingredientPaths: string[] = []
    let needsUploadRightsConsent = false

    if (req.mode === 'image_to_video') {
      if (!req.sourceImagePath) {
        throw new Error('Cena em modo Imagem + Animar exige imagem aprovada de origem.')
      }
      startFramePath = this.validateLocalReferenceFile(req.sourceImagePath, 'startFrame da cena')
      // FlowPilot proíbe misturar startFrame com ingredients no mesmo job (framesExclusive)
      ingredientPaths = []
      if (!req.uploadRightsConsented) {
        throw new Error(
          'Confirme os direitos de upload da imagem-base (startFrame) antes de animar no Google Flow.',
        )
      }
      needsUploadRightsConsent = true
    } else if (req.references.length > 0) {
      ingredientPaths = dropRepeatedReferenceFiles(req.references.map((r) => {
        if (!r.uploadRightsConsented) {
          throw new Error(
            `Consentimento de direitos de upload obrigatório para a referência "${r.name}" antes de enviar ao Google Flow.`,
          )
        }
        return this.validateLocalReferenceFile(r.localPath, `referência "${r.name}"`)
      }))
      if (!req.uploadRightsConsented) {
        throw new Error(
          'Confirme os direitos de upload das referências antes de enviar ao FlowPilot.',
        )
      }
      needsUploadRightsConsent = true
    }

    let temporarilyAcceptedRights = false
    let pendingSlotClaimed = false
    if (needsUploadRightsConsent && req.uploadRightsConsented) {
      bucket.pendingSubmits += 1
      pendingSlotClaimed = true
      try {
        await this.setAcceptUploadRightsForConsentedUpload(true)
        temporarilyAcceptedRights = true
      } catch (err) {
        bucket.pendingSubmits = Math.max(0, bucket.pendingSubmits - 1)
        pendingSlotClaimed = false
        throw err
      }
    } else {
      await this.ensureSafeAcceptUploadRightsFalse()
    }

    try {
      // Proteção financeira: quando `upscale` é omitido no FlowPilot, ele seleciona
      // automaticamente o maior tier do plano (ex: 4K = +50 créditos). O padrão seguro
      // para vídeos é sempre `original` (720p, 0 créditos extras de upscale).
      const resolvedUpscale = req.settings.videoDownloadQuality ?? 'original'
      // Veo 3.1 Lite (inclusive Lower Priority) gera nativamente em 720p.
      // O composer pode não oferecer um seletor de resolução nesse modelo. Não
      // force um clique inexistente; mantenha o valor na cena/estimativa e envie
      // apenas o upscale separado. Outros modelos/resoluções continuam estritos.
      const nativeLite720p = req.settings.resolution?.trim().toLowerCase() === '720p' &&
        /^veo\s*3\.1\s*[-–—]?\s*lite(?:\s*\[\s*lower priority\s*\])?$/i.test(req.settings.videoModel?.trim() ?? '')
      const requestedResolution = nativeLite720p ? null : req.settings.resolution

      const rawDuration =
        typeof req.settings.durationSec === 'number' &&
        Number.isInteger(req.settings.durationSec) &&
        req.settings.durationSec > 0
          ? req.settings.durationSec
          : null
      const effectiveDuration = resolveEffectiveFlowDirectVideoDuration({
        mode: req.mode,
        hasIngredients: ingredientPaths.length > 0,
        videoModel: req.settings.videoModel,
        durationSec: rawDuration,
      })

      const payload: Record<string, unknown> = {
        type: 'video',
        prompt: req.prompt,
        outputs: 1,
        ...projectField,
        ...(req.settings.videoModel ? { model: req.settings.videoModel } : {}),
        ...(req.settings.aspectRatio ? { ratio: req.settings.aspectRatio } : {}),
        ...(requestedResolution ? { resolution: requestedResolution } : {}),
        ...(effectiveDuration !== null ? { duration: effectiveDuration } : {}),
        upscale: resolvedUpscale,
        ...(startFramePath ? { startFrame: startFramePath } : {}),
        ...(ingredientPaths.length > 0 ? { ingredients: ingredientPaths } : {}),
        ...(() => {
          const resolvedMaxCredits = req.maxCreditsPerJob ?? req.settings.maxCreditsPerJob
          return typeof resolvedMaxCredits === 'number' &&
            Number.isFinite(resolvedMaxCredits) &&
            resolvedMaxCredits >= 0
            ? { maxCredits: resolvedMaxCredits }
            : {}
        })(),
      }

      const job = await this.requestJson<FlowPilotJobDto>('/jobs', {
        method: 'POST',
        body: payload,
        timeoutMs: 30_000,
        generation: { projectId: req.projectId, flowProjectId: projectField.project, requestId: req.idempotencyKey, kind: 'video' },
      })

      if (!job?.id) {
        throw new Error('[UNCERTAIN_SUBMIT] FlowPilot não retornou um ID de job após POST /jobs.')
      }

      if (temporarilyAcceptedRights) {
        bucket.activeJobIds.add(job.id)
      }

      return {
        externalJobId: job.id,
        acceptedAt: new Date().toISOString(),
        status: job.status === 'queued' || job.status === 'running' ? job.status : undefined,
        resolvedFlowProjectId: extractFlowProjectIdFromDto(job) ?? projectField.project,
        resolvedFlowProjectTitle: projectField.newProject ?? null,
      }
    } catch (error) {
      if (pendingSlotClaimed) {
        bucket.pendingSubmits = Math.max(0, bucket.pendingSubmits - 1)
        pendingSlotClaimed = false
      }
      if (temporarilyAcceptedRights) {
        await this.ensureSafeAcceptUploadRightsFalse()
      }
      throw error
    } finally {
      if (pendingSlotClaimed) {
        bucket.pendingSubmits = Math.max(0, bucket.pendingSubmits - 1)
        pendingSlotClaimed = false
      }
    }
  }

  async listJobs(filter?: { status?: string; limit?: number }): Promise<FlowProviderJobResult[]> {
    const qs = new URLSearchParams()
    if (filter?.status) qs.set('status', filter.status)
    if (typeof filter?.limit === 'number' && filter.limit > 0) qs.set('limit', String(filter.limit))
    const query = qs.toString()
    const raw = await this.requestJson<
      FlowPilotJobDto[] | { jobs?: FlowPilotJobDto[]; items?: FlowPilotJobDto[] }
    >(`/jobs${query ? `?${query}` : ''}`, { timeoutMs: 15_000 })
    const dtos = Array.isArray(raw)
      ? raw
      : Array.isArray(raw?.jobs)
        ? raw.jobs
        : Array.isArray(raw?.items)
          ? raw.items
          : []
    return dtos
      .filter((j) => Boolean(j?.id))
      .map((j) => {
        const rawStatus = (j.status ?? '').toLowerCase()
        const recovered = recoverGeneratedImages(j)
        const status: FlowProviderJobResult['status'] = recovered ? 'completed' :
          rawStatus === 'queued'
            ? 'queued'
            : rawStatus === 'running' || rawStatus === 'downloading'
              ? 'running'
              : rawStatus === 'done'
                ? 'completed'
                : rawStatus === 'cancelled'
                  ? 'cancelled'
                  : 'failed'
        const externalJobId = String(j.id)
        const assets: FlowRemoteAssetRef[] | undefined = recovered ?? (
          status === 'completed' && Array.isArray(j.results) && j.results.length > 0
            ? j.results.map((r, index) => {
                const isImg = r.type === 'image'
                const ext = path.extname(r.path ?? '').toLowerCase()
                const mimeType = isImg
                  ? ext === '.jpg' || ext === '.jpeg'
                    ? 'image/jpeg'
                    : ext === '.webp'
                      ? 'image/webp'
                      : 'image/png'
                  : ext === '.webm'
                    ? 'video/webm'
                    : 'video/mp4'
                return {
                  id: r.mediaId || `${externalJobId}:${index}`,
                  uri: `/jobs/${encodeURIComponent(externalJobId)}/files/${index}`,
                  mimeType,
                  fileName: r.path ? path.basename(r.path) : undefined,
                  metadata: {
                    flowpilotJobId: externalJobId,
                    fileIndex: index,
                    mediaId: r.mediaId ?? null,
                    remoteFlowPilotPath: r.path ?? null,
                    modelUsed: j.modelUsed ?? null,
                    creditsUsed: j.credits ?? null,
                  },
                }
              })
            : undefined)
        const reqTypeRaw = (j.request?.type ?? '').toLowerCase()
        const requestType: FlowProviderJobResult['requestType'] =
          reqTypeRaw === 'image' || reqTypeRaw === 'video' || reqTypeRaw === 'download'
            ? reqTypeRaw
            : null
        return {
          externalJobId,
          status,
          providerRawStatus: rawStatus || null,
          stageLabel:
            rawStatus === 'downloading'
              ? 'Baixando mídia do Flow'
              : rawStatus === 'running'
                ? 'Gerando no Google Flow'
                : rawStatus === 'queued'
                  ? 'Na fila do FlowPilot'
                  : null,
          ...(assets ? { assets } : {}),
          creditsUsed: typeof j.credits === 'number' ? j.credits : null,
          modelUsed: typeof j.modelUsed === 'string' && j.modelUsed.trim() ? j.modelUsed.trim() : null,
          flowProjectId: extractFlowProjectIdFromDto(j),
          startFrameFileName: extractStartFrameBaseName(j.request?.startFrame),
          promptText: typeof j.request?.prompt === 'string' && j.request.prompt.trim() ? j.request.prompt.trim() : null,
          createdAt: typeof j.createdAt === 'string' ? j.createdAt : null,
          startedAt: typeof j.startedAt === 'string' ? j.startedAt : null,
          finishedAt: typeof j.finishedAt === 'string' ? j.finishedAt : null,
          requestType,
          providerTimings: extractProviderJobTimingsFromDto(j),
          errorCode: status === 'failed' ? (j.error?.code ?? null) : null,
          errorMessage:
            status === 'failed'
              ? translateFlowPilotError(j.error?.code, j.error?.message, undefined)
              : null,
        }
      })
  }

  private readonly jobReads = new Map<string, Promise<FlowProviderJobResult>>()

  async getJob(externalJobId: string): Promise<FlowProviderJobResult> {
    const key = JSON.stringify([this.getConfig().httpUrl, this.resolveBearerToken(), externalJobId])
    const current = this.jobReads.get(key)
    if (current) return current
    const promise = this.fetchJob(externalJobId).finally(() => {
      if (this.jobReads.get(key) === promise) this.jobReads.delete(key)
    })
    this.jobReads.set(key, promise)
    return promise
  }

  private async fetchJob(externalJobId: string): Promise<FlowProviderJobResult> {
    const job = await this.requestJson<FlowPilotJobDto>(
      `/jobs/${encodeURIComponent(externalJobId)}`,
      { timeoutMs: 20_000 },
    )
    const rawStatus = (job?.status ?? '').toLowerCase()
    if (!job?.id || job.id !== externalJobId || !['queued', 'running', 'downloading', 'cancelled', 'done', 'failed', 'error', 'interrupted'].includes(rawStatus)) {
      throw new Error('Resposta de status FlowPilot sem identificação válida do job.')
    }
    const commonMeta = {
      flowProjectId: extractFlowProjectIdFromDto(job),
      startFrameFileName: extractStartFrameBaseName(job?.request?.startFrame),
      promptText:
        typeof job?.request?.prompt === 'string' && job.request.prompt.trim()
          ? job.request.prompt.trim()
          : null,
      createdAt: typeof job?.createdAt === 'string' ? job.createdAt : null,
      startedAt: typeof job?.startedAt === 'string' ? job.startedAt : null,
      finishedAt: typeof job?.finishedAt === 'string' ? job.finishedAt : null,
      providerTimings: extractProviderJobTimingsFromDto(job),
      modelUsed:
        typeof job?.modelUsed === 'string' && job.modelUsed.trim()
          ? job.modelUsed.trim()
          : typeof job?.request?.model === 'string' && job.request.model.trim()
            ? job.request.model.trim()
            : null,
    }

    if (rawStatus === 'queued') {
      return { externalJobId, status: 'queued', providerRawStatus: rawStatus, stageLabel: 'Na fila do FlowPilot', ...commonMeta }
    }
    if (rawStatus === 'running' || rawStatus === 'downloading') {
      return {
        externalJobId,
        status: 'running',
        providerRawStatus: rawStatus,
        stageLabel: rawStatus === 'downloading' ? 'Baixando mídia do Flow' : 'Gerando no Google Flow',
        ...commonMeta,
      }
    }
    if (rawStatus === 'cancelled') {
      const wasConsented = this.getConsentedBucket().activeJobIds.delete(externalJobId)
      if (wasConsented) await this.ensureSafeAcceptUploadRightsFalse()
      return { externalJobId, status: 'cancelled', providerRawStatus: rawStatus, ...commonMeta }
    }
    if (rawStatus === 'done') {
      const wasConsented = this.getConsentedBucket().activeJobIds.delete(externalJobId)
      if (wasConsented) await this.ensureSafeAcceptUploadRightsFalse()
      const assets: FlowRemoteAssetRef[] = (job.results ?? []).map((r, index) => {
        const isImg = r.type === 'image'
        const ext = path.extname(r.path ?? '').toLowerCase()
        const mimeType = isImg
          ? ext === '.jpg' || ext === '.jpeg'
            ? 'image/jpeg'
            : ext === '.webp'
              ? 'image/webp'
              : 'image/png'
          : ext === '.webm'
            ? 'video/webm'
            : 'video/mp4'
        return {
          id: r.mediaId || `${externalJobId}:${index}`,
          uri: `/jobs/${encodeURIComponent(externalJobId)}/files/${index}`,
          mimeType,
          fileName: r.path ? path.basename(r.path) : undefined,
          metadata: {
            flowpilotJobId: externalJobId,
            flowProjectId: commonMeta.flowProjectId,
            fileIndex: index,
            mediaId: r.mediaId ?? null,
            remoteFlowPilotPath: r.path ?? null,
            modelUsed: commonMeta.modelUsed,
            note: job.note ?? null,
            creditsUsed: job.credits ?? null,
            flowBalanceAfter: job.balance ?? null,
          },
        }
      })
      return {
        externalJobId,
        status: 'completed',
        providerRawStatus: rawStatus,
        assets,
        creditsUsed: typeof job.credits === 'number' ? job.credits : null,
        ...commonMeta,
      }
    }

    const wasConsented = this.getConsentedBucket().activeJobIds.delete(externalJobId)
    if (wasConsented) await this.ensureSafeAcceptUploadRightsFalse()
    if (job?.error?.code === 'signed_out') {
      this.invalidateCapabilitiesCache()
      this.lastCapabilities = null
    }
    const recovered = recoverGeneratedImages(job)
    if (recovered) return { externalJobId, status: 'completed', providerRawStatus: rawStatus, assets: recovered, creditsUsed: job.credits, ...commonMeta }
    return {
      externalJobId,
      status: 'failed',
      providerRawStatus: rawStatus || null,
      errorCode: job?.error?.code ?? null,
      errorMessage: translateFlowPilotError(job?.error?.code, job?.error?.message, undefined),
      ...commonMeta,
    }
  }

  async downloadAsset(assetRef: FlowRemoteAssetRef, destPath: string): Promise<FlowDownloadedAssetInfo> {
    if (typeof assetRef.metadata?.downloadFromProject === 'string') {
      return this.downloadExistingMedia(assetRef.id, assetRef.metadata.downloadFromProject, destPath, 'original')
    }
    const base = this.getValidatedBaseUrl()
    const token = this.resolveBearerToken()
    if (!token) {
      throw new Error('Token Bearer do FlowPilot ausente para baixar arquivo gerado.')
    }

    const fileIndex =
      typeof assetRef.metadata?.fileIndex === 'number' ? assetRef.metadata.fileIndex : 0
    const jobId =
      typeof assetRef.metadata?.flowpilotJobId === 'string'
        ? assetRef.metadata.flowpilotJobId
        : null
    const routePath =
      assetRef.uri.startsWith('/jobs/')
        ? assetRef.uri
        : jobId
          ? `/jobs/${encodeURIComponent(jobId)}/files/${fileIndex}`
          : ''

    if (!routePath) {
      throw new Error('Referência de arquivo do FlowPilot inválida para download.')
    }

    const res = await this.fetchImpl(`${base.origin}${routePath}`, {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${token}`,
        Host: base.host,
      },
      redirect: 'error',
      signal: AbortSignal.timeout(180_000),
    })
    if (!res.ok) {
      const text = await res.text().catch(() => '')
      throw new Error(translateFlowPilotError(null, text || `Falha no download (HTTP ${res.status})`, res.status))
    }
    const expectedKind = assetRef.mimeType.startsWith('image/') ? 'image' : 'video'
    const contentType = res.headers.get('content-type')
    fs.mkdirSync(path.dirname(destPath), { recursive: true })
    const tmpDest = `${destPath}.${process.pid}.${Date.now()}.part`

    const atomicRenameWithRetry = async (src: string, dst: string) => {
      for (let attempt = 0; attempt < 6; attempt += 1) {
        try {
          fs.renameSync(src, dst)
          return
        } catch (err) {
          const code = (err as NodeJS.ErrnoException)?.code
          if (code !== 'EPERM' && code !== 'EBUSY' && code !== 'EACCES') throw err
          await new Promise((r) => setTimeout(r, 80 * (attempt + 1)))
        }
      }
      fs.renameSync(src, dst)
    }

    let fileSize = 0
    let mimeType = assetRef.mimeType
    try {
      if (res.body && typeof (res.body as { getReader?: unknown }).getReader === 'function') {
        const nodeStream = Readable.fromWeb(res.body as unknown as import('node:stream/web').ReadableStream)
        await pipeline(nodeStream, fs.createWriteStream(tmpDest))
        const fd = fs.openSync(tmpDest, 'r')
        try {
          const stat = fs.fstatSync(fd)
          fileSize = stat.size
          const head = Buffer.alloc(Math.min(64, fileSize))
          if (head.length > 0) fs.readSync(fd, head, 0, head.length, 0)
          const validation = validateDownloadedMediaBuffer(head, contentType, expectedKind)
          if (!validation.valid) {
            throw new Error(validation.reason || 'Mídia baixada do FlowPilot inválida ou corrompida.')
          }
          mimeType = validation.mimeType
        } finally {
          fs.closeSync(fd)
        }
        await atomicRenameWithRetry(tmpDest, destPath)
      } else {
        const buf = Buffer.from(await res.arrayBuffer())
        const validation = validateDownloadedMediaBuffer(buf, contentType, expectedKind)
        if (!validation.valid) {
          throw new Error(validation.reason || 'Mídia baixada do FlowPilot inválida ou corrompida.')
        }
        fileSize = buf.length
        mimeType = validation.mimeType
        fs.writeFileSync(tmpDest, buf)
        await atomicRenameWithRetry(tmpDest, destPath)
      }
    } catch (err) {
      fs.rmSync(tmpDest, { force: true })
      throw err
    }

    // Limpa o cache de saldo local após o download (o catálogo de modelos/capabilities
    // respeita CAPABILITIES_CACHE_TTL_MS de 20s e continua podendo ser forçado com forceRefresh: true).
    this.cachedCredits = null
    return {
      filePath: destPath,
      mimeType,
      fileSize,
    }
  }

  async cancelJob(externalJobId: string): Promise<boolean> {
    try {
      await this.requestJson(`/jobs/${encodeURIComponent(externalJobId)}`, {
        method: 'DELETE',
        timeoutMs: 10_000,
      })
      const wasConsented = this.getConsentedBucket().activeJobIds.delete(externalJobId)
      if (wasConsented) await this.ensureSafeAcceptUploadRightsFalse()
      return true
    } catch (error) {
      if (error instanceof FlowPilotHttpError && error.code === 'job_not_cancellable') {
        return false
      }
      throw error
    }
  }
}
