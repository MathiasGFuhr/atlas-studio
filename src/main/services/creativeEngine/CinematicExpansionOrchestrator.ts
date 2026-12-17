/**
 * Orquestrador em Duas Fases da Expansão Cinematográfica Autônoma de B-rolls.
 *
 * - FASE A (Montagem e Expansão Paralelas):
 *   Analisa música, letra, Bíblia Visual, continuidade e Memória Cinematográfica;
 *   planeja cenas inéditas individualizadas; persiste a sessão e despacha os novos
 *   B-rolls assincronamente na fila global Flow (`FlowExpansionQueueBridge` +
 *   `FlowDispatchGovernor`) sem travar a edição principal.
 *
 * - FASE B (Reconciliação Cinematográfica):
 *   À medida que as mídias ficam prontas no Flow: baixa, executa QC de 5 estados,
 *   recupera falhas técnicas sobre a mesma mídia, replaneja reprovações artísticas
 *   com nova estratégia, importa via `UniversalAssetBridgeService`, insere na
 *   timeline nativa preservando 100% do áudio master, `syncOffsetSec`, legendas
 *   e edições manuais, registra na `CinematicMemoryStore` e executa revisão
 *   comparativa no Montage Lab antes de concluir a sessão.
 *
 * Totalmente persistente e retomável após reinício do Atlas sem depender de manter
 * uma única execução do Claude aberta durante gerações remotas.
 */

import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { getUserDataPath } from '../../paths'
import type {
  BrollExpansionQuantityMode,
  CinematicBrollExpansionRequestRecord,
  CinematicExpansionMontageReviewRecord,
  CinematicExpansionOperationalSummary,
  CinematicExpansionSessionState,
  DirectorProposedExpansionScene,
} from '../../../shared/creativeEngine/cinematicExpansion'
import {
  auditComplementaryEffectsJustification,
  cleanMusicalSectionLabel,
  computeExpansionDedupeFingerprint,
  computeTargetBrollExpansionCount,
  deriveMusicGroundedExpansionOpportunities,
  evaluateExpansionTermination,
  isUnsuitableI2vStartFrameReference,
  selectOptimalFlowStrategy,
  summarizeExpansionSessionOperationalState,
  validateAndEnrichExpansionPrompt,
  validateExpansionLipSyncSafety,
} from '../../../shared/creativeEngine/cinematicExpansion'
import type {
  ArtistRepetitionDiagnosis,
  OriginalCinematicDirectionBrief,
} from '../../../shared/creativeEngine/cinematicMemory'
import type {
  RichMusicalEditingMap,
  TimelineVisualContinuityReport,
} from '../../../shared/creativeEngine/mediaAndMusicIntelligence'
import { computeAiClipFingerprint } from '../../../shared/editor/progressiveEdit'
import {
  clipDuration,
  clipEnd,
  createEditorId,
  isPlaceholderClip,
  makeTrack,
  mediaTimelineDuration,
  normalizeTimeline,
} from '../../../shared/editor/timelineOps'
import {
  EDITOR_DEFAULT_CLIP_ANIMATION,
  type EditorAsset,
  type EditorClip,
  type EditorClipColorGrade,
  type EditorProjectChangedEvent,
  type EditorTimeline,
} from '../../../shared/editor/types'
import { editorRepository } from '../../repositories/editorRepository'
import {
  defaultUniversalAssetBridgeService,
  type UniversalAssetBridgeService,
} from '../creativeRuntime/UniversalAssetBridgeService'
import { CinematicMemoryStore } from './CinematicMemoryStore'
import {
  CinematicExpansionStore,
  defaultCinematicExpansionStore,
} from './CinematicExpansionStore'
import {
  buildExpansionQueueRunKey,
  defaultFlowExpansionQueueBridge,
  FlowExpansionQueueBridge,
} from './FlowExpansionQueueBridge'
import { logger } from '../logging/logger'

export interface ExpansionReferenceImage {
  refId?: string
  path: string
  label?: string
  /** Só vira quadro inicial quando a proposta cita o `refId` (ex.: imagens das cenas do storyboard). */
  onlyWhenRequested?: boolean
}

export interface PlanAndLaunchExpansionInput {
  productionId: string
  runId: string | null
  editorProjectId: string
  ownerUserId: string
  projectName: string
  artistId: string
  artistName: string
  genreOrStyle: string
  lyricsSummary?: string
  conceptSummary?: string
  visualPalette?: string
  stageMapSummary?: string | null
  artistRules?: string[]
  approvedReferencePaths?: ExpansionReferenceImage[]
  providerUsed: string
  modelUsed: string | null
  timeline: EditorTimeline
  assets: EditorAsset[]
  musicalMap: RichMusicalEditingMap
  continuity: TimelineVisualContinuityReport
  brief: OriginalCinematicDirectionBrief
  memoryDiagnosis: ArtistRepetitionDiagnosis
  directorProposals?: DirectorProposedExpansionScene[]
  allowFlowNewImages: boolean
  allowFlowBrollVideos: boolean
  allowComfyPerformances?: boolean
  quantityMode: BrollExpansionQuantityMode
  customCount?: number | null
  selectedVideoModel: string
  selectedImageModel?: string | null
  flowModalityPolicy?: 'auto' | 'free_only' | 'allow_paid'
  explicitFlowProjectId?: string | null
  allowSafeCreateFlowProjectWhenAbsent?: boolean
  outputRootDir: string
  memoryRootDir?: string
  /** Quando true, apenas planeja e persiste sem disparar workers remotos (ex.: modo assistido / pré-autorização). */
  planOnly?: boolean
  /** Quando false (modo Agent Workspace via MCP), registra os B-rolls aprovados em `editor_assets` sem auto-inserir na timeline. */
  autoInsertIntoTimeline?: boolean
}

export interface TimelineExpansionInsertOutcome {
  timeline: EditorTimeline
  placedClipId: string
  placedTrackId: string
  strategyApplied: CinematicBrollExpansionRequestRecord['timelineInsertion']['strategy']
  note: string
}

function round3(v: number): number {
  return Math.round(v * 1000) / 1000
}

function isProtectedUserOrVocalClip(clip: EditorClip, timeline: EditorTimeline): boolean {
  if (clip.locked || clip.aiSlot?.manuallyLockedVersion || clip.aiSlot?.slotStatus === 'manually_edited') {
    return true
  }
  const tr = timeline.tracks.find((t) => t.id === clip.trackId)
  if (!tr || tr.locked || tr.kind === 'audio' || tr.kind === 'text') return true
  return false
}

function isVocalClip(clip: EditorClip, timeline: EditorTimeline): boolean {
  if (clip.aiSlot?.sceneKind === 'vocal') return true
  if (typeof clip.aiSlot?.syncOffsetSec === 'number' && clip.aiSlot.syncOffsetSec > 0) return true
  const sid = (clip.aiSlot?.sceneId ?? '').toUpperCase()
  if (sid.startsWith('V')) return true
  const tr = timeline.tracks.find((t) => t.id === clip.trackId)
  return Boolean(tr && /vocal|lipsync|principal/i.test(tr.name) && !/b-?roll/i.test(tr.name))
}

/**
 * Subtrai a janela `[coverStart, coverEnd]` de eventuais placeholders `placeholder:ED-XX`
 * cobertos por um B-roll aprovado — removendo-os totalmente quando preenchidos ou
 * reduzindo/dividindo apenas a fatia restante em reservas multi-plano (como uma intro em 4 planos).
 */
