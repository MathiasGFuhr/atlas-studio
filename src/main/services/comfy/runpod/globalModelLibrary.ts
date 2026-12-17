import type { RunpodClientV2, RunpodV2GlobalVolume } from './RunpodClientV2'

export async function resolveGlobalModelLibrary(
  client: Pick<RunpodClientV2, 'listGlobalVolumes' | 'createGlobalVolume'>,
  request: { name: string; volumeId?: string; acceptStorageCost: boolean },
): Promise<{ volume: RunpodV2GlobalVolume; created: boolean }> {
  const name = request.name.trim()
  const id = request.volumeId?.trim()
  if (!name || name.length > 100) throw new Error('Informe um nome de biblioteca válido.')
  const volumes = await client.listGlobalVolumes()
  if (id) {
    const selected = volumes.find(volume => volume.id === id)
    if (!selected) throw new Error('Volume selecionado não encontrado. Verifique o ID na conta RunPod.')
    return { volume: selected, created: false }
  }
  const matches = volumes.filter(volume => volume.name?.trim().toLowerCase() === name.toLowerCase())
  if (matches.length > 1) throw new Error('Mais de um volume com este nome. Selecione o ID exato.')
  if (matches.length === 1) return { volume: matches[0]!, created: false }
  if (!request.acceptStorageCost) throw new Error('Confirme as condições de cobrança do armazenamento antes de criar.')
  // Não repita POST automaticamente: resposta perdida pode ocultar uma criação efetiva.
  const volume = await client.createGlobalVolume({ name })
  if (!volume.id) throw new Error('Criação sem confirmação. Atualize o inventário antes de tentar novamente.')
  return { volume, created: true }
}
