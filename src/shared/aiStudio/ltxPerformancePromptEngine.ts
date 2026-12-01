/**
 * Motor especializado de Engenharia de Prompts de Performance para ComfyUI LTX (LTX-2.3 e LTX-2.5).
 *
 * Resolve o defeito observado em auditoria real ("boca quase fechada / apenas balançando a cabeça"):
 * - Coloca a performance vocal (articulação, mandíbula, respiração, vibrato, visibilidade da boca e
 *   janelas vocais exatas) em PRIMEIRO LUGAR no prompt, antes de cenário/iluminação secundários.
 * - Gera diretivas biomecânicas dedicadas para 12 modos (canto, fala, vocalização, dueto, coral,
 *   pausa vocal, bateria, guitarra, violão, baixo, violino e outros instrumentos).
 * - Suporta inclusão experimental (opt-in) do trecho exato da letra EXCLUSIVAMENTE em prompts vocais LTX,
 *   bloqueando categoricamente a inclusão em Veo, Google Flow e performances instrumentais.
 * - Prepara matriz controlada A/B/C/D (mesmo frame, seed, timestamps e duração) para comparação futura
 *   somente após autorização de GPU paga (nunca dispara renderizações pagas automaticamente).
 */

import type { AiStudioIntervalClass } from './types'
import type { StoryboardEmotionalIntensity, StoryboardSceneCategory } from './storyboardEngine'

export type LtxSupportedVersion = 'ltx-2.3' | 'ltx-2.5'

export type LtxPerformanceMode =
  | 'singing'
  | 'speech'
  | 'vocalise'
  | 'duet'
  | 'choir'
  | 'vocal_pause'
  | 'drums'
  | 'electric_guitar'
  | 'acoustic_guitar'
  | 'bass'
  | 'violin'
  | 'other_instrument'

export type LtxAudioConditioningMode = 'master_mix' | 'isolated_vocal_stem'

export interface LtxRelativeInterval {
  startSec: number
  endSec: number
}

export interface LtxPerformancePromptInput {
  mode: LtxPerformanceMode
  workflowPreset?: LtxSupportedVersion
  /** Prompt cinematográfico base (cenário, figurino, luz, câmera) — preservado após o núcleo de performance. */
  baseVisualPrompt?: string
  /** Intervalos de atividade vocal relativos ao início (0.0s) do áudio enviado ao ComfyUI. */
  vocalIntervals?: LtxRelativeInterval[]
  /** Duração total da janela de geração (s). */
  generationDurationSec: number
  intensity?: StoryboardEmotionalIntensity
  emotion?: string
  cameraMotion?: string
  bodyMotion?: string
  performerName?: string | null
  partnerPerformerName?: string | null
  instrumentName?: string | null
  /** Trecho exato da letra nesta cena (usado APENAS quando `experimentalIncludeLyrics === true` em modos vocais). */
  lyricExcerpt?: string | null
  /** Opt-in experimental: inclui letra em prompts vocais LTX (padrão false; bloqueado em instrumental/Veo/Flow). */
  experimentalIncludeLyrics?: boolean
}

export interface LtxPerformancePromptOutput {
  mode: LtxPerformanceMode
  workflowPreset: LtxSupportedVersion
  prompt: string
  performanceDirective: string
  lyricsIncluded: boolean
  activeVocalWindows: string
  vocalRestWindows: string
}

export interface LtxConditioningAuditIssue {
  code:
    | 'WEAK_GENERIC_ARTICULATION'
    | 'MISSING_EXPLICIT_SINGING_ORDER'
    | 'MOUTH_VISIBILITY_NOT_LOCKED'
    | 'SCENERY_OVERWHELMS_PERFORMANCE'
    | 'BRACKET_ALIAS_LEAK'
    | 'LYRICS_IN_INSTRUMENTAL_FORBIDDEN'
    | 'INVALID_DURATION_OR_OFFSET'
    | 'MIXED_AUDIO_CONDITIONING_NOTE'
  severity: 'error' | 'warning' | 'info'
  message: string
}

