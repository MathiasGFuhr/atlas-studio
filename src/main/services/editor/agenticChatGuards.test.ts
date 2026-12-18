import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { suggestConversationMode, buildConversationContextBlock, newConversationMessage } from '../../../shared/editor/editorConversation'
import { applyTimelinePatchOperations } from '../../../shared/aiStudio/timelinePatchOps'
import { TimelineApplyPatchInputSchema } from '../../../shared/aiStudio/contracts'
import type { EditorTimeline } from '../../../shared/editor/types'
import { EditorConversationStore } from './EditorConversationStore'
import type { AppDatabase } from '../../db/database'
import { createIsolatedTestDb } from '../aiStudio/aiStudioTestDb'

let activeDb: AppDatabase | null = null
let tempRoot = ''

vi.mock('../../db/database', async () => {
  const actual = await vi.importActual<typeof import('../../db/database')>('../../db/database')
  return {
    ...actual,
    getDb: () => {
      if (!activeDb) throw new Error('Test DB not initialized')
      return activeDb
    },
    flushDatabasePersist: () => activeDb?.persist(),
    getUserDataPath: () => tempRoot,
  }
})

vi.mock('../../paths', () => ({
  getUserDataPath: () => tempRoot,
  getDatabasePath: () => path.join(tempRoot, 'atlas-studio.db'),
}))

import { AtlasToolsExecutor } from '../aiStudio/AtlasToolsExecutor'
import {
  forwardRpcToCentralBroker,
  startAtlasCentralBroker,
  type RunningCentralBroker,
} from '../aiStudio/mcp/atlasCentralBroker'
import { buildEditorMcpSessionToolPolicy } from './editorMcpSession'

