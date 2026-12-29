import { formatPreviewError } from '@shared/atlasPreview/contracts'
import type { getAtlasApi } from '../../lib/api'
import type { PreviewShow, PreviewShowView, ShowSong } from '@shared/atlasPreview/show'

export type ShowActionKind = 'images' | 'continue' | 'proof' | 'see-proof' | 'videos' | 'assemble' | 'open'
export interface ShowAction { label: string; kind: ShowActionKind | null; reason?: string }

export type SongTone = 'ok' | 'work' | 'wait' | 'bad' | 'idle'

export function songStatusText(song: ShowSong, show: Pick<PreviewShow, 'leadId' | 'directedOrder'>): string {
  if (song.staleVisual) return 'Visual diferente do show'
  if (song.flags.length) return song.flags.length === 1 ? '1 vídeo para conferir' : `${song.flags.length} vídeos para conferir`
  if (song.pending && song.state !== 'videos') return `A IA está conferindo ${song.pending} ${song.pending === 1 ? 'vídeo' : 'vídeos'}`
  switch (song.state) {
    case 'waiting': return show.directedOrder ? 'Na fila' : song.previewId === show.leadId ? 'Falta aprovar a ideia' : 'Espera a ideia'
    case 'needs-voices': return 'Falta conferir quem canta'
    case 'creating': return 'Criando as imagens'
    case 'paused': return 'Pausada'
    case 'review': return 'Cenas para aprovar'
    case 'approved': return song.readyVideos ? `Vídeos: ${song.readyVideos} de ${song.scenes}` : 'Cenas aprovadas'
    case 'videos': return `Vídeos: ${song.readyVideos} de ${song.scenes}`
    case 'ready': return 'Pronta'
    case 'problem': return 'Precisa de você'
  }
}

export function songTone(song: ShowSong): SongTone {
  if (song.state === 'problem') return 'bad'
  if (song.staleVisual || song.flags.length || ['needs-voices', 'paused', 'review'].includes(song.state)) return 'wait'
  if (song.pending || ['creating', 'videos'].includes(song.state)) return 'work'
  return song.state === 'ready' || (song.state === 'approved' && !song.readyVideos) ? 'ok' : 'idle'
}

const nothing = (reason: string): ShowAction => ({ label: '', kind: null, reason })

/** Um botão só para o show: o próximo passo, ou o motivo de não haver um. */
export function showAction({ show, songs, canAssemble, missing, proofStale }: PreviewShowView): ShowAction {
  if (canAssemble) return show.editorProjectId ? { label: 'Abrir no Editor', kind: 'open' } : { label: 'Montar o show', kind: 'assemble' }
  // Uma música que parou antes de começar, como sem IA conectada, também espera este botão.
  if (show.images === 'paused' || (show.images === 'idle' && show.directedOrder && songs.some((s) => !s.started))) return { label: 'Continuar', kind: 'images' }
  if (!show.directedOrder) return nothing(`Comece pela ideia, em "${songs.find((s) => s.previewId === show.leadId)?.name}".`)
  if (show.proof?.status === 'running') return nothing('Gerando a prova.')
  if (show.videos.status === 'running') return nothing('Gerando os vídeos, uma música por vez.')
  const ready = songs.filter((s) => s.canGenerate).length
  if (show.proof?.status !== 'approved') {
    if (show.proof?.status === 'review' && !proofStale) return { label: 'Ver a prova', kind: 'see-proof' }
    if (!ready) return nothing('Aprove as cenas de uma música para gerar a prova.')
    return { label: show.proof?.status === 'failed' && !proofStale ? 'Tentar a prova de novo' : 'Gerar a prova', kind: 'proof' }
  }
  if (show.videos.status === 'paused' && ready) return { label: 'Continuar os vídeos', kind: 'continue' }
  if (!ready) return nothing(`Falta terminar: ${missing.join(', ')}.`)
  return { label: ready === songs.length ? 'Gerar todas' : ready === 1 ? 'Gerar a aprovada' : `Gerar as ${ready} aprovadas`, kind: 'videos' }
}

const videos = (n: number, one: string, many: string) => (n ? [`${n} ${n === 1 ? one : many}`] : [])
/** O que ainda falta conferir antes de montar, ou null quando está tudo conferido. */
export function assembleWarning(songs: readonly ShowSong[]): string | null {
  const sum = (count: (song: ShowSong) => number) => songs.reduce((n, s) => n + count(s), 0)
  const pending = sum((s) => s.pending)
  const parts = [
    ...(pending ? [`A IA ainda está conferindo ${pending} ${pending === 1 ? 'vídeo' : 'vídeos'}`] : []),
    ...videos(sum((s) => s.flags.length), 'vídeo tem defeito apontado', 'vídeos têm defeito apontado'),
    ...videos(sum((s) => s.unchecked), 'vídeo não foi conferido pela IA', 'vídeos não foram conferidos pela IA'),
  ]
  return parts.length ? `${parts.join(' e ')}.` : null
}

/** Para tudo o que o show está gerando: imagens, prova e vídeos. */
export async function pauseShow(api: Pick<ReturnType<typeof getAtlasApi>['atlasPreviewShows'], 'pauseImages' | 'pauseVideos'>, show: PreviewShow): Promise<PreviewShowView | undefined> {
  const images = show.images === 'running' ? await api.pauseImages(show.id) : undefined
  return show.videos.status === 'running' || show.proof?.status === 'running' ? api.pauseVideos(show.id) : images
}

/** Leva o visual a cada música; a que não puder agora não impede as outras, e o erro diz qual foi. */
export async function applyVisualToAll(songs: readonly ShowSong[], apply: (previewId: string) => Promise<unknown>): Promise<void> {
  const failed: string[] = []
  for (const song of songs) {
    try { await apply(song.previewId) } catch (error) { failed.push(`Faltou "${song.name}": ${formatPreviewError(error)}`) }
  }
  if (failed.length) throw new Error(failed.join(' '))
}
