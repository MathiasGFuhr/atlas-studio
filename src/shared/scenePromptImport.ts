import { parseNumberedSceneTexts } from './songLyrics'

export type ImportedScenePrompt = { number: number; text: string }

export type ScenePromptImportMode = 'auto' | 'blank_lines' | 'numbered' | 'direction'

export type DetectedScenePromptFormat = 'direction' | 'numbered' | 'blank_lines' | 'none'

export type ScenePromptImportInspection = {
  format: DetectedScenePromptFormat
  entries: ImportedScenePrompt[]
}

/**
 * Cabeçalho de cena/corte, com ou sem markdown:
 * CENA 01 | 1- CENA 01 | CORTE 08 | SCENE 3 | CUT 12 | ## Corte #04 | **CENA 01**
 */
const SCENE_HEADER_CORE = '(?:CENA|CORTE|SCENE|CUT)'
const SCENE_HEADER_PREFIX = '(?:#{1,6}\\s*)?(?:\\d+\\s*[-.)]\\s*)?'
const SCENE_HEADER_LINE = new RegExp(
  `^${SCENE_HEADER_PREFIX}(?:\\*{1,2}|_{1,2})?${SCENE_HEADER_CORE}(?:\\*{1,2}|_{1,2})?\\s*#?\\s*(\\d+)\\b`,
  'im',
)
const SCENE_HEADER_GLOBAL = new RegExp(
  `^${SCENE_HEADER_PREFIX}(?:\\*{1,2}|_{1,2})?${SCENE_HEADER_CORE}(?:\\*{1,2}|_{1,2})?\\s*#?\\s*(\\d+)\\b`,
  'gim',
)

const SECTION_PREFIX = String.raw`(?:#{1,6}\s*)?(?:\*{1,2}|_{1,2})?`

/** ComfyUI / Comfy UI, opcionalmente numerado (2. COMFYUI — …). */
const COMFY_MARKER = new RegExp(
  String.raw`(?:^|\n)\s*${SECTION_PREFIX}(?:\d+\.\s*)?COMFY\s*UI\b`,
  'i',
)

/** Bloco LTX direto quando o documento não escreve COMFYUI (ex.: 2. LTX-2.3 — ANIMAÇÃO). */
const LTX_MARKER = new RegExp(
  String.raw`(?:^|\n)\s*${SECTION_PREFIX}(?:\d+\.\s*)?LTX(?:\s*[-._]?\s*\d+(?:\.\d+)?)?\b`,
  'i',
)

/**
 * Animação de banda/instrumental quando o corte não tem bloco ComfyUI.
 * Veo, Kling e Runway continuam só delimitando um bloco Comfy já encontrado.
 */
const FALLBACK_ANIMATION_MARKER = new RegExp(
  String.raw`(?:^|\n)\s*${SECTION_PREFIX}(?:\d+\.\s*)?(?:VEO(?:\s*\d+(?:\.\d+)?)?|KLING|RUNWAY)\b`,
  'i',
)

/** Documento de direção para o LipSync: cena/corte mais Comfy, LTX ou Veo/Kling/Runway. */
const LIPSYNC_DIRECTION_MARKER = new RegExp(
  String.raw`(?:^|\n)\s*${SECTION_PREFIX}(?:\d+\.\s*)?(?:COMFY\s*UI|LTX(?:\s*[-._]?\s*\d+(?:\.\d+)?)?|VEO(?:\s*\d+(?:\.\d+)?)?|KLING|RUNWAY)\b`,
  'i',
)

/**
 * FLOW — IMAGEM / FLOW - IMAGE / Google Flow / 1. FLOW — …
 * `\bFLOW\b` sozinho também vale (documentos sem o sufixo IMAGEM).
 */
const FLOW_MARKER = new RegExp(
  String.raw`(?:^|\n)\s*${SECTION_PREFIX}(?:\d+\.\s*)?(?:GOOGLE\s+)?FLOW(?:\s*[—–\-:]\s*(?:IMAGEM|IMAGE|PHOTO|FOTO))?\b`,
  'i',
)

