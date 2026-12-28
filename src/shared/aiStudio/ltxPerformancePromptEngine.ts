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
import { withoutNegatives } from './affirmativePrompt'
import { resolveProductionLtxPreset } from './ltxVersionCatalog'
import { hasDistantOrBackLipSyncFraming, hasIdentityDriftCameraRisk } from './promptValidators'

export type LtxSupportedVersion = 'ltx-2.3-hq-a' | 'ltx-2.3-hq-b' | 'ltx-2.3-hq-c' | 'ltx-2.3'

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
export type LtxVocalActivity = 'active' | 'confirmed_pause' | 'unknown'

export interface LtxRelativeInterval {
  startSec: number
  endSec: number
}

export interface LtxPerformancePromptInput {
  mode: LtxPerformanceMode
  workflowPreset?: LtxSupportedVersion
  /** Texto cinematográfico original, do qual são recuperadas somente as direções compatíveis. */
  baseVisualPrompt?: string
  /** Intervalos de atividade vocal relativos ao início (0.0s) do áudio enviado ao ComfyUI. */
  vocalIntervals?: LtxRelativeInterval[]
  confirmedVocalRestIntervals?: readonly LtxRelativeInterval[]
  /** Duração total da janela de geração (s). */
  generationDurationSec: number
  intensity?: StoryboardEmotionalIntensity
  emotion?: string
  cameraMotion?: string
  bodyMotion?: string
  framing?: string
  cameraAngle?: string
  focalLength?: string
  lighting?: string
  performerName?: string | null
  partnerPerformerName?: string | null
  instrumentName?: string | null
  /** Trecho exato da letra nesta cena (usado APENAS quando `experimentalIncludeLyrics === true` em modos vocais). */
  lyricExcerpt?: string | null
  /** Texto confirmado como integralmente contido na janela (experimento). */
  experimentalLyricsText?: string | null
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
  confirmedVocalRestWindows: string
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
  return resolveProductionLtxPreset(raw)
}

function classifyInstrumentText(text: string): LtxPerformanceMode | null {
  const low = text.toLowerCase()
  if (/viol[aã]o|acoustic\s+guitar|nylon\s+guitar|steel\s+string/i.test(low)) return 'acoustic_guitar'
  if (/guitarr|electric\s+guitar|telecaster|stratocaster|les\s+paul/i.test(low)) return 'electric_guitar'
  if (/bater|drum|snare|hi-hat|cymbal|kick\s+drum|caixa/i.test(low)) return 'drums'
  if (/baix|bass\s*guitar|contrabaix/i.test(low)) return 'bass'
  if (/violino|violin|fiddle/i.test(low)) return 'violin'
  return null
}

export function inferInstrumentLtxMode(instruments: string[] | null | undefined): LtxPerformanceMode {
  const list = (instruments ?? []).map((i) => String(i ?? '').trim()).filter(Boolean)
  // Prioriza o instrumento principal (primeiro da cena, ex.: violão em primeiro plano com bateria ao fundo)
  for (const item of list) {
    const matched = classifyInstrumentText(item)
    if (matched) return matched
  }
  return 'other_instrument'
}