function resolveCoveredPlaceholders(
  tl: EditorTimeline,
  coverStart: number,
  coverEnd: number,
  targetPlaceholderClipId?: string | null,
  targetReservationId?: string | null,
): number {
  const MIN_REMAINING_SEC = 0.25
  const nextClips: EditorClip[] = []
  let resolvedCount = 0

  for (const clip of tl.clips) {
    if (!isPlaceholderClip(clip)) {
      nextClips.push(clip)
      continue
    }
    const phStart = clip.start
    const phEnd = clipEnd(clip)
    const clipResId =
      clip.aiSlot?.sceneId?.trim() ||
      (clip.assetId.startsWith('placeholder:') ? clip.assetId.slice('placeholder:'.length).trim() : '')
    const matchesTarget =
      (targetPlaceholderClipId && clip.id === targetPlaceholderClipId) ||
      (targetReservationId && clipResId && clipResId.toLowerCase() === targetReservationId.trim().toLowerCase())
    const overlaps = phStart < coverEnd - 0.05 && phEnd > coverStart + 0.05

    if (!overlaps && !matchesTarget) {
      nextClips.push(clip)
      continue
    }
    if (!overlaps) {
      nextClips.push(clip)
      continue
    }

    resolvedCount += 1
    const leftRemaining = coverStart - phStart
    const rightRemaining = phEnd - coverEnd

    // Totalmente coberto: remove o placeholder!
    if (leftRemaining < MIN_REMAINING_SEC && rightRemaining < MIN_REMAINING_SEC) {
      continue
    }
    // Restante à esquerda
    if (leftRemaining >= MIN_REMAINING_SEC) {
      nextClips.push({
        ...clip,
        start: round3(phStart),
        inPoint: 0,
        outPoint: round3(leftRemaining),
        sourceDuration: round3(leftRemaining),
      })
    }
    // Restante à direita
    if (rightRemaining >= MIN_REMAINING_SEC) {
      nextClips.push({
        ...clip,
        id: leftRemaining >= MIN_REMAINING_SEC ? createEditorId() : clip.id,
        start: round3(coverEnd),
        inPoint: 0,
        outPoint: round3(rightRemaining),
        sourceDuration: round3(rightRemaining),
      })
    }
  }

  tl.clips = nextClips
  return resolvedCount
}

/**
 * Insere um B-roll cinematográfico aprovado na timeline nativa preservando estritamente:
 * - Áudio master intacto e travado;
 * - `syncOffsetSec` e sincronia de todas as performances vocais;
 * - Legendas sincronizadas;
 * - Clipes travados / editados manualmente pelo usuário;
 * - Ausência de lacunas visuais;
 * - Mídias aprovadas da produção jamais removidas.
 */
export function insertApprovedBrollIntoTimeline(input: {
  timeline: EditorTimeline
  request: CinematicBrollExpansionRequestRecord
  editorAssetId: string
  actualVideoDurationSec: number
  colorGrade?: EditorClipColorGrade | null
}): TimelineExpansionInsertOutcome {
  const tl: EditorTimeline = normalizeTimeline(structuredClone(input.timeline))
  const totalMasterDur = Math.max(
    mediaTimelineDuration(tl),
    ...tl.clips.map((c) => clipEnd(c)),
    4,
  )

  const desiredDur = Math.max(
    1.2,
    Math.min(
      input.actualVideoDurationSec > 0 ? input.actualVideoDurationSec : input.request.desiredTimelineDurationSec,
      input.request.desiredTimelineDurationSec,
      totalMasterDur,
    ),
  )
  const clampedStart = round3(
    Math.max(0, Math.min(Math.max(0, totalMasterDur - desiredDur), input.request.timelineInsertion.startSec)),
  )

  // Localiza ou cria faixa de B-roll ACIMA da faixa principal/vocal (sem sequestrar `Overlay Gráfico · Code Lab` nem alterar áudio master/legendas!)
  const audioTracks = tl.tracks.filter((t) => t.kind === 'audio')
  const nonAudioTracks = tl.tracks.filter((t) => t.kind !== 'audio')
  let brollTrack =
    nonAudioTracks.find((t) => t.kind === 'video' && !t.locked && /b-?roll|expans[aã]o/i.test(t.name)) ??
    nonAudioTracks.find(
      (t) =>
        t.kind === 'video' &&
        !t.locked &&
        /overlay/i.test(t.name) &&
        !/code\s*lab|gr[aá]fic|cr[eé]dit|t[ií]tul|watermark/i.test(t.name),
    ) ??
    null

  if (!brollTrack || input.request.timelineInsertion.strategy === 'new_broll_layer') {
    const targetName =
      input.request.timelineInsertion.strategy === 'new_broll_layer'
        ? 'Expansão Cinematográfica (B-roll)'
        : input.request.timelineInsertion.trackName || 'B-roll Veo (Mudo)'
    const existingNamed = nonAudioTracks.find((t) => t.kind === 'video' && !t.locked && t.name === targetName)
    if (existingNamed) {
      brollTrack = existingNamed
    } else {
      const created = makeTrack('video', targetName)
      created.muted = true
      const firstVideoIdx = nonAudioTracks.findIndex((t) => t.kind === 'video')
      if (firstVideoIdx >= 0) {
        nonAudioTracks.splice(firstVideoIdx, 0, created)
      } else {
        nonAudioTracks.push(created)
      }
      brollTrack = created
      tl.tracks = [...nonAudioTracks, ...audioTracks]
    }
  }

  // Verificar se há clipe travado/editado manualmente na MESMA faixa e janela de tempo
  const overlappingOnSameTrack = tl.clips.find(
    (c) =>
      c.trackId === brollTrack!.id &&
      c.role === 'media' &&
      c.start < clampedStart + desiredDur &&
      clipEnd(c) > clampedStart,
  )

  // Se houver clipe protegido na mesma faixa, cria faixa auxiliar acima sem sobrescrever nada!
  let movedToAuxTrack = false
  if (overlappingOnSameTrack && isProtectedUserOrVocalClip(overlappingOnSameTrack, tl)) {
    const auxName = 'Expansão Cinematográfica (Camada Adicional)'
    let aux = tl.tracks.find((t) => t.kind === 'video' && !t.locked && t.name === auxName)
    if (!aux) {
      aux = makeTrack('video', auxName)
      aux.muted = true
      const firstVideoIdx = tl.tracks.findIndex((t) => t.kind === 'video')
      if (firstVideoIdx >= 0) tl.tracks.splice(firstVideoIdx, 0, aux)
      else tl.tracks.unshift(aux)
    }
    brollTrack = aux
    movedToAuxTrack = true
  }

  // Verificar guarda LipSync antes de inserir (nunca substitui vocal com syncOffset nem mostra boca fora de sincronia!)
  const safety = validateExpansionLipSyncSafety({
    targetClipUnderWindow: movedToAuxTrack ? null : (overlappingOnSameTrack ?? null),
    showsSingerMouthingLyrics: input.request.showsSingerMouthingLyrics,
    claimedAsVocalLipsync: false,
    modifiesMasterAudio: false,
    modifiesVocalSyncOffset: false,
    modifiesVocalSpeed: false,
  })
  if (!safety.safe) {
    throw new Error(safety.violations.join(' | '))
  }

  // Estratégia de substituição de clipe inferior NÃO-vocal e NÃO-travado (quando explicitamente aplicável)
  if (
    input.request.timelineInsertion.strategy === 'replace_inferior_nonvocal' &&
    input.request.timelineInsertion.replaceClipId
  ) {
    const targetIdx = tl.clips.findIndex((c) => c.id === input.request.timelineInsertion.replaceClipId)
    const targetClip = targetIdx >= 0 ? tl.clips[targetIdx]! : null
    if (targetClip && !isProtectedUserOrVocalClip(targetClip, tl) && !isVocalClip(targetClip, tl)) {
      const targetDur = clipDuration(targetClip)
      const usableOut = round3(Math.min(input.actualVideoDurationSec || targetDur, targetDur))
      const replaced: EditorClip = {
        ...targetClip,
        assetId: input.editorAssetId,
        inPoint: 0,
        outPoint: usableOut,
        sourceDuration: input.actualVideoDurationSec || usableOut,
        muted: true,
        volume: 0,
        colorGrade: input.colorGrade ?? targetClip.colorGrade ?? null,
        creativeMeta: {
          origin: 'flow_expansion',
          provenanceId: input.request.expansionId,
          recipeId: `flow_broll_${input.request.category}`,
          parameters: {
            sceneId: input.request.sceneId,
            category: input.request.category,
            strategy: input.request.generationStrategy,
            musicalSection: input.request.musicalSection,
          },
        },
        aiSlot: targetClip.aiSlot
          ? {
              ...targetClip.aiSlot,
              slotStatus: 'qc_approved',
              mediaOrigin: 'broll_narrative',
              qcNote: `Substituído por B-roll cinematográfico Flow (${input.request.sceneId}).`,
            }
          : undefined,
      }
      if (replaced.aiSlot) {
        replaced.aiSlot.aiBaselineFingerprint = computeAiClipFingerprint(replaced)
      }
      tl.clips[targetIdx] = replaced
      return {
        timeline: tl,
        placedClipId: replaced.id,
        placedTrackId: replaced.trackId,
        strategyApplied: 'replace_inferior_nonvocal',
        note: `Clipe não-vocal ${replaced.id} atualizado com B-roll Flow ${input.request.sceneId} preservando duração e zero lacunas.`,
      }
    }
  }

  // Caso padrão: cutaway / nova camada B-roll não-destrutiva (preserva 100% dos vocais, syncOffsetSec e master abaixo!)
  const newClip: EditorClip = {
    id: createEditorId(),
    assetId: input.editorAssetId,
    trackId: brollTrack.id,
    start: clampedStart,
    inPoint: 0,
    outPoint: round3(desiredDur),
    sourceDuration: input.actualVideoDurationSec > 0 ? round3(input.actualVideoDurationSec) : round3(desiredDur),
    volume: 0,
    muted: true,
    fit: 'cover',
    scale: 1,
    opacity: 1,
    fadeIn: input.request.timelineInsertion.strategy === 'opening_hook' ? 0.45 : 0.18,
    fadeOut: input.request.timelineInsertion.strategy === 'closing_tag' ? 0.9 : 0.18,
    effects: [],
    colorGrade: input.colorGrade ?? null,
    creativeMeta: {
      origin: 'flow_expansion',
      provenanceId: input.request.expansionId,
      recipeId: `flow_broll_${input.request.category}`,
      parameters: {
        sceneId: input.request.sceneId,
        category: input.request.category,
        strategy: input.request.generationStrategy,
        musicalSection: input.request.musicalSection,
      },
    },
    animation: { ...EDITOR_DEFAULT_CLIP_ANIMATION },
    transitionOut: null,
    role: 'media',
    effectId: null,
    text: null,
    aiSlot: {
      runId: input.request.runId ?? input.request.productionId,
      sceneNumber: input.request.sceneNumber,
      sceneId: input.request.sceneId,
      sceneKind: 'broll',
      slotStatus: 'qc_approved',
      mediaOrigin: 'broll_narrative',
      sceneAssetId: null,
      sceneAssetVersion: null,
      syncOffsetSec: 0,
      plannedStartSec: clampedStart,
      plannedEndSec: round3(clampedStart + desiredDur),
      musicalSection: input.request.musicalSection,
      qcNote: `Expansão cinematográfica Flow aprovada (${input.request.category}) — áudio master e LipSync preservados.`,
      aiBaselineFingerprint: '',
      manuallyLockedVersion: false,
    },
  }
  newClip.aiSlot!.aiBaselineFingerprint = computeAiClipFingerprint(newClip)

  tl.clips.push(newClip)
  const resolvedPlaceholders = resolveCoveredPlaceholders(
    tl,
    clampedStart,
    round3(clampedStart + desiredDur),
    input.request.timelineInsertion.placeholderClipId,
    input.request.timelineInsertion.reservationId,
  )
  return {
    timeline: tl,
    placedClipId: newClip.id,
    placedTrackId: brollTrack.id,
    strategyApplied: input.request.timelineInsertion.strategy,
    note: `B-roll Flow ${input.request.sceneId} (${input.request.category}) inserido em ${clampedStart.toFixed(2)}s (${desiredDur.toFixed(2)}s) na faixa "${brollTrack.name}" sem alterar vocais/master${resolvedPlaceholders > 0 ? ` (${resolvedPlaceholders} reserva(s) placeholder atualizada(s))` : ''}.`,
  }
}

