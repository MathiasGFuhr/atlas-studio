/** Paid Flow videos: the credit cap goes through the real canonical services with a simulated provider.
 * Nothing here reaches Google Flow, so real prices and charges remain unproven. */
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AppDatabase } from '../../../db/database'

let activeDb: AppDatabase
let root = ''
vi.mock('../../../db/database', () => ({ getDb: () => activeDb, flushDatabasePersist: () => undefined, requestDatabasePersistSoon: () => true }))
vi.mock('../../../paths', () => ({ getUserDataPath: () => root || os.tmpdir(), getDatabasePath: () => path.join(root || os.tmpdir(), 'credit-budget.db') }))

import { aiStudioRepository } from '../../../repositories/aiStudioRepository'
import { projectRepository } from '../../../repositories/projectRepository'
import { AiStudioProductionOrchestrator } from '../../aiStudio/AiStudioProductionOrchestrator'
import { createIsolatedTestDb } from '../../aiStudio/aiStudioTestDb'
import { AtlasToolsExecutor } from '../../aiStudio/AtlasToolsExecutor'
import { getDefaultFlowCompatStore } from '../../aiStudio/flowCompat/flowCompatDefaultStore'
import { checkVideoCreditBudget, FlowSceneAndBrollService } from '../../aiStudio/FlowSceneAndBrollService'
import type { AiStudioCostLedgerEntry } from '../../../../shared/aiStudio/types'
import type { FlowVideoSubmitRequest } from '../../../../shared/flowVideo'

const owner = 'owner-a'
const MODEL = 'Veo Pago'
/** 1x1 PNG with valid checksums: the canonical service refuses a corrupted start frame. */
const PNG = Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000a49444154789c63000100000500010d0a2db40000000049454e44ae426082', 'hex')
const sha = (file: string) => createHash('sha256').update(fs.readFileSync(file)).digest('hex')
let price: number | null = 10
let charged: number | undefined = 10
let submitted: FlowVideoSubmitRequest[] = []
let runId = ''

