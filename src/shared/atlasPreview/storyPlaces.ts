import type { PreviewAutomaticConfig, PreviewConceptIdea } from './contracts'
import { isFree } from './presentations'

/** Lugar do formato livre, com imagem própria no Visual. */
export interface StoryPlace {
  key: string
  name: string
  look: string
}

export const MAX_STORY_PLACES = 4
export const isPlaceReferenceKey = (key: string): boolean => /^place-\d+$/.test(key)

/** O primeiro usa a chave do cenário principal, de que o resto do Atlas já depende. */
export function storyPlaces(config: Pick<PreviewAutomaticConfig, 'presentation'> & { concept?: PreviewConceptIdea }): StoryPlace[] {
  if (!isFree(config.presentation)) return []
  return (config.concept?.places ?? []).map((p, i) => ({ key: i ? `place-${i + 1}` : 'stage', ...p }))
}

/** Vai no envio de cada imagem do formato livre, menos na plateia: aqui não há palco marcado nem lugar único. */
export const FREE_PLACE_PROMPT =
  "\nPLACE LOCK: the attached place photo is exactly where this shot happens: same architecture, landscape, materials, hour, weather and light, seen from this shot's own camera position. This video has other places; never mix them in one frame. Reference photos of the singer and the band give ONLY faces, bodies, clothing and instruments: completely ignore the place, objects and light behind them. If people watch the performance, the performers face them and nobody watches from behind. Monumental scale is welcome, but it is always something built, lit and photographed for real, never a digital effect."
