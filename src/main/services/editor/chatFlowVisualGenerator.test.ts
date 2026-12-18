import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { EditorProject } from '../../../shared/editor/types'
import {
  interpretChatVisualRequest,
  resolveApprovedReferencesForDispatch,
  dispatchChatVisualRequest,
} from './ChatFlowVisualGenerator'

/**
 * Integração Criativa com Flow a partir do chat — dedicado.
 * Valida com fixtures/mocks (zero crédito): interpretação do pedido, resolução das referências
 * aprovadas da produção (Fase 02) e despacho plan-only para o motor de expansão existente.
 */

const state = vi.hoisted(() => ({
  projects: new Map<string, EditorProject>(),
  runs: [] as Array<{ id: string; ownerUserId?: string; editorProjectId?: string | null; projectId?: string; productionConfig?: Record<string, unknown> }>,
  graphs: new Map<string, unknown>(),
  expansionCalls: [] as Array<Record<string, unknown>>,
  nativeCalls: [] as Array<{ name:string; data:any }>,
}))

vi.mock('./EditorAtlasFlowService',()=>({
  EDITOR_ATLAS_FLOW_TOOLS:[],EDITOR_ATLAS_FLOW_READ:[],EDITOR_ATLAS_FLOW_WRITE:[],
  executeEditorAtlasFlowTool:async (name:string,data:any)=>{state.nativeCalls.push({name,data});return {status:'ok',data:{id:'native-1'}}},
  getPendingEditorAtlasFlowPlan:()=>({scenes:[{references:[{id:'stage',name:'Cenário'}]}]}),
  confirmPendingEditorAtlasFlowPlan:vi.fn(),
}))

vi.mock('../../repositories/editorRepository', () => ({
  editorRepository: {
    getProject: (id: string) => state.projects.get(id) ?? null,
    listAssets: () => [],
    updateProject: () => null,
    findAssetBySource: () => null,
    createAsset: () => ({ id: 'asset-1' }),
  },
}))

vi.mock('../../repositories/aiStudioRepository', () => ({
  aiStudioRepository: {
    listAllRuns: () => state.runs,
    getRun: (id: string) => state.runs.find((r) => r.id === id) ?? null,
    listRunsByProject: () => [],
    listStoryboardScenes: () => [],
    getVisualDependencyGraph: (runId: string) => {
      const graph = state.graphs.get(runId)
      return graph ? { graph, flowProjectId: 'flow-proj-1', updatedAt: new Date().toISOString() } : null
    },
    getLatestVisualBible: () => null,
    getProjectOwnerUserId: () => 'local_default',
  },
}))

vi.mock('../../repositories/settingsRepository', () => ({
  settingsRepository: { get: () => ({}) },
}))

vi.mock('../../repositories/musicRepository', () => ({
  musicRepository: { get: () => null },
}))

vi.mock('../../repositories/channelRepository', () => ({
  channelRepository: { get: () => null, list: () => [] },
}))

vi.mock('../../repositories/projectRepository', () => ({
  projectRepository: { get: () => null, list: () => [] },
}))

vi.mock('../aiStudio/PersistentProductionQueueStore', () => ({
  persistentProductionQueueStore: {
    getFlowProjectBinding: () => null,
  },
}))

let tempRoot = ''
vi.mock('../../paths', () => ({
  getUserDataPath: () => tempRoot,
}))

// Mock do motor de expansão existente: captura o despacho sem criar geração real (zero crédito).
vi.mock('../creativeEngine/CinematicExpansionOrchestrator', () => ({
  defaultCinematicExpansionOrchestrator: {
    planAndLaunchExpansion: async (input: Record<string, unknown>) => {
      state.expansionCalls.push(input)
      return {
        sessionId: 'cexp-test-1',
        requests: input.directorProposals ?? [],
      }
    },
  },
}))

import { EditorAiDirectorService } from './EditorAiDirectorService'
import { EditorConversationStore } from './EditorConversationStore'

