/** Resolução compartilhada entre storyboard, despacho e plano experimental. */
import { createHash } from 'node:crypto'
import type { MusicSegment } from '../musicAnalysis'
import type { AiStudioIntervalClass } from './types'
import type { StoryboardEmotionalIntensity, StoryboardSceneCategory } from './storyboardEngine'
import {
  buildSpecializedLtxPerformancePrompt,
  inferLtxPerformanceMode,
  normalizeLtxVersion,
  unwrapLegacyLtxVisualPrompt,
  type LtxPerformanceMode,
  type LtxRelativeInterval,
  type LtxSupportedVersion,
  type LtxVocalActivity,
} from './ltxPerformancePromptEngine'

export const LTX_DISPATCH_PROMPT_ENGINE_ID = 'ltxPerformancePromptEngine/v2'

interface StoredLtxPromptProvenance {
  engineId: typeof LTX_DISPATCH_PROMPT_ENGINE_ID
  sourceVisualPrompt: string
  promptSha256: string
  inputSha256: string
}

export type LtxDispatchPromptSource =
  | 'manual_override'
  | 'stored_specialized'
  | 'specialized_at_dispatch'
  | 'stored_without_performance_data'

export interface LtxDispatchSceneInput {
  sceneKind: string
  intervalClass: string
  requiresLipSync: boolean
  genStartSec: number
  genEndSec: number
  ltxPrompt: string
  flowPrompt?: string
  attributes?: Record<string, unknown> | null
}

export interface LtxDispatchCaption {
  start: number
  end: number
  text: string
}

export interface LtxDispatchPromptResult {
  prompt: string
  source: LtxDispatchPromptSource
  engineId: string | null
  mode: LtxPerformanceMode | null
  workflowPreset: LtxSupportedVersion
  activeVocalWindows: string | null
  vocalRestWindows: string | null
  /** Intervalos vocais relativos ao início do WAV de geração (0 s = genStartSec). */
  vocalIntervals: LtxRelativeInterval[]
  vocalActivity: LtxVocalActivity
  confirmedVocalRestIntervals: LtxRelativeInterval[]
  lyricsIncluded: boolean
  sourceVisualPrompt: string
  promptSha256: string
  inputSha256: string
  storedPromptChars: number
  promptChars: number
}

function sha256(text: string): string {
  return createHash('sha256').update(text).digest('hex')
}

function round3(n: number): number {
  return Math.round(n * 1000) / 1000
}

function relativeIntervals(
  intervals: readonly LtxRelativeInterval[],
  start: number,
  end: number,
): LtxRelativeInterval[] {
  const merged: LtxRelativeInterval[] = []
  const clipped = intervals.filter((i) => Number.isFinite(i.startSec) && Number.isFinite(i.endSec))
    .map((i) => ({ startSec: round3(Math.max(start, i.startSec) - start), endSec: round3(Math.min(end, i.endSec) - start) }))
    .filter((i) => i.endSec > i.startSec)
    .sort((a, b) => a.startSec - b.startSec || a.endSec - b.endSec)
  for (const i of clipped) {
    const last = merged.at(-1)
    if (last && i.startSec <= last.endSec) last.endSec = Math.max(last.endSec, i.endSec)
    else merged.push(i)
  }
  return merged
}

/** Legendas (letra alinhada ao master) que caem na janela de geração, relativas ao início do WAV enviado. */
export function relativeVocalIntervalsForWindow(
  captions: readonly LtxDispatchCaption[],
  genStartSec: number,
  genEndSec: number,
): LtxRelativeInterval[] {
  return relativeIntervals(captions.filter((c) => c.text.trim()).map((c) => ({
    startSec: c.start, endSec: c.end,
  })), genStartSec, genEndSec)
}

