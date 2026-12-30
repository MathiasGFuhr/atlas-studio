/**
 * Biblioteca de títulos reais de música no YouTube, agrupados por canal. Cada número é o desempenho do vídeo comparado
 * aos vizinhos de data do MESMO canal: assim a fama do artista sai da conta e sobra o que aquele vídeo fez a mais ou a menos.
 * É associação, não prova: assunto, miniatura, data e divulgação também pesam.
 */
import { libraryGenres, type ThumbLibraryGenre } from './thumbReferenceLibrary'
import { TITLE_LIBRARY_DATA } from './titleReferenceLibraryData'

export type TitleLibraryLanguage = 'pt' | 'en' | 'es' | 'other'
export type TitleLibraryItem = { title: string; lift: number }
export type TitleLibraryChannel = { genre: ThumbLibraryGenre; channel: string; language: TitleLibraryLanguage; strong: TitleLibraryItem[]; weak: TitleLibraryItem[] }

/** `@idioma|canal` abre o canal; `+12.5|título` foi muito acima do normal dele e `-0.2|título`, muito abaixo. */
function parse(genre: ThumbLibraryGenre, lines: string): TitleLibraryChannel[] {
  const channels: TitleLibraryChannel[] = []
  for (const raw of lines.split(/\r?\n/)) {
    const line = raw.trim(), cut = line.indexOf('|')
    if (cut < 1) continue
    const head = line.slice(1, cut), rest = line.slice(cut + 1)
    if (line[0] === '@') channels.push({ genre, channel: rest, language: head as TitleLibraryLanguage, strong: [], weak: [] })
    else channels.at(-1)?.[line[0] === '+' ? 'strong' : 'weak'].push({ title: rest, lift: Number(head) })
  }
  return channels
}
export const TITLE_LIBRARY: readonly TitleLibraryChannel[] = Object.entries(TITLE_LIBRARY_DATA).flatMap(([genre, lines]) => parse(genre as ThumbLibraryGenre, lines))

const seedOf = (value: string) => [...value].reduce((n, c) => (n * 31 + c.codePointAt(0)!) >>> 0, 7)
export const titleLibraryLanguage = (language: string): TitleLibraryLanguage => { const code = language.slice(0, 2).toLowerCase(); return code === 'pt' || code === 'en' || code === 'es' ? code : 'other' }

/**
 * Canais para estudar: primeiro mesmo gênero e idioma, depois mesmo idioma em gênero de fora, depois o resto.
 * O `seed` muda por música, para que lançamentos diferentes aprendam com canais diferentes.
 */
export function titleReferences(genres: readonly string[], language: string, seed: string, count: number): TitleLibraryChannel[] {
  const own = libraryGenres(genres), spoken = titleLibraryLanguage(language), start = seedOf(seed)
  // Louvor de raiz também conversa com o público de louvor.
  const near = own.includes('country-gospel') ? [...own, 'gospel' as const] : own
  const tier = (c: TitleLibraryChannel) => c.language === spoken ? (own.includes(c.genre) ? 0 : near.includes(c.genre) ? 1 : 2) : near.includes(c.genre) ? 3 : 4
  // Só juntar o seed ao nome somaria a mesma constante a todos, e a ordem nunca mudaria: é preciso embaralhar os bits.
  const order = (c: TitleLibraryChannel) => { const mixed = Math.imul(seedOf(c.channel) ^ start, 0x9e3779b1); return Math.imul(mixed ^ (mixed >>> 15), 0x85ebca6b) >>> 0 }
  return [...TITLE_LIBRARY].sort((a, b) => tier(a) - tier(b) || order(a) - order(b)).slice(0, count)
}

/** Tira o nome do canal do título: no julgamento às cegas, a fama não pode votar. */
export function withoutChannel(title: string, channel: string): string {
  const fold = (value: string) => value.normalize('NFD').replace(/[^\p{L}\p{N}]+/gu, '').toLowerCase(), name = fold(channel)
  const parts = title.split(/\s+(?:\||—|–|-|\/|•)\s+/).filter(part => { const own = fold(part); return own && !(name && (own.includes(name) || (own.length > 3 && name.includes(own)))) })
  return parts.join(' | ') || title
}

const times = (lift: number) => `${lift.toLocaleString('pt-BR', { maximumFractionDigits: lift < 10 ? 1 : 0 })}x`
export function titleReferencesBlock(channels: readonly TitleLibraryChannel[]): string {
  return channels.map(c => [
    `Canal ${c.channel}:`,
    ...c.strong.map(t => `  FUNCIONOU (${times(t.lift)} o normal do canal): ${t.title}`),
    ...c.weak.map(t => `  PASSOU BATIDO (${times(t.lift)}): ${t.title}`),
  ].join('\n')).join('\n')
}
