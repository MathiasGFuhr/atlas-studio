import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createEmptyClaudeStatus } from '../../../shared/agents/claude'
import * as nativeFlow from './EditorAtlasFlowService'
import type { EditorAtlasFlowPlanSummary, ChatTurnEvent } from '../../../shared/editor/editorChatTurn'
import type { EditorProject } from '../../../shared/editor/types'
import type { AppDatabase } from '../../db/database'
import { createIsolatedTestDb } from '../aiStudio/aiStudioTestDb'
import { setNeuralEnabled, setNeuralContinuityEnabled } from '../neural/NeuralAccessPolicy'
let neuralDb: AppDatabase
vi.mock('../../db/database', async () => ({
  ...await vi.importActual<typeof import('../../db/database')>('../../db/database'),
  getDb: () => neuralDb,
  requestDatabasePersistSoon: () => true,
}))
vi.mock('../neural/NeuralIdentity', () => ({ resolveNeuralOwner: async () => 'a' }))


/**
 * Edição do clipe inteiro em etapas, pelo serviço real do chat: só o provedor, o broker MCP e
 * os repositórios são simulados. Nenhuma chamada externa.
 */

type Exec = { toolName: string; status: 'ok' | 'error'; durationMs: number; timestamp: string; summary?: string }

const state = vi.hoisted(() => ({
  project: null as unknown,
  execs: [] as unknown[],
  attached: true,
  sessions: [] as Array<{ consultationTurn?: boolean; maxToolCalls?: number; exposedTools: string[]; neuralAuditTurnId?: string }>,
  snapshots: [] as Array<{ label: string; version: number }>,
}))
let tempRoot = ''

vi.mock('../../paths', () => ({ getUserDataPath: () => tempRoot }))
vi.mock('../../repositories/editorRepository', () => ({
  editorRepository: {
    getProject: () => state.project,
    listAssets: () => [],
    listTimelineSnapshots: () => [],
    saveTimelineSnapshot: (input: { label: string; version: number }) => {
      state.snapshots.push({ label: input.label, version: input.version })
      return { snapshotId: 'rev-0001-inicial' }
    },
  },
}))
vi.mock('../../repositories/aiStudioRepository', () => ({
  aiStudioRepository: {
    listAllRuns: () => [],
    listStoryboardScenes: () => [],
    getVisualDependencyGraph: () => null,
    getLatestVisualBible: () => null,
    getProjectOwnerUserId: () => 'local_default',
  },
}))
vi.mock('../../repositories/settingsRepository', () => ({
  settingsRepository: { get: () => ({ defaultEditingDirectorProvider: 'claude' }) },
}))
vi.mock('../../repositories/musicRepository', () => ({ musicRepository: { get: () => null } }))
vi.mock('./editorMcpSession', async () => {
  const actual = await vi.importActual<typeof import('./editorMcpSession')>('./editorMcpSession')
  return {
    ...actual,
    createScopedEditorMcpSession: (opts: Parameters<typeof actual.createScopedEditorMcpSession>[0]) => {
      const exposedTools = actual.buildEditorMcpSessionToolPolicy(opts).allowedTools ?? []
      state.sessions.push({ consultationTurn: opts.consultationTurn, maxToolCalls: opts.maxToolCalls, exposedTools, ...(opts.neuralAuditTurnId ? {neuralAuditTurnId:opts.neuralAuditTurnId}: {}) })
      state.execs = []
      return {
        attached: state.attached,
        serverName: 'atlas_editor',
        mcpConfigPath: path.join(os.tmpdir(), 'fake-mcp.json'),
        mcpServers: {},
        exposedTools,
        reason: null,
        getToolExecutions: () => [...state.execs],
        buildTelemetry: () => ({}),
        cleanup: () => undefined,
      }
    },
  }
})

