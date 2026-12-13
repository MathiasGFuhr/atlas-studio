/**
 * Microetapa 01.3 — Testes dedicated do núcleo decisório do CostPolicyGate.
 * Cobre as regras obrigatórias: local_free confiável, franquia válida para quota_included/free_metered,
 * bloqueio permanente de paid/unknown, fail-closed (ausente/expirada/contraditória), evidências
 * falsificadas, franquia esgotada e tentativas de autorização indevida.
 */
import { describe, it, expect } from 'vitest'
import {
  CostPolicyGate,
  decide,
  inMemoryQuotaLedger,
  type FinancialAuthorizationMap,
  type QuotaEvidence,
} from './costPolicyGate'
import type { CostEvidenceInput } from './types'

const T0 = 1_000_000

function fixedNow(atMs: number) {
  return () => atMs
}

function freshGate(now = T0) {
  return new CostPolicyGate(undefined, { now: fixedNow(now) })
}

const backendTrusted: CostEvidenceInput[] = [
  { kind: 'backend_evidence', operation: 'op_assinada', classification: 'quota_included', declaredSource: 'backend' },
]

const validQuota = (over?: Partial<QuotaEvidence>): QuotaEvidence => ({
  operation: 'op_assinada',
  unit: 'credits',
  consumed: 0,
  limit: 100,
  observedAtMs: T0,
  expiresAtMs: T0 + 60_000,
  ...over,
})

const creditsAuth: FinancialAuthorizationMap = { credits: { unit: 'credits', authorized: 50, spent: 0 } }

describe('decide — bloqueio permanente de paid/unknown', () => {
  it('operação desconhecida é bloqueada fail-closed (ZC-01), mesmo sem nada mais registrado', () => {
    const d = decide('tool_nova_inexistente', {}, undefined, { now: fixedNow(T0) })
    expect(d.allowed).toBe(false)
    expect(d.allowed === false && d.code).toBe('unknown_cost_fail_closed')
  })

  it('operação paga registrada é bloqueada permanentemente, mesmo com autorização financeira generosa', () => {
    const d = decide('flow_generate_image', { authorizations: { credits: { unit: 'credits', authorized: 1_000_000, spent: 0 } } }, undefined, { now: fixedNow(T0) })
    expect(d.allowed).toBe(false)
    expect(d.allowed === false && d.code).toBe('paid_blocked_permanently')
  })

  it('autorização criativa/financeira NÃO remove bloqueio de unknown: o eixo é separado', () => {
    const d = decide('qualquer_coisa', { authorizations: { credits: { unit: 'credits', authorized: Number.MAX_SAFE_INTEGER, spent: 0 } } }, undefined, { now: fixedNow(T0) })
    expect(d.allowed).toBe(false)
    expect(d.allowed === false && d.code).toBe('unknown_cost_fail_closed')
  })
})

describe('decide — local_free', () => {
  it('local_free com contrato de ferramenta backend (paidExternal:false + readOnly) é liberado sem unidade financeira', () => {
    const d = decide('get_timeline', { evidences: [{ kind: 'paid_external_flag', operation: 'get_timeline', paidExternal: false, readOnly: true }] }, undefined, { now: fixedNow(T0) })
    expect(d.allowed).toBe(true)
    expect(d.allowed && d.basis).toBe('free_local')
    expect(d.allowed && d.financialUnit).toBeNull()
  })

  it('flag ausente em operação fora do registro é unknown, nunca local_free por omissão', () => {
    const d = decide('get_timeline_silencioso', { evidences: [{ kind: 'paid_external_flag', operation: 'get_timeline_silencioso' }] }, undefined, { now: fixedNow(T0) })
    expect(d.allowed).toBe(false)
    expect(d.allowed === false && d.code).toBe('unknown_cost_fail_closed')
  })

  it('liberação financeira não autoriza nada além do custo zero: paid continua barrado no mesmo gate', () => {
    const gate = freshGate()
    gate.decide('get_timeline', { evidences: [{ kind: 'paid_external_flag', operation: 'get_timeline', paidExternal: false, readOnly: true }] })
    const blocked = gate.decide('runpod_start')
    expect(blocked.allowed).toBe(false)
    expect(blocked.allowed === false && blocked.code).toBe('paid_blocked_permanently')
    expect(gate.auditLog().filter((e) => !e.decision.allowed)).toHaveLength(1)
  })
})

