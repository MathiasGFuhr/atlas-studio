import { sceneNumberFromFileName, sceneNumberFromVersionedLipSyncVideo } from '../lipSyncRefs'
import {
  computeAiClipFingerprint,
  isClipManuallyEdited,
  isPlaceholderAssetId,
  type EditorClipAiSlotMeta,
  type EditorClipMediaOrigin,
} from './progressiveEdit'
import { MIN_CLIP_DURATION, clipDuration, isEffectClip, isTextClip } from './timelineOps'
import type { EditorAsset, EditorClip, EditorTimeline } from './types'

export type ScenePrefix = 'V' | 'B' | 'I'

export interface SceneIdentity {
  /** Chave canônica exata: `V01`, `V10`, `B02`, `I03` ou `#01` (quando puramente numérico). */
  canonicalKey: string
  /** Prefixo tipado (`V` = vocal/performance, `B` = b-roll, `I` = instrumental) quando presente. */
  prefix: ScenePrefix | null
  /** Número inteiro da cena (1..500). */
  sceneNumber: number
}

export interface SceneUpgradeHint {
  runId?: string
  syncOffsetSec?: number
  expectedDurationSec?: number
  slotStatus?: 'provisional' | 'qc_approved'
  sceneId?: string
  sceneNumber?: number
  sceneAssetId?: string | null
}

export interface UpgradedClipRecord {
  clipId: string
  sceneKey: string
  previousAssetId: string
  previousAssetName: string
  nextAssetId: string
  nextAssetName: string
}

export interface AutoUpgradeImageToVideoResult {
  timeline: EditorTimeline
  upgradedCount: number
  upgraded: UpgradedClipRecord[]
}

const MAX_SCENE_NUM = 500
const SYNC_TOLERANCE_SEC = 0.05
/** Sobra que o clipe cantado pode perder no fim quando o take é um pouco mais curto. */
const MAX_UNCOVERED_SEC = 0.5

function roundTime(value: number): number {
  return Math.round(value * 1000) / 1000
}

function formatSceneKey(prefix: ScenePrefix | null, num: number): string {
  const padded = num < 100 ? String(num).padStart(2, '0') : String(num)
  return prefix ? `${prefix}${padded}` : `#${padded}`
}

function fileBasename(rawPath: string): string {
  return rawPath.replace(/^.*[/\\]/, '')
}

function stripExt(name: string): string {
  const dot = name.lastIndexOf('.')
  return dot > 0 ? name.slice(0, dot) : name
}