function seedProject(graphNodes?: Record<string, unknown>): EditorProject {
  const project: EditorProject = {
    id: 'ed-chat-flow',
    name: 'Produção chat Flow',
    timeline: { aspect: '16:9', fps: 30, tracks: [], clips: [], watermarks: [] },
    musicProjectId: 'music-1',
    musicTrackId: null,
    channelId: 'chan-1',
    duration: 0,
    lastExportPath: null,
    aiStudioRunId: 'run-chat-1',
    createdAt: '2026-12-13T00:00:00.000Z',
    updatedAt: '2026-12-13T00:00:00.000Z',
  }
  state.projects.set(project.id, project)
  state.runs.push({ id: 'run-chat-1', ownerUserId: 'local_default', editorProjectId: project.id, projectId: 'music-1', productionConfig: {} })
  if (graphNodes) state.graphs.set('run-chat-1', { projectId: project.id, runId: 'run-chat-1', schemaVersion: '1.0.0', nodes: graphNodes, scenes: {}, updatedAt: new Date().toISOString() })
  return project
}

function makeGraphNode(overrides: Record<string, unknown>): Record<string, unknown> {
  return {
    bracketTag: null,
    label: 'ref',
    chainKind: 'singer_chain',
    nodeKind: 'singer_character_sheet',
    entityKey: 'person:x',
    upstreamRefIds: [],
    dependentRefIds: [],
    dependentSceneIds: [],
    status: 'approved',
    visuallyApprovedByHuman: true,
    lockedByHuman: true,
    lockedForProduction: true,
    approvalSource: 'human',
    currentVersion: 1,
    currentLocalPath: null,
    currentRelativePath: null,
    currentSha256: null,
    currentFileSize: null,
    currentMimeType: 'image/png',
    flowImageMetaId: null,
    externalJobId: null,
    sourceOrigins: [],
    versionHistory: [],
    staleUpstream: false,
    staleNotices: [],
    updatedAt: new Date().toISOString(),
    ...overrides,
  }
}

let refFile = ''

beforeEach(() => {
  state.projects.clear()
  state.runs.length = 0
  state.graphs.clear()
  state.expansionCalls.length = 0
  state.nativeCalls.length = 0
  tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-chatflow-'))
  refFile = path.join(tempRoot, 'sheet.png')
  fs.writeFileSync(refFile, 'x'.repeat(64))
})

afterEach(() => {
  try {
    fs.rmSync(tempRoot, { recursive: true, force: true })
  } catch {
    /* melhor esforço */
  }
})

describe('interpretChatVisualRequest — interpretação do pedido', () => {
  it('extrai contagem pedida e sinais de identidade', () => {
    const r = interpretChatVisualRequest('Quero 3 cenas com o cantor no palco')
    expect(r.requestedCount).toBe(3)
    expect(r.requiresSingerIdentity).toBe(true)
    expect(r.requiresBandIdentity).toBe(false)
    expect(r.proposals).toHaveLength(1)
    expect(r.proposals[0]!.videoPrompt).toContain('cantor')
  })

  it('pedido que menciona banda sinaliza identidade de elenco', () => {
    const r = interpretChatVisualRequest('Crie cenas com a banda completa tocando')
    expect(r.requiresBandIdentity).toBe(true)
  })

  it('pedido sem contagem usa inteligência musical (requestedCount null)', () => {
    const r = interpretChatVisualRequest('Crie B-rolls atmosféricos para o refrão')
    expect(r.requestedCount).toBeNull()
    expect(r.proposals).toHaveLength(1)
  })

  it('pedido vazio não gera propostas', () => {
    expect(interpretChatVisualRequest('   ').proposals).toHaveLength(0)
  })
})

describe('resolveApprovedReferencesForDispatch — referências da produção (Fase 02)', () => {
  it('resolve apenas referências aprovadas com arquivo em disco; ignora ausentes', () => {
    seedProject({
      'ref-sheet': makeGraphNode({ refId: 'ref-sheet', nodeKind: 'singer_character_sheet', currentLocalPath: refFile }),
      'ref-missing': makeGraphNode({ refId: 'ref-missing', nodeKind: 'singer_character_sheet', currentLocalPath: path.join(tempRoot, 'sumiu.png') }),
    })
    const refs = resolveApprovedReferencesForDispatch('ed-chat-flow')
    expect(refs).toHaveLength(1)
    expect(refs[0]!.path).toBe(refFile)
  })

  it('projeto sem grafo retorna lista vazia (fail-closed, nunca mistura produção)', () => {
    seedProject()
    expect(resolveApprovedReferencesForDispatch('ed-chat-flow')).toEqual([])
  })
})

