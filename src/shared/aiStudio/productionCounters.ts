/**
 * Fonte única de verdade para contadores, progresso real e estado operacional não-contraditório
 * entre Hub, Storyboard, Produção de Mídia, Controle de Qualidade e Editor (Seções 10 e 11).
 *
 * Garantias:
 * - Jamais declara edição em 100% enquanto existirem mídias provisórias, cenas reprovadas, placeholders ou lacunas.
 * - Jamais exibe simultaneamente "Recuperando automaticamente" e "Aguardando intervenção".
 * - Contadores de frames, vídeos, B-roll, performances e QC (nos 5 estados canônicos) idênticos em todos os módulos.
 */

import type { AiStudioSceneAssetRecord, AiStudioProductionState } from './types'
import {
  classifyPerformanceVideoQcState,
  classifySceneFrameQcState,
  resolveComplementaryLipSyncAssessment,
  type CanonicalQcState,
} from './qcClassification'
import type { LipSyncQcAssetRecord } from './lipSyncQc'
import type { ProgressiveAssemblySummary } from '../editor/progressiveEdit'

export interface CounterSceneInput {
  sceneNumber: number
  sceneKind: 'vocal_lipsync' | 'broll' | string
  requiresLipSync?: boolean
}

export interface CanonicalQcBreakdown {
  approved: number
  rejected: number
  inconclusive: number
  evaluatorTechnicalError: number
  notEvaluated: number
}

export interface CanonicalProductionCounters {
  totalScenes: number
  brollTotal: number
  performancesTotal: number
  vocalTotal: number
  instrumentalTotal: number
  /** Cenas com frame inicial efetivamente aprovado (e elegível para vídeo). */
  framesApproved: number
  /** Cenas cujo último frame está reprovado. */
  framesRejected: number
  /** Cenas com frame pendente de QC ou erro técnico do avaliador. */
  framesPendingOrNotEvaluated: number
  /** Cenas com vídeo B-roll definitivo aprovado. */
  brollApproved: number
  /** Cenas de performance com vídeo definitivo aprovado (exclui reprovados como V03/V07). */
  performancesApproved: number
  /** Total de vídeos definitivos aprovados (B-roll + Performance). */
  videosApproved: number
  /** Cenas representadas apenas por mídia provisória estática ou sem vídeo definitivo aprovado. */
  provisionalScenesCount: number
  /** Cenas cujo vídeo mais recente está reprovado e requer correção. */
  needsCorrectionScenesCount: number
  /** Contagem consolidada por estado canônico de QC (última versão por cena, nunca somando histórico duplicado). */
  frameQc: CanonicalQcBreakdown
  videoQc: CanonicalQcBreakdown
  vocalLipSyncQc: CanonicalQcBreakdown
  /** Progresso honesto da edição (0–100); NUNCA 100 enquanto houver provisórias, reprovadas ou lacunas. */
  editingProgressPercent: number
  editingReadyForFinalExport: boolean
  editingBlockReasons: string[]
  /** Progresso geral real da produção (0–100) consistente entre Hub e Workspace. */
  overallProgressPercent: number
}

function emptyBreakdown(): CanonicalQcBreakdown {
  return {
    approved: 0,
    rejected: 0,
    inconclusive: 0,
    evaluatorTechnicalError: 0,
    notEvaluated: 0,
  }
}

function bumpBreakdown(b: CanonicalQcBreakdown, state: CanonicalQcState): void {
  if (state === 'approved') b.approved += 1
  else if (state === 'rejected') b.rejected += 1
  else if (state === 'inconclusive') b.inconclusive += 1
  else if (state === 'evaluator_technical_error') b.evaluatorTechnicalError += 1
  else b.notEvaluated += 1
}

