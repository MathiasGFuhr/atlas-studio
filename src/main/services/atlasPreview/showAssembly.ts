import path from 'node:path'
import { displayImage, type PreviewProject } from '../../../shared/atlasPreview/contracts'
import { showGains } from '../../../shared/atlasPreview/show'
import { showTimeline } from '../../../shared/atlasPreview/showTimeline'
import type { PreviewVideoFile } from '../../../shared/atlasPreview/videoProduction'
import type { EditorClipColorGrade } from '../../../shared/editor/types'
import { editorRepository } from '../../repositories/editorRepository'
import { importEditorMedia } from '../editor/editorMedia'
import { readPreviewPlan } from './AtlasPreviewService'
import { readVideoState, showView } from './PreviewShowService'
import { readShow, writeShow } from './PreviewShowStore'
import { videoColorFix } from './showColor'
import { measureLoudness } from './showLoudness'

const COLOR_WORKERS = 4
const assembling = new Set<string>()

/** Ajuste por cena; o que não der para medir fica com a cor original. */
async function colorFixes(songs: readonly { project: PreviewProject; videos: ReadonlyMap<string, PreviewVideoFile> }[]): Promise<Map<string, EditorClipColorGrade>> {
  const fixes = new Map<string, EditorClipColorGrade>()
  const pending = songs.flatMap(({ project, videos }) => project.scenes.flatMap((scene) => {
    const image = displayImage(scene), video = videos.get(scene.id)
    // Luzes que seguem a música mudam a cor de propósito.
    return image && video && !scene.stageLights ? [{ id: scene.id, image: image.path, video: video.path }] : []
  }))
  await Promise.all(Array.from({ length: COLOR_WORKERS }, async () => {
    for (let next = pending.shift(); next; next = pending.shift()) {
      const fix = await videoColorFix(next.image, next.video).catch(() => null)
      if (fix) fixes.set(next.id, fix)
    }
  }))
  return fixes
}

/** Um projeto novo do Editor com o show inteiro. Uma montagem anterior nunca é tocada. */
export async function assembleShow(id: string): Promise<{ editorProjectId: string }> {
  if (assembling.has(id)) throw new Error('O show já está sendo montado.')
  assembling.add(id)
  try {
    const show = readShow(id), { missing } = showView(show)
    if (missing.length) throw new Error(`Ainda faltam vídeos em: ${missing.join(', ')}.`)
    const songs = show.songs.map((song) => {
      const project = readPreviewPlan(song)
      const videos = new Map((readVideoState(song)?.scenes ?? []).flatMap((s) => (s.status === 'ready' && s.video ? [[s.sceneId, s.video] as const] : [])))
      return { project, videos }
    })
    const [gains, fixes] = await Promise.all([
      Promise.all(songs.map((s) => measureLoudness(s.project.masterPath))).then(showGains).catch(() => songs.map(() => 0)),
      colorFixes(songs),
    ])
    const built = showTimeline(songs.map((s, i) => ({ ...s, gainDb: gains[i]! })))

    const name = `Atlas Preview · ${show.name} · V${show.deliveryNumber}`
    // Uma tentativa que falhou no meio deixou o projeto vazio: é ele que recebe a montagem.
    const editor = editorRepository.listProjects().find((e) => e.name === name && !e.musicProjectId && !e.musicTrackId && !editorRepository.getProject(e.id)?.timeline.clips.length)
      ?? editorRepository.createProject({ name, aspect: '16:9', channelId: show.channelId })
    const files = songs.flatMap((s) => [s.project.masterPath, ...[...s.videos.values()].map((v) => v.path)])
    const imported = await importEditorMedia({ projectId: editor.id, paths: files, origin: 'file' })
    if (imported.errors.length || imported.assets.length !== files.length) throw new Error('Falha ao importar mídias no Editor: ' + imported.errors.join('; '))
    if (songs.some(({ project }) => readPreviewPlan(project.id).revision !== project.revision)) throw new Error('Uma música mudou durante a montagem. Monte de novo.')

    const bySource = new Map(imported.assets.map((a) => [path.resolve(a.sourcePath), a]))
    const clips = built.timeline.clips.map((c) => {
      const source = built.assets.get(c.assetId)
      if (!source) return c
      const asset = bySource.get(path.resolve(source.sourcePath)), colorGrade = fixes.get(c.id)
      if (!asset) throw new Error('Mídia não encontrada no Editor.')
      return { ...c, assetId: asset.id, sourceDuration: asset.duration, ...(colorGrade ? { colorGrade } : {}) }
    })
    const timeline = { ...built.timeline, clips }, current = editorRepository.getProject(editor.id)
    if (!current || current.timeline.clips.length) throw new Error('A timeline de destino foi alterada. Nenhuma edição manual foi sobrescrita.')
    if (!editorRepository.updateProject(editor.id, { timeline, expectedVersion: current.timelineVersion })) throw new Error('Não foi possível salvar a timeline no Editor.')
    editorRepository.recordAiAssembledTimeline(editor.id, timeline, { preserveExistingOriginal: false, resetManualEdits: true })
    // Relê: a ordem ou as filas podem ter mudado enquanto as mídias entravam.
    const latest = readShow(id)
    writeShow({ ...latest, editorProjectId: editor.id, deliveryNumber: latest.deliveryNumber + 1 })
    return { editorProjectId: editor.id }
  } finally { assembling.delete(id) }
}