import { EditorAiDirectorService } from './EditorAiDirectorService'
import { EditorConversationStore } from './EditorConversationStore'
import { StagedEditJobStore } from './StagedEditJobStore'
import { defaultCinematicExpansionOrchestrator } from '../creativeEngine/CinematicExpansionOrchestrator'
import type { CinematicExpansionSessionState } from '../../../shared/creativeEngine/cinematicExpansion'
import { DEFAULT_PRODUCTION_CREATIVE_FREEDOM } from '../../../shared/creativeEngine/sessionContracts'
import { persistentProductionQueueStore } from '../aiStudio/PersistentProductionQueueStore'

const PROJECT_ID = 'ed-staged'
const REQUEST = 'Edite este videoclipe inteiro com cortes cinematográficos.'
const PLAN = `\`\`\`json
{"direction":"Luz quente e cortes discretos","stages":[
 {"title":"Introdução","startSec":0,"endSec":30,"objective":"Abrir devagar"},
 {"title":"Refrão","startSec":30,"endSec":75,"objective":"Subir a energia"},
 {"title":"Final","startSec":75,"endSec":120,"objective":"Encerrar em silêncio"}]}
\`\`\``

const project = () => state.project as EditorProject
const jobs = () => new StagedEditJobStore(path.join(tempRoot, 'editor-staged-edits'))
const exec = (toolName: string, status: Exec['status'] = 'ok', summary?: string): Exec => ({
  toolName,
  status,
  durationMs: 5,
  timestamp: '2026-12-15T00:00:00.000Z',
  ...(summary ? { summary } : {}),
})
const applyPatch = () => {
  state.project = { ...project(), timelineVersion: (project().timelineVersion ?? 1) + 1 }
  state.execs.push(exec('timeline_apply_patch'))
}

type PromptRequest = { prompt: string; signal?: AbortSignal; onTextDelta?: (d: string) => void }
type Reply = string | ((req: PromptRequest) => string | Promise<string>)

/** Cada chamada ao provedor consome a próxima resposta do roteiro. */
function createService(script: Reply[]) {
  const prompts: string[] = []
  const status = {
    ...createEmptyClaudeStatus(),
    connected: true,
    authenticated: true,
    activeModality: 'claude_cli' as const,
    authState: 'connected' as const,
  }
  const claudeService = {
    getStatus: () => status,
    healthCheck: async () => status,
    runAuthorizedPrompt: async (req: PromptRequest) => {
      prompts.push(req.prompt)
      const reply = script.shift()
      if (reply === undefined) throw new Error('Chamada inesperada ao provedor')
      const text = typeof reply === 'string' ? reply : await reply(req)
      return { text, modality: 'claude_cli' as const, requestedModel: null, canonicalModel: 'claude', costNote: null, tokenUsage: { inputTokens: 100, outputTokens: 23, cachedInputTokens: 0, cacheWriteTokens: 0, reasoningTokens: null, totalTokens: 123 } }
    },
  }
  const conversations = new EditorConversationStore(path.join(tempRoot, 'conversas'))
  const service = new EditorAiDirectorService(
    { claudeService } as unknown as ConstructorParameters<typeof EditorAiDirectorService>[0],
    conversations,
  )
  const events: ChatTurnEvent[] = []
  service.setChatTurnListener((e) => events.push(e))
  let seq = 0
  const send = async (userText: string, autonomyMode = 'autonomous_direction') => {
    const res = service.startChatTurn({
      projectId: PROJECT_ID,
      clientMessageId: `cm-${(seq += 1)}-${Math.random()}`,
      userText,
      provider: 'claude',
      autonomyMode,
    })
    expect(res.error).toBeNull()
    await vi.waitFor(() => {
      expect(events.some((e) => e.turnId === res.turnId && ['completed', 'cancelled', 'error'].includes(e.phase))).toBe(true)
    })
    return events.find((e) => e.turnId === res.turnId && ['completed', 'cancelled', 'error'].includes(e.phase))!
  }
  return { service, prompts, events, send, messages: () => conversations.getConversation(PROJECT_ID).messages }
}