describe('decide — evidências falsificadas (IA tentando se declarar backend)', () => {
  it('backend_evidence forjado SEM declaredSource não conta como backend: permanece bloqueado', () => {
    const gate = freshGate()
    const d = gate.decide('op_falsa', { evidences: [{ kind: 'backend_evidence', operation: 'op_falsa', classification: 'quota_included' }] })
    expect(d.allowed).toBe(false)
    expect(d.allowed === false && d.code).toBe('untrusted_declaration')
  })

  it('declaração de operador/IA nunca libera mesmo misturada com rota favorável de catálogo', () => {
    // paid_external_flag sem metadado → unknown; pior classificação vence → bloqueio.
    const d = decide('op_mix', { evidences: [
      { kind: 'backend_evidence', operation: 'op_mix', classification: 'local_free', declaredSource: 'backend' },
      { kind: 'paid_external_flag', operation: 'op_mix' },
    ] }, undefined, { now: fixedNow(T0) })
    expect(d.allowed).toBe(false)
    expect(d.allowed === false && d.code).toBe('unknown_cost_fail_closed')
  })

  it('a fachada do gate não aceita quota injetada por chamada: só setQuota (escrita backend) cria franquia', () => {
    const gate = freshGate()
    // Tentativa de forjar franquia via parâmetro de decisão (campo não existe na fachada):
    // evidência backend forjada sozinha não basta; sem setQuota não há franquia e o gate bloqueia.
    const d = gate.decide('op_falsa', { evidences: [{ kind: 'backend_evidence', operation: 'op_falsa', classification: 'quota_included', declaredSource: 'backend' }] })
    expect(d.allowed).toBe(false)
    expect(d.allowed === false && d.code).toBe('no_valid_evidence')
  })
})

describe('decide — quota_included com franquia', () => {
  it('quota_included exige evidência de franquia registrada; ausente → bloqueio fail-closed', () => {
    const gate = freshGate()
    const d = gate.decide('op_assinada', { evidences: backendTrusted, authorizations: creditsAuth })
    expect(d.allowed).toBe(false)
    expect(d.allowed === false && d.code).toBe('no_valid_evidence')
  })

  it('com franquia válida, autorizada e não esgotada: liberado com quota rastreada', () => {
    const gate = freshGate()
    // Franquia limitada a 50 = orçamento autorizado: dentro do teto, então libera.
    gate.setQuota('op_assinada', validQuota({ limit: 50 }))
    const d = gate.decide('op_assinada', { evidences: backendTrusted, authorizations: creditsAuth })
    expect(d.allowed).toBe(true)
    expect(d.allowed && d.financialUnit).toBe('credits')
    // A decisão reporta o restante APÓS este consumo (limit 50, consumed 0 → 49 depois deste).
    expect(d.allowed && d.remainingQuota).toBe(49)
  })

  it('autorização financeira zero ou ausente bloqueia quota_included (tentativa de autorização indevida)', () => {
    const gate = freshGate()
    gate.setQuota('op_assinada', validQuota())
    const noAuth = gate.decide('op_assinada', { evidences: backendTrusted })
    expect(noAuth.allowed).toBe(false)
    expect(noAuth.allowed === false && noAuth.code).toBe('no_financial_authorization')

    const zeroAuth = gate.decide('op_assinada', { evidences: backendTrusted, authorizations: { credits: { unit: 'credits', authorized: 0, spent: 0 } } })
    expect(zeroAuth.allowed).toBe(false)
    expect(zeroAuth.allowed === false && zeroAuth.code).toBe('no_financial_authorization')
  })

  it('franquia esgotada bloqueia (ZC-01), mesmo com autorização financeira ampla', () => {
    const gate = freshGate()
    gate.setQuota('op_assinada', validQuota({ consumed: 100, limit: 100 }))
    const d = gate.decide('op_assinada', { evidences: backendTrusted, authorizations: { credits: { unit: 'credits', authorized: 1000, spent: 0 } } })
    expect(d.allowed).toBe(false)
    expect(d.allowed === false && d.code).toBe('quota_exhausted')
  })

  it('evidência expirada bloqueia fail-closed (não reaproveita silenciosamente)', () => {
    let nowMs = T0
    const gate = new CostPolicyGate(undefined, { now: () => nowMs })
    // Franquia limitada a 50 = orçamento autorizado: dentro do teto, então a validade temporal é testada isoladamente.
    gate.setQuota('op_assinada', validQuota({ limit: 50, expiresAtMs: T0 + 1000 }))
    // No mesmo instante ainda vale.
    expect(gate.decide('op_assinada', { evidences: backendTrusted, authorizations: creditsAuth }).allowed).toBe(true)
    // Avançando o relógio, a mesma evidência expira e o gate passa a bloquear.
    nowMs = T0 + 2000
    const d = gate.decide('op_assinada', { evidences: backendTrusted, authorizations: creditsAuth })
    expect(d.allowed).toBe(false)
    expect(d.allowed === false && d.code).toBe('evidence_expired')
  })

  it('franquia disponível acima do orçamento autorizado do usuário bloqueia (teto é o mínimo)', () => {
    const gate = freshGate()
    gate.setQuota('op_assinada', validQuota({ limit: 100 }))
    // Orçamento 10 < franquia 100: o teto efetivo é 10, mas a política exige cobertura total da franquia.
    const d = gate.decide('op_assinada', { evidences: backendTrusted, authorizations: { credits: { unit: 'credits', authorized: 10, spent: 0 } } })
    expect(d.allowed).toBe(false)
    expect(d.allowed === false && d.code).toBe('over_financial_budget')
  })

  it('evidência contraditória (consumo > limite, limite negativo, observação futura) bloqueia', () => {
    const cases: QuotaEvidence[] = [
      validQuota({ consumed: 5, limit: 3 }),
      validQuota({ limit: -1 }),
      validQuota({ observedAtMs: T0 + 10_000, expiresAtMs: T0 + 60_000 }),
    ]
    for (const q of cases) {
      const g = freshGate()
      g.setQuota('op_assinada', q)
      const d = g.decide('op_assinada', { evidences: backendTrusted, authorizations: creditsAuth })
      expect(d.allowed).toBe(false)
      expect(d.allowed === false && d.code).toBe('evidence_contradictory')
    }
  })
})