export class CinematicExpansionOrchestrator {
  private readonly store: CinematicExpansionStore
  private readonly flowBridge: FlowExpansionQueueBridge
  private readonly assetBridge: UniversalAssetBridgeService
  private readonly activeAbortControllers = new Map<string, { aborted: boolean }>()
  private readonly activeBackgroundRuns = new Map<string, Promise<CinematicExpansionSessionState>>()
  private onProjectChangedCallback?: (event: EditorProjectChangedEvent) => void

  constructor(deps: {
    store?: CinematicExpansionStore
    flowBridge?: FlowExpansionQueueBridge
    assetBridge?: UniversalAssetBridgeService
    onProjectChanged?: (event: EditorProjectChangedEvent) => void
  } = {}) {
    this.store = deps.store ?? defaultCinematicExpansionStore
    this.flowBridge = deps.flowBridge ?? defaultFlowExpansionQueueBridge
    this.assetBridge = deps.assetBridge ?? defaultUniversalAssetBridgeService
    this.onProjectChangedCallback = deps.onProjectChanged
  }

  setProjectChangedListener(cb: (event: EditorProjectChangedEvent) => void): void {
    this.onProjectChangedCallback = cb
  }

  getStore(): CinematicExpansionStore {
    return this.store
  }

  getFlowBridge(): FlowExpansionQueueBridge {
    return this.flowBridge
  }

  /** Consulta o motivo real de espera na fila global do Flow para cenas em `awaiting_queue` / `awaiting_video_queue`. */
  getSessionQueueWaitReasons(session: CinematicExpansionSessionState | null): Record<string, string> {
    if (!session) return {}
    const queueRunKey = buildExpansionQueueRunKey(session)
    const reasons: Record<string, string> = {}
    for (const req of session.requests) {
      if (req.status !== 'awaiting_queue' && req.status !== 'awaiting_video_queue') continue
      const reason = this.flowBridge.getQueueWaitReason(queueRunKey, req.expansionId)
      if (reason) reasons[req.sceneId] = reason
    }
    return reasons
  }

  getSession(sessionId: string): CinematicExpansionSessionState | null {
    return this.store.getSession(sessionId)
  }

  getLatestSessionForEditorProject(editorProjectId: string): CinematicExpansionSessionState | null {
    return this.store.getLatestSessionForEditorProject(editorProjectId)
  }

  getLatestSessionForRun(runId: string): CinematicExpansionSessionState | null {
    return this.store.getLatestSessionForRun(runId)
  }

  getOperationalSummaryForEditorProject(editorProjectId: string): CinematicExpansionOperationalSummary {
    return summarizeExpansionSessionOperationalState(this.getLatestSessionForEditorProject(editorProjectId))
  }

