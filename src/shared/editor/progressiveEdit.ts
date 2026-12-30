/**
 * Contratos e utilitários puros para a Edição Automática Progressiva do Atlas Studio.
 *
 * - Estados visuais explícitos de cada cena na timeline do Editor nativo:
 *   awaiting_generation | processing | provisional | qc_approved | needs_correction | manually_edited
 * - Detecção granular de edição manual por clipe (fingerprint canônico) para preservar
 *   integralmente cortes, posições, durações, transições, efeitos, legendas e sincronia do usuário.
 * - Contrato forward-compatible para composições HyperFrames (títulos cinematográficos,
 *   identificação do artista, legendas animadas, lower thirds, vinhetas, motion graphics e
 *   encerramentos) sem substituir o Editor nativo nem adicionar Remotion.
 */

import type { EditorClip, EditorTimeline } from './types'

export const EDITOR_PLACEHOLDER_ASSET_PREFIX = 'placeholder:'

export function placeholderAssetId(sceneId: string): string {
  const clean = String(sceneId ?? '').trim().replace(/[^a-zA-Z0-9_-]/g, '_') || 'scene'
  return `${EDITOR_PLACEHOLDER_ASSET_PREFIX}${clean}`
}

export function isPlaceholderAssetId(assetId: string | null | undefined): boolean {
  return typeof assetId === 'string' && assetId.startsWith(EDITOR_PLACEHOLDER_ASSET_PREFIX)
}

export type EditorSceneSlotStatus =
  | 'awaiting_generation'
  | 'processing'
  | 'provisional'
  | 'qc_approved'
  | 'needs_correction'
  | 'manually_edited'

export const EDITOR_SCENE_SLOT_STATUS_LABELS = {
  awaiting_generation: 'Aguardando geração',
  processing: 'Em processamento',
  provisional: 'Disponível provisoriamente',
  qc_approved: 'Aprovada pelo QC',
  needs_correction: 'Necessita correção',
  manually_edited: 'Editada manualmente',
} as const satisfies Record<EditorSceneSlotStatus, string>

export const EDITOR_SCENE_SLOT_STATUS_SHORT_LABELS = {
  awaiting_generation: 'Aguardando',
  processing: 'Gerando',
  provisional: 'Provisório',
  qc_approved: 'QC OK',
  needs_correction: 'Correção',
  manually_edited: 'Editado',
} as const satisfies Record<EditorSceneSlotStatus, string>

export type EditorClipMediaOrigin =
  | 'lipsync_vocal'
  | 'instrumental_performance'
  | 'broll_narrative'
  | 'individual_regeneration'
  | 'manual_import'
  | 'frame_provisional'
  | 'placeholder'

export interface EditorClipAiSlotMeta {
  runId: string
  sceneNumber: number
  sceneId: string
  sceneKind: 'vocal' | 'instrumental' | 'broll'
  slotStatus: EditorSceneSlotStatus
  mediaOrigin: EditorClipMediaOrigin
  sceneAssetId: string | null
  sceneAssetVersion: number | null
  /** Fingerprint canônico gravado pela IA para detectar edições manuais no nível do clipe. */
  aiBaselineFingerprint: string | null
  plannedStartSec: number
  plannedEndSec: number
  syncOffsetSec: number
  /** Janela absoluta original gerada no provedor (com handles pré/pós-corte), quando aplicável. */
  genStartSec?: number | null
  genEndSec?: number | null
  /** ID da reserva editorial (ex.: `ED-01`) quando este slot representa um intervalo `editorial_deferred` do Mapa de Cobertura. */
  editorialReservationId?: string | null
  musicalSection?: string | null
  emotionalIntensity?: string | null
  cameraMotion?: string | null
  qcNote?: string | null
  manuallyLockedVersion?: boolean
}

export type EditorMusicalCutKind = 'section' | 'beat_cut' | 'vocal_entry' | 'instrumental'

export interface EditorMusicalCutMarker {
  timeSec: number
  label: string
  kind: EditorMusicalCutKind
}

export type EditorHyperFramesSlotKind =
  | 'cinematic_title'
  | 'artist_identification'
  | 'animated_captions'
  | 'lower_third'
  | 'bumper_vignette'
  | 'motion_graphics'
  | 'custom_outro'

export type EditorHyperFramesSlotStatus =
  | 'planned_contract'
  | 'native_fallback_active'
  | 'rendered_overlay'

/**
 * Contrato declarativo preparado para futura incorporação de composições HyperFrames
 * sem substituir o Editor nativo nem introduzir dependências externas no runtime atual.
 */
