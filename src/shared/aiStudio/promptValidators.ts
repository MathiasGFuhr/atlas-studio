import { extractPromptTags, normalizeFlowTagName } from '../flowStudio'
import { auditPromptAtmosphericRealism } from './photographicRealismPolicy'
import type { AiStudioProductionFormat } from './types'

export interface PromptValidationIssue {
  sceneNumber: number
  target: 'flow' | 'ltx' | 'veo' | 'diversity' | 'continuity'
  severity: 'error' | 'warning'
  code: string
  message: string
}

export interface ScenePromptValidationInput {
  sceneNumber: number
  sceneKind: 'vocal_lipsync' | 'broll'
  requiresLipSync: boolean
  /** Modo explícito de performance (permite distinguir performance instrumental em LTX-2.5 de vocal lipsync e B-roll). */
  performanceMode?: 'vocal_lipsync' | 'instrumental_performance' | 'broll'
  observableAction: string
  framing: string
  cameraMotion: string
  lyricExcerpt?: string
  flowPrompt?: string
  ltxPrompt?: string
  veoPrompt?: string
}

const NEGATIVE_PROMPT_PATTERN = /\b(negative\s*prompt|no\s+blur,\s*no\s+deform|--no\s+)/i
const IMPOSSIBLE_CAMERA_PATTERN = /\b(360\s*(degree|orbit|spin)|spinning\s+camera|whip\s*pan\s+360|extreme\s+orbit)\b/i
const IDENTITY_DRIFT_CAMERA_PATTERN =
  /\b(crash\s*zoom|whip\s*zoom|dolly\s*zoom|vertigo\s*effect|rapid\s+(push[-\s]?in|zoom[-\s]?in|dolly\s+in)|aggressive\s+(push[-\s]?in|zoom|close[-\s]?up)|push(?:es|ing)?\s+(?:tight(?:ly)?|deep(?:ly)?|rapidly|aggressively)\s+in(?:to)?\s+(?:an?\s+)?extreme\s+close[-\s]?up|fast\s+zoom\s+in)\b/i
const DISTANT_OR_BACK_FRAMING_PATTERN =
  /\b(wide\s+shot|wide[-\s]?angle\s+full|wide[-\s]?medium|medium[-\s]?wide|medium[-\s]?full|full[-\s]?body|full\s+shot|long\s+shot|extreme\s+wide|establishing\s+shot|distant\s+(?:shot|view|framing)|far\s+(?:shot|away|distance)|from\s+behind|rear\s+view|back\s+view|plano\s+geral|plano\s+aberto|plano\s+inteiro|plano\s+americano\s+aberto|corpo\s+inteiro|de\s+costas|vista\s+traseira|afastamento\s+excessivo|zoom(?:ing)?\s+out|pull(?:s|ing)?\s+(?:far\s+)?back)\b/i
const LIPSYNC_APPROPRIATE_FRAMING_PATTERN =
  /\b(medium\s+close[-\s]?up|medium\s+closeup|mcu|medium\s+shot|waist[-\s]?up|from\s+the\s+waist\s+up|chest[-\s]?up|from\s+the\s+chest\s+up|close[-\s]?up|closeup|head\s+and\s+shoulders|bust\s+shot|plano\s+m[eé]dio|primeiro\s+plano|meio\s+primeiro\s+plano|peito\s+para\s+cima|cintura\s+para\s+cima|close)\b/i
const ARTIFICIAL_AESTHETIC_PATTERN = /\b(hdr\s+glow|hyper[-\s]?saturated|neon\s+bloom|plastic\s+skin|unreal\s+engine)\b/i
const OBSCURED_MOUTH_PATTERN = /\b(extreme\s+profile|back\s+to\s+camera|silhouette\s+only|face\s+hidden|obscured\s+mouth|from\s+behind|back\s+view)\b/i
const SINGING_CUE_IN_NON_VOCAL_PATTERN = /\b(singing\s+into|lip[-\s]?sync|mouthing\s+lyrics|belting\s+the\s+chorus)\b/i

