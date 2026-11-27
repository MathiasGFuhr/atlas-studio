import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AppDatabase } from '../../db/database'
import { buildBarulhoQueEleFezDependencyGraph } from '../../../shared/aiStudio/visualDependencyEngine'
import { createIsolatedTestDb, makeTinyPng } from './aiStudioTestDb'

let activeDb: AppDatabase | null = null
let tempRoot = ''

vi.mock('../../db/database', () => ({
  getDb: () => {
    if (!activeDb) throw new Error('Test DB not initialized')
    return activeDb
  },
  flushDatabasePersist: () => undefined,
}))

vi.mock('../../paths', () => ({
  getUserDataPath: () => tempRoot || os.tmpdir(),
  getDatabasePath: () => path.join(tempRoot || os.tmpdir(), 'atlas-test.db'),
}))

import { aiStudioRepository } from '../../repositories/aiStudioRepository'
import { channelRepository } from '../../repositories/channelRepository'
import { projectRepository } from '../../repositories/projectRepository'
import { resetFlowSessionProbesForTest } from '../flow/flowSessionArbitrator'
import { AtlasToolsExecutor } from './AtlasToolsExecutor'
import { FlowReferenceGenerationService, type FlowReferenceGenerationDeps } from './FlowReferenceGenerationService'
import { ensureAiStudioProjectLayout } from './projectWorkspaceLayout'

function makeProject(owner: string, label: string) {
  const ch = channelRepository.create({ name: `Canal ${label}`, description: '' })
  const projRoot = path.join(tempRoot, `proj-${label}`)
  ensureAiStudioProjectLayout(projRoot)
  const proj = projectRepository.create({
    name: `Projeto ${label}`,
    projectType: 'music',
    channelId: ch.id,
    projectFolderPath: projRoot,
  })
  const run = aiStudioRepository.createRun({ ownerUserId: owner, projectId: proj.id, autonomyMode: 'step_by_step' })
  return { proj, run, projRoot }
}

function seedGraph(owner: string, projectId: string, runId: string) {
  const perm = path.join(tempRoot, `perm-${projectId}.jpg`)
  fs.writeFileSync(perm, makeTinyPng(1280, 720))
  const sha = crypto.createHash('sha256').update(fs.readFileSync(perm)).digest('hex')
  const graph = buildBarulhoQueEleFezDependencyGraph({
    projectId,
    runId,
    permanentSingerAsset: { localPath: perm, sha256: sha, fileSize: fs.statSync(perm).size },
    permanentBandAsset: { localPath: perm, sha256: sha, fileSize: fs.statSync(perm).size },
    storyboardScenes: [],
  })
  aiStudioRepository.saveVisualDependencyGraph({ ownerUserId: owner, projectId, runId, graph })
}

function mockProvider(submits: string[]): FlowReferenceGenerationDeps['provider'] {
  const png = makeTinyPng(1920, 1080)
  return {
    id: 'flowpilot_http',
    kind: 'flowpilot_http',
    label: 'FlowPilot',
    isMock: false,
    getStatus: async () => ({ providerId: 'flowpilot_http', kind: 'flowpilot_http', label: 'FP', isMock: false, connected: true, authenticated: true, message: 'OK' }),
    capabilities: async () => ({
      providerId: 'flowpilot_http', providerKind: 'flowpilot_http', providerLabel: 'FP', isMock: false, connected: true, authenticated: true,
      supportsPriority: false, priorities: [],
      directVideo: { supported: false, supportsReferenceImages: false, models: [], durations: [], aspectRatios: [], resolutions: [] },
      image: { supported: true, supportsReferenceImages: true, models: [{ id: 'Nano Banana Pro', label: 'Nano Banana Pro', supportsImage: true, supportsVideo: false, supportsDirectVideo: false, supportsImageToVideo: false, supportsReferenceImages: true, durations: [], aspectRatios: ['16:9'], resolutions: [], maxImageVariants: 4, credits: 0 }], aspectRatios: ['16:9'], maxVariants: 4 },
      imageToVideo: { supported: false, models: [], durations: [], aspectRatios: [], resolutions: [] },
      discoveredAt: new Date().toISOString(),
    }),
    submitImage: async () => {
      submits.push('submit')
      return { externalJobId: 'ext-new', acceptedAt: new Date().toISOString() }
    },
    submitVideo: async () => {
      throw new Error('Not used')
    },
    getJob: async (externalJobId: string) => ({
      externalJobId,
      status: 'completed',
      creditsUsed: 0,
      assets: [{ id: `asset-${externalJobId}`, kind: 'image', mimeType: 'image/png', downloadUrlOrToken: `/jobs/${externalJobId}/files/0` }],
    }),
    cancelJob: async () => undefined,
    downloadAsset: async (_ref: unknown, destPath: string) => {
      fs.mkdirSync(path.dirname(destPath), { recursive: true })
      fs.writeFileSync(destPath, png)
      return { filePath: destPath, mimeType: 'image/png', fileSize: png.length }
    },
  } as unknown as FlowReferenceGenerationDeps['provider']
}

