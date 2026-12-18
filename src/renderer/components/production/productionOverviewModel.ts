import type { Project } from '@shared/types'
import type { MusicTrack } from '@shared/musicAnalysis'
import type { ProductionCenterSnapshot, ProductionTab } from '@shared/productionCenter'

export type StageTone = 'ready' | 'active' | 'attention' | 'neutral'
export type OverviewStage = {
  tab: ProductionTab
  title: string
  detail: string
  status: string
  tone: StageTone
}
type ComfyStatus = { active: boolean; done: number; total: number; hasError: boolean }
type Suggestion = { tab: ProductionTab; label: string; detail: string }
const plural = (count: number, single: string, multiple: string) => count + ' ' + (count === 1 ? single : multiple)

/** The overview reports recorded progress, not inferred completion from links or references. */
export function buildProductionOverview(project: Project, tracks: MusicTrack[], snapshot: ProductionCenterSnapshot, comfy?: ComfyStatus | null) {
  const cutCount = tracks.reduce((n, t) => n + t.cuts.length, 0)
  const cutsReady = tracks.length > 0 && tracks.every(t => t.cuts.length > 0)
  const flow = snapshot.flow
  const editor = snapshot.editors.find(e => e.id === snapshot.data.editorProjectId) ?? (snapshot.editors.length === 1 ? snapshot.editors[0] : null)
  const thumb = snapshot.data.artworks.find(a => a.id === snapshot.data.primaryThumbnailId && a.exists)
  const cover = snapshot.data.artworks.find(a => a.id === snapshot.data.primaryCoverId && a.exists)
  const hasThumb = Boolean(thumb || project.scheduledVideoThumbnailDataUrl)
  const hasCover = Boolean(cover)
  const cuts: OverviewStage = {
    tab: 'cuts', title: 'Cortes da música',
    detail: tracks.length ? plural(cutCount, 'corte preparado', 'cortes preparados') : 'Importar e dividir o áudio',
    status: cutsReady ? 'Preparados' : cutCount ? 'Em preparação' : 'A preparar',
    tone: cutsReady ? 'ready' : cutCount ? 'active' : 'neutral',
  }
  const flowReady = Boolean(flow && flow.total > 0 && flow.completed === flow.total && !flow.paused && !flow.failed && !flow.active && !flow.waitingApproval)
  const visuals: OverviewStage = {
    tab: 'flow', title: 'Atlas Flow',
    detail: flow?.total ? flow.completed + ' de ' + flow.total + ' cenas concluídas' : 'Imagens e vídeos da música',
    status: flow?.failed ? 'Revisar falhas' : flow?.paused ? 'Pausado' : flow?.waitingApproval ? 'Aprovar imagens' : flow?.active ? 'Em produção' : flowReady ? 'Concluído' : 'A preparar',
    tone: flow?.failed || flow?.paused || flow?.waitingApproval ? 'attention' : flow?.active ? 'active' : flowReady ? 'ready' : 'neutral',
  }
  const lipReady = Boolean(comfy?.total && comfy.done === comfy.total && !comfy.active && !comfy.hasError)
  const lipsync: OverviewStage = {
    tab: 'lipsync', title: 'LipSync',
    detail: comfy?.total ? comfy.done + ' de ' + comfy.total + ' tarefas concluídas' : snapshot.lipsyncCount ? plural(snapshot.lipsyncCount, 'referência registrada', 'referências registradas') : 'Sincronizar voz e imagem',
    status: comfy?.hasError ? 'Revisar falhas' : comfy?.active ? 'Em produção' : lipReady ? 'Concluído' : snapshot.lipsyncCount ? 'Sem fila ativa' : 'A preparar',
    tone: comfy?.hasError ? 'attention' : comfy?.active ? 'active' : lipReady ? 'ready' : 'neutral',
  }
  const montage: OverviewStage = {
    tab: 'editor', title: 'Editor de vídeo',
    detail: editor?.name && editor.name !== project.name ? editor.name : 'Montar o clipe na timeline',
    status: editor?.exported ? 'Exportado' : editor ? 'Em edição' : 'A preparar',
    tone: editor?.exported ? 'ready' : editor ? 'active' : 'neutral',
  }
  const arts: OverviewStage = {
    tab: 'materials', title: 'Artes e capas',
    detail: (hasThumb ? 'Thumbnail pronta' : 'Thumbnail pendente') + ' · ' + (hasCover ? 'Capa pronta' : 'Capa pendente'),
    status: hasThumb && hasCover ? 'Prontas' : hasThumb || hasCover ? 'Em preparação' : 'A preparar',
    tone: hasThumb && hasCover ? 'ready' : hasThumb || hasCover ? 'active' : 'neutral',
  }
  const published = project.scheduledVideoStatus === 'publicado'
  const publication: OverviewStage = {
    tab: 'publication', title: 'Publicação e Shorts',
    detail: project.scheduledDate ? 'Calendário · ' + project.scheduledDate.split('-').reverse().join('/') : 'Título, descrição e calendário',
    status: published ? 'Publicado' : project.scheduledDate ? 'No calendário' : 'A preparar',
    tone: published ? 'ready' : project.scheduledDate ? 'active' : 'neutral',
  }

  // A suggestion is not a required sequence: any tool can always be opened.
  let next: Suggestion
  if (published) next = { tab: 'publication', label: 'Ver publicação', detail: 'Projeto publicado' }
  else if (editor?.exported) next = !hasThumb || !hasCover
    ? { tab: 'materials', label: 'Organizar artes', detail: 'Vídeo exportado' }
    : { tab: 'publication', label: 'Preparar publicação', detail: 'Vídeo e artes preparados' }
  else if (!tracks.length) next = { tab: 'cuts', label: 'Importar música', detail: 'Comece pelo áudio' }
  else if (!cutsReady) next = { tab: 'cuts', label: 'Preparar cortes', detail: 'Prepare os trechos da música' }
  else if (visuals.tone === 'attention') next = { tab: 'flow', label: 'Revisar Atlas Flow', detail: visuals.status }
  else if (lipsync.tone === 'attention') next = { tab: 'lipsync', label: 'Revisar LipSync', detail: lipsync.status }
  else if (editor) next = { tab: 'editor', label: 'Continuar edição', detail: 'Montagem em andamento' }
  else if (!flowReady) next = { tab: 'flow', label: 'Abrir Atlas Flow', detail: flow?.active ? 'Geração em andamento' : 'Prepare as cenas visuais' }
  else next = { tab: 'lipsync', label: 'Abrir LipSync', detail: 'Prepare a performance musical' }
  if (!editor && cutsReady && flowReady && lipReady && !published) next = { tab: 'editor', label: 'Preparar montagem', detail: 'Cenas e LipSync concluídos' }

  return {
    stages: [cuts, visuals, lipsync, montage],
    finishing: [arts, publication],
    thumbUrl: thumb?.previewUrl || project.scheduledVideoThumbnailDataUrl || null,
    coverUrl: cover?.previewUrl || null,
    next,
    cutCount,
    conversationCount: snapshot.data.conversationLinks.length + snapshot.conversations.length,
  }
}