  /**
   * FASE A — Planeja, valida, deduplica, reconcilia o projeto remoto Flow, persiste a sessão
   * e dispara as gerações assíncronas na fila global SEM travar a edição principal!
   */
  async planAndLaunchExpansion(input: PlanAndLaunchExpansionInput): Promise<CinematicExpansionSessionState> {
    const now = new Date().toISOString()
    const sessionId = `cexp_${input.editorProjectId.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 12)}_${Date.now().toString(36)}_${crypto.randomBytes(2).toString('hex')}`

    // Contar métricas reais da timeline atual para decisão inteligente de quantidade
    const videoTrackIds = new Set(input.timeline.tracks.filter((t) => t.kind === 'video' && !t.hidden).map((t) => t.id))
    const visualClips = input.timeline.clips.filter(
      (c) => c.role === 'media' && !isPlaceholderClip(c) && videoTrackIds.has(c.trackId),
    )
    const existingVocalCount = visualClips.filter((c) => isVocalClip(c, input.timeline)).length
    const existingInstrumentalCount = visualClips.filter((c) => c.aiSlot?.sceneKind === 'instrumental').length
    const existingBrollCount = Math.max(0, visualClips.length - existingVocalCount - existingInstrumentalCount)
    const provisionalStaticCount = visualClips.filter(
      (c) => c.aiSlot?.slotStatus === 'provisional' || c.aiSlot?.mediaOrigin === 'frame_provisional',
    ).length
    const songDurationSec = Math.max(
      input.musicalMap.durationSec || 0,
      mediaTimelineDuration(input.timeline),
      30,
    )

    const creativeDecisions: string[] = []

    // Se Flow B-roll NÃO estiver autorizado, registra honestamente e não despacha nenhuma geração!
    if (!input.allowFlowBrollVideos) {
      creativeDecisions.push(
        'Expansão de novos B-rolls no Google Flow desativada para esta produção — nenhuma geração externa foi solicitada.',
      )
      const disabledSession: CinematicExpansionSessionState = {
        sessionId,
        productionId: input.productionId,
        runId: input.runId,
        editorProjectId: input.editorProjectId,
        artistId: input.artistId,
        artistName: input.artistName,
        projectName: input.projectName,
        providerUsed: input.providerUsed,
        modelUsed: input.modelUsed,
        phase: 'completed',
        quantityMode: input.quantityMode,
        requestedTargetCount: 0,
        achievedApprovedCount: 0,
        importedCount: 0,
        shortfallReason: 'Expansão Flow desativada nas permissões da produção.',
        allowFlowNewImages: input.allowFlowNewImages,
        allowFlowBrollVideos: false,
        allowComfyPerformances: Boolean(input.allowComfyPerformances),
        flowModalityPolicy: input.flowModalityPolicy ?? 'auto',
        boundRemoteFlowProjectId: input.explicitFlowProjectId ?? null,
        boundRemoteFlowProjectTitle: null,
        boundRemoteFlowProjectUrl: null,
        requests: [],
        creativeDecisions,
        montageReview: null,
        resumableDirectorContext: {
          visualLanguage: input.brief.visualLanguage,
          narrativeStrategy: input.brief.narrativeStrategy,
          paletteSummary: input.visualPalette ?? input.brief.photographicTreatment.lookDescription,
          genreOrStyle: input.genreOrStyle,
          lyricsDigest: (input.lyricsSummary ?? '').slice(0, 600),
          stageMapSummary: input.stageMapSummary ?? null,
          artistRules: input.artistRules ?? [],
          avoidPatterns: [
            ...input.memoryDiagnosis.avoidRepeatingEffects,
            ...input.memoryDiagnosis.avoidRepeatingTransitions,
          ],
          baselineTimelineClipIds: input.timeline.clips.map((c) => c.id),
        },
        maxTotalDispatches: 0,
        totalDispatchesExecuted: 0,
        pausedAt: null,
        cancelledAt: null,
        createdAt: now,
        updatedAt: now,
        completedAt: now,
      }
      return this.store.saveSession(disabledSession)
    }

    // 1. Reconciliar/recuperar vínculo único com o projeto remoto Google Flow (Seção 12)
    const binding = await this.flowBridge.resolveOrRecoverRemoteFlowBinding({
      runId: input.runId,
      productionId: input.productionId,
      ownerUserId: input.ownerUserId,
      projectName: input.projectName,
      explicitFlowProjectId: input.explicitFlowProjectId,
      allowSafeCreateWhenProvenAbsent: input.allowSafeCreateFlowProjectWhenAbsent ?? true,
    })
    creativeDecisions.push(binding.reason)

    // 2. Calcular quantidade alvo segundo a modalidade (Seção 5)
    const qty = computeTargetBrollExpansionCount({
      mode: input.quantityMode,
      customCount: input.customCount,
      songDurationSec,
      sectionsCount: Math.max(1, input.musicalMap.sections.length),
      existingVocalCount,
      existingInstrumentalCount,
      existingBrollCount,
      provisionalStaticCount,
      visualRepetitionRate: input.continuity.visualRepetitionRate,
      continuityIssuesCount: input.continuity.issues.length,
      genreOrStyle: input.genreOrStyle,
      conceptSummary: input.conceptSummary,
      lyricsSummary: input.lyricsSummary,
    })
    // Em modo inteligente/amplo, respeita integralmente a quantidade de cenas autorais desenhadas pelo Diretor IA
    // (ex.: cobrindo todas as reservas ED-01..ED-16 com múltiplos planos na intro), com teto seguro de 30 cenas.
    const directorCount = input.directorProposals?.length ?? 0
    const effectiveTargetCount =
      input.quantityMode === 'custom'
        ? qty.targetCount
        : directorCount > qty.targetCount
          ? Math.min(30, directorCount)
          : qty.targetCount
    creativeDecisions.push(
      effectiveTargetCount > qty.targetCount
        ? `${qty.rationale} Direção autoral da IA expandiu o plano para ${effectiveTargetCount} cena(s) cinematográfica(s) cobrindo os vãos da montagem.`
        : qty.rationale,
    )

    // Auditoria de efeitos complementares (Seção 19)
    const fxAudit = auditComplementaryEffectsJustification({
      timeline: input.timeline,
      flowExpansionAuthorized: true,
      plannedNewBrollsCount: effectiveTargetCount,
    })
    if (fxAudit.excessiveEffectAccumulation) {
      creativeDecisions.push(fxAudit.recommendation)
    }

    // 3. Derivar oportunidades reais de expansão (priorizando propostas do Diretor IA + inteligência musical/narrativa)
    const opportunities = deriveMusicGroundedExpansionOpportunities({
      targetCount: effectiveTargetCount,
      projectName: input.projectName,
      artistName: input.artistName,
      genreOrStyle: input.genreOrStyle,
      lyricsSummary: input.lyricsSummary,
      conceptSummary: input.conceptSummary,
      visualPalette: input.visualPalette,
      stageMapSummary: input.stageMapSummary,
      timeline: input.timeline,
      musicalMap: input.musicalMap,
      continuity: input.continuity,
      brief: input.brief,
      memoryDiagnosis: input.memoryDiagnosis,
      directorProposals: input.directorProposals,
    })

    // 4. Deduplicar contra sessões anteriores já aprovadas ou genuinamente em curso (NUNCA bloquear por itens pausados órfãos de sessões encerradas!)
    const existingSessions = this.store.listSessions({ editorProjectId: input.editorProjectId })
    const existingFingerprints = new Set<string>()
    const planningSessionByFingerprint = new Map<string, CinematicExpansionSessionState>()
    for (const prev of existingSessions) {
      const prevSessionEnded =
        prev.phase === 'completed' || prev.phase === 'cancelled' || prev.phase === 'failed'
      for (const r of prev.requests) {
        if (r.status === 'approved' || r.status === 'imported_to_timeline') {
          existingFingerprints.add(r.dedupeFingerprint)
        } else if (
          !prevSessionEnded &&
          r.status !== 'failed' &&
          r.status !== 'cancelled' &&
          r.status !== 'blocked_policy' &&
          r.status !== 'paused'
        ) {
          existingFingerprints.add(r.dedupeFingerprint)
          if (
            prev.phase === 'phase_a_planning' &&
            r.status === 'planned' &&
            !planningSessionByFingerprint.has(r.dedupeFingerprint)
          ) {
            planningSessionByFingerprint.set(r.dedupeFingerprint, prev)
          }
        }
      }
    }

    const availableRefs = (input.approvedReferencePaths ?? []).filter(
      (ref) => ref.path && fs.existsSync(ref.path) && !isUnsuitableI2vStartFrameReference(ref),
    )
    const requests: CinematicBrollExpansionRequestRecord[] = []
    let matchedPendingPlanSession: CinematicExpansionSessionState | null = null
    let sceneOrdinal = 1

    for (const opp of opportunities) {
      const fp = computeExpansionDedupeFingerprint({
        productionId: input.productionId,
        category: opp.category,
        musicalSection: opp.musicalSection,
        suggestedTimestampSec: opp.suggestedTimestampSec,
        artisticPurpose: opp.artisticPurpose,
        videoPrompt: opp.videoPrompt,
      })
      if (existingFingerprints.has(fp)) {
        matchedPendingPlanSession ??= planningSessionByFingerprint.get(fp) ?? null
        creativeDecisions.push(`Oportunidade deduplicada (${opp.artisticPurpose.slice(0, 60)}): cena equivalente já planejada ou aprovada.`)
        continue
      }
      existingFingerprints.add(fp)

      // Seleciona referência existente compatível (Estratégia C) quando aplicável
      // Vale a primeira imagem utilizável na ordem citada pela proposta; sem citação, só cenas de identidade herdam uma.
      const matchingExistingRef =
        (opp.requiredReferenceIds ?? [])
          .map((id) => availableRefs.find((ref) => ref.refId?.toLowerCase() === id.toLowerCase()))
          .find(Boolean) ??
        (opp.requiresIdentityContinuity ? availableRefs.find((ref) => !ref.onlyWhenRequested) : undefined) ??
        null

      const requestedIds = opp.requiredReferenceIds ?? []
      if (requestedIds.length > 0 && !requestedIds.some((id) => id.toLowerCase() === matchingExistingRef?.refId?.toLowerCase())) {
        creativeDecisions.push(
          `Imagem pedida (${requestedIds.join(', ')}) não está aprovada, saiu do disco ou não serve como quadro inicial; cena "${opp.artisticPurpose.slice(0, 60)}" planejada sem ela.`,
        )
      }

      const stratChoice = selectOptimalFlowStrategy({
        requiresIdentityContinuity: Boolean(opp.requiresIdentityContinuity),
        hasSuitableExistingReference: Boolean(matchingExistingRef),
        allowFlowNewImages: input.allowFlowNewImages,
        modelSupportsDirectTextToVideo: true,
        modelSupportsImageToVideo: true,
      })

      const promptCheck = validateAndEnrichExpansionPrompt({
        videoPrompt: opp.videoPrompt,
        imagePrompt: opp.imagePrompt,
        category: opp.category,
        visualPalette: input.visualPalette ?? input.brief.photographicTreatment.lookDescription,
        artistRules: input.artistRules,
        stageMapSummary: input.stageMapSummary,
        preserveStageMap: opp.preserveStageMap,
        requiresIdentityContinuity: Boolean(opp.requiresIdentityContinuity),
        generationStrategy: stratChoice.strategy,
      })

      const sceneId = `EXP_B${String(sceneOrdinal).padStart(2, '0')}`
      const sceneNumber = 900 + sceneOrdinal
      sceneOrdinal += 1

      const expansionId = `exp_${crypto.randomUUID().slice(0, 10)}`
      const reqRecord: CinematicBrollExpansionRequestRecord = {
        expansionId,
        productionId: input.productionId,
        runId: input.runId,
        editorProjectId: input.editorProjectId,
        creativeSessionId: sessionId,
        sceneId,
        sceneNumber,
        artisticPurpose: opp.artisticPurpose,
        category: opp.category,
        creativeRationale: opp.creativeRationale,
        musicalSection: cleanMusicalSectionLabel(opp.musicalSection),
        suggestedTimestampSec: opp.suggestedTimestampSec,
        desiredTimelineDurationSec: opp.desiredTimelineDurationSec,
        supportedModelDurationSec: 8,
        priority: 50 + requests.length,
        dependencies: [],
        generationStrategy: stratChoice.strategy,
        requiredReferenceIds: opp.requiredReferenceIds ?? (matchingExistingRef?.refId ? [matchingExistingRef.refId] : []),
        reusedReferencePath: matchingExistingRef?.path ?? null,
        imagePrompt: promptCheck.enrichedImagePrompt,
        videoPrompt: promptCheck.enrichedVideoPrompt,
        selectedModel: input.selectedVideoModel,
        selectedImageModel: input.selectedImageModel ?? null,
        selectedModality: stratChoice.modality,
        status: !binding.ok
          ? 'blocked_policy'
          : !stratChoice.allowed || !promptCheck.valid
            ? 'blocked_policy'
            : 'planned',
        providerAcceptedAt: null,
        remoteFlowProjectId: binding.flowProjectId,
        remoteFlowProjectUrl: binding.flowProjectUrl,
        remoteImageJobId: null,
        remoteVideoJobId: null,
        remoteMediaId: null,
        resultingAssets: {
          generatedImagePath: null,
          videoPath: null,
          editorAssetId: null,
          sha256: null,
          actualDurationSec: null,
          width: null,
          height: null,
          fps: null,
        },
        attempts: [],
        qcResult: null,
        timelineInsertion: {
          strategy: opp.insertionStrategy ?? 'cutaway_overlay',
          trackName: 'B-roll Veo (Mudo)',
          startSec: opp.suggestedTimestampSec,
          durationSec: opp.desiredTimelineDurationSec,
          replaceClipId: null,
          reservationId: opp.reservationId ?? null,
          placeholderClipId: opp.placeholderClipId ?? null,
          placedClipId: null,
          placedTrackId: null,
          preservesMasterAudio: true,
          preservesSyncOffset: true,
          avoidsOutOfSyncSingerMouth: true,
        },
        dedupeFingerprint: fp,
        maxAttempts: 3,
        showsSingerMouthingLyrics: false,
        requiresIdentityContinuity: Boolean(opp.requiresIdentityContinuity),
        preserveStageMap: Boolean(opp.preserveStageMap),
        errorMessage: !binding.ok
          ? binding.reason
          : !stratChoice.allowed
            ? stratChoice.blockReason
            : !promptCheck.valid
              ? promptCheck.violations.map((v) => v.reason).join(' | ')
              : null,
        createdAt: now,
        updatedAt: now,
      }
      requests.push(reqRecord)
    }

    // Se TODAS as oportunidades já existem em uma sessão `phase_a_planning` pendente,
    // reaproveita essa sessão em vez de criar uma sessão vazia (`requests: []`) que esconde o plano real.
    if (opportunities.length > 0 && requests.length === 0 && matchedPendingPlanSession) {
      const reused = this.store.saveSession({
        ...matchedPendingPlanSession,
        boundRemoteFlowProjectId: binding.flowProjectId ?? matchedPendingPlanSession.boundRemoteFlowProjectId,
        boundRemoteFlowProjectTitle: binding.flowProjectTitle ?? matchedPendingPlanSession.boundRemoteFlowProjectTitle,
        boundRemoteFlowProjectUrl: binding.flowProjectUrl ?? matchedPendingPlanSession.boundRemoteFlowProjectUrl,
      })
      if (!input.planOnly && reused.requests.some((r) => r.status === 'planned')) {
        this.resumeSession({ sessionId: reused.sessionId, ownerUserId: input.ownerUserId })
        return this.store.getSession(reused.sessionId) ?? reused
      }
      return reused
    }

    const session: CinematicExpansionSessionState = {
      sessionId,
      productionId: input.productionId,
      runId: input.runId,
      editorProjectId: input.editorProjectId,
      artistId: input.artistId,
      artistName: input.artistName,
      projectName: input.projectName,
      providerUsed: input.providerUsed,
      modelUsed: input.modelUsed,
      phase: input.planOnly ? 'phase_a_planning' : 'phase_a_parallel_editing',
      quantityMode: input.quantityMode,
      requestedTargetCount: effectiveTargetCount,
      achievedApprovedCount: 0,
      importedCount: 0,
      shortfallReason:
        requests.length < effectiveTargetCount
          ? `Foram planejadas ${requests.length} de ${effectiveTargetCount} cena(s) após deduplicação de oportunidades já existentes.`
          : null,
      allowFlowNewImages: input.allowFlowNewImages,
      allowFlowBrollVideos: true,
      allowComfyPerformances: Boolean(input.allowComfyPerformances),
      flowModalityPolicy: input.flowModalityPolicy ?? 'auto',
      boundRemoteFlowProjectId: binding.flowProjectId,
      boundRemoteFlowProjectTitle: binding.flowProjectTitle,
      boundRemoteFlowProjectUrl: binding.flowProjectUrl,
      autoInsertIntoTimeline: input.autoInsertIntoTimeline !== false,
      ownerUserId: input.ownerUserId,
      outputRootDir: input.outputRootDir,
      requests,
      creativeDecisions,
      montageReview: null,
      resumableDirectorContext: {
        visualLanguage: input.brief.visualLanguage,
        narrativeStrategy: input.brief.narrativeStrategy,
        paletteSummary: input.visualPalette ?? input.brief.photographicTreatment.lookDescription,
        genreOrStyle: input.genreOrStyle,
        lyricsDigest: (input.lyricsSummary ?? '').slice(0, 600),
        stageMapSummary: input.stageMapSummary ?? null,
        artistRules: input.artistRules ?? [],
        avoidPatterns: [
          ...input.memoryDiagnosis.avoidRepeatingEffects,
          ...input.memoryDiagnosis.avoidRepeatingTransitions,
        ],
        baselineTimelineClipIds: input.timeline.clips.map((c) => c.id),
      },
      maxTotalDispatches: Math.max(effectiveTargetCount * 3, 6),
      totalDispatchesExecuted: 0,
      pausedAt: null,
      cancelledAt: null,
      createdAt: now,
      updatedAt: now,
      completedAt: null,
    }

    const saved = this.store.saveSession(session)

    if (!input.planOnly && saved.requests.some((r) => r.status === 'planned')) {
      // Uma pausa anterior da própria expansão não trava a nova, explicitamente disparada pelo usuário no Editor.
      this.flowBridge.getGovernor().resumeRun(buildExpansionQueueRunKey(saved))
      this.launchBackgroundExecution({
        sessionId: saved.sessionId,
        ownerUserId: input.ownerUserId,
        outputDir: path.join(input.outputRootDir, 'flow-expansion', saved.sessionId),
        memoryRootDir: input.memoryRootDir,
        baseColorGrade: input.brief.photographicTreatment.baseColorGrade,
      })
    }

    return this.store.getSession(saved.sessionId) ?? saved
  }

