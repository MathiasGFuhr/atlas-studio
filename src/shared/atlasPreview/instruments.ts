/** Instrumento pelo nome do item no palco, para desenhar quem toca o quê. */
export type InstrumentKind = 'guitar' | 'electric' | 'accordion' | 'keys' | 'drums' | 'percussion' | 'violin' | 'sax' | null
export function instrumentOf(name: string): InstrumentKind {
  const n = name.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()
  if (/frame drum|hand drum|tambor de moldura|bodhran|djembe/.test(n)) return 'percussion'
  if (/bateria|baterista|drum/.test(n)) return 'drums'
  if (/percuss|cajon|conga|pandeiro|bongo|tambor|surdo|atabaque|zabumba|timbale|darbuka/.test(n)) return 'percussion'
  if (/sanfon|acordeo|gaita|accordion/.test(n)) return 'accordion'
  if (/teclad|piano|sintetiz|keyboard|orgao/.test(n)) return 'keys'
  if (/violin|violoncel|cello|rabeca|tagelharpa|nyckelharpa|fiddle|viola de arco/.test(n)) return 'violin'
  if (/sax|trompet|trombon|clarinet|flauta|flute/.test(n)) return 'sax'
  if (/guitarra|baixo|baixista|guitar(?!ra)|bass/.test(n)) return 'electric'
  if (/viol|viola|ukulele|cavaquinho|banjo|\blira\b|\blyre\b|\bharpa\b|\bharp\b|bandolim|mandolin|alaude|\blute\b/.test(n)) return 'guitar'
  return null
}

const ENGLISH: [RegExp, string][] = [
  [/frame drum|tambor de moldura/, 'frame drum'],
  [/bateria|baterista|drum/, 'drum kit'],
  [/tambor|bodhran|djembe|surdo|atabaque|zabumba/, 'hand drum'],
  [/percuss|cajon|conga|pandeiro|bongo|timbale|darbuka/, 'hand percussion'],
  [/sanfon|acordeo|gaita|accordion/, 'accordion'],
  [/teclad|sintetiz|keyboard/, 'stage keyboard'], [/orgao/, 'organ'], [/piano/, 'piano'],
  [/tagelharpa|nyckelharpa/, 'bowed Nordic lyre'], [/violoncel|cello/, 'cello'], [/violin|rabeca|fiddle|viola de arco/, 'violin'],
  [/trompet/, 'trumpet'], [/trombon/, 'trombone'], [/clarinet/, 'clarinet'], [/flaut|flute/, 'flute'], [/sax/, 'saxophone'],
  [/baixo|baixista|bass/, 'electric bass'], [/guitarra|guitarrist/, 'electric guitar'],
  [/\blira\b|\blyre\b/, 'Nordic lyre'], [/\bharpa\b|\bharp\b/, 'harp'], [/bandolim|mandolin/, 'mandolin'], [/alaude|\blute\b/, 'lute'],
  [/ukulele|cavaquinho/, 'small four-string acoustic guitar'], [/banjo/, 'banjo'],
  [/viola(?!o)/, 'ten-string acoustic guitar'], [/viol|guitar/, 'acoustic guitar'],
]
/** O mesmo instrumento em inglês, para os textos que vão aos geradores de vídeo. */
export function instrumentEnglish(name: string): string | null {
  const n = name.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()
  return ENGLISH.find(([rule]) => rule.test(n))?.[1] ?? null
}