export interface EditorHyperFramesSlotContract {
  slotId: string
  kind: EditorHyperFramesSlotKind
  status: EditorHyperFramesSlotStatus
  startSec: number
  endSec: number
  trackId: string | null
  title: string
  subtitle: string
  artistName: string
  styleProfile: string
  nativeFallbackClipId: string | null
  compositionSpecVersion: '1.0'
}

export interface ProgressiveAssemblySummary {
  totalPlannedScenes: number
  awaitingGenerationCount: number
  processingCount: number
  provisionalCount: number
  qcApprovedCount: number
  needsCorrectionCount: number
  manuallyEditedCount: number
  realVideoClipsCount: number
  provisionalFrameClipsCount: number
  placeholderClipsCount: number
  musicalCutsCount: number
  hyperFramesSlotsCount: number
  /** Quantidade de lacunas visuais involuntárias (> 80 ms) detectadas na timeline. */
  uncoveredGapCount?: number
  /** Duração acumulada (s) das lacunas visuais descobertas. */
  totalGapSec?: number
  /** Intervalos descobertos detectados na timeline visual. */
  gapRanges?: Array<{ start: number; end: number }>
  /** True apenas quando não há placeholders, frames provisórios, vídeos provisórios pendentes de QC, cenas reprovadas nem lacunas visuais. */
  readyForFinalExport: boolean
  exportBlockReasons: string[]
}

function round3(n: number): number {
  return Math.round(n * 1000) / 1000
}

/**
 * Fingerprint determinístico dos parâmetros editáveis de um clipe na timeline.
 * Qualquer alteração manual em posição, corte, duração, trilha, asset, fade, efeito,
 * transição, animação, escala ou opacidade altera este fingerprint e protege o clipe.
 */
export function computeAiClipFingerprint(
  clip: Pick<
    EditorClip,
    | 'trackId'
    | 'assetId'
    | 'start'
    | 'inPoint'
    | 'outPoint'
    | 'fadeIn'
    | 'fadeOut'
    | 'scale'
    | 'opacity'
    | 'fit'
    | 'effects'
    | 'transitionOut'
    | 'animation'
  >,
): string {
  const fx = (clip.effects ?? [])
    .map((e) => `${e.id}:${round3(e.intensity)}`)
    .join(',')
  const tr = clip.transitionOut
    ? `${clip.transitionOut.id}:${round3(clip.transitionOut.duration)}`
    : ''
  const anim = clip.animation
    ? `${clip.animation.inId ?? ''}/${clip.animation.outId ?? ''}/${clip.animation.comboId ?? ''}/${round3(clip.animation.inDuration)}/${round3(clip.animation.outDuration)}`
    : ''
  return [
    clip.trackId,
    clip.assetId,
    round3(clip.start),
    round3(clip.inPoint),
    round3(clip.outPoint),
    round3(clip.fadeIn),
    round3(clip.fadeOut),
    round3(clip.scale),
    round3(clip.opacity),
    clip.fit,
    fx,
    tr,
    anim,
  ].join('|')
}

/** Retorna `true` se o clipe foi editado ou travado manualmente pelo usuário após a montagem da IA. */
export function isClipManuallyEdited(clip: EditorClip): boolean {
  if (clip.locked) return true
  const slot = clip.aiSlot
  if (!slot) return false
  if (slot.slotStatus === 'manually_edited' || slot.manuallyLockedVersion) return true
  if (!slot.aiBaselineFingerprint) return false
  return computeAiClipFingerprint(clip) !== slot.aiBaselineFingerprint
}

/**
 * Resolve o status visual efetivo do clipe no Editor (considerando edições manuais em tempo real
 * mesmo antes de o autosave rodar no backend).
 */
export function resolveEffectiveClipSlotStatus(clip: EditorClip): EditorSceneSlotStatus | null {
  const slot = clip.aiSlot
  if (!slot) return null
  if (isClipManuallyEdited(clip)) return 'manually_edited'
  return slot.slotStatus
}

const VALID_SLOT_STATUSES = new Set<EditorSceneSlotStatus>([
  'awaiting_generation',
  'processing',
  'provisional',
  'qc_approved',
  'needs_correction',
  'manually_edited',
])

const VALID_MEDIA_ORIGINS = new Set<EditorClipMediaOrigin>([
  'lipsync_vocal',
  'instrumental_performance',
  'broll_narrative',
  'individual_regeneration',
  'manual_import',
  'frame_provisional',
  'placeholder',
])

const VALID_CUT_KINDS = new Set<EditorMusicalCutKind>([
  'section',
  'beat_cut',
  'vocal_entry',
  'instrumental',
])

const VALID_HF_KINDS = new Set<EditorHyperFramesSlotKind>([
  'cinematic_title',
  'artist_identification',
  'animated_captions',
  'lower_third',
  'bumper_vignette',
  'motion_graphics',
  'custom_outro',
])