function provider() {
  const models = (id: string, credits: number | null, extra: object) => [{ id, label: id, credits, pricingStatus: credits === null ? 'unknown' : credits ? 'confirmed_paid' : 'confirmed_free',
    aspectRatios: ['16:9'], discoveredFromProvider: true, ...extra }]
  return {
    id: 'flow-fake', kind: 'local_http', isMock: false, label: 'Flow simulado',
    async getHealth() {
      const rev = getDefaultFlowCompatStore().getActiveRevision()
      return { ok: true, version: '0.1.5', compatHeader: rev, atlasCompat: { hookVersion: '6.3.0', headerValue: rev, appliedRules: ['r1'], unmatchedRules: [] } }
    },
    runSelftest: async () => ({ passed: true, checks: [{ name: 'ok', passed: true }] }),
    runDoctor: async () => ({ chromeRunning: true, connected: true, signedIn: true, profileDir: null, message: 'OK', acceptUploadRights: false }),
    ensureSafeAcceptUploadRightsFalse: async () => false,
    getCredits: async () => ({ flowBalance: { credits: 1000 } }),
    async capabilities() {
      const img = models('Nano Banana 2.1', 0, { supportsImage: true })
      const vid = models(MODEL, price, { supportsVideo: true, durations: [6, 8], resolutions: ['720p'] })
      const video = { supported: true, supportsReferenceImages: false, models: vid, discoveredModels: vid, durations: [6, 8], aspectRatios: ['16:9'], resolutions: ['720p'] }
      return {
        providerId: 'flowpilot', providerKind: 'local_http', providerLabel: 'Simulado', isMock: false, connected: true, authenticated: true, requiresFlowProjectSelection: true,
        requiresUploadRightsConsent: true, acceptUploadRights: false, busyWithRunningJob: false, chromeRunning: true, flowPilotVersion: '0.1.5', flowProjects: [],
        credits: { flowBalance: { credits: 1000 } }, maxConcurrency: 1, maxReferenceImages: 10, maxReferenceSizeBytes: 1e7, supportedReferenceMimeTypes: ['image/png'],
        supportsPriority: false, priorities: [], directVideo: video, imageToVideo: video,
        image: { supported: true, supportsReferenceImages: true, models: img, discoveredModels: img, aspectRatios: ['16:9'], maxVariants: 4 }, discoveredAt: new Date().toISOString(), error: null,
      }
    },
    listJobs: async () => [],
    getJob: async (id: string) => ({ externalJobId: id, status: 'completed', creditsUsed: charged, modelUsed: MODEL,
      assets: [{ id: 'media-' + id, uri: `/jobs/${id}/files/0`, mimeType: 'video/mp4', metadata: { mediaId: 'media-' + id } }] }),
    submitImage: async () => { throw new Error('imagem inesperada') },
    async submitVideo(req: FlowVideoSubmitRequest) {
      submitted.push(req)
      return { externalJobId: 'job-' + submitted.length, acceptedAt: new Date().toISOString(), resolvedFlowProjectId: 'flow-1' }
    },
    async downloadAsset(ref: { id: string }, dest: string) {
      fs.mkdirSync(path.dirname(dest), { recursive: true })
      const mp4 = Buffer.concat([Buffer.from('00000018667479706973 6f6d00000200 69736f6d69736f32'.replace(/ /g, ''), 'hex'), Buffer.from(ref.id)])
      fs.writeFileSync(dest, mp4)
      return { filePath: dest, mimeType: 'video/mp4', fileSize: mp4.length }
    },
  } as never
}
function orchestrator() {
  const flow = provider()
  return new AiStudioProductionOrchestrator({
    executor: new AtlasToolsExecutor({ flowSceneService: new FlowSceneAndBrollService({ provider: flow, pollIntervalMs: 10,
      serviceManager: { isHealthy: async () => true, ensureStarted: async () => ({ started: false, alreadyRunning: true, installDir: null, logPath: null }), stopService: async () => undefined } as never }) }),
    sceneFrameInterSceneDelayMs: 0, flowModelsProbeProvider: flow, flowCapabilitiesCacheFilePath: null,
  })
}
const batch = () => aiStudioRepository.getLatestSceneFrameBatchByRun(runId, owner) as unknown as Record<string, unknown> & { status: string; batchId: string; pauseReason?: string; errorMessage?: string }
const settled = () => vi.waitFor(() => { if (!batch() || batch().status === 'running') throw new Error('em andamento') }, { timeout: 12_000, interval: 20 })
const start = async (o: AiStudioProductionOrchestrator, budget?: { maxCreditsPerJob: number; maxCreditsTotal: number }) => {
  await o.startSceneFrameBatch(runId, owner, { approvalMode: 'guided', scope: 'broll_only', autoChainBrollVideos: true, brollDownloadQuality: 'original', autonomousAdvancerOwned: false,
    ...(budget ? { videoCreditBudget: budget, clientRequestId: 'pedido-1' } : {}) })
  await settled()
}

