import {
  buildSpecializedLtxPerformancePrompt,
  type LtxPerformanceMode,
  type LtxRelativeInterval,
  type LtxSupportedVersion,
} from './ltxPerformancePromptEngine'
import {
  applyGlobalImageRealismPolicy,
  applyGlobalVeo3RealismPolicy,
} from './photographicRealismPolicy'
import type { ShotCinematographyPlan } from './cinematographyAndSpatialContinuity'

/**
 * 8 finalidades explícitas de prompt (Seção 5 — Engenharia Inteligente de Prompts).
 */
export type CinematicPromptPurpose =
  | 'reference_generation'
  | 'scene_frame_generation'
  | 'broll_animation'
  | 'vocal_performance'
  | 'instrumental_performance'
  | 'vocalise'
  | 'speech'
  | 'duet'

export type CinematicPromptTargetModel =
  | 'google_flow_image'
  | 'google_flow_veo3'
  | 'comfy_ltx_2_3'
  | 'comfy_ltx_2_5'

export interface CinematicPromptContextInput {
  purpose: CinematicPromptPurpose
  targetModel: CinematicPromptTargetModel
  sceneId?: string
  artistName?: string
  permanentArtistTraits?: string
  approvedReferenceLabels?: string[]
  instruments?: string[]
  wardrobe?: string
  scenario?: string
  emotion?: string
  cinematography?: Partial<ShotCinematographyPlan>
  motionSummary?: string
  musicalContext?: string
  /** Apenas para fins LTX de performance vocal/instrumental. */
  generationDurationSec?: number
  vocalIntervals?: LtxRelativeInterval[]
  lyricExcerpt?: string
  enableExperimentalLyricInLtx?: boolean
  instrumentLabel?: string
  /** Ação visual específica do frame ou B-roll. */
  visualSubjectAction?: string
}

export interface RoutedCinematicPrompt {
  purpose: CinematicPromptPurpose
  targetModel: CinematicPromptTargetModel
  prompt: string
  structureTag: string
  appliedRules: string[]
}

const IMAGE_PURPOSES = new Set<CinematicPromptPurpose>(['reference_generation', 'scene_frame_generation'])
const LTX_PURPOSES = new Set<CinematicPromptPurpose>([
  'vocal_performance',
  'instrumental_performance',
  'vocalise',
  'speech',
  'duet',
])