export interface LtxSceneConditioningAudit {
  ok: boolean
  mode: LtxPerformanceMode
  workflowPreset: LtxSupportedVersion
  audioConditioningMode: LtxAudioConditioningMode
  injectedDurationSec: number
  audioDurationSec: number
  syncOffsetSec: number
  fps: number
  promptLengthChars: number
  issues: LtxConditioningAuditIssue[]
}

export type LtxControlledExperimentArmId =
  | 'A_current_prompt_mix'
  | 'B_specialized_vocal_mix'
  | 'C_specialized_vocal_lyrics_mix'
  | 'D1_specialized_vocal_isolated_stem'
  | 'D2_specialized_vocal_lyrics_isolated_stem'

export interface LtxControlledExperimentArm {
  armId: LtxControlledExperimentArmId
  label: string
  prompt: string
  audioConditioningMode: LtxAudioConditioningMode
  audioPath: string | null
  includesLyrics: boolean
  readyToExecuteWhenAuthorized: boolean
  missingRequirement: string | null
}

export interface LtxControlledAbcdPlan {
  sceneId: string
  sceneNumber: number
  workflowPreset: LtxSupportedVersion
  fixedSeed: number
  startFramePath: string
  fps: number
  audioDurationSec: number
  injectedDurationSec: number
  editStartSec: number
  editEndSec: number
  genStartSec: number
  genEndSec: number
  syncOffsetSec: number
  requiresPaidGpuAuthorization: true
  status: 'prepared_awaiting_authorization'
  arms: LtxControlledExperimentArm[]
}

