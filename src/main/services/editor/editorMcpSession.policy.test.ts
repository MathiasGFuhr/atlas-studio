import { describe, expect, it } from 'vitest'
import { buildEditorMcpSessionToolPolicy, createScopedEditorMcpSession } from './editorMcpSession'
import { AGY_MCP_PLUGIN_NAME } from '../antigravity/AntigravityService'
import type { EditingDirectorAutonomyMode } from '../../../shared/agents/claude'

/**
 * Fase 00 do PLANO_MESTRE_EVOLUCAO_ATLAS.md — trava de regressão da política de custo das
 * sessões MCP do Editor AI Director (critério ZC: o AI Director do editor nunca inicia operação paga).
 *
 * A denylist `EDITOR_ALWAYS_DENIED_INFRA_AND_PAID_TOOLS` é aplicada INDEPENDENTEMENTE de
 * permissões, modo de autonomia ou ambiente. Qualquer mudança que permita que uma dessas
 * ferramentas entre na allowlist sob alguma combinação de flags é regressão de custo.
 */

/** Ferramentas pagas/infra que NUNCA podem ser expostas a uma sessão do Editor. */
const ALWAYS_DENIED_PAID_TOOLS = [
  'runpod_start',
  'comfy_generate_lipsync',
  'flow_generate_image',
  'flow_generate_broll',
  'prepare_dependency',
  'approve_concept_for_planning',
  'lock_reference',
  'record_pilot_qc_acceptance',
  'save_research_sources',
  'record_feedback_memory',
  'review_memory_item',
  'save_text_artifact',
  'save_storyboard_scenes',
  'prepare_editor_placeholder_timeline',
  'create_audio_cuts',
  'save_creative_concept',
  'save_visual_bible',
  'save_control_artifact',
  'init_visual_dependency_graph',
  'reconcile_external_job',
  'reanalyze_music_segment',
] as const

type Policy = ReturnType<typeof buildEditorMcpSessionToolPolicy>

function expectNeverExposed(policy: Policy, tool: string) {
  expect(policy.deniedTools, `${tool} deve estar sempre na denylist`).toContain(tool)
  expect(policy.allowedTools, `${tool} jamais pode entrar na allowlist`).not.toContain(tool)
}

describe('editorMcpSession — nomes aceitos pelo Antigravity', () => {
  it('nenhuma ferramenta do editor passa do limite de 64 caracteres do agy', () => {
    const { serverName } = createScopedEditorMcpSession({ ownerUserId: 'local_default', uniqueServerName: true })
    const policy = buildEditorMcpSessionToolPolicy({ autonomyMode: 'autonomous_direction' })
    const tools = [...(policy.allowedTools ?? []), ...(policy.deniedTools ?? [])]
    expect(tools).toContain('expansion_plan_cinematic_brolls')
    const invalid = tools
      .map((tool) => `mcp_${AGY_MCP_PLUGIN_NAME}_${serverName}_${tool}`)
      .filter((name) => !/^[a-zA-Z0-9_-]{1,64}$/.test(name))
    expect(invalid).toEqual([])
  })
})