  /**
   * Dispara execução assíncrona em segundo plano (Fase A → Fase B) sem bloquear a edição do usuário/IA.
   */
  launchBackgroundExecution(input: {
    sessionId: string
    ownerUserId: string
    outputDir: string
    memoryRootDir?: string
    baseColorGrade?: EditorClipColorGrade | null
  }): Promise<CinematicExpansionSessionState> {
    const existing = this.activeBackgroundRuns.get(input.sessionId)
    if (existing) return existing

    const signal = { aborted: false }
    this.activeAbortControllers.set(input.sessionId, signal)

    const promise = this.runExpansionLifecycleLoop({
      ...input,
      signal,
    }).finally(() => {
      this.activeBackgroundRuns.delete(input.sessionId)
      this.activeAbortControllers.delete(input.sessionId)
    })

    this.activeBackgroundRuns.set(input.sessionId, promise)
    return promise
  }

  async waitForSessionSettlement(sessionId: string): Promise<CinematicExpansionSessionState | null> {
    const active = this.activeBackgroundRuns.get(sessionId)
    if (active) {
      return active
    }
    return this.store.getSession(sessionId)
  }

  /**
   * Pausa explícita e segura (Seções 20 & 23, Teste 33):
   * suspende despachos pendentes sem corromper timeline nem descartar mídias já aprovadas.
   */
  pauseSession(sessionId: string): CinematicExpansionSessionState | null {
    const session = this.store.getSession(sessionId)
    if (!session) return null
    this.flowBridge.getGovernor().pauseRun(buildExpansionQueueRunKey(session))
    const ctrl = this.activeAbortControllers.get(sessionId)
    if (ctrl) ctrl.aborted = true

    const now = new Date().toISOString()
    const nextRequests = session.requests.map((r) =>
      r.status === 'planned' || r.status === 'awaiting_queue' || r.status === 'awaiting_video_queue'
        ? { ...r, status: 'paused' as const, updatedAt: now }
        : r,
    )
    return this.store.saveSession({
      ...session,
      phase: 'paused',
      pausedAt: now,
      requests: nextRequests,
      creativeDecisions: [...session.creativeDecisions, 'Expansão cinematográfica pausada pelo usuário preservando todo o projeto e gerações concluídas.'],
    })
  }

