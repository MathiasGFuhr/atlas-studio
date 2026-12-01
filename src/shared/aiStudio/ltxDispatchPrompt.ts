/**
 * Prompt LTX efetivamente enviado ao ComfyUI no momento do despacho (lote ou regeneração individual).
 *
 * O motor especializado (`ltxPerformancePromptEngine`) só rodava na criação do storyboard; produções criadas antes
 * dele continuavam enviando o prompt antigo (cenário em primeiro lugar, canto genérico). Aqui o mesmo motor é
 * aplicado sobre o prompt armazenado da cena, com as janelas vocais reais da letra alinhada, sem alterar o
 * storyboard, o frame, o áudio, os timestamps nem versões anteriores.
 *
 * Regras:
 * - Prompt editado pelo usuário (diferente do armazenado) é enviado como está (`manual_override`).
 * - Prompt armazenado já especializado não é especializado de novo (`stored_specialized`).
 * - Letra NUNCA entra no prompt de produção (opt-in experimental só no experimento controlado).
 */

import type { AiStudioIntervalClass } from './types'
import type { StoryboardEmotionalIntensity, StoryboardSceneCategory } from './storyboardEngine'
import {
  buildSpecializedLtxPerformancePrompt,
  inferLtxPerformanceMode,
  normalizeLtxVersion,
  type LtxPerformanceMode,
  type LtxRelativeInterval,
  type LtxSupportedVersion,
} from './ltxPerformancePromptEngine'

export const LTX_DISPATCH_PROMPT_ENGINE_ID = 'ltxPerformancePromptEngine/v1'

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
  storedPromptChars: number
  promptChars: number
}

/** Mesmo critério usado pelo storyboard para decidir se o prompt ainda precisa do núcleo de performance. */
export function ltxPromptNeedsPerformanceSpecialization(
  prompt: string,
  category: StoryboardSceneCategory,
): boolean {
  if (/\blips\s+articulate\s+naturally\b/i.test(prompt)) return true
  if (category === 'VOCAL_PERFORMANCE')
    return !/\b(VOCAL PERFORMANCE PRIORITY|SPOKEN DELIVERY PRIORITY|VOCALISE \/ MELISMA PRIORITY|DUET VOCAL PRIORITY|CHOIR \/ ENSEMBLE VOCAL PRIORITY|VOCAL PAUSE \/ BREATH MOMENT|actively singing|jaw drops|jaw movement)\b/i.test(
      prompt,
    )
  if (category === 'INSTRUMENTAL_PERFORMANCE') return !/\b(INSTRUMENTAL PRIORITY|biomechanics|mouth closed)\b/i.test(prompt)
  return false
}

function round2(n: number): number {
  return Math.round(n * 100) / 100
}

/** Legendas (letra alinhada ao master) que caem na janela de geração, relativas ao início do WAV enviado. */
export function relativeVocalIntervalsForWindow(
  captions: readonly LtxDispatchCaption[],
  genStartSec: number,
  genEndSec: number,
): LtxRelativeInterval[] {
  const dur = Math.max(0, genEndSec - genStartSec)
  return captions
    .filter((c) => {
      const overlap = Math.min(genEndSec, c.end) - Math.max(genStartSec, c.start)
      return overlap >= 0.18 && String(c.text ?? '').trim().length > 0
    })
    .map((c) => ({
      startSec: Math.max(0, round2(c.start - genStartSec)),
      endSec: Math.min(round2(dur), round2(c.end - genStartSec)),
    }))
    .filter((i) => i.endSec > i.startSec)
}

function str(v: unknown): string {
  return typeof v === 'string' ? v.trim() : ''
}

function strList(v: unknown): string[] {
  return Array.isArray(v) ? v.map((x) => String(x ?? '').trim()).filter(Boolean) : []
}

function resolveCategory(scene: LtxDispatchSceneInput): StoryboardSceneCategory {
  const attr = str(scene.attributes?.category)
  if (attr === 'VOCAL_PERFORMANCE' || attr === 'INSTRUMENTAL_PERFORMANCE' || attr === 'NARRATIVE_BROLL') return attr
  if (scene.sceneKind === 'broll') return 'NARRATIVE_BROLL'
  return scene.requiresLipSync ? 'VOCAL_PERFORMANCE' : 'INSTRUMENTAL_PERFORMANCE'
}

const INTENSITIES = new Set(['intimate', 'building', 'peak', 'reflective', 'resolution'])

