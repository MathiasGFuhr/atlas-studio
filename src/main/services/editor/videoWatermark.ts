/** Marca d'água própria de cada vídeo: desenho novo por montagem, com o artista e o nome da música. */
import path from 'node:path'
import { getUserDataPath } from '../../paths'
import { channelRepository } from '../../repositories/channelRepository'
import { editorRepository } from '../../repositories/editorRepository'
import { projectRepository } from '../../repositories/projectRepository'
import type { EditorAsset, EditorProject, EditorTimeline, EditorWatermark, EditorWatermarkCorner } from '../../../shared/editor/types'
import { isPlaceholderClip } from '../../../shared/editor/timelineOps'
import { pickWatermarkDesign, watermarkDesignKey, type WatermarkDesign } from '../../../shared/editor/watermarkDesign'
import { ensureArtistSignatureWatermarkAsset } from './artistWatermarkGenerator'
import { readEditorSetting, saveEditorSetting } from './editorAppSettings'

const DESIGNS_KEY = 'editor_watermark_designs:v1'
const MAX_REMEMBERED = 300

/** Desenho deste vídeo. Fica registrado para o próximo vídeo não repetir. */
export function reserveWatermarkDesign(projectId: string, choice: Partial<WatermarkDesign> = {}): WatermarkDesign {
  let used: Array<{ projectId: string; design: WatermarkDesign }> = []
  try {
    const parsed = JSON.parse(readEditorSetting(DESIGNS_KEY) ?? '[]') as typeof used
    if (Array.isArray(parsed)) used = parsed.filter((item) => item?.projectId && item.design?.layout)
  } catch {
    /* sem histórico legível: o desenho ainda varia pela semente do vídeo */
  }
  const mine = used.find((item) => item.projectId === projectId)
  if (mine && !choice.layout && !choice.typeface && !choice.accent) return mine.design
  const others = used.filter((item) => item.projectId !== projectId)
  const design = pickWatermarkDesign(projectId, others.map((item) => watermarkDesignKey(item.design)), choice)
  try {
    saveEditorSetting(DESIGNS_KEY, JSON.stringify([...others, { projectId, design }].slice(-MAX_REMEMBERED)))
  } catch {
    /* melhor esforço */
  }
  return design
}

/** Há imagem de verdade na montagem? Projeto vazio espera o vídeo chegar. */
export function hasVideoOnTimeline(timeline: EditorTimeline): boolean {
  const videoTracks = new Set(timeline.tracks.filter((t) => t.kind === 'video').map((t) => t.id))
  return timeline.clips.some((c) => c.role === 'media' && videoTracks.has(c.trackId) && !isPlaceholderClip(c))
}

export function watermarkLabels(project: EditorProject): { artistName: string; songTitle: string | null } {
  const music = project.musicProjectId ? projectRepository.get(project.musicProjectId) : null
  const channelId = music?.channelId ?? project.channelId
  const artist = (channelId ? channelRepository.get(channelId)?.name : null)?.trim() || project.channelName?.trim() || ''
  const song = (music?.name ?? project.name).trim()
  if (!artist) return { artistName: song, songTitle: null }
  return { artistName: artist, songTitle: song && song.toLowerCase() !== artist.toLowerCase() ? song : null }
}

const scaleFor = (timeline: EditorTimeline) => (timeline.aspect === '9:16' ? 0.42 : timeline.aspect === '1:1' ? 0.3 : 0.19)

export async function buildVideoWatermark(project: EditorProject, input: {
  choice?: Partial<WatermarkDesign>
  artistName?: string
  /** `null` deixa só o artista; ausente usa o nome da música. */
  songTitle?: string | null
  corner?: EditorWatermarkCorner
  scale?: number
  opacity?: number
} = {}): Promise<{ asset: EditorAsset; watermark: EditorWatermark; design: WatermarkDesign }> {
  const labels = watermarkLabels(project)
  const design = reserveWatermarkDesign(project.id, input.choice)
  const built = await ensureArtistSignatureWatermarkAsset({
    editorProjectId: project.id,
    artistName: input.artistName?.trim() || labels.artistName,
    subtitle: input.songTitle === undefined ? labels.songTitle : input.songTitle,
    design,
    outputDir: path.join(getUserDataPath(), 'editor-watermarks', project.id.replace(/[^a-zA-Z0-9_-]/g, '_')),
    corner: input.corner ?? 'top-right',
    scale: input.scale ?? scaleFor(project.timeline),
    opacity: input.opacity ?? 0.88,
    margin: 0.03,
  })
  return { asset: built.asset, watermark: built.watermark, design }
}

const STALE_SAVE_MS = 5_000
const freshMarks = new Map<string, { watermark: EditorWatermark; at: number }>()

/** Um salvamento que já estava a caminho quando a marca nasceu não a conhece; sem isto ele a apagaria de vez. */
export function keepFreshAutomaticWatermark(projectId: string, timeline: EditorTimeline): EditorTimeline {
  const fresh = freshMarks.get(projectId)
  if (!fresh) return timeline
  if (Date.now() - fresh.at > STALE_SAVE_MS) {
    freshMarks.delete(projectId)
    return timeline
  }
  return timeline.watermarks?.length ? timeline : { ...timeline, watermarks: [fresh.watermark] }
}

/** Grava sem marcar a montagem da IA como editada à mão. */
export function saveAutomaticWatermark(projectId: string, watermark: EditorWatermark): EditorProject | null {
  const latest = editorRepository.getProject(projectId)
  if (!latest || latest.timeline.watermarks.length > 0) return latest
  freshMarks.set(projectId, { watermark, at: Date.now() })
  const original = editorRepository.getAiOriginalTimeline(projectId)
  const timeline = { ...latest.timeline, watermarks: [watermark] }
  if (!original) return editorRepository.updateProject(projectId, { timeline, expectedVersion: latest.timelineVersion })
  editorRepository.commitProgressiveTimeline(
    projectId, timeline, original.watermarks.length ? original : { ...original, watermarks: [watermark] }, { preserveManualEditsFlag: true },
  )
  return editorRepository.getProject(projectId)
}

/** A IA troca a marca pela que desenhou; o estado anterior fica no histórico para desfazer. */
export async function applyDesignedWatermark(projectId: string, input: Parameters<typeof buildVideoWatermark>[1] & { requestId: string }) {
  const project = editorRepository.getProject(projectId)
  if (!project) throw new Error('Projeto do Editor não encontrado.')
  const built = await buildVideoWatermark(project, input)
  const latest = editorRepository.getProject(projectId)
  if (!latest) throw new Error('Projeto do Editor não encontrado.')
  editorRepository.saveTimelineSnapshot({
    projectId, version: latest.timelineVersion ?? 1, timeline: latest.timeline,
    label: 'Antes da nova marca d’água', requestId: input.requestId, actor: 'agent',
  })
  const [current, ...rest] = latest.timeline.watermarks
  const watermark = { ...built.watermark, ...(current ? { id: current.id } : {}) }
  const updated = editorRepository.updateProject(projectId, {
    timeline: { ...latest.timeline, watermarks: [watermark, ...rest] }, expectedVersion: latest.timelineVersion,
  })
  return { ...built, watermark, timelineVersion: updated?.timelineVersion ?? null }
}