const GENERIC_WEAK_ARTICULATION_RXS = [
  /\b[A-Z][a-z]+(?:'s|’s)?\s+lips\s+articulate\s+naturally(?:\s+with\s+[^,.;]+)?[,;]?\s*/g,
  /\blips\s+articulate\s+naturally(?:\s+with\s+[^,.;]+)?[,;]?\s*/gi,
  /\bsinging\s+naturally(?:\s+with\s+[^,.;]+)?[,;]?\s*/gi,
]

const VOCAL_MODES_ALLOWING_EXPERIMENTAL_LYRICS = new Set<LtxPerformanceMode>([
  'singing',
  'speech',
  'duet',
])

const INSTRUMENTAL_MODES = new Set<LtxPerformanceMode>([
  'drums',
  'electric_guitar',
  'acoustic_guitar',
  'bass',
  'violin',
  'other_instrument',
])

export function isInstrumentalLtxMode(mode: LtxPerformanceMode): boolean {
  return INSTRUMENTAL_MODES.has(mode)
}

export function normalizeLtxVersion(raw: string | null | undefined): LtxSupportedVersion {
  const clean = String(raw ?? '').trim().toLowerCase()
  return clean === 'ltx-2.3' || clean === 'ltx23' || clean === '2.3' ? 'ltx-2.3' : 'ltx-2.5'
}

export function inferInstrumentLtxMode(instruments: string[] | null | undefined): LtxPerformanceMode {
  const joined = (instruments ?? []).join(' ').toLowerCase()
  if (/bater|drum|snare|hi-hat|cymbal|kick\s+drum|caixa/i.test(joined)) return 'drums'
  if (/viol[aã]o|acoustic\s+guitar|nylon\s+guitar|steel\s+string/i.test(joined)) return 'acoustic_guitar'
  if (/guitarr|electric\s+guitar|telecaster|stratocaster|les\s+paul/i.test(joined)) return 'electric_guitar'
  if (/baix|bass\s*guitar|contrabaix/i.test(joined)) return 'bass'
  if (/violino|violin|fiddle/i.test(joined)) return 'violin'
  return 'other_instrument'
}

export function inferLtxPerformanceMode(input: {
  category: StoryboardSceneCategory
  intervalClass?: AiStudioIntervalClass | null
  instruments?: string[]
  participants?: string[]
  lyricExcerpt?: string | null
}): LtxPerformanceMode {
  if (input.category === 'INSTRUMENTAL_PERFORMANCE') {
    return inferInstrumentLtxMode(input.instruments)
  }
  const ic = input.intervalClass ?? 'lead_vocal'
  if (ic === 'spoken') return 'speech'
  if (ic === 'choir') return 'choir'
  if (ic === 'silence_ambience') return 'vocal_pause'
  const lyric = String(input.lyricExcerpt ?? '').trim()
  if (!lyric) return 'vocal_pause'
  if (/^(o+h+|a+h+|u+h+|woah|yeah|la+|na+|hm+)([\s,./!-]+(o+h+|a+h+|u+h+|woah|yeah|la+|na+|hm+))*$/i.test(lyric)) {
    return 'vocalise'
  }
  if ((input.participants?.length ?? 0) >= 2 && ic === 'mixed') return 'duet'
  return 'singing'
}

function fmtSec(sec: number): string {
  return `${(Math.round(Math.max(0, sec) * 10) / 10).toFixed(1)}s`
}

export function computeRelativeVocalWindows(
  intervals: LtxRelativeInterval[] | undefined,
  durationSec: number,
): { activeVocalWindows: string; vocalRestWindows: string } {
  const dur = Math.max(0.5, Number.isFinite(durationSec) ? durationSec : 6)
  const clean = (intervals ?? [])
    .map((i) => ({
      startSec: Math.max(0, Math.min(dur, i.startSec)),
      endSec: Math.max(0, Math.min(dur, i.endSec)),
    }))
    .filter((i) => i.endSec - i.startSec >= 0.15)
    .sort((a, b) => a.startSec - b.startSec)

  if (clean.length === 0) {
    return { activeVocalWindows: `0.0s–${fmtSec(dur)}`, vocalRestWindows: '' }
  }

  // Mescla intervalos muito próximos (< 0.25s) para clareza no prompt
  const merged: LtxRelativeInterval[] = []
  for (const iv of clean) {
    const prev = merged[merged.length - 1]
    if (prev && iv.startSec - prev.endSec < 0.25) {
      prev.endSec = Math.max(prev.endSec, iv.endSec)
    } else {
      merged.push({ ...iv })
    }
  }

  const activeVocalWindows = merged.map((i) => `${fmtSec(i.startSec)}–${fmtSec(i.endSec)}`).join(', ')
  const rests: string[] = []
  let cursor = 0
  for (const iv of merged) {
    if (iv.startSec - cursor >= 0.35) rests.push(`${fmtSec(cursor)}–${fmtSec(iv.startSec)}`)
    cursor = Math.max(cursor, iv.endSec)
  }
  if (dur - cursor >= 0.35) rests.push(`${fmtSec(cursor)}–${fmtSec(dur)}`)
  return { activeVocalWindows, vocalRestWindows: rests.join(', ') }
}

function sanitizeExperimentalLyric(raw: string): string {
  return raw
    .replace(/\[[^\]]*\]/g, '')
    .replace(/[{}"]/g, '')
    .replace(/\s*\/\s*/g, ' / ')
    .replace(/\s+/g, ' ')
    .trim()
}

function stripBracketsAndWeakPhrases(text: string): string {
  let out = String(text ?? '')
    .replace(/\[[^\]]+\]/g, '')
    .trim()
  for (const rx of GENERIC_WEAK_ARTICULATION_RXS) {
    out = out.replace(rx, '')
  }
  return out.replace(/\s{2,}/g, ' ').trim()
}

function intensityCue(intensity: StoryboardEmotionalIntensity | undefined): string {
  switch (intensity) {
    case 'intimate':
      return 'intimate, close-mic vocal delivery with tender micro-expressions and controlled breath'
    case 'peak':
      return 'high-intensity belted vocal delivery with wide jaw opening on sustained peaks, neck tension, and passionate conviction'
    case 'reflective':
      return 'reflective, heartfelt vocal delivery with unhurried phrasing and soft exhalations'
    case 'resolution':
      return 'warm, resolved vocal delivery with steady sustained release and serene facial composure'
    default:
      return 'building emotional vocal delivery with rising projection, crisp syllable attack, and expressive phrasing'
  }
}

function versionTailoringClause(version: LtxSupportedVersion, instrumental: boolean): string {
  if (version === 'ltx-2.3') {
    return instrumental
      ? 'LTX-2.3 pacing: steady continuous single-shot rhythmic hand and arm motion locked to the beat, zero morphing or sudden cuts.'
      : 'LTX-2.3 vocal sync priority: continuous clear frontal-to-three-quarter mouth articulation synchronized tightly to the conditioning audio track without abrupt head turns.'
  }
  return instrumental
    ? 'LTX-2.5 temporal coherence: crisp physical instrument contact, natural finger-wrist-arm biomechanics synchronized to the audio transients, stable lens without whip pans.'
    : 'LTX-2.5 audiovisual sync priority: frame-accurate lip, jaw, and breath articulation locked to the conditioning vocal audio across the entire sung phrase, stable camera with clear unobstructed mouth visibility.'
}

/**
 * Constrói um prompt especializado de performance LTX (colocando performance vocal/instrumental em 1º lugar).
 */
export function buildSpecializedLtxPerformancePrompt(
  input: LtxPerformancePromptInput,
): LtxPerformancePromptOutput {
  const version = normalizeLtxVersion(input.workflowPreset)
  const { activeVocalWindows, vocalRestWindows } = computeRelativeVocalWindows(
    input.vocalIntervals,
    input.generationDurationSec,
  )
  const restClause = vocalRestWindows
    ? `During the vocal rests at ${vocalRestWindows}, lips close naturally and a visible, natural breath intake occurs before the next phrase.`
    : ''

  const canIncludeLyrics =
    Boolean(input.experimentalIncludeLyrics) &&
    VOCAL_MODES_ALLOWING_EXPERIMENTAL_LYRICS.has(input.mode) &&
    Boolean(input.lyricExcerpt?.trim())
  const sanitizedLyric = canIncludeLyrics ? sanitizeExperimentalLyric(input.lyricExcerpt!) : ''
  const intensityText = intensityCue(input.intensity)
  const emotionText = input.emotion?.trim() ? `Emotional tone: ${input.emotion.trim()}.` : ''
  const cameraText = input.cameraMotion?.trim()
    ? `Camera: ${input.cameraMotion.trim()}, keeping the face and mouth clearly framed and unobstructed (microphone positioned slightly below lip line).`
    : 'Camera: gentle, stable cinema dolly with face and mouth clearly visible and unobstructed by the microphone.'
  const bodyText = input.bodyMotion?.trim()
    ? `Body motion: ${input.bodyMotion.trim()}, supporting the musical phrasing without replacing active singing.`
    : ''

  let performanceDirective = ''
  switch (input.mode) {
    case 'singing':
      performanceDirective = [
        `VOCAL PERFORMANCE PRIORITY: The singer is actively singing on camera throughout the vocal intervals (${activeVocalWindows}), articulating every syllable in precise synchronization with the audio track.`,
        'Clear, natural mouth and jaw mechanics: jaw drops smoothly on open vowels, lips round on sustained tones and press firmly together on bilabial consonants (m, b, p), teeth and tongue naturally visible on bright vowels, with authentic throat and jaw vibrato on held notes.',
        `Delivery: ${intensityText}.`,
        restClause,
        sanitizedLyric ? `Exact sung lyric phrasing for articulation alignment: "${sanitizedLyric}".` : '',
        'The mouth MUST actively sing during every sounding vocal segment — never keep the mouth closed or merely nod the head while the voice is heard.',
        bodyText,
        emotionText,
        cameraText,
      ]
        .filter(Boolean)
        .join(' ')
      break

    case 'speech':
      performanceDirective = [
        `SPOKEN DELIVERY PRIORITY: The artist speaks directly on camera during ${activeVocalWindows} with crisp, natural conversational lip and jaw articulation synchronized to every spoken syllable.`,
        'Natural jaw cadence, subtle eyebrow and eye engagement, clear mouth visibility without microphone obstruction.',
        restClause,
        sanitizedLyric ? `Exact spoken phrasing for articulation alignment: "${sanitizedLyric}".` : '',
        emotionText,
        cameraText,
      ]
        .filter(Boolean)
        .join(' ')
      break

    case 'vocalise':
      performanceDirective = [
        `VOCALISE / MELISMA PRIORITY: The singer performs an expressive wordless vocalise (open ah / oh melisma) during ${activeVocalWindows}.`,
        'Mouth opens into a sustained rounded vowel shape that widens, narrows, and resonates dynamically with each pitch inflection and vibrato wave; jaw and chest expand naturally with breath support.',
        `Delivery: ${intensityText}.`,
        restClause,
        cameraText,
      ]
        .filter(Boolean)
        .join(' ')
      break

    case 'duet': {
      const lead = input.performerName?.trim() || 'the lead vocalist'
      const partner = input.partnerPerformerName?.trim() || 'the duet partner'
      performanceDirective = [
        `DUET VOCAL PRIORITY: ${lead} actively sings on camera during ${activeVocalWindows} with clear jaw drop, lip articulation, breath, and vibrato locked to the vocal audio; ${partner} reacts expressively with lips naturally closed unless harmonizing.`,
        restClause,
        sanitizedLyric ? `Exact sung phrasing for ${lead}: "${sanitizedLyric}".` : '',
        emotionText,
        cameraText,
      ]
        .filter(Boolean)
        .join(' ')
      break
    }

    case 'choir':
      performanceDirective = [
        `CHOIR / ENSEMBLE VOCAL PRIORITY: Visible choir/backing vocalists sing together in unified rhythmic phrasing during ${activeVocalWindows}, with synchronized open vowels, coordinated breathing at phrase breaks, and warm expressive energy.`,
        restClause,
        emotionText,
        cameraText,
      ]
        .filter(Boolean)
        .join(' ')
      break

    case 'vocal_pause':
      performanceDirective = [
        'VOCAL PAUSE / BREATH MOMENT: No singing occurs in this window; the singer holds lips naturally closed and relaxed, takes a calm visible breath, shifts gaze expressively, and moves subtly with the instrumental pulse.',
        emotionText,
        cameraText,
      ]
        .filter(Boolean)
        .join(' ')
      break

    case 'drums':
      performanceDirective = [
        `DRUMS INSTRUMENTAL PRIORITY (${input.instrumentName?.trim() || 'acoustic drum kit'}): No one sings — the drummer keeps the mouth naturally closed and focused.`,
        'Authentic percussion biomechanics locked to the audio rhythm: wrists snap cleanly with stick rebound across snare, hi-hat, toms, and shimmering cymbals; shoulders and torso lean into accents while kick pedal footwork drives the tempo.',
        cameraText,
      ]
        .filter(Boolean)
        .join(' ')
      break

    case 'electric_guitar':
      performanceDirective = [
        `ELECTRIC GUITAR INSTRUMENTAL PRIORITY (${input.instrumentName?.trim() || 'electric guitar'}): No one sings — the guitarist keeps the mouth closed and focused.`,
        'Authentic electric guitar biomechanics locked to the groove: fretting hand fingers press strings cleanly along the neck with subtle vibrato and slides; picking hand executes crisp strumming/alternate picking in exact rhythm with the audio transients.',
        cameraText,
      ]
        .filter(Boolean)
        .join(' ')
      break

    case 'acoustic_guitar':
      performanceDirective = [
        `ACOUSTIC GUITAR INSTRUMENTAL PRIORITY (${input.instrumentName?.trim() || 'acoustic guitar'}): No one sings — the musician keeps the mouth closed and focused.`,
        'Authentic acoustic guitar biomechanics: fretting hand forms natural chord shapes smoothly along the fretboard while the strumming/fingerpicking hand glides rhythmically across the soundhole strings in time with the music.',
        cameraText,
      ]
        .filter(Boolean)
        .join(' ')
      break

    case 'bass':
      performanceDirective = [
        `BASS INSTRUMENTAL PRIORITY (${input.instrumentName?.trim() || 'electric bass'}): No one sings — the bassist keeps the mouth closed and relaxed.`,
        'Authentic bass guitar biomechanics locked to the pocket: plucking fingers alternate smoothly across the thick strings while the fretting hand shifts steadily along the long scale neck with grounded rhythmic body groove.',
        cameraText,
      ]
        .filter(Boolean)
        .join(' ')
      break

    case 'violin':
      performanceDirective = [
        `VIOLIN INSTRUMENTAL PRIORITY (${input.instrumentName?.trim() || 'acoustic violin'}): No one sings — the violinist keeps the mouth closed and composed.`,
        'Authentic string biomechanics: bow arm draws smooth, continuous weighted strokes across the strings near the bridge while the left-hand fingers articulate precise vibrato and expressive position shifts along the fingerboard.',
        cameraText,
      ]
        .filter(Boolean)
        .join(' ')
      break

    case 'other_instrument':
    default: {
      const instr = input.instrumentName?.trim() || 'the official musical instrument'
      performanceDirective = [
        `INSTRUMENTAL PERFORMANCE PRIORITY (${instr}): No one sings — the musician keeps the mouth closed and focused.`,
        `Authentic musical biomechanics playing ${instr} in exact rhythmic lock with the audio: natural hand, finger, wrist, and arm interaction with the physical instrument, expressive posture, and zero anatomical distortion.`,
        cameraText,
      ]
        .filter(Boolean)
        .join(' ')
      break
    }
  }

  const versionClause = versionTailoringClause(version, isInstrumentalLtxMode(input.mode))
  const cleanedBase = stripBracketsAndWeakPhrases(input.baseVisualPrompt ?? '')
  // Performance primeiro; contexto visual/cenário/iluminação condensado em seguida para não diluir o condicionamento.
  const visualContext = cleanedBase
    ? `Visual continuity (preserve exact artist identity, wardrobe, lighting and setting): ${cleanedBase}`
    : ''

  const prompt = [performanceDirective, versionClause, visualContext].filter(Boolean).join(' ').trim()

  return {
    mode: input.mode,
    workflowPreset: version,
    prompt,
    performanceDirective,
    lyricsIncluded: canIncludeLyrics && Boolean(sanitizedLyric),
    activeVocalWindows,
    vocalRestWindows,
  }
}

/**
 * Audita o prompt, áudio condicionante, duração (`floor(audio)+1s`), syncOffsetSec e FPS de uma cena LTX.
 */
export function auditLtxSceneConditioning(input: {
  mode: LtxPerformanceMode
  workflowPreset?: LtxSupportedVersion
  prompt: string
  audioConditioningMode: LtxAudioConditioningMode
  audioDurationSec: number
  injectedDurationSec?: number
  syncOffsetSec: number
  fps?: number
  lyricExcerpt?: string | null
}): LtxSceneConditioningAudit {
  const version = normalizeLtxVersion(input.workflowPreset)
  const fps = input.fps ?? 24
  const injectedDurationSec = input.injectedDurationSec ?? Math.floor(Math.max(1, input.audioDurationSec)) + 1
  const prompt = String(input.prompt ?? '').trim()
  const issues: LtxConditioningAuditIssue[] = []

  if (!Number.isFinite(input.audioDurationSec) || input.audioDurationSec <= 0 || !Number.isFinite(input.syncOffsetSec) || input.syncOffsetSec < 0) {
    issues.push({
      code: 'INVALID_DURATION_OR_OFFSET',
      severity: 'error',
      message: `Duração de áudio (${input.audioDurationSec}s) ou syncOffsetSec (${input.syncOffsetSec}s) inválido.`,
    })
  }

  if (/\[[^\]]+\]/.test(prompt)) {
    issues.push({
      code: 'BRACKET_ALIAS_LEAK',
      severity: 'error',
      message: 'Prompt LTX contém alias em colchetes `[tag]` (proibido no LTX — uso exclusivo do Google Flow).',
    })
  }

  if (/\blips\s+articulate\s+naturally\b/i.test(prompt)) {
    issues.push({
      code: 'WEAK_GENERIC_ARTICULATION',
      severity: 'warning',
      message: 'Frase genérica fraca "lips articulate naturally" detectada — substitua pelo gerador especializado de canto.',
    })
  }

  if (input.mode === 'singing' || input.mode === 'speech' || input.mode === 'duet') {
    if (!/\b(singing|sing|speaks|speaking|vocal|syllable|jaw)\b/i.test(prompt)) {
      issues.push({
        code: 'MISSING_EXPLICIT_SINGING_ORDER',
        severity: 'error',
        message: 'Prompt vocal LTX não contém ordem explícita de canto/articulação labial e mandíbula.',
      })
    }
    if (!/\b(mouth|lips|jaw)\b/i.test(prompt)) {
      issues.push({
        code: 'MOUTH_VISIBILITY_NOT_LOCKED',
        severity: 'warning',
        message: 'Prompt vocal LTX não explicita visibilidade clara da boca/mandíbula.',
      })
    }
    if (input.audioConditioningMode === 'master_mix') {
      issues.push({
        code: 'MIXED_AUDIO_CONDITIONING_NOTE',
        severity: 'info',
        message: 'Áudio condicionante usa mixagem completa (voz + instrumentos); experimento D permite comparar contra voz isolada.',
      })
    }
  }

  if (isInstrumentalLtxMode(input.mode) && input.lyricExcerpt?.trim()) {
    const snippet = sanitizeExperimentalLyric(input.lyricExcerpt)
    if (snippet.length >= 12 && prompt.toLowerCase().includes(snippet.toLowerCase())) {
      issues.push({
        code: 'LYRICS_IN_INSTRUMENTAL_FORBIDDEN',
        severity: 'error',
        message: 'Letra da música detectada em prompt de performance instrumental (proibido).',
      })
    }
  }

  const hasError = issues.some((i) => i.severity === 'error')
  return {
    ok: !hasError,
    mode: input.mode,
    workflowPreset: version,
    audioConditioningMode: input.audioConditioningMode,
    injectedDurationSec,
    audioDurationSec: input.audioDurationSec,
    syncOffsetSec: input.syncOffsetSec,
    fps,
    promptLengthChars: prompt.length,
    issues,
  }
}

