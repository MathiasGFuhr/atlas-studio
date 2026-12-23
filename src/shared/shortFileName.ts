const MAX_LENGTH = 60

/** Verso legível como nome de arquivo no Windows, cortado em palavra inteira. */
function lyricStem(raw: string): string {
  const clean = raw
    // eslint-disable-next-line no-control-regex
    .replace(/[<>:"/\\|?*%\u0000-\u001f]/g, ' ')
    .replace(/\s+/g, ' ')
    .replace(/^[\s.,;!–—-]+|[\s.,;!–—-]+$/g, '')
  if (clean.length <= MAX_LENGTH) return clean
  const cut = clean.slice(0, MAX_LENGTH + 1)
  return cut.slice(0, Math.max(cut.lastIndexOf(' '), 20)).slice(0, MAX_LENGTH).replace(/[\s.,;!–—-]+$/g, '')
}

const key = (text: string) => text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim()

/**
 * Nomes possíveis para o arquivo do Short, do melhor ao pior: o verso mais repetido no trecho
 * (o gancho), depois os demais na ordem em que são cantados.
 */
export function shortFileNames(lines: readonly string[]): string[] {
  const found = new Map<string, { stem: string; count: number; words: number }>()
  for (const line of lines) {
    const stem = lyricStem(line)
    const id = key(stem)
    if (!id) continue
    const known = found.get(id)
    if (known) known.count++
    else found.set(id, { stem, count: 1, words: id.split(' ').length })
  }
  const all = [...found.values()]
  const good = all.filter((item) => item.words >= 3)
  return (good.length ? good : all.filter((item) => item.words === 2)).sort((a, b) => b.count - a.count).map((item) => item.stem)
}