export interface Ltx25CinematicAuditResult {
  score: number
  totalAxes: 7
  passed: boolean
  axes: {
    setting: boolean
    wardrobe: boolean
    lighting: boolean
    vocalExpression: boolean
    bodyMotion: boolean
    cameraAndLensSafety: boolean
    characterSheetIdentity: boolean
  }
  missingAxes: string[]
  hasIdentityDriftCameraRisk: boolean
  /** true quando o prompt de LipSync usa enquadramento distante, corpo inteiro, costas ou afastamento excessivo. */
  hasDistantLipSyncFramingRisk: boolean
}

export interface Ltx25InstrumentalAuditResult {
  score: number
  totalAxes: 7
  passed: boolean
  axes: {
    setting: boolean
    wardrobe: boolean
    lighting: boolean
    instrumentDetails: boolean
    musicianKinematics: boolean
    cameraAndLensSafety: boolean
    musicianIdentity: boolean
  }
  missingAxes: string[]
  hasIdentityDriftCameraRisk: boolean
  hasUnwantedSingingCue: boolean
}

function stripNegatedCameraClauses(text: string): string {
  return String(text ?? '').replace(
    /\b(?:no|without|never|avoiding|forbidding|prohibiting|zero)\s+[^.;]+?(?=[.;]|$)/gi,
    (match) => {
      if (/\b(?:or|nor)\b/i.test(match)) return ' '
      return match.replace(/^[^,]+/, ' ')
    },
  )
}

export function hasIdentityDriftCameraRisk(prompt: string): boolean {
  const positiveText = stripNegatedCameraClauses(prompt)
  return IDENTITY_DRIFT_CAMERA_PATTERN.test(positiveText) || IMPOSSIBLE_CAMERA_PATTERN.test(positiveText)
}

export function hasDistantOrBackLipSyncFraming(text: string): boolean {
  const positiveText = stripNegatedCameraClauses(text)
  return DISTANT_OR_BACK_FRAMING_PATTERN.test(positiveText)
}

export function hasLipSyncAppropriateFraming(text: string): boolean {
  const positiveText = stripNegatedCameraClauses(text)
  return LIPSYNC_APPROPRIATE_FRAMING_PATTERN.test(positiveText)
}

/**
 * Audita se um prompt em inglês para `ComfyUI LTX-2.5` cobre os 7 eixos cinematográficos
 * exigidos pela Direção de Fotografia, respeita a Regra Permanente de Enquadramento LipSync
 * (Medium Close-Up peito para cima, Medium Shot cintura para cima ou Close-Up emocional;
 * sem planos distantes/corpo inteiro/costas) e preserva rigorosamente o CharacterSheet do artista.
 */
