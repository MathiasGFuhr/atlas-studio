/**
 * Biblioteca de thumbnails de canais reais, escolhidas uma a uma pelo acabamento. Só guarda o endereço do vídeo:
 * a miniatura pública é baixada na hora de estudar, nunca copiada para o Atlas nem usada como imagem de uma thumb.
 */
import type { ThumbReference } from './thumbnailEngine'
import { THUMB_LIBRARY_DATA } from './thumbReferenceLibraryData'

export type ThumbLibraryGenre = 'gospel' | 'country-gospel' | 'sertanejo' | 'country' | 'folk' | 'pop' | 'arabic' | 'blues' | 'rock'
/** `design`: manchete desenhada, serve de régua. Sem ele, é uma fotografia forte que ensina luz e enquadramento. */
export type ThumbLibraryEntry = { id: string; channel: string; title: string; design: boolean }
const parse = (lines: string): ThumbLibraryEntry[] => lines.split(/\r?\n/).flatMap(line => {
  const [id, kind, channel, title] = line.trim().split('|')
  return id && channel ? [{ id, channel, title: title ?? '', design: kind === 'd' }] : []
})
export const THUMB_LIBRARY = Object.fromEntries(Object.entries(THUMB_LIBRARY_DATA).map(([genre, lines]) => [genre, parse(lines)])) as Record<ThumbLibraryGenre, ThumbLibraryEntry[]>

const FAITH = /gospel|worship|louvor|adora[cç]|crist[aãoõ]|christian|hino|hymn|ترنيم|ترانيم/i
const SERTANEJO = /sertanej|mod[aã]o|ra[ií]z|piseiro|forr[oó]/i
const ROOTS = /country|bluegrass|americana|southern/i
/** Do gênero mais específico para o mais amplo. Vazio quando a biblioteca não cobre o gênero. */
export function libraryGenres(genres: readonly string[]): ThumbLibraryGenre[] {
  const all = genres.join(' | '), out = new Set<ThumbLibraryGenre>()
  const faith = FAITH.test(all), sertanejo = SERTANEJO.test(all), roots = sertanejo || ROOTS.test(all)
  if (/[aá]rab|khaleej|khaliji|\brai\b|dabke|tarab|\p{Script=Arabic}/iu.test(all)) out.add('arabic')
  if (faith && roots) out.add('country-gospel')
  if (faith && !roots) out.add('gospel')
  if (sertanejo) out.add('sertanejo')
  if (ROOTS.test(all) && !faith) out.add('country')
  if (/folk|n[oó]rdic|viking|celt/i.test(all)) out.add('folk')
  if (/\bpop\b|mpb|bossa|samba|pagode|bolero|flamenco|latin/i.test(all)) out.add('pop')
  if (/blues|soul/i.test(all)) out.add('blues')
  if (/rock|metal|grunge|punk/i.test(all)) out.add('rock')
  return [...out]
}
const seedOf = (value: string) => [...value].reduce((n, c) => (n * 31 + c.codePointAt(0)!) >>> 0, 7)
/**
 * Amostra estável para um artista ou uma música: alterna os gêneros e os canais, e cada `seed` começa em outro ponto,
 * para que lançamentos diferentes estudem partes diferentes da biblioteca.
 */
export function libraryReferences(genres: readonly string[], seed: string, count: number, except: readonly string[] = []): ThumbReference[] {
  return pick(libraryGenres(genres), seed, count, except)
}
/** Modelos de fora do gênero: uma solução de rock pode servir a uma thumb gospel. Um gênero de cada vez, para variar. */
export function libraryIdeas(genres: readonly string[], seed: string, count: number, except: readonly string[] = []): ThumbReference[] {
  const own = libraryGenres(genres), others = (Object.keys(THUMB_LIBRARY) as ThumbLibraryGenre[]).filter(g => !own.includes(g))
  const from = others.length ? seedOf(seed) % others.length : 0
  return pick([...others.slice(from), ...others.slice(0, from)], seed, count, except)
}
function pick(shelves: readonly ThumbLibraryGenre[], seed: string, count: number, except: readonly string[]): ThumbReference[] {
  const skip = new Set(except), queues = shelves.map(genre => {
    const list = THUMB_LIBRARY[genre], from = list.length ? seedOf(seed) % list.length : 0
    return [...list.slice(from), ...list.slice(0, from)].filter(e => !skip.has(e.id)).sort((a, b) => Number(b.design) - Number(a.design))
  })
  const out: ThumbLibraryEntry[] = [], perChannel = new Map<string, number>()
  // Primeiro no máximo duas por canal, com as desenhadas na frente; o resto só completa a conta.
  for (const limit of [2, Number.POSITIVE_INFINITY]) {
    for (let moved = true; moved && out.length < count;) {
      moved = false
      for (const queue of queues) {
        const at = queue.findIndex(e => (perChannel.get(e.channel) ?? 0) < limit)
        if (at < 0 || out.length >= count) continue
        const [entry] = queue.splice(at, 1)
        if (out.some(e => e.id === entry!.id)) { moved = true; continue }
        out.push(entry!); perChannel.set(entry!.channel, (perChannel.get(entry!.channel) ?? 0) + 1); moved = true
      }
    }
  }
  return out.map(e => ({ title: e.title, channel: e.channel, url: `https://www.youtube.com/watch?v=${e.id}`, why: '' }))
}