describe('Guardas do motor agêntico do AI Director', () => {
  it('suggestConversationMode protege conversas/ideias/feedback como consult e libera comandos explícitos como execute', () => {
    expect(suggestConversationMode('Olá, está funcionando?')).toBe('consult')
    expect(suggestConversationMode('oi')).toBe('consult')
    expect(suggestConversationMode('O que você consegue fazer?')).toBe('consult')
    expect(suggestConversationMode('O que você faria para melhorar este videoclipe?')).toBe('consult')
    expect(suggestConversationMode('Me dê três ideias de abertura.')).toBe('consult')
    expect(suggestConversationMode('Gostei da segunda.')).toBe('consult')

    expect(suggestConversationMode('Pode executar.')).toBe('execute')
    expect(suggestConversationMode('Faça isso agora')).toBe('execute')
    expect(suggestConversationMode('Agora altere somente a tipografia.')).toBe('execute')
    expect(suggestConversationMode('Mude somente a fonte')).toBe('execute')
    expect(suggestConversationMode('Desfaça essa última alteração.')).toBe('execute')
    expect(suggestConversationMode('Crie uma abertura original e insira na timeline')).toBe('execute')
  })

  it('EditorConversationStore deduplica clientMessageId e buildConversationContextBlock inclui toolsInvoked', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-conv-dedup-'))
    try {
      const store = new EditorConversationStore(dir)
      store.appendMessage('proj-1', newConversationMessage({ role: 'user', text: 'Oi', clientMessageId: 'cid-1' }))
      store.appendMessage('proj-1', newConversationMessage({ role: 'user', text: 'Oi', clientMessageId: 'cid-1' }))
      expect(store.getConversation('proj-1').messages).toHaveLength(1)

      store.appendMessage(
        'proj-1',
        newConversationMessage({
          role: 'assistant',
          text: 'Criei a abertura na timeline.',
          toolsInvoked: [{ toolName: 'execute_creative_code', status: 'ok' }, { toolName: 'timeline_apply_patch', status: 'ok' }],
          executionSummary: 'Timeline atualizada (rev 2).',
        }),
      )
      const block = buildConversationContextBlock({ messages: store.getConversation('proj-1').messages })
      expect(block).toContain('execute_creative_code(ok)')
      expect(block).toContain('timeline_apply_patch(ok)')
    } finally {
      fs.rmSync(dir, { recursive: true, force: true })
    }
  })

  it('update_text_clip altera somente a tipografia preservando texto, posição e duração', () => {
    const base: EditorTimeline = {
      aspect: '16:9',
      fps: 24,
      tracks: [{ id: 't-video', kind: 'video', name: 'Vídeo', muted: false, locked: false, hidden: false }],
      clips: [],
      watermarks: [],
    }
    const added = applyTimelinePatchOperations({
      timeline: base,
      operations: [
        {
          op: 'add_text_overlay',
          start: 0.5,
          durationSec: 4,
          title: 'Festa no Céu',
          subtitle: 'Daniel de Jesus',
          templateId: 'classic-minimal',
          fontFamily: 'Archivo',
          fontWeight: 600,
        },
      ],
      assetsById: new Map(),
    })
    const textClip = added.timeline.clips.find((c) => c.role === 'text')!
    expect(textClip.text?.titleStyle?.fontFamily).toBe('Archivo')

    const parsedPatch = TimelineApplyPatchInputSchema.parse({
      projectId: 'p1',
      requestId: 'req-typo-1',
      editorProjectId: 'ed-1',
      expectedVersion: 1,
      reason: 'Alterar somente a tipografia da abertura',
      operations: [
        {
          op: 'update_text_clip',
          clipId: textClip.id,
          fontFamily: 'Segoe UI',
          fontWeight: 700,
          letterSpacing: '0.08em',
          textTransform: 'uppercase',
        },
      ],
    })

    const updated = applyTimelinePatchOperations({
      timeline: added.timeline,
      operations: parsedPatch.operations,
      assetsById: new Map(),
    })
    const nextClip = updated.timeline.clips.find((c) => c.id === textClip.id)!
    expect(nextClip.text?.title).toBe('Festa no Céu')
    expect(nextClip.text?.subtitle).toBe('Daniel de Jesus')
    expect(nextClip.start).toBe(0.5)
    expect(nextClip.outPoint).toBe(4)
    expect(nextClip.text?.titleStyle?.fontFamily).toBe('Segoe UI')
    expect(nextClip.text?.titleStyle?.fontWeight).toBe(700)
    expect(nextClip.text?.titleStyle?.letterSpacing).toBe('0.08em')
    expect(nextClip.text?.titleStyle?.textTransform).toBe('uppercase')
  })
})