export function auditLtx25CinematicPrompt(
  prompt: string,
  characterSheet?: { distinctiveMarks?: string[]; facialIdentityNotes?: string },
): Ltx25CinematicAuditResult {
  const text = String(prompt ?? '').trim()
  const driftRisk = hasIdentityDriftCameraRisk(text)
  const distantFramingRisk = hasDistantOrBackLipSyncFraming(text)

  const setting =
    /\b(porch|room|hall|street|stage|studio|pillar|pillars|door|doors|wall|walls|floor|roof|ceiling|window|interior|exterior|courtyard|plaza|alley|concrete|wood|wooden|brick|tree|trees|sky|background|setting|veranda|threshold|corridor)\b/i.test(
      text,
    )
  const wardrobe =
    /\b(shirt|overshirt|t-shirt|tee|jacket|coat|jeans|trousers|pants|boots|shoes|collar|fabric|cotton|twill|leather|denim|linen|wardrobe|wearing|sweater|sleeve|sleeves|button|pocket)\b/i.test(
      text,
    )
  const lighting =
    /\b(light|lighting|daylight|overcast|sunlight|sconce|sconces|lamp|kelvin|2700k|3200k|5600k|shadow|shadows|highlight|highlights|tungsten|warm|cool|diffused|soft|motivated|key\s+light|rim\s+light|practical|ambient)\b/i.test(
      text,
    )
  const vocalExpression =
    /\b(lip[-\s]?sync|lip\s+synchronization|sing|singing|vocal|mouth|jaw|breath|breathing|micro[-\s]?expression|micro[-\s]?expressions|gaze|eyes|eyebrow|eyebrows|brow|cheek|expression|phrasing|articulation)\b/i.test(
      text,
    )
  const bodyMotion =
    /\b(walk|walking|step|steps|stride|posture|shoulder|shoulders|torso|chest|head|hand|hands|arm|arms|weight|stance|lean|sway|motion|movement|gesture|relaxed|gait|pace)\b/i.test(
      text,
    )
  const hasLensOrCameraSpec =
    /\b(\d{2,3}\s*mm|lens|prime|f\/\d|medium\s+shot|medium\s+close[-\s]?up|close[-\s]?up|waist[-\s]?up|chest[-\s]?up|dolly|tracking|static|tripod|locked|steady|framing|depth\s+of\s+field|camera)\b/i.test(
      text,
    )
  const cameraAndLensSafety = hasLensOrCameraSpec && !driftRisk && !distantFramingRisk

  let characterSheetIdentity =
    /\b(face|facial|identity|hair|beard|stubble|tattoo|cross|neck|mark|unmirrored|anatomical|left\s+side|likeness|features|character\s*sheet)\b/i.test(
      text,
    )
  if (characterSheetIdentity && characterSheet?.distinctiveMarks?.length) {
    const marksBlob = characterSheet.distinctiveMarks.join(' ').toLowerCase()
    if (/tatuag|tattoo|cruz|cross/.test(marksBlob) && !/\b(tattoo|cross|neck)\b/i.test(text)) {
      characterSheetIdentity = false
    }
  }

  const axes = {
    setting,
    wardrobe,
    lighting,
    vocalExpression,
    bodyMotion,
    cameraAndLensSafety,
    characterSheetIdentity,
  }
  const missingAxes = (Object.entries(axes) as Array<[keyof typeof axes, boolean]>)
    .filter(([, ok]) => !ok)
    .map(([k]) => k)
  const score = 7 - missingAxes.length
  return {
    score,
    totalAxes: 7,
    passed: score === 7 && !driftRisk && !distantFramingRisk,
    axes,
    missingAxes,
    hasIdentityDriftCameraRisk: driftRisk,
    hasDistantLipSyncFramingRisk: distantFramingRisk,
  }
}

/**
 * Audita um prompt em inglês de **Performance Instrumental** para `ComfyUI LTX-2.5` nos 7 eixos
 * (cenário, figurino, iluminação, detalhes do instrumento, biomecânica musical de braços/mãos/baquetas/pratos/pedais,
 * segurança de câmera/lente e identidade permanente do músico sem simular canto).
 */
