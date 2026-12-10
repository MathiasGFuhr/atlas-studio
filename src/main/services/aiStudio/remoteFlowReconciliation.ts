import path from 'node:path'
import type {
  FlowPilotMediaItem,
  FlowProjectMediaInspection,
} from '../../../shared/flowVideo'
import type { RemoteFlowJobReconciliationState } from '../../../shared/aiStudio/ipcTypes'
import type { FlowProviderJobResult } from '../flow/video/FlowProvider'

export const DEFAULT_REMOTE_GRACE_LOWER_PRIORITY_VIDEO_MS = 45 * 60_000
export const DEFAULT_REMOTE_GRACE_STANDARD_VIDEO_MS = 20 * 60_000
export const DEFAULT_REMOTE_GRACE_IMAGE_MS = 15 * 60_000

const FLOW_PROJECT_URL_ID_RE = /\/project\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/i
const FLOW_PROJECT_GENERIC_ID_RE = /\/project\/([0-9a-zA-Z_-]{8,})/i
const UUID_RE = /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi

const TIMEOUT_OR_POST_SUBMIT_UNCERTAIN_RE =
  /generation_timeout|did\s+not\s+finish.*30\s+minutes|exists\s+in\s+flow|post_submit_failed|post_submit_uncertain|submit_click_uncertain|failed\s+after\s+submit|media.*already\s+made/i

const UPLOAD_CACHE_FILENAME_RE = /\.(?:jpe?g|png|webp|gif|bmp)$/i

const STOPWORDS = new Set([
  'that', 'this', 'with', 'from', 'into', 'over', 'under', 'near', 'wide', 'shot',
  'very', 'slow', 'soft', 'warm', 'cool', 'inside', 'outside', 'during', 'before',
  'after', 'above', 'below', 'between', 'around', 'toward', 'towards', 'through',
  'across', 'against', 'while', 'where', 'when', 'their', 'there', 'these', 'those',
  'lens', 'prime', 'camera', 'cinematic', 'establishing', 'frame', 'scene', 'video',
  'para', 'como', 'mais', 'pela', 'pelo', 'entre', 'sobre', 'cena', 'camera',
])

export function extractFlowProjectIdFromText(text?: string | null): string | null {
  if (!text) return null
  const uuidMatch = FLOW_PROJECT_URL_ID_RE.exec(text)
  if (uuidMatch?.[1]) return uuidMatch[1].trim()
  const genericMatch = FLOW_PROJECT_GENERIC_ID_RE.exec(text)
  return genericMatch?.[1]?.trim() || null
}

export function buildFlowProjectUrl(flowProjectId?: string | null): string | null {
  const clean = flowProjectId?.trim()
  if (!clean) return null
  return `https://flow.google.com/project/${clean}?hl=en`
}

export function extractMediaIdsFromText(text?: string | null, excludeProjectId?: string | null): string[] {
  if (!text) return []
  const excluded = excludeProjectId?.trim().toLowerCase() ?? ''
  const out: string[] = []
  const seen = new Set<string>()
  for (const match of text.matchAll(UUID_RE)) {
    const id = match[0]?.trim()
    if (!id) continue
    const lower = id.toLowerCase()
    if (excluded && lower === excluded) continue
    if (seen.has(lower)) continue
    seen.add(lower)
    out.push(id)
  }
  return out
}

const DEFINITIVE_NON_TIMEOUT_REJECTION_CODES = new Set([
  'rate_limited',
  'flow_rate_limited',
  'credits_exhausted',
  'insufficient_credits',
  'insufficient_balance',
  'flow_insufficient_credits',
  'generation_blocked',
  'policy_blocked',
  'flow_content_policy_blocked',
  'references_not_attached',
  'flow_ingredients_attachment_failed',
  'project_not_found',
  'not_authenticated',
  'auth_expired',
  'flow_session_not_authenticated',
  'option_not_available',
  'invalid_request',
])

const DEFINITIVE_NON_TIMEOUT_REJECTION_MSG_RE =
  /unusual\s+activity|\brate\s*limit\b|\brate_limited\b|too\s+many\s+requests|run\s+out\s+of\s+credits|insufficient\s+credits|credits_exhausted|generation_blocked|violates\s+.*policy|references_not_attached|project_not_found/i