export function resolveLtxDispatchPrompt(input: {
  scene: LtxDispatchSceneInput
  workflowPreset: string | null | undefined
  captions: readonly LtxDispatchCaption[]
  /** Prompt recebido do pedido (a interface envia o armazenado; diferente dele = edição manual). */
  requestedPrompt?: string | null
  fallbackPerformerName?: string | null
}): LtxDispatchPromptResult {
  const version = normalizeLtxVersion(input.workflowPreset)
  const stored = (input.scene.ltxPrompt || input.scene.flowPrompt || '').trim()
  const requested = String(input.requestedPrompt ?? '').trim()
  const category = resolveCategory(input.scene)
  const base = {
    workflowPreset: version,
    storedPromptChars: stored.length,
  }

  if (requested && requested !== stored) {
    return {
      ...base,
      prompt: requested,
      source: 'manual_override',
      engineId: null,
      mode: null,
      activeVocalWindows: null,
      vocalRestWindows: null,
      vocalIntervals: [],
      promptChars: requested.length,
    }
  }

  if (!stored || category === 'NARRATIVE_BROLL') {
    return {
      ...base,
      prompt: stored,
      source: 'stored_without_performance_data',
      engineId: null,
      mode: null,
      activeVocalWindows: null,
      vocalRestWindows: null,
      vocalIntervals: [],
      promptChars: stored.length,
    }
  }

  if (!ltxPromptNeedsPerformanceSpecialization(stored, category)) {
    return {
      ...base,
      prompt: stored,
      source: 'stored_specialized',
      engineId: LTX_DISPATCH_PROMPT_ENGINE_ID,
      mode: null,
      activeVocalWindows: null,
      vocalRestWindows: null,
      vocalIntervals: [],
      promptChars: stored.length,
    }
  }

  const attrs = input.scene.attributes ?? {}
  const genDur = Math.max(0.5, input.scene.genEndSec - input.scene.genStartSec)
  const participants = strList(attrs.participants)
  const instruments = strList(attrs.instruments)
  const lyricExcerpt = str(attrs.lyricExcerpt) || str(attrs.songExcerpt)
  const mode = inferLtxPerformanceMode({
    category,
    intervalClass: (input.scene.intervalClass || null) as AiStudioIntervalClass | null,
    instruments,
    participants,
    lyricExcerpt,
  })
  const vocalIntervals =
    category === 'VOCAL_PERFORMANCE'
      ? relativeVocalIntervalsForWindow(input.captions, input.scene.genStartSec, input.scene.genEndSec)
      : []
  const intensityRaw = str(attrs.emotionalIntensity)
  const specialized = buildSpecializedLtxPerformancePrompt({
    mode,
    workflowPreset: version,
    baseVisualPrompt: stored,
    vocalIntervals,
    generationDurationSec: genDur,
    intensity: INTENSITIES.has(intensityRaw) ? (intensityRaw as StoryboardEmotionalIntensity) : undefined,
    emotion: str(attrs.emotionalExpression) || undefined,
    cameraMotion: str(attrs.cameraMotion) || undefined,
    bodyMotion: str(attrs.bodyMotion) || undefined,
    performerName: participants[0] ?? input.fallbackPerformerName ?? null,
    partnerPerformerName: participants[1] ?? null,
    instrumentName: instruments[0] ?? null,
    lyricExcerpt,
    experimentalIncludeLyrics: false,
  })
  return {
    ...base,
    prompt: specialized.prompt,
    source: 'specialized_at_dispatch',
    engineId: LTX_DISPATCH_PROMPT_ENGINE_ID,
    mode,
    activeVocalWindows: specialized.activeVocalWindows,
    vocalRestWindows: specialized.vocalRestWindows || null,
    vocalIntervals,
    promptChars: specialized.prompt.length,
  }
}

/** Registro compacto gravado no asset (`qcReport.promptProvenance`) para auditoria do payload enviado. */
export function ltxPromptProvenance(result: LtxDispatchPromptResult): Record<string, unknown> {
  return {
    source: result.source,
    engineId: result.engineId,
    mode: result.mode,
    workflowPreset: result.workflowPreset,
    activeVocalWindows: result.activeVocalWindows,
    vocalRestWindows: result.vocalRestWindows,
    vocalIntervalCount: result.vocalIntervals.length,
    lyricsIncluded: false,
    storedPromptChars: result.storedPromptChars,
    promptChars: result.promptChars,
  }
}
