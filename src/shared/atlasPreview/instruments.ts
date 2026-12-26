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
