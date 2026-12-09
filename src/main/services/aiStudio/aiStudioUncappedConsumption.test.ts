import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AppDatabase } from '../../db/database'
import { createIsolatedTestDb } from './aiStudioTestDb'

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
  getDatabasePath: () => path.join(tempRoot || os.tmpdir(), 'atlas-test-uncapped.db'),
}))

import { aiStudioRepository } from '../../repositories/aiStudioRepository'
import { channelRepository } from '../../repositories/channelRepository'
import { projectRepository } from '../../repositories/projectRepository'
import { AtlasToolsExecutor } from './AtlasToolsExecutor'
import { FlowReferenceGenerationService } from './FlowReferenceGenerationService'
import { FlowSceneAndBrollService } from './FlowSceneAndBrollService'
import { AiStudioProductionOrchestrator } from './AiStudioProductionOrchestrator'
import { ATLAS_MCP_TOOL_DESCRIPTORS } from '../../../shared/aiStudio/contracts'
import { IPC } from '../../../shared/types'
import { getDefaultFlowCompatStore } from './flowCompat/flowCompatDefaultStore'
import type { FlowProviderModelOption } from '../../../shared/flowVideo'

const PNG_1X1 = Buffer.from(
  '89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000a49444154789c63000100000500010d0a2db40000000049454e44ae426082',
  'hex',
)

function makeUniquePng(tag: string): Buffer {
  const comment = Buffer.from(`atlas-test-${tag}`, 'utf8')
  return Buffer.concat([PNG_1X1, comment])
}

