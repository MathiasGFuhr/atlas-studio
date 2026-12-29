import { BrowserWindow, ipcMain } from 'electron'
import { z } from 'zod'
import { ATLAS_AI_PROVIDER_IDS } from '../../shared/ai/providers'
import { IPC } from '../../shared/types'
import type { LiveDirectorProjectPlan } from '../../shared/liveDirector/contracts'
import { ownerStationGate } from '../services/security/ownerStationGate'
import {
  listLiveDirectorActiveTasks,
  subscribeLiveDirectorTaskEvents,
} from '../services/liveDirector/liveDirectorTaskRegistry'
import {
  analyzeLiveDirectorMusic,
  assembleLiveDirectorEditorTimeline,
  generateLiveDirectorSceneTakes,
  listLiveDirectorSceneTakes,
  selectLiveDirectorSceneTake,
  deleteLiveDirectorShow,
  exportLiveDirectorDualAudios,
  generateLiveDirectorDirection,
  getLiveDirectorNeuralPanel,
  getLiveDirectorWorkspace,
  importLiveDirectorTrack,
  prepareLiveDirectorInstrumental,
  prepareLiveDirectorLipSyncQueue,
  proposeLiveDirectorConcepts,
  refineLiveDirectorScene,
  reviewLiveDirectorNeuralRule,
  saveLiveDirectorNeuralRule,
  saveLiveDirectorPlan,
  sendLiveDirectorToFlow,
  syncLiveDirectorFlowOutputs,
  type LiveDirectorRuntimeDeps,
} from '../services/liveDirector/LiveDirectorService'

const ProjectIdSchema = z.string().regex(/^[a-zA-Z0-9_-]{1,96}$/)
const ProviderSchema = z.enum(ATLAS_AI_PROVIDER_IDS)

const ProposeConceptsSchema = z
  .object({
    projectId: ProjectIdSchema,
    trackId: z.string().min(1).max(128),
    provider: ProviderSchema,
    userBrief: z.string().max(1200).optional(),
  })
  .strict()

const GenerateDirectionSchema = z
  .object({
    projectId: ProjectIdSchema,
    trackId: z.string().min(1).max(128),
    provider: ProviderSchema,
    extraNotes: z.string().max(1600).optional(),
  })
  .strict()

const RefineSceneSchema = z
  .object({
    projectId: ProjectIdSchema,
    provider: ProviderSchema,
    layer: z.enum(['A', 'B']),
    sceneId: z.string().min(1).max(128),
    instruction: z.string().trim().min(1).max(1200),
  })
  .strict()

const SendToFlowSchema = z
  .object({
    projectId: ProjectIdSchema,
    target: z.enum([
      'references',
      'references_sheets',
      'references_stage',
      'layerA_frames',
      'layerB_frames',
      'all_frames',
      'layerB_videos',
    ]),
    autoStart: z.boolean().optional(),
  })
  .strict()

const PrepareLipSyncSchema = z
  .object({
    projectId: ProjectIdSchema,
    trackId: z.string().min(1).max(128),
    layer: z.enum(['A', 'B', 'AB']),
  })
  .strict()

const PrepareInstrumentalSchema = z
  .object({
    projectId: ProjectIdSchema,
    trackId: z.string().min(1).max(128),
    uploadedFilePath: z.string().min(1).max(1000).nullable().optional(),
    clearUploaded: z.boolean().optional(),
  })
  .strict()

const ExportDualAudiosSchema = z
  .object({
    projectId: ProjectIdSchema,
    trackId: z.string().min(1).max(128),
  })
  .strict()

const AnalyzeMusicSchema = z
  .object({
    projectId: ProjectIdSchema,
    trackId: z.string().min(1).max(128),
    language: z.enum(['pt', 'en', 'es', 'de', 'fr', 'auto']),
    maxCutSec: z.number().int().min(4).max(25),
    autoSeparateInstrumental: z.boolean().optional(),
  })
  .strict()

const ImportTrackSchema = z
  .object({
    projectId: ProjectIdSchema,
    filePath: z.string().min(1).max(1200),
    autoSeparateInstrumental: z.boolean().optional(),
  })
  .strict()