export function auditLtx25InstrumentalPrompt(
  prompt: string,
  options?: { instrumentKeywords?: string[] },
): Ltx25InstrumentalAuditResult {
  const text = String(prompt ?? '').trim()
  const positiveText = stripNegatedCameraClauses(text)
  const driftRisk = hasIdentityDriftCameraRisk(text)
  const hasUnwantedSingingCue = SINGING_CUE_IN_NON_VOCAL_PATTERN.test(positiveText)

  const setting =
    /\b(porch|room|hall|street|stage|studio|pillar|pillars|door|doors|wall|walls|floor|roof|ceiling|window|interior|exterior|courtyard|plaza|concrete|wood|wooden|plaster|rug|background|setting|veranda|threshold)\b/i.test(
      text,
    )
  const wardrobe =
    /\b(shirt|overshirt|t-shirt|tee|jacket|coat|jeans|trousers|pants|boots|shoes|collar|fabric|cotton|twill|leather|denim|linen|wardrobe|wearing|sleeve|sleeves|rolled)\b/i.test(
      text,
    )
  const lighting =
    /\b(light|lighting|daylight|overcast|sunlight|sconce|sconces|lamp|kelvin|2700k|3200k|5600k|shadow|shadows|highlight|highlights|tungsten|warm|cool|diffused|soft|motivated|key\s+light|rim\s+light|practical|ambient|specular|shimmer)\b/i.test(
      text,
    )
  const baseInstrumentMatch =
    /\b(drum\s*kit|drums?|snare|hi[-\s]?hat|cymbal|cymbals|crash|ride|tom|toms|bass\s+drum|kick\s+drum|drumstick|drumsticks|sticks?|pedal|pedals|guitar|acoustic\s+guitar|bass\s+guitar|piano|keyboard|keys|strings|fretboard|violin|cello)\b/i.test(
      text,
    )
  const customInstrumentMatch =
    !options?.instrumentKeywords?.length ||
    options.instrumentKeywords.some((kw) => text.toLowerCase().includes(kw.toLowerCase()))
  const instrumentDetails = baseInstrumentMatch && customInstrumentMatch

  const musicianKinematics =
    /\b(arm|arms|forearm|forearms|wrist|wrists|hand|hands|finger|fingers|strike|strikes|striking|hit|hits|hitting|rebound|sway|swaying|swing|groove|rhythm|rhythmic|tempo|beat|pedal|pedals|ankle|foot|feet|strum|pluck|press)\b/i.test(
      text,
    )
  const hasLensOrCameraSpec =
    /\b(\d{2,3}\s*mm|lens|prime|f\/\d|medium\s+shot|medium\s+close[-\s]?up|three[-\s]?quarter|3\/4|dolly|tracking|static|tripod|locked|steady|framing|depth\s+of\s+field|camera)\b/i.test(
      text,
    )
  const cameraAndLensSafety = hasLensOrCameraSpec && !driftRisk

  const musicianIdentity =
    /\b(drummer|musician|player|face|facial|identity|hair|goatee|beard|mustache|tattoo|tattoos|likeness|features|expression|mouth\s+naturally\s+closed|closed\s+mouth)\b/i.test(
      text,
    )

  const axes = {
    setting,
    wardrobe,
    lighting,
    instrumentDetails,
    musicianKinematics,
    cameraAndLensSafety,
    musicianIdentity,
  }
  const missingAxes = (Object.entries(axes) as Array<[keyof typeof axes, boolean]>)
    .filter(([, ok]) => !ok)
    .map(([k]) => k)
  const score = 7 - missingAxes.length
  return {
    score,
    totalAxes: 7,
    passed: score === 7 && !driftRisk && !hasUnwantedSingingCue,
    axes,
    missingAxes,
    hasIdentityDriftCameraRisk: driftRisk,
    hasUnwantedSingingCue,
  }
}

function tokenizeActionSignature(text: string): Set<string> {
  return new Set(
    String(text ?? '')
      .toLowerCase()
      .replace(/[^a-z0-9à-ÿ\s]/gi, ' ')
      .split(/\s+/)
      .filter((tok) => tok.length >= 4),
  )
}

function jaccardSimilarity(a: Set<string>, b: Set<string>): number {
  if (a.size === 0 && b.size === 0) return 1
  if (a.size === 0 || b.size === 0) return 0
  let inter = 0
  for (const item of a) {
    if (b.has(item)) inter += 1
  }
  return inter / (a.size + b.size - inter)
}

function containsQuotedLyricsInLtx(ltxPrompt: string, lyricExcerpt: string): boolean {
  if (/[""«»]/.test(ltxPrompt) && /\b(sings?|lyrics?|words?|saying)\b/i.test(ltxPrompt)) {
    return true
  }
  const cleanExcerpt = String(lyricExcerpt ?? '')
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()
  if (cleanExcerpt.length < 14) return false
  const words = cleanExcerpt.split(' ').filter((w) => w.length >= 3)
  if (words.length < 4) return false
  const fourGram = words.slice(0, 4).join(' ')
  return ltxPrompt.toLowerCase().includes(fourGram)
}