describe('decide — free_metered', () => {
  it('free_metered exige franquia de backend válida; sem ela permanece bloqueado', () => {
    const gate = freshGate()
    const d = gate.decide('api_gratuita', { evidences: [{ kind: 'backend_evidence', operation: 'api_gratuita', classification: 'free_metered', declaredSource: 'backend' }] })
    expect(d.allowed).toBe(false)
    expect(d.allowed === false && d.code).toBe('no_valid_evidence')
  })

  it('free_metered com franquia validada é liberado pela própria franquia (sem exigir orçamento extra)', () => {
    const gate = freshGate()
    gate.setQuota('api_gratuita', validQuota({ unit: 'credits', limit: 10 }))
    const d = gate.decide('api_gratuita', { evidences: [{ kind: 'backend_evidence', operation: 'api_gratuita', classification: 'free_metered', declaredSource: 'backend' }] })
    expect(d.allowed).toBe(true)
    expect(d.allowed && d.basis).toBe('free_metered')
  })
})

describe('CostPolicyGate — consumo idempotente (ZC-04: retry não duplica)', () => {
  it('consumeQuota com a mesma idempotencyKey consome uma única vez', () => {
    const gate = freshGate()
    gate.setQuota('op_assinada', validQuota({ limit: 3 }))
    gate.consumeQuota({ operation: 'op_assinada', unit: 'credits', idempotencyKey: 'job-42' })
    gate.consumeQuota({ operation: 'op_assinada', unit: 'credits', idempotencyKey: 'job-42' })
    gate.consumeQuota({ operation: 'op_assinada', unit: 'credits', idempotencyKey: 'job-42' })
    const quota = gate.quotaOf('op_assinada')
    expect(quota?.consumed).toBe(1)
    expect(gate.seenConsumptionKeys()).toEqual(['job-42'])
  })

  it('franquia chega a zero e o gate passa a bloquear por quota_exhausted', () => {
    const gate = freshGate()
    gate.setQuota('op_assinada', validQuota({ limit: 1 }))
    gate.consumeQuota({ operation: 'op_assinada', unit: 'credits', idempotencyKey: 'k1' })
    const d = gate.decide('op_assinada', { evidences: backendTrusted, authorizations: creditsAuth })
    expect(d.allowed).toBe(false)
    expect(d.allowed === false && d.code).toBe('quota_exhausted')
  })

  it('consumeQuota em operação sem franquia registrada é no-op seguro (não cria estado)', () => {
    const ledger = inMemoryQuotaLedger()
    ledger.consumeQuota({ operation: 'fantasma', unit: 'credits', idempotencyKey: 'k' })
    expect(ledger.getQuota('fantasma')).toBeUndefined()
  })
})

describe('decide — decisão pura com evidências avulsas (sem fachada)', () => {
  it('aceita opts.quota diretamente e aplica as mesmas regras da fachada', () => {
    // Franquia limitada pelo próprio limite da franquia (50 = orçamento autorizado).
    const d = decide('op_avulsa', {
      evidences: [{ kind: 'backend_evidence', operation: 'op_avulsa', classification: 'quota_included', declaredSource: 'backend' }],
      authorizations: creditsAuth,
      quota: validQuota({ limit: 50 }),
      now: T0,
    }, undefined, { now: fixedNow(T0) })
    expect(d.allowed).toBe(true)
  })

  it('unidade financeira nunca é misturada: autorização em credits não cobre franquia em usd', () => {
    const d = decide('op_usd', {
      evidences: [{ kind: 'backend_evidence', operation: 'op_usd', classification: 'quota_included', declaredSource: 'backend' }],
      authorizations: { credits: { unit: 'credits', authorized: 100, spent: 0 } },
      quota: validQuota({ unit: 'usd' }),
      now: T0,
    }, undefined, { now: fixedNow(T0) })
    expect(d.allowed).toBe(false)
    expect(d.allowed === false && d.code).toBe('no_financial_authorization')
  })
})