const VALID_HF_STATUSES = new Set<EditorHyperFramesSlotStatus>([
  'planned_contract',
  'native_fallback_active',
  'rendered_overlay',
])

export function normalizeClipAiSlot(raw: unknown): EditorClipAiSlotMeta | null {
  if (!raw || typeof raw !== 'object') return null
  const src = raw as Partial<EditorClipAiSlotMeta>
  const runId = typeof src.runId === 'string' ? src.runId.trim() : ''
  const sceneId = typeof src.sceneId === 'string' ? src.sceneId.trim() : ''
  const sceneNumber = Number(src.sceneNumber)
  if (!runId || !sceneId || !Number.isInteger(sceneNumber) || sceneNumber <= 0) return null
  const sceneKind =
    src.sceneKind === 'broll' || src.sceneKind === 'instrumental' ? src.sceneKind : 'vocal'
  const slotStatus: EditorSceneSlotStatus = VALID_SLOT_STATUSES.has(src.slotStatus as EditorSceneSlotStatus)
    ? (src.slotStatus as EditorSceneSlotStatus)
    : 'awaiting_generation'
  const mediaOrigin: EditorClipMediaOrigin = VALID_MEDIA_ORIGINS.has(src.mediaOrigin as EditorClipMediaOrigin)
    ? (src.mediaOrigin as EditorClipMediaOrigin)
    : 'placeholder'
  const plannedStartSec = Number.isFinite(Number(src.plannedStartSec)) ? Math.max(0, round3(Number(src.plannedStartSec))) : 0
  const plannedEndSec = Number.isFinite(Number(src.plannedEndSec))
    ? Math.max(plannedStartSec, round3(Number(src.plannedEndSec)))
    : plannedStartSec
  const syncOffsetSec = Number.isFinite(Number(src.syncOffsetSec)) ? round3(Number(src.syncOffsetSec)) : 0
  return {
    runId,
    sceneNumber,
    sceneId,
    sceneKind,
    slotStatus,
    mediaOrigin,
    sceneAssetId: typeof src.sceneAssetId === 'string' && src.sceneAssetId.trim() ? src.sceneAssetId.trim() : null,
    sceneAssetVersion:
      typeof src.sceneAssetVersion === 'number' && Number.isFinite(src.sceneAssetVersion)
        ? Math.max(1, Math.floor(src.sceneAssetVersion))
        : null,
    aiBaselineFingerprint:
      typeof src.aiBaselineFingerprint === 'string' && src.aiBaselineFingerprint.trim()
        ? src.aiBaselineFingerprint.trim()
        : null,
    plannedStartSec,
    plannedEndSec,
    syncOffsetSec,
    ...(typeof src.genStartSec === 'number' && Number.isFinite(src.genStartSec)
      ? { genStartSec: Math.max(0, round3(src.genStartSec)) }
      : {}),
    ...(typeof src.genEndSec === 'number' && Number.isFinite(src.genEndSec)
      ? { genEndSec: Math.max(0, round3(src.genEndSec)) }
      : {}),
    ...(typeof src.editorialReservationId === 'string' && src.editorialReservationId.trim()
      ? { editorialReservationId: src.editorialReservationId.trim() }
      : {}),
    musicalSection: typeof src.musicalSection === 'string' ? src.musicalSection : null,
    emotionalIntensity: typeof src.emotionalIntensity === 'string' ? src.emotionalIntensity : null,
    cameraMotion: typeof src.cameraMotion === 'string' ? src.cameraMotion : null,
    qcNote: typeof src.qcNote === 'string' ? src.qcNote : null,
    ...(src.manuallyLockedVersion ? { manuallyLockedVersion: true } : {}),
  }
}

export function normalizeMusicalCuts(raw: unknown): EditorMusicalCutMarker[] {
  if (!Array.isArray(raw)) return []
  const out: EditorMusicalCutMarker[] = []
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue
    const rec = item as Partial<EditorMusicalCutMarker>
    const timeSec = Number(rec.timeSec)
    if (!Number.isFinite(timeSec) || timeSec < 0) continue
    const kind: EditorMusicalCutKind = VALID_CUT_KINDS.has(rec.kind as EditorMusicalCutKind)
      ? (rec.kind as EditorMusicalCutKind)
      : 'beat_cut'
    out.push({
      timeSec: round3(timeSec),
      label: typeof rec.label === 'string' ? rec.label.trim().slice(0, 80) : '',
      kind,
    })
  }
  return out.sort((a, b) => a.timeSec - b.timeSec)
}