export function computeCanonicalProductionCounters(input: {
  scenes: CounterSceneInput[]
  assets: AiStudioSceneAssetRecord[]
  hasTrack?: boolean
  hasApprovedConcept?: boolean
  refsApproved?: number
  refsTotal?: number
  hasEditorProject?: boolean
  progressiveSummary?: ProgressiveAssemblySummary | null
  timelineGapCount?: number
  hasFinalExport?: boolean
  fileExists?: (filePath: string) => boolean
}): CanonicalProductionCounters {
  const scenes = input.scenes ?? []
  const fileExists = input.fileExists ?? (() => true)
  const totalScenes = scenes.length
  const brollScenes = scenes.filter((s) => s.sceneKind === 'broll')
  const perfScenes = scenes.filter((s) => s.sceneKind !== 'broll')
  const vocalScenes = perfScenes.filter((s) => s.requiresLipSync !== false)
  const instrumentalScenes = perfScenes.filter((s) => s.requiresLipSync === false)

  const bySceneRole = new Map<string, AiStudioSceneAssetRecord[]>()
  for (const a of input.assets ?? []) {
    if (a.assetRole !== 'frame_image' && a.assetRole !== 'broll_video' && a.assetRole !== 'lipsync_video') continue
    if (a.localPath && !fileExists(a.localPath)) continue
    const key = `${a.sceneNumber}:${a.assetRole}`
    const arr = bySceneRole.get(key) ?? []
    arr.push(a)
    bySceneRole.set(key, arr)
  }
  for (const arr of bySceneRole.values()) {
    arr.sort((a, b) => b.version - a.version || b.createdAt.localeCompare(a.createdAt))
  }

  let framesApproved = 0
  let framesRejected = 0
  let framesPendingOrNotEvaluated = 0
  let brollApproved = 0
  let performancesApproved = 0
  let provisionalScenesCount = 0
  let needsCorrectionScenesCount = 0

  const frameQc = emptyBreakdown()
  const videoQc = emptyBreakdown()
  const vocalLipSyncQc = emptyBreakdown()

  for (const sc of scenes) {
    const frames = bySceneRole.get(`${sc.sceneNumber}:frame_image`) ?? []
    // Se existir alguma versão aprovada válida no histórico (ex.: v1 aprovada antes de import manual pendente), ela conta!
    const approvedFrame =
      frames.find((f) => f.approvalStatus === 'approved' && classifySceneFrameQcState(f).state === 'approved') ??
      frames.find((f) => f.approvalStatus === 'approved' && f.lockedByHuman) ??
      null
    const effectiveFrame = approvedFrame ?? frames[0] ?? null
    const frameCls = classifySceneFrameQcState(effectiveFrame)
    bumpBreakdown(frameQc, frameCls.state)
    if (frameCls.state === 'approved') {
      framesApproved += 1
    } else if (frameCls.state === 'rejected') {
      framesRejected += 1
    } else {
      framesPendingOrNotEvaluated += 1
    }

    const videoRole = sc.sceneKind === 'broll' ? 'broll_video' : 'lipsync_video'
    const videos = bySceneRole.get(`${sc.sceneNumber}:${videoRole}`) ?? []
    const approvedVideo = videos.find((v) => v.approvalStatus === 'approved') ?? null
    const effectiveVideo = approvedVideo ?? videos[0] ?? null
    const videoCls = classifyPerformanceVideoQcState(effectiveVideo)
    bumpBreakdown(videoQc, videoCls.state)

    if (approvedVideo) {
      if (sc.sceneKind === 'broll') brollApproved += 1
      else performancesApproved += 1
    } else if (effectiveVideo && (videoCls.state === 'rejected' || effectiveVideo.approvalStatus === 'rejected')) {
      needsCorrectionScenesCount += 1
    } else {
      provisionalScenesCount += 1
    }

    if (sc.sceneKind !== 'broll' && sc.requiresLipSync !== false) {
      const qcObj = (effectiveVideo?.qcReport as Record<string, unknown> | null) ?? null
      const lsQc = (qcObj?.lipSyncQc ?? null) as LipSyncQcAssetRecord | null
      const pqc = (qcObj?.performanceQc ?? null) as Record<string, unknown> | null
      const comp = resolveComplementaryLipSyncAssessment({
        lipSyncQc: lsQc,
        performanceQc: pqc,
        modelUsed: effectiveVideo?.modelUsed ?? (typeof qcObj?.workflowPreset === 'string' ? qcObj.workflowPreset : null),
      })
      bumpBreakdown(vocalLipSyncQc, comp.canonicalState)
    }
  }

  const videosApproved = brollApproved + performancesApproved
  const summary = input.progressiveSummary ?? null
  const gapCount = Math.max(0, input.timelineGapCount ?? summary?.uncoveredGapCount ?? 0)
  const editingBlockReasons: string[] = []

  if (!input.hasEditorProject) {
    editingBlockReasons.push('Projeto de edição ainda não inicializado.')
  }
  if (totalScenes === 0) {
    editingBlockReasons.push('Storyboard ainda não possui cenas planejadas.')
  }
  const effectiveProvisional = Math.max(
    provisionalScenesCount,
    summary ? summary.provisionalFrameClipsCount + summary.placeholderClipsCount : 0,
  )
  const effectiveNeedsCorrection = Math.max(
    needsCorrectionScenesCount,
    summary?.needsCorrectionCount ?? 0,
  )
  if (effectiveProvisional > 0) {
    editingBlockReasons.push(`${effectiveProvisional} cena(s) ainda com mídia provisória ou aguardando vídeo definitivo.`)
  }
  if (effectiveNeedsCorrection > 0) {
    editingBlockReasons.push(`${effectiveNeedsCorrection} cena(s) com vídeo reprovado no QC necessitando correção.`)
  }
  if (gapCount > 0) {
    editingBlockReasons.push(`${gapCount} lacuna(s) visual(is) involuntária(s) detectada(s) na timeline.`)
  }

  const editingReadyForFinalExport =
    Boolean(input.hasEditorProject) &&
    totalScenes > 0 &&
    videosApproved === totalScenes &&
    effectiveProvisional === 0 &&
    effectiveNeedsCorrection === 0 &&
    gapCount === 0 &&
    (summary ? summary.readyForFinalExport : true)

  let editingProgressPercent = 0
  if (input.hasEditorProject && totalScenes > 0) {
    if (editingReadyForFinalExport) {
      editingProgressPercent = 100
    } else {
      // Progresso real da montagem baseado em vídeos definitivos aprovados + penalidade por lacunas (teto 95% enquanto incompleta)
      const videoRatio = videosApproved / totalScenes
      const provisionalCredit = Math.min(0.15, (framesApproved / totalScenes) * 0.15)
      const rawPct = Math.round((videoRatio * 0.85 + provisionalCredit) * 100)
      const gapPenalty = gapCount > 0 ? Math.min(10, gapCount * 5) : 0
      editingProgressPercent = Math.max(5, Math.min(95, rawPct - gapPenalty))
    }
  }

  // Progresso geral ponderado idêntico em Hub e Workspace (100% somente quando exportação final concluída)
  let overall = 0
  if (input.hasTrack) overall += 10
  if (input.hasApprovedConcept) overall += 10
  const refsTotal = input.refsTotal ?? 0
  const refsApproved = input.refsApproved ?? 0
  if (refsTotal > 0) overall += Math.round((Math.min(refsApproved, refsTotal) / refsTotal) * 20)
  if (totalScenes > 0) {
    overall += 10
    overall += Math.round((framesApproved / totalScenes) * 20)
    overall += Math.round((videosApproved / totalScenes) * 20)
  }
  if (input.hasFinalExport) overall += 10
  else if (input.hasEditorProject) overall += Math.round((editingProgressPercent / 100) * 5)
  const overallProgressPercent = Math.min(input.hasFinalExport ? 100 : 99, Math.max(0, overall))

  return {
    totalScenes,
    brollTotal: brollScenes.length,
    performancesTotal: perfScenes.length,
    vocalTotal: vocalScenes.length,
    instrumentalTotal: instrumentalScenes.length,
    framesApproved,
    framesRejected,
    framesPendingOrNotEvaluated,
    brollApproved,
    performancesApproved,
    videosApproved,
    provisionalScenesCount: effectiveProvisional,
    needsCorrectionScenesCount: effectiveNeedsCorrection,
    frameQc,
    videoQc,
    vocalLipSyncQc,
    editingProgressPercent,
    editingReadyForFinalExport,
    editingBlockReasons,
    overallProgressPercent,
  }
}

