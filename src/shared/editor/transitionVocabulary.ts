/** Vocabulário de transições da IA: o que existe, para que serve e quando está virando mesmice. */
import { editorTransitionById } from './transitionsCatalog'
import type { EditorTimeline } from './types'

export const TRANSITION_INTENTS: ReadonlyArray<{ use: string; ids: readonly string[] }> = [
  { use: 'memória, passagem de tempo, emoção contida', ids: ['fade', 'film-dissolve', 'dreamy', 'defocus', 'photo-develop', 'fade-grayscale', 'smoke'] },
  { use: 'ataque de refrão, virada de bateria', ids: ['flash-fade', 'whip-pan', 'cross-zoom', 'overexposure', 'lens-flare', 'zoom-circles', 'tunnel'] },
  { use: 'movimento que continua no plano seguinte', ids: ['slide-left', 'slide-up', 'swap', 'curtain-rise', 'page-curl', 'cube', 'cube-inside', 'film-strip'] },
  { use: 'mudança de lugar ou de capítulo', ids: ['fade-color', 'wipe-left', 'wipe-right', 'directional', 'luma-wipe', 'curtains', 'horizontal-open', 'clock-wipe', 'circle-crop'] },
  { use: 'água, fogo, sonho, natureza', ids: ['liquid-fill', 'wave-wipe', 'ripple', 'water-drop', 'ink-bleed', 'heat-haze', 'film-burn', 'gooey-wipe', 'bokeh-dissolve', 'wind'] },
  { use: 'eletrônico, urbano, tensão', ids: ['glitch-displace', 'glitch-bands', 'glitch-memories', 'datamosh', 'vhs-tracking', 'tv-static', 'tv-turn-off', 'hologram', 'code-rain', 'prisms'] },
  { use: 'lúdico, retrô, festa', ids: ['heart', 'star-wipe', 'polka', 'halftone', 'comic-panels', 'pinwheel', 'chessboard', 'led-wall', 'split-flap', 'kaleidoscope', 'honeycomb'] },
  { use: 'gesto gráfico à mão', ids: ['brush-wipe', 'arrow-wipe', 'diamond-wipe', 'keyhole-wipe', 'flower-wipe', 'butterfly', 'random-squares'] },
]

export function buildTransitionVocabularyLines(): string[] {
  return [
    'TRANSIÇÕES DISPONÍVEIS (o vídeo exportado mostra cada uma como ela é; use o id exato):',
    ...TRANSITION_INTENTS.map((group) => `- ${group.use}: ${group.ids.join(', ')}`),
    '- A maioria dos cortes é seca. Quando houver transição, escolha 3 a 5 que formem a linguagem deste clipe, ligue cada uma a um motivo (letra, gesto, som, lugar) e não use a mesma em trocas seguidas nem em mais de um terço delas, salvo pedido do usuário.',
    '- A transição mistura os dois clipes: escolha pelo desenho dos dois planos (direção do movimento, forma, luz), não pelo nome. Dure 0,3–0,5 s em ataque e 0,7–1,2 s em respiro. Em LipSync, prefira corte seco.',
  ]
}

function seedOf(text: string): number {
  let hash = 2166136261
  for (let i = 0; i < text.length; i += 1) hash = Math.imul(hash ^ text.charCodeAt(i), 16777619)
  return hash >>> 0
}

/** Escolha local de `size` transições: muda de música para música e é sempre igual para a mesma. */
export function pickTransitionPalette(pool: readonly string[], seed: string, size = 5): string[] {
  return pickFromPool(pool.filter((id) => editorTransitionById(id)), seed, size)
}

export function pickFromPool(pool: readonly string[], seed: string, size: number): string[] {
  const ranked = pool.map((id) => ({ id, rank: seedOf(`${seed}:${id}`) }))
  return ranked.sort((a, b) => a.rank - b.rank).slice(0, size).map((item) => item.id)
}

/** Aviso para a IA quando a timeline repete demais a mesma transição; `null` quando está variada. */
export function transitionRepetitionNote(timeline: EditorTimeline): string | null {
  const used = [...timeline.clips].sort((a, b) => a.start - b.start).flatMap((clip) => (clip.transitionOut ? [clip.transitionOut.id] : []))
  if (used.length < 4) return null
  const counts = new Map<string, number>()
  for (const id of used) counts.set(id, (counts.get(id) ?? 0) + 1)
  const [id, count] = [...counts].sort((a, b) => b[1] - a[1])[0]!
  if (count / used.length <= 0.4) return null
  return `VARIEDADE: "${id}" está em ${count} de ${used.length} transições. Se o usuário não pediu repetição, troque parte por corte seco ou por outra do vocabulário.`
}
