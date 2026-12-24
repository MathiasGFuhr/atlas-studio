import { ipcMain } from 'electron'
import { z } from 'zod'
import { IPC } from '../../shared/types'
import { VoiceAudioMetaSchema } from '../../shared/voice/voiceInput'
import { parseNeuralProductionAction, type NeuralProductionAction } from '../../shared/neural/productionActions'
import { MAX_NEURAL_EDITOR_OPERATIONS, parseNeuralEditorAction, type NeuralEditorAction } from '../../shared/neural/editorActions'
import {
  NEURAL_FRAMING_TYPES,
  NEURAL_KNOWLEDGE_FORMATS,
  NEURAL_KNOWLEDGE_TIERS,
  NEURAL_MUSICAL_TRIGGERS,
  NEURAL_RECOMMENDED_ENGINES,
  NEURAL_WEB_TOPICS,
  NeuralCinematographyKnowledgeSchema,
} from '../../shared/neural/contracts'
import { readNeuralWebResearch, runNeuralWebResearch, setNeuralWebBudget, createNeuralWebCandidate } from '../services/neural/NeuralWebResearchService'
import { inspectNeuralVideo } from '../services/neural/NeuralVisionInspection'
import { readNeuralVisionCatalog } from '../services/neural/NeuralVisionCatalog'
import { readNeuralKnowledge } from '../services/neural/NeuralKnowledgeService'
import {
  exportNeuralMemories,
  exportNeuralMemoriesToObsidian,
  importNeuralMemories,
  importNeuralMemoriesFromObsidian,
} from '../services/neural/NeuralMemoryTransferService'
import { projectNeuralGraph } from '../services/neural/NeuralGraphProjectionService'
import { resolveNeuralOwner } from '../services/neural/NeuralIdentity'
import {
  createNeuralMemory,
  createStructuredCinematographyMemory,
  listNeuralLibrary,
  reviewNeuralMemory,
} from '../services/neural/NeuralMemoryLibrary'
import { listNeuralContinuity, prepareNeuralHandoff } from '../services/neural/NeuralContinuityService'
import { readNeuralSnapshot, setNeuralEnabled, setNeuralContinuityEnabled, setNeuralFeature } from '../services/neural/NeuralAccessPolicy'
import { clearNeuralChat, getNeuralChat, saveNeuralChatMemory, sendNeuralChat, type NeuralChatRuntimeDeps } from '../services/neural/NeuralChatService'
import { studyVisualReferencesIncremental } from '../services/neural/NeuralCinematographyStudyService'
import { planProjectCinematographyFromInput } from '../services/neural/NeuralCinematographyPlanner'
import { recordCinematographyDecisionFeedback } from '../services/neural/NeuralFeedbackService'
import { readCinematographyMetricsSnapshot } from '../services/neural/NeuralCinematographyMetrics'
import { musicRepository } from '../repositories/musicRepository'
import { ownerStationGate } from '../services/security/ownerStationGate'
import { neuralActionSessionGrant } from '../services/neural/NeuralActionSessionGrant'

const SetEnabledSchema = z.object({
  expectedAccountId: z.string().min(1).max(128),
  enabled: z.boolean(),
}).strict()