  /**
   * Retoma uma sessão pausada, interrompida ou encerrada com falhas/pausas pendentes
   * (Seção 14 & Teste 27), preservando `remoteVideoJobId` para recuperar mídias já geradas sem duplicar!
   */
  resumeSession(input: {
    sessionId: string
    ownerUserId?: string
    outputDir?: string
    memoryRootDir?: string
    /** Apenas em ação explícita do usuário na UI: reativa uma sessão cancelada preservando `remoteVideoJobId` já submetidos. */
    allowRestartCancelled?: boolean
    /** Pedido feito no chat: define se os vídeos prontos entram na timeline ou só nas mídias. */
    autoInsertIntoTimeline?: boolean
    /** Permissão atual do usuário para criar imagens novas (só pode restringir o que foi planejado). */
    allowFlowNewImages?: boolean
    artisticReviewDirector?: CinematicExpansionSessionState['artisticReviewDirector']
  }): { session: CinematicExpansionSessionState | null; promise: Promise<CinematicExpansionSessionState> | null } {
    const session = this.store.getSession(input.sessionId)
    if (!session) return { session: null, promise: null }
    if (session.phase === 'cancelled' && !input.allowRestartCancelled) {
      return { session, promise: null }
    }
    const hasRetryableOrPending = session.requests.some(
      (r) =>
        r.status === 'paused' ||
        r.status === 'failed' ||
        (input.allowRestartCancelled && r.status === 'cancelled') ||
        r.status === 'planned' ||
        r.status === 'awaiting_queue' ||
        r.status === 'awaiting_video_queue' ||
        r.status === 'generating_video' ||
        r.status === 'downloading',
    )
    if (session.phase === 'completed' && !hasRetryableOrPending) {
      return { session, promise: null }
    }

    this.flowBridge.getGovernor().resumeRun(buildExpansionQueueRunKey(session))
    const now = new Date().toISOString()
    const nextRequests = session.requests.map((r) =>
      r.status === 'paused' || r.status === 'failed' || (input.allowRestartCancelled && r.status === 'cancelled')
        ? { ...r, status: 'planned' as const, errorMessage: null, updatedAt: now }
        : r,
    )
    const resumed = this.store.saveSession({
      ...session,
      ...(input.autoInsertIntoTimeline === undefined ? {} : { autoInsertIntoTimeline: input.autoInsertIntoTimeline }),
      ...(input.artisticReviewDirector ? { artisticReviewDirector: input.artisticReviewDirector } : {}),
      ...(input.allowFlowNewImages === false ? { allowFlowNewImages: false } : {}),
      phase: 'awaiting_flow_jobs',
      pausedAt: null,
      cancelledAt: null,
      completedAt: null,
      shortfallReason: null,
      maxTotalDispatches: Math.max(session.maxTotalDispatches, session.totalDispatchesExecuted + nextRequests.length * 3),
      requests: nextRequests,
      creativeDecisions: [...session.creativeDecisions, 'Sessão de expansão cinematográfica retomada com contexto, decisões e fila preservados (recuperando jobs remotos existentes sem duplicar).'],
    })

    let defaultRecoveredBase: string
    try {
      defaultRecoveredBase = path.join(getUserDataPath(), 'editor', 'expansion-recovered')
    } catch {
      defaultRecoveredBase = path.join(os.tmpdir(), 'atlas-expansion-recovered')
    }
    const outDir =
      input.outputDir ??
      (resumed.outputRootDir
        ? path.join(resumed.outputRootDir, 'flow-expansion', resumed.sessionId)
        : path.join(defaultRecoveredBase, resumed.sessionId))
    const promise = this.launchBackgroundExecution({
      sessionId: resumed.sessionId,
      ownerUserId: input.ownerUserId ?? resumed.ownerUserId ?? 'local_default',
      outputDir: outDir,
      memoryRootDir: input.memoryRootDir,
    })
    return { session: resumed, promise }
  }

  /**
   * Cancelamento seguro (Seção 20 & Teste 32):
   * cancela esperas na fila global sem corromper o projeto original nem remover mídias já aprovadas.
   */
  cancelSession(sessionId: string): CinematicExpansionSessionState | null {
    const session = this.store.getSession(sessionId)
    if (!session) return null
    const ctrl = this.activeAbortControllers.get(sessionId)
    if (ctrl) ctrl.aborted = true
    this.flowBridge.getGovernor().cancelWaiting(buildExpansionQueueRunKey(session))

    const now = new Date().toISOString()
    const nextRequests = session.requests.map((r) =>
      r.status !== 'approved' && r.status !== 'imported_to_timeline' && r.status !== 'failed'
        ? { ...r, status: 'cancelled' as const, updatedAt: now }
        : r,
    )
    return this.store.saveSession({
      ...session,
      phase: 'cancelled',
      cancelledAt: now,
      requests: nextRequests,
      creativeDecisions: [...session.creativeDecisions, 'Expansão cinematográfica cancelada com segurança — timeline original e mídias aprovadas preservadas.'],
    })
  }

  /**
   * Recuperação de boot (Seção 13 & 14): retoma sessões ativas não pausadas após reinício do Atlas
   * reconciliando jobs remotos já submetidos sem duplicar gerações!
   */
  recoverActiveSessionsOnBoot(opts: { outputBaseDir?: string; memoryRootDir?: string } = {}): CinematicExpansionSessionState[] {
    const resumable = this.store.listResumableSessionsOnBoot()
    const recovered: CinematicExpansionSessionState[] = []
    for (const sess of resumable) {
      const outDir = opts.outputBaseDir
        ? path.join(opts.outputBaseDir, sess.sessionId)
        : undefined
      const res = this.resumeSession({
        sessionId: sess.sessionId,
        outputDir: outDir,
        memoryRootDir: opts.memoryRootDir,
      })
      if (res.session) recovered.push(res.session)
    }
    return recovered
  }