describe('Revogação de autorizações financeiras (persistente, auditável, idempotente e não destrutiva)', () => {
  beforeEach(async () => {
    tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-revoke-'))
    activeDb = await createIsolatedTestDb()
    resetFlowSessionProbesForTest()
  })

  afterEach(() => {
    resetFlowSessionProbesForTest()
    activeDb = null
    if (tempRoot && fs.existsSync(tempRoot)) fs.rmSync(tempRoot, { recursive: true, force: true })
  })

  it('revoga de forma idempotente, auditável e não destrutiva, vinculada a usuário, projeto e execução', async () => {
    const owner = 'user-rev'
    const { proj, run } = makeProject(owner, 'a')
    const other = makeProject(owner, 'b')
    const approval = aiStudioRepository.createApproval({
      ownerUserId: owner, runId: run.id, projectId: proj.id, scope: 'references_only', allowPaidGeneration: true,
      maxFlowCredits: 20, maxRunpodUsd: 0, maxReferences: 2, maxGeneratedImages: 3,
      allowedReferenceIds: ['ref-01-cantor'], allowedTools: ['flow_generate_image'], approvedBy: 'user',
    })
    aiStudioRepository.reserveCostLedgerEntry({
      ownerUserId: owner, projectId: proj.id, runId: run.id, approvalId: approval.id, requestId: 'req-inflight',
      toolName: 'flow_generate_image', referenceId: 'ref-01-cantor', generatedImagesCount: 1, isMock: false,
      reservedCredits: 5, reservedUsd: 0, initialStatus: 'reserved', providerJobId: 'job-x',
    })
    aiStudioRepository.reserveCostLedgerEntry({
      ownerUserId: owner, projectId: proj.id, runId: run.id, approvalId: approval.id, requestId: 'req-done',
      toolName: 'flow_generate_image', referenceId: 'ref-01-cantor', generatedImagesCount: 1, isMock: false,
      reservedCredits: 5, reservedUsd: 0, initialStatus: 'reserved', providerJobId: 'job-y',
    })
    aiStudioRepository.updateCostLedgerEntryStatus({
      requestId: 'req-done', status: 'committed', actualCredits: 2, actualUsd: 0, generatedImagesCount: 1, providerJobId: 'job-y',
    })
    expect(aiStudioRepository.getApprovalStatus(approval.id)).toBe('active')
    const summaryBefore = aiStudioRepository.getApprovalLedgerSummary(approval.id)

    const executor = new AtlasToolsExecutor()
    const auth = { authenticatedUserId: owner, authVerified: true }
    const first = await executor.execute('revoke_financial_authorization', {
      projectId: proj.id, requestId: 'req-revoke-1', runId: run.id, approvalId: approval.id,
      reason: 'Usuário revogou a autorização anterior da PoC-4A.',
    }, auth)
    expect(first.status).toBe('ok')
    const d1 = first.data as { status: string; alreadyRevoked: boolean; revokedAt: string; revokedBy: string; ledgerPreserved: boolean; inFlightRequiringReconciliation: Array<{ requestId: string }> }
    expect(d1).toMatchObject({ status: 'revoked', alreadyRevoked: false, revokedBy: owner, ledgerPreserved: true })
    expect(d1.inFlightRequiringReconciliation.map((e) => e.requestId)).toEqual(['req-inflight'])
    expect(aiStudioRepository.getApprovalStatus(approval.id)).toBe('revoked')

    // Não destrutiva: custos realizados e reserva de job em voo permanecem intactos
    expect(aiStudioRepository.getCostLedgerByRequestId('req-inflight')?.status).toBe('reserved')
    expect(aiStudioRepository.getCostLedgerByRequestId('req-done')?.status).toBe('committed')
    expect(aiStudioRepository.getApprovalLedgerSummary(approval.id)).toEqual(summaryBefore)

    // Idempotente: mesma requestId devolve a resposta salva; nova requestId reconhece o estado já revogado
    const replay = await executor.execute('revoke_financial_authorization', {
      projectId: proj.id, requestId: 'req-revoke-1', runId: run.id, approvalId: approval.id, reason: 'Usuário revogou a autorização anterior da PoC-4A.',
    }, auth)
    expect(replay).toEqual(first)
    const second = await executor.execute('revoke_financial_authorization', {
      projectId: proj.id, requestId: 'req-revoke-2', runId: run.id, approvalId: approval.id, reason: 'Revogação repetida pelo usuário.',
    }, auth)
    expect((second.data as { alreadyRevoked: boolean; revokedAt: string }).alreadyRevoked).toBe(true)
    expect((second.data as { revokedAt: string }).revokedAt).toBe(d1.revokedAt)

    // Auditável e sem duplicar eventos
    const events = activeDb!
      .prepare("SELECT decision, target_id FROM ai_studio_decision_events WHERE target_kind = 'approval'")
      .all() as Array<{ decision: string; target_id: string }>
    expect(events).toEqual([{ decision: 'revoked', target_id: approval.id }])

    // Vinculada a usuário, projeto e execução
    const otherUser = await executor.execute('revoke_financial_authorization', {
      projectId: proj.id, requestId: 'req-revoke-other-user', runId: run.id, approvalId: approval.id, reason: 'Tentativa de outro usuário.',
    }, { authenticatedUserId: 'user-intruder', authVerified: true })
    expect(otherUser.status).toBe('fatal_error')
    // O guard central de propriedade (CROSS_USER_ACCESS_DENIED) rejeita antes do handler; ambos bloqueiam sem revogar.
    expect(['CROSS_USER_ACCESS_DENIED', 'APPROVAL_SCOPE_MISMATCH']).toContain(otherUser.error?.code)
    const wrongScope = await executor.execute('revoke_financial_authorization', {
      projectId: other.proj.id, requestId: 'req-revoke-wrong-scope', runId: other.run.id, approvalId: approval.id, reason: 'Projeto e execução incorretos.',
    }, auth)
    expect(wrongScope.error?.code).toBe('APPROVAL_SCOPE_MISMATCH')
  })

  it('autorização revogada bloqueia novas submissões e reservas, mas permite reconciliar o job já enviado ao provedor', async () => {
    const owner = 'user-rec'
    const { proj, run } = makeProject(owner, 'rec')
    seedGraph(owner, proj.id, run.id)
    const approval = aiStudioRepository.createApproval({
      ownerUserId: owner, runId: run.id, projectId: proj.id, scope: 'references_only', allowPaidGeneration: true,
      maxFlowCredits: 20, maxRunpodUsd: 0, maxReferences: 3, maxGeneratedImages: 3,
      allowedReferenceIds: ['ref-09-cenario-alpendre-a'], allowedTools: ['flow_generate_image'], approvedBy: 'user',
    })
    aiStudioRepository.reserveCostLedgerEntry({
      ownerUserId: owner, projectId: proj.id, runId: run.id, approvalId: approval.id, requestId: 'req-reconcile',
      toolName: 'flow_generate_image', referenceId: 'ref-09-cenario-alpendre-a', generatedImagesCount: 1, isMock: false,
      reservedCredits: 0, reservedUsd: 0, initialStatus: 'reserved', providerJobId: 'ext-inflight-1',
    })
    const executor0 = new AtlasToolsExecutor()
    const auth = { authenticatedUserId: owner, authVerified: true }
    const revoked = await executor0.execute('revoke_financial_authorization', {
      projectId: proj.id, requestId: 'req-revoke-rec', runId: run.id, approvalId: approval.id, reason: 'Revogação antes da reconciliação.',
    }, auth)
    expect(revoked.status).toBe('ok')

    // Novo envio (dry-run/mock e real) é bloqueado; o repositório também recusa a reserva (backstop atômico)
    const blockedMock = await executor0.execute('flow_generate_image', {
      projectId: proj.id, requestId: 'req-new-after-revoke', runId: run.id, authorizationId: approval.id,
      referenceId: 'ref-09-cenario-alpendre-a', mockMode: true, estimatedCredits: 1, payload: { prompt: 'x'.repeat(30) },
    }, auth)
    expect(blockedMock.status).toBe('needs_approval')
    expect(blockedMock.error?.code).toBe('AUTHORIZATION_REVOKED')
    expect(() =>
      aiStudioRepository.reserveCostLedgerEntry({
        ownerUserId: owner, projectId: proj.id, runId: run.id, approvalId: approval.id, requestId: 'req-backstop',
        toolName: 'flow_generate_image', isMock: false, reservedCredits: 1, reservedUsd: 0, initialStatus: 'reserved',
      }),
    ).toThrow(/APPROVAL_REVOKED/)

    const submits: string[] = []
    const svc = new FlowReferenceGenerationService({
      pollIntervalMs: 5,
      verifyDomSelectorsOnStart: false,
      serviceManager: { isHealthy: async () => true, ensureStarted: async () => ({ started: false, alreadyRunning: true, installDir: null, logPath: null }) },
      provider: mockProvider(submits),
    })
    const executor = new AtlasToolsExecutor({ flowRefService: svc })
    const newRequest = await executor.execute('flow_generate_image', {
      projectId: proj.id, requestId: 'req-new-real-after-revoke', runId: run.id, authorizationId: approval.id,
      referenceId: 'ref-09-cenario-alpendre-a', estimatedCredits: 1, mockMode: false,
      payload: { referenceId: 'ref-09-cenario-alpendre-a', prompt: 'Photorealistic porch architecture reference.', variants: 1 },
    }, auth)
    expect(newRequest.error?.code).toBe('AUTHORIZATION_REVOKED')
    expect(submits).toHaveLength(0)

    // O job JÁ ENVIADO continua sujeito à reconciliação, sem nova submissão nem nova reserva
    const reconciled = await executor.execute('flow_generate_image', {
      projectId: proj.id, requestId: 'req-reconcile', runId: run.id, authorizationId: approval.id,
      referenceId: 'ref-09-cenario-alpendre-a', estimatedCredits: 1, mockMode: false,
      payload: { referenceId: 'ref-09-cenario-alpendre-a', prompt: 'Photorealistic porch architecture reference.', variants: 1 },
    }, auth)
    expect(reconciled.status).toBe('ok')
    expect(submits).toHaveLength(0)
    expect(aiStudioRepository.getCostLedgerByRequestId('req-reconcile')?.status).toBe('committed')
    expect(aiStudioRepository.getApprovalStatus(approval.id)).toBe('revoked')
  })

  it('deriva os estados active, exhausted, expired e revoked com precedência correta', async () => {
    const owner = 'user-state'
    const { proj, run } = makeProject(owner, 'state')
    const base = {
      ownerUserId: owner, runId: run.id, projectId: proj.id, scope: 'references_only' as const, allowPaidGeneration: true,
      maxFlowCredits: 20, maxRunpodUsd: 0, maxReferences: 3, allowedReferenceIds: ['ref-01-cantor'],
      allowedTools: ['flow_generate_image'], approvedBy: 'user' as const,
    }
    const active = aiStudioRepository.createApproval({ ...base, maxGeneratedImages: 2 })
    expect(aiStudioRepository.getApprovalStatus(active.id)).toBe('active')

    aiStudioRepository.reserveCostLedgerEntry({
      ownerUserId: owner, projectId: proj.id, runId: run.id, approvalId: active.id, requestId: 'req-s1', toolName: 'flow_generate_image',
      referenceId: 'ref-01-cantor', generatedImagesCount: 2, isMock: false, reservedCredits: 0, reservedUsd: 0, initialStatus: 'reserved', providerJobId: 'j1',
    })
    aiStudioRepository.updateCostLedgerEntryStatus({ requestId: 'req-s1', status: 'committed', actualCredits: 0, actualUsd: 0, generatedImagesCount: 2, providerJobId: 'j1' })
    expect(aiStudioRepository.getApprovalStatus(active.id)).toBe('exhausted')

    const expired = aiStudioRepository.createApproval({ ...base, maxGeneratedImages: 2, expiresAt: '2020-01-01T00:00:00.000Z' })
    expect(aiStudioRepository.getApprovalStatus(expired.id)).toBe('expired')
    const executor = new AtlasToolsExecutor()
    const auth = { authenticatedUserId: owner, authVerified: true }
    const expiredCall = await executor.execute('flow_generate_image', {
      projectId: proj.id, requestId: 'req-expired-call', runId: run.id, authorizationId: expired.id,
      referenceId: 'ref-01-cantor', mockMode: true, estimatedCredits: 1, payload: {},
    }, auth)
    expect(expiredCall.error?.code).toBe('AUTHORIZATION_EXPIRED')

    // revoked tem precedência sobre expired e exhausted
    await executor.execute('revoke_financial_authorization', {
      projectId: proj.id, requestId: 'req-rv-exp', runId: run.id, approvalId: expired.id, reason: 'Encerrando autorização expirada.',
    }, auth)
    await executor.execute('revoke_financial_authorization', {
      projectId: proj.id, requestId: 'req-rv-exh', runId: run.id, approvalId: active.id, reason: 'Encerrando autorização esgotada.',
    }, auth)
    expect(aiStudioRepository.getApprovalStatus(expired.id)).toBe('revoked')
    expect(aiStudioRepository.getApprovalStatus(active.id)).toBe('revoked')
  })

  it('impede sobreposição de autorizações ativas; supersedesApprovalId revoga e cria na mesma operação', async () => {
    const owner = 'user-sup'
    const { proj, run } = makeProject(owner, 'sup')
    const executor = new AtlasToolsExecutor()
    const auth = { authenticatedUserId: owner, authVerified: true }
    const authorize = (requestId: string, extra: Record<string, unknown> = {}) =>
      executor.execute('authorize_paid_reference_stage', {
        projectId: proj.id, requestId, runId: run.id, maxReferences: 2, maxGeneratedImages: 2, maxFlowCredits: 20, maxRunpodUsd: 0,
        allowedReferenceIds: ['ref-01-cantor', 'ref-02-cantor-character-sheet'], allowedTools: ['flow_generate_image'],
        humanAuthorizationNote: 'Usuário autorizou explicitamente esta etapa.', ...extra,
      }, auth)

    const first = await authorize('req-auth-1')
    expect(first.status).toBe('ok')
    const firstId = (first.data as { approval: { id: string } }).approval.id

    const overlapping = await authorize('req-auth-2')
    expect(overlapping.status).toBe('conflict')
    expect(overlapping.error?.code).toBe('OVERLAPPING_ACTIVE_AUTHORIZATION')
    expect(aiStudioRepository.listApprovalsByRun(run.id, owner)).toHaveLength(1)

    const superseding = await authorize('req-auth-3', { supersedesApprovalId: firstId })
    expect(superseding.status).toBe('ok')
    const secondApproval = (superseding.data as { approval: { id: string; supersedesApprovalId: string | null } }).approval
    expect(secondApproval.supersedesApprovalId).toBe(firstId)
    expect(aiStudioRepository.getApprovalStatus(firstId)).toBe('revoked')
    expect(aiStudioRepository.getApprovalStatus(secondApproval.id)).toBe('active')

    // Sem nota humana explícita não há autorização
    const noNote = await executor
      .execute('authorize_paid_reference_stage', {
        projectId: proj.id, requestId: 'req-auth-4', runId: run.id, maxReferences: 1, maxGeneratedImages: 1, maxFlowCredits: 5,
        allowedReferenceIds: ['ref-09-cenario-alpendre-a'], allowedTools: ['flow_generate_image'],
      }, auth)
      .catch((e: unknown) => ({ status: 'fatal_error', error: { code: 'INVALID', message: String(e) } }))
    expect(noNote.status).not.toBe('ok')
  })
})