export function isVocalMusicCut(cut: MusicSegment): boolean {
  return cut.kind === 'canto' || cut.lipSyncEligible === true ||
    /\b(?:LEAD VOCAL|CHOIR|CORAL|DUET|DUETO|SPOKEN|FALA|VOCALISE|VOCALIZATION|MELISMA|VOCALIZACAO)\b/i.test(
      (cut.subtype ?? '').normalize('NFD').replace(/\p{Diacritic}/gu, '').replaceAll('_', ' '),
    )
}

export function vocalEvidenceForWindow(input: {
  startSec: number
  endSec: number
  captions: readonly LtxDispatchCaption[]
  cuts?: readonly MusicSegment[]
  acousticVocalIntervals?: readonly LtxRelativeInterval[]
  confirmedVocalRestIntervals?: readonly LtxRelativeInterval[]
  vocalActivity?: LtxVocalActivity
}) {
  const cuts = (input.cuts ?? []).filter((c) => c.start < input.endSec && c.end > input.startSec && isVocalMusicCut(c))
  const instrumental = (input.cuts ?? [])
    .filter((cut) => cut.reviewedChoice === 'instrumental' || cut.reviewedChoice === 'banda_instrumental')
    .map((cut) => ({ startSec: cut.start, endSec: cut.end }))
  const measured = [
    ...(input.acousticVocalIntervals ?? []),
    ...input.captions.filter((c) => c.text.trim()).map((c) => ({ startSec: c.start, endSec: c.end })),
  ]
  const subtractInstrumental = (windows: LtxRelativeInterval[]) => instrumental.reduce(
    (remaining, rest) => remaining.flatMap((window) => {
      if (window.endSec <= rest.startSec || window.startSec >= rest.endSec) return [window]
      return [
        { startSec: window.startSec, endSec: Math.min(rest.startSec, window.endSec) },
        { startSec: Math.max(rest.endSec, window.startSec), endSec: window.endSec },
      ].filter((part) => part.endSec > part.startSec)
    }),
    windows,
  )
  const precise = relativeIntervals(subtractInstrumental(measured), input.startSec, input.endSec)
  const vocalIntervals = precise.length ? precise : relativeIntervals(
    subtractInstrumental(cuts.map((c) => ({ startSec: c.start, endSec: c.end }))), input.startSec, input.endSec,
  )
  const rests = [...(input.confirmedVocalRestIntervals ?? []), ...instrumental]
    .flatMap((rest) => relativeIntervals([rest], input.startSec, input.endSec))
    .filter((r) => !vocalIntervals.some((v) => r.startSec < v.endSec && r.endSec > v.startSec))
  const wholeWindowConfirmedRest = rests.length === 1 && rests[0]!.startSec === 0 &&
    rests[0]!.endSec === round3(input.endSec - input.startSec)
  const reviewedRest = instrumental.some((rest) => rest.startSec <= input.startSec && rest.endSec >= input.endSec)
  const vocalActivity: LtxVocalActivity = vocalIntervals.length || (input.vocalActivity === 'active' && !reviewedRest)
    ? 'active'
    : input.vocalActivity === 'confirmed_pause' || wholeWindowConfirmedRest ? 'confirmed_pause' : 'unknown'
  const representativeCut = cuts.slice().sort((a, b) =>
    (Math.min(b.end, input.endSec) - Math.max(b.start, input.startSec)) -
    (Math.min(a.end, input.endSec) - Math.max(a.start, input.startSec)),
  )[0]
  return { vocalIntervals, confirmedVocalRestIntervals: rests, vocalActivity, representativeCut }
}

function str(v: unknown): string {
  return typeof v === 'string' ? v.trim() : ''
}

function strList(v: unknown): string[] {
  return Array.isArray(v) ? v.map((x) => String(x ?? '').trim()).filter(Boolean) : []
}

function resolveCategory(scene: LtxDispatchSceneInput): StoryboardSceneCategory {
  const attr = str(scene.attributes?.category)
  if (scene.sceneKind === 'broll') return 'NARRATIVE_BROLL'
  if (scene.requiresLipSync || attr === 'VOCAL_PERFORMANCE') return 'VOCAL_PERFORMANCE'
  return attr === 'NARRATIVE_BROLL' ? 'NARRATIVE_BROLL' : 'INSTRUMENTAL_PERFORMANCE'
}