beforeEach(async () => {
  price = 10; charged = 10; submitted = []
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'neural-credit-'))
  activeDb = await createIsolatedTestDb()
  const project = projectRepository.create({ name: 'Teste', description: '', projectType: 'music', projectFolderPath: root })
  runId = aiStudioRepository.createRun({ ownerUserId: owner, projectId: project.id, requestedFormat: 'studio', aspectRatio: '16:9', imageModel: 'Nano Banana 2.1', brollModel: MODEL,
    workspaceFolderPath: root, productionConfig: { flowModality: 'allow_paid' } as never }).id
  aiStudioRepository.updateRunStatus(runId, { status: 'producing' })
  const scene = (n: number) => ({ sceneId: 'B0' + n, sceneNumber: n, sceneKind: 'broll' as const, intervalClass: 'instrumental_or_gap', requiresLipSync: false, editStartSec: n * 6, editEndSec: n * 6 + 6,
    genStartSec: n * 6, genEndSec: n * 6 + 6, syncOffsetSec: 0, flowPrompt: 'Janela com chuva ' + n, ltxPrompt: '', veoPrompt: 'Chuva na janela ' + n,
    attributes: { sceneId: 'B0' + n, category: 'NARRATIVE_BROLL', participants: [], instruments: [], referenceIds: ['ARCH'] } })
  const refPath = path.join(root, 'arch.png')
  fs.writeFileSync(refPath, Buffer.concat([PNG, Buffer.from('arch')]))
  aiStudioRepository.saveVisualDependencyGraph({ ownerUserId: owner, runId, projectId: project.id, flowProjectId: 'flow-1', graph: { schemaVersion: '1.0.0', runId, projectId: project.id, updatedAt: new Date().toISOString(), nodes: { ARCH: {
    refId: 'ARCH', bracketTag: null, label: 'Janela', chainKind: 'architecture_chain', nodeKind: 'primary_architecture', entityKey: 'arch', upstreamRefIds: [], dependentRefIds: [], dependentSceneIds: [],
    status: 'approved', visuallyApprovedByHuman: true, lockedByHuman: true, currentVersion: 1, currentLocalPath: refPath, currentSha256: sha(refPath), externalJobId: null, versionHistory: [], sourceOrigins: [],
    plannedPrompt: 'Janela', plannedModel: 'Nano Banana 2.1', aspectRatio: '16:9' } } } } as never)
  aiStudioRepository.saveStoryboardScenes({ ownerUserId: owner, projectId: project.id, runId, scenes: [scene(1), scene(2)] })
  for (const n of [1, 2]) {
    const localPath = path.join(root, `B0${n}.png`)
    fs.writeFileSync(localPath, Buffer.concat([PNG, Buffer.from('cena' + n)]))
    aiStudioRepository.saveSceneAsset({ ownerUserId: owner, projectId: project.id, runId, sceneNumber: n, sceneId: 'B0' + n, assetRole: 'frame_image', localPath, sha256: sha(localPath),
      fileSize: fs.statSync(localPath).size, mimeType: 'image/png', provider: 'teste', approvalStatus: 'approved', lockedByHuman: true })
  }
})
afterEach(() => { fs.rmSync(root, { recursive: true, force: true }) })