/**
 * Próxima seção depois do bloco atual (outro motor, próximo corte, separador).
 * VEO / KLING / RUNWAY delimitam o bloco atual. No LipSync eles só entram
 * quando o corte não tem ComfyUI (banda e instrumental). No Flow ficam de fora.
 */
const NEXT_SECTION = new RegExp(
  [
    String.raw`(?:^|\n)\s*${SECTION_PREFIX}(?:\d+\.\s*)?(?:COMFY\s*UI|LTX(?:\s*[-._]?\s*\d+(?:\.\d+)?)?|(?:GOOGLE\s+)?FLOW|VEO(?:\s*\d+(?:\.\d+)?)?|KLING|RUNWAY)\b`,
    String.raw`^(?:={3,}|#{2,})\s*$`,
    String.raw`^${SCENE_HEADER_PREFIX}(?:\*{1,2}|_{1,2})?${SCENE_HEADER_CORE}(?:\*{1,2}|_{1,2})?\s*#?\s*\d+\b`,
  ].join('|'),
  'im',
)

const FENCE = /```(?:[\w-]*)?\s*\n([\s\S]*?)```/
const LEADING_FENCE = /^\s*```(?:[\w-]*)?\s*\n([\s\S]*?)```/

const SEGMENT_END = String.raw`(?=$|\s*(?:[—–|:/()]|\s-\s))`

const SUBTITLE_MODEL_SEGMENT = new RegExp(
  String.raw`^(?:LTX(?:\s*[-._]?\s*\d+(?:\.\d+)?)?|WAN(?:\s*[-._]?\s*\d+(?:\.\d+)?)?|NANO\s*BANANA(?:\s+PRO)?|IMAGEN(?:\s*\d+)?|COMFY\s*UI|(?:GOOGLE\s+)?FLOW|VEO(?:\s*\d+(?:\.\d+)?)?|KLING(?:\s*\d+(?:\.\d+)?)?|RUNWAY(?:\s*GEN[-\s]?\d+)?|IA2V|I2V|T2V)${SEGMENT_END}`,
  'i',
)

const SUBTITLE_TOPIC_WORDS = String.raw`(?:IMAGEM|IMAGE|PHOTO|FOTO|ANIMA[CÇ][AÃ]O|LIP\s*SYNC|SINCRONIZA(?:[CÇ][AÃ]O)?|INSTRUMENTAL|V[IÍ]DEO|VIDEO|PROMPT)`
const SUBTITLE_TOPIC_CONT = String.raw`(?:DA\s+MESMA\s+IMAGEM|MESMA\s+IMAGEM|DA\s+CENA|INICIAL|DO\s+MESMO\s+ENQUADRAMENTO|E\s+LIP\s*SYNC|E\s+SINCRONIZA[CÇ][AÃ]O(?:\s+PELO\s+[AÁ]UDIO)?|PELO\s+[AÁ]UDIO|SEM\s+CANTO|COM\s+[AÁ]UDIO|SEM\s+[AÁ]UDIO|INSTRUMENTAL|CANTADA|FALADA|COMFY\s*UI|DE\s+LIP\s*SYNC|FLOW|DE\s+ANIMA[CÇ][AÃ]O|DE\s+IMAGEM)`

const SUBTITLE_TOPIC_SEGMENT = new RegExp(
  String.raw`^${SUBTITLE_TOPIC_WORDS}(?:\s+${SUBTITLE_TOPIC_CONT})*${SEGMENT_END}`,
  'i',
)

export function looksLikeDirectionDoc(source: string): boolean {
  const text = source.replace(/\r\n/g, '\n')
  return SCENE_HEADER_LINE.test(text) && LIPSYNC_DIRECTION_MARKER.test(text)
}

export function looksLikeFlowDirectionDoc(source: string): boolean {
  const text = source.replace(/\r\n/g, '\n')
  return SCENE_HEADER_LINE.test(text) && FLOW_MARKER.test(text)
}

function sceneStarts(text: string): Array<{ number: number; index: number }> {
  const starts: Array<{ number: number; index: number }> = []
  for (const match of text.matchAll(SCENE_HEADER_GLOBAL)) {
    if (match.index == null) continue
    const number = Number(match[1])
    if (!Number.isInteger(number) || number < 1) continue
    starts.push({ number, index: match.index })
  }
  return starts
}

