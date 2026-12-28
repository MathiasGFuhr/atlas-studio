import type { PreviewProject } from '../../../shared/atlasPreview/contracts'
import { readNeuralMemoriesForShow } from '../liveDirector/LiveDirectorService'

/**
 * Regras confirmadas do Atlas Neural para este Preview: projeto, cantor (e o segundo da dupla) e pessoais.
 * Usa a mesma leitura do Live Director, porque é lá que a maior parte das regras foi salva; a leitura da
 * central Neural só enxerga as que nasceram nela. Neural desligado ou indisponível: segue sem memórias.
 */
export async function previewNeuralMemories(
  project: Pick<PreviewProject, 'sourceProjectId' | 'sourceChannelId' | 'automation'>,
  secondaryChannelId: string | null = project.automation?.config.secondaryChannelId ?? null,
): Promise<{ block: string; count: number; fixedRules: string[] }> {
  const found = await readNeuralMemoriesForShow(project.sourceProjectId, project.sourceChannelId ?? null, {}, secondaryChannelId)
  return { block: found.block, count: found.count, fixedRules: found.fixedRules }
}