export function isFlowTimeoutOrPostSubmitUncertainError(
  errorCode?: string | null,
  errorMessage?: string | null,
): boolean {
  const code = (errorCode ?? '').trim().toLowerCase()
  if (
    code === 'generation_timeout' ||
    code === 'post_submit_failed' ||
    code === 'post_submit_uncertain' ||
    code === 'submit_click_uncertain' ||
    code === 'flow_generation_timeout_exists_in_flow' ||
    code === 'flow_video_poll_timeout' ||
    code === 'flow_poll_timeout'
  ) {
    return true
  }
  // O FlowPilot anexa "exists in Flow: https://..." a erros pós-envio mesmo quando o Google Flow
  // rejeitou imediatamente (ex.: rate_limited / unusual activity / créditos / bloqueio de política).
  // Rejeições definitivas do provedor NUNCA são timeout de 30 min nem devem travar o card em reconciliação.
  if (code && DEFINITIVE_NON_TIMEOUT_REJECTION_CODES.has(code)) {
    return false
  }
  const msg = errorMessage ?? ''
  if (DEFINITIVE_NON_TIMEOUT_REJECTION_MSG_RE.test(msg)) {
    return false
  }
  return TIMEOUT_OR_POST_SUBMIT_UNCERTAIN_RE.test(msg)
}

export function normalizeMediaItemId(item: FlowPilotMediaItem): string {
  return (item.mediaId || item.id || '').trim()
}

function tokenizeSignificantWords(text: string): Set<string> {
  const clean = text
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9\s]+/g, ' ')
  const tokens = new Set<string>()
  for (const raw of clean.split(/\s+/)) {
    if (raw.length < 4) continue
    if (STOPWORDS.has(raw)) continue
    tokens.add(raw)
  }
  return tokens
}

/**
 * Calcula similaridade lexical normalizada [0..1] entre o prompt da cena e o título/prompt
 * lido de uma mídia no projeto do Google Flow.
 */
export function computePromptOverlapScore(
  scenePrompt: string,
  candidateTitle?: string | null,
  candidatePrompt?: string | null,
): number {
  const sceneTokens = tokenizeSignificantWords(scenePrompt)
  if (sceneTokens.size === 0) return 0

  const candText = [candidatePrompt ?? '', candidateTitle ?? ''].filter(Boolean).join(' ').trim()
  if (!candText) return 0
  const candTokens = tokenizeSignificantWords(candText)
  if (candTokens.size === 0) return 0

  let hits = 0
  for (const tok of candTokens) {
    if (sceneTokens.has(tok)) hits += 1
  }
  // Normaliza pelo menor conjunto (títulos do Flow são curtos, ex.: "Rain falling on glass window")
  const denom = Math.min(sceneTokens.size, candTokens.size)
  return denom > 0 ? hits / denom : 0
}

function matchesStartFrameTitle(
  mediaTitle: string | undefined,
  startFrameFileName: string | null | undefined,
): boolean {
  const cleanTitle = (mediaTitle ?? '').trim().toLowerCase()
  const cleanFrame = (startFrameFileName ?? '').trim().toLowerCase()
  if (!cleanTitle || !cleanFrame) return false
  const frameBase = path.basename(cleanFrame)
  const frameStem = path.parse(frameBase).name
  return (
    cleanTitle === frameBase ||
    cleanTitle.startsWith(frameBase) ||
    (frameStem.length >= 8 && (cleanTitle === frameStem || cleanTitle.startsWith(frameStem)))
  )
}