export function normalizeHyperFramesSlots(raw: unknown): EditorHyperFramesSlotContract[] {
  if (!Array.isArray(raw)) return []
  const out: EditorHyperFramesSlotContract[] = []
  const seen = new Set<string>()
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue
    const rec = item as Partial<EditorHyperFramesSlotContract>
    const slotId = typeof rec.slotId === 'string' ? rec.slotId.trim() : ''
    if (!slotId || seen.has(slotId)) continue
    seen.add(slotId)
    const kind: EditorHyperFramesSlotKind = VALID_HF_KINDS.has(rec.kind as EditorHyperFramesSlotKind)
      ? (rec.kind as EditorHyperFramesSlotKind)
      : 'motion_graphics'
    const status: EditorHyperFramesSlotStatus = VALID_HF_STATUSES.has(rec.status as EditorHyperFramesSlotStatus)
      ? (rec.status as EditorHyperFramesSlotStatus)
      : 'planned_contract'
    const startSec = Number.isFinite(Number(rec.startSec)) ? Math.max(0, round3(Number(rec.startSec))) : 0
    const endSec = Number.isFinite(Number(rec.endSec))
      ? Math.max(startSec, round3(Number(rec.endSec)))
      : startSec
    out.push({
      slotId,
      kind,
      status,
      startSec,
      endSec,
      trackId: typeof rec.trackId === 'string' && rec.trackId.trim() ? rec.trackId.trim() : null,
      title: typeof rec.title === 'string' ? rec.title : '',
      subtitle: typeof rec.subtitle === 'string' ? rec.subtitle : '',
      artistName: typeof rec.artistName === 'string' ? rec.artistName : '',
      styleProfile: typeof rec.styleProfile === 'string' ? rec.styleProfile : 'atlas-noir-cinematic',
      nativeFallbackClipId:
        typeof rec.nativeFallbackClipId === 'string' && rec.nativeFallbackClipId.trim()
          ? rec.nativeFallbackClipId.trim()
          : null,
      compositionSpecVersion: '1.0',
    })
  }
  return out
}

/**
 * Resume o estado progressivo de uma timeline nativa sem depender de queries extras.
 * Agrupa por `sceneNumber` (caso o usuário tenha dividido uma cena manualmente em 2 clipes, conta 1 cena).
 */
