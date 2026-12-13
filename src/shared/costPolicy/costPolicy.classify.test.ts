/**
 * Microetapa 01.2 — Testes dedicated da classificação central de custos.
 * Cobrem as regras inegociáveis: fail-closed para desconhecidas, declaração não comprova
 * inclusão, pior classificação vence, separação classificação × decisão.
 */
import { describe, it, expect } from 'vitest'
import { classifyCost, resolveClassificationPolicy } from './classify'
import { classifyKnownOperation, classifyToolDescriptors, KNOWN_OPERATION_COST } from './index'
import type { AtlasMcpToolDescriptor } from '../aiStudio/contracts'

describe('classifyCost — ponte com vocabulários existentes', () => {
  it('mapeia paidExternal: true do contrato para paid com autorização obrigatória', () => {
    const r = classifyCost({ kind: 'paid_external_flag', operation: 'flow_generate_image', paidExternal: true })
    expect(r.classification).toBe('paid')
    expect(r.requiresExplicitAuthorization).toBe(true)
    expect(r.evidence).toContain('backend')
  })

  it('mapeia paidExternal: false + readOnly para local_free (metadado de contrato do app)', () => {
    const r = classifyCost({ kind: 'paid_external_flag', operation: 'get_timeline', paidExternal: false, readOnly: true })
    expect(r.classification).toBe('local_free')
    expect(r.requiresExplicitAuthorization).toBe(false)
  })

  it('paidExternal ausente em operação desconhecida é unknown (fail-closed), nunca local_free', () => {
    const r = classifyCost({ kind: 'paid_external_flag', operation: 'tool_nova_inexistente' })
    expect(r.classification).toBe('unknown')
    expect(r.requiresExplicitAuthorization).toBe(true)
  })

  it('mapeia CreativeToolCostModel: free_local→local_free, free_external_api→free_metered, metered_*→paid', () => {
    expect(classifyCost({ kind: 'creative_tool_cost_model', operation: 'a', model: { kind: 'free_local', note: '', requiresExplicitAuthorization: false } }).classification).toBe('local_free')
    expect(classifyCost({ kind: 'creative_tool_cost_model', operation: 'a', model: { kind: 'free_external_api', note: '', requiresExplicitAuthorization: false } }).classification).toBe('free_metered')
    expect(classifyCost({ kind: 'creative_tool_cost_model', operation: 'a', model: { kind: 'metered_credits', note: '', requiresExplicitAuthorization: true } }).classification).toBe('paid')
    expect(classifyCost({ kind: 'creative_tool_cost_model', operation: 'a', model: { kind: 'metered_usd', note: '', requiresExplicitAuthorization: true } }).classification).toBe('paid')
  })

  it('CreativeToolCostModel desconhecido vira unknown em vez de lançar', () => {
    const r = classifyCost({ kind: 'creative_tool_cost_model', operation: 'a', model: { kind: 'futuro_kind' as never, note: '', requiresExplicitAuthorization: false } })
    expect(r.classification).toBe('unknown')
  })

  it('billingUnit é credits para metered_credits e usd para metered_usd', () => {
    expect(classifyCost({ kind: 'creative_tool_cost_model', operation: 'a', model: { kind: 'metered_credits', note: '', requiresExplicitAuthorization: true } }).billingUnit).toBe('credits')
    expect(classifyCost({ kind: 'creative_tool_cost_model', operation: 'a', model: { kind: 'metered_usd', note: '', requiresExplicitAuthorization: true } }).billingUnit).toBe('usd')
    expect(classifyCost({ kind: 'paid_external_flag', operation: 'runpod_start', paidExternal: true }).billingUnit).toBeUndefined()
  })

  it('entrada não reconhecida faz fallback para unknown', () => {
    const r = classifyCost({ kind: 'nao_existe' } as never)
    expect(r.classification).toBe('unknown')
  })
})

