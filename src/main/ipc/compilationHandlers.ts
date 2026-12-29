import { BrowserWindow, dialog, ipcMain } from 'electron'
import { z } from 'zod'
import { ATLAS_AI_PROVIDER_IDS } from '../../shared/ai/providers'
import { IPC } from '../../shared/types'
import { ownerStationGate } from '../services/security/ownerStationGate'
import type { NeuralChatRuntimeDeps } from '../services/neural/NeuralChatService'
import {
  applyCompilationThumb,
  buildCompilationEditorProject,
  createCompilation,
  deleteCompilation,
  generateCompilationTexts,
  generateCompilationThumbs,
  getCompilationWorkspace,
  importCompilationImage,
  previewCompilationSelection,
  scheduleCompilationInCalendar,
  updateCompilation,
} from '../services/compilations/CompilationService'

const IdSchema = z.string().trim().min(1).max(128)
const OptionalChannelIdSchema = z.string().trim().min(1).max(128).nullable().optional()
const VisualModeSchema = z.enum(['single_image', 'per_track_image'])
const VisualPresetSchema = z.enum(['cinema_breathing', 'warm_glow', 'vintage_film', 'minimal_clean'])
const StatusSchema = z.enum(['draft', 'ready', 'scheduled', 'published'])
const VideoStatusSchema = z.enum(['colocando', 'editando', 'agendando', 'publicado'])

const TrackInputSchema = z.object({
  trackId: IdSchema,
  projectId: z.string().trim().max(128).nullable().optional(),
  title: z.string().max(240).optional(),
  audioPath: z.string().max(1024).optional(),
  durationSec: z.number().min(0).max(86400).optional(),
  imagePath: z.string().max(1024).nullable().optional(),
})

const PreviewSelectionSchema = z
  .object({
    channelId: OptionalChannelIdSchema,
    count: z.number().int().min(1).max(15).optional(),
    maxOverlapWithPrevious: z.number().int().min(0).max(2).optional(),
    pinnedTrackIds: z.array(IdSchema).max(15).optional(),
    excludedTrackIds: z.array(IdSchema).max(200).optional(),
    trackGapSec: z.number().min(0).max(10).optional(),
    seed: z.number().optional(),
    excludeCompilationId: z.string().trim().max(128).nullable().optional(),
  })
  .strict()

const CreateCompilationSchema = z
  .object({
    channelId: OptionalChannelIdSchema,
    name: z.string().max(240).optional(),
    count: z.number().int().min(1).max(15).optional(),
    maxOverlapWithPrevious: z.number().int().min(0).max(2).optional(),
    visualMode: VisualModeSchema.optional(),
    visualPreset: VisualPresetSchema.optional(),
    showTrackTitles: z.boolean().optional(),
    trackGapSec: z.number().min(0).max(10).optional(),
    fadeSec: z.number().min(0).max(5).optional(),
    tracks: z.array(TrackInputSchema).max(20).optional(),
    scheduledDate: z.string().max(32).nullable().optional(),
    singleImagePath: z.string().max(1024).nullable().optional(),
    notes: z.string().max(4000).optional(),
  })
  .strict()

const UpdateCompilationSchema = z
  .object({
    id: IdSchema,
    patch: z
      .object({
        name: z.string().max(240).optional(),
        status: StatusSchema.optional(),
        visualMode: VisualModeSchema.optional(),
        visualPreset: VisualPresetSchema.optional(),
        showTrackTitles: z.boolean().optional(),
        trackGapSec: z.number().min(0).max(10).optional(),
        fadeSec: z.number().min(0).max(5).optional(),
        tracks: z.array(TrackInputSchema).max(20).optional(),
        selectedTitle: z.string().max(240).optional(),
        description: z.string().max(8000).optional(),
        hashtags: z.string().max(500).optional(),
        tags: z.string().max(1500).optional(),
        scheduledDate: z.string().max(32).nullable().optional(),
        notes: z.string().max(4000).optional(),
        singleImagePath: z.string().max(1024).nullable().optional(),
        selectedThumbPath: z.string().max(1024).nullable().optional(),
        rebuildDescriptionChapters: z.boolean().optional(),
      })
      .strict(),
  })
  .strict()

const AtlasAiProviderSchema = z.enum(ATLAS_AI_PROVIDER_IDS)

const GenerateTextsSchema = z.union([
  IdSchema.transform((id) => ({ id, provider: undefined as (typeof ATLAS_AI_PROVIDER_IDS)[number] | null | undefined })),
  z
    .object({
      id: IdSchema,
      provider: AtlasAiProviderSchema.nullable().optional(),
    })
    .strict(),
])

const GenerateThumbsSchema = z
  .object({
    id: IdSchema,
    retryArtId: z.string().trim().min(1).max(128).optional(),
    provider: AtlasAiProviderSchema.nullable().optional(),
    confirmedPaidRun: z.boolean(),
    uploadConsent: z.boolean(),
  })
  .strict()

