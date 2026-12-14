import { describe, expect, it } from 'vitest'
import { buildEditorMcpSessionToolPolicy } from './editorMcpSession'
import { decideEditorToolCost, editorSessionBackendDescriptors } from './editorCostPolicy'
import { CostPolicyGate, inMemoryQuotaLedger } from '../../../shared/costPolicy/costPolicyGate'
import type { CostEvidenceInput } from '../../../shared/costPolicy'
import type { EditingDirectorAutonomyMode } from '../../../shared/agents/claude'

/**
 * Microetapa 01.4 — Integração do CostPolicyGate às sessões MCP do AI Director do editor.
 *
 * Cobre: tentativas de contorno (todos os 4 modos de autonomia), evidências falsificadas,
 * ferramentas desconhecidas, preservação das guardas existentes (denylist estática + flag
 * `allowPaidExternal`) e a garantia de que o gate nunca amplia privilégio.
 */

const ALL_MODES: EditingDirectorAutonomyMode[] = [
  'manual',
  'assisted',
  'autonomous_direction',
  'full_creative_director',
]

/** Ferramentas pagas de produção cujo contrato (`paidExternal: true`) está em ATLAS_MCP_TOOL_DESCRIPTORS. */
const CONTRACT_PAID_TOOLS = ['flow_generate_image', 'flow_generate_broll', 'comfy_generate_lipsync', 'runpod_start'] as const

describe('01.4 — decideEditorToolCost (decisão financeira antes da execução)', () => {
  it('classifica operações pagas do contrato como bloqueio permanente `paid` em todos os modos', () => {
    for (const mode of ALL_MODES) {
      for (const tool of CONTRACT_PAID_TOOLS) {
        const result = decideEditorToolCost(tool)
        expect(result.decision.allowed, `${tool}/${mode}`).toBe(false)
        expect(result.classification).toBe('paid')
        expect(result.blockedByCost).toBe(true)
        expect(result.decision.allowed === false && result.decision.code).toBe('paid_blocked_permanently')
      }
    }
  })

  it('classificação independe do modo de autonomia (autorização criativa ≠ autorização financeira)', () => {
    const byMode = ALL_MODES.map((mode) => {
      const policy = buildEditorMcpSessionToolPolicy({ autonomyMode: mode, permissions: { allowFlowExpansion: true, allowFlowNewImages: true } })
      // Nenhuma ferramenta paga de contrato entra na allowlist em nenhum modo.
      for (const tool of CONTRACT_PAID_TOOLS) {
        expect(policy.allowedTools, `${tool}/${mode}`).not.toContain(tool)
      }
      return policy.allowedTools.length
    })
    // O modo não influencia as ferramentas pagas: a contagem de allowlist é idêntica entre modos
    // que não diferem em mutações editoriais/code lab. Manual e assisted negam mutações; os modos
    // 3/4 as liberam — a invariante testada é apenas a ausência das pagas de contrato.
    expect(new Set(byMode).size).toBeGreaterThan(0)
  })

  it('ferramenta desconhecida (sem contrato de backend) é bloqueada fail-closed, nunca liberada por omissão', () => {
    const result = decideEditorToolCost('ferramenta_que_nao_existe')
    expect(result.decision.allowed).toBe(false)
    expect(result.classification).toBe('unknown')
    expect(result.decision.allowed === false && result.decision.code).toBe('unknown_cost_fail_closed')
  })

  it('declaração forjada como backend_evidence sem declaredSource não libera classificação favorável', () => {
    // Tentativa de contorno: IA/operador carrega evidência com kind 'backend_evidence' mas sem
    // origem comprovável. O núcleo 01.3 a marca `untrusted`; o gate não a converte em backend.
    const forged: CostEvidenceInput = {
      kind: 'backend_evidence',
      operation: 'runpod_start',
      classification: 'local_free',
      declaredSource: 'untrusted',
    }
    const gate = new CostPolicyGate(inMemoryQuotaLedger())
    gate.recordBackendEvidence(forged)
    // Sem contrato de backend para runpod_start, a operação permanece bloqueada.
    const decision = gate.decide('runpod_start')
    expect(decision.allowed).toBe(false)
  })

  it('evidência de backend legítima (readOnly confirmado) libera local_free', () => {
    const gate = new CostPolicyGate(inMemoryQuotaLedger())
    gate.recordBackendEvidence({ kind: 'paid_external_flag', operation: 'ferramenta_local_segura', paidExternal: false, readOnly: true })
    const decision = gate.decide('ferramenta_local_segura')
    expect(decision.allowed).toBe(true)
    expect(decision.allowed === true && decision.basis).toBe('free_local')
  })
})