/**
 * Validador determinístico das regras críticas da Seção 09 (PROMPT_ENGINE.md v2.2.0):
 * - Flow: tags [ref] devem existir e estar vinculadas; sem negative prompt.
 * - ComfyUI LTX-2.5 (padrão definitivo): sem [colchetes], sem transcrever letra/fonemas, boca legível em lipsync,
 *   sem movimentos de câmera agressivos que comprometam identidade/tatuagens do artista e profundidade cinematográfica em inglês.
 * - Veo3: sem negative prompt; proibir canto simulado quando cena não é vocal sincronizada.
 * - Diversidade: exigir mudanças perceptíveis entre cenas vocais consecutivas.
 */
export function validateScenePromptsBatch(input: {
  format: Exclude<AiStudioProductionFormat, 'ai_decides'>
  linkedTagNames: string[]
  scenes: ScenePromptValidationInput[]
}): {
  passed: boolean
  issues: PromptValidationIssue[]
} {
  const issues: PromptValidationIssue[] = []
  const linkedSet = new Set(input.linkedTagNames.map((t) => normalizeFlowTagName(t)).filter(Boolean))

  let prevVocal: ScenePromptValidationInput | null = null

  for (const scene of input.scenes) {
    const flow = (scene.flowPrompt ?? '').trim()
    const ltx = (scene.ltxPrompt ?? '').trim()
    const veo = (scene.veoPrompt ?? '').trim()
    const isInstrumental = scene.performanceMode === 'instrumental_performance'
    const isVocalLipSync = scene.requiresLipSync && !isInstrumental

    // 0. Regra Permanente de Enquadramento para LipSync (framing + frame inicial)
    if (isVocalLipSync && hasDistantOrBackLipSyncFraming(scene.framing)) {
      issues.push({
        sceneNumber: scene.sceneNumber,
        target: 'flow',
        severity: 'error',
        code: 'LIPSYNC_FRAMING_TOO_DISTANT',
        message:
          'Regra Permanente de Enquadramento LipSync violada: priorizar Medium Close-Up (peito para cima), Medium Shot (cintura para cima) ou Close-Up emocional. Evitar planos distantes, corpo inteiro ou costas em cenas de LipSync (reservar planos gerais para cenas complementares).',
      })
    }

    // 1. Flow checks
    if (flow) {
      if (NEGATIVE_PROMPT_PATTERN.test(flow)) {
        issues.push({
          sceneNumber: scene.sceneNumber,
          target: 'flow',
          severity: 'error',
          code: 'FLOW_NEGATIVE_PROMPT_FORBIDDEN',
          message: 'Prompts do Google Flow não devem conter bloco de negative prompt.',
        })
      }
      const tagsInPrompt = extractPromptTags(flow)
      for (const tag of tagsInPrompt) {
        if (linkedSet.size > 0 && !linkedSet.has(tag)) {
          issues.push({
            sceneNumber: scene.sceneNumber,
            target: 'flow',
            severity: 'error',
            code: 'FLOW_UNLINKED_REFERENCE_TAG',
            message: `A tag [${tag}] foi usada no prompt do Flow, mas não está vinculada às referências aprovadas do projeto.`,
          })
        }
      }
      const flowAtmosAudit = auditPromptAtmosphericRealism({
        prompt: flow,
        target: 'image',
        artisticContext: scene.observableAction,
      })
      for (const aIssue of flowAtmosAudit.issues) {
        if (aIssue.code === 'UNSUPPORTED_NEGATIVE_PROMPT_SYNTAX') continue
        issues.push({
          sceneNumber: scene.sceneNumber,
          target: 'flow',
          severity: aIssue.severity,
          code: `FLOW_${aIssue.code}`,
          message: aIssue.message,
        })
      }
      if (isVocalLipSync) {
        if (hasDistantOrBackLipSyncFraming(flow)) {
          issues.push({
            sceneNumber: scene.sceneNumber,
            target: 'flow',
            severity: 'error',
            code: 'FLOW_INITIAL_FRAME_TOO_DISTANT_FOR_LIPSYNC',
            message:
              'Frame inicial (Google Flow) de cena de LipSync está distante/corpo inteiro/de costas. O frame inicial já deve nascer em Medium Close-Up (peito para cima), Medium Shot (cintura para cima) ou Close-Up emocional.',
          })
        }
        if (OBSCURED_MOUTH_PATTERN.test(stripNegatedCameraClauses(flow))) {
          issues.push({
            sceneNumber: scene.sceneNumber,
            target: 'flow',
            severity: 'error',
            code: 'FLOW_INITIAL_FRAME_MOUTH_OBSCURED',
            message:
              'Frame inicial (Google Flow) de cena de LipSync não mantém rosto e boca claramente visíveis.',
          })
        }
        if (!hasLipSyncAppropriateFraming(flow)) {
          issues.push({
            sceneNumber: scene.sceneNumber,
            target: 'flow',
            severity: 'warning',
            code: 'FLOW_INITIAL_FRAME_MISSING_LIPSYNC_FRAMING',
            message:
              'Declare explicitamente no prompt do frame inicial (Google Flow) o enquadramento de LipSync (Medium Close-Up chest up, Medium Shot waist up ou Close-Up emocional).',
          })
        }
      }
      if (
        input.format === 'live_show' &&
        scene.sceneKind === 'vocal_lipsync' &&
        !isInstrumental &&
        linkedSet.has('banda') &&
        !tagsInPrompt.includes('banda')
      ) {
        issues.push({
          sceneNumber: scene.sceneNumber,
          target: 'flow',
          severity: 'warning',
          code: 'SHOW_VOCAL_MISSING_BAND_REF',
          message: 'Em formato Show ao Vivo, cenas vocais no palco normalmente preservam [banda] ao fundo.',
        })
      }
    }

    // 2. ComfyUI LTX-2.5 checks (vocal LipSync e performance instrumental)
    if (scene.sceneKind === 'vocal_lipsync' || isInstrumental || ltx) {
      if (!ltx) {
        issues.push({
          sceneNumber: scene.sceneNumber,
          target: 'ltx',
          severity: 'error',
          code: isInstrumental ? 'LTX_INSTRUMENTAL_PROMPT_EMPTY' : 'LTX_PROMPT_EMPTY',
          message: isInstrumental
            ? 'Cena de performance instrumental exige prompt cinematográfico em inglês para o ComfyUI LTX-2.5.'
            : 'Cena vocal de LipSync exige prompt cinematográfico em inglês para o ComfyUI LTX-2.5.',
        })
      } else {
        if (/\[[^\]]+\]/.test(ltx)) {
          issues.push({
            sceneNumber: scene.sceneNumber,
            target: 'ltx',
            severity: 'error',
            code: 'LTX_BRACKETS_FORBIDDEN',
            message: 'Prompts do ComfyUI LTX-2.5 não podem conter tags entre colchetes ([cantor], [cenario], etc.).',
          })
        }
        if (NEGATIVE_PROMPT_PATTERN.test(ltx)) {
          issues.push({
            sceneNumber: scene.sceneNumber,
            target: 'ltx',
            severity: 'error',
            code: 'LTX_NEGATIVE_PROMPT_FORBIDDEN',
            message: 'Prompts do ComfyUI LTX-2.5 não devem conter bloco de negative prompt.',
          })
        }
        if (containsQuotedLyricsInLtx(ltx, scene.lyricExcerpt ?? '')) {
          issues.push({
            sceneNumber: scene.sceneNumber,
            target: 'ltx',
            severity: 'error',
            code: 'LTX_LYRIC_TRANSCRIPTION_FORBIDDEN',
            message: 'Não transcreva a letra, sílabas ou fonemas no prompt LTX-2.5; o áudio do corte já condiciona o lipsync.',
          })
        }
        if (isVocalLipSync && OBSCURED_MOUTH_PATTERN.test(stripNegatedCameraClauses(ltx))) {
          issues.push({
            sceneNumber: scene.sceneNumber,
            target: 'ltx',
            severity: 'error',
            code: 'LTX_MOUTH_NOT_READABLE',
            message: 'Cena com LipSync exige rosto e boca visíveis (evitar perfil extremo, silhueta ou costas).',
          })
        }
        if (isVocalLipSync && hasDistantOrBackLipSyncFraming(ltx)) {
          issues.push({
            sceneNumber: scene.sceneNumber,
            target: 'ltx',
            severity: 'error',
            code: 'LTX_LIPSYNC_FRAMING_TOO_DISTANT',
            message:
              'Prompt LTX-2.5 de cena de LipSync solicita enquadramento distante, corpo inteiro, costas ou afastamento excessivo. Mantenha Medium Close-Up (peito para cima), Medium Shot (cintura para cima) ou Close-Up emocional com rosto e boca legíveis.',
          })
        }
        if (ARTIFICIAL_AESTHETIC_PATTERN.test(ltx)) {
          issues.push({
            sceneNumber: scene.sceneNumber,
            target: 'ltx',
            severity: 'warning',
            code: 'LTX_ARTIFICIAL_AESTHETIC',
            message: 'Evite termos artificiais (HDR glow, plastic skin, neon bloom); preserve pele e luz naturais.',
          })
        }
        if (IMPOSSIBLE_CAMERA_PATTERN.test(stripNegatedCameraClauses(ltx))) {
          issues.push({
            sceneNumber: scene.sceneNumber,
            target: 'ltx',
            severity: 'error',
            code: 'LTX_IMPOSSIBLE_CAMERA',
            message: 'Movimento de câmera fisicamente implausível para um take curto de LipSync/performance (ex.: órbita 360).',
          })
        }
        if (
          (isVocalLipSync || isInstrumental) &&
          (IDENTITY_DRIFT_CAMERA_PATTERN.test(stripNegatedCameraClauses(ltx)) ||
            IDENTITY_DRIFT_CAMERA_PATTERN.test(stripNegatedCameraClauses(scene.cameraMotion)))
        ) {
          issues.push({
            sceneNumber: scene.sceneNumber,
            target: 'ltx',
            severity: 'error',
            code: 'LTX25_IDENTITY_DRIFT_CAMERA_RISK',
            message:
              'Movimento de câmera agressivo (zoom/push-in brusco ou aproximação extrema) compromete a identidade facial e tatuagens no LTX-2.5; mantenha distância óptica constante.',
          })
        }
        if (isInstrumental) {
          const instAudit = auditLtx25InstrumentalPrompt(ltx)
          if (instAudit.hasUnwantedSingingCue) {
            issues.push({
              sceneNumber: scene.sceneNumber,
              target: 'ltx',
              severity: 'error',
              code: 'LTX25_INSTRUMENTAL_SINGING_FORBIDDEN',
              message:
                'Performance instrumental pura não deve instruir o músico a cantar/fazer lipsync vocal; manter boca naturalmente fechada.',
            })
          }
          if (ltx.length < 120 || instAudit.score < 5) {
            issues.push({
              sceneNumber: scene.sceneNumber,
              target: 'ltx',
              severity: 'warning',
              code: 'LTX25_INSTRUMENTAL_DEPTH_LOW',
              message: `Prompt instrumental LTX-2.5 com profundidade cinematográfica reduzida (${instAudit.score}/7 eixos; faltando: ${instAudit.missingAxes.join(', ') || 'detalhamento'}). Detalhe cenário, figurino, iluminação, instrumento, biomecânica (braços/mãos/baquetas/pratos/pedais), câmera/lente e identidade do músico.`,
            })
          }
        } else if (isVocalLipSync) {
          const audit = auditLtx25CinematicPrompt(ltx)
          if (ltx.length < 120 || audit.score < 5) {
            issues.push({
              sceneNumber: scene.sceneNumber,
              target: 'ltx',
              severity: 'warning',
              code: 'LTX25_PROMPT_CINEMATIC_DEPTH_LOW',
              message: `Prompt LTX-2.5 com profundidade cinematográfica reduzida (${audit.score}/7 eixos; faltando: ${audit.missingAxes.join(', ') || 'detalhamento'}). Detalhe cenário, figurino, iluminação, expressão vocal, corpo, câmera/lente e CharacterSheet.`,
            })
          }
        }
      }
    }

    // 3. Veo3 B-roll checks (e proibição absoluta de Veo3 em performances instrumentais)
    if (isInstrumental && veo) {
      issues.push({
        sceneNumber: scene.sceneNumber,
        target: 'veo',
        severity: 'error',
        code: 'VEO_INSTRUMENTAL_PERFORMANCE_FORBIDDEN',
        message:
          'Proibido utilizar Veo 3 para performances instrumentais; toda execução dos músicos da banda deve usar exclusivamente ComfyUI LTX-2.5.',
      })
    }
    if (scene.sceneKind === 'broll' && !isInstrumental && veo) {
      if (NEGATIVE_PROMPT_PATTERN.test(veo)) {
        issues.push({
          sceneNumber: scene.sceneNumber,
          target: 'veo',
          severity: 'error',
          code: 'VEO_NEGATIVE_PROMPT_FORBIDDEN',
          message: 'Prompts do Veo3 não devem conter bloco de negative prompt.',
        })
      }
      if (!scene.requiresLipSync && SINGING_CUE_IN_NON_VOCAL_PATTERN.test(veo)) {
        issues.push({
          sceneNumber: scene.sceneNumber,
          target: 'veo',
          severity: 'error',
          code: 'VEO_BROLL_SINGING_FORBIDDEN',
          message: 'B-roll sem sincronismo vocal não deve instruir o cantor a cantar/vocalizar (evita dessincronia labial).',
        })
      }
      const veoAtmosAudit = auditPromptAtmosphericRealism({
        prompt: veo,
        target: 'veo3',
        artisticContext: scene.observableAction,
      })
      for (const aIssue of veoAtmosAudit.issues) {
        if (aIssue.code === 'UNSUPPORTED_NEGATIVE_PROMPT_SYNTAX') continue
        issues.push({
          sceneNumber: scene.sceneNumber,
          target: 'veo',
          severity: aIssue.severity,
          code: `VEO_${aIssue.code}`,
          message: aIssue.message,
        })
      }
    }

    // 4. Consecutive vocal diversity check (requires perceptible changes across action, framing, camera)
    if (scene.sceneKind === 'vocal_lipsync') {
      if (prevVocal) {
        let changedDimensions = 0
        const actionSim = jaccardSimilarity(
          tokenizeActionSignature(prevVocal.observableAction),
          tokenizeActionSignature(scene.observableAction),
        )
        if (actionSim < 0.65) changedDimensions += 1
        if (prevVocal.framing.trim().toLowerCase() !== scene.framing.trim().toLowerCase()) {
          changedDimensions += 1
        }
        if (prevVocal.cameraMotion.trim().toLowerCase() !== scene.cameraMotion.trim().toLowerCase()) {
          changedDimensions += 1
        }
        if (changedDimensions === 0) {
          issues.push({
            sceneNumber: scene.sceneNumber,
            target: 'diversity',
            severity: 'warning',
            code: 'CONSECUTIVE_VOCAL_REPETITION',
            message: `Cena vocal ${scene.sceneNumber} repete mesma ação, enquadramento e câmera da cena vocal ${prevVocal.sceneNumber}. Varie pelo menos ação, óptica ou movimento.`,
          })
        }
      }
      prevVocal = scene
    }
  }

  return {
    passed: !issues.some((i) => i.severity === 'error'),
    issues,
  }
}