const scoped = { expectedAccountId: z.string().min(1).max(128), scope: z.enum(['user', 'artist', 'project']), targetId: z.string().min(1).max(128).nullable() }
const LibraryQuerySchema = z.object({ ...scoped, search: z.string().max(200).optional(), status: z.enum(['candidate', 'confirmed', 'all']).optional(), offset: z.number().int().min(0).max(100000).optional() }).strict()
const CreateMemorySchema = z.object({ ...scoped, title: z.string().trim().min(1).max(180), category: z.string().trim().min(1).max(80), text: z.string().trim().min(1).max(4000) }).strict()
const ReviewMemorySchema = z.object({ expectedAccountId: scoped.expectedAccountId, memoryId: z.string().min(1).max(128), expectedRevision: z.string().regex(/^[a-f0-9]{64}$/), decision: z.enum(['confirmed', 'dismissed', 'deleted']), text: z.string().trim().min(1).max(4000).optional() }).strict()
const ChatQuerySchema = z.object({ expectedAccountId: scoped.expectedAccountId }).strict()
const ChatSendSchema = z.object({
  ...scoped,
  mode: z.enum(['local', 'ai']),
  provider: z.enum(['codex', 'claude', 'antigravity']).optional(),
  text: z.string().trim().max(4000),
  action: z.enum(['chat', 'save_memory']).optional(),
  title: z.string().trim().max(180).optional(),
  category: z.string().trim().max(80).optional(),
  confirmImmediately: z.boolean().optional(),
  imagePaths: z.array(z.string().trim().min(1).max(1200)).max(10).optional(),
  readProjectContext: z.boolean().optional(),
  suggestEditorActions: z.boolean().optional(),
  suggestProductionActions: z.boolean().optional(),
  readProductionStatus: z.boolean().optional(),
  webResearch: z.boolean().optional(),
  voiceAudio: VoiceAudioMetaSchema.nullable().optional(),
}).strict()
const ChatSaveMemorySchema = z.object({
  ...scoped,
  messageId: z.string().min(1).max(128).optional(),
  proposalId: z.string().min(1).max(128).optional(),
  title: z.string().trim().min(1).max(180),
  category: z.string().trim().min(1).max(80),
  text: z.string().trim().min(1).max(4000),
  confirmImmediately: z.boolean().optional(),
}).strict()