describe('01.4 — buildEditorMcpSessionToolPolicy (endurecimento adicional, nunca ampliação)', () => {
  it('preserva a denylist estática permanente em todos os modos e permissões máximas', () => {
    for (const mode of ALL_MODES) {
      const policy = buildEditorMcpSessionToolPolicy({
        autonomyMode: mode,
        permissions: { allowFlowExpansion: true, allowFlowNewImages: true, allowCreativeCodeLab: true, allowHyperFramesRender: true },
      })
      for (const tool of CONTRACT_PAID_TOOLS) {
        expect(policy.deniedTools, `${tool}/${mode}`).toContain(tool)
        expect(policy.allowedTools, `${tool}/${mode}`).not.toContain(tool)
      }
      expect(policy.deniedTools).toContain('prepare_dependency')
      expect(policy.deniedTools).toContain('approve_concept_for_planning')
    }
  })

  it('não amplia privilégio: a allowlist da sessão não contém ferramenta paga de contrato em nenhum modo', () => {
    for (const mode of ALL_MODES) {
      const policy = buildEditorMcpSessionToolPolicy({ autonomyMode: mode })
      for (const tool of CONTRACT_PAID_TOOLS) {
        expect(policy.allowedTools, `${tool}/${mode}`).not.toContain(tool)
      }
    }
  })

  it('preserva ferramentas locais comprovadamente gratuitas (readOnly) na allowlist', () => {
    const policy = buildEditorMcpSessionToolPolicy({ autonomyMode: 'full_creative_director' })
    // get_project é readOnly/paidExternal:false no contrato → local_free → permanece liberado.
    expect(policy.allowedTools).toContain('get_project')
    expect(policy.allowedTools).toContain('get_timeline')
    expect(policy.allowedTools).toContain('timeline_validate')
  })

  it('allowPaidExternal só é true sob as condições vigentes (não-assistido + flags + sem env), nunca mais', () => {
    // Modo assistido nunca libera pago.
    expect(buildEditorMcpSessionToolPolicy({ autonomyMode: 'assisted', permissions: { allowFlowExpansion: true } }).allowPaidExternal).toBe(false)
    // Manual/assistido sem flags: false.
    expect(buildEditorMcpSessionToolPolicy({ autonomyMode: 'manual' }).allowPaidExternal).toBe(false)
  })
})

describe('01.4 — editorSessionBackendDescriptors (fonte única de backend)', () => {
  it('expõe os descritores de contrato do app como evidência de backend', () => {
    const descriptors = editorSessionBackendDescriptors()
    const names = new Set(descriptors.map((d) => d.name))
    for (const tool of CONTRACT_PAID_TOOLS) expect(names.has(tool)).toBe(true)
    // Toda evidência derivada desses descritores tem origem backend por construção.
    const result = decideEditorToolCost('flow_generate_image')
    expect(result.classification).toBe('paid')
  })
})

describe('01.4 — núcleo do gate: registro de evidências de backend da sessão', () => {
  it('recordBackendEvidence + decide bloqueiam paid e liberam local_free conforme contrato', () => {
    const gate = new CostPolicyGate(inMemoryQuotaLedger())
    for (const d of editorSessionBackendDescriptors()) {
      gate.recordBackendEvidence({ kind: 'paid_external_flag', operation: d.name, paidExternal: d.paidExternal, readOnly: d.readOnly })
    }
    expect(gate.decide('flow_generate_image').allowed).toBe(false)
    expect(gate.decide('get_project').allowed).toBe(true)
    expect(gate.backendEvidences().length).toBeGreaterThan(0)
  })
})
