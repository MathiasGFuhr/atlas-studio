import { extractPromptTags, normalizeFlowTagName } from '../flowStudio'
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
const ARTIFICIAL_AESTHETIC_PATTERN = /\b(hdr\s+glow|hyper[-\s]?saturated|neon\s+bloom|plastic\s+skin|unreal\s+engine)\b/i
const OBSCURED_MOUTH_PATTERN = /\b(extreme\s+profile|back\s+to\s+camera|silhouette\s+only|face\s+hidden|obscured\s+mouth)\b/i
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
}

function stripNegatedCameraClauses(text: string): string {
  return String(text ?? '').replace(
    /\b(?:no|without|never|avoiding|forbidding|prohibiting|zero)\s+[^,.;]+/gi,
    ' ',
  )
}

export function hasIdentityDriftCameraRisk(prompt: string): boolean {
  const positiveText = stripNegatedCameraClauses(prompt)
  return IDENTITY_DRIFT_CAMERA_PATTERN.test(positiveText) || IMPOSSIBLE_CAMERA_PATTERN.test(positiveText)
}

/**
 * Audita se um prompt em inglês para `ComfyUI LTX-2.5` cobre os 7 eixos cinematográficos
 * exigidos pela Direção de Fotografia e preserva rigorosamente o CharacterSheet do artista
 * (rosto, cabelo, barba e tatuagens/marcas sem distorção por zoom/push-in agressivo).
 */
export function auditLtx25CinematicPrompt(
  prompt: string,
  characterSheet?: { distinctiveMarks?: string[]; facialIdentityNotes?: string },
): Ltx25CinematicAuditResult {
  const text = String(prompt ?? '').trim()
  const driftRisk = hasIdentityDriftCameraRisk(text)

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
    /\b(\d{2,3}\s*mm|lens|prime|f\/\d|medium\s+shot|medium[-\s]?full|medium\s+close[-\s]?up|full\s+shot|wide\s+shot|dolly|tracking|static|tripod|locked|steady|framing|depth\s+of\s+field|camera)\b/i.test(
      text,
    )
  const cameraAndLensSafety = hasLensOrCameraSpec && !driftRisk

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
    passed: score === 7 && !driftRisk,
    axes,
    missingAxes,
    hasIdentityDriftCameraRisk: driftRisk,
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
      if (
        input.format === 'live_show' &&
        scene.sceneKind === 'vocal_lipsync' &&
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

    // 2. ComfyUI LTX-2.5 checks
    if (scene.sceneKind === 'vocal_lipsync' || ltx) {
      if (!ltx) {
        issues.push({
          sceneNumber: scene.sceneNumber,
          target: 'ltx',
          severity: 'error',
          code: 'LTX_PROMPT_EMPTY',
          message: 'Cena vocal de LipSync exige prompt cinematográfico em inglês para o ComfyUI LTX-2.5.',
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
        if (containsQuotedLyricsInLtx(ltx, scene.lyricExcerpt ?? '')) {
          issues.push({
            sceneNumber: scene.sceneNumber,
            target: 'ltx',
            severity: 'error',
            code: 'LTX_LYRIC_TRANSCRIPTION_FORBIDDEN',
            message: 'Não transcreva a letra, sílabas ou fonemas no prompt LTX-2.5; o áudio do corte já condiciona o lipsync.',
          })
        }
        if (scene.requiresLipSync && OBSCURED_MOUTH_PATTERN.test(ltx)) {
          issues.push({
            sceneNumber: scene.sceneNumber,
            target: 'ltx',
            severity: 'error',
            code: 'LTX_MOUTH_NOT_READABLE',
            message: 'Cena com LipSync exige rosto e boca visíveis (evitar perfil extremo, silhueta ou costas).',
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
            message: 'Movimento de câmera fisicamente implausível para um take curto de LipSync (ex.: órbita 360).',
          })
        }
        if (scene.requiresLipSync && IDENTITY_DRIFT_CAMERA_PATTERN.test(stripNegatedCameraClauses(ltx))) {
          issues.push({
            sceneNumber: scene.sceneNumber,
            target: 'ltx',
            severity: 'error',
            code: 'LTX25_IDENTITY_DRIFT_CAMERA_RISK',
            message:
              'Movimento de câmera agressivo (zoom/push-in brusco ou aproximação extrema) compromete a identidade facial e tatuagens no LTX-2.5; mantenha distância óptica constante.',
          })
        }
        if (scene.requiresLipSync) {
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

    // 3. Veo3 B-roll checks
    if (scene.sceneKind === 'broll' && veo) {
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
