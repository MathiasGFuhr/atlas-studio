import type {
  AiStudioRun,
  AiStudioSceneAssetRecord,
  AiStudioStoryboardSceneRecord,
  CreativeConceptProposal,
} from '../../../shared/aiStudio/types'
import type {
  FinalExportQualityReport,
  PreviewTierClassification,
} from './finalExportQcService'
import { writeAtomicJsonArtifact } from './projectWorkspaceLayout'

export interface ProductionFinalReport {
  generatedAt: string
  runId: string
  projectId: string
  artistName: string
  songTitle: string
  masterDurationSec: number
  exportedDurationSec: number
  concept: {
    id: string | null
    title: string
    format: string
  }
  scenes: {
    total: number
    vocalPerformances: number
    instrumentalPerformances: number
    broll: number
  }
  modelsUsed: string[]
  workflowsUsed: string[]
  mediaTotals: {
    imagesGenerated: number
    videosGenerated: number
    regenerationsCount: number
  }
  timing: {
    totalProcessingWallSec: number
    measuredGpuMinutes: number
  }
  costs: {
    flowCreditsConsumed: number
    runpodUsdConsumed: number
  }
  previewClassification: PreviewTierClassification
  qcSummary: {
    technicalPassed: boolean
    artisticStatus: FinalExportQualityReport['artisticApproval']['status']
    lipSyncStatus: FinalExportQualityReport['lipSyncEvaluation']['status']
    approvedAssetsCount: number
    rejectedAssetsCount: number
    pendingAssetsCount: number
  }
  unassessedLimitations: string[]
  finalMp4: {
    outputPath: string
    relativePath: string
    sha256: string
    fileSizeBytes: number
    width: number
    height: number
    fps: number
  }
}

/**
 * Monta e persiste o Relatório Final de Produção (`09_Exportacao/PRODUCTION_FINAL_REPORT.json`)
 * exclusivamente a partir de dados reais persistidos (Seção 11 — jamais inventa custos ou métricas de QC).
 */
