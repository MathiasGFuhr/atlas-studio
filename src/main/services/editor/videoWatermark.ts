/** Marca d'água de cada vídeo: o logotipo do artista com o nome da música. */
import path from 'node:path'
import { getUserDataPath } from '../../paths'
import { channelRepository } from '../../repositories/channelRepository'
import { editorRepository } from '../../repositories/editorRepository'
import { projectRepository } from '../../repositories/projectRepository'
import type { EditorAsset, EditorProject, EditorTimeline, EditorWatermark, EditorWatermarkCorner } from '../../../shared/editor/types'
import { isPlaceholderClip } from '../../../shared/editor/timelineOps'
import { assertNoAtlasVideoBranding } from '../../../shared/editor/brandPolicy'
import {
  pickWatermarkDesign, watermarkDesignKey, watermarkScaleFor, watermarkSongTitle, type WatermarkDesign, type WatermarkLayout,
} from '../../../shared/editor/watermarkDesign'
import { previewMusicProjectIdForEditor, previewOriginForEditor } from '../atlasPreview/previewEditorLink'
import { findArtistLogoFolder, usableArtistLogos } from './artistLogoLibrary'
import { ensureArtistSignatureWatermarkAsset, isLegacyGeneratedWatermark } from './artistWatermarkGenerator'
import { readEditorSetting, saveEditorSetting } from './editorAppSettings'

const DESIGNS_KEY = 'editor_watermark_designs:v2'
const MAX_REMEMBERED = 300
export const WATERMARK_FOLDER_PREFIX = 'editor_watermark_folder:v1:'

interface RememberedDesign { projectId: string; artist: string; design: WatermarkDesign }