export function summarizeProgressiveTimeline(timeline: EditorTimeline): ProgressiveAssemblySummary {
  const byScene = new Map<number, EditorClip[]>()
  for (const clip of timeline.clips) {
    if (clip.aiSlot?.sceneNumber) {
      const list = byScene.get(clip.aiSlot.sceneNumber) ?? []
      list.push(clip)
      byScene.set(clip.aiSlot.sceneNumber, list)
    }
  }

  let awaitingGenerationCount = 0
  let processingCount = 0
  let provisionalCount = 0
  let qcApprovedCount = 0
  let needsCorrectionCount = 0
  let manuallyEditedCount = 0
  let realVideoClipsCount = 0
  let provisionalFrameClipsCount = 0
  let placeholderClipsCount = 0

  for (const [, clips] of byScene) {
    const anyManual = clips.length > 1 || clips.some((c) => isClipManuallyEdited(c))
    const primary = clips[0]!
    const slot = primary.aiSlot!

    if (isPlaceholderAssetId(primary.assetId) || slot.mediaOrigin === 'placeholder') {
      placeholderClipsCount += 1
    } else if (slot.mediaOrigin === 'frame_provisional') {
      provisionalFrameClipsCount += 1
    } else {
      realVideoClipsCount += 1
    }

    if (anyManual) {
      manuallyEditedCount += 1
    } else {
      switch (slot.slotStatus) {
        case 'awaiting_generation':
          awaitingGenerationCount += 1
          break
        case 'processing':
          processingCount += 1
          break
        case 'provisional':
          provisionalCount += 1
          break
        case 'qc_approved':
          qcApprovedCount += 1
          break
        case 'needs_correction':
          needsCorrectionCount += 1
          break
        case 'manually_edited':
          manuallyEditedCount += 1
          break
      }
    }
  }

  const exportBlockReasons: string[] = []
  if (placeholderClipsCount > 0) {
    exportBlockReasons.push(`${placeholderClipsCount} cena(s) ainda aguardando mídia`)
  }
  if (provisionalFrameClipsCount > 0) {
    exportBlockReasons.push(`${provisionalFrameClipsCount} cena(s) apenas com frame provisório`)
  }
  if (provisionalCount > 0 && provisionalCount > provisionalFrameClipsCount) {
    exportBlockReasons.push(
      `${provisionalCount - provisionalFrameClipsCount} vídeo(s) provisório(s) aguardando aprovação do QC`,
    )
  }
  if (needsCorrectionCount > 0) {
    exportBlockReasons.push(`${needsCorrectionCount} cena(s) reprovada(s) pelo QC necessitando correção`)
  }

  // Detecção de lacunas visuais involuntárias (> 80 ms) entre clipes ou em relação ao fim planejado dos slots
  const visibleVideoTrackIds = new Set(
    timeline.tracks.filter((t) => t.kind === 'video' && !t.hidden).map((t) => t.id),
  )
  const visualClips = timeline.clips
    .filter((c) => visibleVideoTrackIds.has(c.trackId) && c.role === 'media' && !isPlaceholderAssetId(c.assetId))
    .map((c) => ({
      start: Math.max(0, round3(c.start)),
      end: round3(Math.max(0, c.start) + Math.max(0, c.outPoint - c.inPoint)),
      plannedEnd: c.aiSlot?.plannedEndSec != null ? round3(c.aiSlot.plannedEndSec) : null,
    }))
    .filter((iv) => iv.end > iv.start)
    .sort((a, b) => a.start - b.start || a.end - b.end)

  const mergedIntervals: Array<{ start: number; end: number }> = []
  let maxPlannedEnd = 0
  for (const iv of visualClips) {
    if (iv.plannedEnd != null && iv.plannedEnd > maxPlannedEnd) maxPlannedEnd = iv.plannedEnd
    const prev = mergedIntervals[mergedIntervals.length - 1]
    if (!prev || iv.start > prev.end + 0.08) {
      mergedIntervals.push({ start: iv.start, end: iv.end })
    } else {
      prev.end = Math.max(prev.end, iv.end)
    }
  }
  const gapRanges: Array<{ start: number; end: number }> = []
  if (mergedIntervals.length > 0) {
    for (let i = 0; i < mergedIntervals.length - 1; i += 1) {
      const a = mergedIntervals[i]!
      const b = mergedIntervals[i + 1]!
      if (b.start - a.end > 0.08) {
        gapRanges.push({ start: round3(a.end), end: round3(b.start) })
      }
    }
    const lastEnd = mergedIntervals[mergedIntervals.length - 1]!.end
    if (maxPlannedEnd - lastEnd > 0.08) {
      gapRanges.push({ start: round3(lastEnd), end: round3(maxPlannedEnd) })
    }
  }
  const totalGapSec = round3(gapRanges.reduce((acc, g) => acc + Math.max(0, g.end - g.start), 0))
  if (gapRanges.length > 0) {
    exportBlockReasons.push(
      `${gapRanges.length} lacuna(s) visual(is) involuntária(s) na timeline (${totalGapSec.toFixed(2)} s sem cobertura)`,
    )
  }

  return {
    totalPlannedScenes: byScene.size,
    awaitingGenerationCount,
    processingCount,
    provisionalCount,
    qcApprovedCount,
    needsCorrectionCount,
    manuallyEditedCount,
    realVideoClipsCount,
    provisionalFrameClipsCount,
    placeholderClipsCount,
    musicalCutsCount: timeline.musicalCuts?.length ?? 0,
    hyperFramesSlotsCount: timeline.hyperFramesSlots?.length ?? 0,
    uncoveredGapCount: gapRanges.length,
    totalGapSec,
    gapRanges,
    readyForFinalExport: byScene.size > 0 && exportBlockReasons.length === 0,
    exportBlockReasons,
  }
}

export interface TimelineGapRepairDetail {
  gapStartSec: number
  gapEndSec: number
  gapDurationSec: number
  strategy: 'extend_prev_clip_headroom' | 'pull_next_clip_preroll' | 'broll_hold_bridge'
  affectedSceneNumber: number | null
  affectedSceneId: string | null
}

/**
 * Detecta e corrige automaticamente lacunas visuais involuntárias (> 50 ms) na timeline progressiva (Seção 10):
 * - Preserva integralmente todos os clipes editados ou travados manualmente (`isClipManuallyEdited`).
 * - Estratégia 1 (`extend_prev_clip_headroom`): estende `outPoint` do clipe anterior se houver sobra real na fonte.
 * - Estratégia 2 (`pull_next_clip_preroll`): antecipa `start` e reduz `inPoint` na MESMA medida no clipe seguinte
 *   (preserva `start - inPoint` com 0 ms de deriva vocal/labial! Ex.: B04 curto -> V04 com pre-roll de 0,65 s).
 * - Estratégia 3 (`broll_hold_bridge`): apenas para lacuna de B-roll/instrumental sem folga adjacente, insere ponte
 *   visual breve usando o frame aprovado da cena (JAMAIS substitui performance vocal por imagem estática!).
 */
