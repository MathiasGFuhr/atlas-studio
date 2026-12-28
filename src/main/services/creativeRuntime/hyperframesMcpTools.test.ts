import { describe, expect, it, vi } from 'vitest'
import { ATLAS_MCP_TOOL_DESCRIPTORS } from '../../../shared/aiStudio/contracts'
import { buildEditorMcpSessionToolPolicy } from '../editor/editorMcpSession'
import type { CreativeCodeExecutionRequest, CreativeCodeLabRuntimeService } from './CreativeCodeLabRuntimeService'
import { createCreativeRuntimeMcpExtension } from './CreativeRuntimeMcpExtension'

function setup() {
  const executeAndInspect = vi.fn(async (_req: CreativeCodeExecutionRequest) => ({ ok: true, artifact: null, inspection: null }))
  const ext = createCreativeRuntimeMcpExtension({ codeLab: { executeAndInspect } as unknown as CreativeCodeLabRuntimeService })
  return { ext, executeAndInspect }
}

describe('ferramentas MCP do catálogo HyperFrames', () => {
  it('são publicadas sem custo e sem colidir com o contrato do app', () => {
    const { ext } = setup()
    const tools = ext.listDescriptors().filter((d) => d.name.startsWith('hyperframes_'))
    expect(tools.map((d) => [d.name, d.readOnly, d.paidExternal])).toEqual([
      ['hyperframes_catalog', true, false],
      ['hyperframes_render', false, false],
    ])
    expect(ATLAS_MCP_TOOL_DESCRIPTORS.some((d) => d.name.startsWith('hyperframes_'))).toBe(false)
  })

  it('devolve peças com variáveis e limites para a IA preencher', async () => {
    const { ext } = setup()
    const res = await ext.execute('hyperframes_catalog', { category: 'lower_third', limit: 2 })
    const data = res.data as { total: number; pieces: Array<{ id: string; variables: Array<{ id: string }> }>; more: unknown[] }
    expect(res.status).toBe('ok')
    expect(data.pieces).toHaveLength(2)
    expect(data.more).toHaveLength(data.total - 2)
    expect(data.pieces[0]!.variables.map((v) => v.id)).toEqual(expect.arrayContaining(['name', 'role', 'accentColor', 'fontFamily']))
  })

  it('renderiza a peça com o texto pedido, transparente e em 1920×1080', async () => {
    const { ext, executeAndInspect } = setup()
    const res = await ext.execute('hyperframes_render', {
      projectId: 'p1', pieceId: 'lt-clean-bar', variables: { name: 'Daniel de Jesus', role: 'Fé' }, durationSec: 6,
    })
    expect(res.status).toBe('ok')
    const req = executeAndInspect.mock.calls[0]![0]
    expect(req).toMatchObject({
      compositionId: 'hf_lt-clean-bar', engine: 'hyperframes_html', width: 1920, height: 1080, fps: 24, durationSec: 6,
      transparentBackground: true, compositionRole: 'title_overlay', outputFormat: 'webm_vp9_alpha',
    })
    expect(req.htmlSource).toContain('Daniel de Jesus')
  })

  it('devolve erro corrigível, sem renderizar, quando a variável é inválida', async () => {
    const { ext, executeAndInspect } = setup()
    const res = await ext.execute('hyperframes_render', { projectId: 'p1', pieceId: 'lt-clean-bar', variables: { nome: 'x' } })
    expect(res.status).toBe('retryable_error')
    expect(res.error?.code).toBe('HYPERFRAMES_INVALID_VARIABLE')
    expect(executeAndInspect).not.toHaveBeenCalled()
  })

  it('libera a consulta em leitura e o render só quando a IA pode editar', () => {
    const consult = buildEditorMcpSessionToolPolicy({ consultationTurn: true })
    expect(consult.allowedTools).toContain('hyperframes_catalog')
    expect(consult.allowedTools).not.toContain('hyperframes_render')
    const chat = buildEditorMcpSessionToolPolicy({ interactiveChat: true })
    expect(chat.allowedTools).toEqual(expect.arrayContaining(['hyperframes_catalog', 'hyperframes_render']))
    expect(buildEditorMcpSessionToolPolicy({ interactiveChat: true, permissions: { allowCreativeCodeLab: false, allowHyperFramesRender: false } }).allowedTools).not.toContain('hyperframes_render')
  })
})
