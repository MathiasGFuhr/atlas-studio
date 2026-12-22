import { ipcMain, shell } from 'electron'
import { z } from 'zod'
import { IPC } from '../../shared/types'
import { SEEDANCE_FORMATS, SEEDANCE_ROLES, SEEDANCE_SHOTS, SEEDANCE_VOCALIST_FOCUSES } from '../../shared/seedance/director'
import { ownerStationGate } from '../services/security/ownerStationGate'
import { analyzeSeedanceMusic, approveSeedanceReference, generateSeedanceReference, getSeedanceWorkspace, importSeedanceReference, importSeedanceVideo, sendSeedanceReferencesToFlow, syncSeedanceFlowApproved, updateSeedanceConfig, updateSeedanceScene } from '../services/seedance/SeedanceDirectorService'

const project = z.string().regex(/^[a-zA-Z0-9_-]{1,96}$/)
const file = z.string().trim().min(1).max(2000)
const role = z.enum(SEEDANCE_ROLES)
const ref = z.object({ projectId: project, role }).strict()
const analyze = z.object({
  projectId: project, audioPath: file, brief: z.string().trim().max(1600), language: z.enum(['pt', 'en', 'es', 'auto']),
  audience: z.boolean().optional(), withBand: z.boolean().optional(), duo: z.boolean().optional(),
  format: z.enum(SEEDANCE_FORMATS).optional(),
  secondaryChannelId: z.string().regex(/^[a-zA-Z0-9_-]{1,96}$/).nullable().optional(),
}).strict()
const updateConfig = z.object({
  projectId: project, brief: z.string().trim().max(1600),
  audience: z.boolean(), withBand: z.boolean(), duo: z.boolean(),
  format: z.enum(SEEDANCE_FORMATS),
  secondaryChannelId: z.string().regex(/^[a-zA-Z0-9_-]{1,96}$/).nullable().optional(),
}).strict()
let registered = false
export function registerSeedanceHandlers() {
  if (registered) return
  // Every endpoint fails closed in Main, not only the menu or route.
  ipcMain.handle(IPC.seedance.getWorkspace, async (_e, input: unknown) => {
    await ownerStationGate.assertAllowed()
    return getSeedanceWorkspace(project.parse(input))
  })
  ipcMain.handle(IPC.seedance.analyze, async (_e, input: unknown) => {
    await ownerStationGate.assertAllowed()
    return analyzeSeedanceMusic(analyze.parse(input))
  })
  ipcMain.handle(IPC.seedance.updateConfig, async (_e, input: unknown) => {
    await ownerStationGate.assertAllowed()
    return updateSeedanceConfig(updateConfig.parse(input))
  })
  ipcMain.handle(IPC.seedance.importReference, async (_e, input: unknown) => {
    await ownerStationGate.assertAllowed()
    const data = ref.extend({ filePath: file, asSource: z.boolean() }).parse(input)
    return importSeedanceReference(data.projectId, data.role, data.filePath, data.asSource)
  })
  ipcMain.handle(IPC.seedance.generateReference, async (_e, input: unknown) => {
    await ownerStationGate.assertAllowed()
    const data = ref.extend({ confirmed: z.literal(true) }).parse(input)
    return generateSeedanceReference(data.projectId, data.role)
  })
  ipcMain.handle(IPC.seedance.sendToFlow, async (_e, input: unknown) => {
    await ownerStationGate.assertAllowed()
    const data = z.object({
      projectId: project,
      role: role.optional(),
      autoStart: z.boolean().optional(),
    }).strict().parse(input)
    return sendSeedanceReferencesToFlow(data)
  })
  ipcMain.handle(IPC.seedance.syncFlow, async (_e, input: unknown) => {
    await ownerStationGate.assertAllowed()
    return syncSeedanceFlowApproved(project.parse(input))
  })
  ipcMain.handle(IPC.seedance.approveReference, async (_e, input: unknown) => {
    await ownerStationGate.assertAllowed()
    const data = ref.extend({ assetId: z.string().min(1).max(128) }).parse(input)
    return approveSeedanceReference(data.projectId, data.role, data.assetId)
  })
  ipcMain.handle(IPC.seedance.updateScene, async (_e, input: unknown) => {
    await ownerStationGate.assertAllowed()
    const data = z.object({
      projectId: project, sceneId: z.string().regex(/^\d{3,4}$/),
      shot: z.enum(SEEDANCE_SHOTS).optional(),
      vocalist: z.enum(SEEDANCE_VOCALIST_FOCUSES).optional(),
      prompt: z.string().trim().min(20).max(12000).optional(),
    }).strict().parse(input)
    return updateSeedanceScene(data.projectId, data.sceneId, { shot: data.shot, vocalist: data.vocalist, prompt: data.prompt })
  })
  ipcMain.handle(IPC.seedance.importVideo, async (_e, input: unknown) => {
    await ownerStationGate.assertAllowed()
    const data = z.object({ projectId: project, sceneId: z.string().regex(/^\d{3,4}$/), filePath: file }).strict().parse(input)
    return importSeedanceVideo(data.projectId, data.sceneId, data.filePath)
  })
  ipcMain.handle(IPC.seedance.openFolder, async (_e, input: unknown) => {
    await ownerStationGate.assertAllowed()
    const workspace = getSeedanceWorkspace(project.parse(input))
    if (!workspace.plan) throw new Error('Prepare uma música primeiro.')
    const error = await shell.openPath(workspace.plan.directory)
    if (error) throw new Error(error)
    return true
  })
}
