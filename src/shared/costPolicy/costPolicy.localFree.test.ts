/**
 * Microetapa 01.4.1 — Testes dedicated do registro canônico de operações LOCAIS comprovadas.
 *
 * Cobre: as 19 operações (17 de contrato + 2 da extensão Creative Runtime) classificam
 * `local_free` com evidência de backend; as exclusões deliberadas (tipografia com egress
 * HTTPS, `reconcile_external_job`, stock/expansion/vimeo não verificados) permanecem
 * `unknown` fail-closed; o registro não rebaixa evidência desfavorável real (pior vence);
 * e o gate completo libera apenas local_free comprovado.
 */
import { describe, it, expect } from 'vitest'
import {
  KNOWN_LOCAL_FREE_OPERATIONS,
  classifyKnownOperation,
  knownOperationBackendEvidences,
  localFreeBackendEvidence,
} from './index'
import { decide, inMemoryQuotaLedger } from './costPolicyGate'
import { CostPolicyGate } from './costPolicyGate'

const EXPECTED_LOCAL_FREE: readonly string[] = [
  // Contrato do app (contracts.ts): 17 operações locais comprovadas no inventário §10.1.
  'save_research_sources',
  'record_feedback_memory',
  'review_memory_item',
  'approve_concept_for_planning',
  'create_audio_cuts',
  'save_creative_concept',
  'save_visual_bible',
  'lock_reference',
  'save_control_artifact',
  'save_text_artifact',
  'save_storyboard_scenes',
  'prepare_editor_placeholder_timeline',
  'timeline_apply_patch',
  'timeline_rollback',
  'update_editorial_reservation_status',
  'init_visual_dependency_graph',
  'record_pilot_qc_acceptance',
  // Extensão Creative Runtime (CreativeRuntimeMcpExtension.ts): caminhos isolados comprovados.
  'execute_creative_code',
  'render_remotion_video',
  'render_blender_scene',
  'create_video_watermark',
]

describe('KNOWN_LOCAL_FREE_OPERATIONS — registro canônico 01.4.1', () => {
  it('contém exatamente as 21 operações locais comprovadas (nenhuma a mais, nenhuma a menos)', () => {
    expect(Object.keys(KNOWN_LOCAL_FREE_OPERATIONS).sort()).toEqual([...EXPECTED_LOCAL_FREE].sort())
  })

  it('não inclui as exclusões deliberadas da 01.4.1 (pendências que permanecem unknown)', () => {
    for (const op of [
      'recommend_and_prepare_typography', // egress HTTPS real (download de fonte)
      'reconcile_external_job', // papel de reconciliação de operações pagas; decisão pendente
      'stock_search_media',
      'stock_preview',
      'stock_contact_sheet',
      'stock_acquire_and_import',
      'search_cinematographic_references',
      'inspect_public_vimeo_reference',
      'expansion_plan_cinematic_brolls',
      'expansion_reconcile_and_import',
      'expansion_control_session',
      'import_external_asset', // fora da autorização desta etapa
    ]) {
      expect(KNOWN_LOCAL_FREE_OPERATIONS[op], op).toBeUndefined()
    }
  })

  it('toda entrada carrega motivo legível (auditoria)', () => {
    for (const [op, note] of Object.entries(KNOWN_LOCAL_FREE_OPERATIONS)) {
      expect(typeof note).toBe('string')
      expect(note.length, op).toBeGreaterThan(0)
    }
  })
})