function stripSubtitleSegments(input: string, allowAllCapsTail: boolean): string {
  let rest = input.replace(/^[\s*_—–\-|:]+/, '').trim()
  let strippedAny = false

  while (rest) {
    if (rest.startsWith('(') || rest.startsWith('[')) {
      const closeChar = rest.startsWith('(') ? ')' : ']'
      const closeIdx = rest.indexOf(closeChar)
      if (closeIdx > 0 && stripSubtitleSegments(rest.slice(1, closeIdx), true) === '') {
        rest = rest.slice(closeIdx + 1).replace(/^[\s*_—–\-|:]+/, '').trim()
        strippedAny = true
        continue
      }
    }

    const modelMatch = SUBTITLE_MODEL_SEGMENT.exec(rest)
    if (modelMatch) {
      rest = rest.slice(modelMatch[0].length).replace(/^[\s*_—–\-|:]+/, '').trim()
      strippedAny = true
      continue
    }

    const topicMatch = SUBTITLE_TOPIC_SEGMENT.exec(rest)
    if (topicMatch) {
      rest = rest.slice(topicMatch[0].length).replace(/^[\s*_—–\-|:]+/, '').trim()
      strippedAny = true
      continue
    }

    if (allowAllCapsTail || strippedAny) {
      const sepIdx = rest.search(/(?:[—–|:/]|\s-\s)/)
      const segment = (sepIdx < 0 ? rest : rest.slice(0, sepIdx)).replace(/[\s*_]+$/g, '').trim()
      if (segment && /[A-ZÀ-Ú]/.test(segment) && !/[a-zà-ú]/.test(segment)) {
        rest = (sepIdx < 0 ? '' : rest.slice(sepIdx)).replace(/^[\s*_—–\-|:]+/, '').trim()
        strippedAny = true
        continue
      }
    }

    break
  }

  return rest.trim()
}

function stripTitleSuffix(titleRest: string): string {
  return stripSubtitleSegments(titleRest, true)
}

