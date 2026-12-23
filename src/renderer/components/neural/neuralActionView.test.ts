import { describe, it, expect } from 'vitest'
import type { NeuralActionAccess, NeuralActionProject, NeuralLockActionView } from '../../../shared/neural/contracts'
import {
  actionMatchesProposal, actionMatchesProject, canConfirmLockAction, canProposeLockAction,
  describeLockAction, hasUnresolvedAction, hasVerifiedActionReceipt, neuralActionScopeKey,
} from './neuralActionView'

const access: NeuralActionAccess = { enabled: true, available: true }
const project: NeuralActionProject = { projectId: 'project1', editorProjectId: 'editor1', label: 'Projeto 1' }
const plan: NeuralLockActionView = {
  projectId: project.projectId, editorProjectId: project.editorProjectId, clipId: 'clip1',
  planId: 'plan1', planHash: 'a'.repeat(64), expectedVersion: 3, createdAt: 1_000, expiresAt: 301_000, state: 'proposed',
}
const succeeded: NeuralLockActionView = {
  ...plan, state: 'succeeded',
  receipt: { previousVersion: 3, newVersion: 4, snapshotId: 'snapshot1', observedAt: 4_000, source: 'broker_response' },
}

describe('Atlas Neural — action review guards', () => {
  it('does not propose on an unverified, unavailable or disabled session, or if history was not loaded', () => {
    expect(canProposeLockAction(null, [])).toBe(false)
    expect(canProposeLockAction({ ...access, enabled: false }, [])).toBe(false)
    expect(canProposeLockAction({ ...access, available: false }, [])).toBe(false)
    expect(canProposeLockAction(access, null)).toBe(false)
    expect(canProposeLockAction(access, [])).toBe(true)
  })

  it('blocks new proposals if an action is started or uncertain, or success lacks consistent evidence', () => {
    expect(hasUnresolvedAction([{ ...plan, state: 'started' }])).toBe(true)
    expect(canProposeLockAction(access, [{ ...plan, state: 'uncertain' }])).toBe(false)
    expect(canProposeLockAction(access, [{ ...plan, state: 'succeeded' }])).toBe(false)
    expect(canProposeLockAction(access, [succeeded])).toBe(true)
  })

  it('scope identity has no concatenation collision', () => {
    expect(neuralActionScopeKey({ projectId: 'a:b', editorProjectId: 'c' })).not.toBe(neuralActionScopeKey({ projectId: 'a', editorProjectId: 'b:c' }))
    expect(actionMatchesProject(plan, project)).toBe(true)
    expect(actionMatchesProject(plan, { ...project, projectId: 'other' })).toBe(false)
    expect(actionMatchesProject(plan, { ...project, editorProjectId: 'other' })).toBe(false)
  })

  it('accepts only the exact prospective plan for the selected clip, version and project', () => {
    expect(actionMatchesProposal(plan, project, 'clip1', 3, 2_000)).toBe(true)
    expect(actionMatchesProposal(plan, project, 'clip2', 3, 2_000)).toBe(false)
    expect(actionMatchesProposal(plan, project, 'clip1', 4, 2_000)).toBe(false)
    expect(actionMatchesProposal({ ...plan, projectId: 'other' }, project, 'clip1', 3, 2_000)).toBe(false)
    expect(actionMatchesProposal({ ...plan, planHash: 'fake' }, project, 'clip1', 3, 2_000)).toBe(false)
  })

  it('requires a live proposal in this UI — never confirms historical approved or finished plans', () => {
    expect(canConfirmLockAction(access, [], plan, project, 'clip1', 3, 2_000)).toBe(true)
    for (const state of ['approved', 'started', 'uncertain', 'succeeded'] as const) {
      expect(canConfirmLockAction(access, [], { ...plan, state }, project, 'clip1', 3, 2_000)).toBe(false)
    }
    expect(canConfirmLockAction(access, [], plan, project, 'clip1', 3, plan.expiresAt)).toBe(false)
    expect(canConfirmLockAction(access, [{ ...plan, state: 'uncertain' }], plan, project, 'clip1', 3, 2_000)).toBe(false)
    expect(canConfirmLockAction(access, [], { ...plan, expiresAt: NaN }, project, 'clip1', 3, 2_000)).toBe(false)
    expect(canConfirmLockAction({ ...access, enabled: false }, [], plan, project, 'clip1', 3, 2_000)).toBe(false)
  })

  it('labels only a consistent receipt as proven success', () => {
    expect(hasVerifiedActionReceipt(succeeded)).toBe(true)
    expect(describeLockAction(succeeded)).toBe('Bloqueio observado')
    expect(describeLockAction({ ...succeeded, receipt: undefined })).toBe('Resultado sem recibo válido')
    expect(describeLockAction({ ...succeeded, receipt: { ...succeeded.receipt!, newVersion: 5 } })).toBe('Resultado sem recibo válido')
    expect(describeLockAction({ ...plan, state: 'uncertain' })).toBe('Resultado incerto — não reenviar')
    expect(describeLockAction({ ...plan, state: 'approved' })).toContain('sem despacho comprovado')
  })
})
