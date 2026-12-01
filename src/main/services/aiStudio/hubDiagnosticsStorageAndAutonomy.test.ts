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

import { aiStudioRepository } from '../../repositories/aiStudioRepository'
import { channelRepository } from '../../repositories/channelRepository'
import {
  classifyOperationalFailure,
  sharedOperationalDiagnostics,
} from '../../../shared/aiStudio/operationalDiagnostics'
import {
  checkStoragePreflight,
  inspectAllProductionsStorage,
} from './storageManagementService'
import { AiStudioProductionOrchestrator } from './AiStudioProductionOrchestrator'
import { AtlasToolsExecutor } from './AtlasToolsExecutor'

describe('Seções 8, 9, 10 & 14 — Central Global, Diagnóstico Automático, Armazenamento e Autonomia do Runtime', () => {
  beforeEach(async () => {
    tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-wp3-'))
    activeDb = await createIsolatedTestDb()
    sharedOperationalDiagnostics.clearForTests()
  })

  afterEach(() => {
    activeDb = null
    sharedOperationalDiagnostics.clearForTests()
    try {
      fs.rmSync(tempRoot, { recursive: true, force: true })
    } catch {
      /* ignore */
    }
  })

  it('Seção 9: classifica falhas com precisão e NUNCA confunde falha de infraestrutura ou avaliador de QC com reprovação artística', () => {
    const busy = classifyOperationalFailure({
      runId: 'r1',
      stage: 'frames',
      sceneId: 'V01',
      jobId: 'j1',
      errorMessage: 'FLOW_SESSION_BUSY: another job is running',
    })
    expect(busy.failureDomain).toBe('provider_transient')
    expect(busy.recoverable).toBe(true)
    expect(busy.needsHumanIntervention).toBe(false)
    expect(busy.service).toBe('flowpilot')

    const evalFail = classifyOperationalFailure({
      runId: 'r1',
      stage: 'qc',
      sceneId: 'V02',
      errorMessage: 'QC_EVALUATOR_FAILED: Antigravity offline',
    })
    expect(evalFail.failureDomain).toBe('infrastructure')
    expect(evalFail.failureDomain).not.toBe('artistic_qc')
    expect(evalFail.provedOrProbableCause).toContain('NÃO foi reprovada artisticamente')

    const artistic = classifyOperationalFailure({
      runId: 'r1',
      stage: 'qc',
      sceneId: 'V03',
      isArtisticQcRejection: true,
      errorMessage: 'Likeness 58 abaixo do mínimo 85',
    })
    expect(artistic.failureDomain).toBe('artistic_qc')

    const disk = classifyOperationalFailure({
      runId: 'r1',
      stage: 'export',
      errorMessage: 'ENOSPC: no space left on device',
    })
    expect(disk.failureDomain).toBe('storage')
    expect(disk.needsHumanIntervention).toBe(true)
  })

  it('Seção 10: monitora armazenamento por produção, alerta disco D: e falta de espaço, e gera sugestões sem excluir arquivos automaticamente', () => {
    const prodDir = path.join(tempRoot, 'prod-storage')
    fs.mkdirSync(path.join(prodDir, '01_Audio'), { recursive: true })
    fs.mkdirSync(path.join(prodDir, '04_Referencias'), { recursive: true })
    fs.mkdirSync(path.join(prodDir, '06_Imagens'), { recursive: true })
    fs.mkdirSync(path.join(prodDir, '07_Videos'), { recursive: true })
    fs.mkdirSync(path.join(prodDir, '09_Exportacao', '_render_tmp'), { recursive: true })

    fs.writeFileSync(path.join(prodDir, '01_Audio', 'master.wav'), Buffer.alloc(1024))
    fs.writeFileSync(path.join(prodDir, '04_Referencias', 'ref1.png'), Buffer.alloc(2048))
    fs.writeFileSync(path.join(prodDir, '06_Imagens', 'f1.png'), Buffer.alloc(4096))
    fs.writeFileSync(path.join(prodDir, '07_Videos', 'v1.mp4'), Buffer.alloc(8192))
    const tmpFile = path.join(prodDir, '09_Exportacao', '_render_tmp', 'seg.mp4')
    fs.writeFileSync(tmpFile, Buffer.alloc(3072))

    // Alerta disco D:
    const dCheck = checkStoragePreflight('D:\\producao_grande', {
      overrideFreeBytes: 50 * 1024 ** 3,
      overrideTotalBytes: 200 * 1024 ** 3,
    })
    expect(dCheck.discouragedDrive).toBe(true)
    expect(dCheck.discouragedDriveReason).toContain('D:')

    // Alerta falta crítica de espaço (< 1.5 GB)
    const lowCheck = checkStoragePreflight(prodDir, {
      overrideFreeBytes: 0.8 * 1024 ** 3,
      overrideTotalBytes: 200 * 1024 ** 3,
    })
    expect(lowCheck.status).toBe('critical_insufficient')
    expect(lowCheck.canProceedSafely).toBe(false)

    // Inventário real + sugestões não-destrutivas
    const overview = inspectAllProductionsStorage({
      primaryStorageDir: tempRoot,
      runs: [{ runId: 'r-stor', projectId: 'p-stor', projectName: 'Clipe Storage', projectFolderPath: prodDir }],
    })
    expect(overview.autoDeletedFilesCount).toBe(0)
    expect(overview.productions[0]!.audioBytes).toBe(1024)
    expect(overview.productions[0]!.referencesBytes).toBe(2048)
    expect(overview.productions[0]!.framesBytes).toBe(4096)
    expect(overview.productions[0]!.videosBytes).toBe(8192)
    expect(overview.productions[0]!.tempAndCacheBytes).toBe(3072)
    expect(overview.cleanupSuggestions).toHaveLength(1)
    expect(overview.cleanupSuggestions[0]!.requiresExplicitUserApproval).toBe(true)
    expect(fs.existsSync(tmpFile)).toBe(true) // Jamais apagado automaticamente!
  })

  it('Seções 8 & 14: Central Global reporta progresso real persistido + diagnósticos + saúde de armazenamento e runtime 100% autônomo sem agentes de desenvolvimento', async () => {
    const owner = 'user-hub-autonomy'
    const ch = channelRepository.create({
      name: 'Artista Central',
      description: 'Teste Central Global',
      channelType: 'music',
      color: '#6366f1',
    })
    const orchestrator = new AiStudioProductionOrchestrator({ executor: new AtlasToolsExecutor() })
    const created = await orchestrator.createProductionRun({
      ownerUserId: owner,
      projectName: 'Clipe Central Real',
      channelId: ch.id,
      projectFolderPath: path.join(tempRoot, 'proj-central'),
    })

    aiStudioRepository.saveStoryboardScenes({
      ownerUserId: owner,
      projectId: created.run.projectId,
      runId: created.run.id,
      scenes: [
        {
          sceneId: 'V01',
          sceneNumber: 1,
          sceneKind: 'vocal_lipsync',
          intervalClass: 'lead_vocal',
          requiresLipSync: true,
          editStartSec: 0,
          editEndSec: 6,
          genStartSec: 0,
          genEndSec: 6,
          syncOffsetSec: 0,
          flowPrompt: 'p1',
          ltxPrompt: 'l1',
          veoPrompt: '',
        },
        {
          sceneId: 'B02',
          sceneNumber: 2,
          sceneKind: 'broll',
          intervalClass: 'instrumental',
          requiresLipSync: false,
          editStartSec: 6,
          editEndSec: 12,
          genStartSec: 6,
          genEndSec: 12,
          syncOffsetSec: 0,
          flowPrompt: 'p2',
          ltxPrompt: '',
          veoPrompt: 'v2',
        },
      ],
    })

    sharedOperationalDiagnostics.recordFailure({
      runId: created.run.id,
      projectId: created.run.projectId,
      projectName: 'Clipe Central Real',
      stage: 'frames',
      sceneId: 'V01',
      errorMessage: 'FLOW_DOWNLOAD_FAILED: temporary network reset',
    })

    const hub = orchestrator.listHubData(owner)
    expect(hub.runs).toHaveLength(1)
    const summary = hub.runs[0]!
    expect(summary.progress?.framesTotal).toBe(2)
    expect(summary.progress?.brollTotal).toBe(1)
    expect(summary.progress?.performancesTotal).toBe(1)
    expect(summary.progress?.exportStatus).toBe('none')
    expect(summary.diagnostics?.[0]?.code).toBe('FLOW_DOWNLOAD_FAILED')
    expect(summary.diagnostics?.[0]?.failureDomain).toBe('provider_transient')
    expect(hub.storagePreflight?.status).toBeTruthy()

    const factory = orchestrator.getFactoryStatus()
    expect(factory.runtimeAutonomy.selfContainedRuntime).toBe(true)
    expect(factory.runtimeAutonomy.externalDevAgentsRequired).toBe(false)
    expect(factory.runtimeAutonomy.externalMonitoringScriptsRequired).toBe(false)
    expect(factory.runtimeAutonomy.capabilities.canExportMp4).toBe(true)
    expect(factory.recentDiagnostics.length).toBeGreaterThanOrEqual(1)
  })
})
