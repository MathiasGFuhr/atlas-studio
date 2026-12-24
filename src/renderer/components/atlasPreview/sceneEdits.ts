import { toSceneDraft, type PreviewScene, type SceneDraft } from '../../../shared/atlasPreview/contracts'

/** Só os campos que o usuário mudou e ainda não salvou, por cena. */
export type SceneEdits = Record<string, Partial<SceneDraft>>

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)

/** O que está salvo com as mudanças do usuário por cima: a IA pode alterar outros campos sem apagar o que ele digitou. */
export function draftWithEdits(scene: PreviewScene, edits: Partial<SceneDraft> | undefined): SceneDraft {
  return { ...toSceneDraft(scene), ...edits }
}

export function setSceneEdits(all: SceneEdits, scene: PreviewScene, draft: SceneDraft): SceneEdits {
  const saved = toSceneDraft(scene)
  const keys = new Set([...Object.keys(saved), ...Object.keys(draft)]) as Set<keyof SceneDraft>
  const changed = Object.fromEntries([...keys].filter((key) => !same(saved[key], draft[key])).map((key) => [key, draft[key]])) as Partial<SceneDraft>
  return withSceneEdits(all, scene.id, changed)
}

export function dropSceneEdits(all: SceneEdits, sceneId: string, keys?: (keyof SceneDraft)[]): SceneEdits {
  if (!all[sceneId]) return all
  if (!keys) return withSceneEdits(all, sceneId, {})
  return withSceneEdits(all, sceneId, Object.fromEntries(Object.entries(all[sceneId]).filter(([key]) => !keys.includes(key as keyof SceneDraft))))
}

function withSceneEdits(all: SceneEdits, sceneId: string, changed: Partial<SceneDraft>): SceneEdits {
  const next = { ...all }
  if (Object.keys(changed).length) next[sceneId] = changed
  else delete next[sceneId]
  return next
}
