import type { ChannelLink, ReleaseArtStatus, ReleaseDirection, ReleaseTitle } from './releasePackage'
import type { EditorClipColorGrade } from './editor/types'
import { checkReleasePair } from './releasePackage'

export type CompilationVisualMode = 'single_image' | 'per_track_image'
export type CompilationStatus = 'draft' | 'ready' | 'scheduled' | 'published'
export type CompilationVisualPresetId =
  | 'cinema_breathing'
  | 'warm_glow'
  | 'vintage_film'
  | 'minimal_clean'

export const COMPILATION_DEFAULT_INTERVAL_DAYS = 14
export const COMPILATION_MIN_TRACKS = 5
export const COMPILATION_MAX_TRACKS = 10
export const COMPILATION_DEFAULT_TRACK_COUNT = 7
export const COMPILATION_DEFAULT_MAX_OVERLAP = 2
export const COMPILATION_DEFAULT_TRACK_GAP_SEC = 1.2
export const COMPILATION_DEFAULT_FADE_SEC = 1.5
export const COMPILATION_FOCUS_ARTIST_LABEL = 'Daniel de Jesus'

const MAX_DESCRIPTION_BYTES = 5000

export type CompilationVisualPreset = {
  id: CompilationVisualPresetId
  label: string
  description: string
  effectIds: string[]
  transitionId: string
  transitionDuration: number
  colorGrade: EditorClipColorGrade | null
}

export const COMPILATION_VISUAL_PRESETS: readonly CompilationVisualPreset[] = [
  {
    id: 'cinema_breathing',
    label: 'Câmera Respirando + Cinemático',
    description: 'Movimento sutil na imagem fixa com contraste de cinema e vinheta suave.',
    effectIds: ['cinema-drift', 'cinematic', 'vignette-soft'],
    transitionId: 'fade',
    transitionDuration: 0.8,
    colorGrade: null,
  },
  {
    id: 'warm_glow',
    label: 'Brilho Quente',
    description: 'Flutuação suave com bloom luminoso e temperatura levemente acolhedora.',
    effectIds: ['cinema-drift', 'bloom', 'vignette-soft'],
    transitionId: 'fade',
    transitionDuration: 0.85,
    colorGrade: { temperature: 5600, contrast: 1.06, saturation: 1.05, lookName: 'Brilho Quente' },
  },
  {
    id: 'vintage_film',
    label: 'Filme Analógico',
    description: 'Câmera respirando com grão sutil de película e vinheta nas bordas.',
    effectIds: ['cinema-drift', 'old-film', 'vignette-soft'],
    transitionId: 'fade-color',
    transitionDuration: 0.8,
    colorGrade: null,
  },
  {
    id: 'minimal_clean',
    label: 'Movimento Limpo',
    description: 'Apenas o respiro sutil na imagem, preservando as cores originais da arte.',
    effectIds: ['cinema-drift'],
    transitionId: 'fade',
    transitionDuration: 0.6,
    colorGrade: null,
  },
] as const

export function getCompilationVisualPreset(id: string | null | undefined): CompilationVisualPreset {
  return COMPILATION_VISUAL_PRESETS.find((preset) => preset.id === id) ?? COMPILATION_VISUAL_PRESETS[0]
}

export function normalizeArtistKey(name: string | null | undefined): string {
  return String(name ?? '')
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
}

/** Foco inicial exclusivo no Daniel de Jesus (estruturado por canal para liberar outros depois). */
export function isCompilationFocusChannel(name: string | null | undefined): boolean {
  const normalized = normalizeArtistKey(name)
  return normalized === 'daniel de jesus' || normalized.startsWith('daniel de jesus ')
}

export type CompilationTrackItem = {
  position: number
  trackId: string
  projectId: string | null
  title: string
  audioPath: string
  durationSec: number
  startSec: number
  imagePath: string | null
  imageUrl?: string | null
}

export type CompilationTrackCandidate = {
  trackId: string
  projectId: string | null
  title: string
  audioPath: string
  durationSec: number
  usageCount: number
  lastUsedAt: string | null
  lastCompilationId: string | null
  usedInPrevious: boolean
  defaultImagePath: string | null
  defaultImageUrl: string | null
}

export type CompilationSelectionDiagnostics = {
  requestedCount: number
  selectedCount: number
  freshCount: number
  reusedFromPreviousCount: number
  maxAllowedOverlap: number
  repeatedPairsCount: number
  repeatedOpener: boolean
  repeatedExactSet: boolean
  warnings: string[]
}

export type CompilationSelectionPlan = {
  tracks: CompilationTrackItem[]
  totalDurationSec: number
  diagnostics: CompilationSelectionDiagnostics
}