/** Desenho deste vídeo. Fica registrado para os próximos do mesmo artista alternarem entre os logotipos dele. */
function reserveDesign(projectId: string, artist: string, logos: readonly string[], layout?: WatermarkLayout): WatermarkDesign {
  let used: RememberedDesign[] = []
  try {
    const parsed = JSON.parse(readEditorSetting(DESIGNS_KEY) ?? '[]') as RememberedDesign[]
    if (Array.isArray(parsed)) used = parsed.filter((item) => item?.projectId && item.design?.layout)
  } catch {
    /* sem histórico legível: o desenho ainda varia pela semente do vídeo */
  }
  const mine = used.find((item) => item.projectId === projectId && item.artist === artist)?.design
  const stillValid = mine && (mine.layout === 'logo' ? logos.includes(mine.logo ?? '') : logos.length === 0)
  if (mine && stillValid && !layout) return mine
  const others = used.filter((item) => item.projectId !== projectId)
  const design = pickWatermarkDesign(projectId, others.filter((item) => item.artist === artist).map((item) => watermarkDesignKey(item.design)), logos, { layout })
  try {
    saveEditorSetting(DESIGNS_KEY, JSON.stringify([...others, { projectId, artist, design }].slice(-MAX_REMEMBERED)))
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

const linkedMusic = (project: EditorProject) => {
  const id = project.musicProjectId ?? previewMusicProjectIdForEditor(project.id)
  const music = id ? projectRepository.get(id) : null
  return music && (project.musicProjectId || !project.channelId || !music.channelId || music.channelId === project.channelId) ? music : null
}

export function watermarkLabels(project: EditorProject): { artistName: string; songTitle: string | null } {
  const music = linkedMusic(project)
  const channelId = music?.channelId ?? project.channelId
  const artist = (channelId ? channelRepository.get(channelId)?.name : null)?.trim() || project.channelName?.trim() || ''
  const song = watermarkSongTitle(music?.name) ?? watermarkSongTitle(previewOriginForEditor(project.id)?.name) ?? watermarkSongTitle(project.name)
  if (!artist) return { artistName: song ?? '', songTitle: null }
  return { artistName: artist, songTitle: song && song.toLowerCase() !== artist.toLowerCase() ? song : null }
}

/** Logotipos do artista: os da pasta cadastrada no Editor ou, sem cadastro, os da pasta de marcas dentro da pasta dele. */
export function artistLogosFor(project: EditorProject) {
  const channelId = linkedMusic(project)?.channelId ?? project.channelId
  if (!channelId) return usableArtistLogos(null)
  return usableArtistLogos(readEditorSetting(WATERMARK_FOLDER_PREFIX + channelId) ?? findArtistLogoFolder(channelRepository.get(channelId)?.folderPath))
}

export async function buildVideoWatermark(project: EditorProject, input: {
  /** Sem escolha, o logotipo do artista; sem logotipo, uma composição de letra. */
  layout?: WatermarkLayout
  artistName?: string
  /** `null` deixa só o artista; ausente usa o nome da música. */
  songTitle?: string | null
  corner?: EditorWatermarkCorner
  scale?: number
  opacity?: number
  outputDir?: string
} = {}): Promise<{ asset: EditorAsset; watermark: EditorWatermark; design: WatermarkDesign }> {
  if (input.artistName !== undefined) assertNoAtlasVideoBranding(input.artistName, 'artistName')
  if (typeof input.songTitle === 'string') assertNoAtlasVideoBranding(input.songTitle, 'songTitle')
  const labels = watermarkLabels(project)
  const artistName = input.artistName?.trim() || labels.artistName
  const logos = await artistLogosFor(project)
  const design = reserveDesign(project.id, artistName.toLowerCase(), logos.map(({ file }) => path.basename(file)), input.layout)
  const built = await ensureArtistSignatureWatermarkAsset({
    editorProjectId: project.id,
    artistName,
    subtitle: input.songTitle === undefined ? labels.songTitle : watermarkSongTitle(input.songTitle),
    design,
    logo: logos.find(({ file }) => path.basename(file) === design.logo) ?? null,
    outputDir: input.outputDir ?? path.join(getUserDataPath(), 'editor-watermarks', project.id.replace(/[^a-zA-Z0-9_-]/g, '_')),
    corner: input.corner ?? 'top-right',
    opacity: input.opacity ?? 0.9,
    margin: 0.035,
  })
  const scale = input.scale ?? watermarkScaleFor(project.timeline.aspect, built.generated.width / built.generated.height)
  return { asset: built.asset, watermark: { ...built.watermark, scale }, design }
}

/** Marca automática antiga (iniciais em caixinha, nome interno do projeto) que ainda está nesta montagem. */
export function legacyWatermark(project: EditorProject): EditorWatermark | null {
  if (!project.timeline.watermarks.length) return null
  const old = new Set(editorRepository.listAssets(project.id).filter((a) => isLegacyGeneratedWatermark(a.sourcePath)).map((a) => a.id))
  return project.timeline.watermarks.find((w) => old.has(w.assetId)) ?? null
}

/** Troca a marca antiga pela nova no mesmo lugar, com ponto de retorno e sem marcar a montagem como editada à mão. */
export async function renewLegacyWatermark(project: EditorProject): Promise<EditorProject> {
  const old = legacyWatermark(project)
  if (!old) return project
  const built = await buildVideoWatermark(project, { corner: old.corner })
  const latest = editorRepository.getProject(project.id)
  // Sem o desenho novo (navegador indisponível), a marca de emergência não substitui nada.
  if (!latest?.timeline.watermarks.some((w) => w.assetId === old.assetId) || isLegacyGeneratedWatermark(built.asset.sourcePath)) return latest ?? project
  editorRepository.saveTimelineSnapshot({
    projectId: project.id, version: latest.timelineVersion ?? 1, timeline: latest.timeline,
    label: 'Antes da nova marca d’água', requestId: `renew-watermark:${old.assetId}`, actor: 'agent',
  })
  const { scale, margin } = built.watermark
  const renew = (timeline: EditorTimeline): EditorTimeline => ({
    ...timeline, watermarks: timeline.watermarks.map((w) => (w.assetId === old.assetId ? { ...w, assetId: built.asset.id, scale, margin } : w)),
  })
  freshMarks.set(project.id, { watermark: { ...old, assetId: built.asset.id, scale, margin }, replaced: old.assetId, at: Date.now() })
  const original = editorRepository.getAiOriginalTimeline(project.id)
  if (!original) return editorRepository.updateProject(project.id, { timeline: renew(latest.timeline), expectedVersion: latest.timelineVersion }) ?? latest
  editorRepository.commitProgressiveTimeline(project.id, renew(latest.timeline), renew(original), { preserveManualEditsFlag: true })
  return editorRepository.getProject(project.id) ?? latest
}

const STALE_SAVE_MS = 5_000
const freshMarks = new Map<string, { watermark: EditorWatermark; replaced?: string; at: number }>()

/** Um salvamento que já estava a caminho quando a marca nasceu não a conhece; sem isto ele a apagaria de vez. */
export function keepFreshAutomaticWatermark(projectId: string, timeline: EditorTimeline): EditorTimeline {
  const fresh = freshMarks.get(projectId)
  if (!fresh) return timeline
  if (Date.now() - fresh.at > STALE_SAVE_MS) {
    freshMarks.delete(projectId)
    return timeline
  }
  if (!timeline.watermarks?.length) return { ...timeline, watermarks: [fresh.watermark] }
  if (!timeline.watermarks.some((w) => w.assetId === fresh.replaced)) return timeline
  const { assetId, scale, margin } = fresh.watermark
  return { ...timeline, watermarks: timeline.watermarks.map((w) => (w.assetId === fresh.replaced ? { ...w, assetId, scale, margin } : w)) }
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