function cleanText(raw: string | null | undefined): string {
  return String(raw ?? '')
    .replace(/\[[^\]]*\]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

function stripForbiddenStillMotionPhrases(text: string): string {
  return text
    .replace(/\b(slowly\s+pushing\s+in|camera\s+pans|dolly\s+forward|tracking\s+shot\s+moving|lips\s+articulate\s+naturally)\b/gi, '')
    .replace(/\s+/g, ' ')
    .trim()
}

function purposeToLtxMode(purpose: CinematicPromptPurpose, instrumentLabel?: string): LtxPerformanceMode {
  if (purpose === 'vocal_performance') return 'singing'
  if (purpose === 'vocalise') return 'vocalise'
  if (purpose === 'speech') return 'speech'
  if (purpose === 'duet') return 'duet'
  const inst = cleanText(instrumentLabel).toLowerCase()
  if (/\b(drum|bateria|percuss)\b/.test(inst)) return 'drums'
  if (/\b(electric\s*guitar|guitarra)\b/.test(inst)) return 'electric_guitar'
  if (/\b(acoustic\s*guitar|violao|violão)\b/.test(inst)) return 'acoustic_guitar'
  if (/\b(bass|baixo)\b/.test(inst)) return 'bass'
  if (/\b(violin|violino)\b/.test(inst)) return 'violin'
  return 'other_instrument'
}

/**
 * Valida se o par finalidade × modelo alvo é tecnicamente compatível, impedindo usar a mesma estrutura
 * de prompt indiscriminadamente entre provedores diferentes (Seção 5).
 */
export function assertPurposeAndModelCompatible(
  purpose: CinematicPromptPurpose,
  targetModel: CinematicPromptTargetModel,
): void {
  if (IMAGE_PURPOSES.has(purpose) && targetModel !== 'google_flow_image') {
    throw new Error(
      `PROMPT_MODEL_MISMATCH: Finalidade "${purpose}" requer modelo de imagem ("google_flow_image"), não "${targetModel}".`,
    )
  }
  if (purpose === 'broll_animation' && targetModel !== 'google_flow_veo3') {
    throw new Error(
      `PROMPT_MODEL_MISMATCH: Finalidade "broll_animation" requer "google_flow_veo3", não "${targetModel}".`,
    )
  }
  if (LTX_PURPOSES.has(purpose) && targetModel !== 'comfy_ltx_2_3' && targetModel !== 'comfy_ltx_2_5') {
    throw new Error(
      `PROMPT_MODEL_MISMATCH: Finalidade "${purpose}" requer motor LTX ("comfy_ltx_2_3" ou "comfy_ltx_2_5"), não "${targetModel}".`,
    )
  }
}

/**
 * Compõe um prompt cinematográfico sob medida para cada uma das 8 finalidades e adaptado ao modelo alvo,
 * integrando cena, identidade permanente, referências aprovadas, instrumentos, figurino, cenário,
 * emoção, enquadramento, movimento e contexto musical (Seção 5).
 */
export function composeModelAwareCinematicPrompt(
  input: CinematicPromptContextInput,
): RoutedCinematicPrompt {
  assertPurposeAndModelCompatible(input.purpose, input.targetModel)
  const appliedRules: string[] = []
  const c = input.cinematography ?? {}

  // 1. Geração de imagens (Referências e Frames iniciais — Google Flow Image)
  if (input.targetModel === 'google_flow_image') {
    const isRef = input.purpose === 'reference_generation'
    const parts: string[] = []

    if (input.permanentArtistTraits) {
      parts.push(`Subject identity lock (${cleanText(input.artistName) || 'official artist'}): ${cleanText(input.permanentArtistTraits)}.`)
      appliedRules.push('identity_traits_locked')
    }
    if (input.visualSubjectAction) {
      parts.push(stripForbiddenStillMotionPhrases(cleanText(input.visualSubjectAction)))
    }
    const framingClause = [
      c.shotType ? cleanText(c.shotType) : isRef ? 'clean editorial reference portrait' : 'cinematic medium close-up still frame',
      c.cameraAngle ? `angle: ${cleanText(c.cameraAngle)}` : null,
      c.cameraHeight ? `camera height: ${c.cameraHeight.replace(/_/g, ' ')}` : null,
      c.focalLength ? `lens: ${cleanText(c.focalLength)}` : null,
      c.depthOfField ? `depth of field: ${c.depthOfField.replace(/_/g, ' ')}` : null,
    ]
      .filter(Boolean)
      .join(', ')
    parts.push(`Photographic framing: ${framingClause}.`)

    if (input.wardrobe) parts.push(`Production wardrobe: ${cleanText(input.wardrobe)}.`)
    if (input.instruments && input.instruments.length > 0) {
      parts.push(`Official instruments: ${input.instruments.map(cleanText).filter(Boolean).join(', ')}.`)
    }
    if (input.scenario) parts.push(`Environment & spatial position: ${cleanText(input.scenario)}${c.spatialPosition ? ` (${cleanText(c.spatialPosition)})` : ''}.`)
    if (c.lighting) parts.push(`Lighting: ${cleanText(c.lighting)}.`)
    if (input.emotion) parts.push(`Emotional expression: ${cleanText(input.emotion)}.`)
    if (input.approvedReferenceLabels && input.approvedReferenceLabels.length > 0) {
      parts.push(`Visual continuity anchored to approved references: ${input.approvedReferenceLabels.map(cleanText).join(', ')}.`)
    }
    parts.push(
      isRef
        ? 'Single crisp high-resolution still photograph, natural skin and material textures, zero text overlays, zero split screen, zero motion blur.'
        : 'Single crisp cinematic film still frame ready as first frame for video generation, natural posture, authentic textures, zero text or watermarks.',
    )

    appliedRules.push(isRef ? 'still_reference_syntax' : 'still_first_frame_syntax')
    const rawImagePrompt = parts.filter(Boolean).join(' ')
    const realism = applyGlobalImageRealismPolicy({
      prompt: rawImagePrompt,
      artisticContext: [input.scenario, c.lighting, input.musicalContext].filter(Boolean).join(' | '),
    })
    if (realism.directiveApplied) appliedRules.push('global_image_photorealism_directive')
    if (realism.strippedExpressions.length > 0) appliedRules.push('unsolicited_atmospherics_sanitized')
    return {
      purpose: input.purpose,
      targetModel: input.targetModel,
      prompt: realism.prompt,
      structureTag: isRef ? 'flow_image:reference_v2' : 'flow_image:scene_frame_v2',
      appliedRules,
    }
  }

  // 2. Animação de B-roll (Google Flow Veo 3 — NUNCA incluir canto, lipsync ou letra!)
  if (input.targetModel === 'google_flow_veo3') {
    const parts: string[] = [
      'Authentic live-action cinematic B-roll preserving the exact starting frame lighting, palette, and composition.',
      input.visualSubjectAction ? cleanText(input.visualSubjectAction) : 'Subtle natural environmental motion unfolds organically across the frame.',
      c.cameraMotion ? `Camera movement: ${cleanText(c.cameraMotion)} (smooth, physically coherent with starting frame).` : 'Camera movement: gentle stabilized micro-drift compatible with starting frame.',
      input.scenario ? `Environment continuity: ${cleanText(input.scenario)}.` : '',
      c.lighting ? `Lighting dynamics: ${cleanText(c.lighting)}.` : '',
      input.emotion || input.musicalContext
        ? `Mood and musical pacing: ${cleanText([input.emotion, input.musicalContext].filter(Boolean).join(' — '))}.`
        : '',
      'No singing, no lip-sync, no speaking to camera, no subtitles, no artificial flash transitions, natural live-action camera texture.',
    ].filter(Boolean)

    appliedRules.push('veo3_broll_motion_syntax', 'no_singing_no_lyrics_in_veo')
    const realism = applyGlobalVeo3RealismPolicy({
      prompt: parts.join(' '),
      artisticContext: [input.scenario, c.lighting, input.musicalContext].filter(Boolean).join(' | '),
    })
    if (realism.directiveApplied) appliedRules.push('global_veo3_realism_directive')
    if (realism.strippedExpressions.length > 0) appliedRules.push('unsolicited_atmospherics_sanitized')
    return {
      purpose: input.purpose,
      targetModel: input.targetModel,
      prompt: realism.prompt,
      structureTag: 'flow_veo3:broll_v2',
      appliedRules,
    }
  }

  // 3. Performances LTX-2.3 (Original e HQ-A — delegando ao motor especializado de 12 modos)
  const workflowPreset: LtxSupportedVersion = input.targetModel === 'comfy_ltx_2_3' ? 'ltx-2.3' : 'ltx-2.3-hq-a'
  const mode = purposeToLtxMode(input.purpose, input.instrumentLabel ?? input.instruments?.[0])
  const built = buildSpecializedLtxPerformancePrompt({
    mode,
    workflowPreset,
    generationDurationSec: input.generationDurationSec ?? 6.5,
    vocalIntervals: input.vocalIntervals,
    baseVisualPrompt: cleanText([input.permanentArtistTraits, input.scenario, c.lighting].filter(Boolean).join(', ')) || undefined,
    performerName: input.artistName ?? null,
    instrumentName: input.instrumentLabel ?? input.instruments?.[0] ?? null,
    cameraMotion: c.cameraMotion ? `${cleanText(c.cameraMotion)}${c.shotType ? `, ${cleanText(c.shotType)}` : ''}` : undefined,
    emotion: cleanText([input.emotion, input.musicalContext].filter(Boolean).join('; ')) || undefined,
    lyricExcerpt: input.lyricExcerpt ?? null,
    experimentalIncludeLyrics: Boolean(input.enableExperimentalLyricInLtx),
  })

  appliedRules.push(`ltx_specialized_${workflowPreset}`, `ltx_mode_${mode}`)
  if (built.lyricsIncluded) appliedRules.push('ltx_experimental_lyric_opt_in')

  return {
    purpose: input.purpose,
    targetModel: input.targetModel,
    prompt: built.prompt,
    structureTag: `${input.targetModel}:${mode}_v2`,
    appliedRules,
  }
}