describe('editorMcpSession — denylist de custo permanente (Fase 00, ZC)', () => {
  it.each(ALWAYS_DENIED_PAID_TOOLS)('bloqueia %s em qualquer modo de autonomia', (tool) => {
    const modes: EditingDirectorAutonomyMode[] = [
      'manual',
      'assisted',
      'autonomous_direction',
      'full_creative_director',
    ]
    for (const mode of modes) {
      const policy = buildEditorMcpSessionToolPolicy({ autonomyMode: mode })
      expectNeverExposed(policy, tool)
    }
    // Sem modo informado (padrão da sessão) também nega.
    expectNeverExposed(buildEditorMcpSessionToolPolicy({}), tool)
  })

  it('mantém as ferramentas pagas de produção negadas mesmo com permissões máximas de Flow/expansão', () => {
    const policy = buildEditorMcpSessionToolPolicy({
      autonomyMode: 'full_creative_director',
      permissions: {
        allowFlowExpansion: true,
        allowFlowNewImages: true,
        allowWebResearch: true,
        allowStockFootageSearch: true,
        allowStockDownload: true,
        allowCreativeCodeLab: true,
        allowHyperFramesRender: true,
      },
    })
    for (const tool of ALWAYS_DENIED_PAID_TOOLS) expectNeverExposed(policy, tool)
    // Microetapa 01.4 (Cost Policy Gate): `expansion_request_flow_broll` é classificada `paid`
    // pelo registro canônico da 01.2 (`KNOWN_OPERATION_COST`) — bloqueio financeiro permanente
    // em qualquer modo de autonomia. Este teste trava o ENDURECIMENTO da Fase 01, não o piso
    // anterior: o gate nunca amplia privilégio. As ferramentas pagas de produção
    // (Flow/Comfy/RunPod) permanecem negadas pela denylist estática.
    expect(policy.allowPaidExternal).toBe(false)
    expect(policy.allowedTools).not.toContain('expansion_request_flow_broll')
    expect(policy.deniedTools).toContain('expansion_request_flow_broll')
  })

  it('negade permanente sob ATLAS_AI_STUDIO_FORBID_ALL_PAID_TOOLS=1', () => {
    const previous = process.env.ATLAS_AI_STUDIO_FORBID_ALL_PAID_TOOLS
    process.env.ATLAS_AI_STUDIO_FORBID_ALL_PAID_TOOLS = '1'
    try {
      const policy = buildEditorMcpSessionToolPolicy({
        autonomyMode: 'full_creative_director',
        permissions: { allowFlowExpansion: true, allowFlowNewImages: true },
      })
      expect(policy.allowPaidExternal).toBe(false)
      expect(policy.deniedTools).toContain('expansion_request_flow_broll')
      for (const tool of ALWAYS_DENIED_PAID_TOOLS) expectNeverExposed(policy, tool)
    } finally {
      if (previous === undefined) delete process.env.ATLAS_AI_STUDIO_FORBID_ALL_PAID_TOOLS
      else process.env.ATLAS_AI_STUDIO_FORBID_ALL_PAID_TOOLS = previous
    }
  })

  it('modo assistido remove mutações editoriais e downloads de stock, mantendo somente leitura + web', () => {
    const policy = buildEditorMcpSessionToolPolicy({ autonomyMode: 'assisted' })
    expect(policy.allowPaidExternal).toBe(false)
    expect(policy.deniedTools).toContain('timeline_apply_patch')
    expect(policy.deniedTools).toContain('timeline_rollback')
    expect(policy.deniedTools).toContain('stock_acquire_and_import')
    expect(policy.deniedTools).toContain('expansion_request_flow_broll')
    expect(policy.allowedTools).toContain('get_timeline')
    expect(policy.allowedTools).toContain('timeline_validate')
  })

  it('"Revisar plano antes" com pedido de execução libera só salvar o plano de B-rolls', () => {
    const base = { autonomyMode: 'assisted', consultationTurn: true, permissions:{allowFlowExpansion:true} } as const
    const review = buildEditorMcpSessionToolPolicy(base)
    const planning = buildEditorMcpSessionToolPolicy({ ...base, allowBrollPlanning: true })
    expect(review.allowedTools).not.toContain('expansion_plan_cinematic_brolls')
    expect(planning.allowedTools!.filter((t) => !review.allowedTools!.includes(t))).toEqual(['atlas_flow_link','atlas_flow_plan'])
    expect(planning.deniedTools).toContain('expansion_plan_cinematic_brolls')
    expect(planning.deniedTools).toContain('atlas_flow_create')
    for (const tool of ['timeline_apply_patch', 'expansion_control_session', 'expansion_request_flow_broll']) {
      expectNeverExposed(planning, tool)
    }
    expect(planning.allowPaidExternal).toBe(false)
  })

  it('chat em modo assistido mantém edição local, preserva revisão de Flow e bloqueio financeiro', () => {
    const policy = buildEditorMcpSessionToolPolicy({ autonomyMode: 'assisted', interactiveChat: true })
    for (const tool of ['timeline_apply_patch', 'timeline_rollback', 'execute_creative_code', 'stock_acquire_and_import']) {
      expect(policy.allowedTools).toContain(tool)
    }
    expect(policy.allowPaidExternal).toBe(false)
    expectNeverExposed(policy, 'expansion_control_session')
    expectNeverExposed(policy, 'expansion_request_flow_broll')
    expectNeverExposed(policy, 'runpod_start')
    const readOnly = buildEditorMcpSessionToolPolicy({ autonomyMode: 'assisted', interactiveChat: true, consultationTurn: true })
    for (const tool of ['timeline_apply_patch', 'execute_creative_code', 'stock_acquire_and_import']) {
      expectNeverExposed(readOnly, tool)
    }
  })

  it('allowlist positiva padrão é default-deny: ferramenta desconhecida não está liberada', () => {
    const policy = buildEditorMcpSessionToolPolicy({ autonomyMode: 'full_creative_director' })
    expect(policy.allowedTools).not.toContain('ferramenta_que_nao_existe')
    expect(policy.policyReason).toBeTruthy()
  })

  it('permitir pesquisa web controla o par de ferramentas de referência pública', () => {
    const withoutWeb = buildEditorMcpSessionToolPolicy({
      autonomyMode: 'full_creative_director',
      permissions: { allowWebResearch: false },
    })
    expect(withoutWeb.deniedTools).toContain('search_cinematographic_references')
    expect(withoutWeb.deniedTools).toContain('inspect_public_vimeo_reference')
    expect(withoutWeb.allowedTools).not.toContain('search_cinematographic_references')

    const withWeb = buildEditorMcpSessionToolPolicy({ autonomyMode: 'full_creative_director' })
    expect(withWeb.allowedTools).toContain('search_cinematographic_references')
    expect(withWeb.allowedTools).toContain('inspect_public_vimeo_reference')
  })
})
describe('editorMcpSession — arsenal criativo da IA do Editor', () => {
  const FREE_ARSENAL = ['execute_creative_code', 'render_remotion_video', 'render_blender_scene', 'segment_video',
    'estimate_depth', 'upscale_media', 'interpolate_video', 'create_video_watermark', 'timeline_apply_patch', 'atlas_flow_create']

  it('libera todas as ferramentas criativas locais nos trechos e no refinamento', () => {
    for (const kind of ['segment', 'refinement'] as const) {
      const policy = buildEditorMcpSessionToolPolicy({
        autonomyMode: 'autonomous_direction', interactiveChat: true, permissions: { allowFlowExpansion: true },
        stageToolScope: { kind, visualFlow: false },
      })
      for (const tool of FREE_ARSENAL) expect(policy.allowedTools, tool).toContain(tool)
      expect(policy.allowPaidExternal).toBe(false)
    }
  })

  it('a consulta e o planejamento continuam sem nada que altere mídia ou timeline', () => {
    for (const stageToolScope of [undefined, { kind: 'planning', visualFlow: false } as const]) {
      const policy = buildEditorMcpSessionToolPolicy({
        autonomyMode: 'autonomous_direction', interactiveChat: true, consultationTurn: true, permissions: { allowFlowExpansion: true },
        ...(stageToolScope ? { stageToolScope } : {}),
      })
      for (const tool of FREE_ARSENAL) expect(policy.allowedTools, tool).not.toContain(tool)
    }
  })
})