describe('classifyKnownOperation — caminhos locais 01.4.1', () => {
  it('cada operação registrada classifica local_free com postura de liberação', () => {
    for (const op of EXPECTED_LOCAL_FREE) {
      const r = classifyKnownOperation(op)
      expect(r.classification, op).toBe('local_free')
      expect(r.posture, op).toBe('allowed_by_classification')
      expect(r.metadata.evidence).toContain('backend')
      expect(r.metadata.requiresExplicitAuthorization, op).toBe(false)
    }
  })

  it('aceita variações de espaços nas pontas (normalização de chave)', () => {
    const r = classifyKnownOperation('  timeline_apply_patch  ')
    expect(r.classification).toBe('local_free')
  })

  it('exclusões deliberadas permanecem unknown fail-closed', () => {
    for (const op of ['recommend_and_prepare_typography', 'reconcile_external_job', 'stock_search_media', 'expansion_control_session']) {
      const r = classifyKnownOperation(op)
      expect(r.classification, op).toBe('unknown')
      expect(r.posture, op).toBe('deny_until_proven')
    }
  })

  it('registro local NÃO rebaixa evidência desfavorável real: pior classificação vence', () => {
    const r = classifyKnownOperation('timeline_apply_patch', [
      { kind: 'backend_evidence', operation: 'timeline_apply_patch', classification: 'paid', declaredSource: 'backend', unit: 'usd' },
    ])
    expect(r.classification).toBe('paid')
  })
})

describe('knownOperationBackendEvidences / localFreeBackendEvidence', () => {
  it('devolve evidência de backend apenas para operações do registro', () => {
    expect(knownOperationBackendEvidences('execute_creative_code')).toHaveLength(1)
    expect(knownOperationBackendEvidences('render_blender_scene')).toHaveLength(1)
    expect(knownOperationBackendEvidences('op_inexistente')).toHaveLength(0)
  })

  it('evidência construída exige declaredSource backend (verificada pelo gate)', () => {
    const ev = localFreeBackendEvidence('timeline_rollback', 'SQLite local.')
    expect(ev.kind).toBe('backend_evidence')
    expect(ev.kind === 'backend_evidence' && ev.declaredSource).toBe('backend')
  })

  it('operação paga registrada mantém paid e NÃO entra no registro local', () => {
    expect(KNOWN_LOCAL_FREE_OPERATIONS['flow_generate_image']).toBeUndefined()
    const r = classifyKnownOperation('flow_generate_image')
    expect(r.classification).toBe('paid')
    expect(r.posture).toBe('paid_requires_authorization')
  })
})

describe('decide (gate 01.3) — efeitos da 01.4.1', () => {
  it('operações locais comprovadas liberam com basis free_local sem franquia nem autorização', () => {
    for (const op of EXPECTED_LOCAL_FREE) {
      const d = decide(op, {}, undefined)
      expect(d.allowed, op).toBe(true)
      expect(d.allowed === true && d.basis, op).toBe('free_local')
      expect(d.allowed === true && d.financialUnit, op).toBe(null)
    }
  })

  it('exclusões deliberadas continuam bloqueadas fail-closed no gate', () => {
    for (const op of ['recommend_and_prepare_typography', 'reconcile_external_job', 'stock_search_media', 'expansion_control_session']) {
      const d = decide(op, {}, undefined)
      expect(d.allowed, op).toBe(false)
      expect(d.allowed === false && d.code, op).toBe('unknown_cost_fail_closed')
    }
  })

  it('bloqueio permanente de paid permanece inalterado', () => {
    const d = decide('runpod_start', {}, undefined)
    expect(d.allowed).toBe(false)
    expect(d.allowed === false && d.code).toBe('paid_blocked_permanently')
  })
})

describe('CostPolicyGate (fachada stateful) — 01.4.1', () => {
  it('gate com ledger vazio libera local_free e bloqueia unknown/paid', () => {
    const gate = new CostPolicyGate(inMemoryQuotaLedger())
    expect(gate.decide('save_visual_bible').allowed).toBe(true)
    expect(gate.decide('execute_creative_code').allowed).toBe(true)
    expect(gate.decide('recommend_and_prepare_typography').allowed).toBe(false)
    expect(gate.decide('stock_acquire_and_import').allowed).toBe(false)
    expect(gate.decide('comfy_generate_lipsync').allowed).toBe(false)
  })
})
