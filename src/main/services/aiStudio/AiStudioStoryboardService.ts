import fs from 'node:fs'
import path from 'node:path'
import type { MusicAnalysis, MusicCaption, MusicTrack } from '../../../shared/musicAnalysis'
import { roundTime } from '../../../shared/audio/time'
import { planNaturalMusicCuts, type PlannedMusicCut } from '../../../shared/aiStudio/cutPlanner'
import type { FlowAccountCapabilitiesSnapshot } from '../../../shared/aiStudio/flowAccountCapabilities'
import {
  computeStoryboardProductionEstimates,
  detectPerformanceContentInBroll,
  engineForStoryboardCategory,
  formatAudioWindowLabel,
  validateStoryboardPlan,
  type StoryboardEmotionalIntensity,
  type StoryboardPlanningProgress,
  type StoryboardProductionEstimates,
  type StoryboardSceneCategory,
  type StoryboardSceneSpec,
  type StoryboardValidationReport,
} from '../../../shared/aiStudio/storyboardEngine'
import type {
  AiStudioIntervalClass,
  AiStudioRun,
  ArtistIdentityProfile,
  CreativeConceptProposal,
  VisualBibleDocument,
} from '../../../shared/aiStudio/types'
import type {
  VisualDependencyGraphState,
  VisualReferenceDependencyNode,
} from '../../../shared/aiStudio/visualDependencyEngine'
import { normalizeLtxVersion, withoutLtxLiteralLyric } from '../../../shared/aiStudio/ltxPerformancePromptEngine'
import { isVocalMusicCut, ltxPromptProvenance, resolveLtxDispatchPrompt, vocalEvidenceForWindow } from '../../../shared/aiStudio/ltxDispatchPrompt'
import {
  computeSceneDistributionTargets,
  normalizeSceneDistributionPercentages,
  reconcileSceneCategoriesToDistribution,
} from '../../../shared/aiStudio/sceneDistribution'
import { buildCinematographicBlueprint } from '../../../shared/aiStudio/cinematographicDirector'
import {
  buildStageSpatialMap,
  normalizeShotCinematographyPlan,
  planMusicalEditorialDecisions,
} from '../../../shared/aiStudio/cinematographyAndSpatialContinuity'
import {
  applyGlobalImageRealismPolicy,
  applyGlobalVeo3RealismPolicy,
  PERMANENT_PHOTOREALISTIC_CLEAN_ATMOSPHERE_DIRECTIVE,
} from '../../../shared/aiStudio/photographicRealismPolicy'
import { AntigravityService } from '../antigravity/AntigravityService'
import {
  PERMANENT_ARTIST_IDENTITY_CONTINUITY_DIRECTIVE,
  PERMANENT_INSTRUMENTAL_LTX25_DIRECTIVE,
  PERMANENT_LIPSYNC_FRAMING_DIRECTIVE,
} from './AiStudioSpecialistOrchestrator'
import { aiStudioRepository } from '../../repositories/aiStudioRepository'
import { logger } from '../logging/logger'
import {
  ensureAiStudioProjectLayout,
  writeAtomicJsonArtifact,
  writeAtomicTextArtifact,
} from './projectWorkspaceLayout'

export interface StoryboardPlanningContext {
  ownerUserId: string
  projectId: string
  projectName: string
  projectFolderPath: string | null
  run: AiStudioRun
  track: MusicTrack
  approvedConcept: CreativeConceptProposal
  visualBible: VisualBibleDocument
  artistProfile: ArtistIdentityProfile | null
  dependencyGraph: VisualDependencyGraphState
  accountCapabilities?: FlowAccountCapabilitiesSnapshot | null
  trigger?: 'auto_after_references' | 'manual_ui' | 'replan_ui'
  signal?: AbortSignal
  onProgress?: (progress: StoryboardPlanningProgress) => void
}

export interface StoryboardPlanningResult {
  scenes: StoryboardSceneSpec[]
  validation: StoryboardValidationReport
  estimates: StoryboardProductionEstimates
  editingStrategySummary: string
  artifactsWritten: string[]
}

export interface StoryboardGenerator {
  generateCompleteStoryboard(ctx: StoryboardPlanningContext): Promise<StoryboardPlanningResult>
}

interface BackboneSegment {
  segmentIndex: number
  editStartSec: number
  editEndSec: number
  editDurationSec: number
  genStartSec: number
  genEndSec: number
  genDurationSec: number
  syncOffsetSec: number
  suggestedCategory: StoryboardSceneCategory
  intervalClass: AiStudioIntervalClass
  lyricExcerpt: string
  hasLyrics: boolean
  hasVocalActivity: boolean
  knownInstrumental: boolean
}

const STORYBOARD_ARCHITECTURE_JSON_SCHEMA = {
  type: 'object',
  properties: {
    editingStrategySummary: { type: 'string' },
    scenes: {
      type: 'array',
      minItems: 1,
      items: {
        type: 'object',
        properties: {
          segmentIndex: { type: 'number' },
          category: {
            type: 'string',
            enum: ['VOCAL_PERFORMANCE', 'INSTRUMENTAL_PERFORMANCE', 'NARRATIVE_BROLL'],
          },
          musicalSection: { type: 'string' },
          emotionalIntensity: {
            type: 'string',
            enum: ['intimate', 'building', 'peak', 'reflective', 'resolution'],
          },
          participants: { type: 'array', items: { type: 'string' } },
          instruments: { type: 'array', items: { type: 'string' } },
          referenceIds: { type: 'array', items: { type: 'string' }, minItems: 1 },
          spatialPosition: { type: 'string' },
          framing: { type: 'string' },
          cameraAngle: { type: 'string' },
          focalLength: { type: 'string' },
          cameraMotion: { type: 'string' },
          bodyMotion: { type: 'string' },
          emotionalExpression: { type: 'string' },
          lighting: { type: 'string' },
          editorialJustification: { type: 'string' },
          editorialTransitionNote: { type: 'string' },
        },
        required: [
          'segmentIndex',
          'category',
          'musicalSection',
          'emotionalIntensity',
          'participants',
          'instruments',
          'referenceIds',
          'spatialPosition',
          'framing',
          'cameraAngle',
          'focalLength',
          'cameraMotion',
          'bodyMotion',
          'emotionalExpression',
          'lighting',
          'editorialJustification',
        ],
      },
    },
  },
  required: ['editingStrategySummary', 'scenes'],
}

const STORYBOARD_PROMPTS_BATCH_JSON_SCHEMA = {
  type: 'object',
  properties: {
    prompts: {
      type: 'array',
      minItems: 1,
      items: {
        type: 'object',
        properties: {
          sceneId: { type: 'string' },
          flowPrompt: { type: 'string' },
          ltxPrompt: { type: 'string' },
          veoPrompt: { type: 'string' },
          qcCriteria: { type: 'array', items: { type: 'string' }, minItems: 2, maxItems: 6 },
        },
        required: ['sceneId', 'flowPrompt', 'ltxPrompt', 'veoPrompt', 'qcCriteria'],
      },
    },
  },
  required: ['prompts'],
}

function clampStr(raw: unknown, maxLen: number): string {
  const clean = String(raw ?? '').trim()
  if (clean.length <= maxLen) return clean
  return `${clean.slice(0, Math.max(0, maxLen - 3))}...`
}

function cuesOverlappingWindow(captions: MusicCaption[], start: number, end: number): MusicCaption[] {
  return captions.filter((c) => {
    const overlap = Math.min(end, c.end) - Math.max(start, c.start)
    return overlap >= 0.18 && c.text.trim().length > 0
  })
}

/**
 * Constrói a espinha dorsal temporal musical cobrindo [0, masterDurationSec] sem lacunas,
 * respeitando a fraseologia real da letra alinhada, cortes naturais do áudio e os limites reais
 * dos motores LTX-2.5 (~5–11s) e Veo 3 (4–8s).
 */