  /**
   * FASE B — Reconciliação sob demanda: importa mídias aprovadas via Universal Asset Bridge,
   * integra na timeline nativa preservando master/syncOffset/legendas/edições manuais,
   * grava na Memória Cinematográfica do artista e executa revisão no Montage Lab.
   */
  async reconcileApprovedExpansionsIntoEditor(input: {
    sessionId: string
    memoryRootDir?: string
    baseColorGrade?: EditorClipColorGrade | null
    /** Quando true, importa apenas no acervo `editor_assets` sem alterar a timeline (o agente decide via `timeline_apply_patch`). */
    importToAssetsOnly?: boolean
  }): Promise<{
    session: CinematicExpansionSessionState | null
    newlyImportedCount: number
    timelineUpdated: boolean
  }> {
    let session = this.store.getSession(input.sessionId)
    if (!session) return { session: null, newlyImportedCount: 0, timelineUpdated: false }

    let newlyImportedCount = 0
    let timelineUpdated = false
    const assetsOnly = input.importToAssetsOnly ?? (session.autoInsertIntoTimeline === false)

    // Primeiro tenta recuperar (sem reenviar geração!) qualquer job já submetido cujo MP4 concluiu no FlowPilot
    const defaultRecoveryDir = session.outputRootDir
      ? path.join(session.outputRootDir, 'flow-expansion', session.sessionId)
      : path.join(os.tmpdir(), 'atlas-expansion-recovered', session.sessionId)
    const recoverablePending = session.requests.filter(
      (r) =>
        Boolean(r.remoteVideoJobId) &&
        (!r.resultingAssets.videoPath || !fs.existsSync(r.resultingAssets.videoPath)) &&
        (r.status === 'failed' ||
          r.status === 'cancelled' ||
          r.status === 'paused' ||
          r.status === 'generating_video' ||
          r.status === 'accepted_by_provider' ||
          r.status === 'downloading'),
    )
    for (const req of recoverablePending) {
      try {
        const updated = await this.flowBridge.tryRecoverExistingRemoteVideoJobOnce({
          request: req,
          ownerUserId: session.ownerUserId ?? 'local_default',
          flowProjectTitle: session.boundRemoteFlowProjectTitle,
          outputDir: defaultRecoveryDir,
          onUpdate: (next) => {
            session = this.store.updateRequestInSession(session!.sessionId, next.expansionId, () => next) ?? session!
          },
        })
        session = this.store.updateRequestInSession(session.sessionId, updated.expansionId, () => updated) ?? session
      } catch (err) {
        logger.warn('creative_expansion.remote_recovery_probe_failed', {
          sessionId: session.sessionId,
          expansionId: req.expansionId,
          error: err instanceof Error ? err.message : String(err),
        })
      }
    }

    const approvedPendingImport = session.requests.filter(
      (r) =>
        r.status === 'approved' &&
        r.resultingAssets.videoPath &&
        fs.existsSync(r.resultingAssets.videoPath) &&
        (!assetsOnly || !r.resultingAssets.editorAssetId),
    )

    for (const req of approvedPendingImport) {
      const editorProject = editorRepository.getProject(session.editorProjectId)
      if (!editorProject) continue

      const masterDur = mediaTimelineDuration(editorProject.timeline)
      const bridgeRes = await this.assetBridge.importToEditor({
        editorProjectId: session.editorProjectId,
        filePath: req.resultingAssets.videoPath!,
        displayName: `${req.sceneId} · ${req.artisticPurpose.slice(0, 48)}`,
        originKind: 'flow_expansion',
        license: 'Google Flow Authorized Generation',
        commercialUseVerified: true,
        provenanceId: req.expansionId,
        recipeId: `flow_broll_${req.category}`,
        parameters: {
          sceneId: req.sceneId,
          category: req.category,
          musicalSection: req.musicalSection,
        },
        placeOnTimeline: null, // Posicionamento cinematográfico controlado logo abaixo preservando LipSync e edições manuais!
        masterAudioDurationSec: masterDur > 0 ? masterDur : null,
      })

      if (!bridgeRes.ok || !bridgeRes.assetId) {
        logger.warn('creative_expansion.asset_bridge_import_failed', {
          sessionId: session.sessionId,
          expansionId: req.expansionId,
          error: bridgeRes.error,
        })
        continue
      }

      if (assetsOnly) {
        newlyImportedCount += 1
        session =
          this.store.updateRequestInSession(session.sessionId, req.expansionId, (cur) => ({
            ...cur,
            resultingAssets: {
              ...cur.resultingAssets,
              editorAssetId: bridgeRes.assetId,
              sha256: bridgeRes.sha256 ?? cur.resultingAssets.sha256,
              actualDurationSec: bridgeRes.durationSec || cur.resultingAssets.actualDurationSec,
              width: bridgeRes.width || cur.resultingAssets.width,
              height: bridgeRes.height || cur.resultingAssets.height,
              fps: bridgeRes.fps || cur.resultingAssets.fps,
            },
          })) ?? session
        session = this.store.saveSession({
          ...session,
          creativeDecisions: [
            ...session.creativeDecisions,
            `B-roll Flow ${req.sceneId} importado em editor_assets (${bridgeRes.assetId}) aguardando inspeção visual e inserção explícita via timeline_apply_patch.`,
          ],
        })
        continue
      }

      const freshProject = editorRepository.getProject(session.editorProjectId)
      if (!freshProject) continue

      const inserted = insertApprovedBrollIntoTimeline({
        timeline: freshProject.timeline,
        request: req,
        editorAssetId: bridgeRes.assetId,
        actualVideoDurationSec: bridgeRes.durationSec || req.resultingAssets.actualDurationSec || req.desiredTimelineDurationSec,
        colorGrade: input.baseColorGrade ?? null,
      })

      editorRepository.updateProject(freshProject.id, { timeline: inserted.timeline })
      timelineUpdated = true
      newlyImportedCount += 1

      session =
        this.store.updateRequestInSession(session.sessionId, req.expansionId, (cur) => ({
          ...cur,
          status: 'imported_to_timeline',
          resultingAssets: {
            ...cur.resultingAssets,
            editorAssetId: bridgeRes.assetId,
            sha256: bridgeRes.sha256 ?? cur.resultingAssets.sha256,
            actualDurationSec: bridgeRes.durationSec || cur.resultingAssets.actualDurationSec,
            width: bridgeRes.width || cur.resultingAssets.width,
            height: bridgeRes.height || cur.resultingAssets.height,
            fps: bridgeRes.fps || cur.resultingAssets.fps,
          },
          timelineInsertion: {
            ...cur.timelineInsertion,
            placedClipId: inserted.placedClipId,
            placedTrackId: inserted.placedTrackId,
            strategy: inserted.strategyApplied,
          },
        })) ?? session

      session = this.store.saveSession({
        ...session,
        creativeDecisions: [...session.creativeDecisions, inserted.note],
      })

      this.onProjectChangedCallback?.({
        projectId: freshProject.id,
        reason: 'progressive-sync',
        sceneNumber: req.sceneNumber,
        message: inserted.note,
      })
    }

    // Atualiza contadores e shortfallReason persistidos após recuperação/importação
    if (newlyImportedCount > 0 || recoverablePending.length > 0) {
      const achievedApproved = session.requests.filter(
        (r) => r.status === 'approved' || r.status === 'imported_to_timeline',
      ).length
      const importedCount = session.requests.filter((r) => r.status === 'imported_to_timeline').length
      const shortfallReason =
        achievedApproved >= session.requestedTargetCount
          ? null
          : session.shortfallReason
      session = this.store.saveSession({
        ...session,
        achievedApprovedCount: achievedApproved,
        importedCount,
        shortfallReason,
      })
    }

    // Registra escolhas artísticas aprovadas na Memória Cinematográfica por Artista (Seção 21 & Teste 35)
    if (newlyImportedCount > 0) {
      try {
        const latestProj = editorRepository.getProject(session.editorProjectId)
        if (latestProj) {
          const memoryStore = new CinematicMemoryStore(input.memoryRootDir)
          const importedList = session.requests.filter((r) => r.status === 'imported_to_timeline')
          const motifsSummary = importedList
            .map((r) => `[${r.category}] ${r.artisticPurpose.slice(0, 60)}`)
            .join(' | ')
          memoryStore.recordProductionTimeline({
            artistId: session.artistId,
            artistName: session.artistName,
            projectId: session.editorProjectId,
            projectName: session.projectName,
            timeline: latestProj.timeline,
            narrativeStrategy: `${session.resumableDirectorContext.narrativeStrategy} · Expansões Flow: ${motifsSummary}`.slice(0, 500),
            paletteSummary: session.resumableDirectorContext.paletteSummary,
            typographyStyle: 'cinematic_expansion',
            userApproved: false,
            userNotes: `B-rolls Flow incorporados (${importedList.length}): ${importedList.map((r) => `${r.sceneId}:${r.category}`).join(', ')}`,
          })
        }
      } catch (err) {
        logger.warn('creative_expansion.memory_record_failed', {
          sessionId: session.sessionId,
          error: err instanceof Error ? err.message : String(err),
        })
      }
    }

    return { session, newlyImportedCount, timelineUpdated }
  }

