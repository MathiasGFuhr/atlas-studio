import type { ImportedScenePrompt } from './scenePromptImport'

/** Cena do Lipsync, na ordem em que a aba Lipsync mostra (Cena 01, 02…). */
export type LipsyncSceneImageState = { imagePath: string }

export type FlowPromptProgress = {
  /** Prompts cuja cena ainda não tem imagem no Lipsync: os que faltam gerar no Flow. */
  pending: ImportedScenePrompt[]
  /** Prompts cuja cena já recebeu imagem no Lipsync. */
  done: ImportedScenePrompt[]
}

/**
 * Separa os prompts do Flow entre os que faltam e os já resolvidos: a cena N do documento está pronta
 * quando a N-ésima cena do projeto no Lipsync já tem imagem OU quando a imagem numerada N já foi
 * salva na pasta vinculada do projeto (`folderSceneNumbers`).
 */
export function splitFlowPromptsByLipsyncImages(
  prompts: ImportedScenePrompt[],
  lipsyncScenes: LipsyncSceneImageState[],
  folderSceneNumbers?: Iterable<number>,
): FlowPromptProgress {
  const folderReady = folderSceneNumbers ? new Set(folderSceneNumbers) : null
  const pending: ImportedScenePrompt[] = []
  const done: ImportedScenePrompt[] = []
  for (const prompt of prompts) {
    const scene = lipsyncScenes[prompt.number - 1]
    const readyInDb = Boolean(scene && scene.imagePath.trim())
    const readyInFolder = Boolean(folderReady?.has(prompt.number))
    if (readyInDb || readyInFolder) done.push(prompt)
    else pending.push(prompt)
  }
  return { pending, done }
}