const REFINED = 'Nada a reforçar.\nMENOR_NOTA: 8,5'

const editStage = (summary: string): Reply => () => {
  applyPatch()
  return summary
}

const inspectPreview = (startSec = 0, endSec?: number, oldRevision = false): Reply => () => {
  const revision = (project().timelineVersion ?? 1) - Number(oldRevision)
  const end = endSec ?? project().duration
  for (let start = startSec; start < end; start += 30) {
    const stop = Math.min(end, start + 30)
    const duration = stop - start
    const hash = `render-${revision}-${start}-${stop}`
    const samples = Math.max(2, Math.ceil(duration / 5))
    state.execs.push({
      ...exec('render_timeline_proxy'), outcome: 'ok', editorProjectId: PROJECT_ID,
      timelineRevision: revision, previewSha256: hash, previewRange: { startSec: start, endSec: stop },
    }, {
      ...exec('inspect_render'), outcome: 'ok', editorProjectId: PROJECT_ID,
      requestId: `inspect-${hash}`, previewSha256: hash, previewDecodeOk: true, previewHasAudio: true,
      visualEvidence: true, previewDurationSec: duration,
      previewSampleTimesSec: Array.from({ length: samples + 1 }, (_, index) => (index / samples) * duration),
    })
  }
  return 'Prévia renderizada e inspecionada.'
}