export function buildMusicalTimelineBackbone(input: {
  track: MusicTrack
  masterDurationSec: number
  requestedBrollScenePercent?: number | null
}): BackboneSegment[] {
  const duration = roundTime(Math.max(0, input.masterDurationSec, input.track.duration || 0), 3)
  if (duration <= 0) return []

  const captions = [...(input.track.captions ?? [])]
    .filter((c) => Number.isFinite(c.start) && Number.isFinite(c.end) && c.end > c.start)
    .sort((a, b) => a.start - b.start)

  // Constrói cortes naturais baseados em cortes já persistidos na faixa ou via planNaturalMusicCuts
  const existingCuts = [...(input.track.cuts ?? [])]
    .filter((c) => Number.isFinite(c.start) && Number.isFinite(c.end) && c.end > c.start)
    .sort((a, b) => a.start - b.start)

  let rawCuts: Array<{ start: number; end: number; label: string }> = []

  if (existingCuts.length >= 4) {
    rawCuts = existingCuts.map((c, idx) => ({
      start: roundTime(Math.max(0, c.start), 3),
      end: roundTime(Math.min(duration, c.end), 3),
      label: c.label || `Corte ${idx + 1}`,
    }))
    // Garante cobertura integral de 0.00 até duration sem lacunas nem sobreposições
    if (rawCuts[0]!.start > 0.4) {
      rawCuts.unshift({ start: 0, end: rawCuts[0]!.start, label: 'Introdução' })
    } else {
      rawCuts[0]!.start = 0
    }
    for (let i = 1; i < rawCuts.length; i += 1) {
      rawCuts[i]!.start = rawCuts[i - 1]!.end
    }
    const last = rawCuts[rawCuts.length - 1]!
    if (duration - last.end > 0.4) {
      rawCuts.push({ start: last.end, end: duration, label: 'Encerramento' })
    } else {
      last.end = duration
    }
  } else {
    const syntheticAnalysis: MusicAnalysis = {
      duration,
      sampleRate: 44100,
      frameDuration: 0.1,
      onsets: captions.map((c) => c.start),
      silence: [],
      energy: [],
    }
    const planned = planNaturalMusicCuts({
      analysis: syntheticAnalysis,
      masterDurationSec: duration,
      captions,
      minCutSec: 5.5,
      maxCutSec: 11.5,
      generationMarginSec: 0.85,
    })
    rawCuts = planned.cuts.map((c: PlannedMusicCut) => ({
      start: c.editStartSec,
      end: c.editEndSec,
      label: c.label,
    }))
  }

  // Subdivide segmentos excessivamente longos para respeitar a capacidade real dos motores (LTX <= 12s com margem, Veo <= 8s)
  // e separa caudas instrumentais/atmosféricas longas (>= 4s após a última palavra cantada)
  const refined: Array<{ start: number; end: number; label: string }> = []
  for (const seg of rawCuts) {
    const dur = roundTime(seg.end - seg.start, 3)
    if (dur < 0.3) continue
    const cues = cuesOverlappingWindow(captions, seg.start, seg.end)

    // Separa cauda instrumental/outro (>= 4.0s sem letra após o último verso do bloco)
    const workParts: Array<{ start: number; end: number; label: string }> = []
    if (cues.length > 0) {
      const lastCueEnd = cues[cues.length - 1]!.end
      const tailAfterLastCue = roundTime(seg.end - lastCueEnd, 3)
      const hasVocalTail = existingCuts.some((c) => isVocalMusicCut(c) && c.start < seg.end && c.end > lastCueEnd)
      if (!hasVocalTail && tailAfterLastCue >= 4.0 && lastCueEnd - seg.start >= 2.2) {
        const splitAt = roundTime(Math.min(seg.end - 3.5, lastCueEnd + 0.4), 3)
        workParts.push({ start: seg.start, end: splitAt, label: seg.label })
        workParts.push({ start: splitAt, end: seg.end, label: `${seg.label} · Respiro Instrumental` })
      } else {
        workParts.push(seg)
      }
    } else {
      workParts.push(seg)
    }

    for (const part of workParts) {
      const partDur = roundTime(part.end - part.start, 3)
      if (partDur < 0.3) continue
      const partCues = cuesOverlappingWindow(captions, part.start, part.end)
      const isVocal = partCues.length > 0 ||
        existingCuts.some((c) => isVocalMusicCut(c) && c.start < part.end && c.end > part.start)
      const preferVeoCeiling =
        typeof input.requestedBrollScenePercent === 'number' && input.requestedBrollScenePercent >= 80
      const maxAllowed = preferVeoCeiling ? 7.8 : isVocal ? 10.6 : 8.0

      if (partDur <= maxAllowed) {
        refined.push(part)
        continue
      }

      // Divide preferencialmente em fronteiras reais de frases da letra; caso contrário em sub-blocos equilibrados
      const numParts = Math.ceil(partDur / (preferVeoCeiling ? 6.8 : isVocal ? 8.2 : 6.8))
      let cursor = part.start
      for (let p = 0; p < numParts; p += 1) {
        const isLast = p === numParts - 1
        let nextEnd = isLast ? part.end : roundTime(part.start + ((p + 1) * partDur) / numParts, 3)
        if (!isLast && partCues.length > 1) {
          // Procura fim de cue próximo do ponto de divisão para não cortar palavra no meio
          const candidateEnd = partCues.find(
            (c) => c.end > cursor + 3.0 && c.end < part.end - 2.6 && Math.abs(c.end - nextEnd) <= 2.4,
          )
          if (candidateEnd) {
            nextEnd = roundTime(candidateEnd.end, 3)
          }
        }
        if (nextEnd - cursor >= 0.5) {
          refined.push({
            start: cursor,
            end: nextEnd,
            label: `${part.label}${numParts > 1 ? ` (${p + 1}/${numParts})` : ''}`,
          })
          cursor = nextEnd
        }
      }
      if (part.end - cursor >= 0.4) {
        if (refined.length > 0) refined[refined.length - 1]!.end = part.end
      }
    }
  }

  // Normalização final estrita [0, duration]
  if (refined.length === 0) {
    refined.push({ start: 0, end: duration, label: 'Trecho 1' })
  }
  refined[0]!.start = 0
  for (let i = 1; i < refined.length; i += 1) {
    refined[i]!.start = refined[i - 1]!.end
  }
  refined[refined.length - 1]!.end = duration

  // Constrói segmentos com margens acústicas reais (sem ultrapassar [0, duration] nem alterar editStart/editEnd)
  const segments: BackboneSegment[] = []
  let instrumentalCounter = 0

  for (let i = 0; i < refined.length; i += 1) {
    const seg = refined[i]!
    const editStartSec = roundTime(seg.start, 3)
    const editEndSec = roundTime(seg.end, 3)
    const editDurationSec = roundTime(editEndSec - editStartSec, 3)
    const cues = cuesOverlappingWindow(captions, editStartSec, editEndSec)
    const hasLyrics = cues.length > 0
    const lyricExcerpt = cues.map((c) => c.text.trim()).join(' / ')
    const vocalEvidence = vocalEvidenceForWindow({ startSec: editStartSec, endSec: editEndSec, captions, cuts: existingCuts })
    const hasVocalActivity = vocalEvidence.vocalActivity === 'active'
    const knownInstrumental = !hasVocalActivity && existingCuts.some((c) =>
      c.kind === 'banda' && c.requiresReview !== true && c.start <= editStartSec && c.end >= editEndSec)
    const subtype = vocalEvidence.representativeCut?.subtype?.toLowerCase() ?? ''

    let suggestedCategory: StoryboardSceneCategory
    let intervalClass: AiStudioIntervalClass
    if (hasVocalActivity) {
      suggestedCategory = 'VOCAL_PERFORMANCE'
      intervalClass = /spoken|fala/.test(subtype) ? 'spoken' : /choir|coral/.test(subtype) ? 'choir' :
        /duet|dueto/.test(subtype) ? 'mixed' : 'lead_vocal'
    } else {
      intervalClass = 'instrumental'
      // Alterna sugestão inicial entre B-roll atmosférico e Performance Instrumental (a direção cinematográfica pode refinar)
      const isIntroOrOutro = i === 0 || i === refined.length - 1
      if (isIntroOrOutro && editDurationSec <= 8.2) {
        suggestedCategory = 'NARRATIVE_BROLL'
      } else {
        suggestedCategory = instrumentalCounter % 2 === 0 ? 'INSTRUMENTAL_PERFORMANCE' : 'NARRATIVE_BROLL'
        instrumentalCounter += 1
      }
    }

    const maxTotalMargin = Math.max(0, 11.95 - editDurationSec)
    const halfMarginCap = roundTime(Math.min(0.65, maxTotalMargin / 2), 3)
    const preMargin =
      suggestedCategory === 'NARRATIVE_BROLL'
        ? 0
        : roundTime(Math.min(halfMarginCap, editStartSec), 3)
    const postMargin =
      suggestedCategory === 'NARRATIVE_BROLL'
        ? 0
        : roundTime(Math.min(halfMarginCap, Math.max(0, duration - editEndSec)), 3)

    const genStartSec = roundTime(Math.max(0, editStartSec - preMargin), 3)
    const genEndSec = roundTime(Math.min(duration, editEndSec + postMargin), 3)
    const genDurationSec = roundTime(genEndSec - genStartSec, 3)
    const syncOffsetSec = roundTime(editStartSec - genStartSec, 3)

    segments.push({
      segmentIndex: i + 1,
      editStartSec,
      editEndSec,
      editDurationSec,
      genStartSec,
      genEndSec,
      genDurationSec,
      syncOffsetSec,
      suggestedCategory,
      intervalClass,
      lyricExcerpt,
      hasLyrics,
      hasVocalActivity,
      knownInstrumental,
    })
  }

  return segments
}

function buildReferencesInventoryForPrompt(graph: VisualDependencyGraphState): {
  text: string
  byId: Map<string, VisualReferenceDependencyNode>
  validIds: Set<string>
  singerSheetId: string | null
  singerWardrobeId: string | null
  bandSheetId: string | null
  bandEnsembleId: string | null
  micRefId: string | null
  primaryScenarioId: string | null
  stageMasterId: string | null
  perspectiveIds: string[]
  musicianRefIds: string[]
  complementaryIds: string[]
} {
  const byId = new Map<string, VisualReferenceDependencyNode>()
  const validIds = new Set<string>()
  let singerSheetId: string | null = null
  let singerWardrobeId: string | null = null
  let bandSheetId: string | null = null
  let bandEnsembleId: string | null = null
  let micRefId: string | null = null
  let primaryScenarioId: string | null = null
  let stageMasterId: string | null = null
  const perspectiveIds: string[] = []
  const musicianRefIds: string[] = []
  const complementaryIds: string[] = []

  const lines: string[] = []
  for (const node of Object.values(graph.nodes)) {
    byId.set(node.refId, node)
    validIds.add(node.refId)
    lines.push(
      `- refId="${node.refId}" | tipo=${node.nodeKind} | status=${node.status} | label="${node.label}"`,
    )
    if (node.nodeKind === 'permanent_singer_identity') singerSheetId = node.refId
    else if (node.nodeKind === 'singer_wardrobe') singerWardrobeId = node.refId
    else if (node.nodeKind === 'permanent_band_identity' && node.refId.includes('banda-sheet')) {
      bandSheetId = node.refId
    } else if (node.nodeKind === 'band_ensemble') bandEnsembleId = node.refId
    else if (node.refId === 'ref-microfone' || /microfone/i.test(node.label)) micRefId = node.refId
    else if (node.nodeKind === 'primary_architecture') primaryScenarioId = node.refId
    else if (node.nodeKind === 'stage_master_composition') stageMasterId = node.refId
    else if (node.nodeKind === 'complementary_architecture') perspectiveIds.push(node.refId)
    else if (node.nodeKind === 'musician_wardrobe') musicianRefIds.push(node.refId)
    else if (node.nodeKind === 'vehicle_or_prop') complementaryIds.push(node.refId)
  }

  return {
    text: lines.join('\n'),
    byId,
    validIds,
    singerSheetId,
    singerWardrobeId,
    bandSheetId,
    bandEnsembleId,
    micRefId,
    primaryScenarioId,
    stageMasterId,
    perspectiveIds,
    musicianRefIds,
    complementaryIds,
  }
}

function computeLtxAcousticWindow(
  editStartSec: number,
  editEndSec: number,
  masterDurationSec: number,
): { genStartSec: number; genEndSec: number; syncOffsetSec: number } {
  const editDurationSec = Math.max(0.5, editEndSec - editStartSec)
  const maxTotalMargin = Math.max(0, 11.95 - editDurationSec)
  const halfMarginCap = roundTime(Math.min(0.65, maxTotalMargin / 2), 3)
  const preMargin = roundTime(Math.min(halfMarginCap, Math.max(0, editStartSec)), 3)
  const postMargin = roundTime(Math.min(halfMarginCap, Math.max(0, masterDurationSec - editEndSec)), 3)
  const genStartSec = roundTime(Math.max(0, editStartSec - preMargin), 3)
  const genEndSec = roundTime(Math.min(masterDurationSec, editEndSec + postMargin), 3)
  const syncOffsetSec = roundTime(editStartSec - genStartSec, 3)
  return { genStartSec, genEndSec, syncOffsetSec }
}

const BROLL_FORBIDDEN_REF_NODE_KINDS = new Set<string>([
  'permanent_singer_identity',
  'singer_wardrobe',
  'singer_character_sheet',
  'permanent_band_identity',
  'band_ensemble',
  'musician_wardrobe',
  'stage_master_composition',
])

function isPerformerOrMicReference(
  id: string,
  inv: ReturnType<typeof buildReferencesInventoryForPrompt>,
): boolean {
  if (!id) return false
  if (id === inv.micRefId) return true
  const node = inv.byId.get(id)
  if (node && BROLL_FORBIDDEN_REF_NODE_KINDS.has(node.nodeKind)) return true
  return /^(?:perm-cantor|perm-musico|perm-banda|ref-0?1-cantor|ref-0?2-cantor|ref-0?3-banda|ref-banda|ref-microfone|ref-plano-geral-palco)/i.test(
    id,
  )
}

function normalizeSceneReferenceIds(
  requestedIds: string[],
  category: StoryboardSceneCategory,
  inv: ReturnType<typeof buildReferencesInventoryForPrompt>,
  sceneIndex: number,
): { referenceIds: string[]; referenceLabels: string[] } {
  const picked: string[] = []
  const addIfValid = (id: string | null | undefined) => {
    if (!id) return
    if (!inv.validIds.has(id)) return
    if (category === 'NARRATIVE_BROLL' && isPerformerOrMicReference(id, inv)) return
    if (!picked.includes(id)) picked.push(id)
  }

  for (const raw of requestedIds) {
    addIfValid(String(raw ?? '').trim())
  }

  // Garante ingredientes obrigatórios de continuidade por categoria
  if (category === 'VOCAL_PERFORMANCE') {
    addIfValid(inv.singerSheetId)
    addIfValid(inv.singerWardrobeId)
    addIfValid(inv.micRefId)
    const persp = inv.perspectiveIds[sceneIndex % Math.max(1, inv.perspectiveIds.length)]
    addIfValid(persp ?? inv.primaryScenarioId)
    addIfValid(inv.stageMasterId)
  } else if (category === 'INSTRUMENTAL_PERFORMANCE') {
    const hasMusicianRef = picked.some((id) => inv.musicianRefIds.includes(id) || id === inv.bandEnsembleId)
    if (!hasMusicianRef) {
      if (inv.musicianRefIds.length > 0) {
        addIfValid(inv.musicianRefIds[sceneIndex % inv.musicianRefIds.length])
      }
      addIfValid(inv.bandEnsembleId)
    }
    addIfValid(inv.bandSheetId)
    addIfValid(inv.stageMasterId ?? inv.primaryScenarioId)
  } else {
    // NARRATIVE_BROLL: EXCLUSIVAMENTE referências de cenário, perspectivas e elementos complementares/props
    // (PROIBIDO anexar cantor, banda, músicos ou plano geral com performance)
    if (picked.length === 0) {
      const pool = [...inv.perspectiveIds, ...inv.complementaryIds, inv.primaryScenarioId].filter(
        (x): x is string => Boolean(x),
      )
      addIfValid(pool[sceneIndex % Math.max(1, pool.length)] ?? inv.primaryScenarioId)
    }
    if (inv.primaryScenarioId && !picked.some((id) => inv.perspectiveIds.includes(id) || id === inv.primaryScenarioId)) {
      addIfValid(inv.primaryScenarioId)
    }
  }

  // Limita a até 6 referências mais pertinentes por cena (respeitando limite de ingredientes do Google Flow)
  const finalIds = picked.slice(0, 6)
  const finalLabels = finalIds.map((id) => inv.byId.get(id)?.label ?? id)
  return { referenceIds: finalIds, referenceLabels: finalLabels }
}