let registered = false
let chatDeps: NeuralChatRuntimeDeps = {}
export function registerNeuralHandlers(deps?: NeuralChatRuntimeDeps): void {
  if (deps) chatDeps = deps
  if (registered) return
  ipcMain.handle(IPC.neural.getSnapshot, async () => {
    await ownerStationGate.assertAllowed()
    return readNeuralSnapshot(await resolveNeuralOwner())
  })
  ipcMain.handle(IPC.neural.setEnabled, async (_event, input: unknown) => {
    await ownerStationGate.assertAllowed()
    const parsed = SetEnabledSchema.extend({ automaticLocal: z.boolean().optional() }).strict().parse(input)
    const owner = await resolveNeuralOwner()
    const result = setNeuralEnabled(owner, parsed)
    if (parsed.enabled === false) neuralActionSessionGrant.revoke()
    return result
  })
  // Dedicated typed action channels; no generic operation/JSON, provider or token.
  // The action runtime is lazy so native SQLite availability never blocks Atlas startup.
  const actionId = z.string().min(1).max(128).refine(value => value.trim() === value && !/[\u0000-\u001f\u007f]/.test(value))
  const actionAccess = z.object({ expectedAccountId: actionId }).strict()
  const actionProject = actionAccess.extend({ projectId: actionId, editorProjectId: actionId }).strict()
  const actionPlan = actionProject.extend({ planId: z.string().uuid() }).strict()
  ipcMain.handle(IPC.neural.getActionAccess, async (_e, input: unknown) => {
    await ownerStationGate.assertAllowed()
    const parsed = actionAccess.parse(input)
    return (await import('../services/neural/NeuralActionRuntime')).getNeuralActionAccess(parsed.expectedAccountId)
  })
  ipcMain.handle(IPC.neural.setActionAccess, async (_e, input: unknown) => {
    await ownerStationGate.assertAllowed()
    const parsed = actionAccess.extend({ enabled: z.boolean() }).strict().parse(input)
    return (await import('../services/neural/NeuralActionRuntime')).setNeuralActionAccess(parsed.expectedAccountId, parsed.enabled)
  })
  ipcMain.handle(IPC.neural.listActionProjects, async (_e, input: unknown) => {
    await ownerStationGate.assertAllowed()
    const parsed = actionAccess.parse(input)
    return (await import('../services/neural/NeuralActionRuntime')).listNeuralActionProjects(parsed.expectedAccountId)
  })
  ipcMain.handle(IPC.neural.listActionClips, async (_e, input: unknown) => {
    await ownerStationGate.assertAllowed()
    const parsed = actionProject.parse(input)
    return (await import('../services/neural/NeuralActionRuntime')).listNeuralActionClips(parsed)
  })
  ipcMain.handle(IPC.neural.proposeLockAction, async (_e, input: unknown) => {
    await ownerStationGate.assertAllowed()
    const parsed = actionProject.extend({ clipId: actionId, expectedVersion: z.number().int().min(1).max(Number.MAX_SAFE_INTEGER) }).strict().parse(input)
    return (await import('../services/neural/NeuralActionRuntime')).proposeNeuralLockAction(parsed)
  })
  ipcMain.handle(IPC.neural.proposeEditorAction, async (_e, input: unknown) => {
    await ownerStationGate.assertAllowed()
    const parsed = actionProject.extend({
      expectedVersion: z.number().int().min(1).max(Number.MAX_SAFE_INTEGER),
      action: z.custom<NeuralEditorAction>(value => parseNeuralEditorAction(value) !== null),
    }).strict().parse(input)
    return (await import('../services/neural/NeuralActionRuntime')).proposeNeuralEditorAction(parsed)
  })
  ipcMain.handle(IPC.neural.proposeEditorPackage, async (_e, input: unknown) => {
    await ownerStationGate.assertAllowed()
    const parsed = actionProject.extend({
      expectedVersion: z.number().int().min(1).max(Number.MAX_SAFE_INTEGER),
      actions: z.array(z.custom<NeuralEditorAction>(value => parseNeuralEditorAction(value) !== null)).min(1).max(MAX_NEURAL_EDITOR_OPERATIONS),
    }).strict().parse(input)
    return (await import('../services/neural/NeuralActionRuntime')).proposeNeuralEditorPackage(parsed)
  })
  ipcMain.handle(IPC.neural.undoEditorAction, async (_e, input: unknown) => {
    await ownerStationGate.assertAllowed()
    const parsed = actionPlan.parse(input)
    return (await import('../services/neural/NeuralActionRuntime')).undoNeuralEditorAction(parsed)
  })
  ipcMain.handle(IPC.neural.getCapabilityCatalog, async (_e, input: unknown) => {
    await ownerStationGate.assertAllowed()
    const parsed = actionAccess.parse(input)
    const owner = await resolveNeuralOwner()
    return (await import('../services/neural/NeuralCapabilityCatalog')).getNeuralCapabilityCatalog(owner, parsed.expectedAccountId)
  })
  const productionProject = actionAccess.extend({ projectId: actionId }).strict()
  ipcMain.handle(IPC.neural.listProductionProjects, async (_e, input: unknown) => {
    await ownerStationGate.assertAllowed()
    return (await import('../services/neural/NeuralProductionRuntime')).listNeuralProductionProjects(actionAccess.parse(input).expectedAccountId)
  })
  ipcMain.handle(IPC.neural.getProductionWorkspace, async (_e, input: unknown) => {
    await ownerStationGate.assertAllowed()
    return (await import('../services/neural/NeuralProductionRuntime')).getNeuralProductionWorkspace(productionProject.parse(input))
  })
  ipcMain.handle(IPC.neural.planRunPodBudget, async (_e, input: unknown) => {
    await ownerStationGate.assertAllowed()
    const parsed = productionProject.extend({ maxUsd: z.number().finite().min(0.01).max(10000), maxMinutes: z.number().int().min(1).max(1440) }).strict().parse(input)
    return (await import('../services/neural/NeuralProductionRuntime')).getNeuralRunPodBudget(parsed)
  })
  ipcMain.handle(IPC.neural.proposeProductionAction, async (_e, input: unknown) => {
    await ownerStationGate.assertAllowed()
    const parsed = productionProject.extend({ action: z.custom<NeuralProductionAction>(value => parseNeuralProductionAction(value) !== null) }).strict().parse(input)
    return (await import('../services/neural/NeuralProductionRuntime')).proposeNeuralProductionAction(parsed)
  })
  ipcMain.handle(IPC.neural.confirmProductionAction, async (event, input: unknown) => {
    await ownerStationGate.assertAllowed()
    const parsed = productionProject.extend({ planId: z.string().uuid(), planHash: z.string().regex(/^[a-f0-9]{64}$/) }).strict().parse(input)
    return (await import('../services/neural/NeuralProductionRuntime')).confirmNeuralProductionAction(event, parsed)
  })
  ipcMain.handle(IPC.neural.reconcileProductionAction, async (_e, input: unknown) => {
    await ownerStationGate.assertAllowed()
    const parsed = productionProject.extend({ planId: z.string().uuid() }).strict().parse(input)
    return (await import('../services/neural/NeuralProductionRuntime')).reconcileNeuralProductionAction(parsed)
  })
  ipcMain.handle(IPC.neural.closeProductionAction, async (event, input: unknown) => {
    await ownerStationGate.assertAllowed()
    const parsed = productionProject.extend({ planId: z.string().uuid() }).strict().parse(input)
    return (await import('../services/neural/NeuralProductionRuntime')).closeNeuralProductionAction(event, parsed)
  })
  const missions = async () => { await ownerStationGate.assertAllowed(); return import('../services/neural/NeuralMissionRuntime') }
  ipcMain.handle(IPC.neural.getMission, async (_e, input: unknown) => (await missions()).getNeuralMission(productionProject.parse(input)))
  ipcMain.handle(IPC.neural.startMission, async (_e, input: unknown) => (await missions()).startNeuralMission(
    productionProject.extend({ target: z.enum(['export', 'publication']), note: z.string().max(300), runId: actionId.nullable() }).strict().parse(input)))
  ipcMain.handle(IPC.neural.endMission, async (_e, input: unknown) => (await missions()).endNeuralMission(productionProject.extend({ missionId: z.string().uuid() }).strict().parse(input)))
  ipcMain.handle(IPC.neural.listUnresolvedActions, async (_e, input: unknown) => (await missions()).listNeuralUnresolvedActions(actionAccess.parse(input)))
  ipcMain.handle(IPC.neural.checkAllUnresolvedActions, async (_e, input: unknown) => (await missions()).checkAllNeuralUnresolvedActions(actionAccess.parse(input)))
  ipcMain.handle(IPC.neural.confirmLockAction, async (event, input: unknown) => {
    await ownerStationGate.assertAllowed()
    const parsed = actionPlan.extend({ planHash: z.string().regex(/^[a-f0-9]{64}$/) }).strict().parse(input)
    return (await import('../services/neural/NeuralActionRuntime')).confirmNeuralLockAction(event, parsed)
  })
  ipcMain.handle(IPC.neural.listLockActions, async (_e, input: unknown) => {
    await ownerStationGate.assertAllowed()
    const parsed = actionProject.parse(input)
    return (await import('../services/neural/NeuralActionRuntime')).listNeuralLockActions(parsed)
  })
  ipcMain.handle(IPC.neural.reconcileLockAction, async (_e, input: unknown) => {
    await ownerStationGate.assertAllowed()
    const parsed = actionPlan.parse(input)
    return (await import('../services/neural/NeuralActionRuntime')).reconcileNeuralLockAction(parsed)
  })
  ipcMain.handle(IPC.neural.listLibrary, async (_e, input: unknown) => {
    await ownerStationGate.assertAllowed()
    return listNeuralLibrary(await resolveNeuralOwner(), LibraryQuerySchema.parse(input))
  })
  ipcMain.handle(IPC.neural.createMemory, async (_e, input: unknown) => {
    await ownerStationGate.assertAllowed()
    return createNeuralMemory(await resolveNeuralOwner(), CreateMemorySchema.parse(input))
  })
  ipcMain.handle(IPC.neural.reviewMemory, async (_e, input: unknown) => {
    await ownerStationGate.assertAllowed()
    return reviewNeuralMemory(await resolveNeuralOwner(), ReviewMemorySchema.parse(input))
  })
  ipcMain.handle(IPC.neural.getContinuity, async (_e, input: unknown) => {
    await ownerStationGate.assertAllowed()
    const parsed = z.object({ expectedAccountId: scoped.expectedAccountId }).strict().parse(input)
    return listNeuralContinuity(await resolveNeuralOwner(), parsed.expectedAccountId)
  })
  ipcMain.handle(IPC.neural.setContinuityEnabled, async (_e, input: unknown) => {
    await ownerStationGate.assertAllowed()
    const parsed = SetEnabledSchema.extend({ verifyManagedMedia: z.boolean().optional() }).strict().parse(input)
    const owner = await resolveNeuralOwner()
    setNeuralContinuityEnabled(owner, parsed)
    return listNeuralContinuity(owner, parsed.expectedAccountId)
  })
  ipcMain.handle(IPC.neural.prepareHandoff, async (_e, input: unknown) => {
    await ownerStationGate.assertAllowed()
    const parsed = z.object({ expectedAccountId: scoped.expectedAccountId, editorProjectId: z.string().min(1).max(96), expectedToken: z.string().regex(/^[a-f0-9]{64}$/) }).strict().parse(input)
    return prepareNeuralHandoff(await resolveNeuralOwner(), parsed)
  })
  ipcMain.handle(IPC.neural.setFeature, async (_e, input: unknown) => {
    await ownerStationGate.assertAllowed()
    const parsed = SetEnabledSchema.extend({ feature: z.enum(['context','learning','vision','web']) }).strict().parse(input)
    return setNeuralFeature(await resolveNeuralOwner(), parsed)
  })
  ipcMain.handle(IPC.neural.getGraph, async (_e,input:unknown)=>{
    await ownerStationGate.assertAllowed()
    const parsed=z.object({expectedAccountId:scoped.expectedAccountId,focus:z.object({scope:scoped.scope,targetId:scoped.targetId}).strict().optional()}).strict().parse(input)
    return projectNeuralGraph(await resolveNeuralOwner(),parsed)
  })
  ipcMain.handle(IPC.neural.exportMemory, async (_e,input:unknown)=>{
    await ownerStationGate.assertAllowed()
    const parsed=z.object({...scoped,offset:z.number().int().min(0).max(100000).optional()}).strict().parse(input)
    return exportNeuralMemories(await resolveNeuralOwner(),parsed)
  })
  ipcMain.handle(IPC.neural.importMemory, async (_e,input:unknown)=>{
    await ownerStationGate.assertAllowed()
    const parsed=z.object({...scoped,json:z.string().max(60000)}).strict().parse(input)
    return importNeuralMemories(await resolveNeuralOwner(),parsed)
  })
  ipcMain.handle(IPC.neural.getKnowledge, async (_e,input:unknown)=>{
    await ownerStationGate.assertAllowed()
    const parsed=z.object({expectedAccountId:scoped.expectedAccountId,format:z.enum(NEURAL_KNOWLEDGE_FORMATS)}).strict().parse(input)
    return readNeuralKnowledge(await resolveNeuralOwner(),parsed)
  })
  const webQuery=z.object({expectedAccountId:scoped.expectedAccountId,topic:z.enum(NEURAL_WEB_TOPICS)}).strict()
  ipcMain.handle(IPC.neural.getWebResearch,async (_e,input:unknown)=>{ await ownerStationGate.assertAllowed(); return readNeuralWebResearch(await resolveNeuralOwner(),webQuery.parse(input)) })
  ipcMain.handle(IPC.neural.runWebResearch,async (_e,input:unknown)=>{ await ownerStationGate.assertAllowed(); return runNeuralWebResearch(await resolveNeuralOwner(),webQuery.extend({confirmPublicSearch:z.literal(true)}).strict().parse(input)) })
  ipcMain.handle(IPC.neural.setWebBudget,async (_e,input:unknown)=>{ await ownerStationGate.assertAllowed(); return setNeuralWebBudget(await resolveNeuralOwner(),z.object({expectedAccountId:scoped.expectedAccountId,dailyRequestLimit:z.number().int().min(1).max(6)}).strict().parse(input)) })
  ipcMain.handle(IPC.neural.createWebCandidate,async (_e,input:unknown)=>{ await ownerStationGate.assertAllowed(); return createNeuralWebCandidate(await resolveNeuralOwner(),webQuery.extend({receipt:z.string().regex(/^[a-f0-9]{64}$/),sourceId:z.string().regex(/^[a-f0-9]{64}$/),rule:z.string().trim().min(1).max(420)}).strict().parse(input)) })
  ipcMain.handle(IPC.neural.getVisionCatalog, async (_e,input:unknown)=>{
    await ownerStationGate.assertAllowed()
    const parsed=z.object({expectedAccountId:scoped.expectedAccountId,editorProjectId:z.string().min(1).max(96).optional(),offset:z.number().int().min(0).max(100000).optional()}).strict().parse(input)
    return readNeuralVisionCatalog(await resolveNeuralOwner(),parsed)
  })
  ipcMain.handle(IPC.neural.inspectVideo, async (_e,input:unknown)=>{
    await ownerStationGate.assertAllowed()
    const parsed=z.object({expectedAccountId:scoped.expectedAccountId,editorProjectId:z.string().regex(/^[a-zA-Z0-9_-]{1,96}$/),assetId:z.string().min(1).max(128),confirmLocalInspection:z.literal(true)}).strict().parse(input)
    return inspectNeuralVideo(await resolveNeuralOwner(),parsed)
  })
  ipcMain.handle(IPC.neural.getChat, async (_e, input: unknown) => {
    await ownerStationGate.assertAllowed()
    const parsed = ChatQuerySchema.parse(input)
    return getNeuralChat(await resolveNeuralOwner(), parsed.expectedAccountId, chatDeps)
  })
  ipcMain.handle(IPC.neural.sendChat, async (_e, input: unknown) => {
    await ownerStationGate.assertAllowed()
    const parsed = ChatSendSchema.parse(input)
    return sendNeuralChat(await resolveNeuralOwner(), parsed, {
      ...chatDeps,
      resolveOwner: async () => {
        if (parsed.readProjectContext === true || parsed.suggestEditorActions === true || parsed.suggestProductionActions === true || parsed.readProductionStatus === true) await ownerStationGate.assertAllowed()
        return resolveNeuralOwner()
      },
    })
  })
  ipcMain.handle(IPC.neural.saveChatMemory, async (_e, input: unknown) => {
    await ownerStationGate.assertAllowed()
    const parsed = ChatSaveMemorySchema.parse(input)
    return saveNeuralChatMemory(await resolveNeuralOwner(), parsed, chatDeps)
  })
  ipcMain.handle(IPC.neural.clearChat, async (_e, input: unknown) => {
    await ownerStationGate.assertAllowed()
    const parsed = ChatQuerySchema.parse(input)
    return clearNeuralChat(await resolveNeuralOwner(), parsed.expectedAccountId, chatDeps)
  })
  ipcMain.handle(IPC.neural.studyVisualReferences, async (_e, input: unknown) => {
    await ownerStationGate.assertAllowed()
    const parsed = z
      .object({
        ...scoped,
        provider: z.enum(['codex', 'claude', 'antigravity']).optional(),
        imagePaths: z.array(z.string().trim().min(1).max(1200)).min(1).max(10),
        directorNote: z.string().trim().max(1200).optional(),
        forceReanalyzeSimilar: z.boolean().optional(),
      })
      .strict()
      .parse(input)
    return studyVisualReferencesIncremental(await resolveNeuralOwner(), parsed, {
      ...chatDeps,
      resolveOwner: resolveNeuralOwner,
    })
  })
  ipcMain.handle(IPC.neural.saveCinematographyMemory, async (_e, input: unknown) => {
    await ownerStationGate.assertAllowed()
    const parsed = z
      .object({
        ...scoped,
        title: z.string().trim().min(1).max(180),
        category: z.string().trim().min(1).max(80),
        knowledge: NeuralCinematographyKnowledgeSchema,
        confirmImmediately: z.boolean().optional(),
      })
      .strict()
      .parse(input)
    return createStructuredCinematographyMemory(await resolveNeuralOwner(), parsed)
  })
  ipcMain.handle(IPC.neural.planMusicCinematography, async (_e, input: unknown) => {
    await ownerStationGate.assertAllowed()
    const parsed = z
      .object({
        expectedAccountId: scoped.expectedAccountId,
        projectId: z.string().trim().min(1).max(128),
        trackId: z.string().trim().min(1).max(128).nullable().optional(),
        artistStyleHint: z.string().trim().max(240).nullable().optional(),
        bandInstruments: z.array(z.string().trim().min(1).max(60)).max(12).optional(),
        hasInstrumentalAudio2: z.boolean().optional(),
      })
      .strict()
      .parse(input)
    const tracks = musicRepository.list({ projectId: parsed.projectId })
    const track =
      (parsed.trackId ? musicRepository.get(parsed.trackId) : null) ?? tracks[0] ?? null
    const durationSec = Math.max(1, Number(track?.duration ?? 0) || 180)
    const rawCuts = Array.isArray(track?.cuts) && track.cuts.length > 0
      ? track.cuts.map((c, idx) => ({
          sceneNumber: idx + 1,
          startSec: Number(c.start ?? 0),
          endSec: Number(c.end ?? Math.min(durationSec, Number(c.start ?? 0) + 12)),
          requiresLipSync: c.kind !== 'banda',
          intervalClass: c.kind === 'banda' ? 'instrumental' : 'vocal',
          lyricText: c.label ?? '',
          sectionLabel: c.section ?? null,
          probableInstrument: c.probableInstrument ?? null,
        }))
      : [
          { sceneNumber: 1, startSec: 0, endSec: Math.min(12, durationSec), requiresLipSync: false, intervalClass: 'instrumental', sectionLabel: 'Introdução' },
          { sceneNumber: 2, startSec: Math.min(12, durationSec), endSec: durationSec, requiresLipSync: true, intervalClass: 'vocal', sectionLabel: 'Verso' },
        ]
    return planProjectCinematographyFromInput(await resolveNeuralOwner(), parsed, {
      bpm: null,
      durationSec,
      cuts: rawCuts,
    })
  })
  ipcMain.handle(IPC.neural.recordDecisionFeedback, async (_e, input: unknown) => {
    await ownerStationGate.assertAllowed()
    const parsed = z
      .object({
        expectedAccountId: scoped.expectedAccountId,
        projectId: z.string().trim().min(1).max(128),
        channelId: z.string().trim().min(1).max(128).nullable().optional(),
        decision: z.enum(['approved', 'rejected', 'replaced']),
        tier: z.enum(NEURAL_KNOWLEDGE_TIERS),
        memoryId: z.string().trim().min(1).max(128).nullable().optional(),
        framing: z.enum(NEURAL_FRAMING_TYPES).nullable().optional(),
        trigger: z.enum(NEURAL_MUSICAL_TRIGGERS).nullable().optional(),
        engine: z.enum(NEURAL_RECOMMENDED_ENGINES).nullable().optional(),
        instrument: z.string().trim().min(1).max(60).nullable().optional(),
        note: z.string().trim().max(400).nullable().optional(),
      })
      .strict()
      .parse(input)
    return recordCinematographyDecisionFeedback(await resolveNeuralOwner(), parsed)
  })
  ipcMain.handle(IPC.neural.getCinematographyMetrics, async (_e, input: unknown) => {
    await ownerStationGate.assertAllowed()
    const parsed = ChatQuerySchema.parse(input)
    return readCinematographyMetricsSnapshot(await resolveNeuralOwner(), parsed.expectedAccountId)
  })
  ipcMain.handle(IPC.neural.exportObsidianMarkdown, async (_e, input: unknown) => {
    await ownerStationGate.assertAllowed()
    const parsed = z
      .object({
        ...scoped,
        vaultFolderPath: z.string().trim().max(600).nullable().optional(),
      })
      .strict()
      .parse(input)
    return exportNeuralMemoriesToObsidian(await resolveNeuralOwner(), parsed)
  })
  ipcMain.handle(IPC.neural.importObsidianMarkdown, async (_e, input: unknown) => {
    await ownerStationGate.assertAllowed()
    const parsed = z
      .object({
        ...scoped,
        markdownNotes: z
          .array(
            z
              .object({
                fileName: z.string().trim().min(1).max(180),
                markdown: z.string().min(1).max(20000),
              })
              .strict(),
          )
          .min(1)
          .max(40),
      })
      .strict()
      .parse(input)
    return importNeuralMemoriesFromObsidian(await resolveNeuralOwner(), parsed)
  })
  registered = true
}
