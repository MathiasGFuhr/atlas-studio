import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createEmptyClaudeStatus } from '../../../shared/agents/claude'
import type { ChatTurnEvent } from '../../../shared/editor/editorChatTurn'
import type { EditorProject } from '../../../shared/editor/types'

/**
 * Edição do clipe inteiro em etapas, pelo serviço real do chat: só o provedor, o broker MCP e
 * os repositórios são simulados. Nenhuma chamada externa.
 */

type Exec = { toolName: string; status: 'ok' | 'error'; durationMs: number; timestamp: string; summary?: string }

const state = vi.hoisted(() => ({
  project: null as unknown,
  execs: [] as unknown[],
  attached: true,
  sessions: [] as Array<{ consultationTurn?: boolean; maxToolCalls?: number; exposedTools: string[] }>,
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
      state.sessions.push({ consultationTurn: opts.consultationTurn, maxToolCalls: opts.maxToolCalls, exposedTools })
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
  beforeEach(() => {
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

  it.each(['autonomous_direction', 'assisted'] as const)('planeja em leitura e edita cada trecho (%s) sem confirmação adicional', async (mode) => {
    const t = createService([PLAN, editStage('Abertura com fade.'), 'O refrão já estava bom.', editStage('Final limpo.'), inspectPreview()])
    const end = await t.send(REQUEST, mode)

    expect(end.phase).toBe('completed')
    expect(state.sessions.map((s) => [s.consultationTurn, s.maxToolCalls])).toEqual([
      [true, 24],
      [false, 24],
      [false, 24],
      [false, 24],
      [false, 24],
    ])
    expect(state.sessions[0]!.exposedTools).not.toContain('timeline_apply_patch')
    expect(state.sessions[1]!.exposedTools).toContain('timeline_apply_patch')
    for (const session of state.sessions) {
      expect(session.exposedTools).not.toContain('expansion_control_session')
      expect(session.exposedTools).not.toContain('expansion_request_flow_broll')
    }

    // Cada etapa conhece a direção, o próprio trecho e o que as anteriores fizeram.
    expect(t.prompts[2]).toContain('ETAPA 2 DE 4: "Refrão"')
    expect(t.prompts[2]).toContain('de 30.0 s a 75.0 s')
    expect(t.prompts[2]).toContain('Luz quente e cortes discretos')
    expect(t.prompts[2]).toContain('concluída: Abertura com fade.')
    expect(t.prompts[2]).toContain(REQUEST)
    expect(t.prompts[4]).toContain('emendas entre os trechos (0:30, 1:15)')

    expect(state.snapshots).toEqual([{ label: 'Antes da edição em etapas', version: 1 }])
    const job = jobs().get(PROJECT_ID)!
    expect(job.status).toBe('completed')
    expect(end.text).toContain('concluída com a prévia revisada: 4 de 4 etapas')
    expect(end.text).toContain('Introdução (0:00–0:30): timeline alterada (rev 1 → 2)')
    expect(end.text).toContain('Refrão (0:30–1:15): sem alterações')
    expect(end.result?.appliedToProject).toBe(true)

    // Só a resposta final usa o id do turno: a bolha pendente não some no meio da edição.
    const turnIds = t.messages().filter((m) => m.role === 'assistant').map((m) => m.turnId)
    expect(turnIds.filter((id) => id === end.turnId)).toHaveLength(1)
    expect(turnIds.at(-1)).toBe(end.turnId)
    expect(t.messages().some((m) => m.text.includes('```json'))).toBe(false)
    const usage = t.messages().flatMap(m => m.aiUsage ? [m.aiUsage] : [])
    expect(usage).toHaveLength(5)
    expect(usage.reduce((sum, entry) => sum + (entry.tokens?.totalTokens ?? 0), 0)).toBe(615)
    expect(t.messages().at(-1)?.aiUsage).toBeUndefined()
    expect(t.events.some((e) => e.message?.startsWith('Etapa 2 de 4 · '))).toBe(true)
  })

  it('continua a mesma etapa em nova sessão quando o limite de ações estoura', async () => {
    const hitLimit: Reply = () => {
      applyPatch()
      state.execs.push(exec('get_timeline', 'error', 'Limite de execução desta sessão atingido (24 chamadas de ferramenta).'))
      return 'Fiz metade.'
    }
    const t = createService([PLAN, hitLimit, editStage('Completei.'), hitLimit, hitLimit, 'ok', inspectPreview()])
    const end = await t.send(REQUEST)

    expect(t.prompts[1]).not.toContain('já foi iniciada em uma sessão anterior')
    expect(t.prompts[2]).toContain('ETAPA 1 DE 4')
    expect(t.prompts[2]).toContain('já foi iniciada em uma sessão anterior')
    const job = jobs().get(PROJECT_ID)!
    expect(job.stages.map((s) => [s.passes, s.hitToolLimit])).toEqual([[2, false], [2, true], [1, false], [1, false]])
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
    expect(paused.text).toContain('Edição pausada: 1 de 4 etapas')
    expect(paused.text).toContain('falhou: Limite de uso do provedor atingido')
    expect(jobs().get(PROJECT_ID)!.status).toBe('paused')

    // Serviço novo = app reaberto. Não planeja nem refaz a etapa 1.
    const after = createService([editStage('Refrão pronto.'), 'ok', inspectPreview()])
    const end = await after.send('continue a edição, com refrão mais claro')
    expect(end.text).toContain('concluída com a prévia revisada: 4 de 4 etapas')
    expect(after.prompts).toHaveLength(3)
    expect(after.prompts[0]).toContain('ETAPA 2 DE 4')
    expect(after.prompts[0]).toContain('com refrão mais claro')
    expect(after.prompts[0]).toContain('já foi iniciada em uma sessão anterior')
    expect(state.snapshots).toHaveLength(1)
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
    const t = createService(['{"stages":[{"title":"Montagem","startSec":0}]}', editStage('Clipe curto editado.'), inspectPreview()])
    expect((await t.send(REQUEST)).text).toContain('concluída com a prévia revisada: 2 de 2 etapas')
  })

  it('só conclui ao cobrir a revisão atual e reaproveita a prévia válida ao retomar', async () => {
    const first = createService([PLAN, editStage('Abertura pronta.'), 'ok', 'ok', inspectPreview(0, 120, true), inspectPreview(0, 30)])
    const paused = await first.send(REQUEST)
    expect(paused.text).toContain('Edição pausada: 3 de 4 etapas')
    expect(paused.text).toContain('30.0–120.0 s')
    expect(jobs().get(PROJECT_ID)?.stages.at(-1)?.status).toBe('failed')
    expect(state.sessions.at(-1)?.consultationTurn).toBe(true)

    const resumed = createService([inspectPreview(30)])
    const end = await resumed.send('continue a edição')
    expect(resumed.prompts[0]).toContain('30.000–120.000 s')
    expect(end.text).toContain('concluída com a prévia revisada: 4 de 4 etapas')
    expect(jobs().get(PROJECT_ID)?.status).toBe('completed')
  })

  it('reaproveita inspeções válidas de trechos na mesma revisão, sem renderizar tudo de novo', async () => {
    const t = createService([PLAN, inspectPreview(0, 30), inspectPreview(30, 75), 'Final já bom.', inspectPreview(75, 120)])
    const end = await t.send(REQUEST)
    expect(t.prompts[4]).toContain('75.000–120.000 s')
    expect(t.prompts[4]).not.toContain('0.000–120.000 s')
    expect(end.text).toContain('concluída com a prévia revisada: 4 de 4 etapas')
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
    const plan = (count = 2, createdAt = new Date(Date.now() + 1000).toISOString()) =>
      ({
        sessionId: 'cexp_1',
        phase: 'phase_a_planning',
        createdAt,
        requests: Array.from({ length: count }, () => ({ status: 'planned', selectedModel: 'Veo Lite', errorMessage: null })),
      }) as unknown as CinematicExpansionSessionState
    const setup = (opts: { plan?: CinematicExpansionSessionState | null; flow?: boolean } = {}) => {
      vi.spyOn(defaultCinematicExpansionOrchestrator, 'getLatestSessionForEditorProject').mockReturnValue(
        opts.plan === undefined ? plan() : opts.plan,
      )
      return vi
        .spyOn(defaultCinematicExpansionOrchestrator, 'resumeSession')
        .mockReturnValue({ session: plan(), promise: Promise.resolve(plan()) })
    }
    const allowFlow = (t: ReturnType<typeof createService>, flow = true) =>
      vi.spyOn(t.service, 'getProductionCreativeFreedom').mockReturnValue({
        ...DEFAULT_PRODUCTION_CREATIVE_FREEDOM,
        allowFlowComplementaryScenes: flow,
        allowFlowNewImages: false,
      })
    const savesPlan: Reply = () => {
      state.execs.push(exec('expansion_plan_cinematic_brolls'))
      return 'Duas cenas da plateia.'
    }
    afterEach(() => vi.restoreAllMocks())

    it('"Aplicar direto": o Atlas envia ao Flow sozinho (sempre ativo) e o modelo não recebe ferramenta paga', async () => {
      const resume = setup()
      const t = createService([savesPlan])
      allowFlow(t)
      await t.send('crie cenas b-roll da plateia')
      expect(resume).toHaveBeenCalledTimes(1)
      expect(resume).toHaveBeenCalledWith(expect.objectContaining({ sessionId: 'cexp_1', autoInsertIntoTimeline: true, allowFlowNewImages: true }))
      expect(state.sessions[0].exposedTools).not.toContain('expansion_request_flow_broll')
      expect(t.prompts[0]).toContain('confirmar por mensagem')
      expect(t.prompts[0]).toContain('criar uma imagem nova e animá-la')
      expect(t.messages().at(-1)!.text).toContain('Geração enfileirada no Flow: 2 cena(s) com Veo Lite')
    })

    it('prioriza o lote nativo e não dispara o plano legado, mesmo após erro da geração nativa', async () => {
      const resume = setup()
      const t = createService([
        () => { state.execs.push(exec('expansion_plan_cinematic_brolls'), exec('atlas_flow_create')); return 'Lote nativo registrado.' },
        () => { state.execs.push(exec('expansion_plan_cinematic_brolls'), exec('atlas_flow_create','error')); return 'Lote não confirmado.' },
      ])
      allowFlow(t)
      await t.send('crie cenas b-roll da plateia')
      expect(resume).not.toHaveBeenCalled()
      expect(t.messages().at(-1)!.text).toContain('Pedido registrado no Atlas Flow')
      await t.send('crie cenas b-roll de detalhes da arena')
      expect(resume).not.toHaveBeenCalled()
      expect(t.messages().at(-1)!.text).toContain('Nenhum lote novo foi confirmado no Atlas Flow')
    })

    it('"Revisar plano antes": indica o botão e ainda aceita a confirmação anterior sem chamar o modelo de novo', async () => {
      const resume = setup()
      const t = createService([savesPlan])
      allowFlow(t)
      await t.send('crie cenas b-roll da plateia', 'assisted')
      expect(resume).not.toHaveBeenCalled()
      expect(t.prompts[0]).toContain('botão "Gerar B-rolls"')
      expect(t.prompts[0]).not.toContain('pode gerar')
      await t.send('pode gerar', 'assisted')
      expect(resume).toHaveBeenCalledWith(expect.objectContaining({ sessionId: 'cexp_1', autoInsertIntoTimeline: false, allowFlowNewImages: true }))
      expect(t.prompts).toHaveLength(1)
    })

    it('não gera: pedido só de plano, plano antigo ou cenas demais sem quantidade; nunca bloqueia por permissão de Flow', async () => {
      const resume = setup()
      const t = createService([savesPlan, 'Não consegui salvar.', savesPlan, savesPlan])
      const freedom = allowFlow(t)
      await t.send('Crie o plano de 3 B-rolls no Flow para o refrão')
      setup({ plan: plan(2, '2020-01-01T00:00:00.000Z') })
      await t.send('crie cenas b-roll da plateia')
      expect(t.messages().at(-1)!.text).not.toContain('Geração enfileirada')
      setup({ plan: plan(12) })
      await t.send('crie cenas b-roll da plateia')
      expect(t.messages().at(-1)!.text).toContain('Gerar 12 B-rolls')
      expect(resume).not.toHaveBeenCalled()

      // Mesmo se o projeto tiver salvo allowFlowComplementaryScenes=false no legado, a criação no Flow segue sempre ativa.
      const resumeAfterLegacyOff = setup()
      freedom.mockReturnValue({
        ...DEFAULT_PRODUCTION_CREATIVE_FREEDOM,
        allowFlowComplementaryScenes: false,
        allowFlowNewImages: false,
      })
      await t.send('crie cenas b-roll da plateia')
      expect(t.messages().at(-1)!.text).toContain('Geração enfileirada no Flow')
      expect(resumeAfterLegacyOff).toHaveBeenCalledTimes(1)
    })

    it('não contradiz com "Nada foi enviado ao Flow" quando a sessão já foi retomada no turno', async () => {
      const activePlan = {
        ...plan(2),
        phase: 'awaiting_flow_jobs' as const,
        updatedAt: new Date(Date.now() + 1000).toISOString(),
      } as unknown as CinematicExpansionSessionState
      const resume = setup({ plan: activePlan })
      const resumesInTurn: Reply = () => {
        state.execs.push(exec('expansion_control_session'))
        return 'O envio começou: as duas cenas já estão na fila.'
      }
      const t = createService([resumesInTurn])
      await t.send('crie cenas b-roll da plateia')
      expect(resume).not.toHaveBeenCalled()
      expect(t.messages().at(-1)!.text).toContain('O envio começou')
      expect(t.messages().at(-1)!.text).not.toContain('Nada foi enviado ao Flow')
    })
  })

  it('em "Revisar plano antes", pedido de B-rolls salva o plano; edição normal permanece liberada', async () => {
    const t = createService(['Plano salvo.', 'Sugiro a plateia.'])
    await t.send('crie cenas b-roll da plateia', 'assisted')
    expect(state.sessions[0].exposedTools).toContain('expansion_plan_cinematic_brolls')
    expect(state.sessions[0].exposedTools).toContain('timeline_apply_patch')
    expect(state.sessions[0].exposedTools).not.toContain('expansion_control_session')
    expect(t.prompts[0]).toContain('EDIÇÃO CONVERSACIONAL COM APLICAÇÃO DIRETA')
    expect(t.prompts[0]).toContain('botão "Gerar B-rolls"')
    await t.send('O que você acha de B-rolls da plateia?', 'assisted')
    expect(state.sessions[1].exposedTools).not.toContain('expansion_plan_cinematic_brolls')
    expect(state.sessions[1].exposedTools).toContain('timeline_apply_patch')
    expect(t.prompts[1]).toContain('pedidos exclusivos de opinião ou planejamento')
  })
})