describe('teto de créditos nos serviços canônicos', () => {
  it('sem os parâmetros novos, nada muda: nenhum limite enviado nem campo gravado', async () => {
    await start(orchestrator())
    expect(submitted).toHaveLength(2)
    for (const s of submitted) expect(s.settings).not.toHaveProperty('maxCreditsPerJob')
    for (const key of ['videoCreditBudget', 'clientRequestId', 'maxCreditsPerJob']) expect(batch()).not.toHaveProperty(key)
    expect(aiStudioRepository.listCostLedgerByRun(runId).every(l => !('creditBudgetId' in (l.metadata ?? {})))).toBe(true)
  }, 20_000)
  it('com teto suficiente, envia o preço cotado como limite de cada pedido e conclui', async () => {
    await start(orchestrator(), { maxCreditsPerJob: 15, maxCreditsTotal: 20 })
    expect(submitted.map(s => s.settings.maxCreditsPerJob)).toEqual([10, 10])
    expect(batch()).toMatchObject({ clientRequestId: 'pedido-1', maxCreditsPerJob: 0, videoCreditBudget: { maxCreditsPerJob: 15, maxCreditsTotal: 20 } })
    expect(aiStudioRepository.listCostLedgerByRun(runId).filter(l => l.metadata?.creditBudgetId === batch().batchId && l.status === 'committed')).toHaveLength(2)
  }, 20_000)
  it('o total para o lote antes do envio seguinte e continua valendo depois de reiniciar e retomar', async () => {
    await start(orchestrator(), { maxCreditsPerJob: 10, maxCreditsTotal: 19 })
    expect(submitted).toHaveLength(1)
    expect(batch()).toMatchObject({ status: 'paused', pauseReason: 'needs_attention' })
    expect(batch().errorMessage).toMatch(/^\[CREDIT_BUDGET_TOTAL\]/)
    await orchestrator().resumeSceneFrameBatch(runId, owner)
    await settled()
    expect(submitted).toHaveLength(1)
    expect(batch().errorMessage).toMatch(/^\[CREDIT_BUDGET_TOTAL\]/)
  }, 30_000)
  it.each([['não confirmada', undefined, 'CHARGE_UNCONFIRMED'], ['acima do cotado', 12, 'CHARGE_ABOVE_QUOTE']])('cobrança %s para o lote', async (_n, value, code) => {
    charged = value
    await start(orchestrator(), { maxCreditsPerJob: 20, maxCreditsTotal: 100 })
    expect(submitted).toHaveLength(1)
    expect(batch().errorMessage).toContain('CREDIT_BUDGET_' + code)
  }, 20_000)
  it.each([['desconhecido', null, 'PRICE_UNKNOWN'], ['acima do limite por vídeo', 11, 'PER_JOB']])('preço %s: nada é enviado', async (_n, value, code) => {
    price = value
    await start(orchestrator(), { maxCreditsPerJob: 10, maxCreditsTotal: 100 })
    expect(submitted).toHaveLength(0)
    expect(batch().errorMessage).toContain('CREDIT_BUDGET_' + code)
  }, 20_000)
  it('vídeo único: usa o ID do pedido, repassa o limite e nunca registra o mesmo pedido duas vezes', async () => {
    const o = orchestrator()
    const input = { kind: 'broll_video' as const, sceneNumber: 1, prompt: 'Chuva', initialFramePath: path.join(root, 'B01.png'), sceneId: 'B01', downloadQuality: 'original' as const, authorizePaidUpscale: false,
      requestId: 'pedido-unico', videoCreditBudget: { maxCreditsPerJob: 12, maxCreditsTotal: 12 } }
    expect((await o.enqueueGeneration(runId, owner, input)).requestId).toBe('pedido-unico')
    await vi.waitFor(() => expect(aiStudioRepository.getCostLedgerByRequestId('pedido-unico')?.status).toBe('committed'), { timeout: 12_000, interval: 20 })
    expect(submitted.map(s => s.settings.maxCreditsPerJob)).toEqual([10])
    await expect(o.enqueueGeneration(runId, owner, { ...input, sceneNumber: 2, sceneId: 'B02' })).rejects.toThrow('REQUEST_ALREADY_REGISTERED')
  }, 20_000)
  it('recusa teto inválido antes de criar o lote', async () => {
    await expect(start(orchestrator(), { maxCreditsPerJob: 10, maxCreditsTotal: 5 })).rejects.toThrow('CREDIT_BUDGET_INVALID')
    expect(batch()).toBeNull()
  })
})

describe('regra do teto', () => {
  const budget = { id: 'lote', maxCreditsPerJob: 10, maxCreditsTotal: 30 }
  const entry = (patch: Partial<AiStudioCostLedgerEntry>, id = 'lote') => ({ requestId: 'outro', status: 'reserved', reservedCredits: 10, actualCredits: null, providerJobId: null,
    ...patch, metadata: { creditBudgetId: id, ...patch.metadata } }) as AiStudioCostLedgerEntry
  const check = (...entries: AiStudioCostLedgerEntry[]) => checkVideoCreditBudget({ budget, requestId: 'atual', quotedCredits: 10, entries })?.code ?? null
  it('soma consumido e reservado; incerto ou falha após aceite param', () => {
    const paid = entry({ status: 'committed', actualCredits: 10, metadata: { creditAttribution: 'confirmed_provider' } })
    expect(check(paid, entry({}))).toBeNull()
    expect(check(paid, entry({}), entry({}))).toBe('CREDIT_BUDGET_TOTAL')
    expect(check(entry({ status: 'uncertain_needs_reconciliation' }))).toBe('CREDIT_BUDGET_CHARGE_UNCONFIRMED')
    expect(check(entry({ status: 'released', providerJobId: 'aceito' }))).toBe('CREDIT_BUDGET_CHARGE_UNCONFIRMED')
    expect(check(entry({ status: 'released' }))).toBeNull()
  })
  it('ignora outros grupos e não conta a própria reserva duas vezes', () => {
    expect(check(entry({ status: 'uncertain_needs_reconciliation' }, 'antigo'))).toBeNull()
    expect(check(entry({}), entry({}), entry({ requestId: 'atual' }))).toBeNull()
  })
})