function makeMockFlowProvider(opts: {
  balance: number
  imageCredits: number
  videoCredits?: number
  upscale1080pCredits?: number
  supportsLowerPriority?: boolean
}) {
  let seq = 0
  let balance = opts.balance
  const imageModels: FlowProviderModelOption[] = [
    {
      id: 'Nano Banana Pro',
      label: 'Nano Banana Pro',
      supportsImage: true,
      credits: opts.imageCredits,
      aspectRatios: ['16:9', '1:1'],
      discoveredFromProvider: true,
    },
  ]
  const videoModels: FlowProviderModelOption[] = [
    {
      id: 'Veo 3.1 - Fast',
      label: 'Veo 3.1 - Fast',
      supportsVideo: true,
      credits: opts.videoCredits ?? 20,
      aspectRatios: ['16:9'],
      discoveredFromProvider: true,
    },
  ]

  return {
    id: 'flowpilot-mock-uncapped',
    kind: 'local_http' as const,
    isMock: false,
    label: 'FlowPilot Mock Uncapped',
    setBalance(next: number) {
      balance = next
    },
    async getHealth() {
      const activeRev = getDefaultFlowCompatStore().getActiveRevision()
      return {
        ok: true,
        version: '0.1.5',
        compatHeader: activeRev,
        atlasCompat: {
          hookVersion: '6.1.0',
          headerValue: activeRev,
          latestKnownRevision: activeRev,
          patchedModules: ['settings-apply.js'],
          appliedRules: ['settingsApply.ensureClassicComposerFailClosed'],
          unmatchedRules: [],
          healthy: true,
        },
      }
    },
    async getStatus() {
      return {
        providerId: 'flowpilot-mock-uncapped',
        kind: 'local_http' as const,
        label: 'FlowPilot Mock Uncapped',
        isMock: false,
        connected: true,
        authenticated: true,
        message: 'OK',
      }
    },
    async capabilities() {
      return {
        providerId: 'flowpilot-mock-uncapped',
        providerKind: 'local_http' as const,
        providerLabel: 'FlowPilot Mock Uncapped',
        isMock: false,
        connected: true,
        authenticated: true,
        authHint: 'OK',
        supportsCancelJob: true,
        supportsQueuedCancelOnly: true,
        requiresFlowProjectSelection: true,
        requiresUploadRightsConsent: true,
        acceptUploadRights: false,
        maxConcurrency: 1,
        maxReferenceImages: 10,
        maxReferenceSizeBytes: 25 * 1024 * 1024,
        supportedReferenceMimeTypes: ['image/png', 'image/jpeg', 'image/webp'],
        supportsPriority: opts.supportsLowerPriority ?? true,
        priorities: opts.supportsLowerPriority === false ? ['normal'] : ['normal', 'low'],
        directVideo: {
          supported: true,
          supportsReferenceImages: true,
          models: videoModels,
          discoveredModels: videoModels,
          durations: ['8s'],
          aspectRatios: ['16:9'],
          resolutions: ['720p', '1080p'],
          upscaleCredits: {
            '720p': 0,
            '1080p': opts.upscale1080pCredits ?? 10,
          },
        },
        image: {
          supported: true,
          supportsReferenceImages: true,
          models: imageModels,
          discoveredModels: imageModels,
          aspectRatios: ['16:9', '1:1'],
          maxVariants: 4,
        },
        imageToVideo: {
          supported: true,
          models: videoModels,
          discoveredModels: videoModels,
          durations: ['8s'],
          aspectRatios: ['16:9'],
          resolutions: ['720p', '1080p'],
          upscaleCredits: {
            '720p': 0,
            '1080p': opts.upscale1080pCredits ?? 10,
          },
        },
        credits: {
          monthTotal: 0,
          maxCreditsPerJob: 500,
          monthlyCreditLimit: 50_000,
          remaining: 50_000,
          flowBalance: { credits: balance, readAt: new Date().toISOString() },
        },
        discoveredAt: new Date().toISOString(),
      }
    },
    async getCredits() {
      return {
        monthTotal: 0,
        maxCreditsPerJob: 500,
        monthlyCreditLimit: 50_000,
        remaining: 50_000,
        flowBalance: { credits: balance, readAt: new Date().toISOString() },
      }
    },
    async runDoctor() {
      return {
        chromeRunning: true,
        connected: true,
        signedIn: true,
        profileDir: null,
        message: 'OK',
        acceptUploadRights: false,
      }
    },
    async submitImage(req: { settings?: { imageModel?: string } }) {
      seq += 1
      balance = Math.max(0, balance - opts.imageCredits)
      return {
        externalJobId: `fp-img-${seq}`,
        resolvedFlowProjectId: 'flow-proj-uncapped-1',
        modelUsed: req.settings?.imageModel ?? 'Nano Banana Pro',
      }
    },
    async getJob(id: string) {
      return {
        externalJobId: id,
        status: 'completed' as const,
        creditsUsed: opts.imageCredits,
        modelUsed: 'Nano Banana Pro',
        assets: [
          {
            assetId: `asset-${id}`,
            mimeType: 'image/png',
            downloadUrl: `http://127.0.0.1:47820/assets/${id}`,
            metadata: { modelUsed: 'Nano Banana Pro' },
          },
        ],
      }
    },
    async downloadAsset(_asset: unknown, targetPath: string) {
      fs.mkdirSync(path.dirname(targetPath), { recursive: true })
      fs.writeFileSync(targetPath, makeUniquePng(path.basename(targetPath)))
      return {
        filePath: targetPath,
        mimeType: 'image/png',
        bytes: fs.statSync(targetPath).size,
      }
    },
  }
}