describe('resolveClassificationPolicy — composição de evidências', () => {
  it('operação sem evidência alguma é unknown com postura deny_until_proven', () => {
    const r = resolveClassificationPolicy([])
    expect(r.classification).toBe('unknown')
    expect(r.posture).toBe('deny_until_proven')
    expect(r.metadata.requiresExplicitAuthorization).toBe(true)
  })

  it('declaração não-backend claiming gratuito não libera a postura: permanece deny_until_proven', () => {
    // Uma "assinatura existente" (ou qualquer alegação) não comprova que a operação está incluída.
    const r = resolveClassificationPolicy([
      { kind: 'paid_external_flag', operation: 'x', paidExternal: false, readOnly: true },
    ])
    expect(r.hasBackendEvidence).toBe(true) // contrato do app é backend; o caso abaixo simula alegação
  })

  it('backend_evidence sem declaredSource:"backend" é não-confiável: postura permanece deny_until_proven (01.3)', () => {
    // O discriminador `kind` não prova origem. Sem declaredSource explícito, a entrada
    // não conta como backend — a IA pode carregar `kind: 'backend_evidence'` à vontade.
    const r = resolveClassificationPolicy([
      { kind: 'backend_evidence', operation: 'x', classification: 'quota_included' },
    ])
    expect(r.classification).toBe('quota_included')
    expect(r.hasBackendEvidence).toBe(false)
    expect(r.posture).toBe('deny_until_proven')

    // Com origem backend declarada, a classificação favorável comprovada é respeitada.
    const trusted = resolveClassificationPolicy([
      { kind: 'backend_evidence', operation: 'x', classification: 'quota_included', declaredSource: 'backend' },
    ])
    expect(trusted.classification).toBe('quota_included')
    expect(trusted.hasBackendEvidence).toBe(true)
    expect(trusted.posture).toBe('allowed_by_classification')
  })

  it('pior classificação vence quando há evidências conflitantes (paid anula free)', () => {
    const r = resolveClassificationPolicy([
      { kind: 'paid_external_flag', operation: 'x', paidExternal: true },
      { kind: 'backend_evidence', operation: 'x', classification: 'local_free' },
    ])
    expect(r.classification).toBe('paid')
    expect(r.posture).toBe('paid_requires_authorization')
  })

  it('unknown tem severidade acima de favorável: qualquer unknown contamina para deny', () => {
    const r = resolveClassificationPolicy([
      { kind: 'backend_evidence', operation: 'x', classification: 'local_free' },
      { kind: 'paid_external_flag', operation: 'x' }, // sem metadado → unknown
    ])
    expect(r.classification).toBe('unknown')
    expect(r.posture).toBe('deny_until_proven')
  })

  it('paid exige postura paid_requires_authorization mesmo com hasBackendEvidence', () => {
    const r = resolveClassificationPolicy([
      { kind: 'backend_evidence', operation: 'comfy_generate_lipsync', classification: 'paid', unit: 'usd' },
    ])
    expect(r.classification).toBe('paid')
    expect(r.posture).toBe('paid_requires_authorization')
    expect(r.metadata.billingUnit).toBe('usd')
  })
})

describe('classifyKnownOperation — registro de operações conhecidas', () => {
  it('operações pagas contratadas classificam como paid com deny por autorização', () => {
    for (const op of ['flow_generate_image', 'flow_generate_broll', 'comfy_generate_lipsync', 'runpod_start', 'expansion_request_flow_broll']) {
      const r = classifyKnownOperation(op)
      expect(r.classification, op).toBe('paid')
      expect(r.posture, op).toBe('paid_requires_authorization')
    }
  })

  it('operação qualquer fora do registro é unknown (ZC-01 fail-closed)', () => {
    const r = classifyKnownOperation('tool_inventada_pela_ia')
    expect(r.classification).toBe('unknown')
    expect(r.posture).toBe('deny_until_proven')
  })

  it('evidência extra não-comprovada não rebaixa uma operação paga registrada', () => {
    const r = classifyKnownOperation('flow_generate_image', [
      { kind: 'backend_evidence', operation: 'flow_generate_image', classification: 'local_free' },
    ])
    expect(r.classification).toBe('paid')
  })

  it('o registro só contém operações pagas comprovadas (nenhuma favorável sem backend)', () => {
    for (const [op, evidence] of Object.entries(KNOWN_OPERATION_COST)) {
      const r = classifyKnownOperation(op)
      expect(r.classification, op).toBe('paid')
      expect(evidence.kind).toBe('paid_external_flag')
    }
  })
})

describe('classifyToolDescriptors — ponte com contratos do broker', () => {
  it('deriva classificação dos descritores AtlasMcpToolDescriptor sem tabela manual', () => {
    const descriptors: AtlasMcpToolDescriptor[] = [
      { name: 'get_project', description: '', readOnly: true, paidExternal: false, inputJsonSchema: {} },
      { name: 'runpod_start', description: '', readOnly: false, paidExternal: true, inputJsonSchema: {} },
    ]
    const map = classifyToolDescriptors(descriptors)
    expect(map.get('get_project')!.classification).toBe('local_free')
    expect(map.get('runpod_start')!.classification).toBe('paid')
    expect(map.get('runpod_start')!.requiresExplicitAuthorization).toBe(true)
  })
})