describe('escopos econômicos da edição em etapas', () => {
  it('limita planejamento e revisão sem ampliar permissões nem bloquear a edição do trecho', () => {
    const base = { autonomyMode: 'autonomous_direction', interactiveChat: true } as const
    const planning = buildEditorMcpSessionToolPolicy({ ...base, consultationTurn: true, stageToolScope: { kind: 'planning', visualFlow: false } })
    expect(planning.allowedTools).toContain('get_timeline')
    expect(planning.allowedTools).not.toContain('timeline_apply_patch')
    expect(planning.allowedTools).not.toContain('render_timeline_proxy')
    const segment = buildEditorMcpSessionToolPolicy({ ...base, stageToolScope: { kind: 'segment', visualFlow: false } })
    expect(segment.allowedTools).toContain('timeline_apply_patch')
    expect(segment.allowedTools).not.toContain('expansion_plan_cinematic_brolls')
    const review = buildEditorMcpSessionToolPolicy({ ...base, consultationTurn: true, stageToolScope: { kind: 'final_review', visualFlow: false } })
    expect(review.allowedTools).toContain('inspect_render')
    expect(review.allowedTools).toContain('timeline_validate')
    expect(review.allowedTools).not.toContain('timeline_apply_patch')
    expect(review.allowedTools).not.toContain('runpod_start')
  })
})