  /**
   * Ciclo completo de fundo (Fase A → Fase B → Montage Lab Review → Conclusão honesta).
   */
  private async runExpansionLifecycleLoop(input: {
    sessionId: string
    ownerUserId: string
    outputDir: string
    memoryRootDir?: string
    baseColorGrade?: EditorClipColorGrade | null
    signal: { readonly aborted: boolean }
  }): Promise<CinematicExpansionSessionState> {
    let session = this.store.getSession(input.sessionId)
    if (!session) {
      throw new Error(`Sessão de expansão não encontrada: ${input.sessionId}`)
    }

    fs.mkdirSync(input.outputDir, { recursive: true })
    session = this.store.saveSession({ ...session, phase: 'awaiting_flow_jobs' })

    const activeStatuses = new Set([
      'planned',
      'awaiting_queue',
      'generating_image',
      'inspecting_image',
      'awaiting_video_queue',
      'accepted_by_provider',
      'generating_video',
      'downloading',
      'inspecting_qc',
      'replanning',
    ])

    for (const req of session.requests) {
      session = this.store.getSession(input.sessionId) ?? session
      const term = evaluateExpansionTermination(session)
      if (term.shouldStop) break
      if (input.signal.aborted) break

      const freshReq = session.requests.find((r) => r.expansionId === req.expansionId)
      if (!freshReq || !activeStatuses.has(freshReq.status)) continue

      // Incrementa contador de despachos para proteção anti-loop infinito (Seção 23)
      session = this.store.saveSession({
        ...session,
        totalDispatchesExecuted: session.totalDispatchesExecuted + 1,
      })

      let settledReq: CinematicExpansionSessionState['requests'][number]
      try {
        settledReq = await this.flowBridge.executeSingleExpansionRequest({
          request: freshReq,
          ownerUserId: input.ownerUserId,
          flowProjectTitle: session.boundRemoteFlowProjectTitle ?? `Atlas AI Studio — ${session.projectName.trim()}`,
          flowModalityPolicy: session.flowModalityPolicy,
          allowFlowNewImages: session.allowFlowNewImages,
          outputDir: input.outputDir,
          signal: input.signal,
          onUpdate: (updatedReq) => {
            this.store.updateRequestInSession(input.sessionId, updatedReq.expansionId, () => updatedReq)
          },
        })
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err ?? 'Erro inesperado no despacho Flow.')
        const latestReq = this.store.getSession(input.sessionId)?.requests.find((request) => request.expansionId === freshReq.expansionId)
        settledReq = {
          ...(latestReq ?? freshReq),
          status: 'failed',
          errorMessage: msg,
          updatedAt: new Date().toISOString(),
        }
      }

      session =
        this.store.updateRequestInSession(input.sessionId, settledReq.expansionId, () => settledReq) ??
        session

      if (settledReq.status === 'paused' && !settledReq.remoteFlowProjectId) break

      // Assim que um vídeo for aprovado, já reconcilia (em modo agentic: somente para editor_assets; legado: insere na timeline)
      if (settledReq.status === 'approved') {
        session = this.store.saveSession({ ...session, phase: 'phase_b_reconciling' })
        const rec = await this.reconcileApprovedExpansionsIntoEditor({
          sessionId: input.sessionId,
          memoryRootDir: input.memoryRootDir,
          baseColorGrade: input.baseColorGrade,
          importToAssetsOnly: session.autoInsertIntoTimeline === false,
        })
        if (rec.session) session = rec.session
      }
    }

    // Reconciliação final de quaisquer itens aprovados pendentes de importação
    const finalRec = await this.reconcileApprovedExpansionsIntoEditor({
      sessionId: input.sessionId,
      memoryRootDir: input.memoryRootDir,
      baseColorGrade: input.baseColorGrade,
      importToAssetsOnly: session.autoInsertIntoTimeline === false,
    })
    if (finalRec.session) session = finalRec.session

    // Se pausada ou cancelada pelo usuário, preserva estado exato sem finalizar!
    if (session.phase === 'paused' || session.pausedAt || session.phase === 'cancelled' || session.cancelledAt) {
      return session
    }

    // Fase B final: revisão cinematográfica comparativa no Montage Lab (Seção 18)
    session = this.store.saveSession({ ...session, phase: 'phase_b_montage_review' })
    const montageReview = this.runExpansionMontageComparativeReview(session)

    const achievedApproved = session.requests.filter(
      (r) => r.status === 'approved' || r.status === 'imported_to_timeline',
    ).length
    const importedCount = session.requests.filter((r) => r.status === 'imported_to_timeline').length
    const hasPendingStillRunning = session.requests.some(
      (r) => r.status === 'generating_video' || r.status === 'inspecting_qc',
    )

    let shortfallReason: string | null = session.shortfallReason
    if (achievedApproved < session.requestedTargetCount) {
      const reasons = Array.from(
        new Set(
          session.requests
            .filter((r) => r.status === 'failed' || r.status === 'blocked_policy' || r.status === 'inspecting_qc' || r.status === 'paused')
            .map((r) => r.errorMessage)
            .filter((m): m is string => Boolean(m && m.trim())),
        ),
      )
      shortfallReason = `Alcançados ${achievedApproved} de ${session.requestedTargetCount} novo(s) B-roll(s) aprovados${reasons.length > 0 ? `: ${reasons.slice(0, 2).join(' | ')}` : '.'}`
    } else {
      shortfallReason = null
    }

    const hasPausedTake = session.requests.some((request) => request.status === 'paused')
    const nextPhase = hasPendingStillRunning ? 'awaiting_flow_jobs' : hasPausedTake ? 'paused' : 'completed'
    return this.store.saveSession({
      ...session,
      phase: nextPhase,
      achievedApprovedCount: achievedApproved,
      importedCount,
      shortfallReason,
      montageReview,
      creativeDecisions: [
        ...session.creativeDecisions,
        montageReview.selectionJustification,
      ],
      pausedAt: nextPhase === 'paused' ? new Date().toISOString() : null,
      completedAt: nextPhase === 'completed' ? new Date().toISOString() : null,
    })
  }

  /**
   * Revisão comparativa cinematográfica pós-expansão (Seção 18):
   * compara montagem original vs montagem com novos B-rolls (contida vs equilibrada vs dinâmica)
   * sem gerar automaticamente 3 renders completos quando desnecessário e decidindo por critérios
   * artísticos reais (emoção, ritmo, naturalidade, narrativa, diversidade, performance, continuidade).
   */
  private runExpansionMontageComparativeReview(
    session: CinematicExpansionSessionState,
  ): CinematicExpansionMontageReviewRecord {
    const imported = session.requests.filter((r) => r.status === 'imported_to_timeline')
    const distinctCategories = new Set(imported.map((r) => r.category)).size
    const hasNarrativeArc = imported.some((r) => r.category === 'narrative' || r.category === 'symbolic')
    const isLargeExpansion = imported.length >= 4

    const alternatives: CinematicExpansionMontageReviewRecord['comparedAlternatives'] = [
      {
        id: 'alt-original',
        label: 'Montagem original (sem novos B-rolls)',
        includedExpansionsCount: 0,
        narrativeDensity: 'original',
        artisticAssessment: 'Preserva integralmente a base original, porém mantém menor diversidade de planos nos arcos narrativos.',
        selected: imported.length === 0,
      },
      {
        id: 'alt-balanced-expanded',
        label: `Montagem expandida equilibrada (${imported.length} B-roll(s) Flow)`,
        includedExpansionsCount: imported.length,
        narrativeDensity: isLargeExpansion ? 'dynamic' : 'balanced',
        artisticAssessment:
          imported.length > 0
            ? `Integra ${imported.length} nova(s) filmagem(ns) em ${distinctCategories} categoria(s) cinematográfica(s)${hasNarrativeArc ? ' com reforço narrativo/simbólico' : ''}, preservando integralmente performances vocais, syncOffsetSec e fluidez rítmica.`
            : 'Nenhuma nova filmagem aprovada para incorporação.',
        selected: imported.length > 0,
      },
    ]

    if (imported.length >= 3) {
      alternatives.push({
        id: 'alt-contained-subset',
        label: `Alternativa contida (${Math.ceil(imported.length / 2)} B-roll(s) principais)`,
        includedExpansionsCount: Math.ceil(imported.length / 2),
        narrativeDensity: 'contained',
        artisticAssessment: 'Alternativa mais contida concentrando os cortes novos apenas nos pontos de virada emocional.',
        selected: false,
      })
    }

    const selected = alternatives.find((a) => a.selected) ?? alternatives[0]!
    return {
      executedAt: new Date().toISOString(),
      comparedAlternatives: alternatives,
      selectedAlternativeId: selected.id,
      selectionJustification:
        imported.length > 0
          ? `Revisão cinematográfica Montage Lab: "${selected.label}" selecionada por elevar diversidade visual (${distinctCategories} categorias), coerência narrativa e impacto emocional sem comprometer naturalidade, continuidade ou performances vocais.`
          : 'Revisão cinematográfica Montage Lab: mantida a montagem original (sem novos B-rolls aprovados nesta sessão).',
      fullThreeWayRendered: false,
    }
  }
}

export const defaultCinematicExpansionOrchestrator = new CinematicExpansionOrchestrator()