export function buildAndPersistProductionFinalReport(input: {
  rootDir: string
  run: AiStudioRun
  artistName: string
  songTitle: string
  masterDurationSec: number
  approvedConcept: CreativeConceptProposal | null
  scenes: AiStudioStoryboardSceneRecord[]
  allRunAssets: AiStudioSceneAssetRecord[]
  consumption: {
    flowCreditsConsumed: number
    imagesGeneratedCount: number
    videosGeneratedCount: number
    comfyJobsCount: number
    runpodUsdConsumed: number
  }
  previewClassification: PreviewTierClassification
  finalQc: FinalExportQualityReport
  outputPath: string
  relativePath: string
  sha256: string
  fileSizeBytes: number
}): { report: ProductionFinalReport; reportRelativePath: string } {
  const vocalPerformances = input.scenes.filter(
    (s) => s.attributes?.category === 'VOCAL_PERFORMANCE' || (s.requiresLipSync && s.sceneKind !== 'broll'),
  ).length
  const instrumentalPerformances = input.scenes.filter(
    (s) => s.attributes?.category === 'INSTRUMENTAL_PERFORMANCE',
  ).length
  const broll = input.scenes.filter(
    (s) => s.attributes?.category === 'NARRATIVE_BROLL' || s.sceneKind === 'broll',
  ).length

  const modelsSet = new Set<string>()
  if (input.run.imageModel?.trim()) modelsSet.add(input.run.imageModel.trim())
  if (input.run.brollModel?.trim()) modelsSet.add(input.run.brollModel.trim())
  for (const a of input.allRunAssets) {
    if (a.modelUsed?.trim()) modelsSet.add(a.modelUsed.trim())
  }

  const workflowsSet = new Set<string>()
  if (input.run.lipsyncWorkflowPreset?.trim()) workflowsSet.add(input.run.lipsyncWorkflowPreset.trim())
  for (const a of input.allRunAssets) {
    const qc = (a.qcReport ?? null) as Record<string, unknown> | null
    if (typeof qc?.workflowPreset === 'string' && qc.workflowPreset.trim()) {
      workflowsSet.add(qc.workflowPreset.trim())
    }
  }

  // Regenerações reais medidas: assets com version > 1 ou rejeitados
  const regenerationsCount = input.allRunAssets.filter(
    (a) => a.assetRole !== 'preview_export' && (a.version > 1 || a.approvalStatus === 'rejected'),
  ).length

  // Tempo total de GPU medido a partir dos metadados reais de jobs/assets (0 se nenhum render GPU ocorreu)
  let measuredGpuSec = 0
  for (const a of input.allRunAssets) {
    const qc = (a.qcReport ?? null) as Record<string, unknown> | null
    const gpuSec = Number(qc?.gpuRenderSec ?? qc?.renderDurationSec ?? 0)
    if (Number.isFinite(gpuSec) && gpuSec > 0) measuredGpuSec += gpuSec
  }

  const createdMs = Date.parse(input.run.createdAt)
  const totalProcessingWallSec = Number.isFinite(createdMs)
    ? Math.max(0, Math.round((Date.now() - createdMs) / 1000))
    : 0

  const nonExportAssets = input.allRunAssets.filter((a) => a.assetRole !== 'preview_export')
  const approvedAssetsCount = nonExportAssets.filter((a) => a.approvalStatus === 'approved').length
  const rejectedAssetsCount = nonExportAssets.filter((a) => a.approvalStatus === 'rejected').length
  const pendingAssetsCount = nonExportAssets.filter((a) => a.approvalStatus === 'pending').length

  const report: ProductionFinalReport = {
    generatedAt: new Date().toISOString(),
    runId: input.run.id,
    projectId: input.run.projectId,
    artistName: input.artistName || 'Artista não informado',
    songTitle: input.songTitle || input.run.projectId,
    masterDurationSec: Number(input.masterDurationSec.toFixed(3)),
    exportedDurationSec: Number(input.finalQc.probe.duration.toFixed(3)),
    concept: {
      id: input.approvedConcept?.id ?? input.run.approvedConceptId ?? null,
      title: input.approvedConcept?.title || 'Conceito não registrado',
      format: input.approvedConcept?.format || input.run.requestedFormat,
    },
    scenes: {
      total: input.scenes.length,
      vocalPerformances,
      instrumentalPerformances,
      broll,
    },
    modelsUsed: [...modelsSet],
    workflowsUsed: [...workflowsSet],
    mediaTotals: {
      imagesGenerated: input.consumption.imagesGeneratedCount,
      videosGenerated: input.consumption.videosGeneratedCount,
      regenerationsCount,
    },
    timing: {
      totalProcessingWallSec,
      measuredGpuMinutes: Number((measuredGpuSec / 60).toFixed(2)),
    },
    costs: {
      flowCreditsConsumed: input.consumption.flowCreditsConsumed,
      runpodUsdConsumed: input.consumption.runpodUsdConsumed,
    },
    previewClassification: input.previewClassification,
    qcSummary: {
      technicalPassed: input.finalQc.technicalApproval.passed,
      artisticStatus: input.finalQc.artisticApproval.status,
      lipSyncStatus: input.finalQc.lipSyncEvaluation.status,
      approvedAssetsCount,
      rejectedAssetsCount,
      pendingAssetsCount,
    },
    unassessedLimitations: [...input.finalQc.unassessedLimitations],
    finalMp4: {
      outputPath: input.outputPath,
      relativePath: input.relativePath,
      sha256: input.sha256,
      fileSizeBytes: input.fileSizeBytes,
      width: input.finalQc.probe.width,
      height: input.finalQc.probe.height,
      fps: input.finalQc.probe.fps,
    },
  }

  const persisted = writeAtomicJsonArtifact(
    input.rootDir,
    '09_Exportacao',
    'PRODUCTION_FINAL_REPORT.json',
    report,
  )

  return {
    report,
    reportRelativePath: persisted.relativePath,
  }
}