function parsePrefixedSceneId(raw: string): SceneIdentity | null {
  const trimmed = raw.trim()
  if (!trimmed) return null

  // 1. Início da string: `V01 (Frame Real v1)`, `V10 (Performance v1)`, `B02 (broll_video v2)`, `I03_v1`, `V1 (Performance v1)`
  const leadingMulti = trimmed.match(/^([VBI])\s*0*(\d{2,3})(?=$|[\s_.\-([\]])/i)
  if (leadingMulti) {
    const prefix = leadingMulti[1]!.toUpperCase() as ScenePrefix
    const num = Number(leadingMulti[2])
    if (Number.isInteger(num) && num >= 1 && num <= MAX_SCENE_NUM) {
      return { canonicalKey: formatSceneKey(prefix, num), prefix, sceneNumber: num }
    }
  }
  const leadingParen = trimmed.match(/^([VBI])\s*0*(\d{1,3})\s*\(/i)
  if (leadingParen) {
    const prefix = leadingParen[1]!.toUpperCase() as ScenePrefix
    const num = Number(leadingParen[2])
    if (Number.isInteger(num) && num >= 1 && num <= MAX_SCENE_NUM) {
      return { canonicalKey: formatSceneKey(prefix, num), prefix, sceneNumber: num }
    }
  }

  // 2. Token explícito em nomes de arquivo: `scene_V01_lipsync`, `take-B04-v2`, `clip_I03`
  // Requer 2+ dígitos para evitar confundir versões `v1`/`v2` com `V01`/`V02`.
  const embedded = trimmed.match(/(?:^|[\s_\-/\\])([VBI])0*(\d{2,3})(?=$|[\s_.\-([\]])/i)
  if (embedded) {
    const prefix = embedded[1]!.toUpperCase() as ScenePrefix
    const num = Number(embedded[2])
    if (Number.isInteger(num) && num >= 1 && num <= MAX_SCENE_NUM) {
      return { canonicalKey: formatSceneKey(prefix, num), prefix, sceneNumber: num }
    }
  }

  // 3. `scene_01`, `cena 02`, `cena_12`
  const cena = trimmed.match(/^(?:cena|scene|trecho)\s*[_-]?\s*0*(\d{1,3})(?=$|[\s_.\-([\]])/i)
  if (cena) {
    const num = Number(cena[1])
    if (Number.isInteger(num) && num >= 1 && num <= MAX_SCENE_NUM) {
      return { canonicalKey: formatSceneKey(null, num), prefix: null, sceneNumber: num }
    }
  }

  return null
}

/**
 * Extrai a identidade de cena canônica (`V01`, `B02`, `I03` ou `#01`) a partir de um asset do Editor.
 * Nunca confunde sufixos de versão (`v1`, `v2`), anos (`2026`) ou resoluções (`1080p`).
 */
export function extractSceneIdentityFromAsset(
  asset: Pick<EditorAsset, 'name' | 'sourcePath'>,
): SceneIdentity | null {
  const fromNamePrefixed = parsePrefixedSceneId(asset.name)
  if (fromNamePrefixed) return fromNamePrefixed

  const fromNameNumeric = sceneNumberFromFileName(asset.name) ?? sceneNumberFromVersionedLipSyncVideo(asset.name)
  if (fromNameNumeric != null) {
    return {
      canonicalKey: formatSceneKey(null, fromNameNumeric),
      prefix: null,
      sceneNumber: fromNameNumeric,
    }
  }

  const base = stripExt(fileBasename(asset.sourcePath || ''))
  const fromPathPrefixed = parsePrefixedSceneId(base)
  if (fromPathPrefixed) return fromPathPrefixed

  const fromPathNumeric = sceneNumberFromFileName(fileBasename(asset.sourcePath || '')) ?? sceneNumberFromVersionedLipSyncVideo(fileBasename(asset.sourcePath || ''))
  if (fromPathNumeric != null) {
    return {
      canonicalKey: formatSceneKey(null, fromPathNumeric),
      prefix: null,
      sceneNumber: fromPathNumeric,
    }
  }

  return null
}

/** Extrai identidade de cena de um clipe usando `aiSlot` (prioritário) ou seu asset. */
export function extractSceneIdentityFromClip(
  clip: Pick<EditorClip, 'aiSlot' | 'assetId'>,
  asset?: Pick<EditorAsset, 'name' | 'sourcePath'> | null,
): SceneIdentity | null {
  if (clip.aiSlot?.sceneId) {
    const parsed = parsePrefixedSceneId(clip.aiSlot.sceneId)
    if (parsed) return parsed
  }
  if (asset) {
    const fromAsset = extractSceneIdentityFromAsset(asset)
    if (fromAsset) return fromAsset
  }
  if (
    typeof clip.aiSlot?.sceneNumber === 'number' &&
    Number.isInteger(clip.aiSlot.sceneNumber) &&
    clip.aiSlot.sceneNumber >= 1 &&
    clip.aiSlot.sceneNumber <= MAX_SCENE_NUM
  ) {
    return {
      canonicalKey: formatSceneKey(null, clip.aiSlot.sceneNumber),
      prefix: null,
      sceneNumber: clip.aiSlot.sceneNumber,
    }
  }
  return null
}

/** Extrai o número de versão (`v1`, `v2`, `v3`) do nome ou caminho do asset, sem confundir com prefixo `V01`. */
export function extractAssetVersion(asset: Pick<EditorAsset, 'name' | 'sourcePath'>): number {
  const withoutLeadingScene = asset.name.replace(/^[VBI]\s*0*\d{1,3}(?=$|[\s_.\-([\]])/i, '')
  const nameMatches = [...withoutLeadingScene.matchAll(/\bv(\d{1,3})\b/gi)]
  if (nameMatches.length > 0) {
    return Math.max(1, Number(nameMatches[nameMatches.length - 1]![1]) || 1)
  }
  const base = stripExt(fileBasename(asset.sourcePath || '')).replace(
    /^[VBI]\s*0*\d{1,3}(?=$|[\s_.\-([\]])/i,
    '',
  )
  const pathMatches = [...base.matchAll(/(?:^|[\s_-])v(\d{1,3})(?=$|[\s_-])/gi)]
  if (pathMatches.length > 0) {
    return Math.max(1, Number(pathMatches[pathMatches.length - 1]![1]) || 1)
  }
  return 1
}

function isRealAvailableVideo(asset: EditorAsset): boolean {
  return asset.kind === 'video' && asset.available !== false && Number.isFinite(asset.duration) && asset.duration > 0
}

function isStaticImageOrPlaceholderClip(
  clip: EditorClip,
  assetById: Map<string, EditorAsset>,
): boolean {
  if (clip.role !== 'media' || isEffectClip(clip) || isTextClip(clip)) return false
  if (isPlaceholderAssetId(clip.assetId)) return true
  const asset = assetById.get(clip.assetId)
  if (asset?.kind === 'image') return true
  if (clip.aiSlot?.mediaOrigin === 'frame_provisional' || clip.aiSlot?.mediaOrigin === 'placeholder') {
    return asset ? asset.kind !== 'video' : true
  }
  return false
}

function scoreVideoCandidate(
  video: EditorAsset,
  identity: SceneIdentity,
  clipTrackName: string,
): number {
  let score = 0
  const videoId = extractSceneIdentityFromAsset(video)
  if (videoId && videoId.canonicalKey === identity.canonicalKey) {
    score += 1000
  }
  const wantsLipsync =
    identity.prefix === 'V' ||
    identity.prefix === 'I' ||
    /cantor|performance|lipsync/i.test(clipTrackName)
  const wantsBroll = identity.prefix === 'B' || /b-?roll|encena/i.test(clipTrackName)
  if (wantsLipsync && video.origin === 'lipsync') score += 120
  if (wantsBroll && video.origin !== 'lipsync') score += 120
  score += Math.min(90, extractAssetVersion(video) * 10)
  return score
}

/**
 * Seleciona o melhor asset de vídeo disponível para substituir uma imagem provisória/placeholder
 * de uma cena específica. Nunca mistura prefixos incompatíveis (`V01` nunca casa com `B01`).
 */
export function pickBestVideoAssetForScene(
  identity: SceneIdentity,
  videos: EditorAsset[],
  clipTrackName = '',
): EditorAsset | null {
  const candidates: Array<{ video: EditorAsset; score: number }> = []

  for (const video of videos) {
    if (!isRealAvailableVideo(video)) continue
    const vId = extractSceneIdentityFromAsset(video)
    if (!vId) continue

    const exactKeyMatch = vId.canonicalKey === identity.canonicalKey
    // Permite casar chave puramente numérica (`#01` ↔ `V01` ou `#01` ↔ `#01`) apenas quando
    // pelo menos um dos lados não tem prefixo tipado; nunca casa `V01` com `B01` ou `I01`.
    const compatibleNumericMatch =
      !exactKeyMatch &&
      vId.sceneNumber === identity.sceneNumber &&
      (identity.prefix === null || vId.prefix === null)

    if (!exactKeyMatch && !compatibleNumericMatch) continue
    candidates.push({
      video,
      score: scoreVideoCandidate(video, identity, clipTrackName),
    })
  }

  if (candidates.length === 0) return null
  candidates.sort(
    (a, b) =>
      b.score - a.score ||
      extractAssetVersion(b.video) - extractAssetVersion(a.video) ||
      String(b.video.createdAt ?? '').localeCompare(String(a.video.createdAt ?? '')),
  )
  return candidates[0]!.video
}

/**
 * Substitui um único clipe de imagem provisória / placeholder pelo vídeo real,
 * preservando posição na timeline, duração do corte, efeitos, transições, animações e enquadramento.
 * No canto, o ponto de entrada do take segue a posição do clipe na música (um quadro dividido ou aparado
 * continua a frase). Devolve `null` quando o take não cobre o trecho sem sair do sincronismo.
 */
export function buildUpgradedVideoClip(
  clip: EditorClip,
  videoAsset: EditorAsset,
  identity: SceneIdentity,
  hint?: SceneUpgradeHint | null,
): EditorClip | null {
  const currentDur = Math.max(MIN_CLIP_DURATION, clipDuration(clip))
  const videoDur = Math.max(MIN_CLIP_DURATION, videoAsset.duration)
  const slotSyncOffset = Math.max(
    0,
    Number.isFinite(hint?.syncOffsetSec)
      ? Number(hint!.syncOffsetSec)
      : Number.isFinite(clip.aiSlot?.syncOffsetSec)
        ? Number(clip.aiSlot!.syncOffsetSec)
        : 0,
  )
  const followsAudio = clip.aiSlot
    ? clip.aiSlot.sceneKind !== 'broll'
    : identity.prefix === 'V' || identity.prefix === 'I' || (identity.prefix === null && videoAsset.origin === 'lipsync')
  // Quanto o clipe andou desde o início do slot. Sem slot, o `inPoint` da imagem guarda o corte/apara,
  // a menos que ele já seja o próprio ponto de sincronismo.
  const moved = !followsAudio
    ? 0
    : clip.aiSlot
      ? clip.start - clip.aiSlot.plannedStartSec
      : Math.abs(clip.inPoint - slotSyncOffset) <= SYNC_TOLERANCE_SEC ? 0 : clip.inPoint

  let inPoint = 0
  let outPoint = videoDur
  if (followsAudio) {
    const takeTime = slotSyncOffset + moved
    if (takeTime < -SYNC_TOLERANCE_SEC || videoDur - takeTime < currentDur - MAX_UNCOVERED_SEC) return null
    inPoint = roundTime(Math.max(0, takeTime))
    outPoint = roundTime(Math.min(videoDur, inPoint + currentDur))
  } else if (videoDur >= currentDur) {
    inPoint = roundTime(Math.min(slotSyncOffset, videoDur - currentDur))
    outPoint = roundTime(Math.min(videoDur, inPoint + currentDur))
  }

  const sceneKind: EditorClipAiSlotMeta['sceneKind'] =
    clip.aiSlot?.sceneKind ??
    (identity.prefix === 'B'
      ? 'broll'
      : identity.prefix === 'I'
        ? 'instrumental'
        : videoAsset.origin === 'lipsync'
          ? 'vocal'
          : 'broll')
  const mediaOrigin: EditorClipMediaOrigin =
    sceneKind === 'broll'
      ? 'broll_narrative'
      : sceneKind === 'instrumental'
        ? 'instrumental_performance'
        : 'lipsync_vocal'
  const wasManuallyEdited = clip.aiSlot ? isClipManuallyEdited(clip) : false
  const nextSlotStatus: EditorClipAiSlotMeta['slotStatus'] = wasManuallyEdited
    ? 'manually_edited'
    : (hint?.slotStatus ??
      (clip.aiSlot?.slotStatus === 'qc_approved' ? 'qc_approved' : 'provisional'))
  const nextDuration = roundTime(outPoint - inPoint)

  const upgradedClip: EditorClip = {
    ...clip,
    assetId: videoAsset.id,
    inPoint,
    outPoint,
    sourceDuration: videoAsset.duration,
    muted: true,
    volume: 0,
    aiSlot: {
      runId: hint?.runId ?? clip.aiSlot?.runId ?? 'editor-auto-upgrade',
      sceneId:
        hint?.sceneId ??
        clip.aiSlot?.sceneId ??
        (identity.prefix ? identity.canonicalKey : `S${String(identity.sceneNumber).padStart(2, '0')}`),
      sceneNumber: hint?.sceneNumber ?? clip.aiSlot?.sceneNumber ?? identity.sceneNumber,
      sceneKind,
      sceneAssetId: hint?.sceneAssetId ?? clip.aiSlot?.sceneAssetId ?? null,
      sceneAssetVersion: extractAssetVersion(videoAsset),
      mediaOrigin,
      slotStatus: nextSlotStatus,
      aiBaselineFingerprint: clip.aiSlot?.aiBaselineFingerprint ?? null,
      plannedStartSec: clip.aiSlot?.plannedStartSec ?? roundTime(clip.start),
      plannedEndSec:
        clip.aiSlot?.plannedEndSec ??
        roundTime(clip.start + (hint?.expectedDurationSec ?? nextDuration)),
      // Referente ao início do slot: `plannedStartSec - syncOffsetSec` continua sendo a âncora do canto.
      syncOffsetSec: followsAudio ? roundTime(Math.max(0, inPoint - moved)) : inPoint,
      musicalSection: clip.aiSlot?.musicalSection ?? null,
      emotionalIntensity: clip.aiSlot?.emotionalIntensity ?? null,
      cameraMotion: clip.aiSlot?.cameraMotion ?? null,
      qcNote: clip.aiSlot?.qcNote ?? null,
      ...(clip.aiSlot?.manuallyLockedVersion ? { manuallyLockedVersion: true } : {}),
    },
  }

  if (!wasManuallyEdited && upgradedClip.aiSlot) {
    upgradedClip.aiSlot.aiBaselineFingerprint = computeAiClipFingerprint(upgradedClip)
  }

  return upgradedClip
}

/**
 * Varre a timeline e substitui automaticamente todos os clipes de imagem provisória
 * (`Frame Real`, `kind === 'image'`) ou placeholders desbloqueados pelos vídeos reais
 * correspondentes já presentes em `assets` (ex.: `V01 (Frame Real v1)` → `V01 (Performance v1)`).
 *
 * Regras de segurança:
 * - Nunca sobrescreve clipes que já são vídeos reais.
 * - Nunca modifica faixas travadas (`track.locked`) nem clipes travados (`aiSlot.lockedByHuman`).
 * - Nunca mexe em faixas de áudio, legendas, títulos ou efeitos.
 * - Preserva posição, cortes, efeitos, transições, animações, escala e opacidade do usuário.
 */
export function autoUpgradeImageClipsToVideos(
  timeline: EditorTimeline,
  assets: EditorAsset[],
  opts: {
    /** Se informado, limita os vídeos candidatos a este subconjunto (ex.: vídeos selecionados/importados). */
    candidateVideos?: EditorAsset[]
    /** Dicas opcionais de `syncOffsetSec` / `slotStatus` indexadas por chave canônica (`V01`, `#01`). */
    sceneHints?: Map<string, SceneUpgradeHint>
  } = {},
): AutoUpgradeImageToVideoResult {
  const assetById = new Map(assets.map((asset) => [asset.id, asset]))
  const trackById = new Map(timeline.tracks.map((track) => [track.id, track]))
  const videoPool = (opts.candidateVideos ?? assets).filter(isRealAvailableVideo)

  if (videoPool.length === 0) {
    return { timeline, upgradedCount: 0, upgraded: [] }
  }

  const upgraded: UpgradedClipRecord[] = []
  let changed = false

  const nextClips = timeline.clips.map((clip) => {
    if (!isStaticImageOrPlaceholderClip(clip, assetById)) return clip
    const track = trackById.get(clip.trackId)
    if (!track || track.kind !== 'video' || track.locked) return clip
    if (clip.locked || clip.aiSlot?.manuallyLockedVersion) return clip

    const currentAsset = assetById.get(clip.assetId) ?? null
    const identity = extractSceneIdentityFromClip(clip, currentAsset)
    if (!identity) return clip

    const hint =
      opts.sceneHints?.get(identity.canonicalKey) ??
      opts.sceneHints?.get(formatSceneKey(null, identity.sceneNumber)) ??
      null
    const compatible = videoPool.filter((video) => buildUpgradedVideoClip(clip, video, identity, hint))
    const bestVideo = pickBestVideoAssetForScene(identity, compatible, track.name)
    if (!bestVideo || bestVideo.id === clip.assetId) return clip

    const nextClip = buildUpgradedVideoClip(clip, bestVideo, identity, hint)!
    changed = true
    upgraded.push({
      clipId: clip.id,
      sceneKey: identity.canonicalKey,
      previousAssetId: clip.assetId,
      previousAssetName: currentAsset?.name ?? clip.aiSlot?.sceneId ?? clip.assetId,
      nextAssetId: bestVideo.id,
      nextAssetName: bestVideo.name,
    })
    return nextClip
  })

  if (!changed) {
    return { timeline, upgradedCount: 0, upgraded: [] }
  }

  return {
    timeline: { ...timeline, clips: nextClips },
    upgradedCount: upgraded.length,
    upgraded,
  }
}

/**
 * Conta quantos clipes de imagem provisória/placeholder na timeline já possuem
 * vídeo real correspondente disponível na biblioteca do projeto.
 */
export function countUpgradeableImageClips(
  timeline: EditorTimeline,
  assets: EditorAsset[],
): number {
  return autoUpgradeImageClipsToVideos(timeline, assets).upgradedCount
}