describe('dispatchChatVisualRequest — fila unificada',()=>{
  it('cria plano nativo com quantidade e tags solicitadas, sem expansão legada',async()=>{
    seedProject()
    const result=await dispatchChatVisualRequest({projectId:'ed-chat-flow',userText:'Quero 2 cenas com o cantor'})
    expect(result).toMatchObject({ok:true,sessionId:'native-1',plannedCount:2,planOnly:true,modalityPolicy:'free_only'})
    expect(state.nativeCalls[0]).toMatchObject({name:'atlas_flow_plan',data:{scenes:[{sceneContext:'performance'},{sceneContext:'performance'}]}})
    expect(state.nativeCalls[0].data.scenes[0].videoPrompt).toContain('[cantor]')
    expect(state.expansionCalls).toHaveLength(0)
  })
  it('envia plateia pela fila nativa sem adicionar artista',async()=>{
    seedProject()
    const result=await dispatchChatVisualRequest({projectId:'ed-chat-flow',userText:'Crie 2 cenas da plateia',liveDispatch:true})
    expect(result).toMatchObject({ok:true,planOnly:false,modalityPolicy:'free_only'})
    expect(state.nativeCalls[0].name).toBe('atlas_flow_create')
    expect(state.nativeCalls[0].data.scenes[0]).toMatchObject({sceneContext:'audience'})
    expect(state.nativeCalls[0].data.scenes[0].videoPrompt).not.toContain('[cantor]')
  })
  it('ATLAS_AI_STUDIO_FORBID_ALL_PAID_TOOLS força planejamento',async()=>{
    seedProject()
    const prior=process.env.ATLAS_AI_STUDIO_FORBID_ALL_PAID_TOOLS
    process.env.ATLAS_AI_STUDIO_FORBID_ALL_PAID_TOOLS='1'
    try {
      expect((await dispatchChatVisualRequest({projectId:'ed-chat-flow',userText:'Crie B-rolls',liveDispatch:true})).planOnly).toBe(true)
      expect(state.nativeCalls[0].name).toBe('atlas_flow_plan')
    } finally { if(prior===undefined)delete process.env.ATLAS_AI_STUDIO_FORBID_ALL_PAID_TOOLS;else process.env.ATLAS_AI_STUDIO_FORBID_ALL_PAID_TOOLS=prior }
  })
  it('projeto inexistente não dispara',async()=>{
    expect((await dispatchChatVisualRequest({projectId:'nao-existe',userText:'Crie cenas'})).ok).toBe(false)
    expect(state.nativeCalls).toHaveLength(0)
  })
})

describe('EditorAiDirectorService.generateVisualsFromChat — integra ao histórico', () => {
  it('registra pedido e resposta no histórico da conversa', async () => {
    seedProject({
      'ref-sheet': makeGraphNode({ refId: 'ref-sheet', nodeKind: 'singer_character_sheet', currentLocalPath: refFile }),
    })
    const service = new EditorAiDirectorService({}, new EditorConversationStore(tempRoot))
    const result = await service.generateVisualsFromChat({ projectId: 'ed-chat-flow', userText: 'Quero 2 cenas com o cantor no palco' })
    expect(result.ok).toBe(true)
    const conv = service.getConversation('ed-chat-flow')
    expect(conv.messages.length).toBeGreaterThanOrEqual(2)
    expect(conv.messages[0]!.role).toBe('user')
    expect(conv.messages[conv.messages.length - 1]!.role).toBe('assistant')
  })

  it('mantém criação no Flow sempre ativa para liveDispatch=true (planOnly só quando liveDispatch não é true)', async () => {
    seedProject()
    const service = new EditorAiDirectorService({}, new EditorConversationStore(tempRoot))
    const resPlanOnly = await service.generateVisualsFromChat({
      projectId: 'ed-chat-flow',
      userText: 'Crie 1 cena no Flow',
      liveDispatch: false,
    })
    expect(resPlanOnly.ok).toBe(true)
    expect(resPlanOnly.planOnly).toBe(true)

    const resLive = await service.generateVisualsFromChat({
      projectId: 'ed-chat-flow',
      userText: 'Crie 1 cena no Flow',
      liveDispatch: true,
    })
    expect(resLive.ok).toBe(true)
    expect(resLive.planOnly).toBe(false)
  })
})