export function inferLtxPerformanceMode(input: {
  category: StoryboardSceneCategory
  intervalClass?: AiStudioIntervalClass | null
  instruments?: string[]
  participants?: string[]
  lyricExcerpt?: string | null
  musicalSection?: string | null
  vocalSubtype?: string | null
  vocalActivity?: LtxVocalActivity
  vocalIntervals?: readonly LtxRelativeInterval[]
}): LtxPerformanceMode {
  if (input.category === 'INSTRUMENTAL_PERFORMANCE') {
    return inferInstrumentLtxMode(input.instruments)
  }
  const ic = input.intervalClass
  const hasTimedVoice = (input.vocalIntervals ?? []).some(
    ({ startSec, endSec }) => Number.isFinite(startSec) && Number.isFinite(endSec) && endSec > startSec,
  )
  const lyric = String(input.lyricExcerpt ?? '').trim()
  if (input.vocalActivity === 'confirmed_pause' && !hasTimedVoice && !lyric) return 'vocal_pause'

  const hint = [input.vocalSubtype, input.musicalSection]
    .filter(Boolean)
    .join(' ')
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .replaceAll('_', ' ')
  if (ic === 'spoken' || /\b(spoken(?: word)?|fala|declamacao|narracao)\b/i.test(hint)) return 'speech'
  if (ic === 'choir' || /\b(choir only|choir|coral|coro)\b/i.test(hint) && !/\b(lead with|com)\b/i.test(hint)) return 'choir'
  if (/\b(duet|dueto)\b/i.test(hint) || (input.participants?.length ?? 0) >= 2 && ic === 'mixed') return 'duet'
  if (
    /\b(vocalization|vocalisation|vocalizacao|vocalise|melism[ae]|wordless)\b/i.test(hint) ||
    /^(o+h*|a+h+|u+h+|woah|yeah|la+|na+|hm+)([\s,./!-]+(o+h*|a+h+|u+h+|woah|yeah|la+|na+|hm+))*$/i.test(lyric)
  ) {
    return 'vocalise'
  }
  // Activity without text may be singing, e.g. a held vowel or a missing alignment cue.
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

function intensityCue(
  intensity: StoryboardEmotionalIntensity | undefined,
  wideStage = false,
): string {
  if (wideStage) {
    switch (intensity) {
      case 'intimate':
        return 'intimate, expressive live stage vocal delivery with clear mouth articulation, gentle chest breathing, and poised center-stage presence'
      case 'peak':
        return 'passionate, commanding live concert vocal delivery with full open-mouth singing projection, expressive upper-body conviction, and energetic stage presence'
      case 'reflective':
        return 'reflective, heartfelt live stage vocal delivery with unhurried vocal phrasing and steady centered posture'
      case 'resolution':
        return 'warm, resolved live stage vocal delivery with sustained open phrasing and serene stage composure'
      default:
        return 'building live concert vocal delivery with rising stage projection, clear mouth articulation, and expressive phrasing'
    }
  }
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

function versionTailoringClause(
  version: LtxSupportedVersion,
  mode: LtxPerformanceMode,
  wideStage = false,
): string {
  const instrumental = isInstrumentalLtxMode(mode)
  if (version === 'ltx-2.3-hq-a') {
    if (instrumental) {
      return 'LTX-2.3 HQ-A: maintain precise instrument contact and coherent finger, wrist and arm timing through the audio transients and refined high-definition second pass.'
    }
    if (wideStage) {
      return 'LTX-2.3 HQ-A: maintain the exact opening-frame composition, fixed camera distance, coherent live band motion, and clear vocal lip articulation across the refined high-definition second pass.'
    }
    return 'LTX-2.3 HQ-A: preserve fine facial and breath timing through note attacks, sustained vowels and releases. Maintain the same unobstructed face, crisp skin, beard and hair detail and stable lens across the refined high-definition second pass.'
  }
  if (version === 'ltx-2.3-hq-b') {
    if (instrumental) {
      return 'LTX-2.3 HQ-B: maintain precise instrument contact and coherent finger, wrist and arm timing through the audio transients and Full HD 1920x1088 refined second pass.'
    }
    if (wideStage) {
      return 'LTX-2.3 HQ-B: maintain the exact opening-frame composition, fixed camera distance, coherent live band motion, and clear vocal lip articulation across the Full HD 1920x1088 refined second pass.'
    }
    return 'LTX-2.3 HQ-B: preserve fine facial and breath timing through note attacks, sustained vowels and releases. Maintain the same unobstructed face, crisp cinematic skin, beard and hair detail and stable lens across the Full HD 1920x1088 refined second pass.'
  }
  if (version === 'ltx-2.3-hq-c') {
    if (instrumental) {
      return 'LTX-2.3 HQ-C: exploit full 30-step DEV audio-visual cross-modal guidance to lock instrument contact, wrist and finger timing tightly to the audio transients before distilled stage-2 refinement.'
    }
    if (wideStage) {
      return 'LTX-2.3 HQ-C: exploit full 30-step DEV multimodal guidance to hold the exact opening-frame composition, stable camera geometry, coherent live band motion, and tight vocal lip sync across both passes.'
    }
    return 'LTX-2.3 HQ-C: exploit full 30-step DEV audio-visual guidance for crisp jaw, lip and breath articulation synced to every vocal onset and sustained vowel, preserving natural facial identity, micro-expressions and cinematic skin texture across both passes.'
  }
  if (instrumental) {
    return 'LTX-2.3: one continuous take, with steady hand and arm motion locked to the beat and stable instrument geometry.'
  }
  if (wideStage) {
    return 'LTX-2.3: anchor one continuous stage take to the conditioned audio and opening frame with a locked stationary camera and fixed shot scale.'
  }
  return 'LTX-2.3: anchor one continuous take to the conditioned audio and opening frame. Favor steady front-to-three-quarter framing and one restrained optical move to preserve the mouth silhouette.'
}

const WIDE_STAGE_VOCAL_SHOT_RX =
  /\b(?:wide\s+(?:full[- ]?stage|stage|band|ensemble|concert|theater|angle\s+stage)|full[- ]?stage|full[- ]?band|all\s+(?:five|\d+)\s+(?:live\s+band\s+)?musicians|stage[- ]?wide|ensemble\s+stage|locked[- ]?off\s+wide|palco\s+completo|banda\s+completa|todos\s+os\s+(?:cinco|\d+)\s+m[úu]sicos|plano\s+(?:aberto|geral|conjunto)\s+(?:de|do)\s+palco)\b/i

const WIDE_STAGE_UNSAFE_CAMERA_RX =
  /\b(?:from\s+behind|rear\s+view|back\s+view|de\s+costas|vista\s+traseira|zoom(?:ing)?\s+out|pull(?:s|ing)?\s+(?:far\s+)?back)\b/i

export function isWideStageVocalShot(input: Pick<LtxPerformancePromptInput, 'framing' | 'cameraAngle' | 'baseVisualPrompt'>): boolean {
  const combined = [input.framing, input.cameraAngle, input.baseVisualPrompt].filter(Boolean).join(' ')
  return WIDE_STAGE_VOCAL_SHOT_RX.test(combined)
}

const VOCAL_MOTION_CONFLICT =
  /\b(whip[- ]?pan|crash[- ]?zoom|360[° ]|extreme[- ]+(?:orbit|profile)|(?:rapid|sudden|quick|fast|violent|aggressive|exaggerated|excessive)\s+(?:\w+\s+){0,3}(?:walk|zoom|dolly|orb\w*|pan|turn|nod|head|gestur\w*|cut)|(?:vira|virada|giro|movimento)\s+(?:\w+\s+){0,2}(?:brusc\w*|rapido|exagerado)|(?:turns?|faces?)\s+(?:fully\s+)?away|(?:microphone|mic|hands?)\s+(?:directly\s+)?(?:covers?|hides?|obscures?|blocks?|in front of)\s+(?:the\s+|his\s+|her\s+)?(?:mouth|lips)|(?:mouth|lips)\s+(?:hidden|covered|obscured|blocked)\b)/i

const CONTINUOUS_SILENCE_CONFLICT =
  /\b(?:no singing|no one sings|never sings|(?:stops?|ceases?) singing|never opens?\s+(?:his |her |the )?mouth|(?:mouth|lips)\s+(?:(?:remains?|stays?|keeps?)\s+)?(?:entirely\s+|naturally\s+)?closed|(?:keeps?|holds?)\s+(?:(?:his|her|the)\s+)?(?:mouth|lips)\s+(?:naturally\s+)?closed|listens?\s+(?:to the music\s+)?silently|silently\s+(?:mouths?|listens?)|only\s+nods?|takes?\s+no\s+vocal\s+part|boca\s+(?:(?:fica|permanece)\s+)?fechada|sem\s+cantar|nao\s+canta)\b/i

/** Uma contradição inequívoca não prevalece sobre a voz já identificada. */
export function hasLtxVocalSilenceConflict(prompt: string): boolean {
  return prompt.split(/(?<=[.!?;])\s+|\r?\n/).some((clause) => {
    const normalized = clause.normalize('NFD').replace(/\p{Diacritic}/gu, '')
    const affirmative = normalized.replace(/\bnever\s+(?:hold|keep)\s+[^;,]+(?:closed|still)\b/gi, '')
    return CONTINUOUS_SILENCE_CONFLICT.test(affirmative) &&
      !/\b(?:only (?:while|when|during)|during (?:confirmed )?(?:vocal rests?|breath|pauses?)|(?:when|while) the voice (?:actually )?pauses|nas pausas|durante as pausas)\b/i.test(affirmative)
  })
}

const V2_ENGINE_SECTION_RX =
  /\b(?:VOCAL PERFORMANCE PRIORITY|SPOKEN DELIVERY PRIORITY|VOCALISE \/ MELISMA PRIORITY|DUET VOCAL PRIORITY|CHOIR \/ ENSEMBLE VOCAL PRIORITY|VOCAL PAUSE \/ BREATH MOMENT|[A-Z_ ]*INSTRUMENTAL(?: PERFORMANCE)? PRIORITY(?:\s*\([^)]*\))?)\s*:/gi

const V2_BOILERPLATE_CLAUSE_RX =
  /^(?:Audio conditioning|Vocal interpretation|Instrumental interpretation|Model constraints|Emotional tone|Delivery|Exact sung(?: lyric)? phrasing[^:]*|Exact spoken phrasing[^:]*|Continuity|LTX-2\.3(?:\s+HQ-[ABC])?)\s*:|^(?:The singer is actively singing|In a locked-off (?:wide full-stage )?concert shot|The jaw drops smoothly|Clear stage-scale singing performance|Visible lip, cheek and jaw shapes|The artist speaks on camera|Natural jaw cadence|Natural stage-scale spoken jaw|The singer sings the audible wordless|Hold a readable open or rounded vowel|Each vocalist articulates|The visible choir sings|Coordinate vowel openings|The singer listens through|Let the lips relax|No one sings —|Instrumental passage: the |Authentic (?:percussion|electric guitar|acoustic guitar|bass guitar|string|musical) biomechanics|During (?:the |confirmed )?vocal rests? at |Any audible vowel or vocalization outside|Preserve the performer[’']s facial identity|Preserve the lead singer and all live band musicians|Keep the setting and its motivated light consistent|Keep the full stage architecture, motivated theater lighting|Keep an organic posture, with natural breathing|Natural live stage posture at the microphone stand|Let natural weight shifts support accurate playing|Let the vocal line lead the posture and gestures|Keep gestures below the face|Hold a steady camera axis in one continuous take|Hold a stationary locked-off tripod camera in one uninterrupted (?:wide )?take|Use one smooth camera move with a stable lens|Preserve the (?:initial|opening) frame[’']s exact shot scale|Lock the stationary tripod camera to the exact opening(?:-frame| wide full-stage) shot scale|Keep the lead singer centered on stage with the entire live band|Keep the lead singer at the exact opening foreground size|Keep the mouth unobstructed|Keep the microphone below or lateral to the lip line|Preserve facial proportions, anatomical asymmetries|Maintain the exact opening-frame (?:wide )?stage geometry)/i

const PORTUGUESE_DIACRITIC_OR_WORD_RX =
  /[ãõçáéíóúâêôà]|(?:\b(?:plano|m[ée]dio|fechado|aberto|c[âa]mera|lenta|suave|est[áa]vel|ilumina[çc][ãa]o|palco|quente|acolhedor|sereno|emocionado|cantor|banda|m[úu]sicos?|bateria|viol[ãa]o|guitarra|baixo|teclado|olhar|enquadramento|rosto|peito|cintura|dire[çc][ãa]o|movimento|est[áa]tico|leve|firme|frontal|lateral|altura|olhos|contra-?plong[ée]e|plong[ée]e|equivalente|lente|eixo|recuo|avan[çc]o|com|para|sem|entre|pela|pelo|dos|das|uma|mais|muito)\b)/i

const ENGLISH_CUE_RX =
  /\b(?:the|with|and|from|stage|singer|camera|light(?:ing)?|warm|frame|lens|shot|close|medium|behind|soft|natural|wooden|guitar|drums?|bass|piano|microphone|performs?|singing|standing|wearing|jacket|shirt|beard|hair)\b/i

export function isLikelyPortugueseText(text: string | null | undefined): boolean {
  const clean = String(text ?? '').trim()
  if (!clean) return false
  const ptMatches = clean.match(new RegExp(PORTUGUESE_DIACRITIC_OR_WORD_RX.source, 'gi'))?.length ?? 0
  const enMatches = clean.match(new RegExp(ENGLISH_CUE_RX.source, 'gi'))?.length ?? 0
  if (/\b(?:equivalente|plano|enquadramento|iluminacao|lente|cintura|peito|recuo)\b/i.test(clean.normalize('NFD').replace(/\p{Diacritic}/gu, ''))) return true
  if (/[ãõç]/i.test(clean) && enMatches <= ptMatches) return true
  if (/[áéíóúâêôà]/i.test(clean) && enMatches < Math.max(2, ptMatches)) return true
  return ptMatches >= 2 && ptMatches > enMatches
}

export function translatePortugueseInstrumentToEnglish(raw: string | null | undefined): string {
  const clean = String(raw ?? '').trim()
  if (!clean) return ''
  const norm = clean.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase()
  if (/bateria/.test(norm)) return 'acoustic drum kit'
  if (/violao/.test(norm)) return 'acoustic guitar'
  if (/guitarra/.test(norm)) return 'electric guitar'
  if (/baixo/.test(norm)) return 'electric bass'
  if (/violino/.test(norm)) return 'acoustic violin'
  if (/piano/.test(norm)) return 'grand piano'
  if (/teclado|sintetizador/.test(norm)) return 'stage keyboard'
  if (/sax/.test(norm)) return 'saxophone'
  if (/banda|instrumentos|conjunto/.test(norm)) return 'live band instruments'
  return isLikelyPortugueseText(clean) ? '' : clean
}

/** O motor v1 anexava um parágrafo visual e o v2 organiza em seções fixas. Recupera o texto visual limpo antes da reconstrução. */
export function unwrapLegacyLtxVisualPrompt(prompt: string): string {
  const legacyVisualLabel = 'Visual continuity (preserve exact artist identity, wardrobe, lighting and setting):'
  const legacyIndex = prompt.indexOf(legacyVisualLabel)
  if (legacyIndex >= 0) {
    return prompt.slice(legacyIndex + legacyVisualLabel.length).trim()
  }
  const trimmed = prompt.trim()
  if (!V2_ENGINE_SECTION_RX.test(trimmed)) {
    return trimmed
  }
  V2_ENGINE_SECTION_RX.lastIndex = 0
  // Extrai apenas os conteúdos originais preservados nas seções visuais de um prompt v2 já compilado,
  // descartando integralmente diretivas fixas e cabeçalhos para tornar a compilação estritamente idempotente.
  const withoutTail = trimmed
    .replace(/\bContinuity:\s*(?:Preserve facial proportions|Maintain the exact opening-frame (?:wide )?stage geometry)[\s\S]*$/i, '')
    .replace(/\bLTX-2\.3(?:\s+HQ-A)?:[\s\S]*$/i, '')
  const bodyIdx = withoutTail.search(/\b(?:Body movement|Identity and appearance|Environment|Camera)\s*:/i)
  const visualSlice = bodyIdx >= 0 ? withoutTail.slice(bodyIdx) : withoutTail
  const withoutHeaders = visualSlice.replace(
    /\b(?:Body movement|Identity and appearance|Environment|Camera)\s*:\s*/gi,
    ' ',
  )
  const kept = withoutHeaders
    .split(/(?<=[.!?])\s+|\r?\n/)
    .map((s) => s.trim())
    .filter((s) => s.length > 0 && !V2_BOILERPLATE_CLAUSE_RX.test(s) && !isLikelyPortugueseText(s))
  return kept.join(' ').replace(/\s{2,}/g, ' ').trim()
}

function visualClauses(text: string | undefined): string[] {
  return stripBracketsAndWeakPhrases(unwrapLegacyLtxVisualPrompt(text ?? ''))
    .split(/(?<=[.!?])\s+|;\s*|\r?\n/)
    .map((clause) => clause.trim())
    .filter(Boolean)
}

function completeSentence(text: string): string {
  return /[.!?]$/.test(text) ? text : text + '.'
}

function distinctClauses(clauses: Array<string | undefined>): string[] {
  const seen = new Set<string>()
  return clauses.flatMap((clause) => {
    const clean = clause?.trim()
    if (!clean) return []
    const key = clean.toLowerCase().replace(/[.!?]$/, '')
    if (seen.has(key)) return []
    seen.add(key)
    return [completeSentence(clean)]
  })
}

export function withoutLtxLiteralLyric(text: string, lyric: string | null | undefined): string {
  const phrases = String(lyric ?? '').split(/\s+\/\s+|\r?\n/).map(sanitizeExperimentalLyric)
  return phrases.reduce((safe, phrase) => {
    if (!phrase) return safe
    const escaped = phrase.replace(/[.*+?^$(){}|[\]\\]/g, '\\$&')
    // Uma palavra isolada também pode ser parte da direção. Remova-a se estiver citada como texto.
    const literal = /[\s]/.test(phrase)
      ? '(?<![\\p{L}\\p{N}])["“]?' + escaped + '["”]?(?![\\p{L}\\p{N}])'
      : '["“]' + escaped + '["”]'
    return safe.replace(new RegExp(literal, 'giu'), '')
  }, text)
}

function reconstructVisualDirection(
  input: LtxPerformancePromptInput,
  vocal: boolean,
  wideStage = false,
) {
  const isSafe = (clause: string) => {
    const normalized = clause.normalize('NFD').replace(/\p{Diacritic}/gu, '')
    const framingAllowed = wideStage
      ? !WIDE_STAGE_UNSAFE_CAMERA_RX.test(normalized)
      : !hasDistantOrBackLipSyncFraming(clause)
    return !hasIdentityDriftCameraRisk(clause) && !/\bnegative\s*prompt\b|--no\b/i.test(clause) &&
      (!vocal || framingAllowed &&
        !VOCAL_MOTION_CONFLICT.test(normalized) && !hasLtxVocalSilenceConflict(clause))
  }
  const clean = (text: string | undefined) => visualClauses(text)
    .map((clause) => withoutNegatives(withoutLtxLiteralLyric(clause, input.lyricExcerpt).trim()))
    .filter((clause) => /\p{L}/u.test(clause) && isSafe(clause))
  // O motor LTX-2.3 sempre produz prompts em inglês; metadados de UI em PT-BR nunca devem vazar no prompt final (OBS-P07-LTX-COMPACT-01).
  const cleanMeta = (text: string | undefined) => {
    const raw = String(text ?? '').trim()
    if (!raw) return []
    if (isLikelyPortugueseText(raw)) return []
    return clean(raw)
  }
  const identity: string[] = []
  const setting: string[] = []
  const camera: string[] = []
  const body: string[] = []
  const metaCameraKeys = new Set(
    [
      ...cleanMeta(input.framing),
      ...cleanMeta(input.cameraAngle),
      ...cleanMeta(input.focalLength),
      ...cleanMeta(input.cameraMotion),
    ].map((c) => c.toLowerCase().replace(/[.!?]$/, '')),
  )
  const metaBodyKeys = new Set(
    cleanMeta(input.bodyMotion).map((c) => c.toLowerCase().replace(/[.!?]$/, '')),
  )
  const metaLightKeys = new Set(
    cleanMeta(input.lighting).map((c) => c.toLowerCase().replace(/[.!?]$/, '')),
  )
  const performanceCue = /\b(?:sing(?:s|ing)?|lip[-\s]?sync|mouth(?:s|ing)?|vocal|lyrics|breath|lips?)\b/i
  for (const clause of clean(input.baseVisualPrompt)) {
    if (V2_BOILERPLATE_CLAUSE_RX.test(clause)) continue
    if (/^(?:VOCAL PERFORMANCE PRIORITY|SPOKEN DELIVERY PRIORITY|VOCALISE \/ MELISMA PRIORITY|DUET VOCAL PRIORITY|CHOIR \/ ENSEMBLE VOCAL PRIORITY|VOCAL PAUSE \/ BREATH MOMENT|.*INSTRUMENTAL(?: PERFORMANCE)? PRIORITY|Audio conditioning|Vocal interpretation|Instrumental interpretation|Model constraints|Body movement|Identity and appearance|Environment|Camera|Continuity)\s*[:(]/i.test(clause)) continue
    const clauseKey = clause.toLowerCase().replace(/[.!?]$/, '')
    if (metaCameraKeys.has(clauseKey) || metaBodyKeys.has(clauseKey) || metaLightKeys.has(clauseKey)) continue
    if (/\b(?:wears?|wearing|wardrobe|jacket|shirt|outfit|beard|hair|tattoo|likeness|identity)\b/i.test(clause)) {
      identity.push(clause)
    } else if (/\b(?:camera|dolly|(?:prime |telephoto )?lens|pan|tracking|close[- ]?up|medium shot|wide(?:\s+full[- ]?stage)?\s+(?:band\s+|stationary\s+tripod\s+)?shot|full[- ]?stage\s+(?:shot|framing)|tripod|focal length|\d+\s*mm)\b/i.test(clause)) {
      camera.push(clause)
    } else if (/\b(?:walks?|steps?|gestures?|leans?|sways?|posture|weight shift|head turns?|stands? up)\b/i.test(clause) && !performanceCue.test(clause)) {
      body.push(clause)
    } else if (!performanceCue.test(clause) || /\b(?:stage|quarry|outdoor|studio|room|light|setting|background|band|musicians|theater)\b/i.test(clause)) {
      setting.push(clause)
    }
  }
  const preferredCamera = cleanMeta(input.cameraMotion)[0] ?? camera[0]
  const preferredBody = cleanMeta(input.bodyMotion)[0] ?? body[0]
  const hasCameraMovementVerb = /\b(?:orbit|orbital|arc|arco|pan|tilt|dolly|zoom|tracking|push[- ]?in|pull[- ]?back|retreat|advance)\b/i
  const cameraMotion = wideStage
    ? (preferredCamera && !hasCameraMovementVerb.test(preferredCamera)
      ? preferredCamera
      : 'Hold a stationary locked-off tripod camera in one uninterrupted take')
    : preferredCamera && (!vocal || !/\b(?:orbit|orbital|arc|arco|pan|tilt|dolly|zoom|tracking)\b.*\b(?:orbit|orbital|arc|arco|pan|tilt|dolly|zoom|tracking)\b/i.test(preferredCamera))
      ? preferredCamera
      : vocal ? 'Hold a steady camera axis in one continuous take' : 'Use one smooth camera move with a stable lens'
  const bodyMotion = preferredBody
    ? completeSentence(preferredBody)
    : wideStage && vocal
      ? 'Natural live stage posture at the microphone stand, with measured breathing and subtle expressive sway timed to the music while the live band musicians play their instruments rhythmically in their stage positions.'
      : vocal
        ? 'Keep an organic posture, with natural breathing and measured shifts of weight timed to the phrase.'
        : 'Let natural weight shifts support accurate playing and rhythmic instrument contact.'
  return {
    identity: distinctClauses([
      wideStage && vocal
        ? 'Preserve the lead singer and all live band musicians, their facial likenesses, approved wardrobes, instruments, and exact stage positions from the initial frame'
        : 'Preserve the performer’s facial identity, asymmetric features and approved wardrobe from the initial frame',
      ...identity,
    ]).join(' '),
    setting: distinctClauses([
      ...setting,
      ...cleanMeta(input.lighting),
      wideStage && vocal
        ? 'Keep the full stage architecture, motivated theater lighting, and all background musicians playing in their exact opening positions throughout the entire take'
        : 'Keep the setting and its motivated light consistent with the initial frame',
    ]).join(' '),
    body: distinctClauses([
      bodyMotion,
      vocal && !wideStage
        ? 'Let the vocal line lead the posture and gestures. Keep gestures below the face and displacement smooth enough to preserve visible articulation.'
        : '',
    ]).join(' '),
    camera: distinctClauses([
      cleanMeta(input.framing)[0],
      cleanMeta(input.cameraAngle)[0],
      cleanMeta(input.focalLength)[0],
      completeSentence(cameraMotion),
      vocal
        ? wideStage
          ? 'Lock the stationary tripod camera to the exact opening-frame shot scale, fixed camera distance, constant focal length, and unchanged frame edges for the entire continuous take. Keep the lead singer at the exact opening foreground size holding the microphone steadily below the lip line, with the live band musicians fixed in their exact background positions.'
          : 'Preserve the opening frame’s exact shot scale, camera distance, lens perspective, and full-frame composition steadily throughout one continuous take. Keep the mouth unobstructed and the microphone below or lateral to the lip line.'
        : '',
    ]).join(' '),
  }
}

/**
 * Constrói um prompt especializado de performance LTX (colocando performance vocal/instrumental em 1º lugar).
 */
export function buildSpecializedLtxPerformancePrompt(
  input: LtxPerformancePromptInput,
): LtxPerformancePromptOutput {
  const version = normalizeLtxVersion(input.workflowPreset)
  const mode = input.mode === 'vocal_pause' && input.vocalIntervals?.some((window) => window.endSec > window.startSec)
    ? 'singing'
    : input.mode
  const instrumental = isInstrumentalLtxMode(mode)
  const { activeVocalWindows, vocalRestWindows } = computeRelativeVocalWindows(
    input.vocalIntervals,
    input.generationDurationSec,
  )
  const confirmedVocalRestWindows = (input.confirmedVocalRestIntervals ?? [])
    .filter((rest) =>
      rest.startSec >= 0 && rest.endSec <= input.generationDurationSec && rest.endSec > rest.startSec &&
      !(input.vocalIntervals ?? []).some((vocal) => rest.startSec < vocal.endSec && vocal.startSec < rest.endSec),
    ).map((rest) => `${fmtSec(rest.startSec)}–${fmtSec(rest.endSec)}`).join(', ')
  const restClause = confirmedVocalRestWindows
    ? `During confirmed vocal rests at ${confirmedVocalRestWindows}, use a relaxed breath intake until the next phrase.`
    : vocalRestWindows
      ? `During the vocal rests at ${vocalRestWindows}, take a natural breath intake only if the conditioning voice actually pauses. Any audible vowel or vocalization outside the aligned words still receives visible articulation.`
      : ''

  const experimentalLyricsText = input.experimentalLyricsText ?? input.lyricExcerpt
  const canIncludeLyrics =
    Boolean(input.experimentalIncludeLyrics) &&
    VOCAL_MODES_ALLOWING_EXPERIMENTAL_LYRICS.has(mode) &&
    Boolean(experimentalLyricsText?.trim())
  const sanitizedLyric = canIncludeLyrics ? sanitizeExperimentalLyric(experimentalLyricsText!) : ''
  const wideStage = !instrumental && isWideStageVocalShot(input)
  const intensityText = intensityCue(input.intensity, wideStage)
  const rawEmotionText = withoutLtxLiteralLyric(input.emotion?.trim() ?? '', input.lyricExcerpt).trim()
  const emotionText = isLikelyPortugueseText(rawEmotionText) ? '' : rawEmotionText
  const emotion = hasLtxVocalSilenceConflict(emotionText) || VOCAL_MOTION_CONFLICT.test(emotionText) ? '' : emotionText
  const normalizedInstrumentName = translatePortugueseInstrumentToEnglish(input.instrumentName) || undefined
  const visual = reconstructVisualDirection(input, !instrumental, wideStage)
  const audioConditioning = instrumental
    ? 'Use audio rhythm and transients to pace visible physical contact with the instrument from the opening frame.'
    : mode === 'vocal_pause'
      ? 'Follow the confirmed audible rest while maintaining continuity with the opening frame.'
      : `Use the supplied audio from the opening frame. Prioritize audible voice in ${activeVocalWindows}. If voice continues between those estimated windows, its phrasing governs the mouth movement.`

  let directives: string[]
  switch (mode) {
    case 'singing':
      directives = wideStage
        ? [
            'VOCAL PERFORMANCE PRIORITY: In a locked-off concert shot matching the exact opening frame, the lead singer stands center stage actively singing throughout the audible vocal phrases while the live band plays behind him.',
            'Clear stage-scale singing performance synced to the voice: mouth and jaw open naturally on sustained vowels and vocal phrases, shoulders and chest breathe with the phrasing, and natural head cadence stays centered in the exact opening framing.',
            `Delivery: ${intensityText}.`,
            restClause,
            sanitizedLyric ? `Exact sung lyric phrasing for articulation alignment: "${sanitizedLyric}".` : '',
          ]
        : [
            'VOCAL PERFORMANCE PRIORITY: The singer is actively singing on camera throughout the audible vocal phrases.',
            'The jaw drops smoothly on open vowels, lips round on sustained tones and briefly meet for consonantal transitions. Sustain the vowel through melismas and let small jaw, cheek and breath changes follow note attacks, soft releases and natural vibrato on held notes.',
            `Delivery: ${intensityText}.`,
            restClause,
            sanitizedLyric ? `Exact sung lyric phrasing for articulation alignment: "${sanitizedLyric}".` : '',
            'Visible lip, cheek and jaw shapes carry the audible syllables while the head moves naturally.',
          ]
      break

    case 'speech':
      directives = wideStage
        ? [
            'SPOKEN DELIVERY PRIORITY: In a locked-off concert shot matching the exact opening frame, the artist speaks center stage in time with the audible voice while the live band stays visible across the stage.',
            'Natural stage-scale spoken jaw and mouth cadence, composed upper-body posture, and expressive live concert presence while keeping the exact opening framing and band steadily locked.',
            restClause,
            sanitizedLyric ? `Exact spoken phrasing for articulation alignment: "${sanitizedLyric}".` : '',
          ]
        : [
            'SPOKEN DELIVERY PRIORITY: The artist speaks on camera in time with the audible voice.',
            'Natural jaw cadence, subtle eyebrow and eye engagement, mouth fully visible above the microphone.',
            restClause,
            sanitizedLyric ? `Exact spoken phrasing for articulation alignment: "${sanitizedLyric}".` : '',
          ]
      break

    case 'vocalise':
      directives = [
        'VOCALISE / MELISMA PRIORITY: The singer sings the audible wordless vocalization.',
        'Hold a readable open or rounded vowel across the melisma; change the mouth shape when the voice does. Show small natural shifts of jaw and breath support on sustained notes.',
        `Delivery: ${intensityText}.`,
        restClause,
      ]
      break

    case 'duet': {
      const lead = input.performerName?.trim() || 'the lead vocalist'
      const partner = input.partnerPerformerName?.trim() || 'the duet partner'
      directives = [
        `DUET VOCAL PRIORITY: ${lead} and ${partner} sing their own audible parts on camera.`,
        'Each vocalist articulates the vowel and consonant transitions of their own line. Mouth movements alternate on traded phrases and overlap on audible harmonies, with natural breath and expression between lines.',
        restClause,
        sanitizedLyric ? `Exact sung phrasing for ${lead}: "${sanitizedLyric}".` : '',
      ]
      break
    }

    case 'choir':
      directives = [
        'CHOIR / ENSEMBLE VOCAL PRIORITY: The visible choir sings the audible ensemble parts.',
        'Coordinate vowel openings, consonant releases and breaths by musical section. Keep small individual differences in jaw movement and expression as the singers sustain common vowels and harmonies.',
        restClause,
      ]
      break

    case 'vocal_pause':
      directives = [
        'VOCAL PAUSE / BREATH MOMENT: The singer listens through the confirmed vocal rest and prepares the next breath.',
        'Let the lips relax and the gaze settle. Follow the instrumental pulse with a small natural shift.',
      ]
      break

    case 'drums':
      directives = [
        `DRUMS INSTRUMENTAL PRIORITY (${normalizedInstrumentName || 'acoustic drum kit'}): Instrumental passage: the drummer plays with a relaxed, closed mouth.`,
        'Authentic percussion biomechanics locked to the audio rhythm: wrists snap cleanly with stick rebound across snare, hi-hat, toms, and shimmering cymbals; shoulders and torso lean into accents while kick pedal footwork drives the tempo.',
      ]
      break

    case 'electric_guitar':
      directives = [
        `ELECTRIC GUITAR INSTRUMENTAL PRIORITY (${normalizedInstrumentName || 'electric guitar'}): Instrumental passage: the guitarist plays with a relaxed, closed mouth.`,
        'Authentic electric guitar biomechanics locked to the groove: fretting hand fingers press strings cleanly along the neck with subtle vibrato and slides; picking hand executes crisp strumming/alternate picking in exact rhythm with the audio transients.',
      ]
      break

    case 'acoustic_guitar':
      directives = [
        `ACOUSTIC GUITAR INSTRUMENTAL PRIORITY (${normalizedInstrumentName || 'acoustic guitar'}): Instrumental passage: the musician plays with a relaxed, closed mouth.`,
        'Authentic acoustic guitar biomechanics: fretting hand forms natural chord shapes smoothly along the fretboard while the strumming/fingerpicking hand glides rhythmically across the soundhole strings in time with the music.',
      ]
      break

    case 'bass':
      directives = [
        `BASS INSTRUMENTAL PRIORITY (${normalizedInstrumentName || 'electric bass'}): Instrumental passage: the bassist plays with a relaxed, closed mouth.`,
        'Authentic bass guitar biomechanics locked to the pocket: plucking fingers alternate smoothly across the thick strings while the fretting hand shifts steadily along the long scale neck with grounded rhythmic body groove.',
      ]
      break

    case 'violin':
      directives = [
        `VIOLIN INSTRUMENTAL PRIORITY (${normalizedInstrumentName || 'acoustic violin'}): Instrumental passage: the violinist plays with a relaxed, closed mouth.`,
        'Authentic string biomechanics: bow arm draws smooth, continuous weighted strokes across the strings near the bridge while the left-hand fingers articulate precise vibrato and expressive position shifts along the fingerboard.',
      ]
      break

    case 'other_instrument':
    default: {
      const instr = normalizedInstrumentName || 'the official musical instrument'
      directives = [
        `INSTRUMENTAL PERFORMANCE PRIORITY (${instr}): Instrumental passage: the musician plays with a relaxed, closed mouth.`,
        `Authentic musical biomechanics playing ${instr} in exact rhythmic lock with the audio: natural hand, finger, wrist, and arm interaction with the physical instrument, expressive posture, and natural anatomy.`,
      ]
      break
    }
  }

  const [action, ...interpretation] = directives
  const performanceDirective = [
    action,
    'Audio conditioning: ' + audioConditioning,
    (instrumental ? 'Instrumental interpretation: ' : 'Vocal interpretation: ') +
      [...interpretation, emotion ? 'Emotional tone: ' + completeSentence(emotion) : ''].filter(Boolean).join(' '),
  ].join(' ')
  const continuityClause = wideStage
    ? 'Continuity: Maintain the exact opening-frame stage geometry, fixed camera distance, unchanged frame edges, exact five-piece live band positions, microphone in hand, wardrobes, and warm theater lighting continuously from first frame to last frame.'
    : 'Continuity: Preserve facial proportions, anatomical asymmetries, wardrobe, lighting and scene geography through the take.'
  const prompt = [
    performanceDirective,
    'Body movement: ' + visual.body,
    'Identity and appearance: ' + visual.identity,
    'Environment: ' + visual.setting,
    'Camera: ' + visual.camera,
    continuityClause,
    versionTailoringClause(version, mode, wideStage),
  ].join(' ')

  return {
    mode,
    workflowPreset: version,
    prompt,
    performanceDirective,
    lyricsIncluded: canIncludeLyrics && Boolean(sanitizedLyric),
    activeVocalWindows: instrumental || mode === 'vocal_pause' ? '' : activeVocalWindows,
    vocalRestWindows: instrumental ? '' : mode === 'vocal_pause' ? '0.0s–' + fmtSec(input.generationDurationSec) : vocalRestWindows,
    confirmedVocalRestWindows,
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
