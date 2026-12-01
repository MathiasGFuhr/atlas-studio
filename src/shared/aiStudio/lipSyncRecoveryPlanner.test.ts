import { describe, expect, it } from 'vitest'
import type { LipSyncQcFinding } from './lipSyncQc'
import { planLipSyncRecovery, selectApprovedLipSyncVersion, type LipSyncRecoveryTechnicalInputs } from './lipSyncRecoveryPlanner'

const OK_TECH: LipSyncRecoveryTechnicalInputs = {
  generationAudioSec: 10.88,
  injectedDurationSec: 11,
  videoDurationSec: 10.88,
  syncOffsetSec: 0.65,
  fps: 24,
  audioDriftMs: 40,
}

const closedMouth: LipSyncQcFinding = {
  code: 'MOUTH_CLOSED_WHILE_SINGING',
  severity: 'fail',
  startSec: 2.1,
  endSec: 4.0,
  message: 'boca fechada com voz forte',
}
const late: LipSyncQcFinding = { code: 'LIPS_LATE', severity: 'fail', startSec: 0, endSec: 10.8, message: 'boca atrasada' }

function rejected(findings: LipSyncQcFinding[], mode: 'observe' | 'enforce' = 'observe') {
  return { status: 'rejected' as const, findings, profileCalibrated: true, mode }
}

