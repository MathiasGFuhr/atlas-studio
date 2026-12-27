import type { WrittenScene } from './automaticDirection'

/** A abertura decide se o espectador fica: é única em cada vídeo e nunca mostra um lugar vazio. */
export type OpeningShot = { track?: string; title: string; shot: string }

export const isOpeningScene = (scene: { start: number }) => scene.start < 0.05

const PLACE = 'stage|set|venue|auditorium|arena|theat(?:er|re)|hall|club|studio|room|seats?|chairs?|rows?|floor'
const EMPTY_PLACE = new RegExp(`\\b(?:empty|deserted|vacant|unoccupied|abandoned|unattended)\\b(?:\\W+\\w+){0,3}?\\W+(?:${PLACE})\\b|\\b(?:${PLACE})\\W+(?:\\w+\\W+){0,2}(?:empty|deserted|vacant)\\b|palco vazio`, 'i')
/** B-roll não tem ninguém: citar o palco ou o equipamento dele já é mostrar o palco vazio. */
const STAGE_WITHOUT_PEOPLE = /\b(stage|backstage|venue|auditorium|arena|theat(er|re)|concert hall|facade|seats|microphones?|mic stands?|mixing (console|desk)|spotlights?|light beams?|beams? of light)\b/i

const words = (s: string) => new Set(s.toLowerCase().match(/[a-zà-ú]{4,}/g) ?? [])
export function similarShots(a: string, b: string, limit = 0.7): boolean {
  const x = words(a), y = words(b)
  const shared = [...x].filter((w) => y.has(w)).length
  return shared / Math.max(1, x.size + y.size - shared) > limit
}

/** Motivo da recusa da abertura, ou null quando ela serve. */
export function openingProblem(written: WrittenScene, others: readonly OpeningShot[]): string | null {
  const all = `${written.title} ${written.shot} ${written.motion}`
  if (EMPTY_PLACE.test(all) || (written.track === 'broll' && STAGE_WITHOUT_PEOPLE.test(all))) return 'a abertura não pode mostrar palco, equipamento ou lugar vazio; comece com algo forte já acontecendo'
  const title = written.title.trim().toLowerCase()
  if (others.some((o) => o.title.trim().toLowerCase() === title || similarShots(o.shot, written.shot, 0.5))) return 'esta abertura é parecida com a de outro clipe do usuário; crie outra, com outra ideia'
  return null
}

/** A mesma regra para a ideia do clipe, para as cenas e para o Chat IA. */
export function openingRule(others: readonly OpeningShot[]): string {
  return [
    'ABERTURA DO VÍDEO (a cena que começa em 0 s): é a cena mais importante, onde o espectador decide ficar ou sair. Ela é única deste vídeo e nasce de uma imagem específica desta letra. No primeiro segundo já há um assunto forte, claro até em tela pequena, com ação, tensão ou emoção acontecendo e uma pergunta que faz querer ver o resto. PROIBIDO abrir com palco vazio, cenário ou lugar vazio, fachada, vista geral do local, bastidor, cadeiras, microfone ou equipamento parado, feixes de luz, névoa ou uma aproximação lenta sem acontecimento. Esta regra vale mais que qualquer ideia ou momento que descreva um começo assim: troque só esse começo.',
    others.length ? `Aberturas dos outros clipes do usuário, não repita nem a ideia nem o tipo de imagem:\n${others.map((o) => `[${o.track ?? ''}] ${o.title}: ${o.shot.slice(0, 160)}`).join('\n')}` : '',
  ].filter(Boolean).join('\n')
}
