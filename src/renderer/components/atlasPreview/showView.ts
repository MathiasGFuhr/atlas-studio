import type { PreviewShow, PreviewShowView, ShowSong } from '@shared/atlasPreview/show'

export type ShowActionKind = 'continue' | 'proof' | 'see-proof' | 'videos' | 'assemble' | 'open'
export interface ShowAction { label: string; kind: ShowActionKind | null; reason?: string }

export type SongTone = 'ok' | 'work' | 'wait' | 'bad' | 'idle'

export function songStatusText(song: ShowSong, show: Pick<PreviewShow, 'leadId' | 'directedOrder'>): string {
  if (song.staleVisual) return 'Visual diferente do show'
  if (song.flags.length) return song.flags.length === 1 ? '1 vídeo para conferir' : `${song.flags.length} vídeos para conferir`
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
  if (['creating', 'videos'].includes(song.state)) return 'work'
  return song.state === 'ready' || (song.state === 'approved' && !song.readyVideos) ? 'ok' : 'idle'
}

const nothing = (reason: string): ShowAction => ({ label: '', kind: null, reason })

/** Um botão só para o show: o próximo passo, ou o motivo de não haver um. */
export function showAction({ show, songs, canAssemble, missing, proofStale }: PreviewShowView): ShowAction {
  if (canAssemble) return show.editorProjectId ? { label: 'Abrir no Editor', kind: 'open' } : { label: 'Montar o show', kind: 'assemble' }
  if (show.images === 'paused') return { label: 'Continuar', kind: 'continue' }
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