/** Remove subtítulos decorativos no topo de um bloco de prompt (ex.: `LTX-2.3 — ANIMAÇÃO DA MESMA IMAGEM`). */
export function stripLeadingSubtitleLines(source: string): string {
  const lines = source.replace(/\r\n/g, '\n').split('\n')
  while (lines.length > 0) {
    const trimmed = lines[0]?.trim() ?? ''
    if (!trimmed || /^[-_=*•:\s]+$/.test(trimmed)) {
      lines.shift()
      continue
    }
    const candidate = trimmed.replace(/^(?:#{1,6}\s*|[-*•]\s+)/, '').trim()
    const stripped = stripSubtitleSegments(candidate, false)
    if (!stripped) {
      lines.shift()
      continue
    }
    if (stripped !== candidate) {
      lines[0] = stripped
    }
    break
  }
  return lines.join('\n').trim()
}

/**
 * Texto do bloco após o marcador: fence Markdown ou corpo até a próxima seção.
 *
 * O marcador pode capturar o `\n` anterior (`(?:^|\n)`). Por isso avançamos
 * pelo fim do match da keyword e só então tratamos o restante da linha-título.
 */
function contentAfterMarker(sceneBlock: string, marker: RegExp): string {
  const match = marker.exec(sceneBlock)
  if (!match || match.index == null) return ''

  const afterKeyword = sceneBlock.slice(match.index + match[0].length)
  const titleNl = afterKeyword.indexOf('\n')
  const titleRest = (titleNl < 0 ? afterKeyword : afterKeyword.slice(0, titleNl)).trim()

  if (/^```/.test(titleRest)) {
    const fence = afterKeyword.match(FENCE)
    return fence?.[1]?.replace(/\r\n/g, '\n').trim() ?? ''
  }

  const inlinePrompt = stripTitleSuffix(titleRest)
  const body = titleNl < 0 ? '' : stripLeadingSubtitleLines(afterKeyword.slice(titleNl + 1))
  if (!inlinePrompt && !body) return ''

  const fenceAtStart = body.match(LEADING_FENCE)
  if (fenceAtStart?.[1]?.trim()) {
    const fenced = fenceAtStart[1].replace(/\r\n/g, '\n').trim()
    return inlinePrompt ? `${inlinePrompt}\n${fenced}` : fenced
  }

  const end = body.search(NEXT_SECTION)
  const sectionBody = (end < 0 ? body : body.slice(0, end)).trim()
  const fenceInSection = sectionBody.match(FENCE)
  if (fenceInSection?.[1]?.trim()) {
    const fenced = fenceInSection[1].replace(/\r\n/g, '\n').trim()
    return inlinePrompt ? `${inlinePrompt}\n${fenced}` : fenced
  }

  if (inlinePrompt && sectionBody) return `${inlinePrompt}\n${sectionBody}`
  return inlinePrompt || sectionBody
}

function extractPromptsFromDirectionDoc(
  source: string,
  markers: RegExp[],
): ImportedScenePrompt[] {
  const text = source.replace(/\r\n/g, '\n')
  const starts = sceneStarts(text)
  const byNumber = new Map<number, string>()
  starts.forEach((entry, i) => {
    const end = starts[i + 1]?.index ?? text.length
    const block = text.slice(entry.index, end)
    let prompt = ''
    for (const marker of markers) {
      prompt = contentAfterMarker(block, marker)
      if (prompt) break
    }
    if (prompt) byNumber.set(entry.number, prompt)
  })
  return [...byNumber.entries()]
    .sort((left, right) => left[0] - right[0])
    .map(([number, promptText]) => ({ number, text: promptText }))
}

/** Recorta só os prompts ComfyUI de um documento de direção por cena/corte. */
export function extractComfyPromptsFromDirectionDoc(source: string): ImportedScenePrompt[] {
  return extractPromptsFromDirectionDoc(source, [COMFY_MARKER, LTX_MARKER])
}

/** Recorta só os prompts FLOW — IMAGEM de um documento de direção por cena/corte. */
export function extractFlowPromptsFromDirectionDoc(source: string): ImportedScenePrompt[] {
  return extractPromptsFromDirectionDoc(source, [FLOW_MARKER])
}

const NUMBERED_LINE_WITH_SPACE = /^\d+\s*[-.)](?:\s|$)/
const NUMBERED_LINE_COMPACT = /^(\d+)\s*[-.)](?!\d)/
const EMPTY_NUMBERED_PLACEHOLDER = /^\d+\s*[-.)]\s*$/
const OUTER_FENCE = /^```(?:[\w-]*)?\s*\n([\s\S]*?)\n?\s*```$/

/**
 * Detecta se o texto usa marcação numerada (`1- ...`, `2. ...`, `3) ...`, inclusive slots vazios `1-`),
 * evitando confundir palavras hifenizadas em inglês (`3-piece band`, `1-take`) ou decimais (`2.3`)
 * com numeração de cenas.
 */
export function looksLikeNumberedSceneList(source: string): boolean {
  const lines = source.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n').split('\n')
  const compactNumbers = new Set<number>()
  for (const rawLine of lines) {
    const line = rawLine.trimStart()
    if (!line) continue
    if (NUMBERED_LINE_WITH_SPACE.test(rawLine)) return true
    const compact = NUMBERED_LINE_COMPACT.exec(rawLine)
    if (compact?.[1]) {
      const n = Number(compact[1])
      if (Number.isInteger(n) && n >= 1) compactNumbers.add(n)
    }
  }
  return compactNumbers.size >= 2
}

function splitBlocksByBlankLine(source: string): string[] {
  const lines = source.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n').split('\n')
  const blocks: string[] = []
  let current: string[] = []
  let inFence = false

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i] ?? ''
    const trimmed = line.trim()
    if (/^```/.test(trimmed)) {
      if (inFence) {
        inFence = false
      } else if (lines.slice(i + 1).some((next) => /^```/.test(next.trim()))) {
        inFence = true
      }
      current.push(line)
      continue
    }
    if (!inFence && !trimmed) {
      if (current.length > 0) {
        blocks.push(current.join('\n'))
        current = []
      }
      continue
    }
    current.push(line)
  }
  if (current.length > 0) blocks.push(current.join('\n'))
  return blocks
}

function cleanBlankLinePromptBlock(rawBlock: string): string {
  let block = rawBlock.trim()
  if (!block) return ''
  const fenced = block.match(OUTER_FENCE)
  if (fenced?.[1] != null) {
    block = fenced[1].trim()
  }
  if (!block || EMPTY_NUMBERED_PLACEHOLDER.test(block)) return ''
  return stripLeadingSubtitleLines(block)
}

/**
 * Lê prompts separados por uma ou mais linhas em branco na ordem da fila (`1..N`).
 */
export function parseBlankLineScenePrompts(source: string): ImportedScenePrompt[] {
  return splitBlocksByBlankLine(source)
    .map(cleanBlankLinePromptBlock)
    .filter(Boolean)
    .map((text, index) => ({ number: index + 1, text }))
}

function parseNumberedPromptsClean(source: string): ImportedScenePrompt[] {
  return parseNumberedSceneTexts(source)
    .map((entry) => ({ number: entry.number, text: stripLeadingSubtitleLines(entry.text) }))
    .filter((entry) => Boolean(entry.text))
}

/**
 * Inspeciona e extrai prompts de cenas suportando:
 * - Documento de direção (`CENA / CORTE` + `ComfyUI / LTX / Veo / Kling / Runway`)
 * - Lista numerada (`1- ...`, `2- ...`)
 * - Prompts separados por linha em branco (`1..N` na ordem da fila)
 */
export function inspectScenePromptsForImport(
  source: string,
  mode: ScenePromptImportMode = 'auto',
): ScenePromptImportInspection {
  const normalized = source.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n')
  if (!normalized.trim()) return { format: 'none', entries: [] }

  if (mode === 'direction') {
    const entries = extractPromptsFromDirectionDoc(normalized, [
      COMFY_MARKER,
      LTX_MARKER,
      FALLBACK_ANIMATION_MARKER,
    ])
    return { format: entries.length > 0 ? 'direction' : 'none', entries }
  }

  if (mode === 'numbered') {
    const entries = parseNumberedPromptsClean(normalized)
    return { format: entries.length > 0 ? 'numbered' : 'none', entries }
  }

  if (mode === 'blank_lines') {
    const entries = parseBlankLineScenePrompts(normalized)
    return { format: entries.length > 0 ? 'blank_lines' : 'none', entries }
  }

  if (looksLikeDirectionDoc(normalized)) {
    const entries = extractPromptsFromDirectionDoc(normalized, [
      COMFY_MARKER,
      LTX_MARKER,
      FALLBACK_ANIMATION_MARKER,
    ])
    return { format: entries.length > 0 ? 'direction' : 'none', entries }
  }

  // Documento exclusivo de Flow (sem Comfy/LTX/Veo): mantém Flow fora do LipSync.
  if (looksLikeFlowDirectionDoc(normalized)) {
    return { format: 'none', entries: [] }
  }

  if (looksLikeNumberedSceneList(normalized)) {
    const entries = parseNumberedPromptsClean(normalized)
    return { format: entries.length > 0 ? 'numbered' : 'none', entries }
  }

  const entries = parseBlankLineScenePrompts(normalized)
  return { format: entries.length > 0 ? 'blank_lines' : 'none', entries }
}

/**
 * Lista `1- prompt`, prompts separados por linha em branco ou documento de direção.
 * ComfyUI tem prioridade. Corte sem Comfy (banda/instrumental) usa Veo, Kling ou Runway.
 */
export function parseScenePromptsForImport(
  source: string,
  mode: ScenePromptImportMode = 'auto',
): ImportedScenePrompt[] {
  return inspectScenePromptsForImport(source, mode).entries
}

/** Lista `1- prompt`, blocos separados por linha em branco ou documento completo de direção (só o bloco FLOW). */
export function parseFlowPromptsForImport(source: string): ImportedScenePrompt[] {
  const normalized = source.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n')
  if (!normalized.trim()) return []
  if (looksLikeFlowDirectionDoc(normalized)) return extractFlowPromptsFromDirectionDoc(normalized)
  if (looksLikeDirectionDoc(normalized)) return []
  if (looksLikeNumberedSceneList(normalized)) return parseNumberedSceneTexts(normalized)
  return parseBlankLineScenePrompts(normalized)
}