export function repairInvoluntaryTimelineGaps(
  timeline: EditorTimeline,
  opts: {
    masterDurationSec?: number
    fallbackImageAssetIdByScene?: Map<number, string>
    createClipId?: () => string
  } = {},
): {
  timeline: EditorTimeline
  repairedGapsCount: number
  repairedDetails: TimelineGapRepairDetail[]
  remainingGapRanges: Array<{ start: number; end: number }>
} {
  const visibleVideoTrackIds = new Set(
    timeline.tracks.filter((t) => t.kind === 'video' && !t.hidden).map((t) => t.id),
  )
  const clips = timeline.clips.map((c) => ({ ...c, ...(c.aiSlot ? { aiSlot: { ...c.aiSlot } } : {}) }))
  const repairedDetails: TimelineGapRepairDetail[] = []
  const newBridgeClips: EditorClip[] = []
  let bridgeSeq = 0

  const getVisualOrdered = () =>
    clips
      .map((clip, idx) => ({
        clip,
        idx,
        start: round3(Math.max(0, clip.start)),
        end: round3(Math.max(0, clip.start) + Math.max(0, clip.outPoint - clip.inPoint)),
      }))
      .filter((x) => visibleVideoTrackIds.has(x.clip.trackId) && x.clip.role === 'media' && x.end > x.start)
      .sort((a, b) => a.start - b.start || a.end - b.end)

  const ordered = getVisualOrdered()
  if (ordered.length === 0) {
    return { timeline, repairedGapsCount: 0, repairedDetails: [], remainingGapRanges: [] }
  }

  const GAP_EPS = 0.05
  let maxEndSoFar = ordered[0]!.end
  let prevEntry = ordered[0]!

  const tryRepairGap = (
    gapStart: number,
    gapEnd: number,
    before: (typeof ordered)[number],
    after: (typeof ordered)[number] | null,
  ): boolean => {
    const gapDur = round3(gapEnd - gapStart)
    if (gapDur <= GAP_EPS) return false

    // Se o clipe anterior foi editado manualmente pelo usuário (ex.: corte/trim intencional),
    // a lacuna resultante é intencional e NÃO deve ser alterada automaticamente pela IA.
    const prevClip = before.clip
    if (isClipManuallyEdited(prevClip)) return false

    // Estratégia 1: estender outPoint do clipe anterior se tiver headroom real (e não foi editado manualmente)
    if (!isPlaceholderAssetId(prevClip.assetId)) {
      const canExtendImage = prevClip.sourceDuration === null
      const canExtendVideo =
        prevClip.sourceDuration !== null && prevClip.outPoint + gapDur <= prevClip.sourceDuration + 0.02
      if (canExtendImage || canExtendVideo) {
        const targetOut =
          prevClip.sourceDuration !== null
            ? round3(Math.min(prevClip.sourceDuration, prevClip.outPoint + gapDur))
            : round3(prevClip.outPoint + gapDur)
        if (targetOut - prevClip.outPoint >= gapDur - 0.02) {
          prevClip.outPoint = targetOut
          if (prevClip.aiSlot) {
            prevClip.aiSlot.aiBaselineFingerprint = computeAiClipFingerprint(prevClip)
          }
          repairedDetails.push({
            gapStartSec: gapStart,
            gapEndSec: gapEnd,
            gapDurationSec: gapDur,
            strategy: 'extend_prev_clip_headroom',
            affectedSceneNumber: prevClip.aiSlot?.sceneNumber ?? null,
            affectedSceneId: prevClip.aiSlot?.sceneId ?? null,
          })
          return true
        }
      }
    }

    // Estratégia 2: puxar pre-roll sincronizado do clipe seguinte (`start - inPoint` constante = 0 ms de deriva!)
    if (after && !isClipManuallyEdited(after.clip) && !isPlaceholderAssetId(after.clip.assetId)) {
      const nextClip = after.clip
      const isImageNext = nextClip.sourceDuration === null
      const hasPrerollHeadroom = nextClip.inPoint >= gapDur - 0.01
      if (hasPrerollHeadroom && !isImageNext) {
        nextClip.start = round3(Math.max(0, nextClip.start - gapDur))
        nextClip.inPoint = round3(Math.max(0, nextClip.inPoint - gapDur))
        if (nextClip.aiSlot) {
          nextClip.aiSlot.aiBaselineFingerprint = computeAiClipFingerprint(nextClip)
        }
        repairedDetails.push({
          gapStartSec: gapStart,
          gapEndSec: gapEnd,
          gapDurationSec: gapDur,
          strategy: 'pull_next_clip_preroll',
          affectedSceneNumber: nextClip.aiSlot?.sceneNumber ?? null,
          affectedSceneId: nextClip.aiSlot?.sceneId ?? null,
        })
        return true
      }
    }

    // Estratégia 3: ponte de sustentação EXCLUSIVAMENTE para cena não-vocal (B-roll / instrumental) com déficit curto
    // (ex.: B04 Veo com 3,92 s para janela planejada de 4,46 s -> 0,54 s de ponte usando o frame aprovado do próprio B04).
    const beforeKind = prevClip.aiSlot?.sceneKind
    const beforeSceneNum = prevClip.aiSlot?.sceneNumber ?? null
    if (
      beforeSceneNum != null &&
      beforeKind &&
      beforeKind !== 'vocal' &&
      gapDur <= 2.5 &&
      !isClipManuallyEdited(prevClip)
    ) {
      const fallbackImgId = opts.fallbackImageAssetIdByScene?.get(beforeSceneNum) ?? null
      if (fallbackImgId) {
        bridgeSeq += 1
        const bridgeId = opts.createClipId?.() ?? `gap-bridge-s${beforeSceneNum}-${bridgeSeq}`
        const bridgeClip: EditorClip = {
          id: bridgeId,
          assetId: fallbackImgId,
          trackId: prevClip.trackId,
          start: gapStart,
          inPoint: 0,
          outPoint: gapDur,
          sourceDuration: null,
          volume: 0,
          muted: true,
          fit: prevClip.fit,
          scale: prevClip.scale,
          opacity: prevClip.opacity,
          fadeIn: round3(Math.min(0.15, gapDur / 3)),
          fadeOut: round3(Math.min(0.15, gapDur / 3)),
          effects: [],
          animation: { inId: null, outId: null, comboId: null, inDuration: 0.4, outDuration: 0.4 },
          role: 'media',
          effectId: null,
          text: null,
        }
        newBridgeClips.push(bridgeClip)
        repairedDetails.push({
          gapStartSec: gapStart,
          gapEndSec: gapEnd,
          gapDurationSec: gapDur,
          strategy: 'broll_hold_bridge',
          affectedSceneNumber: beforeSceneNum,
          affectedSceneId: prevClip.aiSlot?.sceneId ?? null,
        })
        return true
      }
    }

    return false
  }

  for (let i = 1; i < ordered.length; i += 1) {
    const cur = ordered[i]!
    if (cur.start - maxEndSoFar > GAP_EPS) {
      tryRepairGap(round3(maxEndSoFar), cur.start, prevEntry, cur)
    }
    if (cur.end >= maxEndSoFar) {
      maxEndSoFar = cur.end
      prevEntry = cur
    }
  }

  const targetMasterEnd =
    opts.masterDurationSec && opts.masterDurationSec > 0 ? round3(opts.masterDurationSec) : 0
  if (targetMasterEnd > 0 && targetMasterEnd - maxEndSoFar > GAP_EPS) {
    tryRepairGap(round3(maxEndSoFar), targetMasterEnd, prevEntry, null)
  }

  const nextTimeline: EditorTimeline =
    repairedDetails.length > 0
      ? { ...timeline, clips: [...clips, ...newBridgeClips] }
      : timeline
  const postSummary = summarizeProgressiveTimeline(nextTimeline)

  return {
    timeline: nextTimeline,
    repairedGapsCount: repairedDetails.length,
    repairedDetails,
    remainingGapRanges: postSummary.gapRanges ?? [],
  }
}

