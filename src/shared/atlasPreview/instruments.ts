/** Instrumento pelo nome do item no palco, para desenhar quem toca o quê. */
export type InstrumentKind = 'guitar' | 'electric' | 'accordion' | 'keys' | 'drums' | 'percussion' | 'violin' | 'sax' | null
export function instrumentOf(name: string): InstrumentKind {
  const n = name.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()
  if (/bateria|baterista|drum/.test(n)) return 'drums'
  if (/percuss|cajon|conga|pandeiro|bongo/.test(n)) return 'percussion'
  if (/sanfon|acordeo|gaita|accordion/.test(n)) return 'accordion'
  if (/teclad|piano|sintetiz|keyboard|orgao/.test(n)) return 'keys'
  if (/violin|violoncel|rabeca/.test(n)) return 'violin'
  if (/sax|trompet|trombon|clarinet|flauta/.test(n)) return 'sax'
  if (/guitarra|baixo|baixista|guitar(?!ra)|bass/.test(n)) return 'electric'
  if (/viol|viola|ukulele|cavaquinho|banjo/.test(n)) return 'guitar'
  return null
}

const ENGLISH: [RegExp, string][] = [
  [/bateria|baterista|drum/, 'drum kit'], [/percuss|cajon|conga|pandeiro|bongo/, 'hand percussion'], [/sanfon|acordeo|gaita|accordion/, 'accordion'],
  [/teclad|sintetiz|keyboard/, 'stage keyboard'], [/orgao/, 'organ'], [/piano/, 'piano'], [/violoncel/, 'cello'], [/violin|rabeca/, 'violin'],
  [/trompet/, 'trumpet'], [/trombon/, 'trombone'], [/clarinet/, 'clarinet'], [/flaut/, 'flute'], [/sax/, 'saxophone'],
  [/baixo|baixista|bass/, 'electric bass'], [/guitarra|guitarrist/, 'electric guitar'], [/ukulele|cavaquinho/, 'small four-string acoustic guitar'], [/banjo/, 'banjo'],
  [/viola(?!o)/, 'ten-string acoustic guitar'], [/viol|guitar/, 'acoustic guitar'],
]
/** O mesmo instrumento em inglês, para os textos que vão aos geradores de vídeo. */
export function instrumentEnglish(name: string): string | null {
  const n = name.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()
  return ENGLISH.find(([rule]) => rule.test(n))?.[1] ?? null
}