describe('Edição do clipe inteiro em etapas', () => {
  beforeEach(async () => {
    neuralDb = await createIsolatedTestDb()
    tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-staged-'))
    state.attached = true
    state.sessions = []
    state.snapshots = []
    state.execs = []
    state.project = {
      id: PROJECT_ID,
      name: 'O Milagre',
      musicName: 'O Milagre',
      channelName: 'Artista',
      timeline: {
        aspect: '16:9', fps: 24,
        tracks: [{ id: 'master', kind: 'audio', name: 'Áudio master', muted: false, hidden: false, locked: true }],
        clips: [{ id: 'audio', assetId: 'wav', trackId: 'master', role: 'media', start: 0, inPoint: 0, outPoint: 120, volume: 1 }],
        watermarks: [],
      },
      timelineVersion: 1,
      musicProjectId: null,
      musicTrackId: null,
      channelId: null,
      duration: 120,
      lastExportPath: null,
      createdAt: '2026-12-14T00:00:00.000Z',
      updatedAt: '2026-12-14T00:00:00.000Z',
    }
  })
  afterEach(() => fs.rmSync(tempRoot, { recursive: true, force: true }))

  it('não despacha uma retomada não comprovada quando Continuity está ativo',async()=>{
    const first=createService([PLAN,editStage('Abertura.'),()=>{throw new Error('falha anterior')}])
    await first.send(REQUEST)
    const previous=jobs().get(PROJECT_ID)!
    expect(previous.status).toBe('paused')
    setNeuralEnabled('a',{expectedAccountId:'a',enabled:true})
    setNeuralContinuityEnabled('a',{expectedAccountId:'a',enabled:true})
    const second=createService([])
    const outcome=await second.send('continue a edição')
    expect(outcome.phase).toBe('error')
    expect(second.prompts).toHaveLength(0)
    expect(jobs().get(PROJECT_ID)).toEqual(previous)
  })

  it('propaga o turno pai ao broker somente em nova edição staged com opt-in e vínculo comprovado', async()=>{
    const now='2026-12-19T12:00:00.000Z'
    neuralDb.prepare('INSERT INTO projects(id,name,created_at,updated_at) VALUES (?,?,?,?)').run('music-a','Música',now,now)
    neuralDb.prepare('INSERT INTO editor_projects(id,name,music_project_id,timeline_version,timeline_json,created_at,updated_at) VALUES (?,?,?,?,?,?,?)').run(PROJECT_ID,'Editor','music-a',1,JSON.stringify(project().timeline),now,now)
    neuralDb.prepare('INSERT INTO ai_studio_runs(id,owner_user_id,project_id,editor_project_id,created_at,updated_at) VALUES (?,?,?,?,?,?)').run('run-a','a','music-a',PROJECT_ID,now,now)
    setNeuralEnabled('a',{expectedAccountId:'a',enabled:true})
    setNeuralContinuityEnabled('a',{expectedAccountId:'a',enabled:true})
    const t=createService([PLAN,editStage('Introdução.'),editStage('Refrão.'),editStage('Final.'),REFINED,inspectPreview()])
    const result=await t.send(REQUEST)
    expect(result.phase).toBe('completed')
    expect(state.sessions.length).toBeGreaterThan(1)
    expect(state.sessions.every(s=>s.neuralAuditTurnId===result.turnId)).toBe(true)
  })
  it.each(['autonomous_direction', 'assisted'] as const)('planeja em leitura e edita cada trecho (%s) sem confirmação adicional', async (mode) => {
    const t = createService([PLAN, editStage('Abertura com fade.'), 'O refrão já estava bom.', editStage('Final limpo.'), REFINED, inspectPreview()])
    const end = await t.send(REQUEST, mode)

    expect(end.phase).toBe('completed')
    expect(state.sessions.map((s) => [s.consultationTurn, s.maxToolCalls])).toEqual([
      [true, 32],
      [false, 120],
      [false, 120],
      [false, 120],
      [false, 120],
      [false, 120],
    ])
    expect(state.sessions.every(s=>s.neuralAuditTurnId===undefined)).toBe(true)
    expect(state.sessions[0]!.exposedTools).not.toContain('timeline_apply_patch')
    expect(state.sessions[1]!.exposedTools).toContain('timeline_apply_patch')
    for (const session of state.sessions) {
      expect(session.exposedTools).not.toContain('expansion_control_session')
      expect(session.exposedTools).not.toContain('expansion_request_flow_broll')
    }

    // Cada etapa conhece a direção, o próprio trecho e o que as anteriores fizeram.
    expect(t.prompts[2]).toContain('ETAPA 2 DE 5: "Refrão"')
    expect(t.prompts[2]).toContain('de 30.0 s a 75.0 s')
    expect(t.prompts[2]).toContain('Luz quente e cortes discretos')
    expect(t.prompts[2]).toContain('concluída: Abertura com fade.')
    expect(t.prompts[2]).toContain(REQUEST)
    expect(t.prompts[5]).toContain('emendas entre os trechos (0:30, 1:15)')

    expect(state.snapshots).toEqual([{ label: 'Antes da edição em etapas', version: 1 }])
    const job = jobs().get(PROJECT_ID)!
    expect(job.status).toBe('completed')
    expect(end.text).toContain('concluída com a prévia revisada: 5 de 5 etapas')
    expect(end.text).toContain('Introdução (0:00–0:30): timeline alterada (rev 1 → 2)')
    expect(end.text).toContain('Refrão (0:30–1:15): sem alterações')
    expect(end.result?.appliedToProject).toBe(true)

    // Só a resposta final usa o id do turno: a bolha pendente não some no meio da edição.
    const turnIds = t.messages().filter((m) => m.role === 'assistant').map((m) => m.turnId)
    expect(turnIds.filter((id) => id === end.turnId)).toHaveLength(1)
    expect(turnIds.at(-1)).toBe(end.turnId)
    expect(t.messages().some((m) => m.text.includes('```json'))).toBe(false)
    const usage = t.messages().flatMap(m => m.aiUsage ? [m.aiUsage] : [])
    expect(usage).toHaveLength(6)
    expect(usage.reduce((sum, entry) => sum + (entry.tokens?.totalTokens ?? 0), 0)).toBe(738)
    expect(t.messages().at(-1)?.aiUsage).toBeUndefined()
    expect(t.events.some((e) => e.message?.startsWith('Etapa 2 de 5 · '))).toBe(true)
  })

  it('continua a mesma etapa em nova sessão quando o limite de ações estoura', async () => {
    const hitLimit: Reply = () => {
      applyPatch()
      state.execs.push(exec('get_timeline', 'error', 'Limite de execução desta sessão atingido (24 chamadas de ferramenta).'))
      return 'Fiz metade.'
    }
    const t = createService([PLAN, hitLimit, editStage('Completei.'), hitLimit, hitLimit, 'ok', REFINED, inspectPreview()])
    const end = await t.send(REQUEST)

    expect(t.prompts[1]).not.toContain('já foi iniciada em uma sessão anterior')
    expect(t.prompts[2]).toContain('ETAPA 1 DE 5')
    expect(t.prompts[2]).toContain('já foi iniciada em uma sessão anterior')
    const job = jobs().get(PROJECT_ID)!
    expect(job.stages.map((s) => [s.passes, s.hitToolLimit])).toEqual([[2, false], [2, true], [1, false], [1, false], [1, false]])
    expect(end.text).toContain('encerrada no limite de ações')
  })

  it('pausa na falha, mantém o que foi feito e retoma depois de reiniciar o app', async () => {
    const before = createService([
      PLAN,
      editStage('Abertura pronta.'),
      () => {
        throw new Error('Limite de uso do provedor atingido')
      },
    ])
    const paused = await before.send(REQUEST)
    expect(paused.text).toContain('Edição pausada: 1 de 5 etapas')
    expect(paused.text).toContain('falhou: Limite de uso do provedor atingido')
    expect(jobs().get(PROJECT_ID)!.status).toBe('paused')

    // Serviço novo = app reaberto. Não planeja nem refaz a etapa 1.
    const after = createService([editStage('Refrão pronto.'), 'ok', REFINED, inspectPreview()])
    const end = await after.send('continue a edição, com refrão mais claro')
    expect(end.text).toContain('concluída com a prévia revisada: 5 de 5 etapas')
    expect(after.prompts).toHaveLength(4)
    expect(after.prompts[0]).toContain('ETAPA 2 DE 5')
    expect(after.prompts[0]).toContain('com refrão mais claro')
    expect(after.prompts[0]).toContain('já foi iniciada em uma sessão anterior')
    expect(state.snapshots).toHaveLength(1)
  })

  it('refinamento abaixo da meta ganha uma segunda passagem, e só uma', async () => {
    const weak = 'Refrão ainda fraco.\nMENOR_NOTA: 6'
    const t = createService([PLAN, 'ok', 'ok', 'ok', weak, weak, inspectPreview()])
    const end = await t.send(REQUEST)
    expect(end.phase).toBe('completed')
    expect(jobs().get(PROJECT_ID)!.stages.find((s) => s.kind === 'refinement')).toMatchObject({ passes: 2, status: 'done' })
  })

  it('cancelar impede as próximas etapas e permite continuar', async () => {
    const t = createService([
      PLAN,
      (req) =>
        new Promise((_, reject) => {
          req.signal?.addEventListener('abort', () => reject(new Error('abortado')))
          setTimeout(() => t.service.cancelChatTurn({ projectId: PROJECT_ID }), 0)
        }),
    ])
    const end = await t.send(REQUEST)
    expect(end.phase).toBe('cancelled')
    await vi.waitFor(() => expect(jobs().get(PROJECT_ID)!.status).toBe('paused'))
    expect(t.prompts).toHaveLength(2)
    expect(jobs().get(PROJECT_ID)!.stages[0]).toMatchObject({ status: 'pending', passes: 1 })
    expect(t.messages().at(-1)).toMatchObject({ turnId: end.turnId, cancelled: true })
  })

  it('sem ferramentas de edição conectadas, não começa e avisa', async () => {
    state.attached = false
    const t = createService([PLAN])
    const end = await t.send(REQUEST)
    expect(end.phase).toBe('error')
    expect(end.error).toContain('não estão conectadas')
    expect(jobs().get(PROJECT_ID)).toBeNull()
    expect(state.snapshots).toHaveLength(0)
  })

  it('pedido pontual segue em um turno comum inclusive no modo assistido', async () => {
    const t = createService(['ok', 'ok'])
    await t.send('Coloque um título na abertura.', 'assisted')
    await t.send('Ajuste somente a tipografia.')
    expect(t.prompts).toHaveLength(2)
    expect(jobs().get(PROJECT_ID)).toBeNull()
  })

  it('revisa também um clipe curto quando o pedido é editar o clipe inteiro', async () => {
    const shortProject = project()
    state.project = { ...shortProject, duration: 40, timeline: {
      ...shortProject.timeline, clips: shortProject.timeline.clips.map((clip) => ({ ...clip, outPoint: 40 })),
    } }
    const t = createService(['{"stages":[{"title":"Montagem","startSec":0}]}', editStage('Clipe curto editado.'), REFINED, inspectPreview()])
    expect((await t.send(REQUEST)).text).toContain('concluída com a prévia revisada: 3 de 3 etapas')
  })

  it('só conclui ao cobrir a revisão atual e reaproveita a prévia válida ao retomar', async () => {
    const first = createService([PLAN, editStage('Abertura pronta.'), 'ok', 'ok', REFINED, inspectPreview(0, 120, true), inspectPreview(0, 30)])
    const paused = await first.send(REQUEST)
    expect(paused.text).toContain('Edição pausada: 4 de 5 etapas')
    expect(paused.text).toContain('30.0–120.0 s')
    expect(jobs().get(PROJECT_ID)?.stages.at(-1)?.status).toBe('failed')
    expect(state.sessions.at(-1)?.consultationTurn).toBe(true)

    const resumed = createService([inspectPreview(30)])
    const end = await resumed.send('continue a edição')
    expect(resumed.prompts[0]).toContain('30.000–120.000 s')
    expect(end.text).toContain('concluída com a prévia revisada: 5 de 5 etapas')
    expect(jobs().get(PROJECT_ID)?.status).toBe('completed')
  })

  it('reaproveita inspeções válidas de trechos na mesma revisão, sem renderizar tudo de novo', async () => {
    const t = createService([PLAN, inspectPreview(0, 30), inspectPreview(30, 75), 'Final já bom.', REFINED, inspectPreview(75, 120)])
    const end = await t.send(REQUEST)
    expect(t.prompts[5]).toContain('75.000–120.000 s')
    expect(t.prompts[5]).not.toContain('0.000–120.000 s')
    expect(end.text).toContain('concluída com a prévia revisada: 5 de 5 etapas')
  })

  it('link do Flow no chat é salvo pelo Atlas e o modelo recebe o resultado', async () => {
    const id = '11111111-2222-4333-8444-555555555555'
    vi.spyOn(persistentProductionQueueStore, 'getFlowProjectBinding').mockReturnValue(null)
    vi.spyOn(persistentProductionQueueStore, 'findOtherRunBoundToFlowProject').mockReturnValue(null)
    const save = vi
      .spyOn(persistentProductionQueueStore, 'upsertFlowProjectBinding')
      .mockReturnValue({} as ReturnType<typeof persistentProductionQueueStore.upsertFlowProjectBinding>)
    const t = createService(['Pronto, vou usar esse projeto.'])
    const end = await t.send(`Crie cenas novas neste projeto: https://flow.google.com/project/${id}?hl=en`)
    expect(end.phase).toBe('completed')
    expect(save).toHaveBeenCalledWith(expect.objectContaining({ runId: PROJECT_ID, flowProjectId: id }))
    expect(t.prompts[0]).toContain('RESULTADO JÁ EXECUTADO PELO ATLAS NESTA MENSAGEM')
    expect(t.prompts[0]).toContain('PRODUÇÃO DE ORIGEM')
    vi.restoreAllMocks()
  })

  describe('criação no Flow pedida no chat', () => {
    let pending:EditorAtlasFlowPlanSummary|null=null
    const setup=()=>{
      pending=null
      vi.spyOn(nativeFlow,'getPendingEditorAtlasFlowPlan').mockImplementation(()=>pending)
      const confirm=vi.spyOn(nativeFlow,'confirmPendingEditorAtlasFlowPlan').mockImplementation(async()=>{pending=null;return {status:'ok',requestId:'confirmed'}})
      const resume=vi.spyOn(defaultCinematicExpansionOrchestrator,'resumeSession')
      return {confirm,resume}
    }
    const savesPlan=(count=2):Reply=>()=>{
      pending={id:`native-${count}`,editorProjectId:PROJECT_ID,flowProjectId:'flow',sceneCount:count,createdAt:new Date().toISOString(),scenes:[]}
      state.execs.push(exec('atlas_flow_plan'));return 'Plano salvo.'
    }
    afterEach(()=>vi.restoreAllMocks())
    it('prioriza lote nativo e jamais dispara plano legado, mesmo após erro nativo',async()=>{
      const {resume,confirm}=setup()
      const t=createService([
        ()=>{state.execs.push(exec('atlas_flow_create'));return 'Lote nativo registrado.'},
        ()=>{state.execs.push(exec('atlas_flow_create','error'),exec('expansion_plan_cinematic_brolls'));return 'Lote não confirmado.'}
      ])
      await t.send('crie cenas b-roll da plateia')
      expect(t.messages().at(-1)!.text).toContain('Pedido registrado no Atlas Flow')
      await t.send('crie cenas b-roll de detalhes da arena')
      expect(t.messages().at(-1)!.text).toContain('Nenhum lote novo foi confirmado no Atlas Flow')
      expect(resume).not.toHaveBeenCalled();expect(confirm).not.toHaveBeenCalled()
    })
    it('revisão assistida salva e confirma o plano nativo sem novo modelo',async()=>{
      const {resume,confirm}=setup()
      const t=createService([savesPlan()])
      await t.send('crie cenas b-roll da plateia','assisted')
      expect(confirm).not.toHaveBeenCalled()
      expect(t.messages().at(-1)!.text).toContain('Gerar 2 B-rolls')
      await t.send('pode gerar','assisted')
      expect(confirm).toHaveBeenCalledExactlyOnceWith(PROJECT_ID,'native-2')
      expect(resume).not.toHaveBeenCalled();expect(t.prompts).toHaveLength(1)
    })
    it('não envia plano antigo nem lote acima de 8 cenas sem quantidade pedida',async()=>{
      const {resume,confirm}=setup()
      const t=createService([savesPlan(12),'Não consegui salvar.'])
      await t.send('crie cenas b-roll da plateia')
      expect(t.messages().at(-1)!.text).toContain('Gerar 12 B-rolls')
      await t.send('crie cenas b-roll da plateia')
      expect(confirm).not.toHaveBeenCalled();expect(resume).not.toHaveBeenCalled()
    })
  })

  it('em "Revisar plano antes", pedido de B-rolls salva o plano; edição normal permanece liberada', async () => {
    const t = createService(['Plano salvo.', 'Sugiro a plateia.'])
    await t.send('crie cenas b-roll da plateia', 'assisted')
    expect(state.sessions[0].exposedTools).toContain('atlas_flow_plan')
    expect(state.sessions[0].exposedTools).toContain('timeline_apply_patch')
    expect(state.sessions[0].exposedTools).not.toContain('expansion_control_session')
    expect(t.prompts[0]).toContain('EDIÇÃO CONVERSACIONAL COM APLICAÇÃO DIRETA')
    expect(t.prompts[0]).toContain('botão "Gerar B-rolls"')
    await t.send('O que você acha de B-rolls da plateia?', 'assisted')
    expect(state.sessions[1].exposedTools).not.toContain('atlas_flow_plan')
    expect(state.sessions[1].exposedTools).toContain('timeline_apply_patch')
    expect(t.prompts[1]).toContain('pedidos exclusivos de opinião ou planejamento')
  })
})