describe('planLipSyncRecovery', () => {
  it('boca fechada cantando com prompt antigo → motor especializado + nova seed, intervalo identificado', () => {
    const plan = planLipSyncRecovery({
      evaluation: rejected([closedMouth]),
      promptSource: null,
      technical: OK_TECH,
      previousAttempts: [{ assetVersion: 1, strategy: 'initial', lipSyncStatus: 'rejected' }],
      enforcementValidated: false,
      paidGpuAuthorized: false,
    })
    expect(plan.decision).toBe('regenerate')
    expect(plan.probableCause).toBe('singer_not_singing')
    expect(plan.strategy).toBe('specialized_prompt_new_seed')
    expect(plan.promptAction).toBe('apply_specialized_engine')
    expect(plan.parameterAction).toBe('new_seed')
    expect(plan.problematicIntervals).toEqual([{ startSec: 2.1, endSec: 4.0, code: 'MOUTH_CLOSED_WHILE_SINGING' }])
    expect(plan.inputChecks.every((c) => c.ok)).toBe(true)
    // Modo observação e sem GPU autorizada: só planeja.
    expect(plan.executableNow).toBe(false)
    expect(plan.blockers).toHaveLength(2)
  })

  it('não repete a estratégia já usada: depois do prompt especializado tenta só nova seed, depois revisão humana', () => {
    const second = planLipSyncRecovery({
      evaluation: rejected([closedMouth], 'enforce'),
      promptSource: 'specialized_at_dispatch',
      technical: OK_TECH,
      previousAttempts: [
        { assetVersion: 1, strategy: 'initial', lipSyncStatus: 'rejected' },
        { assetVersion: 2, strategy: 'specialized_prompt_new_seed', lipSyncStatus: 'rejected' },
      ],
      enforcementValidated: true,
      paidGpuAuthorized: true,
    })
    expect(second.decision).toBe('regenerate')
    expect(second.strategy).toBe('same_prompt_new_seed')
    expect(second.executableNow).toBe(true)

    const third = planLipSyncRecovery({
      evaluation: rejected([closedMouth], 'enforce'),
      promptSource: 'specialized_at_dispatch',
      technical: OK_TECH,
      previousAttempts: [
        { assetVersion: 1, strategy: 'initial', lipSyncStatus: 'rejected' },
        { assetVersion: 2, strategy: 'specialized_prompt_new_seed', lipSyncStatus: 'rejected' },
        { assetVersion: 3, strategy: 'same_prompt_new_seed', lipSyncStatus: 'rejected' },
      ],
      enforcementValidated: true,
      paidGpuAuthorized: true,
    })
    expect(third.decision).toBe('human_review')
    expect(third.executableNow).toBe(false)
  })

  it('inconclusivo, falha do avaliador ou perfil não calibrado nunca regeneram', () => {
    for (const status of ['inconclusive', 'evaluator_failed'] as const) {
      const plan = planLipSyncRecovery({
        evaluation: { status, findings: [], profileCalibrated: true, mode: 'enforce' },
        promptSource: null,
        technical: OK_TECH,
        previousAttempts: [],
        enforcementValidated: true,
        paidGpuAuthorized: true,
      })
      expect(plan.decision).toBe('human_review')
      expect(plan.requiresPaidGpu).toBe(false)
    }
    const uncalibrated = planLipSyncRecovery({
      evaluation: { ...rejected([closedMouth], 'enforce'), profileCalibrated: false },
      promptSource: null,
      technical: OK_TECH,
      previousAttempts: [],
      enforcementValidated: true,
      paidGpuAuthorized: true,
    })
    expect(uncalibrated.decision).toBe('human_review')
  })

  it('atraso labial com áudio deslocado → corrige a entrada antes de gerar de novo', () => {
    const plan = planLipSyncRecovery({
      evaluation: rejected([late]),
      promptSource: 'specialized_at_dispatch',
      technical: { ...OK_TECH, audioDriftMs: 400 },
      previousAttempts: [],
      enforcementValidated: true,
      paidGpuAuthorized: true,
    })
    expect(plan.decision).toBe('fix_inputs_first')
    expect(plan.inputChecks.find((c) => c.check === 'audio_drift')?.ok).toBe(false)
  })

  it('duração injetada menor que o áudio é inconsistência de entrada', () => {
    const plan = planLipSyncRecovery({
      evaluation: rejected([late]),
      promptSource: null,
      technical: { ...OK_TECH, injectedDurationSec: 10 },
      previousAttempts: [],
      enforcementValidated: true,
      paidGpuAuthorized: true,
    })
    expect(plan.decision).toBe('fix_inputs_first')
  })

  it('atraso labial com entrada correta → nova seed com o mesmo prompt', () => {
    const plan = planLipSyncRecovery({
      evaluation: rejected([late]),
      promptSource: 'stored_specialized',
      technical: OK_TECH,
      previousAttempts: [],
      enforcementValidated: true,
      paidGpuAuthorized: false,
    })
    expect(plan.probableCause).toBe('lip_timing_offset')
    expect(plan.strategy).toBe('same_prompt_new_seed')
    expect(plan.executableNow).toBe(false)
  })

  it('aprovado não faz nada', () => {
    const plan = planLipSyncRecovery({
      evaluation: { status: 'approved', findings: [], profileCalibrated: true, mode: 'observe' },
      promptSource: null,
      technical: OK_TECH,
      previousAttempts: [],
      enforcementValidated: false,
      paidGpuAuthorized: false,
    })
    expect(plan.decision).toBe('no_action')
  })
})

describe('selectApprovedLipSyncVersion', () => {
  it('aprovação humana travada vence; senão a mais recente com lipsync aprovado; senão mantém a atual', () => {
    expect(
      selectApprovedLipSyncVersion([
        { assetVersion: 1, approvalStatus: 'approved', lipSyncStatus: 'rejected', lockedByHuman: true },
        { assetVersion: 3, approvalStatus: 'pending', lipSyncStatus: 'approved' },
      ]),
    ).toBe(1)
    expect(
      selectApprovedLipSyncVersion([
        { assetVersion: 1, approvalStatus: 'pending', lipSyncStatus: 'rejected' },
        { assetVersion: 2, approvalStatus: 'pending', lipSyncStatus: 'approved' },
        { assetVersion: 3, approvalStatus: 'rejected', lipSyncStatus: 'approved' },
      ]),
    ).toBe(2)
    expect(selectApprovedLipSyncVersion([{ assetVersion: 1, approvalStatus: 'pending', lipSyncStatus: 'inconclusive' }])).toBeNull()
  })
})