const INTENSITIES = new Set(['intimate', 'building', 'peak', 'reflective', 'resolution'])

export function resolveLtxDispatchPrompt(input: {
  scene: LtxDispatchSceneInput
  workflowPreset: string | null | undefined
  captions: readonly LtxDispatchCaption[]
  cuts?: readonly MusicSegment[]
  acousticVocalIntervals?: readonly LtxRelativeInterval[]
  confirmedVocalRestIntervals?: readonly LtxRelativeInterval[]
  vocalActivity?: LtxVocalActivity
  requestedPrompt?: string | null
  fallbackPerformerName?: string | null
  /** Apenas o planejador offline solicita a variante com letra. */
  experimentalIncludeLyrics?: boolean
}): LtxDispatchPromptResult {
  const version = normalizeLtxVersion(input.workflowPreset)
  const stored = input.scene.ltxPrompt.trim()
  const requested = String(input.requestedPrompt ?? '').trim()
  const category = resolveCategory(input.scene)
  const attrs = input.scene.attributes ?? {}
  const previous = attrs.ltxPromptProvenance as Partial<StoredLtxPromptProvenance> | undefined
  const verifiedPrevious = previous?.engineId === LTX_DISPATCH_PROMPT_ENGINE_ID &&
    previous.promptSha256 === sha256(stored) && typeof previous.sourceVisualPrompt === 'string'
  const manual = Boolean(requested && requested !== stored)
  const sourceVisualPrompt = unwrapLegacyLtxVisualPrompt(
    manual ? requested : verifiedPrevious ? previous.sourceVisualPrompt! : stored,
  )
  const base = {
    workflowPreset: version,
    storedPromptChars: stored.length,
    sourceVisualPrompt,
  }
  if (category === 'NARRATIVE_BROLL') {
    return {
      ...base,
      prompt: '',
      source: 'stored_without_performance_data',
      engineId: null,
      mode: null,
      activeVocalWindows: null,
      vocalRestWindows: null,
      vocalIntervals: [],
      vocalActivity: 'unknown',
      confirmedVocalRestIntervals: [],
      lyricsIncluded: false,
      promptSha256: sha256(''),
      inputSha256: sha256(category),
      promptChars: 0,
    }
  }
  const participants = strList(attrs.participants)
  const instruments = strList(attrs.instruments)
  const alignedExcerpt = input.captions.filter((c) => c.start < input.scene.genEndSec && c.end > input.scene.genStartSec)
    .map((c) => c.text.trim()).filter(Boolean).join(' / ')
  const fullyContainedExcerpt = input.captions.filter((c) => c.start >= input.scene.genStartSec && c.end <= input.scene.genEndSec)
    .map((c) => c.text.trim()).filter(Boolean).join(' / ')
  const lyricExcerpt = alignedExcerpt || str(attrs.lyricExcerpt) || str(attrs.songExcerpt)
  const { vocalIntervals, confirmedVocalRestIntervals, vocalActivity: rawVocalActivity, representativeCut } =
    vocalEvidenceForWindow({
      ...input, startSec: input.scene.genStartSec, endSec: input.scene.genEndSec,
    })
  // Cenas instrumentais jamais herdam vocalActivity='active' por vazamento de handle de 0,5s da cena vocal adjacente (RISK-P09-INST-BLEED-01).
  const vocalActivity: LtxVocalActivity =
    category === 'INSTRUMENTAL_PERFORMANCE' ? 'confirmed_pause' : rawVocalActivity
  const mode = inferLtxPerformanceMode({
    category,
    intervalClass: (input.scene.intervalClass || null) as AiStudioIntervalClass | null,
    instruments,
    participants,
    lyricExcerpt,
    vocalActivity,
    vocalIntervals: category === 'VOCAL_PERFORMANCE' ? vocalIntervals : [],
    musicalSection: str(attrs.musicalSection) || representativeCut?.section,
    vocalSubtype: str(attrs.vocalSubtype) || representativeCut?.subtype,
  })
  const intensityRaw = str(attrs.emotionalIntensity)
  const promptInput: Parameters<typeof buildSpecializedLtxPerformancePrompt>[0] = {
    mode,
    workflowPreset: version,
    baseVisualPrompt: sourceVisualPrompt,
    vocalIntervals: category === 'VOCAL_PERFORMANCE' ? vocalIntervals : [],
    confirmedVocalRestIntervals,
    generationDurationSec: Math.max(0.5, input.scene.genEndSec - input.scene.genStartSec),
    intensity: INTENSITIES.has(intensityRaw) ? (intensityRaw as StoryboardEmotionalIntensity) : undefined,
    emotion: str(attrs.emotionalExpression) || undefined,
    cameraMotion: str(attrs.cameraMotion) || undefined,
    bodyMotion: str(attrs.bodyMotion) || undefined,
    framing: str(attrs.framing) || undefined,
    cameraAngle: str(attrs.cameraAngle) || undefined,
    focalLength: str(attrs.focalLength) || undefined,
    lighting: str(attrs.lighting) || undefined,
    performerName: participants[0] ?? input.fallbackPerformerName ?? null,
    partnerPerformerName: participants[1] ?? null,
    instrumentName: instruments[0] ?? null,
    lyricExcerpt,
    experimentalLyricsText: fullyContainedExcerpt,
    experimentalIncludeLyrics: category === 'VOCAL_PERFORMANCE' && input.experimentalIncludeLyrics === true && Boolean(fullyContainedExcerpt),
  }
  const inputSha256 = sha256(JSON.stringify({
    engineId: LTX_DISPATCH_PROMPT_ENGINE_ID, genStartSec: input.scene.genStartSec, genEndSec: input.scene.genEndSec,
    category, vocalActivity, promptInput,
  }))
  const specialized = buildSpecializedLtxPerformancePrompt(promptInput)
  const promptSha256 = sha256(specialized.prompt)
  const source: LtxDispatchPromptSource = manual ? 'manual_override'
    : verifiedPrevious && previous.inputSha256 === inputSha256 && previous.promptSha256 === promptSha256
      ? 'stored_specialized'
      : 'specialized_at_dispatch'
  return {
    ...base,
    prompt: specialized.prompt,
    source,
    engineId: LTX_DISPATCH_PROMPT_ENGINE_ID,
    mode: specialized.mode,
    activeVocalWindows: specialized.activeVocalWindows || null,
    vocalRestWindows: specialized.confirmedVocalRestWindows || specialized.vocalRestWindows || null,
    vocalIntervals: promptInput.vocalIntervals ?? [],
    confirmedVocalRestIntervals,
    vocalActivity,
    lyricsIncluded: specialized.lyricsIncluded,
    inputSha256,
    promptSha256,
    promptChars: specialized.prompt.length,
  }
}

/** Permite reconstituir o mesmo prompt ou recompilá-lo da origem se janelas/preset mudarem. */
export function ltxPromptProvenance(result: LtxDispatchPromptResult): Record<string, unknown> {
  return {
    source: result.source,
    engineId: result.engineId,
    mode: result.mode,
    workflowPreset: result.workflowPreset,
    activeVocalWindows: result.activeVocalWindows,
    vocalRestWindows: result.vocalRestWindows,
    vocalIntervalCount: result.vocalIntervals.length,
    vocalIntervals: result.vocalIntervals,
    confirmedVocalRestIntervals: result.confirmedVocalRestIntervals,
    vocalActivity: result.vocalActivity,
    lyricsIncluded: result.lyricsIncluded,
    sourceVisualPrompt: result.sourceVisualPrompt,
    promptSha256: result.promptSha256,
    inputSha256: result.inputSha256,
    storedPromptChars: result.storedPromptChars,
    promptChars: result.promptChars,
  }
}