/**
 * Serviço Autônomo de Storyboard, Direção Cinematográfica e Planejamento Editorial (Etapa 5):
 * - Acionado automaticamente ao concluir todas as referências visuais (ou pelo botão na aba Cenas).
 * - Orquestra especialistas via Antigravity CLI silencioso (sem CMD/PowerShell visível).
 * - Cobre 100% da música sem lacunas, separa VOCAL_PERFORMANCE (LTX-2.5), INSTRUMENTAL_PERFORMANCE (LTX-2.5)
 *   e NARRATIVE_BROLL (Veo 3), gera prompts profissionais em inglês sem templates repetitivos,
 *   audita continuidade + cobertura temporal e persiste no SQLite + artefatos isolados (0 créditos consumidos).
 */
export class AiStudioStoryboardService implements StoryboardGenerator {
  private readonly agy: AntigravityService

  constructor(agy?: AntigravityService) {
    this.agy = agy ?? new AntigravityService()
  }

  async generateCompleteStoryboard(ctx: StoryboardPlanningContext): Promise<StoryboardPlanningResult> {
    const startedAt = new Date().toISOString()
    const trigger = ctx.trigger ?? 'manual_ui'

    const graphNodes = Object.values(ctx.dependencyGraph?.nodes ?? {})
    const generatableRefNodes = graphNodes.filter(
      (n) =>
        n.nodeKind !== 'permanent_singer_identity' &&
        n.nodeKind !== 'permanent_band_identity' &&
        n.status !== 'permanent_registered',
    )
    const approvedReferencesCount = generatableRefNodes.filter((n) => n.status === 'approved').length
    const totalReferencesCount = generatableRefNodes.length

    let totalScenesCount = 0
    let plannedScenesCount = 0
    let totalPromptsCount = 0
    let generatedPromptsCount = 0

    const emitProgress = (
      stage: StoryboardPlanningProgress['stage'],
      stageLabel: string,
      progressPercent: number,
      activeSpecialists: string[],
      meta?: { hasReliablePercent?: boolean; realPercent?: number | null },
    ) => {
      const hasReliablePercent = Boolean(
        meta?.hasReliablePercent &&
          typeof meta.realPercent === 'number' &&
          Number.isFinite(meta.realPercent),
      )
      const realPercent = hasReliablePercent
        ? Math.max(0, Math.min(100, Math.round(meta!.realPercent!)))
        : null
      ctx.onProgress?.({
        active:
          stage !== 'completed' &&
          stage !== 'failed' &&
          stage !== 'idle' &&
          stage !== 'waiting_references',
        stage,
        stageLabel,
        progressPercent,
        hasReliablePercent,
        realPercent,
        approvedReferencesCount,
        totalReferencesCount,
        plannedScenesCount,
        totalScenesCount,
        generatedPromptsCount,
        totalPromptsCount,
        activeSpecialists,
        startedAt,
        completedAt: stage === 'completed' || stage === 'failed' ? new Date().toISOString() : null,
        errorMessage: null,
        trigger,
      })
    }

    // 0. Organização das referências visuais aprovadas e inventário cinematográfico
    emitProgress(
      'organizing_references',
      totalReferencesCount > 0
        ? `Organizando ${approvedReferencesCount} de ${totalReferencesCount} referências visuais aprovadas para o storyboard...`
        : 'Organizando referências visuais aprovadas para o storyboard...',
      6,
      ['Continuidade Visual', 'Direção de Arte'],
      { hasReliablePercent: false, realPercent: null },
    )

    const inv = buildReferencesInventoryForPrompt(ctx.dependencyGraph)

    // 1. Análise musical & espinha dorsal temporal
    emitProgress(
      'storyboard_musical_analysis',
      'Analisando áudio master, letra alinhada, estrutura musical e janelas de sincronização...',
      12,
      ['Inteligência Musical', 'Edição Audiovisual'],
      { hasReliablePercent: false, realPercent: null },
    )

    const masterDurationSec = roundTime(Math.max(0, ctx.track.duration || 0), 3)
    if (masterDurationSec <= 0) {
      throw new Error('Áudio master sem duração válida (> 0s). Conclua a análise musical antes de planejar o storyboard.')
    }

    const requestedDistribution = normalizeSceneDistributionPercentages({
      comfyPercent: ctx.run.requestedComfyScenePercent,
      brollPercent: ctx.run.requestedBrollScenePercent,
    })

    const backbone = buildMusicalTimelineBackbone({
      track: ctx.track,
      masterDurationSec,
      requestedBrollScenePercent: requestedDistribution?.brollPercent ?? null,
    })
    if (backbone.length === 0) {
      throw new Error('Não foi possível derivar segmentos musicais válidos para o storyboard.')
    }

    totalScenesCount = backbone.length
    totalPromptsCount = backbone.length

    emitProgress(
      'dividing_scenes',
      `Música dividida em ${backbone.length} cenas sincronizadas ao áudio master (${masterDurationSec.toFixed(1)}s).`,
      15,
      ['Inteligência Musical', 'Edição Audiovisual'],
      { hasReliablePercent: false, realPercent: null },
    )

    const distributionTargets = requestedDistribution
      ? computeSceneDistributionTargets(backbone.length, requestedDistribution.comfyPercent)
      : null

    const hasBandMembers =
      (ctx.artistProfile?.bandMembers?.length ?? 0) > 0 ||
      inv.musicianRefIds.length > 0 ||
      Boolean(inv.bandEnsembleId || inv.bandSheetId)
    const bandMemberNames = (ctx.artistProfile?.bandMembers ?? [])
      .map((m) => m.name.trim())
      .filter(Boolean)
    const referenceKindsById = new Map<string, string>(
      Array.from(inv.byId.entries()).map(([id, node]) => [id, node.nodeKind]),
    )

    // Pré-reconcilia a distribuição personalizada ANTES da Direção Cinematográfica, garantindo que cada
    // cena NARRATIVE_BROLL seja concebida desde o início como B-roll puro (sem cantor cantando e sem banda),
    // jamais convertendo depois uma cena de canto ou de banda em B-roll/Veo.
    let preAssignedCategories: Map<number, StoryboardSceneCategory> | null = null
    let distributionNotes: string[] = []
    if (requestedDistribution) {
      const preRec = reconcileSceneCategoriesToDistribution({
        segments: backbone.map((seg, idx) => ({
          segmentIndex: seg.segmentIndex,
          hasLyrics: seg.hasVocalActivity,
          editDurationSec: seg.editDurationSec,
          currentCategory: seg.suggestedCategory,
          isIntroOrOutro: idx === 0 || idx === backbone.length - 1,
        })),
        hasBandMembers,
        requestedComfyPercent: requestedDistribution.comfyPercent,
      })
      preAssignedCategories = preRec.categoriesBySegmentIndex
      distributionNotes = preRec.report.notes
    }

    const agyStatus = await this.agy.initialize()
    if (!agyStatus.connected || !agyStatus.authenticated) {
      throw new Error(
        'Antigravity CLI não está conectado/autenticado. Conecte sua conta Google em Configurações para acionar os especialistas de Storyboard.',
      )
    }

    const singerName = ctx.artistProfile?.stageName || 'Cantor Principal'
    const bandMembersSummary = (ctx.artistProfile?.bandMembers ?? [])
      .map(
        (m) =>
          `- ${m.name} (${m.musicalRole || 'Músico'} · instrumento oficial: ${m.officialInstrument || m.instrument})`,
      )
      .join('\n')
    const distinctiveMarks = [
      ...(typeof ctx.artistProfile?.distinctiveMarks === 'string' &&
      ctx.artistProfile.distinctiveMarks.trim()
        ? [ctx.artistProfile.distinctiveMarks.trim()]
        : []),
      ...(ctx.artistProfile?.tattoos ?? []).map(
        (t) => `${t.description} (${t.anatomicalLocation}, lado ${t.anatomicalSide}, nunca espelhar)`,
      ),
    ]

    const brollModelLabel = ctx.run.brollModel?.trim() || 'modelo de vídeo disponível na conta Google Flow'

    const stageSpatialMap = buildStageSpatialMap({
      format: ctx.approvedConcept.format || ctx.run.requestedFormat,
      artistProfile: ctx.artistProfile,
      visualBible: ctx.visualBible,
      graph: ctx.dependencyGraph,
    })
    const cinematographicBlueprint = buildCinematographicBlueprint({
      projectName: ctx.projectName,
      officialLyrics: ctx.run.officialLyrics || '',
      sunoStyle: ctx.run.sunoStyle,
      userCreativeNotes: ctx.run.userCreativeNotes,
      requestedFormat: ctx.approvedConcept.format || ctx.run.requestedFormat,
      presentationStyle: ctx.run.productionConfig?.presentationStyle ?? null,
      durationSec: masterDurationSec,
      artistProfile: ctx.artistProfile,
    })

    // 2. Direção Cinematográfica + Fotografia + Performance + Continuidade + Narrativa + Editor
    // Executa em atos sequenciais de até 8 segmentos para respostas mais rápidas, JSON íntegro e continuidade óptica real
    const archBatchSize = 8
    const totalArchBatches = Math.ceil(backbone.length / archBatchSize)
    const rawPlannedList: Array<Record<string, unknown>> = []
    let editingStrategySummary =
      ctx.approvedConcept.editingStrategy ||
      'Montagem musical contínua sobre o áudio master original alternando performance vocal, banda e B-roll narrativo.'

    for (let ab = 0; ab < totalArchBatches; ab += 1) {
      const slice = backbone.slice(ab * archBatchSize, (ab + 1) * archBatchSize)
      const firstSeg = slice[0]!
      const lastSeg = slice[slice.length - 1]!
      const archPct = 15 + Math.round(((ab + 0.5) / totalArchBatches) * 30)
      const hasPlannedPctBefore = plannedScenesCount > 0 && totalScenesCount > 0
      const realPlannedPctBefore = hasPlannedPctBefore
        ? Math.round((plannedScenesCount / totalScenesCount) * 100)
        : null

      emitProgress(
        'storyboard_editorial_architecture',
        `Classificando cenas vocais, instrumentais e narrativas (ato ${ab + 1}/${totalArchBatches} · segmentos #${firstSeg.segmentIndex}–#${lastSeg.segmentIndex} de ${backbone.length})...`,
        archPct,
        [
          'Direção Cinematográfica',
          'Direção de Fotografia',
          'Performance Musical',
          'Continuidade Visual',
          'Planejamento Narrativo',
          'Edição Audiovisual',
        ],
        {
          hasReliablePercent: hasPlannedPctBefore,
          realPercent: realPlannedPctBefore,
        },
      )

      const sliceSegmentsPayload = slice
        .map((s) => {
          const effectiveSuggestion = preAssignedCategories?.get(s.segmentIndex) ?? s.suggestedCategory
          const lockTag = preAssignedCategories ? ` | CATEGORIA_OBRIGATORIA=${effectiveSuggestion}` : ''
          return `[Seg #${s.segmentIndex}] edit=${s.editStartSec.toFixed(2)}s->${s.editEndSec.toFixed(2)}s (${s.editDurationSec.toFixed(2)}s) | gen=${s.genStartSec.toFixed(2)}s->${s.genEndSec.toFixed(2)}s (syncOffset=${s.syncOffsetSec.toFixed(2)}s) | sugestao=${effectiveSuggestion}${lockTag} | atividade vocal=${s.hasVocalActivity ? s.intervalClass : s.knownInstrumental ? 'instrumental' : 'indeterminada'} | letra=${s.lyricExcerpt ? `"${clampStr(s.lyricExcerpt, 160)}"` : '(sem letra alinhada)'}`
        })
        .join('\n')

      const prevContinuityNotes =
        rawPlannedList.length > 0
          ? rawPlannedList
              .slice(-2)
              .map(
                (p) =>
                  `- Seg #${p.segmentIndex}: cat=${p.category} | framing="${p.framing}" | angulo="${p.cameraAngle}" | lente="${p.focalLength}" | intensidade=${p.emotionalIntensity}`,
              )
              .join('\n')
          : '(Primeiro ato do videoclipe)'

      const archPrompt = [
        'Você coordena o colegiado de especialistas da ETAPA 5 do Atlas AI Studio (Direção Cinematográfica, Direção de Fotografia, Direção de Performance Musical, Continuidade Visual, Planejamento Narrativo e Edição Audiovisual).',
        `Construa a arquitetura cinematográfica ORIGINAL do ATO ${ab + 1}/${totalArchBatches} (segmentos #${firstSeg.segmentIndex} a #${lastSeg.segmentIndex} de ${backbone.length}), sem pular nenhum segmentIndex e sem criar templates repetitivos.`,
        '',
        `=== PRODUÇÃO ===`,
        `Música: "${ctx.projectName}" | Duração Master: ${masterDurationSec.toFixed(2)}s | Idioma: ${ctx.run.language || 'pt-BR'} | Formato: ${ctx.approvedConcept.format} | Aspecto: ${ctx.run.aspectRatio} | Motor LTX: ${normalizeLtxVersion(ctx.run.lipsyncWorkflowPreset)}`,
        distributionTargets
          ? `Meta de distribuição personalizada POR QUANTIDADE DE CENAS (total=${distributionTargets.totalScenes} cenas): ${distributionTargets.requestedComfyPercent}% ComfyUI (${distributionTargets.plannedComfyScenes} cenas entre VOCAL_PERFORMANCE e INSTRUMENTAL_PERFORMANCE) × ${distributionTargets.requestedBrollPercent}% B-roll (${distributionTargets.plannedBrollScenes} cenas NARRATIVE_BROLL). NUNCA force canto em trechos instrumentais para atingir percentuais.`
          : '',
        `Artista principal: ${singerName}`,
        distinctiveMarks.length > 0 ? `Marcas físicas/tatuagens permanentes (NUNCA espelhar): ${distinctiveMarks.join('; ')}` : '',
        bandMembersSummary ? `Músicos oficiais cadastrados na BandSheet (proibido inventar músicos extras):\n${bandMembersSummary}` : 'Formação solo (sem banda cadastrada).',
        '',
        `=== CONCEITO APROVADO ===`,
        `Título: ${ctx.approvedConcept.title}`,
        `Roteiro: ${clampStr(ctx.approvedConcept.summaryScript, 650)}`,
        `Linguagem cinematográfica: ${clampStr(ctx.approvedConcept.cinematographyLanguage, 400)}`,
        `Movimentação do artista: ${clampStr(ctx.approvedConcept.artistMovementDirection, 350)}`,
        `Estratégia de edição: ${clampStr(ctx.approvedConcept.editingStrategy, 350)}`,
        '',
        cinematographicBlueprint.promptDirectiveBlock,
        '',
        stageSpatialMap.enabled ? stageSpatialMap.continuityDirective : '',
        stageSpatialMap.enabled ? '' : '',
        `=== BÍBLIA VISUAL APROVADA ===`,
        `Conceito Visual: ${clampStr(ctx.visualBible.visualConceptSummary ?? '', 500)}`,
        `Planta espacial e geografia: ${clampStr(ctx.visualBible.geographyAndFloorPlan, 550)}`,
        `Paleta e materiais: ${(ctx.visualBible.materialsAndPalette ?? []).join(' | ')}`,
        `Iluminação: ${clampStr(ctx.visualBible.lightingDirection, 450)}`,
        `Ópticas e enquadramentos plausíveis: ${(ctx.visualBible.plausibleOpticsAndFramings ?? []).join(' | ')}`,
        `Figurinos aprovados por função: ${JSON.stringify(ctx.visualBible.wardrobeByRole ?? {})}`,
        `Microfone aprovado: ${clampStr(ctx.visualBible.microphoneSpec ?? '', 300)}`,
        `Posições espaciais no palco/ambiente: ${clampStr(ctx.visualBible.stagePositionsRule, 450)}`,
        `Regras de câmera e continuidade: ${(ctx.visualBible.cameraRules ?? []).concat(ctx.visualBible.continuityRules ?? []).join(' | ')}`,
        '',
        `=== INVENTÁRIO REAL DE REFERÊNCIAS VISUAIS APROVADAS (USE SOMENTE ESTES refId) ===`,
        inv.text,
        '',
        `=== CONTINUIDADE DO ATO ANTERIOR (VARIE ÓPTICA/ENQUADRAMENTO EM RELAÇÃO A ESTES PLANOS) ===`,
        prevContinuityNotes,
        '',
        `=== SEGMENTOS DESTE ATO ${ab + 1}/${totalArchBatches} (OBRIGATÓRIO RETORNAR EXATAMENTE ESTES ${slice.length} SEGMENTOS) ===`,
        sliceSegmentsPayload,
        '',
        '=== REGRAS OBRIGATÓRIAS INEGOCIÁVEIS ===',
        `1. Retorne EXATAMENTE ${slice.length} objetos em "scenes", um para cada segmentIndex de #${firstSeg.segmentIndex} até #${lastSeg.segmentIndex} em ordem crescente.`,
        '2. Separação RIGOROSA e INEGOCIÁVEL em 3 categorias:',
        '   - VOCAL_PERFORMANCE (ComfyUI LTX-2.3 LipSync): cenas de cantor cantando/vocalizando. Mantenha rosto e boca 100% visíveis; use Medium Shot (cintura para cima), Medium Close-Up (peito para cima) ou Close-Up emocional; PROIBIDO plano distante, corpo inteiro ou costas. NUNCA classifique cena de cantor cantando como NARRATIVE_BROLL.',
        '   - INSTRUMENTAL_PERFORMANCE (ComfyUI LTX-2.3 Instrumental): cenas com músicos oficiais ou a banda executando seus instrumentos (EXCLUSIVAMENTE ComfyUI LTX-2.3 — PROIBIDO ABSOLUTO classificar cena de banda/músicos como NARRATIVE_BROLL ou enviar para Veo 3!). Inclui planos gerais da banda no palco, close-ups de mãos/instrumentos, viradas de bateria/guitarra/baixo/violão.',
        '   - NARRATIVE_BROLL (Google Flow Veo 3 — B-ROLL PURO): EXCLUSIVAMENTE cenas cinematográficas narrativas, ambientais, paisagens, arquitetura, luz natural, natureza, objetos simbólicos ou detalhes reais do ambiente SEM o cantor cantando e SEM músicos da banda tocando (duração <= 8s). Em TODA cena NARRATIVE_BROLL: participants DEVE ser [] (PROIBIDO listar o cantor ou integrantes da banda), instruments DEVE ser [] (PROIBIDO listar instrumentos tocados pela banda) e referenceIds DEVE conter APENAS referências de cenário, perspectivas e elementos complementares/props (PROIBIDO incluir referências do cantor, da banda, dos músicos ou do microfone em uso).',
        preAssignedCategories
          ? '   - CATEGORIA_OBRIGATORIA: respeite a categoria pré-definida de cada segmento. Quando um segmento for NARRATIVE_BROLL (mesmo sobre um verso como contraplano poético enquanto o áudio master continua tocando), crie uma cena 100% B-roll cinematográfico narrativo/ambiental realista SEM cantor e SEM banda.'
          : '',
        '3. VARIEDADE CINEMATOGRÁFICA REAL: NUNCA repita consecutivamente o mesmo enquadramento + ângulo + distância focal entre cenas vocais! Alterne Medium Shot, Medium Close-Up, Close-Up emocional, ângulos frontais e 3/4 esquerdo/direito, lentes (35mm, 50mm, 85mm, 100mm macro), movimentos suaves de câmera, deslocamentos naturais do cantor no espaço aprovado, cortes para músicos e B-roll narrativo acompanhando a progressão emocional (intimate → building → peak → reflective → resolution).',
        '4. CONTINUIDADE ESPACIAL RIGOROSA: mantenha cantor e músicos dentro do ambiente aprovado pela Bíblia Visual, respeitando suas posições na planta espacial. Não recrie o cenário a cada cena.',
        '5. Escreva os campos editoriais (musicalSection, spatialPosition, framing, cameraAngle, focalLength, cameraMotion, bodyMotion, emotionalExpression, lighting, editorialJustification, editorialTransitionNote) em português claro, objetivo e cinematográfico.',
        PERMANENT_ARTIST_IDENTITY_CONTINUITY_DIRECTIVE,
        PERMANENT_LIPSYNC_FRAMING_DIRECTIVE,
        PERMANENT_INSTRUMENTAL_LTX25_DIRECTIVE,
        PERMANENT_PHOTOREALISTIC_CLEAN_ATMOSPHERE_DIRECTIVE,
        '',
        'IMPORTANTE: NÃO invoque ferramentas, NÃO leia arquivos do disco e NÃO execute comandos. Todos os dados necessários já estão neste prompt — seja objetivo, cinematográfico e preciso e retorne EXCLUSIVAMENTE JSON válido no schema solicitado.',
      ]
        .filter(Boolean)
        .join('\n')

      const archStartedAt = Date.now()
      let archRaw: Record<string, unknown>
      try {
        archRaw = await this.agy.runAiStudioStructuredStep({
          schemaFile: `etapa5-storyboard-architecture-act-${ab + 1}.json`,
          schema: STORYBOARD_ARCHITECTURE_JSON_SCHEMA,
          prompt: archPrompt,
          invalidMessage: `Os especialistas não retornaram a arquitetura estruturada do storyboard (ato ${ab + 1}/${totalArchBatches}).`,
          timeoutMs: 180_000,
          printTimeout: '3m',
          effort: 'low',
          trackLiveness: true,
          requestKey: `storyboard-arch:${ctx.run.id}:act-${ab + 1}/${totalArchBatches}`,
          signal: ctx.signal,
          inactivityTimeoutMs: 180_000,
          softStillRunningMs: 45_000,
          heartbeatIntervalMs: 20_000,
          maxWallClockMs: 12 * 60_000,
          maxResumeAttempts: 1,
          maxFreshRetries: 1,
          onStatus: (ev) => {
            if (ev.phase === 'still_processing' || ev.phase === 'recovering' || ev.phase === 'retrying') {
              emitProgress(
                'storyboard_editorial_architecture',
                `Ato ${ab + 1}/${totalArchBatches}: ${ev.message}`,
                archPct,
                [
                  'Direção Cinematográfica',
                  'Direção de Fotografia',
                  'Performance Musical',
                  'Continuidade Visual',
                  'Planejamento Narrativo',
                  'Edição Audiovisual',
                ],
                {
                  hasReliablePercent: hasPlannedPctBefore,
                  realPercent: realPlannedPctBefore,
                },
              )
            }
          },
          validateResult: (data) => {
            const list = Array.isArray(data.scenes) ? data.scenes : []
            const validCount = list.filter(
              (item) =>
                item &&
                typeof item === 'object' &&
                typeof (item as Record<string, unknown>).category === 'string' &&
                typeof (item as Record<string, unknown>).framing === 'string',
            ).length
            const minRequired = slice.length <= 1 ? 1 : Math.ceil(slice.length * 0.75)
            if (validCount < minRequired) {
              return {
                valid: false,
                reason: `Arquitetura do ato ${ab + 1}/${totalArchBatches} veio incompleta (${validCount}/${slice.length} cenas válidas).`,
                recoverable: true,
              }
            }
            return { valid: true }
          },
        })
      } catch (err) {
        logger.error('ai_studio.storyboard.arch_batch_failed', {
          runId: ctx.run.id,
          act: `${ab + 1}/${totalArchBatches}`,
          segmentsRequested: slice.length,
          durationMs: Date.now() - archStartedAt,
          error: err instanceof Error ? err.message : String(err),
        })
        throw err
      }
      logger.info('ai_studio.storyboard.arch_batch_done', {
        runId: ctx.run.id,
        act: `${ab + 1}/${totalArchBatches}`,
        segmentsRequested: slice.length,
        durationMs: Date.now() - archStartedAt,
      })

      if (ab === 0 && typeof archRaw.editingStrategySummary === 'string' && archRaw.editingStrategySummary.trim()) {
        editingStrategySummary = clampStr(archRaw.editingStrategySummary, 1200)
      }
      const batchScenes = Array.isArray(archRaw.scenes)
        ? (archRaw.scenes as Array<Record<string, unknown>>)
        : []
      rawPlannedList.push(...batchScenes)
      plannedScenesCount = Math.min(
        totalScenesCount,
        Math.max(plannedScenesCount + slice.length, rawPlannedList.length),
      )
      const realPlannedPctAfter =
        totalScenesCount > 0 ? Math.round((plannedScenesCount / totalScenesCount) * 100) : null
      emitProgress(
        'storyboard_editorial_architecture',
        `${plannedScenesCount} de ${totalScenesCount} cenas classificadas (ato ${ab + 1}/${totalArchBatches})...`,
        15 + Math.round(((ab + 1) / totalArchBatches) * 30),
        [
          'Direção Cinematográfica',
          'Direção de Fotografia',
          'Performance Musical',
          'Continuidade Visual',
          'Planejamento Narrativo',
          'Edição Audiovisual',
        ],
        {
          hasReliablePercent: realPlannedPctAfter != null,
          realPercent: realPlannedPctAfter,
        },
      )
    }

    plannedScenesCount = totalScenesCount
    emitProgress(
      'building_coverage',
      `Montando cobertura completa da música (${totalScenesCount} cenas sem lacunas temporais)...`,
      46,
      ['Edição Audiovisual', 'Continuidade Visual'],
      { hasReliablePercent: false, realPercent: null },
    )

    const bySegIdx = new Map<number, Record<string, unknown>>()
    rawPlannedList.forEach((item, idx) => {
      const segNum = Number(item.segmentIndex) || idx + 1
      if (!bySegIdx.has(segNum)) bySegIdx.set(segNum, item)
    })

    // Monta estrutura cronológica exata 1..N sobre o backbone (garantindo cobertura 100% sem lacunas)
    // Regra crítica: NUNCA sobrescreve uma cena planejada com cantor cantando ou banda tocando para NARRATIVE_BROLL.
    // Se uma cena rotulada como NARRATIVE_BROLL ainda contiver cantor cantando ou banda tocando, ela é promovida
    // automaticamente para VOCAL_PERFORMANCE ou INSTRUMENTAL_PERFORMANCE (ComfyUI LTX-2.3).
    let vSeq = 0
    let iSeq = 0
    let bSeq = 0
    const ltxPromptRecords = new Map<number, Record<string, unknown>>()
    const compileSceneLtxPrompt = (scene: StoryboardSceneSpec, raw: string) => {
      const dispatch = resolveLtxDispatchPrompt({
        scene: {
          ...scene,
          ltxPrompt: raw,
          attributes: {
            category: scene.category, musicalSection: scene.musicalSection, lyricExcerpt: scene.lyricExcerpt,
            participants: scene.participants, instruments: scene.instruments, emotionalIntensity: scene.emotionalIntensity,
            emotionalExpression: scene.emotionalExpression, cameraMotion: scene.cameraMotion, bodyMotion: scene.bodyMotion,
            framing: scene.framing, cameraAngle: scene.cameraAngle, focalLength: scene.focalLength, lighting: scene.lighting,
          },
        },
        workflowPreset: ctx.run.lipsyncWorkflowPreset,
        captions: ctx.track.captions,
        cuts: ctx.track.cuts,
      })
      scene.ltxPrompt = dispatch.prompt
      ltxPromptRecords.set(scene.sceneNumber, ltxPromptProvenance(dispatch))
    }
    const draftScenes: StoryboardSceneSpec[] = backbone.map((seg, idx) => {
      const planned = bySegIdx.get(seg.segmentIndex) ?? rawPlannedList[idx] ?? {}
      const rawCat = String(planned.category ?? preAssignedCategories?.get(seg.segmentIndex) ?? seg.suggestedCategory)
        .trim()
        .toUpperCase()
      const llmCat: StoryboardSceneCategory =
        rawCat === 'VOCAL_PERFORMANCE' ||
        rawCat === 'INSTRUMENTAL_PERFORMANCE' ||
        rawCat === 'NARRATIVE_BROLL'
          ? rawCat
          : preAssignedCategories?.get(seg.segmentIndex) ?? seg.suggestedCategory
      let category: StoryboardSceneCategory = llmCat

      const plannedParticipants = Array.isArray(planned.participants)
        ? planned.participants.map((p) => String(p).trim()).filter(Boolean)
        : []
      const plannedInstruments = Array.isArray(planned.instruments)
        ? planned.instruments.map((x) => String(x).trim()).filter(Boolean)
        : []
      const requestedRefIds = Array.isArray(planned.referenceIds)
        ? planned.referenceIds.map(String)
        : []

      // Guarda semântica inegociável: se uma cena marcada como NARRATIVE_BROLL retratar cantor cantando ou
      // músicos da banda tocando, jamais roteia para Google Flow Veo — promove imediatamente para ComfyUI LTX-2.3.
      if (category === 'NARRATIVE_BROLL') {
        const brollCheck = detectPerformanceContentInBroll(
          {
            musicalSection: String(planned.musicalSection ?? ''),
            lyricExcerpt: seg.lyricExcerpt,
            participants: plannedParticipants,
            instruments: plannedInstruments,
            referenceIds: requestedRefIds,
            framing: String(planned.framing ?? ''),
            bodyMotion: String(planned.bodyMotion ?? ''),
          },
          {
            singerName,
            bandMemberNames,
            referenceKindsById,
          },
        )
        if (brollCheck.misclassifiedAs !== 'none') {
          const promotedCategory: StoryboardSceneCategory =
            brollCheck.misclassifiedAs === 'VOCAL_PERFORMANCE'
              ? seg.knownInstrumental && hasBandMembers
                ? 'INSTRUMENTAL_PERFORMANCE'
                : 'VOCAL_PERFORMANCE'
              : hasBandMembers
                ? 'INSTRUMENTAL_PERFORMANCE'
                : seg.hasVocalActivity
                  ? 'VOCAL_PERFORMANCE'
                  : 'INSTRUMENTAL_PERFORMANCE'
          logger.warn('ai_studio.storyboard.broll_reclassified_to_comfy', {
            runId: ctx.run.id,
            segmentIndex: seg.segmentIndex,
            from: category,
            to: promotedCategory,
            reasons: brollCheck.reasons,
          })
          category = promotedCategory
        }
      }

      // Invariante: se não houver banda cadastrada nem referências de banda, não inventar INSTRUMENTAL_PERFORMANCE
      if (category === 'INSTRUMENTAL_PERFORMANCE' && !hasBandMembers) {
        category = seg.hasVocalActivity ? 'VOCAL_PERFORMANCE' : 'NARRATIVE_BROLL'
      }
      // A ausência de legendas não invalida uma cena vocal. Só um instrumental confirmado muda a classificação.
      if (category === 'VOCAL_PERFORMANCE' && seg.knownInstrumental) {
        category = hasBandMembers ? 'INSTRUMENTAL_PERFORMANCE' : 'NARRATIVE_BROLL'
      }
      // Veo 3 suporta até 8s: se um segmento > 8.2s for marcado como B-roll, roteia para ComfyUI (exceto 100% B-roll)
      if (
        category === 'NARRATIVE_BROLL' &&
        seg.editDurationSec > 8.2 &&
        (requestedDistribution?.comfyPercent ?? 80) > 0
      ) {
        category = seg.hasVocalActivity
          ? 'VOCAL_PERFORMANCE'
          : hasBandMembers
            ? 'INSTRUMENTAL_PERFORMANCE'
            : 'NARRATIVE_BROLL'
      }

      const videoEngine = engineForStoryboardCategory(category)
      const sceneKind: 'vocal_lipsync' | 'broll' = category === 'NARRATIVE_BROLL' ? 'broll' : 'vocal_lipsync'
      const requiresLipSync = category === 'VOCAL_PERFORMANCE'
      const sceneId =
        category === 'VOCAL_PERFORMANCE'
          ? `V${String((vSeq += 1)).padStart(2, '0')}`
          : category === 'INSTRUMENTAL_PERFORMANCE'
            ? `I${String((iSeq += 1)).padStart(2, '0')}`
            : `B${String((bSeq += 1)).padStart(2, '0')}`

      // Recalcula janela de geração conforme categoria efetiva (B-roll Veo respeita 4..8s; LTX garante margem acústica)
      const ltxWindow =
        category === 'NARRATIVE_BROLL'
          ? null
          : computeLtxAcousticWindow(seg.editStartSec, seg.editEndSec, masterDurationSec)
      const genStartSec = ltxWindow ? ltxWindow.genStartSec : seg.editStartSec
      const genEndSec = ltxWindow ? ltxWindow.genEndSec : seg.editEndSec
      const generationDurationSec = roundTime(Math.max(0.5, genEndSec - genStartSec), 3)
      const syncOffsetSec = ltxWindow ? ltxWindow.syncOffsetSec : 0

      const { referenceIds, referenceLabels } = normalizeSceneReferenceIds(
        requestedRefIds,
        category,
        inv,
        idx,
      )

      const rawIntensity = String(planned.emotionalIntensity ?? 'building').trim().toLowerCase()
      const emotionalIntensity: StoryboardEmotionalIntensity =
        rawIntensity === 'intimate' ||
        rawIntensity === 'building' ||
        rawIntensity === 'peak' ||
        rawIntensity === 'reflective' ||
        rawIntensity === 'resolution'
          ? rawIntensity
          : 'building'

      const fallbackFraming =
        category === 'VOCAL_PERFORMANCE'
          ? idx % 3 === 0
            ? 'Medium Close-Up (peito para cima)'
            : idx % 3 === 1
              ? 'Medium Shot (cintura para cima)'
              : 'Close-Up emocional (ombros e rosto)'
          : category === 'INSTRUMENTAL_PERFORMANCE'
            ? 'Medium Shot focado no músico e mãos no instrumento'
            : 'Plano cinematográfico realista de ambiente, arquitetura e detalhes'

      const fallbackAngle =
        idx % 3 === 0 ? 'Frontal sutil (0°)' : idx % 3 === 1 ? '3/4 esquerda (+25°)' : '3/4 direita (-25°)'
      const fallbackLens =
        category === 'VOCAL_PERFORMANCE'
          ? idx % 2 === 0
            ? '85mm prime f/1.8'
            : '50mm prime f/2.0'
          : category === 'INSTRUMENTAL_PERFORMANCE'
            ? '50mm prime f/2.0'
            : '35mm prime f/2.2'

      return {
        sceneId,
        sceneNumber: idx + 1,
        category,
        videoEngine,
        sceneKind,
        intervalClass: category === 'VOCAL_PERFORMANCE'
          ? (seg.intervalClass === 'instrumental' ? 'lead_vocal' : seg.intervalClass)
          : 'instrumental',
        requiresLipSync,
        editStartSec: seg.editStartSec,
        editEndSec: seg.editEndSec,
        editDurationSec: seg.editDurationSec,
        genStartSec,
        genEndSec,
        generationDurationSec,
        syncOffsetSec,
        audioWindowLabel: formatAudioWindowLabel(genStartSec, genEndSec, syncOffsetSec),
        musicalSection: clampStr(planned.musicalSection || `Bloco ${idx + 1}`, 80),
        emotionalIntensity,
        lyricExcerpt: seg.lyricExcerpt,
        participants:
          category === 'NARRATIVE_BROLL'
            ? []
            : plannedParticipants.length > 0
              ? plannedParticipants
              : category === 'VOCAL_PERFORMANCE'
                ? [singerName]
                : [],
        instruments:
          category === 'NARRATIVE_BROLL'
            ? []
            : plannedInstruments,
        referenceIds,
        referenceLabels,
        spatialPosition: clampStr(
          planned.spatialPosition || ctx.visualBible.stagePositionsRule,
          240,
        ),
        framing: clampStr(planned.framing || fallbackFraming, 140),
        cameraAngle: clampStr(planned.cameraAngle || fallbackAngle, 120),
        focalLength: clampStr(planned.focalLength || fallbackLens, 80),
        cameraMotion: clampStr(
          planned.cameraMotion || 'Movimento sutil e estável de câmera em tripé/dolly suave',
          220,
        ),
        bodyMotion: clampStr(
          planned.bodyMotion ||
            (category === 'VOCAL_PERFORMANCE'
              ? 'Respiração natural, leve balanço orgânico de ombros e expressão vocal sincera'
              : category === 'INSTRUMENTAL_PERFORMANCE'
                ? 'Movimentação rítmica natural de braços, punhos e dedos sobre o instrumento'
                : 'Movimento natural e fisicamente plausível coerente com o ambiente real da cena'),
          260,
        ),
        emotionalExpression: clampStr(planned.emotionalExpression || 'Entrega emotiva contida e sincera', 200),
        lighting: clampStr(planned.lighting || ctx.visualBible.lightingDirection, 260),
        flowPrompt: '',
        ltxPrompt: '',
        veoPrompt: '',
        qcCriteria: [],
        editorialJustification: clampStr(
          planned.editorialJustification ||
            `Sustenta a progressão musical em ${seg.editStartSec.toFixed(1)}s–${seg.editEndSec.toFixed(1)}s mantendo ritmo e continuidade.`,
          360,
        ),
        editorialTransitionNote: planned.editorialTransitionNote
          ? clampStr(planned.editorialTransitionNote, 220)
          : undefined,
      }
    })

    // 3. Engenharia de Prompts em lotes controlados (Google Flow + LTX-2.5 + Veo 3) com concorrência 2 segura
    totalScenesCount = draftScenes.length
    plannedScenesCount = draftScenes.length
    totalPromptsCount = draftScenes.length
    const batchSize = 6
    const totalBatches = Math.ceil(draftScenes.length / batchSize)
    let completedPromptBatches = 0

    const runPromptBatch = async (b: number) => {
      const startIdx = b * batchSize
      const slice = draftScenes.slice(startIdx, startIdx + batchSize)
      const pct = 48 + Math.round(((completedPromptBatches + 0.5) / totalBatches) * 38)
      const hasPromptPctBefore = generatedPromptsCount > 0 && totalPromptsCount > 0
      const realPromptPctBefore = hasPromptPctBefore
        ? Math.round((generatedPromptsCount / totalPromptsCount) * 100)
        : null
      emitProgress(
        'storyboard_prompts',
        `Gerando prompts sincronizados (lote ${b + 1}/${totalBatches} · cenas ${slice[0]!.sceneId}–${slice[slice.length - 1]!.sceneId})...`,
        Math.min(86, pct),
        ['Engenharia de Prompts', 'Direção de Fotografia', 'Continuidade Visual'],
        {
          hasReliablePercent: hasPromptPctBefore,
          realPercent: realPromptPctBefore,
        },
      )

      const batchBrief = slice
        .map((s) =>
          [
            `sceneId="${s.sceneId}" (#${s.sceneNumber}) | category=${s.category} | motor=${s.videoEngine} | edit=${s.editStartSec.toFixed(2)}s->${s.editEndSec.toFixed(2)}s (${s.editDurationSec.toFixed(2)}s) | gen=${s.generationDurationSec.toFixed(2)}s`,
            `  secao="${s.musicalSection}" | intensidade=${s.emotionalIntensity} | participantes=[${s.participants.join(', ')}] | instrumentos=[${s.instruments.join(', ')}]`,
            `  referencias=[${s.referenceIds.map((id, k) => {
              const node = inv.byId.get(id)
              const tag = node?.bracketTag ? ` alias=${node.bracketTag}` : ''
              return `${id}${tag} (${s.referenceLabels[k]})`
            }).join('; ')}]`,
            `  posicao="${s.spatialPosition}" | framing="${s.framing}" | angulo="${s.cameraAngle}" | lente="${s.focalLength}"`,
            `  cameraMotion="${s.cameraMotion}" | bodyMotion="${s.bodyMotion}" | expressao="${s.emotionalExpression}" | luz="${s.lighting}"`,
            `  justificativaEditorial="${s.editorialJustification}"`,
          ].join('\n'),
        )
        .join('\n\n')

      const promptStep = [
        'Você é o Especialista em Engenharia de Prompts Cinematográficos da ETAPA 5 do Atlas AI Studio.',
        `Redija prompts profissionais, detalhados e ÚNICOS em INGLÊS para o lote ${b + 1}/${totalBatches} de cenas abaixo, sem frases genéricas ou repetitivas.`,
        '',
        `=== CONTEXTO DA BÍBLIA VISUAL (MANTENHA CONTINUIDADE 100% FIEL) ===`,
        `Cenário: ${clampStr(ctx.visualBible.geographyAndFloorPlan, 550)}`,
        `Iluminação: ${clampStr(ctx.visualBible.lightingDirection, 450)}`,
        `Figurinos aprovados: ${JSON.stringify(ctx.visualBible.wardrobeByRole ?? {})}`,
        `Microfone aprovado: ${clampStr(ctx.visualBible.microphoneSpec ?? '', 300)}`,
        distinctiveMarks.length > 0 ? `Marcas permanentes (preservar sem espelhar): ${distinctiveMarks.join('; ')}` : '',
        `Modelo de imagem Google Flow: ${ctx.run.imageModel || 'Nano Banana Pro'}`,
        `Modalidade Veo 3 selecionada na conta: ${brollModelLabel}`,
        '',
        '=== REGRAS RÍGIDAS POR MOTOR ===',
        '1. flowPrompt (OBRIGATÓRIO em TODAS as cenas — frame inicial em inglês para Google Flow):',
        '   - Descreva uma fotografia cinematográfica 35mm fotorrealista natural preservando rigorosamente a identidade física, figurino aprovado, cenário da Bíblia Visual, microfone, posição espacial e ATMOSFERA LIMPA (sem floating particles, airborne dust, dust motes, sparkles, glowing embers, added haze, artificial fog ou exaggerated volumetric light beams — salvo fenômeno natural real previsto no conceito).',
        '   - CITE EXPLICITAMENTE os aliases reais em colchetes `[alias]` das referências vinculadas desta cena (ex.: `[cantor]`, `[cantor_character_sheet]`, `[microfone]`, `[cenario_persp_1]`, `[plano_geral_palco]`, `[banda]`), sem inventar aliases inexistentes e sem depender apenas do nome textual do artista.',
        '   - NÃO use negative prompt (proibido "negative prompt", "--no").',
        '   - Em VOCAL_PERFORMANCE: explicite Medium Close-Up (chest-up), Medium Shot (waist-up) ou Close-Up com rosto e boca claramente visíveis e microfone posicionado sem obstruir a boca.',
        '   - Em NARRATIVE_BROLL: descreva EXCLUSIVAMENTE B-roll live-action cinematográfico puro (arquitetura, paisagem, iluminação natural motivada, natureza, objetos simbólicos ou narrativa visual) com ar limpo e fotografia realista, SEM mostrar o cantor cantando e SEM mostrar músicos da banda tocando instrumentos (esses pertencem exclusivamente ao ComfyUI LTX-2.3).',
        '2. ltxPrompt (OBRIGATÓRIO em VOCAL_PERFORMANCE e INSTRUMENTAL_PERFORMANCE; OBRIGATORIAMENTE string vazia "" em NARRATIVE_BROLL):',
        '   - Parágrafo cinematográfico detalhado em INGLÊS cobrindo os 7 eixos: (1) cenário real da Bíblia Visual, (2) figurino aprovado, (3) iluminação naturalista com temperaturas de cor e atmosfera limpa, (4) expressão vocal/respiração/boca clara em VOCAL_PERFORMANCE OU biomecânica detalhada de mãos/dedos/braços/punhos/interação física com o instrumento + boca naturalmente fechada em INSTRUMENTAL_PERFORMANCE, (5) movimento corporal orgânico, (6) câmera estável e lente segura sem crash zoom/orbit/whip pan, (7) preservação fiel do rosto, barba, cabelo e tatuagens sem espelhamento.',
        '   - PROIBIDO colchetes [tag] e PROIBIDO transcrever trechos da letra da música dentro do ltxPrompt.',
        '3. veoPrompt (OBRIGATÓRIO em NARRATIVE_BROLL; OBRIGATORIAMENTE string vazia "" em VOCAL_PERFORMANCE e INSTRUMENTAL_PERFORMANCE):',
        '   - Prompt live-action cinematográfico realista em INGLÊS com ações visuais fisicamente plausíveis, atmosfera limpa e clara, iluminação consistente e continuidade com o ambiente da produção. PROIBIDO ABSOLUTO introduzir partículas flutuantes artificiais, poeira suspensa decorativa, brasas/faíscas soltas, névoa/fumaça artificial ou raios volumétricos exagerados (preservar apenas fenômenos naturais reais previstos na cena). PROIBIDO ABSOLUTO mostrar o cantor cantando, microfone vocal em uso ou músicos da banda tocando instrumentos.',
        '4. qcCriteria: 3 a 5 critérios objetivos em português específicos desta cena para aprovação visual posterior.',
        '',
        `=== CENAS DO LOTE ${b + 1}/${totalBatches} ===`,
        batchBrief,
        '',
        'IMPORTANTE: NÃO invoque ferramentas, NÃO leia arquivos do disco e NÃO execute comandos. Todos os dados necessários já estão neste prompt — seja objetivo, cinematográfico e preciso e retorne EXCLUSIVAMENTE JSON válido no schema solicitado.',
      ]
        .filter(Boolean)
        .join('\n')

      const promptBatchStartedAt = Date.now()
      let promptsRaw: Record<string, unknown>
      try {
        promptsRaw = await this.agy.runAiStudioStructuredStep({
          schemaFile: `etapa5-storyboard-prompts-batch-${b + 1}.json`,
          schema: STORYBOARD_PROMPTS_BATCH_JSON_SCHEMA,
          prompt: promptStep,
          invalidMessage: `Falha ao gerar prompts cinematográficos do lote ${b + 1}/${totalBatches}.`,
          timeoutMs: 180_000,
          printTimeout: '3m',
          effort: 'low',
          trackLiveness: true,
          requestKey: `storyboard-prompts:${ctx.run.id}:batch-${b + 1}/${totalBatches}`,
          signal: ctx.signal,
          inactivityTimeoutMs: 180_000,
          softStillRunningMs: 45_000,
          heartbeatIntervalMs: 20_000,
          maxWallClockMs: 12 * 60_000,
          maxResumeAttempts: 1,
          maxFreshRetries: 1,
          onStatus: (ev) => {
            if (ev.phase === 'still_processing' || ev.phase === 'recovering' || ev.phase === 'retrying') {
              emitProgress(
                'storyboard_prompts',
                `Prompts lote ${b + 1}/${totalBatches}: ${ev.message}`,
                Math.min(86, pct),
                ['Engenharia de Prompts', 'Direção de Fotografia', 'Continuidade Visual'],
                {
                  hasReliablePercent: hasPromptPctBefore,
                  realPercent: realPromptPctBefore,
                },
              )
            }
          },
          validateResult: (data) => {
            const list = Array.isArray(data.prompts) ? data.prompts : []
            const validCount = list.filter(
              (item) =>
                item &&
                typeof item === 'object' &&
                typeof (item as Record<string, unknown>).flowPrompt === 'string' &&
                String((item as Record<string, unknown>).flowPrompt).trim().length > 0,
            ).length
            const minRequired = slice.length <= 1 ? 1 : Math.ceil(slice.length * 0.75)
            if (validCount < minRequired) {
              return {
                valid: false,
                reason: `Lote de prompts ${b + 1}/${totalBatches} veio incompleto (${validCount}/${slice.length} prompts válidos).`,
                recoverable: true,
              }
            }
            return { valid: true }
          },
        })
      } catch (err) {
        logger.error('ai_studio.storyboard.prompts_batch_failed', {
          runId: ctx.run.id,
          batch: `${b + 1}/${totalBatches}`,
          scenesRequested: slice.length,
          durationMs: Date.now() - promptBatchStartedAt,
          error: err instanceof Error ? err.message : String(err),
        })
        throw err
      }
      logger.info('ai_studio.storyboard.prompts_batch_done', {
        runId: ctx.run.id,
        batch: `${b + 1}/${totalBatches}`,
        scenesRequested: slice.length,
        durationMs: Date.now() - promptBatchStartedAt,
      })

      const returnedList = Array.isArray(promptsRaw.prompts)
        ? (promptsRaw.prompts as Array<Record<string, unknown>>)
        : []
      const bySceneId = new Map<string, Record<string, unknown>>()
      returnedList.forEach((p, idx) => {
        const sid = String(p.sceneId ?? slice[idx]?.sceneId ?? '').trim()
        if (sid) bySceneId.set(sid, p)
      })

      const storyboardRealismContext = [
        ctx.approvedConcept.title,
        ctx.approvedConcept.artisticConcept,
        ctx.approvedConcept.summaryScript,
        ctx.visualBible.visualConceptSummary,
        ctx.visualBible.geographyAndFloorPlan,
        ctx.visualBible.lightingDirection,
      ]
        .filter(Boolean)
        .join(' | ')

      for (const sc of slice) {
        const res = bySceneId.get(sc.sceneId)
        const rawFlow = withoutLtxLiteralLyric(String(res?.flowPrompt ?? ''), sc.lyricExcerpt).trim()
        const sceneContext = `${storyboardRealismContext} | ${sc.lighting} | ${sc.editorialJustification}`
        sc.flowPrompt = rawFlow
          ? applyGlobalImageRealismPolicy({
              prompt: rawFlow,
              artisticContext: sceneContext,
            }).prompt
          : ''
        const rawLtxPrompt =
          sc.category === 'NARRATIVE_BROLL'
            ? ''
            : String(res?.ltxPrompt ?? '').trim()
        if (sc.category !== 'NARRATIVE_BROLL') {
          compileSceneLtxPrompt(sc, rawLtxPrompt)
        } else {
          sc.ltxPrompt = ''
        }
        const rawVeo =
          sc.category === 'NARRATIVE_BROLL'
            ? withoutLtxLiteralLyric(String(res?.veoPrompt ?? ''), sc.lyricExcerpt).trim()
            : ''
        sc.veoPrompt = rawVeo
          ? applyGlobalVeo3RealismPolicy({
              prompt: rawVeo,
              artisticContext: sceneContext,
            }).prompt
          : ''
        sc.qcCriteria = Array.isArray(res?.qcCriteria)
          ? res.qcCriteria.map((c) => String(c).trim()).filter(Boolean)
          : [
              'Preservar continuidade espacial, iluminação naturalista, atmosfera limpa (sem partículas ou raios artificiais) e paleta da Bíblia Visual aprovada',
              sc.category === 'VOCAL_PERFORMANCE'
                ? 'Rosto, boca e marcas físicas permanentes 100% visíveis e fiéis para LipSync'
                : sc.category === 'INSTRUMENTAL_PERFORMANCE'
                  ? 'Anatomia natural de mãos, dedos e interação física realista com o instrumento oficial'
                  : 'Movimento live-action fisicamente plausível, ar limpo e coerência narrativa com a mensagem da música',
            ]
      }
      completedPromptBatches += 1
      generatedPromptsCount = Math.min(totalPromptsCount, generatedPromptsCount + slice.length)
      const realPromptPctAfter =
        totalPromptsCount > 0 ? Math.round((generatedPromptsCount / totalPromptsCount) * 100) : null
      emitProgress(
        'storyboard_prompts',
        `${generatedPromptsCount} de ${totalPromptsCount} prompts gerados (${completedPromptBatches}/${totalBatches} lotes)...`,
        Math.min(88, 48 + Math.round((completedPromptBatches / totalBatches) * 40)),
        ['Engenharia de Prompts', 'Direção de Fotografia', 'Continuidade Visual'],
        {
          hasReliablePercent: realPromptPctAfter != null,
          realPercent: realPromptPctAfter,
        },
      )
    }

    for (let b = 0; b < totalBatches; b += 2) {
      const pair = [b]
      if (b + 1 < totalBatches) pair.push(b + 1)
      await Promise.all(pair.map((idx) => runPromptBatch(idx)))
    }

    // 4. Validação determinística + reparo direcionado se houver qualquer violação bloqueante
    emitProgress(
      'storyboard_validation',
      'Validando continuidade visual, cobertura temporal 100%, separação de motores e consistência de prompts...',
      90,
      ['Controle de Qualidade', 'Continuidade Visual', 'Edição Audiovisual'],
      { hasReliablePercent: false, realPercent: null },
    )

    let validation = validateStoryboardPlan({
      scenes: draftScenes,
      masterDurationSec,
      format: ctx.approvedConcept.format,
      validReferenceIds: inv.validIds,
      distinctiveMarks,
      singerName,
      bandMemberNames,
      referenceKindsById,
    })

    const errorSceneNumbers = new Set(
      validation.issues
        .filter((i) => i.severity === 'error' && i.sceneNumber != null)
        .map((i) => i.sceneNumber!),
    )

    if (errorSceneNumbers.size > 0 && errorSceneNumbers.size <= 10) {
      const brokenScenes = draftScenes.filter((s) => errorSceneNumbers.has(s.sceneNumber))
      const repairPrompt = [
        'Corrija EXCLUSIVAMENTE os apontamentos bloqueantes nas cenas listadas abaixo mantendo 100% de fidelidade à Bíblia Visual:',
        brokenScenes
          .map((s) => {
            const scIssues = validation.issues
              .filter((i) => i.sceneNumber === s.sceneNumber && i.severity === 'error')
              .map((i) => `- [${i.code}] ${i.message}`)
              .join('\n')
            return `sceneId="${s.sceneId}" | category=${s.category} | framing="${s.framing}"\nErros:\n${scIssues}\nflowPrompt atual: ${s.flowPrompt}\nltxPrompt atual: ${s.ltxPrompt}\nveoPrompt atual: ${s.veoPrompt}`
          })
          .join('\n\n'),
        'Regras: VOCAL_PERFORMANCE exige Medium Close-Up/Medium Shot/Close-Up com rosto e boca visíveis, ltxPrompt completo em inglês e veoPrompt vazio "". INSTRUMENTAL_PERFORMANCE exige ltxPrompt completo com mãos/dedos/braços e veoPrompt vazio "". NARRATIVE_BROLL exige B-roll puro (SEM cantor cantando e SEM músicos da banda tocando), veoPrompt cinematográfico e ltxPrompt vazio "".',
        'IMPORTANTE: NÃO invoque ferramentas, NÃO leia arquivos do disco e NÃO execute comandos. Retorne EXCLUSIVAMENTE JSON válido no schema solicitado.',
      ].join('\n\n')

      try {
        const repairedRaw = await this.agy.runAiStudioStructuredStep({
          schemaFile: 'etapa5-storyboard-repair.json',
          schema: STORYBOARD_PROMPTS_BATCH_JSON_SCHEMA,
          prompt: repairPrompt,
          invalidMessage: 'Falha no reparo direcionado do storyboard.',
          timeoutMs: 180_000,
          printTimeout: '3m',
          effort: 'low',
          trackLiveness: true,
          requestKey: `storyboard-repair:${ctx.run.id}`,
          signal: ctx.signal,
          inactivityTimeoutMs: 180_000,
          maxWallClockMs: 10 * 60_000,
          maxResumeAttempts: 1,
          maxFreshRetries: 1,
        })
        const repairedList = Array.isArray(repairedRaw.prompts)
          ? (repairedRaw.prompts as Array<Record<string, unknown>>)
          : []
        const repairRealismContext = [
          ctx.approvedConcept.title,
          ctx.approvedConcept.artisticConcept,
          ctx.visualBible.visualConceptSummary,
          ctx.visualBible.geographyAndFloorPlan,
          ctx.visualBible.lightingDirection,
        ]
          .filter(Boolean)
          .join(' | ')
        for (const item of repairedList) {
          const target = draftScenes.find((s) => s.sceneId === String(item.sceneId ?? '').trim())
          if (!target) continue
          const targetCtx = `${repairRealismContext} | ${target.lighting} | ${target.editorialJustification}`
          if (typeof item.flowPrompt === 'string' && item.flowPrompt.trim()) {
            const rawRepairedFlow = withoutLtxLiteralLyric(item.flowPrompt, target.lyricExcerpt).trim()
            target.flowPrompt = applyGlobalImageRealismPolicy({
              prompt: rawRepairedFlow,
              artisticContext: targetCtx,
            }).prompt
          }
          if (target.category === 'NARRATIVE_BROLL') {
            target.ltxPrompt = ''
            if (typeof item.veoPrompt === 'string' && item.veoPrompt.trim()) {
              const rawRepairedVeo = withoutLtxLiteralLyric(item.veoPrompt, target.lyricExcerpt).trim()
              target.veoPrompt = applyGlobalVeo3RealismPolicy({
                prompt: rawRepairedVeo,
                artisticContext: targetCtx,
              }).prompt
            }
          } else {
            target.veoPrompt = ''
            if (typeof item.ltxPrompt === 'string' && item.ltxPrompt.trim()) {
              compileSceneLtxPrompt(target, item.ltxPrompt.trim())
            }
          }
          if (Array.isArray(item.qcCriteria) && item.qcCriteria.length > 0) {
            target.qcCriteria = item.qcCriteria.map((c) => String(c).trim()).filter(Boolean)
          }
        }
        validation = validateStoryboardPlan({
          scenes: draftScenes,
          masterDurationSec,
          format: ctx.approvedConcept.format,
          validReferenceIds: inv.validIds,
          distinctiveMarks,
          spatialMap: stageSpatialMap,
          singerName,
          bandMemberNames,
          referenceKindsById,
        })
      } catch (repairErr) {
        logger.warn('ai_studio.storyboard.repair_skipped', {
          runId: ctx.run.id,
          error: repairErr instanceof Error ? repairErr.message : String(repairErr),
        })
      }
    }

    // Rede de segurança determinística final pós-prompts/reparo:
    // se QUALQUER cena NARRATIVE_BROLL ainda retratar cantor cantando ou banda tocando nos prompts finais,
    // reclassifica imediatamente para ComfyUI LTX-2.3 (VOCAL_PERFORMANCE ou INSTRUMENTAL_PERFORMANCE)
    // para que NENHUMA performance vocal ou de banda jamais seja enviada ao Google Flow Veo.
    let reclassifiedAfterPrompts = false
    for (let idx = 0; idx < draftScenes.length; idx += 1) {
      const sc = draftScenes[idx]!
      if (sc.category !== 'NARRATIVE_BROLL') continue
      const finalCheck = detectPerformanceContentInBroll(sc, {
        singerName,
        bandMemberNames,
        referenceKindsById,
      })
      if (finalCheck.misclassifiedAs === 'none') continue
      const promotedCat: StoryboardSceneCategory =
        finalCheck.misclassifiedAs === 'VOCAL_PERFORMANCE'
          ? 'VOCAL_PERFORMANCE'
          : hasBandMembers
            ? 'INSTRUMENTAL_PERFORMANCE'
            : sc.lyricExcerpt.trim()
              ? 'VOCAL_PERFORMANCE'
              : 'INSTRUMENTAL_PERFORMANCE'
      sc.category = promotedCat
      sc.videoEngine = 'comfy_ltx25'
      sc.sceneKind = 'vocal_lipsync'
      sc.requiresLipSync = promotedCat === 'VOCAL_PERFORMANCE'
      sc.intervalClass = promotedCat === 'VOCAL_PERFORMANCE' ? 'lead_vocal' : 'instrumental'
      const win = computeLtxAcousticWindow(sc.editStartSec, sc.editEndSec, masterDurationSec)
      sc.genStartSec = win.genStartSec
      sc.genEndSec = win.genEndSec
      sc.generationDurationSec = roundTime(Math.max(0.5, win.genEndSec - win.genStartSec), 3)
      sc.syncOffsetSec = win.syncOffsetSec
      sc.audioWindowLabel = formatAudioWindowLabel(win.genStartSec, win.genEndSec, win.syncOffsetSec)
      const normRefs = normalizeSceneReferenceIds(sc.referenceIds, promotedCat, inv, idx)
      sc.referenceIds = normRefs.referenceIds
      sc.referenceLabels = normRefs.referenceLabels
      sc.veoPrompt = ''
      compileSceneLtxPrompt(sc, sc.ltxPrompt || '')
      reclassifiedAfterPrompts = true
      logger.warn('ai_studio.storyboard.post_prompt_broll_reclassified_to_comfy', {
        runId: ctx.run.id,
        sceneNumber: sc.sceneNumber,
        previousSceneId: sc.sceneId,
        promotedCategory: promotedCat,
        reasons: finalCheck.reasons,
      })
    }
    if (reclassifiedAfterPrompts) {
      let vC = 0
      let iC = 0
      let bC = 0
      for (const sc of draftScenes) {
        sc.sceneId =
          sc.category === 'VOCAL_PERFORMANCE'
            ? `V${String((vC += 1)).padStart(2, '0')}`
            : sc.category === 'INSTRUMENTAL_PERFORMANCE'
              ? `I${String((iC += 1)).padStart(2, '0')}`
              : `B${String((bC += 1)).padStart(2, '0')}`
      }
      validation = validateStoryboardPlan({
        scenes: draftScenes,
        masterDurationSec,
        format: ctx.approvedConcept.format,
        validReferenceIds: inv.validIds,
        distinctiveMarks,
        spatialMap: stageSpatialMap,
        singerName,
        bandMemberNames,
        referenceKindsById,
      })
    }

    const editorialDecisionsByScene = new Map(
      planMusicalEditorialDecisions(draftScenes).map((dec) => [dec.sceneNumber, dec]),
    )

    // 5. Finalização: persistência atômica no SQLite + artefatos isolados (0 créditos consumidos, 0 gerações disparadas)
    emitProgress(
      'finalizing_storyboard',
      `Finalizando storyboard (${draftScenes.length} cenas) e salvando artefatos da produção...`,
      96,
      ['Edição Audiovisual', 'Controle de Qualidade'],
      { hasReliablePercent: false, realPercent: null },
    )

    aiStudioRepository.saveStoryboardScenes({
      ownerUserId: ctx.ownerUserId,
      runId: ctx.run.id,
      projectId: ctx.projectId,
      scenes: draftScenes.map((sc) => ({
        sceneId: sc.sceneId,
        sceneNumber: sc.sceneNumber,
        sceneKind: sc.sceneKind,
        intervalClass: sc.intervalClass,
        requiresLipSync: sc.requiresLipSync,
        editStartSec: sc.editStartSec,
        editEndSec: sc.editEndSec,
        genStartSec: sc.genStartSec,
        genEndSec: sc.genEndSec,
        syncOffsetSec: sc.syncOffsetSec,
        flowPrompt: sc.flowPrompt,
        ltxPrompt: sc.ltxPrompt,
        veoPrompt: sc.veoPrompt,
        status: validation.valid ? 'validated' : 'planned_provisional',
        attributes: {
          sceneId: sc.sceneId,
          category: sc.category,
          videoEngine: sc.videoEngine,
          ltxPromptProvenance: ltxPromptRecords.get(sc.sceneNumber) ?? null,
          performanceMode:
            sc.category === 'VOCAL_PERFORMANCE'
              ? 'vocal_lipsync'
              : sc.category === 'INSTRUMENTAL_PERFORMANCE'
                ? 'instrumental_performance'
                : 'broll',
          generationDurationSec: sc.generationDurationSec,
          audioWindowLabel: sc.audioWindowLabel,
          musicalSection: sc.musicalSection,
          emotionalIntensity: sc.emotionalIntensity,
          songExcerpt: sc.lyricExcerpt,
          lyricExcerpt: sc.lyricExcerpt,
          participants: sc.participants,
          instruments: sc.instruments,
          referenceIds: sc.referenceIds,
          referenceLabels: sc.referenceLabels,
          spatialPosition: sc.spatialPosition,
          framing: sc.framing,
          cameraAngle: sc.cameraAngle,
          focalLength: sc.focalLength,
          cameraMotion: sc.cameraMotion,
          cinematographyPlan: normalizeShotCinematographyPlan(sc),
          editorialDecision: editorialDecisionsByScene.get(sc.sceneNumber) ?? null,
          bodyMotion: sc.bodyMotion,
          emotionalExpression: sc.emotionalExpression,
          lighting: sc.lighting,
          qcCriteria: sc.qcCriteria,
          editorialJustification: sc.editorialJustification,
          editorialTransitionNote: sc.editorialTransitionNote ?? null,
        },
      })),
    })

    const estimates = computeStoryboardProductionEstimates({
      scenes: draftScenes,
      imageModelId:
        ctx.run.productionConfig?.sceneImageModel?.trim() ||
        ctx.run.imageModel?.trim() ||
        'Nano Banana Pro',
      brollModelId: ctx.run.brollModel?.trim() || '',
      accountCapabilities: ctx.accountCapabilities ?? null,
      requestedComfyScenePercent: requestedDistribution?.comfyPercent ?? null,
      distributionNotes,
    })

    // Artefatos isolados em disco (03_Direcao, 05_Prompts, 08_Editor)
    const artifactsWritten: string[] = []
    if (ctx.projectFolderPath?.trim()) {
      try {
        const layout = ensureAiStudioProjectLayout(ctx.projectFolderPath)
        const storyboardArtifact = writeAtomicJsonArtifact(
          layout.rootDir,
          '03_Direcao',
          'storyboard-complete.json',
          {
            generatedAt: new Date().toISOString(),
            runId: ctx.run.id,
            projectId: ctx.projectId,
            projectName: ctx.projectName,
            masterDurationSec,
            editingStrategySummary,
            cinematographicBlueprint,
            stageSpatialMap,
            estimates,
            validation,
            scenes: draftScenes,
          },
        )
        artifactsWritten.push(storyboardArtifact.relativePath)

        const promptsJsonArtifact = writeAtomicJsonArtifact(
          layout.rootDir,
          '05_Prompts',
          'scene-prompts.json',
          {
            generatedAt: new Date().toISOString(),
            imageModel: ctx.run.imageModel || 'Nano Banana Pro',
            brollModel: ctx.run.brollModel || '',
            lipsyncEngine: ctx.run.lipsyncWorkflowPreset || 'ltx-2.5',
            scenes: draftScenes.map((s) => ({
              sceneId: s.sceneId,
              sceneNumber: s.sceneNumber,
              category: s.category,
              videoEngine: s.videoEngine,
              referenceIds: s.referenceIds,
              flowPrompt: s.flowPrompt,
              ltxPrompt: s.ltxPrompt,
              ltxPromptProvenance: ltxPromptRecords.get(s.sceneNumber) ?? null,
              veoPrompt: s.veoPrompt,
              qcCriteria: s.qcCriteria,
            })),
          },
        )
        artifactsWritten.push(promptsJsonArtifact.relativePath)

        const promptsTxt = draftScenes
          .map((s) =>
            [
              `=== ${s.sceneId} (#${s.sceneNumber}) · ${s.category} · ${s.videoEngine} · ${s.editStartSec.toFixed(2)}s→${s.editEndSec.toFixed(2)}s ===`,
              `Seção: ${s.musicalSection} | Framing: ${s.framing} | Ângulo: ${s.cameraAngle} | Lente: ${s.focalLength}`,
              `Referências: ${s.referenceIds.join(', ')}`,
              `[GOOGLE FLOW FRAME]\n${s.flowPrompt}`,
              s.ltxPrompt ? `[COMFYUI LTX-2.5]\n${s.ltxPrompt}` : '',
              s.veoPrompt ? `[GOOGLE FLOW VEO 3]\n${s.veoPrompt}` : '',
            ]
              .filter(Boolean)
              .join('\n'),
          )
          .join('\n\n')
        const promptsTxtArtifact = writeAtomicTextArtifact(
          layout.rootDir,
          '05_Prompts',
          'scene-prompts-all.txt',
          promptsTxt,
        )
        artifactsWritten.push(promptsTxtArtifact.relativePath)

        const editPlanArtifact = writeAtomicJsonArtifact(
          layout.rootDir,
          '08_Editor',
          'editing-plan.json',
          {
            generatedAt: new Date().toISOString(),
            masterAudioPreserved: true,
            masterDurationSec,
            editingStrategySummary,
            timelineCuts: draftScenes.map((s) => ({
              sceneId: s.sceneId,
              sceneNumber: s.sceneNumber,
              category: s.category,
              videoEngine: s.videoEngine,
              editStartSec: s.editStartSec,
              editEndSec: s.editEndSec,
              genStartSec: s.genStartSec,
              genEndSec: s.genEndSec,
              syncOffsetSec: s.syncOffsetSec,
              editorialJustification: s.editorialJustification,
              editorialTransitionNote: s.editorialTransitionNote ?? null,
            })),
          },
        )
        artifactsWritten.push(editPlanArtifact.relativePath)
      } catch (artifactErr) {
        logger.warn('ai_studio.storyboard.artifacts_write_failed', {
          runId: ctx.run.id,
          error: artifactErr instanceof Error ? artifactErr.message : String(artifactErr),
        })
      }
    }

    aiStudioRepository.recordDecisionEvent({
      ownerUserId: ctx.ownerUserId,
      projectId: ctx.projectId,
      runId: ctx.run.id,
      targetKind: 'scene',
      targetId: `storyboard-${ctx.run.id}`,
      decision: 'approved',
      reason: `Storyboard completo planejado automaticamente (${draftScenes.length} cenas: ${estimates.vocalPerformanceCount} Vocal, ${estimates.instrumentalPerformanceCount} Instrumental, ${estimates.narrativeBrollCount} B-roll · cobertura ${estimates.totalEditorialDurationSec}s/${masterDurationSec}s).`,
      diff: {
        totalScenes: draftScenes.length,
        vocalPerformanceCount: estimates.vocalPerformanceCount,
        instrumentalPerformanceCount: estimates.instrumentalPerformanceCount,
        narrativeBrollCount: estimates.narrativeBrollCount,
        coverageGapSec: validation.coverageGapSec,
        valid: validation.valid,
        creditsSpent: 0,
      },
      actor: 'delegated_ai',
    })

    plannedScenesCount = draftScenes.length
    totalScenesCount = draftScenes.length
    generatedPromptsCount = draftScenes.length
    totalPromptsCount = draftScenes.length

    emitProgress(
      'completed',
      `Storyboard completo concluído: ${draftScenes.length} cenas (${estimates.vocalPerformanceCount} Cantor · ${estimates.instrumentalPerformanceCount} Banda · ${estimates.narrativeBrollCount} B-roll) cobrindo 100% da música.`,
      100,
      [],
      { hasReliablePercent: true, realPercent: 100 },
    )

    return {
      scenes: draftScenes,
      validation,
      estimates,
      editingStrategySummary,
      artifactsWritten,
    }
  }
}

export const defaultAiStudioStoryboardService = new AiStudioStoryboardService()