const SaveNeuralRuleSchema = z
  .object({
    projectId: ProjectIdSchema,
    scope: z.enum(['user', 'artist', 'project']),
    category: z.string().trim().min(1).max(80),
    title: z.string().trim().min(1).max(120),
    text: z.string().trim().min(3).max(900),
    confirmImmediately: z.boolean().optional(),
    rejectedImagePath: z.string().max(1200).nullable().optional(),
    rejectedSceneNumber: z.number().int().min(1).max(999).nullable().optional(),
  })
  .strict()

const ReviewNeuralRuleSchema = z
  .object({
    projectId: ProjectIdSchema,
    memoryId: z.string().trim().min(1).max(128),
    expectedRevision: z.string().trim().min(8).max(128),
    decision: z.enum(['confirmed', 'dismissed', 'deleted']),
  })
  .strict()

let registered = false
let runtimeDeps: LiveDirectorRuntimeDeps = {}

export function registerLiveDirectorHandlers(deps?: LiveDirectorRuntimeDeps): void {
  if (deps) runtimeDeps = deps
  if (registered) return

  ipcMain.handle(IPC.liveDirector.getWorkspace, async (_e, projectId: unknown) => {
    await ownerStationGate.assertAllowed()
    const cleanId = ProjectIdSchema.parse(projectId)
    return getLiveDirectorWorkspace(cleanId, runtimeDeps)
  })

  ipcMain.handle(IPC.liveDirector.savePlan, async (_e, projectId: unknown, plan: unknown) => {
    await ownerStationGate.assertAllowed()
    const cleanId = ProjectIdSchema.parse(projectId)
    if (!plan || typeof plan !== 'object' || (plan as LiveDirectorProjectPlan).schemaVersion !== 1) {
      throw new Error('Plano do Live Director inválido.')
    }
    return saveLiveDirectorPlan(cleanId, plan as LiveDirectorProjectPlan, runtimeDeps)
  })

  ipcMain.handle(IPC.liveDirector.proposeConcepts, async (_e, input: unknown) => {
    await ownerStationGate.assertAllowed()
    const parsed = ProposeConceptsSchema.parse(input)
    return proposeLiveDirectorConcepts(parsed, runtimeDeps)
  })

  ipcMain.handle(IPC.liveDirector.generateDirection, async (_e, input: unknown) => {
    await ownerStationGate.assertAllowed()
    const parsed = GenerateDirectionSchema.parse(input)
    return generateLiveDirectorDirection(parsed, runtimeDeps)
  })

  ipcMain.handle(IPC.liveDirector.refineScene, async (_e, input: unknown) => {
    await ownerStationGate.assertAllowed()
    const parsed = RefineSceneSchema.parse(input)
    return refineLiveDirectorScene(parsed, runtimeDeps)
  })

  ipcMain.handle(IPC.liveDirector.sendToFlow, async (_e, input: unknown) => {
    await ownerStationGate.assertAllowed()
    const parsed = SendToFlowSchema.parse(input)
    return sendLiveDirectorToFlow(parsed, runtimeDeps)
  })

  ipcMain.handle(IPC.liveDirector.syncFlowApproved, async (_e, projectId: unknown) => {
    await ownerStationGate.assertAllowed()
    const cleanId = ProjectIdSchema.parse(projectId)
    return syncLiveDirectorFlowOutputs(cleanId, runtimeDeps)
  })

  ipcMain.handle(IPC.liveDirector.prepareLipSyncQueue, async (_e, input: unknown) => {
    await ownerStationGate.assertAllowed()
    const parsed = PrepareLipSyncSchema.parse(input)
    return prepareLiveDirectorLipSyncQueue(parsed, runtimeDeps)
  })

  ipcMain.handle(IPC.liveDirector.prepareInstrumental, async (_e, input: unknown) => {
    await ownerStationGate.assertAllowed()
    const parsed = PrepareInstrumentalSchema.parse(input)
    return prepareLiveDirectorInstrumental(parsed, runtimeDeps)
  })

  ipcMain.handle(IPC.liveDirector.exportDualAudios, async (_e, input: unknown) => {
    await ownerStationGate.assertAllowed()
    const parsed = ExportDualAudiosSchema.parse(input)
    return exportLiveDirectorDualAudios(parsed, runtimeDeps)
  })

  ipcMain.handle(IPC.liveDirector.analyzeMusic, async (_e, input: unknown) => {
    await ownerStationGate.assertAllowed()
    const parsed = AnalyzeMusicSchema.parse(input)
    return analyzeLiveDirectorMusic(parsed, runtimeDeps)
  })

  ipcMain.handle(IPC.liveDirector.importTrack, async (_e, input: unknown) => {
    await ownerStationGate.assertAllowed()
    const parsed = ImportTrackSchema.parse(input)
    return importLiveDirectorTrack(parsed, runtimeDeps)
  })

  ipcMain.handle(IPC.liveDirector.getNeuralPanel, async (_e, projectId: unknown) => {
    await ownerStationGate.assertAllowed()
    const cleanId = ProjectIdSchema.parse(projectId)
    return getLiveDirectorNeuralPanel(cleanId, runtimeDeps)
  })

  ipcMain.handle(IPC.liveDirector.saveNeuralRule, async (_e, input: unknown) => {
    await ownerStationGate.assertAllowed()
    const parsed = SaveNeuralRuleSchema.parse(input)
    return saveLiveDirectorNeuralRule(parsed, runtimeDeps)
  })

  ipcMain.handle(IPC.liveDirector.reviewNeuralRule, async (_e, input: unknown) => {
    await ownerStationGate.assertAllowed()
    const parsed = ReviewNeuralRuleSchema.parse(input)
    return reviewLiveDirectorNeuralRule(parsed, runtimeDeps)
  })

  ipcMain.handle(IPC.liveDirector.deleteShow, async (_e, projectId: unknown) => {
    await ownerStationGate.assertAllowed()
    const cleanId = ProjectIdSchema.parse(projectId)
    return deleteLiveDirectorShow(cleanId, runtimeDeps)
  })

  ipcMain.handle(IPC.liveDirector.assembleEditor, async (_e, projectId: unknown) => {
    await ownerStationGate.assertAllowed()
    const cleanId = ProjectIdSchema.parse(projectId)
    return assembleLiveDirectorEditorTimeline(cleanId, runtimeDeps)
  })

  ipcMain.handle(IPC.liveDirector.listSceneTakes, async (_e, projectId: unknown) => {
    await ownerStationGate.assertAllowed()
    return listLiveDirectorSceneTakes(ProjectIdSchema.parse(projectId), runtimeDeps)
  })

  ipcMain.handle(IPC.liveDirector.selectSceneTake, async (_e, projectId: unknown, sceneId: unknown, takePath: unknown) => {
    await ownerStationGate.assertAllowed()
    if (typeof sceneId !== 'string' || typeof takePath !== 'string') throw new Error('Take inválido.')
    return selectLiveDirectorSceneTake(ProjectIdSchema.parse(projectId), sceneId, takePath, runtimeDeps)
  })

  ipcMain.handle(IPC.liveDirector.generateSceneTakes, async (_e, projectId: unknown, sceneId: unknown) => {
    await ownerStationGate.assertAllowed()
    if (typeof sceneId !== 'string') throw new Error('Cena inválida.')
    return generateLiveDirectorSceneTakes(ProjectIdSchema.parse(projectId), sceneId, runtimeDeps)
  })

  ipcMain.handle(IPC.liveDirector.listTasks, async (_e, projectId?: unknown) => {
    await ownerStationGate.assertAllowed()
    const cleanId = projectId === undefined || projectId === null || projectId === '' ? null : ProjectIdSchema.parse(projectId)
    return listLiveDirectorActiveTasks(cleanId)
  })

  subscribeLiveDirectorTaskEvents((task) => {
    try {
      for (const win of BrowserWindow.getAllWindows()) {
        if (!win.isDestroyed()) {
          win.webContents.send(IPC.liveDirector.taskEvent, task)
        }
      }
    } catch {
      /* ambiente headless/teste sem BrowserWindow */
    }
  })

  registered = true
}
