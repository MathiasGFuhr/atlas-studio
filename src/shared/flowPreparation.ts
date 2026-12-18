import type { FlowBatchImportEntry, FlowVideoBatch, FlowVideoScene } from './flowVideo'
import type { ImportedScenePrompt } from './scenePromptImport'
import { splitFlowPromptsByLipsyncImages, type LipsyncSceneImageState } from './flowPromptProgress'

export type PreparedFlowSceneStatus = 'ready' | 'in_flow' | 'conflict' | 'new'
export type PreparedFlowScene = ImportedScenePrompt & { status: PreparedFlowSceneStatus }

/** Não confunde vídeos diretos de outros lotes com imagens de uma mesma cena. */
export function planFlowPreparation(
  prompts: ImportedScenePrompt[],
  batches: ReadonlyArray<Pick<FlowVideoBatch, 'id' | 'scenes'>>,
  targetBatchId: string | null,
  lipsyncScenes: LipsyncSceneImageState[],
  folderSceneNumbers: Iterable<number>,
): PreparedFlowScene[] {
  const { done } = splitFlowPromptsByLipsyncImages(prompts, lipsyncScenes, folderSceneNumbers)
  const ready = new Set(done.map(entry => entry.number))
  const targetNumbers = new Set<number>()
  const imageNumbers = new Set<number>()
  const generatedNumbers = new Set<number>()
  for (const batch of batches) {
    for (const scene of batch.scenes) {
      if (batch.id === targetBatchId) targetNumbers.add(scene.sceneNumber)
      if (scene.mode !== 'direct_video') imageNumbers.add(scene.sceneNumber)
      if (scene.assets.some(asset => asset.kind === 'generated_image' && asset.approvalStatus !== 'rejected') || scene.useApprovedImageId) generatedNumbers.add(scene.sceneNumber)
    }
  }
  return prompts.map(entry => ({
    ...entry,
    status: ready.has(entry.number) || generatedNumbers.has(entry.number) ? 'ready'
      : imageNumbers.has(entry.number) ? 'in_flow' : targetNumbers.has(entry.number) ? 'conflict' : 'new',
  }))
}

export function preparedFlowImportEntries(scenes: PreparedFlowScene[]): FlowBatchImportEntry[] {
  return scenes.filter(scene => scene.status === 'new').map(scene => ({
    sceneNumber: scene.number, mode: 'image_only', imagePrompt: scene.text,
  }))
}

/** Validar integralmente antes de qualquer INSERT: não apagar, renumerar ou sobrescrever. */
export function assertPreservedFlowSceneNumbers(
  entries: FlowBatchImportEntry[],
  existing: ReadonlyArray<Pick<FlowVideoScene, 'sceneNumber'>>,
): void {
  const used = new Set(existing.map(scene => scene.sceneNumber))
  for (const entry of entries) {
    if (!Number.isSafeInteger(entry.sceneNumber) || entry.sceneNumber <= 0) throw new Error('Número de cena inválido no documento.')
    if (used.has(entry.sceneNumber)) throw new Error(`A cena ${entry.sceneNumber} já existe. Atualize a preparação ou escolha outro lote.`)
    used.add(entry.sceneNumber)
  }
}