export type CompilationThumbArt = ReleaseDirection & {
  id: string
  flowSceneId: string | null
  status: ReleaseArtStatus
  error?: string
  filePath?: string
  previewUrl?: string | null
  createdAt: string
}

export type CompilationReleaseState = {
  titles: ReleaseTitle[]
  hook: string
  about: string
  invite: string
  hashtags: string[]
  tags: string[]
  provider: string
  generatedAt: string | null
  rejectedTitles: string[]
  rejectedDescriptions: string[]
  thumbArts: CompilationThumbArt[]
  flowProjectId: string | null
  flowBatchId: string | null
}

export type CompilationCadenceStatus = {
  intervalDays: number
  lastCompilationId: string | null
  lastCompilationTitle: string | null
  lastCompilationDate: string | null
  nextDueDate: string
  daysUntilNext: number
  isDueNow: boolean
  recommendedVisualMode: CompilationVisualMode
}

export type CompilationRecord = {
  id: string
  channelId: string
  channelName: string
  name: string
  status: CompilationStatus
  visualMode: CompilationVisualMode
  visualPreset: CompilationVisualPresetId
  showTrackTitles: boolean
  trackGapSec: number
  fadeSec: number
  tracks: CompilationTrackItem[]
  totalDurationSec: number
  selectedTitle: string
  description: string
  hashtags: string
  tags: string
  releaseState: CompilationReleaseState
  selectedThumbPath: string | null
  selectedThumbUrl: string | null
  singleImagePath: string | null
  singleImageUrl: string | null
  editorProjectId: string | null
  editorProjectExists: boolean
  scheduledVideoId: string | null
  scheduledDate: string | null
  notes: string
  createdAt: string
  updatedAt: string
}

export type CompilationWorkspace = {
  focusChannelId: string | null
  focusChannelName: string | null
  artistLinks: ChannelLink[]
  hasArtistReferences: boolean
  candidates: CompilationTrackCandidate[]
  compilations: CompilationRecord[]
  cadence: CompilationCadenceStatus
  busyCompilationId: string | null
  busyStage: 'texts' | 'thumbs' | 'editor' | null
}

export type CompilationHistoryEntry = {
  id: string
  trackIds: string[]
  visualMode: CompilationVisualMode
  scheduledDate: string | null
  createdAt: string
  title: string
}

export function emptyCompilationReleaseState(): CompilationReleaseState {
  return {
    titles: [],
    hook: '',
    about: '',
    invite: '',
    hashtags: [],
    tags: [],
    provider: '',
    generatedAt: null,
    rejectedTitles: [],
    rejectedDescriptions: [],
    thumbArts: [],
    flowProjectId: null,
    flowBatchId: null,
  }
}

export function formatCompilationTimestamp(totalSeconds: number, forceHours = false): string {
  const safe = Math.max(0, Math.floor(Number.isFinite(totalSeconds) ? totalSeconds : 0))
  const hours = Math.floor(safe / 3600)
  const minutes = Math.floor((safe % 3600) / 60)
  const seconds = safe % 60
  const pad = (n: number) => String(n).padStart(2, '0')
  if (hours > 0 || forceHours) {
    return `${hours}:${pad(minutes)}:${pad(seconds)}`
  }
  return `${pad(minutes)}:${pad(seconds)}`
}

export function computeCompilationTrackTimestamps(
  tracks: ReadonlyArray<Omit<CompilationTrackItem, 'position' | 'startSec'>>,
  trackGapSec = COMPILATION_DEFAULT_TRACK_GAP_SEC,
): { tracks: CompilationTrackItem[]; totalDurationSec: number } {
  const gap = Math.max(0, Math.min(10, Number.isFinite(trackGapSec) ? trackGapSec : COMPILATION_DEFAULT_TRACK_GAP_SEC))
  let cursor = 0
  const result: CompilationTrackItem[] = []
  for (let i = 0; i < tracks.length; i += 1) {
    const item = tracks[i]!
    const durationSec = Math.max(0, Number.isFinite(item.durationSec) ? item.durationSec : 0)
    const startSec = Number(cursor.toFixed(3))
    result.push({
      ...item,
      position: i,
      durationSec,
      startSec,
    })
    cursor += durationSec
    if (i < tracks.length - 1) {
      cursor += gap
    }
  }
  return {
    tracks: result,
    totalDurationSec: Number(cursor.toFixed(3)),
  }
}

export function formatCompilationChapters(tracks: ReadonlyArray<CompilationTrackItem>, totalDurationSec?: number): string {
  if (!tracks.length) return ''
  const total = totalDurationSec ?? tracks.reduce((max, t) => Math.max(max, t.startSec + t.durationSec), 0)
  const forceHours = total >= 3600
  return tracks
    .map((track) => `${formatCompilationTimestamp(track.startSec, forceHours)} ${track.title}`)
    .join('\n')
}