export interface ClassifyRemoteFlowJobInput {
  expectedKind: 'video' | 'image'
  providerJobId: string
  submittedAtIso?: string | null
  nowMs?: number
  isLowerPriority?: boolean
  remoteJob: FlowProviderJobResult | null
  flowPilotNotFound?: boolean
  flowProjectId?: string | null
  scenePrompt: string
  startFrameFileName?: string | null
  expectedRemoteMediaId?: string | null
  /** IDs de mídia já vinculados a outras cenas/assets/jobs desta produção. */
  claimedMediaIds: Set<string>
  /** IDs de mídia de jobs concluídos ANTES do envio deste job (âncora cronológica no rail). */
  priorMediaIds?: Set<string>
  /** Quantos outros jobs incertos da mesma modalidade compartilham este projeto Flow agora. */
  otherUncertainSameKindCount?: number
  /** Resultado real da inspeção do projeto Google Flow (`GET /media`), se disponível. */
  inspection: FlowProjectMediaInspection | null
  /** Sobrescrita opcional das janelas de graça (usada em testes unitários). */
  graceWindowOverrideMs?: {
    lowerPriorityVideoMs?: number
    standardVideoMs?: number
    imageMs?: number
  }
}

export interface RemoteFlowJobClassificationResult {
  state: RemoteFlowJobReconciliationState
  canSafelyResubmit: boolean
  summary: string
  reasonCode:
    | 'REMOTE_JOB_RUNNING_IN_FLOWPILOT'
    | 'REMOTE_JOB_COMPLETED_IN_FLOWPILOT'
    | 'REMOTE_MEDIA_RECOVERED_FROM_GOOGLE_FLOW'
    | 'REMOTE_TILE_PROCESSING_IN_GOOGLE_FLOW'
    | 'REMOTE_WITHIN_RENDER_GRACE_WINDOW'
    | 'REMOTE_JOB_DEFINITIVELY_FAILED_FLOWPILOT'
    | 'REMOTE_TILE_DEFINITIVELY_FAILED_GOOGLE_FLOW'
    | 'REMOTE_JOB_CONFIRMED_NOT_FOUND'
    | 'REMOTE_INSPECTION_UNAVAILABLE'
    | 'REMOTE_MATCH_AMBIGUOUS'
    | 'REMOTE_SCAN_INCOMPLETE'
  matchedMedia?: FlowPilotMediaItem | null
  matchedMediaId?: string | null
  source?: 'flowpilot_job' | 'google_flow_project_media'
  anchorMatched?: boolean
}

/**
 * Motor determinístico de classificação em 4 estados explícitos (+ `indeterminate` fail-closed):
 * 1. `processing`: ativo no FlowPilot OU tile em processamento no Google Flow OU dentro da janela de renderização.
 * 2. `completed`: resultado concluído localizado no FlowPilot ou no projeto Google Flow e associado sem ambiguidade.
 * 3. `definitively_failed`: falha definitiva confirmada no FlowPilot ou no projeto Google Flow.
 * 4. `not_found`: confirmado inexistente no FlowPilot e no Google Flow com cobertura cronológica provada e zero tiles ativos.
 * 5. `indeterminate` (fail-closed): sem prova conclusiva — mantém proteção contra duplicidade e agenda nova verificação.
 */