export type CanonicalRunOperationalPhase =
  | 'completed'
  | 'paused_by_user'
  | 'cancelled'
  | 'improving_image'
  | 'recovering_video'
  | 'validating_version'
  | 'waiting_gpu'
  | 'updating_timeline'
  | 'finalizing'
  | 'ready_for_review'
  | 'needs_human_intervention'
  | 'idle'

export interface CanonicalRunOperationalStatus {
  phase: CanonicalRunOperationalPhase
  label: string
  /** True quando há ação autônoma ativa ou agendada (mutuamente exclusivo com `needsHumanIntervention`). */
  isAutoRecovering: boolean
  /** True SOMENTE quando não existe estratégia segura e autorizada de recuperação automática. */
  needsHumanIntervention: boolean
  /** Motivo honesto quando `needsHumanIntervention === true`. */
  interventionReason: string | null
}

/**
 * Resolve o estado operacional único e não-contraditório da produção (Seção 11):
 * - Nunca marca `isAutoRecovering` e `needsHumanIntervention` como `true` simultaneamente.
 * - Mapeia estados honestos ("Aprimorando imagem automaticamente.", "Recuperando vídeo.",
 *   "Validando nova versão.", "Aguardando disponibilidade de GPU.", "Atualizando montagem.", "Finalizando produção.").
 */