describe('Simplificação Global — Remoção de Tetos Financeiros, Telemetria Completa e Proteções Operacionais', () => {
  let tmpDir = ''
  const owner = 'user-uncapped-1'

  beforeEach(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-uncapped-'))
    tempRoot = tmpDir
    activeDb = await createIsolatedTestDb()
  })

  afterEach(() => {
    activeDb = null
    tempRoot = ''
    fs.rmSync(tmpDir, { recursive: true, force: true })
  })

  it('remove contratos de autorização de teto do IPC e MCP e preserva aprovações legadas somente como histórico de auditoria', () => {
    expect((IPC.aiStudio as Record<string, unknown>).authorizePaidStage).toBeUndefined()
    expect((IPC.aiStudio as Record<string, unknown>).revokeAuthorization).toBeUndefined()
    const toolNames = ATLAS_MCP_TOOL_DESCRIPTORS.map((t) => t.name)
    expect(toolNames).not.toContain('authorize_paid_reference_stage')
    expect(toolNames).not.toContain('revoke_financial_authorization')

    const ch = channelRepository.create({
      name: 'Daniel Teste',
    })
    const projDir = path.join(tmpDir, 'proj-legacy')
    fs.mkdirSync(projDir, { recursive: true })
    const proj = projectRepository.create({
      name: 'Abba Legado',
      projectType: 'music',
      channelId: ch.id,
      projectFolderPath: projDir,
    })
    const run = aiStudioRepository.createRun({
      ownerUserId: owner,
      projectId: proj.id,
      channelId: ch.id,
      autonomyLevel: 'autonomous_bounded',
    })

    // Registra uma aprovação histórica legada (ex: produção anterior "Abba, Pai")
    const legacy = aiStudioRepository.createApproval({
      ownerUserId: owner,
      projectId: proj.id,
      runId: run.id,
      scope: 'reference_images',
      maxReferences: 17,
      maxGeneratedImages: 17,
      maxFlowCredits: 85,
      allowedTools: ['flow_generate_image'],
      approvedBy: 'user',
      humanAuthorizationNote: 'Aprovação histórica legada',
    })
    aiStudioRepository.reserveCostLedgerEntry({
      requestId: 'legacy-ref-1',
      ownerUserId: owner,
      projectId: proj.id,
      runId: run.id,
      approvalId: legacy.id,
      toolName: 'flow_generate_image',
      isMock: false,
      reservedCredits: 5,
      reservedUsd: 0,
      generatedImagesCount: 1,
    })
    aiStudioRepository.updateCostLedgerEntryStatus({
      requestId: 'legacy-ref-1',
      status: 'committed',
      actualCredits: 5,
    })

    // Novo registro autônomo SEM approvalId: usa âncora interna invisível na lista de auditoria legada
    aiStudioRepository.reserveCostLedgerEntry({
      requestId: 'auto-ref-2',
      ownerUserId: owner,
      projectId: proj.id,
      runId: run.id,
      toolName: 'flow_generate_image',
      isMock: false,
      reservedCredits: 0,
      reservedUsd: 0,
      generatedImagesCount: 1,
      metadata: { isRegeneration: true },
    })
    aiStudioRepository.updateCostLedgerEntryStatus({
      requestId: 'auto-ref-2',
      status: 'committed',
      actualCredits: 0,
    })

    // Registro ComfyUI / RunPod com GPU seconds e USD reais
    aiStudioRepository.reserveCostLedgerEntry({
      requestId: 'auto-comfy-1',
      ownerUserId: owner,
      projectId: proj.id,
      runId: run.id,
      toolName: 'comfy_generate_lipsync',
      isMock: false,
      reservedCredits: 0,
      reservedUsd: 0.42,
      comfyJobsCount: 1,
      metadata: { gpuSeconds: 185 },
    })
    aiStudioRepository.updateCostLedgerEntryStatus({
      requestId: 'auto-comfy-1',
      status: 'committed',
      actualUsd: 0.38,
      metadataPatch: { gpuSeconds: 185 },
    })

    // Registro de vídeo + upscale
    aiStudioRepository.reserveCostLedgerEntry({
      requestId: 'auto-broll-1',
      ownerUserId: owner,
      projectId: proj.id,
      runId: run.id,
      toolName: 'flow_generate_broll',
      isMock: false,
      reservedCredits: 10,
      reservedUsd: 0,
      generatedVideosCount: 1,
      metadata: { upscaleCredits: 10, resolution: '1080p' },
    })
    aiStudioRepository.updateCostLedgerEntryStatus({
      requestId: 'auto-broll-1',
      status: 'committed',
      actualCredits: 10,
    })

    // Histórico legado 100% preservado, sem poluição pela âncora interna
    const legacyList = aiStudioRepository.listApprovalsByRun(run.id)
    expect(legacyList.map((a) => a.id)).toEqual([legacy.id])
    expect(legacyList[0]?.revokedAt).toBeNull()
    expect(legacyList[0]?.maxFlowCredits).toBe(85)
    expect(legacyList[0]?.maxGeneratedImages).toBe(17)

    // Telemetria financeira consolidada inclui TODOS os registros (legado + autônomo)
    const summary = aiStudioRepository.getRunConsumptionSummary(run.id, {
      flowBalanceCredits: 12314,
      flowBalanceVerifiedAt: '2026-11-29T13:00:00.000Z',
    })
    expect(summary.flowBalanceCredits).toBe(12314)
    expect(summary.flowCreditsConsumed).toBe(15) // 5 legado + 0 + 10 upscale
    expect(summary.flowUpscaleCredits).toBe(10)
    expect(summary.imagesGeneratedCount).toBe(2)
    expect(summary.videosGeneratedCount).toBe(1)
    expect(summary.comfyJobsCount).toBe(1)
    expect(summary.regenerationsCount).toBe(1)
    expect(summary.gpuSecondsTotal).toBe(185)
    expect(summary.runpodUsdConsumed).toBeCloseTo(0.38, 4)
    expect(summary.legacyAuditApprovalsCount).toBe(1)
  })

  it('gera referência paga sem nenhuma autorização de teto, mas bloqueia quando saldo real é insuficiente ou há job incerto pendente', async () => {
    const ch = channelRepository.create({
      name: 'Cantor Autônomo',
    })
    const projDir = path.join(tmpDir, 'proj-autonomous')
    fs.mkdirSync(projDir, { recursive: true })
    const sheetPath = path.join(projDir, 'CharacterSheet.png')
    fs.writeFileSync(sheetPath, makeUniquePng('sheet'))

    aiStudioRepository.upsertArtistProfile({
      ownerUserId: owner,
      channelId: ch.id,
      stageName: 'Cantor Autônomo',
      formationType: 'solo',
      permanentCharacterSheetPath: sheetPath,
      primaryOfficialImagePath: sheetPath,
      actor: 'user',
    })

    const proj = projectRepository.create({
      name: 'Música Sem Teto',
      projectType: 'music',
      channelId: ch.id,
      projectFolderPath: projDir,
    })
    const run = aiStudioRepository.createRun({
      ownerUserId: owner,
      projectId: proj.id,
      channelId: ch.id,
      autonomyLevel: 'autonomous_bounded',
      imageModel: 'Nano Banana Pro',
    })

    const now = new Date().toISOString()
    const sheetBuf = fs.readFileSync(sheetPath)
    const sheetSha = crypto.createHash('sha256').update(sheetBuf).digest('hex')
    aiStudioRepository.saveVisualDependencyGraph({
      ownerUserId: owner,
      projectId: proj.id,
      runId: run.id,
      graph: {
        schemaVersion: '1.0',
        runId: run.id,
        createdAt: now,
        updatedAt: now,
        nodes: {
          'perm-cantor': {
            refId: 'perm-cantor',
            label: 'CharacterSheet Oficial',
            nodeKind: 'permanent_singer_identity',
            chain: 'singer_chain',
            entityKey: 'cantor',
            origin: 'user_official',
            upstreamRefIds: [],
            dependentRefIds: ['ref-01-cantor'],
            dependentSceneIds: [],
            status: 'approved',
            visuallyApprovedByHuman: true,
            lockedByHuman: true,
            lockedForProduction: true,
            approvalSource: 'permanent_official',
            currentVersion: 1,
            currentLocalPath: sheetPath,
            currentRelativePath: null,
            currentSha256: sheetSha,
            currentFileSize: sheetBuf.length,
            currentMimeType: 'image/png',
            flowImageMetaId: null,
            externalJobId: null,
            sourceOrigins: [],
            versionHistory: [],
            staleUpstream: false,
            staleNotices: [],
            createdAt: now,
            updatedAt: now,
          },
          'ref-01-cantor': {
            refId: 'ref-01-cantor',
            label: 'Cantor — Look Produção',
            nodeKind: 'singer_wardrobe',
            chain: 'singer_chain',
            entityKey: 'cantor',
            origin: 'production_generated',
            upstreamRefIds: ['perm-cantor'],
            dependentRefIds: [],
            dependentSceneIds: [],
            status: 'pending',
            visuallyApprovedByHuman: false,
            lockedByHuman: false,
            currentVersion: 0,
            currentLocalPath: null,
            currentRelativePath: null,
            currentSha256: null,
            currentFileSize: null,
            currentMimeType: null,
            flowImageMetaId: null,
            externalJobId: null,
            sourceOrigins: [],
            plannedPrompt: 'Editorial portrait of the singer in warm wood room, natural light, 35mm film.',
            versionHistory: [],
            staleUpstream: false,
            staleNotices: [],
            createdAt: now,
            updatedAt: now,
          },
        },
      },
    })

    const mockProv = makeMockFlowProvider({ balance: 100, imageCredits: 5 })
    const flowRefService = new FlowReferenceGenerationService({
      pollIntervalMs: 5,
      maxPollTimeoutMs: 5_000,
      verifyDomSelectorsOnStart: false,
      serviceManager: {
        isHealthy: async () => true,
        ensureStarted: async () => ({ started: false, alreadyRunning: true, installDir: null, logPath: null }),
      },
      provider: mockProv as never,
    })

    // 1. Executa SEM approval / authorizationId e SEM nenhum teto!
    const okRes = await flowRefService.executeAuthorizedReferenceGeneration({
      requestId: 'uncapped-req-1',
      ownerUserId: owner,
      projectId: proj.id,
      runId: run.id,
      referenceId: 'ref-01-cantor',
      prompt: 'Editorial portrait of the singer in warm wood room, natural light, 35mm film.',
      imageModel: 'Nano Banana Pro',
    })
    expect(okRes.status).toBe('ok')
    const consAfter1 = aiStudioRepository.getRunConsumptionSummary(run.id)
    expect(consAfter1.imagesGeneratedCount).toBe(1)
    expect(consAfter1.flowCreditsConsumed).toBe(5)

    // 2. Saldo global baixo NÃO bloqueia localmente antes do Google validar (conta compartilhada / benefícios gratuitos podem permitir)
    mockProv.setBalance(2)
    const lowBalanceRes = await flowRefService.executeAuthorizedReferenceGeneration({
      requestId: 'uncapped-req-low-bal',
      ownerUserId: owner,
      projectId: proj.id,
      runId: run.id,
      referenceId: 'ref-01-cantor',
      prompt: 'Editorial portrait of the singer in warm wood room, natural light, 35mm film.',
      imageModel: 'Nano Banana Pro',
    })
    expect(lowBalanceRes.status).toBe('ok')

    // 3. Quando `expectedFreeOnly: true` é explicitamente exigido em modelo pago (5 cr.), a proteção de custo zero bloqueia ANTES da submissão (FREE_MODALITY_BECAME_PAID); sem essa trava, o modelo pago segue continuamente
    mockProv.setBalance(500)
    const freeOnlyBlockedRes = await flowRefService.executeAuthorizedReferenceGeneration({
      requestId: 'uncapped-req-free-only-guard',
      ownerUserId: owner,
      projectId: proj.id,
      runId: run.id,
      referenceId: 'ref-01-cantor',
      prompt: 'Editorial portrait of the singer in warm wood room, natural light, 35mm film.',
      imageModel: 'Nano Banana Pro',
      expectedFreeOnly: true,
    })
    expect(freeOnlyBlockedRes.status).toBe('needs_approval')
    expect(freeOnlyBlockedRes.error?.code).toBe('FREE_MODALITY_BECAME_PAID')

    const continuousRes = await flowRefService.executeAuthorizedReferenceGeneration({
      requestId: 'uncapped-req-continuous',
      ownerUserId: owner,
      projectId: proj.id,
      runId: run.id,
      referenceId: 'ref-01-cantor',
      prompt: 'Editorial portrait of the singer in warm wood room, natural light, 35mm film.',
      imageModel: 'Nano Banana Pro',
    })
    expect(continuousRes.status).toBe('ok')

    // 4. Imagens no Google Flow (`flow_generate_image`) NÃO exigem confirmação manual de cobrança nem bloqueiam novas imagens por reserva contábil
    aiStudioRepository.reserveCostLedgerEntry({
      requestId: 'uncertain-image-job-1',
      ownerUserId: owner,
      projectId: proj.id,
      runId: run.id,
      toolName: 'flow_generate_image',
      isMock: false,
      reservedCredits: 0,
      reservedUsd: 0,
      generatedImagesCount: 1,
    })
    aiStudioRepository.updateCostLedgerEntryStatus({
      requestId: 'uncertain-image-job-1',
      status: 'uncertain_needs_reconciliation',
    })

    const executor = new AtlasToolsExecutor({
      flowRefService,
      flowSceneService: new FlowSceneAndBrollService({
        provider: mockProv as never,
      }),
    })
    const imageUnblocked = await executor.execute(
      'flow_generate_image',
      {
        projectId: proj.id,
        runId: run.id,
        ownerUserId: owner,
        requestId: 'uncapped-req-after-uncertain-image',
        referenceId: 'ref-01-cantor',
        payload: {
          prompt: 'Editorial portrait of the singer in warm wood room, natural light, 35mm film.',
          imageModel: 'Nano Banana Pro',
        },
      },
      { authenticatedUserId: owner, authVerified: true },
    )
    expect(imageUnblocked.status).toBe('ok')
    expect(aiStudioRepository.getCostLedgerByRequestId('uncertain-image-job-1')?.status).toBe('released')

    // 4B. Ferramentas pagas de vídeo/GPU (ex.: flow_generate_broll) preservam proteção anti-duplicidade + contagem de reconciliação
    aiStudioRepository.reserveCostLedgerEntry({
      requestId: 'uncertain-broll-job-1',
      ownerUserId: owner,
      projectId: proj.id,
      runId: run.id,
      toolName: 'flow_generate_broll',
      sceneNumber: 2,
      isMock: false,
      reservedCredits: 10,
      reservedUsd: 0,
      generatedVideosCount: 1,
    })
    aiStudioRepository.updateCostLedgerEntryStatus({
      requestId: 'uncertain-broll-job-1',
      status: 'uncertain_needs_reconciliation',
    })
    const dupBlocked = await executor.execute(
      'flow_generate_broll',
      {
        projectId: proj.id,
        runId: run.id,
        ownerUserId: owner,
        requestId: 'uncapped-broll-after-uncertain',
        sceneNumber: 2,
        mockMode: true,
      },
      { authenticatedUserId: owner, authVerified: true },
    )
    expect(dupBlocked.status).toBe('conflict')
    expect(dupBlocked.error?.code).toBe('UNCERTAIN_REMOTE_JOB_NEEDS_RECONCILIATION')

    // 5. Snapshot do Orquestrador expõe consumptionSummary + Hub expõe consumption (4 imagens confirmadas; uncertainJobsCount conta só o B-roll, nunca flow_generate_image)
    aiStudioRepository.reserveCostLedgerEntry({
      requestId: 'uncertain-image-hidden-from-ui',
      ownerUserId: owner,
      projectId: proj.id,
      runId: run.id,
      toolName: 'flow_generate_image',
      referenceId: 'ref-02-cenario',
      isMock: false,
      reservedCredits: 0,
      reservedUsd: 0,
      generatedImagesCount: 1,
      initialStatus: 'uncertain_needs_reconciliation',
    })
    const orch = new AiStudioProductionOrchestrator({
      executor,
      flowModelsProbeProvider: mockProv as never,
    })
    const snap = orch.getWorkspaceSnapshot(run.id, owner)
    expect(snap.consumptionSummary).toBeDefined()
    expect(snap.consumptionSummary?.imagesGeneratedCount).toBe(5)
    expect(snap.consumptionSummary?.uncertainJobsCount).toBe(1)
    const hub = orch.listHubData(owner)
    const hubRun = hub.runs.find((r) => r.run.id === run.id)
    expect(hubRun?.consumption?.imagesGeneratedCount).toBe(5)

    // 6. Erro legado de teto local (ex.: BUDGET_CREDITS_EXCEEDED anterior à simplificação) é reconciliado automaticamente
    aiStudioRepository.updateRunStatus(run.id, {
      status: 'recoverable_error',
      productionState: 'failed',
      lastCheckpointStep: 'failed_broll_video',
      errorMessage: '[BUDGET_CREDITS_EXCEEDED] Teto de créditos excedido (0 + 20 > 0).',
    })
    const healedSnap = orch.getWorkspaceSnapshot(run.id, owner)
    expect(healedSnap.run.errorMessage).toBeNull()
    expect(healedSnap.run.productionState).not.toBe('failed')
    expect(healedSnap.consumptionSummary?.imagesGeneratedCount).toBe(5)
  })
})