export function classifyRemoteFlowJobFromProjectInspection(
  input: ClassifyRemoteFlowJobInput,
): RemoteFlowJobClassificationResult {
  const nowMs = input.nowMs ?? Date.now()
  const submittedAtMs = input.submittedAtIso ? Date.parse(input.submittedAtIso) : NaN
  const ageMs = Number.isFinite(submittedAtMs) ? Math.max(0, nowMs - submittedAtMs) : 0

  const requiredGraceMs =
    input.expectedKind === 'video'
      ? input.isLowerPriority
        ? (input.graceWindowOverrideMs?.lowerPriorityVideoMs ?? DEFAULT_REMOTE_GRACE_LOWER_PRIORITY_VIDEO_MS)
        : (input.graceWindowOverrideMs?.standardVideoMs ?? DEFAULT_REMOTE_GRACE_STANDARD_VIDEO_MS)
      : (input.graceWindowOverrideMs?.imageMs ?? DEFAULT_REMOTE_GRACE_IMAGE_MS)

  // 1. Estado direto do FlowPilot quando o job ainda existe localmente
  if (input.remoteJob) {
    const rj = input.remoteJob
    if (rj.status === 'queued' || rj.status === 'running') {
      return {
        state: 'processing',
        canSafelyResubmit: false,
        reasonCode: 'REMOTE_JOB_RUNNING_IN_FLOWPILOT',
        summary: `Job remoto ${input.providerJobId} ainda está em execução no FlowPilot (${rj.stageLabel || rj.status}).`,
      }
    }
    if (rj.status === 'completed' && rj.assets && rj.assets.length > 0) {
      const firstAsset = rj.assets[0]!
      const mediaId =
        (typeof firstAsset.metadata?.mediaId === 'string' && firstAsset.metadata.mediaId.trim()) ||
        firstAsset.id ||
        null
      return {
        state: 'completed',
        canSafelyResubmit: false,
        reasonCode: 'REMOTE_JOB_COMPLETED_IN_FLOWPILOT',
        matchedMediaId: mediaId,
        source: 'flowpilot_job',
        summary: `Job remoto ${input.providerJobId} já concluiu no FlowPilot e está pronto para download automático.`,
      }
    }

    const isTimeoutOrPostSubmit =
      rj.status === 'failed' &&
      isFlowTimeoutOrPostSubmitUncertainError(rj.errorCode, rj.errorMessage)

    if (!isTimeoutOrPostSubmit && (rj.status === 'failed' || rj.status === 'cancelled')) {
      return {
        state: 'definitively_failed',
        canSafelyResubmit: true,
        reasonCode: 'REMOTE_JOB_DEFINITIVELY_FAILED_FLOWPILOT',
        summary:
          rj.status === 'cancelled'
            ? `Job remoto ${input.providerJobId} foi cancelado definitivamente no FlowPilot.`
            : `Job remoto ${input.providerJobId} falhou definitivamente no FlowPilot: ${rj.errorMessage || 'erro remoto confirmado'}.`,
      }
    }
  }

  // 2. Job com timeout local / post_submit_failed OU 404 no FlowPilot -> requer inspeção real do Google Flow
  const inspection = input.inspection
  if (!inspection) {
    if (input.flowPilotNotFound && !input.flowProjectId) {
      return {
        state: 'not_found',
        canSafelyResubmit: true,
        reasonCode: 'REMOTE_JOB_CONFIRMED_NOT_FOUND',
        summary: `Job remoto ${input.providerJobId} não existe no FlowPilot e não possui projeto Google Flow associado.`,
      }
    }
    return {
      state: 'indeterminate',
      canSafelyResubmit: false,
      reasonCode: 'REMOTE_INSPECTION_UNAVAILABLE',
      summary:
        'Não foi possível inspecionar o projeto no Google Flow neste momento. Proteção contra duplicação mantida até nova verificação.',
    }
  }

  const normalizedMedia = inspection.media.map((m) => ({
    ...m,
    mediaId: normalizeMediaItemId(m),
  }))

  const claimedLower = new Set([...input.claimedMediaIds].map((id) => id.trim().toLowerCase()))
  const priorLower = new Set([...(input.priorMediaIds ?? [])].map((id) => id.trim().toLowerCase()))
  const otherUncertainCount = Math.max(0, input.otherUncertainSameKindCount ?? 0)

  // Localiza âncora cronológica na trilha newest-first do Google Flow:
  // - upload do startFrame desta cena (ex.: B02_frame_v2_...jpg)
  // - ou qualquer mídia conhecida de um job anterior (ex.: vídeo da B01)
  let startFrameAnchorIdx = -1
  let priorMediaAnchorIdx = -1
  for (let i = 0; i < normalizedMedia.length; i += 1) {
    const item = normalizedMedia[i]!
    if (startFrameAnchorIdx < 0 && matchesStartFrameTitle(item.title, input.startFrameFileName)) {
      startFrameAnchorIdx = i
    }
    if (priorMediaAnchorIdx < 0 && item.mediaId && priorLower.has(item.mediaId.toLowerCase())) {
      priorMediaAnchorIdx = i
    }
  }
  const anchorIndex = startFrameAnchorIdx >= 0 ? startFrameAnchorIdx : priorMediaAnchorIdx
  const anchorMatched = anchorIndex >= 0

  // 2A. Verificar se existe ID de mídia explícito já conhecido (ex.: extraído do erro pós-submissão ou persistido)
  const explicitIds = [
    ...(input.expectedRemoteMediaId ? [input.expectedRemoteMediaId.trim()] : []),
    ...extractMediaIdsFromText(input.remoteJob?.errorMessage, input.flowProjectId),
  ].filter(Boolean)

  for (const expId of explicitIds) {
    const expLower = expId.toLowerCase()
    if (claimedLower.has(expLower)) continue
    const found = normalizedMedia.find(
      (m) => m.mediaId.toLowerCase() === expLower && m.type === input.expectedKind,
    )
    if (found) {
      return {
        state: 'completed',
        canSafelyResubmit: false,
        reasonCode: 'REMOTE_MEDIA_RECOVERED_FROM_GOOGLE_FLOW',
        matchedMedia: found,
        matchedMediaId: found.mediaId,
        source: 'google_flow_project_media',
        anchorMatched,
        summary: `Resultado já concluído localizado no Google Flow (${found.mediaId}) — pronto para download e associação automática.`,
      }
    }
  }

  // 2B. Procurar resultados concluídos não reivindicados na janela cronológica do job
  const unclaimedSameKind = normalizedMedia
    .map((item, idx) => ({ item, idx }))
    .filter(({ item }) => {
      if (!item.mediaId) return false
      if (item.type !== input.expectedKind) return false
      if (claimedLower.has(item.mediaId.toLowerCase())) return false
      if (input.expectedKind === 'image' && UPLOAD_CACHE_FILENAME_RE.test((item.title ?? '').trim())) {
        return false
      }
      return true
    })

  const windowCandidates = anchorMatched
    ? unclaimedSameKind.filter(({ idx }) => idx < anchorIndex)
    : inspection.reachedEnd
      ? unclaimedSameKind
      : unclaimedSameKind

  const scoredCandidates = windowCandidates
    .map(({ item, idx }) => ({
      item,
      idx,
      score: computePromptOverlapScore(input.scenePrompt, item.title, item.prompt),
    }))
    .sort((a, b) => b.score - a.score || a.idx - b.idx)

  if (scoredCandidates.length === 1) {
    const only = scoredCandidates[0]!
    // Sem âncora cronológica (nem mediaId explícito), uma única mídia não vinculada
    // NÃO pode ser classificada como 'completed' sem correspondência de prompt — mantém fail-closed ('indeterminate').
    const safeToAssociate =
      otherUncertainCount === 0 && (anchorMatched || only.score >= 0.2)
    if (safeToAssociate) {
      return {
        state: 'completed',
        canSafelyResubmit: false,
        reasonCode: 'REMOTE_MEDIA_RECOVERED_FROM_GOOGLE_FLOW',
        matchedMedia: only.item,
        matchedMediaId: only.item.mediaId,
        source: 'google_flow_project_media',
        anchorMatched,
        summary: `Resultado concluído encontrado no Google Flow (${only.item.mediaId}${only.item.title ? ` · "${only.item.title}"` : ''}) — baixando e associando à cena sem duplicação.`,
      }
    }
    return {
      state: 'indeterminate',
      canSafelyResubmit: false,
      reasonCode: 'REMOTE_MATCH_AMBIGUOUS',
      anchorMatched,
      summary:
        otherUncertainCount > 0
          ? 'Existe mídia não vinculada no Google Flow, mas há múltiplos jobs pendentes simultâneos; associação automática mantida em espera segura.'
          : 'Existe mídia não vinculada no Google Flow sem âncora cronológica nem correspondência de prompt; associação mantida incerta para evitar contaminação.',
    }
  }

  if (scoredCandidates.length > 1) {
    const first = scoredCandidates[0]!
    const second = scoredCandidates[1]!
    if (first.score >= 0.35 && first.score - second.score >= 0.2) {
      return {
        state: 'completed',
        canSafelyResubmit: false,
        reasonCode: 'REMOTE_MEDIA_RECOVERED_FROM_GOOGLE_FLOW',
        matchedMedia: first.item,
        matchedMediaId: first.item.mediaId,
        source: 'google_flow_project_media',
        anchorMatched,
        summary: `Resultado concluído identificado por correspondência de prompt no Google Flow (${first.item.mediaId}) — baixando automaticamente.`,
      }
    }
    return {
      state: 'indeterminate',
      canSafelyResubmit: false,
      reasonCode: 'REMOTE_MATCH_AMBIGUOUS',
      anchorMatched,
      summary: `Foram encontradas ${scoredCandidates.length} mídias não vinculadas no Google Flow sem correspondência única; proteção contra duplicação mantida.`,
    }
  }

  // 2C. Nenhum resultado concluído localizado ainda -> verificar se ainda está EM PROCESSAMENTO
  const grid = inspection.gridState
  if (grid && grid.inProgressCount > 0) {
    return {
      state: 'processing',
      canSafelyResubmit: false,
      reasonCode: 'REMOTE_TILE_PROCESSING_IN_GOOGLE_FLOW',
      anchorMatched,
      summary: `Google Flow ainda exibe ${grid.inProgressCount} geração(ões) em andamento neste projeto. Aguardando conclusão sem duplicar.`,
    }
  }

  if (!input.flowPilotNotFound && Number.isFinite(submittedAtMs) && ageMs < requiredGraceMs) {
    const remainingMin = Math.max(1, Math.ceil((requiredGraceMs - ageMs) / 60_000))
    return {
      state: 'processing',
      canSafelyResubmit: false,
      reasonCode: 'REMOTE_WITHIN_RENDER_GRACE_WINDOW',
      anchorMatched,
      summary: `Resultado ainda não apareceu no Google Flow; aguardando janela segura de renderização (~${remainingMin} min restante(s)) antes de concluir ausência.`,
    }
  }

  // 2D. Falhas no grid do projeto (`gridState.failedTileCount`) são globais ao projeto Flow:
  // outro job falho no mesmo projeto NÃO prova que ESTE job falhou e NUNCA pode liberar `canSafelyResubmit = true`.
  if (grid && grid.failedTileCount > 0 && grid.inProgressCount === 0) {
    const detail = grid.failedMessages.slice(0, 2).join(' | ')
    return {
      state: 'indeterminate',
      canSafelyResubmit: false,
      reasonCode: 'REMOTE_MATCH_AMBIGUOUS',
      anchorMatched,
      summary: `Google Flow exibe ${grid.failedTileCount} tile(s) com falha no grid do projeto${detail ? ` (${detail})` : ''}, sem prova vinculada a este job específico; proteção contra reenvio duplicado mantida.`,
    }
  }

  // 2E. Verificar prova de inexistência (`not_found`): cobertura cronológica + zero tiles ativos + janela cumprida
  const hasChronologicalCoverage = anchorMatched || inspection.reachedEnd
  const graceSatisfied = input.flowPilotNotFound || !Number.isFinite(submittedAtMs) || ageMs >= requiredGraceMs
  if (hasChronologicalCoverage && graceSatisfied) {
    const anchorNote =
      startFrameAnchorIdx >= 0 && input.startFrameFileName
        ? `âncora ${path.basename(input.startFrameFileName)} verificada na posição #${startFrameAnchorIdx + 1}`
        : priorMediaAnchorIdx >= 0
          ? `histórico anterior alcançado na posição #${priorMediaAnchorIdx + 1}`
          : `varredura completa de ${normalizedMedia.length} mídia(s) do projeto`
    return {
      state: 'not_found',
      canSafelyResubmit: true,
      reasonCode: 'REMOTE_JOB_CONFIRMED_NOT_FOUND',
      anchorMatched,
      summary: `Confirmado inexistente no Google Flow (${anchorNote}, 0 gerações em andamento). Reserva liberada com 0 créditos para reenvio seguro.`,
    }
  }

  // 2F. Fail-closed: varredura truncada antes de atingir a janela do job
  return {
    state: 'indeterminate',
    canSafelyResubmit: false,
    reasonCode: 'REMOTE_SCAN_INCOMPLETE',
    anchorMatched,
    summary: `Varredura parcial de ${normalizedMedia.length} mídia(s) no Google Flow não alcançou a janela temporal do job; proteção contra duplicação mantida.`,
  }
}