export function resolveCanonicalRunOperationalStatus(input: {
  autonomyLevel: 'autonomous_bounded' | string
  productionState: AiStudioProductionState | string
  lastCheckpointStep?: string | null
  isUserPaused?: boolean
  isCancelled?: boolean
  hasActiveFrameRecovery?: boolean
  hasActiveVideoRecovery?: boolean
  hasActiveQcValidation?: boolean
  isWaitingGpuAvailability?: boolean
  isUpdatingTimeline?: boolean
  isFinalizing?: boolean
  hasScheduledAutoRetry?: boolean
  hasHardAuthOrBalanceBlocker?: boolean
  hardBlockerMessage?: string | null
  recoveryExhausted?: boolean
  recoveryExhaustedMessage?: string | null
  editingReadyForFinalExport?: boolean
  hasFinalExport?: boolean
}): CanonicalRunOperationalStatus {
  if (input.hasFinalExport || input.productionState === 'exported') {
    return {
      phase: 'completed',
      label: 'Produção concluída.',
      isAutoRecovering: false,
      needsHumanIntervention: false,
      interventionReason: null,
    }
  }
  if (input.isCancelled) {
    return {
      phase: 'cancelled',
      label: 'Produção cancelada pelo usuário.',
      isAutoRecovering: false,
      needsHumanIntervention: false,
      interventionReason: null,
    }
  }
  if (input.isUserPaused || input.lastCheckpointStep === 'paused_by_user' || input.productionState === 'paused') {
    return {
      phase: 'paused_by_user',
      label: 'Produção pausada pelo usuário.',
      isAutoRecovering: false,
      needsHumanIntervention: false,
      interventionReason: null,
    }
  }

  // Bloqueios reais intransponíveis pela IA (conta desconectada, saldo real esgotado, disco cheio)
  if (input.hasHardAuthOrBalanceBlocker) {
    return {
      phase: 'needs_human_intervention',
      label: 'Aguardando intervenção humana.',
      isAutoRecovering: false,
      needsHumanIntervention: true,
      interventionReason:
        input.hardBlockerMessage?.trim() ||
        'Ação manual necessária (autenticação, saldo real ou espaço em disco).',
    }
  }

  // Ações autônomas reais em execução ou agendadas (suprimem alertas contraditórios de intervenção)
  if (input.isFinalizing) {
    return {
      phase: 'finalizing',
      label: 'Finalizando produção.',
      isAutoRecovering: true,
      needsHumanIntervention: false,
      interventionReason: null,
    }
  }
  if (input.isUpdatingTimeline) {
    return {
      phase: 'updating_timeline',
      label: 'Atualizando montagem.',
      isAutoRecovering: true,
      needsHumanIntervention: false,
      interventionReason: null,
    }
  }
  if (input.isWaitingGpuAvailability) {
    return {
      phase: 'waiting_gpu',
      label: 'Aguardando disponibilidade de GPU.',
      isAutoRecovering: true,
      needsHumanIntervention: false,
      interventionReason: null,
    }
  }
  if (input.hasActiveQcValidation) {
    return {
      phase: 'validating_version',
      label: 'Validando nova versão.',
      isAutoRecovering: true,
      needsHumanIntervention: false,
      interventionReason: null,
    }
  }
  if (input.hasActiveVideoRecovery) {
    return {
      phase: 'recovering_video',
      label: 'Recuperando vídeo.',
      isAutoRecovering: true,
      needsHumanIntervention: false,
      interventionReason: null,
    }
  }
  if (input.hasActiveFrameRecovery || input.hasScheduledAutoRetry) {
    return {
      phase: 'improving_image',
      label: 'Aprimorando imagem automaticamente.',
      isAutoRecovering: true,
      needsHumanIntervention: false,
      interventionReason: null,
    }
  }

  if (input.recoveryExhausted) {
    return {
      phase: 'needs_human_intervention',
      label: 'Aguardando intervenção humana.',
      isAutoRecovering: false,
      needsHumanIntervention: true,
      interventionReason:
        input.recoveryExhaustedMessage?.trim() ||
        'Estratégias automáticas de recuperação foram esgotadas para uma ou mais cenas.',
    }
  }

  if (input.productionState === 'ready_for_review' && input.editingReadyForFinalExport) {
    return {
      phase: 'ready_for_review',
      label: 'Pronto para revisão no Editor.',
      isAutoRecovering: false,
      needsHumanIntervention: false,
      interventionReason: null,
    }
  }

  if (input.autonomyLevel !== 'autonomous_bounded' && input.productionState === 'quality_review') {
    return {
      phase: 'needs_human_intervention',
      label: 'Aguardando aprovação humana.',
      isAutoRecovering: false,
      needsHumanIntervention: true,
      interventionReason: 'Modo assistido aguardando revisão visual das mídias.',
    }
  }

  return {
    phase: 'idle',
    label: 'Em acompanhamento.',
    isAutoRecovering: false,
    needsHumanIntervention: false,
    interventionReason: null,
  }
}

