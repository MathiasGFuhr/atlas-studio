import { lastLipSyncFolderSceneNumber } from '../../../shared/lipSyncRefs'
import { scanLipSyncFolder } from '../storage/lipSyncFolderScan'
import { readSavedLipsyncVideos, resolveComfyDownloadDir } from './outputDir'

/** Mesma numeração e inventário usados para retomar a geração (1..N).
 * Sem cenas comprovadas não presume conclusão. Nunca cria, move ou remove arquivos.
 */
export function isLipSyncProjectComplete(
  folderPath: string | null | undefined,
  activeSceneCount: number,
): boolean {
  const dir = resolveComfyDownloadDir(folderPath)
  if (!dir || !folderPath) return false
  try {
    const saved = readSavedLipsyncVideos(dir)
    if (!saved.size) return false
    // Projetos cujas referências já foram arquivadas ainda podem ter os cortes
    // numerados na pasta original. Só os usamos quando não há fila ativa.
    const expected = activeSceneCount || lastLipSyncFolderSceneNumber(scanLipSyncFolder(folderPath))
    if (!Number.isSafeInteger(expected) || expected < 1 || saved.size < expected) return false
    for (let number = 1; number <= expected; number++) {
      if (!saved.has(number)) return false
    }
    return true
  } catch {
    // Pasta inacessível ou inventário incerto: não esconder trabalho.
    return false
  }
}