const ApplyThumbSchema = z
  .object({
    id: IdSchema,
    artId: IdSchema,
    alsoUseAsSingleImage: z.boolean().optional(),
  })
  .strict()

const PickImageSchema = z
  .object({
    id: IdSchema,
    target: z.enum(['thumb', 'single_image', 'track_image']),
    trackId: z.string().trim().min(1).max(128).optional(),
  })
  .strict()

const BuildEditorSchema = z
  .object({
    id: IdSchema,
    recreate: z.boolean().optional(),
  })
  .strict()

const ScheduleSchema = z
  .object({
    id: IdSchema,
    scheduledDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    status: VideoStatusSchema.optional(),
  })
  .strict()

let compilationHandlersRegistered = false

export function registerCompilationHandlers(deps: NeuralChatRuntimeDeps): void {
  if (compilationHandlersRegistered) return

  ipcMain.handle(IPC.compilations.getWorkspace, async (_event, channelId?: unknown) => {
    await ownerStationGate.assertAllowed()
    const parsedChannelId = OptionalChannelIdSchema.parse(channelId)
    return getCompilationWorkspace(parsedChannelId)
  })

  ipcMain.handle(IPC.compilations.previewSelection, async (_event, rawInput: unknown) => {
    await ownerStationGate.assertAllowed()
    const input = PreviewSelectionSchema.parse(rawInput ?? {})
    return previewCompilationSelection(input)
  })

  ipcMain.handle(IPC.compilations.create, async (_event, rawInput: unknown) => {
    await ownerStationGate.assertAllowed()
    const input = CreateCompilationSchema.parse(rawInput ?? {})
    return createCompilation(input)
  })

  ipcMain.handle(IPC.compilations.update, async (_event, rawInput: unknown) => {
    await ownerStationGate.assertAllowed()
    const { id, patch } = UpdateCompilationSchema.parse(rawInput)
    return updateCompilation(id, patch)
  })

  ipcMain.handle(IPC.compilations.remove, async (_event, rawId: unknown) => {
    await ownerStationGate.assertAllowed()
    const id = IdSchema.parse(rawId)
    return deleteCompilation(id)
  })

  ipcMain.handle(IPC.compilations.generateTexts, async (_event, rawInput: unknown) => {
    await ownerStationGate.assertAllowed()
    const { id, provider } = GenerateTextsSchema.parse(rawInput)
    return generateCompilationTexts(id, deps, { provider })
  })

  ipcMain.handle(IPC.compilations.generateThumbs, async (_event, rawInput: unknown) => {
    await ownerStationGate.assertAllowed()
    const { id, retryArtId, provider, confirmedPaidRun, uploadConsent } = GenerateThumbsSchema.parse(rawInput)
    return generateCompilationThumbs(id, { retryArtId, provider, confirmedPaidRun, uploadConsent }, deps)
  })

  ipcMain.handle(IPC.compilations.applyThumb, async (_event, rawInput: unknown) => {
    await ownerStationGate.assertAllowed()
    const { id, artId, alsoUseAsSingleImage } = ApplyThumbSchema.parse(rawInput)
    return applyCompilationThumb(id, artId, { alsoUseAsSingleImage })
  })

  ipcMain.handle(IPC.compilations.pickImage, async (_event, rawInput: unknown) => {
    await ownerStationGate.assertAllowed()
    const { id, target, trackId } = PickImageSchema.parse(rawInput)
    const parent = BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0]
    const options: Electron.OpenDialogOptions = {
      title:
        target === 'thumb'
          ? 'Escolher thumbnail 16:9 da coletânea'
          : target === 'single_image'
            ? 'Escolher imagem fixa para o vídeo'
            : 'Escolher imagem da música',
      properties: ['openFile'],
      filters: [{ name: 'Imagens', extensions: ['png', 'jpg', 'jpeg', 'webp', 'gif'] }],
    }
    const result = parent ? await dialog.showOpenDialog(parent, options) : await dialog.showOpenDialog(options)
    if (result.canceled || !result.filePaths[0]) return null
    return importCompilationImage(id, { target, filePath: result.filePaths[0], trackId })
  })

  ipcMain.handle(IPC.compilations.buildEditorProject, async (_event, rawInput: unknown) => {
    await ownerStationGate.assertAllowed()
    const { id, recreate } = BuildEditorSchema.parse(rawInput)
    return buildCompilationEditorProject(id, { recreate })
  })

  ipcMain.handle(IPC.compilations.scheduleInCalendar, async (_event, rawInput: unknown) => {
    await ownerStationGate.assertAllowed()
    const { id, scheduledDate, status } = ScheduleSchema.parse(rawInput)
    return scheduleCompilationInCalendar(id, { scheduledDate, status })
  })

  compilationHandlersRegistered = true
}