const STREAMING_NAMES = new Set(['spotify', 'apple music', 'amazon music', 'deezer', 'youtube music', 'tidal', 'soundcloud'])

function utf8Bytes(value: string): number {
  return new TextEncoder().encode(value).length
}

export function composeCompilationDescription(input: {
  hook?: string
  about?: string
  invite?: string
  hashtags?: readonly string[]
  tracks: ReadonlyArray<CompilationTrackItem>
  totalDurationSec?: number
  artistName: string
  links: ReadonlyArray<ChannelLink>
}): string {
  const hook = String(input.hook ?? '').trim()
  const about = String(input.about ?? '').trim()
  const invite = String(input.invite ?? '').trim()
  const chapters = formatCompilationChapters(input.tracks, input.totalDurationSec)
  const chaptersBlock = chapters ? `Músicas desta coletânea:\n${chapters}` : ''
  const tagsLine = (input.hashtags ?? [])
    .map((tag) => {
      const clean = String(tag ?? '').replace(/^#+/, '').replace(/\s+/g, '')
      return clean ? `#${clean}` : ''
    })
    .filter(Boolean)
    .slice(0, 6)
    .join(' ')

  const streaming: ChannelLink[] = []
  const social: ChannelLink[] = []
  for (const link of input.links) {
    if (STREAMING_NAMES.has(link.name.trim().toLowerCase())) streaming.push(link)
    else social.push(link)
  }
  const linkLines = (items: ChannelLink[]) => items.map((l) => `${l.name}: ${l.url}`).join('\n')
  const linksParts = [
    streaming.length ? `Ouça ${input.artistName} nas plataformas:\n${linkLines(streaming)}` : '',
    social.length ? `Acompanhe ${input.artistName}:\n${linkLines(social)}` : '',
  ].filter(Boolean)

  const assemble = (body: string) =>
    [hook, body, chaptersBlock, invite, ...linksParts, tagsLine]
      .map((section) => section.trim())
      .filter(Boolean)
      .join('\n\n')

  const full = assemble(about)
  if (utf8Bytes(full) <= MAX_DESCRIPTION_BYTES) return full
  const withoutAbout = assemble('')
  if (utf8Bytes(withoutAbout) <= MAX_DESCRIPTION_BYTES) {
    const budget = MAX_DESCRIPTION_BYTES - utf8Bytes(withoutAbout) - 6
    let trimmed = about
    while (trimmed.length > 40 && utf8Bytes(trimmed) > budget) {
      trimmed = trimmed.slice(0, Math.max(0, trimmed.length - 25)).trimEnd()
    }
    return assemble(trimmed)
  }
  return withoutAbout
}

function createMulberry32(seed: number): () => number {
  let state = seed >>> 0
  return () => {
    state = (state + 0x6d2b79f5) >>> 0
    let t = Math.imul(state ^ (state >>> 15), 1 | state)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

function shuffleWithRng<T>(items: readonly T[], rng: () => number): T[] {
  const copy = [...items]
  for (let i = copy.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rng() * (i + 1))
    const tmp = copy[i]!
    copy[i] = copy[j]!
    copy[j] = tmp
  }
  return copy
}

function canonicalSetKey(trackIds: readonly string[]): string {
  return [...trackIds].sort().join('|')
}

function sequenceKey(trackIds: readonly string[]): string {
  return trackIds.join('|')
}

function undirectedPairKey(a: string, b: string): string {
  return a < b ? `${a}<->${b}` : `${b}<->${a}`
}

function directedPairKey(a: string, b: string): string {
  return `${a}->${b}`
}

/**
 * Seleciona e ordena de 5 a 10 músicas sem repetição dentro da coletânea,
 * limitando sobreposição com a coletânea anterior (1–2 faixas no máximo quando possível)
 * e otimizando a ordem para nunca repetir sequência, música de abertura ou pares consecutivos.
 */
export function selectCompilationTracks(input: {
  candidates: ReadonlyArray<CompilationTrackCandidate>
  history: ReadonlyArray<CompilationHistoryEntry>
  count?: number
  maxOverlapWithPrevious?: number
  pinnedTrackIds?: readonly string[]
  excludedTrackIds?: readonly string[]
  trackGapSec?: number
  seed?: number
}): CompilationSelectionPlan {
  const excluded = new Set(input.excludedTrackIds ?? [])
  const uniqueCandidates: CompilationTrackCandidate[] = []
  const seenCandidateIds = new Set<string>()
  for (const candidate of input.candidates) {
    if (!candidate.trackId || seenCandidateIds.has(candidate.trackId) || excluded.has(candidate.trackId)) continue
    seenCandidateIds.add(candidate.trackId)
    uniqueCandidates.push(candidate)
  }

  const requestedCount = Math.max(
    COMPILATION_MIN_TRACKS,
    Math.min(COMPILATION_MAX_TRACKS, Math.round(input.count ?? COMPILATION_DEFAULT_TRACK_COUNT)),
  )
  const maxAllowedOverlap = Math.max(
    0,
    Math.min(2, Math.round(input.maxOverlapWithPrevious ?? COMPILATION_DEFAULT_MAX_OVERLAP)),
  )
  const targetCount = Math.min(requestedCount, uniqueCandidates.length)
  const warnings: string[] = []

  if (uniqueCandidates.length === 0) {
    return {
      tracks: [],
      totalDurationSec: 0,
      diagnostics: {
        requestedCount,
        selectedCount: 0,
        freshCount: 0,
        reusedFromPreviousCount: 0,
        maxAllowedOverlap,
        repeatedPairsCount: 0,
        repeatedOpener: false,
        repeatedExactSet: false,
        warnings: ['Nenhuma música disponível para este cantor ainda.'],
      },
    }
  }

  if (uniqueCandidates.length < requestedCount) {
    warnings.push(
      `O acervo disponível tem ${uniqueCandidates.length} ${uniqueCandidates.length === 1 ? 'música' : 'músicas'} (pedido: ${requestedCount}).`,
    )
  }

  const seed = Number.isFinite(input.seed) ? Math.floor(input.seed!) : Date.now()
  const rng = createMulberry32(seed)

  const previous = input.history[0]
  const previousSet = new Set(previous?.trackIds ?? [])
  const recentSet = new Set(input.history.slice(0, 3).flatMap((entry) => entry.trackIds))
  const historicalSets = new Set(input.history.map((entry) => canonicalSetKey(entry.trackIds)))
  const historicalSequences = new Set(input.history.map((entry) => sequenceKey(entry.trackIds)))
  const historicalOpeners = new Set(input.history.map((entry) => entry.trackIds[0]).filter((id): id is string => Boolean(id)))
  const historicalDirectedPairs = new Set<string>()
  const historicalUndirectedPairs = new Set<string>()
  for (const entry of input.history) {
    for (let i = 0; i < entry.trackIds.length - 1; i += 1) {
      const a = entry.trackIds[i]!
      const b = entry.trackIds[i + 1]!
      historicalDirectedPairs.add(directedPairKey(a, b))
      historicalUndirectedPairs.add(undirectedPairKey(a, b))
    }
  }
  const previousPositionById = new Map<string, number>()
  previous?.trackIds.forEach((id, idx) => previousPositionById.set(id, idx))

  const byId = new Map(uniqueCandidates.map((c) => [c.trackId, c]))
  const selectedIds: string[] = []
  const selectedSet = new Set<string>()
  let overlapCount = 0

  const addCandidate = (id: string): boolean => {
    if (selectedSet.has(id) || !byId.has(id) || selectedIds.length >= targetCount) return false
    selectedSet.add(id)
    selectedIds.push(id)
    if (previousSet.has(id)) overlapCount += 1
    return true
  }

  // 1. Pinned tracks go first
  for (const pinnedId of input.pinnedTrackIds ?? []) {
    addCandidate(pinnedId)
  }

  const remaining = uniqueCandidates.filter((c) => !selectedSet.has(c.trackId))
  const rankBucketed = (items: CompilationTrackCandidate[]) => {
    const jitter = new Map(items.map((item) => [item.trackId, rng()]))
    return [...items].sort((a, b) => {
      const aRecent = recentSet.has(a.trackId) ? 1 : 0
      const bRecent = recentSet.has(b.trackId) ? 1 : 0
      if (a.usageCount !== b.usageCount) return a.usageCount - b.usageCount
      if (aRecent !== bRecent) return aRecent - bRecent
      const aUsed = a.lastUsedAt ?? ''
      const bUsed = b.lastUsedAt ?? ''
      if (aUsed !== bUsed) return aUsed.localeCompare(bUsed)
      return (jitter.get(a.trackId) ?? 0) - (jitter.get(b.trackId) ?? 0)
    })
  }

  // Tier 0: Never used in any compilation
  const freshPool = shuffleWithRng(
    remaining.filter((c) => c.usageCount === 0 && !previousSet.has(c.trackId)),
    rng,
  )
  // Tier 1: Used in older compilations, NOT in the most recent compilation
  const restedPool = rankBucketed(remaining.filter((c) => c.usageCount > 0 && !previousSet.has(c.trackId)))
  // Tier 2: Used in the most recent compilation (capped at maxAllowedOverlap unless catalog forces it)
  const previousPool = rankBucketed(remaining.filter((c) => previousSet.has(c.trackId)))

  for (const item of freshPool) {
    if (selectedIds.length >= targetCount) break
    addCandidate(item.trackId)
  }
  for (const item of restedPool) {
    if (selectedIds.length >= targetCount) break
    addCandidate(item.trackId)
  }
  // Controlled overlap from previous compilation (up to maxAllowedOverlap)
  for (const item of previousPool) {
    if (selectedIds.length >= targetCount) break
    if (overlapCount >= maxAllowedOverlap) break
    addCandidate(item.trackId)
  }
  // Only if catalog size makes it mathematically impossible to hit targetCount otherwise
  if (selectedIds.length < targetCount) {
    for (const item of previousPool) {
      if (selectedIds.length >= targetCount) break
      addCandidate(item.trackId)
    }
    if (overlapCount > maxAllowedOverlap) {
      warnings.push(
        `Com ${uniqueCandidates.length} músicas no acervo, foi necessário reaproveitar ${overlapCount} da coletânea anterior (limite ideal: ${maxAllowedOverlap}), mas a ordem foi montada para não repetir sequência.`,
      )
    }
  }

  // Avoid exact same set as ANY previous compilation when an alternative track exists
  const pinnedSet = new Set(input.pinnedTrackIds ?? [])
  if (historicalSets.has(canonicalSetKey(selectedIds))) {
    const unused = [...freshPool, ...restedPool, ...previousPool].filter((c) => !selectedSet.has(c.trackId))
    outer: for (const replacement of unused) {
      for (let i = selectedIds.length - 1; i >= 0; i -= 1) {
        const currentId = selectedIds[i]!
        if (pinnedSet.has(currentId)) continue
        const nextOverlap = overlapCount - (previousSet.has(currentId) ? 1 : 0) + (previousSet.has(replacement.trackId) ? 1 : 0)
        if (nextOverlap > maxAllowedOverlap && overlapCount <= maxAllowedOverlap) continue
        const trial = [...selectedIds]
        trial[i] = replacement.trackId
        if (!historicalSets.has(canonicalSetKey(trial))) {
          selectedIds[i] = replacement.trackId
          selectedSet.delete(currentId)
          selectedSet.add(replacement.trackId)
          overlapCount = nextOverlap
          break outer
        }
      }
    }
  }

  // Step B: Optimize track order to avoid repeated sequences, openers, and consecutive pairs
  const scoreOrder = (order: readonly string[]): number => {
    let score = 0
    if (historicalSequences.has(sequenceKey(order))) score += 100_000
    const opener = order[0]
    if (opener && previous?.trackIds[0] === opener) score += 2_000
    else if (opener && historicalOpeners.has(opener)) score += 400
    for (let i = 0; i < order.length; i += 1) {
      const id = order[i]!
      if (previousPositionById.get(id) === i) score += 40
      if (i < order.length - 1) {
        const nextId = order[i + 1]!
        if (historicalDirectedPairs.has(directedPairKey(id, nextId))) score += 500
        else if (historicalUndirectedPairs.has(undirectedPairKey(id, nextId))) score += 120
      }
    }
    return score
  }

  const polishWith2Opt = (initial: string[]): string[] => {
    const best = [...initial]
    let bestScore = scoreOrder(best)
    if (bestScore === 0) return best
    let improved = true
    let passes = 0
    while (improved && passes < 12) {
      improved = false
      passes += 1
      for (let i = 0; i < best.length; i += 1) {
        for (let j = i + 1; j < best.length; j += 1) {
          const tmp = best[i]!
          best[i] = best[j]!
          best[j] = tmp
          const nextScore = scoreOrder(best)
          if (nextScore < bestScore) {
            bestScore = nextScore
            improved = true
            if (bestScore === 0) return best
          } else {
            best[j] = best[i]!
            best[i] = tmp
          }
        }
      }
    }
    return best
  }

  let bestOrder = polishWith2Opt(shuffleWithRng(selectedIds, rng))
  let bestScore = scoreOrder(bestOrder)

  const trials = Math.min(48, Math.max(12, selectedIds.length * 6))
  for (let trial = 0; trial < trials && bestScore > 0; trial += 1) {
    let candidateOrder: string[]
    if (trial < selectedIds.length) {
      // Greedy construction starting from each distinct opener
      const startId = selectedIds[trial]!
      const pool = shuffleWithRng(selectedIds.filter((id) => id !== startId), rng)
      candidateOrder = [startId]
      while (pool.length > 0) {
        const prev = candidateOrder[candidateOrder.length - 1]!
        let bestIdx = 0
        let minStepCost = Infinity
        for (let idx = 0; idx < pool.length; idx += 1) {
          const next = pool[idx]!
          let stepCost = 0
          if (historicalDirectedPairs.has(directedPairKey(prev, next))) stepCost += 500
          else if (historicalUndirectedPairs.has(undirectedPairKey(prev, next))) stepCost += 120
          if (previousPositionById.get(next) === candidateOrder.length) stepCost += 40
          if (stepCost < minStepCost) {
            minStepCost = stepCost
            bestIdx = idx
          }
        }
        candidateOrder.push(pool.splice(bestIdx, 1)[0]!)
      }
    } else {
      candidateOrder = shuffleWithRng(selectedIds, rng)
    }

    const polished = polishWith2Opt(candidateOrder)
    const polishedScore = scoreOrder(polished)
    if (polishedScore < bestScore) {
      bestOrder = polished
      bestScore = polishedScore
    }
  }

  let repeatedPairsCount = 0
  for (let i = 0; i < bestOrder.length - 1; i += 1) {
    if (historicalDirectedPairs.has(directedPairKey(bestOrder[i]!, bestOrder[i + 1]!))) {
      repeatedPairsCount += 1
    }
  }
  const repeatedOpener = Boolean(bestOrder[0] && previous?.trackIds[0] === bestOrder[0])
  const repeatedExactSet = historicalSets.has(canonicalSetKey(bestOrder))
  const freshCount = bestOrder.filter((id) => (byId.get(id)?.usageCount ?? 0) === 0).length
  const reusedFromPreviousCount = bestOrder.filter((id) => previousSet.has(id)).length

  if (repeatedExactSet) {
    warnings.push('O acervo atual ainda é pequeno e repetiu o mesmo conjunto de músicas de uma coletânea antiga (mas com ordem diferente).')
  }
  if (repeatedPairsCount > 0) {
    warnings.push(`${repeatedPairsCount} transição(ões) consecutiva(s) já apareceram antes devido ao tamanho atual do acervo.`)
  }

  const rawItems = bestOrder.map((id) => {
    const c = byId.get(id)!
    return {
      trackId: c.trackId,
      projectId: c.projectId,
      title: c.title,
      audioPath: c.audioPath,
      durationSec: c.durationSec,
      imagePath: c.defaultImagePath,
      imageUrl: c.defaultImageUrl,
    }
  })

  const { tracks, totalDurationSec } = computeCompilationTrackTimestamps(rawItems, input.trackGapSec)

  return {
    tracks,
    totalDurationSec,
    diagnostics: {
      requestedCount,
      selectedCount: tracks.length,
      freshCount,
      reusedFromPreviousCount,
      maxAllowedOverlap,
      repeatedPairsCount,
      repeatedOpener,
      repeatedExactSet,
      warnings,
    },
  }
}

function toIsoDateKey(date: Date): string {
  const year = date.getFullYear()
  const month = String(date.getMonth() + 1).padStart(2, '0')
  const day = String(date.getDate()).padStart(2, '0')
  return `${year}-${month}-${day}`
}

function parseDateKeySafe(value: string | null | undefined): Date | null {
  if (!value) return null
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(value.trim())
  if (!match) return null
  const year = Number(match[1])
  const month = Number(match[2])
  const day = Number(match[3])
  const parsed = new Date(year, month - 1, day)
  return Number.isNaN(parsed.getTime()) ? null : parsed
}

function addDays(base: Date, days: number): Date {
  const next = new Date(base.getFullYear(), base.getMonth(), base.getDate())
  next.setDate(next.getDate() + days)
  return next
}

/**
 * Calcula a cadência quinzenal (14 dias) e alterna automaticamente o modo visual
 * sugerido entre `single_image` e `per_track_image`.
 */
export function computeCompilationCadence(
  history: ReadonlyArray<CompilationHistoryEntry>,
  options: { now?: Date; intervalDays?: number; occupiedDates?: ReadonlySet<string> } = {},
): CompilationCadenceStatus {
  const intervalDays = Math.max(1, Math.round(options.intervalDays ?? COMPILATION_DEFAULT_INTERVAL_DAYS))
  const today = options.now ?? new Date()
  const todayMidnight = new Date(today.getFullYear(), today.getMonth(), today.getDate())

  const sorted = [...history].sort((a, b) => {
    const aKey = a.scheduledDate || a.createdAt
    const bKey = b.scheduledDate || b.createdAt
    return bKey.localeCompare(aKey)
  })
  const latest = sorted[0] ?? null
  const recommendedVisualMode: CompilationVisualMode =
    latest?.visualMode === 'single_image' ? 'per_track_image' : 'single_image'

  if (!latest) {
    let suggested = todayMidnight
    while (options.occupiedDates?.has(toIsoDateKey(suggested))) {
      suggested = addDays(suggested, 1)
    }
    return {
      intervalDays,
      lastCompilationId: null,
      lastCompilationTitle: null,
      lastCompilationDate: null,
      nextDueDate: toIsoDateKey(suggested),
      daysUntilNext: 0,
      isDueNow: true,
      recommendedVisualMode,
    }
  }

  const lastDate = parseDateKeySafe(latest.scheduledDate) ?? parseDateKeySafe(latest.createdAt) ?? todayMidnight
  const dueDate = addDays(lastDate, intervalDays)
  const diffDays = Math.round((dueDate.getTime() - todayMidnight.getTime()) / 86_400_000)

  let suggested = dueDate.getTime() < todayMidnight.getTime() ? todayMidnight : dueDate
  for (let i = 0; i < 14; i += 1) {
    if (!options.occupiedDates?.has(toIsoDateKey(suggested))) break
    suggested = addDays(suggested, 1)
  }

  return {
    intervalDays,
    lastCompilationId: latest.id,
    lastCompilationTitle: latest.title,
    lastCompilationDate: toIsoDateKey(lastDate),
    nextDueDate: toIsoDateKey(suggested),
    daysUntilNext: diffDays,
    isDueNow: diffDays <= 0,
    recommendedVisualMode,
  }
}

// --- Schemas e prompts dedicados para Coletâneas no YouTube ---

const strictObject = (properties: Record<string, unknown>) => ({
  type: 'object',
  additionalProperties: false,
  properties,
  required: Object.keys(properties),
})

export const COMPILATION_TEXTS_SCHEMA = strictObject({
  titles: {
    type: 'array',
    items: strictObject({
      title: { type: 'string', description: 'Título pronto para coletânea musical no YouTube em português do Brasil' },
      angle: { type: 'string', description: 'Ângulo editorial em 2 a 4 palavras' },
      reason: { type: 'string', description: 'Por que funciona bem para coletânea musical no YouTube' },
    }),
  },
  hook: {
    type: 'string',
    description: '1 a 2 linhas fortes de abertura antes do "mostrar mais" (até 210 caracteres), mencionando o artista naturalmente',
  },
  about: {
    type: 'string',
    description: '2 parágrafos curtos, humanos e calorosos sobre o clima e propósito desta seleção de músicas, sem clichês robóticos de IA',
  },
  invite: {
    type: 'string',
    description: 'Opcional: 1 frase curta e natural (ou string vazia "")',
  },
  hashtags: {
    type: 'array',
    items: { type: 'string' },
    description: 'De 3 a 5 hashtags reais e buscadas sem espaços',
  },
  tags: {
    type: 'array',
    items: { type: 'string' },
    description: 'De 12 a 18 tags estratégicas para busca de coletâneas/louvores no YouTube',
  },
})

const thumbDirectionSchema = strictObject({
  concept: { type: 'string', description: 'Conceito visual em uma frase em português' },
  lettering: { type: 'string', description: 'Texto curto de 2 a 4 palavras impresso na thumbnail, sem repetir o título' },
  typography: { type: 'string', description: 'Typography style, weight, finish and integration in English' },
  palette: { type: 'string', description: 'Specific named color palette in English' },
  prompt: { type: 'string', description: 'Complete 16:9 YouTube thumbnail image prompt in English' },
})

export const COMPILATION_THUMBS_SCHEMA = strictObject({
  thumbnails: {
    type: 'array',
    items: thumbDirectionSchema,
  },
})

export function buildCompilationTextsPrompt(input: {
  artistName: string
  channelDescription: string
  tracks: ReadonlyArray<CompilationTrackItem>
  totalDurationSec: number
  recentTitles: readonly string[]
  recentDescriptions: readonly string[]
  rejectedTitles: readonly string[]
  rejectedDescriptions: readonly string[]
  neuralBlock: string
}): string {
  const durationMin = Math.max(1, Math.round(input.totalDurationSec / 60))
  const trackLines = input.tracks.map(
    (t, idx) => `${idx + 1}. ${t.title} (${formatCompilationTimestamp(t.startSec)} · ${formatCompilationTimestamp(t.durationSec)})`,
  )
  return [
    'Você é o estrategista editorial de YouTube do Atlas Studio. Crie títulos, descrição, hashtags e tags para uma COLETÂNEA MUSICAL em vídeo (playlist contínua / seleção especial) do artista abaixo.',
    'Responda SOMENTE com o JSON no schema pedido.',
    '',
    `ARTISTA: ${input.artistName}`,
    input.channelDescription ? `IDENTIDADE DO CANAL: ${input.channelDescription.slice(0, 600)}` : '',
    `QUANTIDADE DE MÚSICAS: ${input.tracks.length} músicas · DURAÇÃO TOTAL APROXIMADA: ${durationMin} minutos`,
    'FAIXAS DESTA COLETÂNEA:',
    ...trackLines,
    '',
    input.neuralBlock ? `PREFERÊNCIAS DO DONO (Atlas Neural):\n${input.neuralBlock}` : '',
    input.recentTitles.length
      ? `TÍTULOS RECENTES DO CANAL E DE COLETÂNEAS ANTERIORES (NUNCA repita abertura nem fórmula):\n${input.recentTitles.map((t) => `- ${t}`).join('\n')}`
      : '',
    input.rejectedTitles.length
      ? `TÍTULOS DESCARTADOS NESTA COLETÂNEA (traga ângulos novos):\n${input.rejectedTitles.map((t) => `- ${t}`).join('\n')}`
      : '',
    input.recentDescriptions.length
      ? `ABERTURAS DE DESCRIÇÕES RECENTES (varie o estilo e o vocabulário):\n${input.recentDescriptions.map((d) => `- ${d}`).join('\n')}`
      : '',
    input.rejectedDescriptions.length
      ? `DESCRIÇÕES ANTERIORES DESTA COLETÂNEA (escreva uma abordagem diferente):\n${input.rejectedDescriptions.map((d) => `- ${d}`).join('\n')}`
      : '',
    '',
    'REGRAS OBRIGATÓRIAS:',
    '- Escreva tudo em português do Brasil natural e humano.',
    '- Entregue 5 títulos distintos com alto CTR para coletâneas musicais (misturando benefício emocional, momento de escuta como oração/paz/trabalho/madrugada, quantidade de músicas ou destaque da seleção, sempre incluindo o nome do artista de forma limpa).',
    '- Nunca escreva a lista de timestamps dentro de "about" nem de "hook" — o código anexa automaticamente a seção exata de capítulos e os links oficiais do artista.',
    '- Evite clichês robóticos ("mergulhe numa jornada", "prepare seu coração", "nesta obra-prima").',
  ]
    .filter(Boolean)
    .join('\n')
}

export function buildCompilationThumbsPrompt(input: {
  artistName: string
  compilationTitle: string
  tracks: ReadonlyArray<CompilationTrackItem>
  totalDurationSec: number
  artistNotes: string
  usedDirections: readonly string[]
  hasRecentThumbs: boolean
  masterPrompt?: string
}): string {
  const durationMin = Math.max(1, Math.round(input.totalDurationSec / 60))
  return [
    'Você é diretor de arte de thumbnails 16:9 para COLETÂNEAS MUSICAIS no YouTube.',
    'Crie exatamente 3 direções visuais DISTINTAS para a thumbnail desta coletânea. Responda SOMENTE no JSON do schema.',
    input.masterPrompt?.trim() ? `\n=== PROMPT MASTER DE THUMBNAILS ===\n${input.masterPrompt.trim()}\n=== FIM ===` : '',
    '',
    `ARTISTA: ${input.artistName}`,
    `TÍTULO DA COLETÂNEA: ${input.compilationTitle}`,
    `MÚSICAS (${input.tracks.length} faixas · ~${durationMin} min): ${input.tracks.map((t) => t.title).join(', ')}`,
    input.artistNotes ? `NOTAS VISUAIS DO ARTISTA:\n${input.artistNotes}` : '',
    input.usedDirections.length
      ? `DIREÇÕES JÁ USADAS RECENTEMENTE NO CANAL (não repita composição, paleta nem letreiro):\n${input.usedDirections.map((d) => `- ${d}`).join('\n')}`
      : '',
    input.hasRecentThumbs ? 'As imagens anexadas são thumbnails recentes do canal: crie 3 propostas claramente diferentes delas.' : '',
    '',
    'REGRAS:',
    '- Letreiro (lettering): máximo 2 a 4 palavras em português, de alto impacto visual e que COMPLEMENTE o título sem repetir palavras fortes dele (ex.: "10 LOUVORES", "PAZ NA ALMA", "SÓ ADORAÇÃO").',
    '- Prompt em inglês cinematográfico 16:9: retrato expressivo do artista em cena atmosférica coerente com as referências oficiais enviadas ao Flow, com espaço limpo e legível para o letreiro integrado na cena.',
    '- Cada uma das 3 propostas deve variar cenário/iluminação, paleta e ângulo.',
  ]
    .filter(Boolean)
    .join('\n')
}

export function buildCompilationThumbFlowPrompt(art: ReleaseDirection, artistName: string): string {
  const base = art.prompt.trim()
  const extras = [
    artistName ? `Keep exact facial identity and likeness of ${artistName} from the attached artist reference images.` : '',
    art.lettering ? `Render exact clean bold lettering "${art.lettering}" with ${art.typography || 'cinematic editorial typography'}.` : '',
    art.palette ? `Color palette: ${art.palette}.` : '',
    '16:9 widescreen YouTube compilation thumbnail, ultra sharp photographic composition, crisp focus, high contrast readability at small mobile size.',
  ].filter(Boolean)
  return `${base}\n\n${extras.join(' ')}`
}

export function checkCompilationThumbPair(title: string, lettering: string): { repeated: string[]; warnings: string[] } {
  return checkReleasePair(title, lettering)
}
