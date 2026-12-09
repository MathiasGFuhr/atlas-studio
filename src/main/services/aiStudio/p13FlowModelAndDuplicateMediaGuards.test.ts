import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AppDatabase } from '../../db/database'
import { createIsolatedTestDb } from './aiStudioTestDb'

let activeDb: AppDatabase | null = null
let tempRoot = ''

vi.mock('../../db/database', async () => {
  const actual = await vi.importActual<typeof import('../../db/database')>('../../db/database')
  return {
    ...actual,
    getDb: () => {
      if (!activeDb) throw new Error('Test DB not initialized')
      return activeDb
    },
    flushDatabasePersist: () => activeDb?.persist(),
    getUserDataPath: () => tempRoot,
  }
})

vi.mock('../../paths', () => ({
  getUserDataPath: () => tempRoot,
  getWorkspaceRoot: () => tempRoot,
  getDatabasePath: () => path.join(tempRoot, 'atlas-studio.db'),
  getEditorRoot: () => path.join(tempRoot, 'editor'),
}))

import { GOOGLE_FLOW_FALLBACK_VIDEO_MODELS } from '../../../shared/flowVideo'
import { aiStudioRepository } from '../../repositories/aiStudioRepository'
import { channelRepository } from '../../repositories/channelRepository'
import { projectRepository } from '../../repositories/projectRepository'
import { FlowSceneAndBrollService } from './FlowSceneAndBrollService'
import { AiStudioAsyncJobManager } from './AiStudioAsyncJobManager'

describe('P13 Flow video fallback model & duplicate remoteMediaId guards (BUG-P13-01 / BUG-P13-02)', () => {
  beforeEach(async () => {
    tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-p13-guards-'))
    activeDb = await createIsolatedTestDb(path.join(tempRoot, 'test.db'))
  })

  afterEach(() => {
    activeDb = null
    fs.rmSync(tempRoot, { recursive: true, force: true })
  })

  it('BUG-P13-01: GOOGLE_FLOW_FALLBACK_VIDEO_MODELS usa o rótulo oficial com hífen "Veo 3.1 - Lite [Lower Priority]" e "Veo 3.1 - Lite"', () => {
    const ids = GOOGLE_FLOW_FALLBACK_VIDEO_MODELS.map((m) => m.id)
    expect(ids).toContain('Veo 3.1 - Lite [Lower Priority]')
    expect(ids).toContain('Veo 3.1 - Lite')
    expect(ids).not.toContain('Veo 3.1 Lite [Lower Priority]')
  })

  it('BUG-P13-02: completeBrollVideoDownload bloqueia download quando remoteMediaId já pertence a outra cena do mesmo run', async () => {
    const ownerUserId = 'user-p13-test'
    const projFolder = path.join(tempRoot, 'proj')
    fs.mkdirSync(projFolder, { recursive: true })
    const channel = channelRepository.create({
      name: 'Canal Teste P13',
      niche: 'gospel',
      style: 'live',
      description: 'Canal de teste P13',
      color: '#d97706',
    })
    const project = projectRepository.create({
      channelId: channel.id,
      name: 'Seu Filho Vai Voltar (Teste P13)',
      description: 'Teste de guardiões P13',
      projectType: 'music',
      projectFolderPath: projFolder,
    })
    const run = aiStudioRepository.createRun({
      projectId: project.id,
      ownerUserId,
      mode: 'step_by_step',
      workspaceFolderPath: projFolder,
    })

    // Cena 91 já possui vídeo salvo com remoteMediaId = "media-ed22-a"
    aiStudioRepository.saveSceneAsset({
      runId: run.id,
      projectId: project.id,
      ownerUserId,
      sceneNumber: 91,
      sceneId: 'ED22_A',
      assetRole: 'broll_video',
      version: 1,
      provider: 'google_flow',
      modelUsed: 'Veo 3.1 - Lite [Lower Priority]',
      localPath: path.join(projFolder, '07_Videos', 'ED22_A_broll_v1.mp4'),
      sha256: 'a'.repeat(64),
      fileSize: 4545582,
      mimeType: 'video/mp4',
      qcReport: { remoteMediaId: 'media-ed22-a' },
      approvalStatus: 'approved',
    })

    const asyncJobManager = new AiStudioAsyncJobManager()
    const job = await asyncJobManager.createOrResumeJob({
      requestId: 'req-ed22-b-dup',
      ownerUserId,
      projectId: project.id,
      runId: run.id,
      toolName: 'flow_generate_broll',
      targetRefId: 'ED22_B',
      sceneNumber: 92,
      initialStageLabel: 'Teste ED22_B',
    })

    aiStudioRepository.reserveCostLedgerEntry({
      requestId: 'req-ed22-b-dup',
      runId: run.id,
      projectId: project.id,
      ownerUserId,
      toolName: 'flow_generate_broll',
      sceneNumber: 92,
      isMock: false,
      reservedCredits: 0,
      reservedUsd: 0,
    })

    let downloadCalled = false
    const fakeProvider = {
      downloadAsset: async () => {
        downloadCalled = true
        throw new Error('Nunca deve baixar mídia duplicada de outra cena')
      },
      ensureSafeAcceptUploadRightsFalse: async () => undefined,
    }
    const svc = new FlowSceneAndBrollService({
      provider: fakeProvider as unknown as ConstructorParameters<typeof FlowSceneAndBrollService>[0]['provider'],
      asyncJobManager,
    })

    const res = await svc.completeBrollVideoDownload(
      {
        requestId: 'req-ed22-b-dup',
        ownerUserId,
        projectId: project.id,
        runId: run.id,
        sceneNumber: 92,
        sceneId: 'ED22_B',
        prompt: 'Theater closing shot',
        initialFramePath: null,
        projectRootDir: projFolder,
        jobId: job.jobId,
        submittedJobId: 'fp-job-dup-92',
        submittedAt: new Date().toISOString(),
        flowProjectId: 'flow-proj-1',
        matchedModelId: 'Veo 3.1 - Lite [Lower Priority]',
        requestedDurationSec: 8,
        aspectRatio: '16:9',
        downloadQuality: 'original',
        authorizePaidUpscale: false,
        estimatedCredits: 0,
        expectedFreeOnly: true,
        autoApproveVideoOnComplete: false,
        timeoutMs: 60_000,
      },
      {
        externalJobId: 'fp-job-dup-92',
        status: 'completed',
        flowProjectId: 'flow-proj-1',
        creditsUsed: 0,
        assets: [
          {
            id: 'media-ed22-a',
            kind: 'video',
            metadata: { mediaId: 'media-ed22-a' },
          },
        ],
      },
    )

    expect(downloadCalled).toBe(false)
    expect(res.status).toBe('retryable_error')
    expect(res.error?.code).toBe('FLOW_DUPLICATE_REMOTE_MEDIA_ID')
    const ledger = aiStudioRepository
      .listCostLedgerByRun(run.id)
      .find((e) => e.requestId === 'req-ed22-b-dup')
    expect(ledger?.status).toBe('uncertain_needs_reconciliation')
    expect(ledger?.errorCode).toBe('FLOW_DUPLICATE_REMOTE_MEDIA_ID')
  })
})
