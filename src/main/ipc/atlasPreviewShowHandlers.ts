import { ipcMain, shell } from 'electron'
import { z } from 'zod'
import { IPC } from '../../shared/types'
import { PreviewAutomaticConfigSchema } from '../../shared/atlasPreview/contracts'
import { SHOW_COMMON_PRESET, SHOW_MAX_SONGS, SHOW_PRESET } from '../../shared/atlasPreview/show'
import { logger } from '../services/logging/logger'
import { createShow, deleteShow, getShow, reorderShow, showView } from '../services/atlasPreview/PreviewShowService'
import { listShows, readShow } from '../services/atlasPreview/PreviewShowStore'
import { assertPreviewConceptIdle } from '../services/atlasPreview/previewConceptService'
import { acceptVideo } from '../services/atlasPreview/previewVideoReview'
import { cancelPreviewVoices, listenPreviewVoices, type PreviewVoiceDeps } from '../services/atlasPreview/previewVoiceService'
import { assembleShow } from '../services/atlasPreview/showAssembly'
import { approveShowProof, pauseShowImages, pauseShowVideos, restoreShows, resumeShowImages, setShowRunnerDeps, startShowProof, startShowVideos, wakeShow } from '../services/atlasPreview/showRunner'
import { applyShowVisual, startShow } from '../services/atlasPreview/showVisual'
import type { NeuralChatRuntimeDeps } from '../services/neural/NeuralChatService'

const id = z.string().regex(/^[a-zA-Z0-9_-]{1,96}$/)
const songs = z.array(id).min(1).max(SHOW_MAX_SONGS)
const preset = z.enum([SHOW_PRESET, SHOW_COMMON_PRESET])
const flowVideoModel = z.string().trim().min(1).max(120).optional()
/** Gasto só com confirmação explícita. */
const confirmed = z.literal(true)
const create = z.object({ name: z.string().max(120), songs: z.array(z.object({ projectId: id, trackId: id }).strict()).max(SHOW_MAX_SONGS), secondaryChannelId: id.nullable() }).strict()

export function registerAtlasPreviewShowHandlers(deps: NeuralChatRuntimeDeps & PreviewVoiceDeps): void {
  setShowRunnerDeps(deps)
  // Um show guardado com defeito nunca impede o app de abrir.
  void Promise.resolve(restoreShows()).catch((error) => logger.warn('atlas_preview.shows_not_restored', { message: error instanceof Error ? error.message : String(error) }))
  ipcMain.handle(IPC.atlasPreviewShows.list, async () => listShows().map(showView))
  ipcMain.handle(IPC.atlasPreviewShows.create, async (_e, input) => {
    const data = create.parse(input), created = await createShow(data)
    // As músicas já existem: se a escuta não começar, cada uma oferece tentar de novo.
    for (const song of created.show.songs) {
      try { listenPreviewVoices(song, data.secondaryChannelId, deps) } catch (error) { logger.warn('atlas_preview.voice_listen_not_started', { message: error instanceof Error ? error.message : String(error) }) }
    }
    return created
  })
  ipcMain.handle(IPC.atlasPreviewShows.get, async (_e, show) => {
    const view = getShow(id.parse(show))
    // Conferência interrompida ao fechar o Atlas: continua quando a pessoa abre o show.
    if (view?.songs?.some((s) => s.pending)) wakeShow(view.show.id)
    return view
  })
  ipcMain.handle(IPC.atlasPreviewShows.reorder, async (_e, show, order) => reorderShow(id.parse(show), songs.parse(order)))
  ipcMain.handle(IPC.atlasPreviewShows.start, async (_e, show, revision, config, paid, consent) => {
    const view = await startShow(id.parse(show), z.number().int().positive().parse(revision), PreviewAutomaticConfigSchema.parse(config), confirmed.parse(paid), confirmed.parse(consent))
    wakeShow(view.show.id)
    return view
  })
  ipcMain.handle(IPC.atlasPreviewShows.pauseImages, async (_e, show) => pauseShowImages(id.parse(show)))
  ipcMain.handle(IPC.atlasPreviewShows.resumeImages, async (_e, show, paid, consent) => resumeShowImages(id.parse(show), confirmed.parse(paid), confirmed.parse(consent)))
  ipcMain.handle(IPC.atlasPreviewShows.applyVisual, async (_e, show, song) => applyShowVisual(id.parse(show), id.parse(song)))
  ipcMain.handle(IPC.atlasPreviewShows.startProof, async (_e, show, ok, recipe, videoModel) => startShowProof(id.parse(show), confirmed.parse(ok), preset.optional().parse(recipe), flowVideoModel.parse(videoModel)))
  ipcMain.handle(IPC.atlasPreviewShows.approveProof, async (_e, show, recipe) => approveShowProof(id.parse(show), preset.parse(recipe)))
  ipcMain.handle(IPC.atlasPreviewShows.startVideos, async (_e, show, ok, videoModel) => startShowVideos(id.parse(show), confirmed.parse(ok), flowVideoModel.parse(videoModel)))
  ipcMain.handle(IPC.atlasPreviewShows.pauseVideos, async (_e, show) => pauseShowVideos(id.parse(show)))
  ipcMain.handle(IPC.atlasPreviewShows.acceptVideo, async (_e, show, song, scene) => {
    const showId = id.parse(show), previewId = id.parse(song)
    if (!readShow(showId).songs.includes(previewId)) throw new Error('Música não encontrada neste show.')
    acceptVideo(previewId, id.parse(scene))
    return getShow(showId)
  })
  ipcMain.handle(IPC.atlasPreviewShows.assemble, async (_e, show) => assembleShow(id.parse(show)))
  ipcMain.handle(IPC.atlasPreviewShows.remove, async (_e, show) => {
    const showId = id.parse(show), list = readShow(showId).songs
    list.forEach(assertPreviewConceptIdle)
    list.forEach((song) => cancelPreviewVoices(song))
    await deleteShow(showId, (dir) => shell.trashItem(dir))
  })
}
