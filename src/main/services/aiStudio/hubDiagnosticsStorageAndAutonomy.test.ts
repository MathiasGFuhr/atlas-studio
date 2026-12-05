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
import { defaultAiStudioAsyncJobManager } from './AiStudioAsyncJobManager'
import { AtlasToolsExecutor } from './AtlasToolsExecutor'
import { classifyFlowError } from '../flow/flowErrorTaxonomy'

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

    // SSD D: é saudável após migração; HD legado E: é desaconselhado
    const dCheck = checkStoragePreflight('D:\\producao_grande', {
      overrideFreeBytes: 50 * 1024 ** 3,
      overrideTotalBytes: 200 * 1024 ** 3,
    })
    expect(dCheck.discouragedDrive).toBe(false)
    expect(dCheck.status).toBe('healthy')

    const eCheck = checkStoragePreflight('E:\\producao_legada', {
      overrideFreeBytes: 50 * 1024 ** 3,
      overrideTotalBytes: 200 * 1024 ** 3,
    })
    expect(eCheck.discouragedDrive).toBe(true)
    expect(eCheck.discouragedDriveReason).toContain('E:')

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

  it('Central de Produções diferencia recuperação automática, ocorrências resolvidas e bloqueios reais (incluindo proteção de custo) sem apagar histórico', async () => {
    const owner = 'user-hub-occurrences'
    const ch = channelRepository.create({
      name: 'Artista Ocorrências',
      description: 'Teste ciclo de vida de ocorrências',
      channelType: 'music',
      color: '#6366f1',
    })
    const orchestrator = new AiStudioProductionOrchestrator({ executor: new AtlasToolsExecutor() })
    const created = await orchestrator.createProductionRun({
      ownerUserId: owner,
      projectName: 'Clipe Ocorrências Limpas',
      channelId: ch.id,
      projectFolderPath: path.join(tempRoot, 'proj-occ'),
    })

    // 1. Classificador dedicado para proteção real de orçamento RunPod + impedimento real do Google Flow
    const runpodCostClass = classifyOperationalFailure({
      runId: created.run.id,
      stage: 'performances',
      errorCode: 'BUDGET_LIMIT_REACHED',
      errorMessage: 'BUDGET_LIMIT_REACHED: Custo projetado de GPU ultrapassa o orçamento autorizado.',
    })
    expect(runpodCostClass.code).toBe('BUDGET_LIMIT_REACHED')
    expect(runpodCostClass.isUnexpectedCostAlert).toBe(true)
    expect(runpodCostClass.needsHumanIntervention).toBe(true)

    const flowCreditClass = classifyOperationalFailure({
      runId: created.run.id,
      stage: 'broll',
      errorCode: 'FLOW_INSUFFICIENT_CREDITS',
      errorMessage: 'FLOW_INSUFFICIENT_CREDITS: Google Flow reports insufficient credits.',
    })
    expect(flowCreditClass.code).toBe('FLOW_INSUFFICIENT_CREDITS')
    expect(flowCreditClass.needsHumanIntervention).toBe(true)

    // Registro legado FREE_MODALITY_BECAME_PAID não bloqueia mais (preservado apenas no histórico)
    const legacyFlowClass = classifyOperationalFailure({
      runId: created.run.id,
      stage: 'references',
      errorCode: 'FREE_MODALITY_BECAME_PAID',
      errorMessage: '[FREE_MODALITY_BECAME_PAID] Modalidade gratuita passou a cobrar 20 créditos.',
    })
    expect(legacyFlowClass.code).toBe('FREE_MODALITY_BECAME_PAID')
    expect(legacyFlowClass.needsHumanIntervention).toBe(false)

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
      ],
    })

    // 2. Falha transitória em frame da cena 1 -> auto_recovering (não é bloqueio real)
    sharedOperationalDiagnostics.recordFailure({
      runId: created.run.id,
      projectId: created.run.projectId,
      projectName: 'Clipe Ocorrências Limpas',
      stage: 'frames',
      sceneNumber: 1,
      sceneId: 'V01',
      errorMessage: 'FLOW_SESSION_BUSY: another job is running',
    })

    const hubRecovering = orchestrator.listHubData(owner).runs[0]!
    expect(hubRecovering.occurrences?.autoRecoveringCount).toBe(1)
    expect(hubRecovering.occurrences?.actionRequiredCount).toBe(0)
    expect(hubRecovering.occurrences?.resolvedCount).toBe(0)
    expect(hubRecovering.diagnostics?.[0]?.occurrenceStatus).toBe('auto_recovering')

    // 3. Frame da cena 1 concluído -> ocorrência transitória permanece no histórico, agora como resolved
    const frameFile = path.join(tempRoot, 'proj-occ', 'v01.png')
    fs.mkdirSync(path.dirname(frameFile), { recursive: true })
    fs.writeFileSync(frameFile, Buffer.from([137, 80, 78, 71]))
    aiStudioRepository.saveSceneAsset({
      ownerUserId: owner,
      projectId: created.run.projectId,
      runId: created.run.id,
      sceneNumber: 1,
      sceneId: 'V01',
      assetRole: 'frame_image',
      version: 1,
      localPath: frameFile,
      relativePath: '06_Imagens/v01.png',
      sha256: 'sha-v01-test',
      fileSize: 4,
      mimeType: 'image/png',
      provider: 'google_flow_flowpilot',
      approvalStatus: 'approved',
    })

    const hubResolved = orchestrator.listHubData(owner).runs[0]!
    expect(hubResolved.occurrences?.totalCount).toBe(1)
    expect(hubResolved.occurrences?.resolvedCount).toBe(1)
    expect(hubResolved.occurrences?.actionRequiredCount).toBe(0)
    expect(hubResolved.diagnostics?.[0]?.occurrenceStatus).toBe('resolved')

    // 4a. Pausa legada de limite de orçamento USD do RunPod é desbloqueada automaticamente na reconciliação
    aiStudioRepository.updateRunStatus(created.run.id, {
      productionState: 'paused',
      lastCheckpointStep: 'budget_limit_reached',
      errorMessage:
        'BUDGET_LIMIT_REACHED: Custo projetado de US$ 12.50 ultrapassa o orçamento autorizado de US$ 10.00.',
    })
    const hubLegacyBudgetHealed = orchestrator.listHubData(owner).runs[0]!
    expect(hubLegacyBudgetHealed.run.productionState).toBe('quality_review')
    expect(hubLegacyBudgetHealed.occurrences?.hasActiveCostGuard).toBe(false)
    expect(hubLegacyBudgetHealed.occurrences?.actionRequiredCount).toBe(0)

    // 4b. Recusa real de saldo pelo provedor externo -> action_required + hasActiveCostGuard
    aiStudioRepository.updateRunStatus(created.run.id, {
      productionState: 'paused',
      lastCheckpointStep: 'paused_provider_balance',
      errorMessage:
        'FLOW_INSUFFICIENT_CREDITS: Google Flow reports insufficient credits for this account.',
    })

    const hubCostBlocked = orchestrator.listHubData(owner).runs[0]!
    expect(hubCostBlocked.occurrences?.hasActiveCostGuard).toBe(true)
    expect(hubCostBlocked.occurrences?.actionRequiredCount).toBe(1)
    expect(hubCostBlocked.occurrences?.resolvedCount).toBe(1)
    expect(hubCostBlocked.occurrences?.totalCount).toBe(2)
    expect(hubCostBlocked.diagnostics?.[0]?.occurrenceStatus).toBe('action_required')
    expect(hubCostBlocked.diagnostics?.[0]?.code).toBe('FLOW_INSUFFICIENT_CREDITS')

    // 5. Após resolver/concluir, o alerta sai de bloqueio ativo e fica no histórico como resolvido (sem poluir o card)
    aiStudioRepository.updateRunStatus(created.run.id, {
      productionState: 'exported',
      lastCheckpointStep: 'exported_final',
      errorMessage: null,
    })
    sharedOperationalDiagnostics.recordFailure({
      runId: created.run.id,
      projectId: created.run.projectId,
      projectName: 'Clipe Ocorrências Limpas',
      stage: 'performances',
      errorCode: 'BUDGET_LIMIT_REACHED',
      errorMessage: 'BUDGET_LIMIT_REACHED: Histórico de limite anterior já resolvido.',
    })

    const hubAfterCostResolved = orchestrator.listHubData(owner).runs[0]!
    expect(hubAfterCostResolved.occurrences?.hasActiveCostGuard).toBe(false)
    expect(hubAfterCostResolved.occurrences?.actionRequiredCount).toBe(0)
    expect(hubAfterCostResolved.occurrences?.resolvedCount).toBe(2)
    expect(hubAfterCostResolved.occurrences?.totalCount).toBe(2)
  })

  it('Ordenação estável da Central de Produções: sempre por createdAt (mais antigo -> mais novo), imune a atividade/falha/pausa/navegação, novos ao final e persistente após reinício', async () => {
    const owner = 'user-stable-hub-order'
    const orchestrator = new AiStudioProductionOrchestrator({
      executor: new AtlasToolsExecutor(),
    })

    const r1 = await orchestrator.createProductionRun({ ownerUserId: owner, projectName: 'Projeto 01 — Primeiro' })
    const r2 = await orchestrator.createProductionRun({ ownerUserId: owner, projectName: 'Projeto 02 — Segundo' })
    const r3 = await orchestrator.createProductionRun({ ownerUserId: owner, projectName: 'Projeto 03 — Terceiro' })

    // Garantir timestamps created_at distintos e estritamente crescentes no SQLite
    activeDb!.prepare('UPDATE ai_studio_runs SET created_at = ?, updated_at = ? WHERE id = ?').run(
      '2026-12-01T10:00:00.000Z',
      '2026-12-01T10:00:00.000Z',
      r1.run.id,
    )
    activeDb!.prepare('UPDATE ai_studio_runs SET created_at = ?, updated_at = ? WHERE id = ?').run(
      '2026-12-01T11:00:00.000Z',
      '2026-12-01T11:00:00.000Z',
      r2.run.id,
    )
    activeDb!.prepare('UPDATE ai_studio_runs SET created_at = ?, updated_at = ? WHERE id = ?').run(
      '2026-12-01T12:00:00.000Z',
      '2026-12-01T12:00:00.000Z',
      r3.run.id,
    )

    expect(orchestrator.listHubData(owner).runs.map((r) => r.run.id)).toEqual([
      r1.run.id,
      r2.run.id,
      r3.run.id,
    ])

    // 1. Projeto 01 conclui tarefa, gera imagem e avança progresso (updatedAt fica MUITO mais recente que r2 e r3)
    aiStudioRepository.updateRunStatus(r1.run.id, {
      status: 'producing',
      productionState: 'generating',
      lastCheckpointStep: 'frame_generated_01',
    })
    activeDb!.prepare('UPDATE ai_studio_runs SET updated_at = ? WHERE id = ?').run(
      '2026-12-01T20:00:00.000Z',
      r1.run.id,
    )
    expect(orchestrator.listHubData(owner).runs.map((r) => r.run.id)).toEqual([
      r1.run.id,
      r2.run.id,
      r3.run.id,
    ])

    // 2. Projeto 02 sofre falha e recebe diagnóstico
    aiStudioRepository.updateRunStatus(r2.run.id, {
      status: 'recoverable_error',
      productionState: 'failed',
      errorMessage: 'FLOW_SESSION_BUSY',
    })
    activeDb!.prepare('UPDATE ai_studio_runs SET updated_at = ? WHERE id = ?').run(
      '2026-12-01T21:00:00.000Z',
      r2.run.id,
    )
    expect(orchestrator.listHubData(owner).runs.map((r) => r.run.id)).toEqual([
      r1.run.id,
      r2.run.id,
      r3.run.id,
    ])

    // 3. Projeto 01 é pausado e retomado
    orchestrator.pauseRun(r1.run.id, owner)
    expect(orchestrator.listHubData(owner).runs.map((r) => r.run.id)).toEqual([
      r1.run.id,
      r2.run.id,
      r3.run.id,
    ])
    orchestrator.resumeRun(r1.run.id, owner)
    expect(orchestrator.listHubData(owner).runs.map((r) => r.run.id)).toEqual([
      r1.run.id,
      r2.run.id,
      r3.run.id,
    ])

    // 4. Usuário entra e sai do Projeto 02
    orchestrator.getWorkspaceSnapshot(r2.run.id, owner)
    expect(orchestrator.listHubData(owner).runs.map((r) => r.run.id)).toEqual([
      r1.run.id,
      r2.run.id,
      r3.run.id,
    ])

    // 5. Novo projeto (Projeto 04) é criado -> aparece ao FINAL da lista
    const r4 = await orchestrator.createProductionRun({ ownerUserId: owner, projectName: 'Projeto 04 — Novo' })
    activeDb!.prepare('UPDATE ai_studio_runs SET created_at = ?, updated_at = ? WHERE id = ?').run(
      '2026-12-01T13:00:00.000Z',
      '2026-12-01T13:00:00.000Z',
      r4.run.id,
    )
    expect(orchestrator.listHubData(owner).runs.map((r) => r.run.id)).toEqual([
      r1.run.id,
      r2.run.id,
      r3.run.id,
      r4.run.id,
    ])

    // 6. Simula reinício do Atlas Studio (nova instância do orquestrador) -> mesma ordem preservada
    const restartedOrchestrator = new AiStudioProductionOrchestrator({
      executor: new AtlasToolsExecutor(),
    })
    expect(restartedOrchestrator.listHubData(owner).runs.map((r) => r.run.id)).toEqual([
      r1.run.id,
      r2.run.id,
      r3.run.id,
      r4.run.id,
    ])
  })

  it('Finalização manual (finalizeRun) marca produção como 100%, zera pendências, limpa bloqueios e permite reabrir com reopenRun', async () => {
    const owner = 'user-manual-finalize'
    const orchestrator = new AiStudioProductionOrchestrator({
      executor: new AtlasToolsExecutor(),
    })

    const created = await orchestrator.createProductionRun({
      ownerUserId: owner,
      projectName: 'A Morte Perdeu o Trono',
    })
    aiStudioRepository.updateRunStatus(created.run.id, {
      productionState: 'ready_for_review',
      errorMessage: 'Alerta antigo de revisão',
    })

    const beforeHub = orchestrator.listHubData(owner).runs.find((r) => r.run.id === created.run.id)!
    expect(beforeHub.progress?.overallPercent).toBeLessThan(100)

    const finalizedSnap = orchestrator.finalizeRun(created.run.id, owner)
    expect(finalizedSnap.run.productionState).toBe('exported')
    expect(finalizedSnap.run.status).toBe('completed')
    expect(finalizedSnap.run.lastCheckpointStep).toBe('manually_finalized')
    expect(finalizedSnap.run.errorMessage).toBeNull()

    const afterHub = orchestrator.listHubData(owner).runs.find((r) => r.run.id === created.run.id)!
    expect(afterHub.run.productionState).toBe('exported')
    expect(afterHub.progress?.overallPercent).toBe(100)
    expect(afterHub.progress?.tasksPendingCount).toBe(0)
    expect(afterHub.progress?.nextStepLabel).toBe('Projeto finalizado (100%)')
    expect(afterHub.occurrences?.actionRequiredCount).toBe(0)

    const reopenedSnap = orchestrator.reopenRun(created.run.id, owner)
    expect(reopenedSnap.run.productionState).not.toBe('exported')
    expect(reopenedSnap.run.lastCheckpointStep).toBe('reopened_by_user')
  })

  it('Auto-cura limpa erro obsoleto de job em estado incerto já concluído e reconcilia automaticamente jobs ComfyUI interrompidos na reinicialização', async () => {
    const owner = 'user-self-heal'
    const orchestrator = new AiStudioProductionOrchestrator({
      executor: new AtlasToolsExecutor(),
    })

    const created = await orchestrator.createProductionRun({
      ownerUserId: owner,
      projectName: 'O Primeiro Choro do Rei',
    })
    const anchor = aiStudioRepository.ensureRunExecutionLedgerAnchor({
      ownerUserId: owner,
      projectId: created.run.projectId,
      runId: created.run.id,
    })

    // 1. Job V01 já foi concluído (committed), mas run.errorMessage ainda carregava erro obsoleto de estado incerto
    aiStudioRepository.reserveCostLedgerEntry({
      ownerUserId: owner,
      projectId: created.run.projectId,
      runId: created.run.id,
      approvalId: anchor.id,
      requestId: 'ui-lipsync-batch-1796268102822-V01',
      toolName: 'comfy_generate_lipsync',
      sceneNumber: 2,
      referenceId: 'V01',
      isMock: false,
      reservedCredits: 0,
      reservedUsd: 0.1,
      providerJobId: 'comfy-v01-done',
      initialStatus: 'committed',
    })
    // 2. Job V02 interrompido no boot (ATLAS_RESTART_IN_FLIGHT_JOB) sem execução ativa
    aiStudioRepository.reserveCostLedgerEntry({
      ownerUserId: owner,
      projectId: created.run.projectId,
      runId: created.run.id,
      approvalId: anchor.id,
      requestId: 'ui-lipsync-batch-1796268102822-V02',
      toolName: 'comfy_generate_lipsync',
      sceneNumber: 6,
      referenceId: 'V02',
      isMock: false,
      reservedCredits: 0,
      reservedUsd: 0.1,
      providerJobId: 'comfy-v02-interrupted',
      errorCode: 'ATLAS_RESTART_IN_FLIGHT_JOB',
      initialStatus: 'uncertain_needs_reconciliation',
    })
    aiStudioRepository.updateRunStatus(created.run.id, {
      status: 'producing',
      productionState: 'generating',
      lastCheckpointStep: 'executing_lipsync_batch_ltx-2.3-hq-a',
      errorMessage:
        'Existe job em estado incerto (ui-lipsync-batch-1796268102822-V01) aguardando reconciliação antes de qualquer reenvio.',
    })

    const snap = orchestrator.getWorkspaceSnapshot(created.run.id, owner)
    expect(snap.run.errorMessage).toBeNull()
    const v02Entry = aiStudioRepository.getCostLedgerByRequestId('ui-lipsync-batch-1796268102822-V02')
    expect(v02Entry?.status).toBe('released')
    expect(v02Entry?.actualUsd).toBe(0)
  })

  it('reserveCostLedgerEntry é idempotente em retentativas (reserved, released e committed) sem jamais estourar UNIQUE constraint', async () => {
    const owner = 'user-ledger-idempotent'
    const orchestrator = new AiStudioProductionOrchestrator({ executor: new AtlasToolsExecutor() })
    const created = await orchestrator.createProductionRun({
      ownerUserId: owner,
      projectName: 'Clipe Ledger Resiliente',
      projectFolderPath: path.join(tempRoot, 'proj-ledger'),
    })

    const reqId = 'ui-lipsync_video-V13-1796261585973'
    const first = aiStudioRepository.reserveCostLedgerEntry({
      ownerUserId: owner,
      projectId: created.run.projectId,
      runId: created.run.id,
      requestId: reqId,
      toolName: 'comfy_generate_lipsync',
      sceneNumber: 7,
      referenceId: 'V13',
      comfyJobsCount: 1,
      isMock: false,
      reservedCredits: 0,
      reservedUsd: 0.25,
    })
    expect(first.requestId).toBe(reqId)

    // 1. Repetição enquanto ainda 'reserved' -> reutiliza sem erro
    const sameReserved = aiStudioRepository.reserveCostLedgerEntry({
      ownerUserId: owner,
      projectId: created.run.projectId,
      runId: created.run.id,
      requestId: reqId,
      toolName: 'comfy_generate_lipsync',
      sceneNumber: 7,
      referenceId: 'V13',
      comfyJobsCount: 1,
      isMock: false,
      reservedCredits: 0,
      reservedUsd: 0.25,
    })
    expect(sameReserved.id).toBe(first.id)

    // 2. Falha pré-envio ('released') -> reabre reserva no mesmo requestId sem erro
    aiStudioRepository.updateCostLedgerEntryStatus({
      requestId: reqId,
      status: 'released',
      actualCredits: 0,
      actualUsd: 0,
      errorCode: 'COMFY_LIPSYNC_FAILED',
    })
    const reopened = aiStudioRepository.reserveCostLedgerEntry({
      ownerUserId: owner,
      projectId: created.run.projectId,
      runId: created.run.id,
      requestId: reqId,
      toolName: 'comfy_generate_lipsync',
      sceneNumber: 7,
      referenceId: 'V13',
      comfyJobsCount: 1,
      isMock: false,
      reservedCredits: 0,
      reservedUsd: 0.25,
    })
    expect(reopened.requestId).toBe(reqId)
    expect(reopened.status).toBe('reserved')

    // 3. Tentativa anterior já 'committed' (ex.: boot RunPod US$ 0.0364) -> preserva registro histórico e cria novo sufixo
    aiStudioRepository.updateCostLedgerEntryStatus({
      requestId: reqId,
      status: 'committed',
      actualCredits: 0,
      actualUsd: 0.0364,
      errorCode: 'COMFY_LIPSYNC_FAILED',
    })
    const retryAfterCommitted = aiStudioRepository.reserveCostLedgerEntry({
      ownerUserId: owner,
      projectId: created.run.projectId,
      runId: created.run.id,
      requestId: reqId,
      toolName: 'comfy_generate_lipsync',
      sceneNumber: 7,
      referenceId: 'V13',
      comfyJobsCount: 1,
      isMock: false,
      reservedCredits: 0,
      reservedUsd: 0.25,
    })
    expect(retryAfterCommitted.status).toBe('reserved')
    expect(retryAfterCommitted.requestId).toContain(`${reqId}::retry::`)
    expect(aiStudioRepository.getCostLedgerByRequestId(reqId)?.status).toBe('committed')
    expect(aiStudioRepository.getCostLedgerByRequestId(reqId)?.actualUsd).toBe(0.0364)
  })

  it('auto-cura runs presas em erros transitórios/UNIQUE, resolve falhas de referências já aprovadas e nunca marca glitches transitórios como Atenção necessária', async () => {
    const owner = 'user-zero-attention'
    const orchestrator = new AiStudioProductionOrchestrator({ executor: new AtlasToolsExecutor() })
    const created = await orchestrator.createProductionRun({
      ownerUserId: owner,
      projectName: 'Clipe Sem Atenção Desnecessária',
      projectFolderPath: path.join(tempRoot, 'proj-clean'),
    })

    // 1. Classificador operacional + taxonomia Flow tratam todos os glitches reais observados como recuperáveis (sem intervenção humana)
    const transientSamples = [
      { code: 'FLOW_GENERATION_FAILED', msg: 'Internal error', stage: 'frames' as const },
      {
        code: 'FLOW_REMOTE_JOB_CONFIRMED_NOT_FOUND',
        msg: 'Confirmado inexistente no Google Flow (âncora B01_frame_v1.jpg). Reserva liberada com 0 créditos para reenvio seguro.',
        stage: 'broll' as const,
      },
      {
        code: 'COMFY_LIPSYNC_FAILED',
        msg: 'O ComfyUI respondeu 404 em /upload/image.',
        stage: 'performances' as const,
      },
      {
        code: 'COMFY_LIPSYNC_FAILED',
        msg: 'Nenhum Pod RunPod autorizado conseguiu preparar o workflow: Não há GPU livre na máquina física deste Pod (host sem capacidade).',
        stage: 'performances' as const,
      },
      {
        code: 'EXECUTION_ERROR',
        msg: 'UNIQUE constraint failed: ai_studio_cost_ledger.request_id',
        stage: 'performances' as const,
      },
      {
        code: 'FLOW_IMAGE_MODEL_UNAVAILABLE',
        msg: 'Opção não disponível no modelo/tela atual do Google Flow: Flow does not offer mode image with the current settings. Available: imageImage, videocamVideo.',
        stage: 'references' as const,
      },
      {
        code: 'FLOW_GENERATION_FAILED',
        msg: 'The Flow settings popover did not open.',
        stage: 'frames' as const,
      },
      {
        code: 'FLOW_POLL_TIMEOUT',
        msg: 'Tempo limite (15 min) atingido para V08 (20261203-012128024-b293). Job remoto preservado para reconciliação automática sem duplicação.',
        stage: 'frames' as const,
      },
    ]
    for (const sample of transientSamples) {
      const diag = classifyOperationalFailure({
        runId: created.run.id,
        stage: sample.stage,
        errorCode: sample.code,
        errorMessage: sample.msg,
      })
      expect(diag.recoverable).toBe(true)
      expect(diag.needsHumanIntervention).toBe(false)
    }

    // Glitches de UI option_not_available são provider_transient; modelo real indisponível segue model_unavailable
    expect(
      classifyFlowError({
        providerErrorCode: 'option_not_available',
        message: 'Flow does not offer outputs x1 with the current settings. Available: x1, x2, x3, x4.',
      }).category,
    ).toBe('provider_transient')
    expect(
      classifyFlowError({
        providerErrorCode: 'option_not_available',
        message: 'Flow does not offer model Imagen 99 with the current settings.',
      }).category,
    ).toBe('model_unavailable')

    // 2. Jobs falhos antigos de flow_generate_image em referências (sceneNumber=null, targetRefId='ref-microfone')
    // são reconhecidos como stage='references' e resolvidos quando todas as referências estão aprovadas
    aiStudioRepository.saveVisualDependencyGraph({
      ownerUserId: owner,
      projectId: created.run.projectId,
      runId: created.run.id,
      graph: {
        schemaVersion: '1.0',
        runId: created.run.id,
        projectId: created.run.projectId,
        nodes: {
          'ref-microfone': {
            id: 'ref-microfone',
            nodeKind: 'prop_reference',
            label: 'Microfone Vintage',
            category: 'prop',
            plannedPrompt: 'microfone vintage',
            dependsOn: [],
            status: 'approved',
            lockedForProduction: true,
            visuallyApprovedByHuman: true,
            lockedByHuman: true,
            updatedAt: new Date().toISOString(),
          } as never,
        },
      } as never,
    })

    const refFailJob = await defaultAiStudioAsyncJobManager.createOrResumeJob({
      requestId: 'req-ref-old-fail-1',
      ownerUserId: owner,
      projectId: created.run.projectId,
      runId: created.run.id,
      toolName: 'flow_generate_image',
      targetRefId: 'ref-microfone',
      sceneNumber: null,
      initialStageLabel: 'Gerando referência',
    })
    await defaultAiStudioAsyncJobManager.failJob({
      jobId: refFailJob.jobId,
      errorCode: 'FLOW_IMAGE_MODEL_UNAVAILABLE',
      errorMessage: 'Opção não disponível no modelo/tela atual do Google Flow: Flow does not offer ratio 1:1 with the current settings. Available: 16:9, 9:16, 4:3, 1:1, 3:4.',
    })

    // 3. Run presa em failed por colisão UNIQUE de ledger auto-cura ao listar o Hub
    aiStudioRepository.updateRunStatus(created.run.id, {
      status: 'recoverable_error',
      productionState: 'failed',
      errorMessage: '[EXECUTION_ERROR] UNIQUE constraint failed: ai_studio_cost_ledger.request_id',
    })

    const hub = orchestrator.listHubData(owner)
    const summary = hub.runs[0]!
    expect(summary.run.productionState).not.toBe('failed')
    expect(summary.run.errorMessage).toBeNull()
    expect(summary.occurrences?.actionRequiredCount).toBe(0)
    expect(summary.diagnostics?.every((d) => d.occurrenceStatus !== 'action_required')).toBe(true)
    expect(summary.diagnostics?.some((d) => d.stage === 'references' && d.occurrenceStatus === 'resolved')).toBe(true)
  })
})
