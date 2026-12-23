/** Limite do que é lido em voz alta; a resposta completa continua no texto do chat. */
export const SPEAKABLE_MAX_CHARS = 1500
const REMAINDER_NOTICE = 'O restante está no texto da conversa.'

const EMOJI_RE = /[\p{Extended_Pictographic}\u{1F1E6}-\u{1F1FF}\u{1F3FB}-\u{1F3FF}\u{FE0F}\u{200D}\u{20E3}]/gu

/** Remove objetos JSON soltos (blocos de ação) respeitando chaves aninhadas. Texto comum entre chaves permanece. */
function dropJsonBlocks(text: string): string {
  let out = ''
  let i = 0
  while (i < text.length) {
    const opensJson = /^(?:\{\s*(?:"|\})|\[\s*\{\s*")/.test(text.slice(i, i + 40))
    if (!opensJson) {
      out += text[i]
      i += 1
      continue
    }
    let depth = 0
    let inString = false
    let end = i
    for (; end < text.length; end += 1) {
      const c = text[end]
      if (inString) {
        if (c === '\\') end += 1
        else if (c === '"') inString = false
      } else if (c === '"') inString = true
      else if (c === '{' || c === '[') depth += 1
      else if (c === '}' || c === ']') {
        depth -= 1
        if (depth === 0) break
      }
    }
    i = end + 1
    out += ' '
  }
  return out
}

/** Prepara a resposta da IA para leitura em voz alta: sem markdown, código, links crus ou blocos de ação. */
export function toSpeakableText(raw: string | null | undefined, maxChars = SPEAKABLE_MAX_CHARS): string {
  let text = String(raw ?? '').replace(/\r\n?/g, '\n')
  // Cerca sem fechamento (resposta cortada) também some até o fim.
  text = text.replace(/(```|~~~)[\s\S]*?(?:\1|$)/g, '\n')
  text = text.replace(/<!--[\s\S]*?(?:-->|$)/g, ' ')
  text = text.replace(/<(actions?|tool_call|tool_use|function_calls?|thinking|script|style)\b[^>]*>[\s\S]*?(?:<\/\1>|$)/gi, ' ')
  text = dropJsonBlocks(text)
  text = text.replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
  text = text.replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
  text = text.replace(/`([^`\n]*)`/g, (_all, code: string) => (/^[\p{L}\p{N}\s.,:%°-]+$/u.test(code) ? code : ' '))
  text = text.replace(/<\/?[a-z][^>\n]*>/gi, ' ')
  text = text.replace(/\bhttps?:\/\/\S+|\bwww\.\S+/gi, 'link')
  text = text.replace(/(?:\b[A-Za-z]:\\|\\\\)[^\s"'<>|]+/g, 'arquivo')
  text = text.replace(EMOJI_RE, '')

  const lines = text.split('\n').flatMap((line) => {
    let current = line.trim()
    if (!current || /^([-*_=]\s*){3,}$/.test(current)) return []
    if (/^\|?[\s:|-]+\|[\s:|-]*$/.test(current)) return []
    if (current.startsWith('|')) {
      current = current.split('|').map((cell) => cell.trim()).filter(Boolean).join(', ')
    }
    current = current
      .replace(/^(?:>\s*)+/, '')
      .replace(/^#{1,6}\s+/, '')
      .replace(/^[-*+•]\s+(?:\[[ xX]\]\s*)?/, '')
      .replace(/(\*\*|__|~~)(.+?)\1/g, '$2')
      .replace(/(^|[^\p{L}\p{N}*])\*([^*\n]+)\*(?![\p{L}\p{N}*])/gu, '$1$2')
      .replace(/(^|[^\p{L}\p{N}_])_([^_\n]+)_(?![\p{L}\p{N}_])/gu, '$1$2')
      .replace(/\*\*|~~/g, '')
      .replace(/\s+([,.;:!?])/g, '$1')
      .replace(/\s{2,}/g, ' ')
      .trim()
    if (!/[\p{L}\p{N}]/u.test(current)) return []
    return [/[.!?…:;,]$/.test(current) ? current : `${current}.`]
  })
  const spoken = lines.join(' ')
  if (spoken.length <= maxChars) return spoken
  const cut = spoken.slice(0, maxChars)
  const lastStop = Math.max(cut.lastIndexOf('. '), cut.lastIndexOf('! '), cut.lastIndexOf('? '))
  const head = lastStop > maxChars * 0.4 ? cut.slice(0, lastStop + 1) : `${cut.slice(0, Math.max(1, cut.lastIndexOf(' ')))}.`
  return `${head} ${REMAINDER_NOTICE}`
}

/** Divide em trechos curtos: o motor de voz do navegador trava em falas longas e assim a interrupção é imediata. */
export function splitSpeechChunks(text: string, maxLen = 200): string[] {
  const chunks: string[] = []
  let current = ''
  const push = (piece: string) => {
    if (current && current.length + piece.length + 1 > maxLen) {
      chunks.push(current)
      current = ''
    }
    current = current ? `${current} ${piece}` : piece
  }
  for (const sentence of text.split(/(?<=[.!?…])\s+/)) {
    if (sentence.length <= maxLen) {
      if (sentence.trim()) push(sentence.trim())
      continue
    }
    for (const word of sentence.split(/\s+/)) {
      for (let i = 0; i < word.length; i += maxLen) push(word.slice(i, i + maxLen))
    }
  }
  if (current) chunks.push(current)
  return chunks
}

/** Voz local em pt-BR; depois qualquer pt-BR; depois outro português. Sem português, `null` (voz padrão do sistema). */
export function pickPortugueseVoice<T extends { lang: string; localService: boolean }>(voices: readonly T[]): T | null {
  const lang = (v: T) => v.lang.toLowerCase().replace('_', '-')
  return (
    voices.find((v) => lang(v) === 'pt-br' && v.localService) ??
    voices.find((v) => lang(v) === 'pt-br') ??
    voices.find((v) => lang(v).startsWith('pt') && v.localService) ??
    voices.find((v) => lang(v).startsWith('pt')) ??
    null
  )
}
