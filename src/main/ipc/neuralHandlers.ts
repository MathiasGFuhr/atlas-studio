import { ipcMain } from 'electron'
import { z } from 'zod'
import { IPC } from '../../shared/types'
import { NEURAL_KNOWLEDGE_FORMATS } from '../../shared/neural/contracts'
import { inspectNeuralVideo } from '../services/neural/NeuralVisionInspection'
import { readNeuralVisionCatalog } from '../services/neural/NeuralVisionCatalog'
import { readNeuralKnowledge } from '../services/neural/NeuralKnowledgeService'
import { exportNeuralMemories,importNeuralMemories } from '../services/neural/NeuralMemoryTransferService'
import { projectNeuralGraph } from '../services/neural/NeuralGraphProjectionService'
import { resolveNeuralOwner } from '../services/neural/NeuralIdentity'
import { listNeuralLibrary, createNeuralMemory, reviewNeuralMemory } from '../services/neural/NeuralMemoryLibrary'
import { listNeuralContinuity, prepareNeuralHandoff } from '../services/neural/NeuralContinuityService'
import { readNeuralSnapshot, setNeuralEnabled, setNeuralContinuityEnabled, setNeuralFeature } from '../services/neural/NeuralAccessPolicy'

const SetEnabledSchema = z.object({
  expectedAccountId: z.string().min(1).max(128),
  enabled: z.boolean(),
}).strict()

const scoped = { expectedAccountId: z.string().min(1).max(128), scope: z.enum(['user', 'artist', 'project']), targetId: z.string().min(1).max(128).nullable() }
const LibraryQuerySchema = z.object({ ...scoped, search: z.string().max(200).optional(), status: z.enum(['candidate', 'confirmed', 'all']).optional(), offset: z.number().int().min(0).max(100000).optional() }).strict()
const CreateMemorySchema = z.object({ ...scoped, title: z.string().trim().min(1).max(180), category: z.string().trim().min(1).max(80), text: z.string().trim().min(1).max(4000) }).strict()
const ReviewMemorySchema = z.object({ expectedAccountId: scoped.expectedAccountId, memoryId: z.string().min(1).max(128), expectedRevision: z.string().regex(/^[a-f0-9]{64}$/), decision: z.enum(['confirmed', 'dismissed', 'deleted']), text: z.string().trim().min(1).max(4000).optional() }).strict()

let registered = false
export function registerNeuralHandlers(): void {
  if (registered) return
  ipcMain.handle(IPC.neural.getSnapshot, async () => readNeuralSnapshot(await resolveNeuralOwner()))
  ipcMain.handle(IPC.neural.setEnabled, async (_event, input: unknown) => {
    const parsed = SetEnabledSchema.parse(input)
    const owner = await resolveNeuralOwner()
    return setNeuralEnabled(owner, parsed)
  })
  ipcMain.handle(IPC.neural.listLibrary, async (_e, input: unknown) => listNeuralLibrary(await resolveNeuralOwner(), LibraryQuerySchema.parse(input)))
  ipcMain.handle(IPC.neural.createMemory, async (_e, input: unknown) => createNeuralMemory(await resolveNeuralOwner(), CreateMemorySchema.parse(input)))
  ipcMain.handle(IPC.neural.reviewMemory, async (_e, input: unknown) => reviewNeuralMemory(await resolveNeuralOwner(), ReviewMemorySchema.parse(input)))
  ipcMain.handle(IPC.neural.getContinuity, async (_e, input: unknown) => {
    const parsed = z.object({ expectedAccountId: scoped.expectedAccountId }).strict().parse(input)
    return listNeuralContinuity(await resolveNeuralOwner(), parsed.expectedAccountId)
  })
  ipcMain.handle(IPC.neural.setContinuityEnabled, async (_e, input: unknown) => {
    const parsed = SetEnabledSchema.extend({ verifyManagedMedia: z.boolean().optional() }).strict().parse(input)
    const owner = await resolveNeuralOwner()
    setNeuralContinuityEnabled(owner, parsed)
    return listNeuralContinuity(owner, parsed.expectedAccountId)
  })
  ipcMain.handle(IPC.neural.prepareHandoff, async (_e, input: unknown) => {
    const parsed = z.object({ expectedAccountId: scoped.expectedAccountId, editorProjectId: z.string().min(1).max(96), expectedToken: z.string().regex(/^[a-f0-9]{64}$/) }).strict().parse(input)
    return prepareNeuralHandoff(await resolveNeuralOwner(), parsed)
  })
  ipcMain.handle(IPC.neural.setFeature, async (_e, input: unknown) => {
    const parsed = SetEnabledSchema.extend({ feature: z.enum(['context','learning','vision']) }).strict().parse(input)
    return setNeuralFeature(await resolveNeuralOwner(), parsed)
  })
  ipcMain.handle(IPC.neural.getGraph, async (_e,input:unknown)=>{
    const parsed=z.object({expectedAccountId:scoped.expectedAccountId,focus:z.object({scope:scoped.scope,targetId:scoped.targetId}).strict().optional()}).strict().parse(input)
    return projectNeuralGraph(await resolveNeuralOwner(),parsed)
  })
  ipcMain.handle(IPC.neural.exportMemory, async (_e,input:unknown)=>{
    const parsed=z.object({...scoped,offset:z.number().int().min(0).max(100000).optional()}).strict().parse(input)
    return exportNeuralMemories(await resolveNeuralOwner(),parsed)
  })
  ipcMain.handle(IPC.neural.importMemory, async (_e,input:unknown)=>{
    const parsed=z.object({...scoped,json:z.string().max(60000)}).strict().parse(input)
    return importNeuralMemories(await resolveNeuralOwner(),parsed)
  })
  ipcMain.handle(IPC.neural.getKnowledge, async (_e,input:unknown)=>{
    const parsed=z.object({expectedAccountId:scoped.expectedAccountId,format:z.enum(NEURAL_KNOWLEDGE_FORMATS)}).strict().parse(input)
    return readNeuralKnowledge(await resolveNeuralOwner(),parsed)
  })
  ipcMain.handle(IPC.neural.getVisionCatalog, async (_e,input:unknown)=>{
    const parsed=z.object({expectedAccountId:scoped.expectedAccountId,editorProjectId:z.string().min(1).max(96).optional(),offset:z.number().int().min(0).max(100000).optional()}).strict().parse(input)
    return readNeuralVisionCatalog(await resolveNeuralOwner(),parsed)
  })
  ipcMain.handle(IPC.neural.inspectVideo, async (_e,input:unknown)=>{
    const parsed=z.object({expectedAccountId:scoped.expectedAccountId,editorProjectId:z.string().regex(/^[a-zA-Z0-9_-]{1,96}$/),assetId:z.string().min(1).max(128),confirmLocalInspection:z.literal(true)}).strict().parse(input)
    return inspectNeuralVideo(await resolveNeuralOwner(),parsed)
  })
  registered = true
}