describe('Broker Central — limites anti-loop e consultationTurn', () => {
  let broker: RunningCentralBroker | null = null

  beforeEach(async () => {
    tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-broker-loop-'))
    activeDb = await createIsolatedTestDb()
  })

  afterEach(async () => {
    if (broker) {
      await broker.close()
      broker = null
    }
    activeDb = null
    fs.rmSync(tempRoot, { recursive: true, force: true, maxRetries: 4, retryDelay: 80 })
  })

  it('bloqueia excesso de chamadas (maxToolCalls) e chamadas idênticas consecutivas (maxConsecutiveIdenticalCalls)', async () => {
    const executor = new AtlasToolsExecutor()
    broker = await startAtlasCentralBroker({ executor })
    const policy = {
      ...buildEditorMcpSessionToolPolicy({ autonomyMode: 'autonomous_direction', consultationTurn: true }),
      maxToolCalls: 4,
      maxConsecutiveIdenticalCalls: 2,
    }
    const grant = broker.issueSessionToken('user-1', 'chat-loop-test', policy)

    const callListArtists = () =>
      forwardRpcToCentralBroker({
        brokerUrl: broker!.url,
        brokerToken: grant.token,
        request: { jsonrpc: '2.0', id: `call-${Date.now()}`, method: 'tools/call', params: { name: 'list_artists', arguments: {} } },
      })

    const r1 = await callListArtists()
    const r2 = await callListArtists()
    const r3 = await callListArtists()
    expect((r1.result as { isError?: boolean })?.isError).not.toBe(true)
    expect((r2.result as { isError?: boolean })?.isError).not.toBe(true)
    const r3Obj = r3.result as { isError?: boolean; structuredContent?: { error?: { code?: string } } }
    expect(r3Obj.isError).toBe(true)
    expect(r3Obj.structuredContent?.error?.code).toBe('SESSION_TOOL_LOOP_DETECTED')

    // Chamadas variadas até exceder maxToolCalls (2 já contadas; 3ª e 4ª passam; 5ª excede).
    const r4 = await forwardRpcToCentralBroker({
      brokerUrl: broker.url,
      brokerToken: grant.token,
      request: { jsonrpc: '2.0', id: 'c4', method: 'tools/call', params: { name: 'list_mcp_servers', arguments: {} } },
    })
    const r5 = await forwardRpcToCentralBroker({
      brokerUrl: broker.url,
      brokerToken: grant.token,
      request: { jsonrpc: '2.0', id: 'c5', method: 'tools/call', params: { name: 'stock_list_sources', arguments: {} } },
    })
    const r6 = await forwardRpcToCentralBroker({
      brokerUrl: broker.url,
      brokerToken: grant.token,
      request: { jsonrpc: '2.0', id: 'c6', method: 'tools/call', params: { name: 'discover_tools', arguments: {} } },
    })
    expect((r4.result as { isError?: boolean })?.isError).not.toBe(true)
    expect((r5.result as { isError?: boolean })?.isError).not.toBe(true)
    const r6Obj = r6.result as { isError?: boolean; structuredContent?: { error?: { code?: string } } }
    expect(r6Obj.isError).toBe(true)
    expect(r6Obj.structuredContent?.error?.code).toBe('SESSION_TOOL_CALL_LIMIT_EXCEEDED')
  })
})

describe('Ferramentas nativas do Atlas Flow no Editor', () => {
  it('expõe criação, referência e importação a uma sessão operacional, mas nunca libera ferramentas pagas legadas', () => {
    const p = buildEditorMcpSessionToolPolicy({ autonomyMode:'autonomous_direction', interactiveChat:true, permissions:{allowFlowExpansion:true,allowFlowNewImages:true} })
    if (process.env.ATLAS_AI_STUDIO_FORBID_ALL_PAID_TOOLS === '1') return
    expect(p.allowedTools).toContain('atlas_flow_create')
    expect(p.allowedTools).toContain('atlas_flow_import')
    expect(p.allowedTools).toContain('atlas_flow_context')
    expect(p.allowedTools).not.toContain('flow_generate_broll')
    expect(p.allowedTools).not.toContain('expansion_request_flow_broll')
  })
  it('mantém a revisão explicitamente escolhida para geração sem impedir edições comuns', () => {
    const p = buildEditorMcpSessionToolPolicy({ autonomyMode:'assisted', interactiveChat:true, permissions:{allowFlowExpansion:true},allowBrollPlanning:true })
    expect(p.allowedTools).toContain('atlas_flow_context')
    expect(p.allowedTools).toContain('atlas_flow_plan')
    expect(p.deniedTools).toContain('expansion_plan_cinematic_brolls')
    expect(p.allowedTools).toContain('timeline_apply_patch')
    expect(p.allowedTools).not.toContain('atlas_flow_create')
    expect(p.allowedTools).not.toContain('atlas_flow_review')
  })
  it('planejamento interno pode ler referências mas não pode criar cenas', () => {
    const p = buildEditorMcpSessionToolPolicy({ autonomyMode:'autonomous_direction', consultationTurn:true, permissions:{allowFlowExpansion:true}, stageToolScope:{kind:'planning',visualFlow:true} })
    expect(p.allowedTools).toContain('atlas_flow_context')
    expect(p.allowedTools).not.toContain('atlas_flow_create')
    expect(p.deniedTools).toContain('atlas_flow_create')
  })
})
