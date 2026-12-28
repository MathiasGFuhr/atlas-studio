import type { PreviewAutomaticConfig, PreviewConceptIdea } from './contracts'
import { tellsStory } from './presentations'

/** Objeto que volta em mais de uma cena e por isso tem imagem própria no Visual. */
export interface StoryObject {
  key: string
  name: string
  english: string
  look: string
  /** Vários objetos numa prancha só: ideia escrita antes de existir a lista. */
  board?: boolean
}

export const MAX_STORY_OBJECTS = 6
/** Objetos por cena: mais que isso o gerador mistura as referências. */
export const MAX_SCENE_OBJECTS = 3
const KEY = /^object-\d+$/
export const isObjectReferenceKey = (key: string): boolean => KEY.test(key)

export function storyObjects(config: Pick<PreviewAutomaticConfig, 'presentation'> & { concept?: PreviewConceptIdea }): StoryObject[] {
  const concept = config.concept
  const listed = (concept?.objects ?? []).filter((o) => o.name.trim()).map((o, i) => ({ key: `object-${i + 1}`, ...o }))
  if (listed.length || !concept?.props.trim() || !tellsStory(config.presentation)) return listed
  return [{ key: 'object-1', name: 'Objetos da história', english: '', look: concept.props, board: true }]
}

const words = (text: string) => text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().split(/[^a-z]+/).filter((w) => w.length > 2).map((w) => w.replace(/s$/, ''))
/** Chaves dos objetos citados: o substantivo vem primeiro em português e por último em inglês. */
export function objectsInText(text: string, objects: readonly StoryObject[]): string[] {
  const said = new Set(words(text))
  return objects.filter((o) => !o.board && [words(o.name)[0], words(o.english).at(-1)].some((noun) => noun && said.has(noun))).map((o) => o.key)
}

/** Vai no envio de cada imagem que leva a foto de um objeto. */
export const objectPrompt = (names: readonly string[]): string =>
  `\nOBJECT LOCK: the attached object reference ${names.length > 1 ? 'sheets show' : 'sheet shows'} ${names.map((n) => `"${n}"`).join(', ')}. When it appears in this shot it is that exact same object: same model, shape, color, materials, wear and details, at real-world scale. Show only the part the framing asks for, never a second copy or a different version. Ignore the sheet's plain background, light and panel layout.`