/**
 * Prepara o plano de comparação controlada A / B / C / D (sem executar GPU paga!):
 * - A: Prompt atual + áudio original (mixagem completa)
 * - B: Prompt especializado de canto (sem letra) + áudio original
 * - C: Prompt especializado de canto + trecho exato da letra + áudio original
 * - D1/D2: Prompt especializado (sem/com letra) + voz isolada (vocal stem), quando disponível
 */
export function buildLtxControlledAbcdPlan(input: {
  sceneId: string
  sceneNumber: number
  workflowPreset?: LtxSupportedVersion
  fixedSeed: number
  startFramePath: string
  currentPrompt: string
  mode?: LtxPerformanceMode
  vocalIntervals?: LtxRelativeInterval[]
  lyricExcerpt?: string | null
  masterMixAudioPath: string
  isolatedVocalStemAudioPath?: string | null
  audioDurationSec: number
  editStartSec: number
  editEndSec: number
  genStartSec: number
  genEndSec: number
  syncOffsetSec: number
  fps?: number
  intensity?: StoryboardEmotionalIntensity
  emotion?: string
}): LtxControlledAbcdPlan {
  const version = normalizeLtxVersion(input.workflowPreset)
  const mode = input.mode ?? 'singing'
  const fps = input.fps ?? 24
  const injectedDurationSec = Math.floor(Math.max(1, input.audioDurationSec)) + 1

  const specNoLyrics = buildSpecializedLtxPerformancePrompt({
    mode,
    workflowPreset: version,
    baseVisualPrompt: input.currentPrompt,
    vocalIntervals: input.vocalIntervals,
    generationDurationSec: input.audioDurationSec,
    intensity: input.intensity,
    emotion: input.emotion,
    lyricExcerpt: input.lyricExcerpt,
    experimentalIncludeLyrics: false,
  })

  const specWithLyrics = buildSpecializedLtxPerformancePrompt({
    mode,
    workflowPreset: version,
    baseVisualPrompt: input.currentPrompt,
    vocalIntervals: input.vocalIntervals,
    generationDurationSec: input.audioDurationSec,
    intensity: input.intensity,
    emotion: input.emotion,
    lyricExcerpt: input.lyricExcerpt,
    experimentalIncludeLyrics: true,
  })

  const hasStem = Boolean(input.isolatedVocalStemAudioPath?.trim())
  const arms: LtxControlledExperimentArm[] = [
    {
      armId: 'A_current_prompt_mix',
      label: 'A — Prompt atual + Mixagem original',
      prompt: input.currentPrompt.trim(),
      audioConditioningMode: 'master_mix',
      audioPath: input.masterMixAudioPath,
      includesLyrics: false,
      readyToExecuteWhenAuthorized: true,
      missingRequirement: null,
    },
    {
      armId: 'B_specialized_vocal_mix',
      label: 'B — Prompt especializado de canto (sem letra) + Mixagem original',
      prompt: specNoLyrics.prompt,
      audioConditioningMode: 'master_mix',
      audioPath: input.masterMixAudioPath,
      includesLyrics: false,
      readyToExecuteWhenAuthorized: true,
      missingRequirement: null,
    },
    {
      armId: 'C_specialized_vocal_lyrics_mix',
      label: 'C — Prompt especializado de canto + Letra exata + Mixagem original',
      prompt: specWithLyrics.prompt,
      audioConditioningMode: 'master_mix',
      audioPath: input.masterMixAudioPath,
      includesLyrics: specWithLyrics.lyricsIncluded,
      readyToExecuteWhenAuthorized: specWithLyrics.lyricsIncluded,
      missingRequirement: specWithLyrics.lyricsIncluded
        ? null
        : 'Cena não possui trecho de letra ou modo não admite letra experimental.',
    },
    {
      armId: 'D1_specialized_vocal_isolated_stem',
      label: 'D1 — Prompt especializado de canto (sem letra) + Voz isolada (Vocal Stem)',
      prompt: specNoLyrics.prompt,
      audioConditioningMode: 'isolated_vocal_stem',
      audioPath: input.isolatedVocalStemAudioPath?.trim() || null,
      includesLyrics: false,
      readyToExecuteWhenAuthorized: hasStem,
      missingRequirement: hasStem ? null : 'Recorte de voz isolada (vocal stem WAV) ainda não preparado.',
    },
    {
      armId: 'D2_specialized_vocal_lyrics_isolated_stem',
      label: 'D2 — Prompt especializado + Letra exata + Voz isolada (Vocal Stem)',
      prompt: specWithLyrics.prompt,
      audioConditioningMode: 'isolated_vocal_stem',
      audioPath: input.isolatedVocalStemAudioPath?.trim() || null,
      includesLyrics: specWithLyrics.lyricsIncluded,
      readyToExecuteWhenAuthorized: hasStem && specWithLyrics.lyricsIncluded,
      missingRequirement: !hasStem
        ? 'Recorte de voz isolada (vocal stem WAV) ainda não preparado.'
        : specWithLyrics.lyricsIncluded
          ? null
          : 'Cena sem letra aplicável.',
    },
  ]

  return {
    sceneId: input.sceneId,
    sceneNumber: input.sceneNumber,
    workflowPreset: version,
    fixedSeed: input.fixedSeed,
    startFramePath: input.startFramePath,
    fps,
    audioDurationSec: input.audioDurationSec,
    injectedDurationSec,
    editStartSec: input.editStartSec,
    editEndSec: input.editEndSec,
    genStartSec: input.genStartSec,
    genEndSec: input.genEndSec,
    syncOffsetSec: input.syncOffsetSec,
    requiresPaidGpuAuthorization: true,
    status: 'prepared_awaiting_authorization',
    arms,
  }
}