/**
 * Mescla com segurança uma atualização progressiva recebida do processo principal em cima de
 * uma timeline aberta no Editor com alterações locais ainda não salvas:
 * - Preserva 100% dos clipes editados manualmente pelo usuário (inclusive legendas/títulos/efeitos/cortes).
 * - Atualiza apenas os slots de cenas que permanecem sob gestão automática da IA (não modificados localmente).
 * - Quando o clipe local ainda é placeholder ou imagem provisória (Frame Real) e o servidor envia o vídeo real
 *   correspondente, faz o upgrade do asset preservando posição, duração, efeitos e transições locais do usuário.
 */
export function mergeProgressiveTimelineUpdate(
  localTimeline: EditorTimeline,
  incomingTimeline: EditorTimeline,
  opts?: {
    localAssetKinds?: Map<string, 'video' | 'image' | 'audio'>
    /** Última versão salva: distingue clipe novo do servidor de clipe apagado pelo usuário. */
    savedTimeline?: EditorTimeline
  },
): EditorTimeline {
  const localByScene = new Map<number, EditorClip[]>()
  for (const c of localTimeline.clips) {
    if (c.aiSlot?.sceneNumber) {
      const arr = localByScene.get(c.aiSlot.sceneNumber) ?? []
      arr.push(c)
      localByScene.set(c.aiSlot.sceneNumber, arr)
    }
  }

  const incomingByScene = new Map<number, EditorClip[]>()
  for (const c of incomingTimeline.clips) {
    if (c.aiSlot?.sceneNumber) {
      const arr = incomingByScene.get(c.aiSlot.sceneNumber) ?? []
      arr.push(c)
      incomingByScene.set(c.aiSlot.sceneNumber, arr)
    }
  }

  const localTrackIds = new Set(localTimeline.tracks.map((t) => t.id))
  const mergedTracks = [...localTimeline.tracks]
  for (const tr of incomingTimeline.tracks) {
    if (!localTrackIds.has(tr.id)) {
      mergedTracks.push(tr)
      localTrackIds.add(tr.id)
    }
  }

  const replacedClipIds = new Set<string>()
  const addedClips: EditorClip[] = []

  const isLocalImageOrPlaceholder = (c: EditorClip): boolean => {
    if (isPlaceholderAssetId(c.assetId)) return true
    if (c.aiSlot?.mediaOrigin === 'frame_provisional' || c.aiSlot?.mediaOrigin === 'placeholder') {
      return true
    }
    return opts?.localAssetKinds?.get(c.assetId) === 'image'
  }

  const isIncomingRealVideo = (c: EditorClip): boolean =>
    !isPlaceholderAssetId(c.assetId) &&
    c.aiSlot?.mediaOrigin !== 'frame_provisional' &&
    c.aiSlot?.mediaOrigin !== 'placeholder'

  for (const [sceneNum, incomingClips] of incomingByScene) {
    const localClips = localByScene.get(sceneNum) ?? []
    const localWasEdited =
      localClips.length > 1 || localClips.some((c) => isClipManuallyEdited(c))
    if (localWasEdited) {
      // Se o clipe local editado era apenas placeholder/imagem provisória e o vídeo real chegou,
      // faz o upgrade do asset preservando 100% dos ajustes locais (posição, duração, efeitos, transições).
      if (
        localClips.length === 1 &&
        incomingClips.length === 1 &&
        !localClips[0]!.locked &&
        !localClips[0]!.aiSlot?.manuallyLockedVersion &&
        isLocalImageOrPlaceholder(localClips[0]!) &&
        isIncomingRealVideo(incomingClips[0]!)
      ) {
        const localClip = localClips[0]!
        const incomingClip = incomingClips[0]!
        const localDur = Math.max(0.1, localClip.outPoint - localClip.inPoint)
        const srcDur = incomingClip.sourceDuration
        const nextIn = Math.max(0, incomingClip.aiSlot?.syncOffsetSec ?? incomingClip.inPoint ?? 0)
        const nextOut =
          srcDur && srcDur > 0
            ? Math.min(srcDur, nextIn + localDur)
            : nextIn + localDur
        const validWindow = nextOut - nextIn >= 0.1
        replacedClipIds.add(localClip.id)
        addedClips.push({
          ...localClip,
          assetId: incomingClip.assetId,
          sourceDuration: incomingClip.sourceDuration,
          inPoint: validWindow ? Math.round(nextIn * 1000) / 1000 : 0,
          outPoint: validWindow
            ? Math.round(nextOut * 1000) / 1000
            : Math.round(Math.min(srcDur ?? localDur, localDur) * 1000) / 1000,
          muted: true,
          volume: 0,
          aiSlot: incomingClip.aiSlot
            ? {
                ...incomingClip.aiSlot,
                slotStatus: 'manually_edited',
                aiBaselineFingerprint: localClip.aiSlot?.aiBaselineFingerprint ?? null,
              }
            : localClip.aiSlot,
        })
      }
      continue
    }
    for (const lc of localClips) replacedClipIds.add(lc.id)
    for (const ic of incomingClips) addedClips.push(ic)
  }

  if (opts?.savedTimeline) {
    const known = new Set([...opts.savedTimeline.clips, ...localTimeline.clips].map((c) => c.id))
    for (const c of incomingTimeline.clips) {
      if (!c.aiSlot?.sceneNumber && !known.has(c.id)) addedClips.push(c)
    }
  }

  const mergedClips = [
    ...localTimeline.clips.filter((c) => !replacedClipIds.has(c.id)),
    ...addedClips,
  ]

  return {
    ...localTimeline,
    tracks: mergedTracks,
    clips: mergedClips,
    // A marca criada pelo Atlas entra; a que o usuário já tinha, trocou ou removeu continua valendo.
    ...(opts?.savedTimeline && !opts.savedTimeline.watermarks.length && !localTimeline.watermarks.length
      ? { watermarks: incomingTimeline.watermarks }
      : {}),
    ...(incomingTimeline.musicalCuts?.length ? { musicalCuts: incomingTimeline.musicalCuts } : {}),
    ...(incomingTimeline.hyperFramesSlots?.length
      ? { hyperFramesSlots: incomingTimeline.hyperFramesSlots }
      : {}),
  }
}
