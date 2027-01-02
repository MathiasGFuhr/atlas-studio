import { TRANSITION_INTENTS, buildTransitionVocabularyLines, pickTransitionPalette } from '../editor/transitionVocabulary'
import { NO_ATLAS_VIDEO_BRANDING_RULE } from '../editor/brandPolicy'
import { CinematicBookendJudgmentSchema, CinematicBookendPlanSchema } from './cinematicBookends'
import { toJSONSchema } from 'zod'
import { creativeDirectionComparisonJsonSchema, verifyCreativeDirectionComparison } from './creativeDirectionComparison'
/**
 * Fase 9 — Laboratório de Montagem, Direção Aberta Sem Receitas Fixas,
 * Ciclo Autônomo de Refinamento (limitado) e Controle de Qualidade Profissional (17 critérios).
 */

import type { EditingDirectorProvider } from '../agents/claude'
import {
  clipDuration,
  clipEnd,
  createEditorId,
  insertEffectClip,
  insertTextClip,
  isEffectClip,
  isPlaceholderClip,
  isTextClip,
  mediaTimelineDuration,
  splitClip,
  updateClip,
} from '../editor/timelineOps'
import type { EditorAsset, EditorClip, EditorClipColorGrade, EditorTimeline } from '../editor/types'
import { buildCompactToolkitSummaryForDirector, type CreativeToolkitSnapshot } from './capabilityRegistry'
import type {
  ArtistRepetitionDiagnosis,
  OriginalCinematicDirectionBrief,
} from './cinematicMemory'
import { instructionResultsSchema } from './directorInstructionTrace'
import type { CinematographicResearchReference } from './stockAndResearch'
import { extractTimelineStructuralSignature } from './editingAudit'
import { auditPostProductionAtmosphericOveruse } from '../aiStudio/photographicRealismPolicy'
import type {
  ClipVisualAnalysisMetrics,
  ProviderAdaptiveMediaPackage,
  RichMusicalEditingMap,
  TimelineVisualContinuityReport,
} from './mediaAndMusicIntelligence'

export interface MontageVariantCriteriaScores {
  emotionalImpact: number
  continuity: number
  rhythm: number
  narrativeClarity: number
  expressiveness: number
  identity: number
  visualQuality: number
  originality: number
  musicalFit: number
}

export interface MontageVariantCandidate {
  variantId: string
  label: string
  approachKind: 'restrained_purity' | 'bespoke_direction' | 'expressive_expanded'
  rationale: string
  timeline: EditorTimeline
  previewSegmentRangeSec: { start: number; end: number }
  renderedPreviewPath: string | null
  previewInspected: boolean
  criteria: MontageVariantCriteriaScores
  weightedScore: number
}

export interface MontageComparisonReport {
  experimentSection: string
  comparedVariants: MontageVariantCandidate[]
  winnerVariantId: string
  selectionRationale: string
  createdAt: string
}

export interface ProfessionalQcCriteriaScores {
  musicalFidelity: number
  artistIdentity: number
  narrativeCoherence: number
  editingRhythm: number
  spatialContinuity: number
  visualContinuity: number
  originality: number
  naturalness: number
  lipSyncIntegrity: number
  footageQuality: number
  colorGrading: number
  legibility: number
  effectsQuality: number
  emotionalImpact: number
  absenceOfExcessiveRepetition: number
  absenceOfArtifacts: number
  technicalIntegrity: number
}

export interface ProfessionalQcDefect {
  code: string
  severity: 'error' | 'warning'
  criterion: keyof ProfessionalQcCriteriaScores
  message: string
  autoFixable: boolean
  clipId?: string
}

export interface ProfessionalQcScorecard {
  approved: boolean
  realInspectionPerformed: boolean
  overallScore: number
  criteria: ProfessionalQcCriteriaScores
  criterionWeights?: import('./audiovisualFormat').AudiovisualQcWeights
  defects: ProfessionalQcDefect[]
  summary: string
}

export interface AutonomousRefinementCycleLog {
  cycleNumber: number
  actionsApplied: string[]
  qcScoreBefore: number
  qcScoreAfter: number
  stoppedReason: 'criteria_met' | 'no_meaningful_improvement' | 'max_cycles_reached' | 'continuing'
}

function clamp(v: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, v))
}

function round2(v: number): number {
  return Math.round(v * 100) / 100
}

function isProtectedClip(clip: EditorClip, timeline: EditorTimeline): boolean {
  if (clip.locked || clip.aiSlot?.manuallyLockedVersion || clip.aiSlot?.slotStatus === 'manually_edited') {
    return true
  }
  const track = timeline.tracks.find((t) => t.id === clip.trackId)
  return Boolean(track?.locked || track?.kind === 'audio')
}

function isVocalOrLipsyncClip(clip: EditorClip, timeline: EditorTimeline): boolean {
  if (clip.aiSlot?.sceneKind === 'vocal') return true
  const track = timeline.tracks.find((t) => t.id === clip.trackId)
  return Boolean(track && /vocal|lipsync|cantor|principal/i.test(track.name) && !/b-?roll/i.test(track.name))
}

/**
 * Schema JSON aberto para a resposta do Diretor Cinematográfico (usado no Antigravity e
 * referência estruturada para Claude/Codex). Diferente do schema legado fechado, permite
 * direção autoral completa, consultas de stock, novos B-rolls Flow, composições personalizadas,
 * tipografia e color grading contextual.
 */
export const OPEN_CREATIVE_DIRECTOR_RESPONSE_SCHEMA = {
  type: 'object',
  properties: {
    cinematicBookends: toJSONSchema(CinematicBookendPlanSchema, { target: 'draft-7' }),
    cinematicBookendJudgment: toJSONSchema(CinematicBookendJudgmentSchema, { target: 'draft-7' }),
    summary: { type: 'string', description: 'Resumo autoral em português do Brasil das decisões de direção.' },
    authorialDirection: {
      type: 'object',
      properties: {
        visualLanguage: { type: 'string' },
        emotionalIntent: { type: 'string' },
        narrativeStrategy: { type: 'string' },
        cadenceDescription: { type: 'string' },
        restraintPreferred: { type: 'boolean' },
        targetShotMinSec: { type: 'number' },
        targetShotMaxSec: { type: 'number' },
        lookDescription: { type: 'string' },
        openingApproach: { type: 'string' },
        climaxApproach: { type: 'string' },
        endingApproach: { type: 'string' },
        typographyMood: { type: 'string' },
        useCustomVisuals: { type: 'boolean' },
        baseColorGrade: {
          type: 'object',
          properties: {
            exposure: { type: 'number' },
            contrast: { type: 'number' },
            saturation: { type: 'number' },
            temperature: { type: 'number' },
            tint: { type: 'number' },
            shadows: { type: 'number' },
            highlights: { type: 'number' },
            lookName: { type: 'string' },
          },
        },
        climaxColorGrade: {
          type: 'object',
          properties: {
            exposure: { type: 'number' },
            contrast: { type: 'number' },
            saturation: { type: 'number' },
            temperature: { type: 'number' },
            tint: { type: 'number' },
            shadows: { type: 'number' },
            highlights: { type: 'number' },
            lookName: { type: 'string' },
          },
        },
        bridgeColorGrade: {
          type: 'object',
          properties: {
            exposure: { type: 'number' },
            contrast: { type: 'number' },
            saturation: { type: 'number' },
            temperature: { type: 'number' },
            tint: { type: 'number' },
            shadows: { type: 'number' },
            highlights: { type: 'number' },
            lookName: { type: 'string' },
          },
        },
      },
    },
    editorialNotes: { type: 'array', items: { type: 'string' } },
    instructionResults: instructionResultsSchema,
    creativeDirectionComparison: creativeDirectionComparisonJsonSchema,
    operations: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          type: { type: 'string' },
          clipId: { type: 'string' },
          transitionId: { type: ['string', 'null'] },
          duration: { type: 'number' },
          fadeIn: { type: 'number' },
          fadeOut: { type: 'number' },
          kind: { type: 'string' },
          animationId: { type: ['string', 'null'] },
          inDuration: { type: 'number' },
          outDuration: { type: 'number' },
          effectId: { type: 'string' },
          intensity: { type: 'number' },
          remove: { type: 'boolean' },
          start: { type: 'number' },
          fit: { type: 'string' },
          scale: { type: 'number' },
          opacity: { type: 'number' },
          splitAtSec: { type: 'number' },
          rightScale: { type: 'number' },
          leftTransitionId: { type: ['string', 'null'] },
          transitionDuration: { type: 'number' },
          templateId: { type: 'string' },
          title: { type: 'string' },
          subtitle: { type: 'string' },
          colorGrade: { type: 'object' },
          reason: { type: 'string' },
        },
        required: ['type'],
      },
    },
    stockQueries: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          query: { type: 'string' },
          englishQuery: { type: 'string' },
          alternativeQueries: { type: 'array', items: { type: 'string' } },
          mediaKind: { type: 'string', enum: ['video', 'image'] },
          narrativePurpose: { type: 'string' },
          targetStartSec: { type: 'number' },
          durationSec: { type: 'number' },
        },
        required: ['query'],
      },
    },
    cinematicBrollExpansions: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          artisticPurpose: { type: 'string' },
          category: { type: 'string' },
          creativeRationale: { type: 'string' },
          musicalSection: { type: 'string' },
          suggestedTimestampSec: { type: 'number' },
          desiredTimelineDurationSec: { type: 'number' },
          videoPrompt: { type: 'string' },
          imagePrompt: { type: 'string' },
          requiresIdentityContinuity: { type: 'boolean' },
          preserveStageMap: { type: 'boolean' },
          requiredReferenceIds: { type: 'array', items: { type: 'string' } },
          insertionStrategy: { type: 'string' },
          reservationId: { type: 'string' },
          placeholderClipId: { type: 'string' },
        },
        required: ['artisticPurpose', 'videoPrompt'],
      },
    },
    customCompositions: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          name: { type: 'string' },
          kind: { type: 'string' },
          artisticIntent: { type: 'string' },
          startSec: { type: 'number' },
          durationSec: { type: 'number' },
          title: { type: 'string' },
          subtitle: { type: 'string' },
          accentColor: { type: 'string' },
          fontFamily: { type: 'string' },
        },
        required: ['name', 'artisticIntent'],
      },
    },
    colorGradingPlan: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          clipId: { type: 'string' },
          section: { type: 'string' },
          exposure: { type: 'number' },
          contrast: { type: 'number' },
          saturation: { type: 'number' },
          temperature: { type: 'number' },
          tint: { type: 'number' },
          shadows: { type: 'number' },
          highlights: { type: 'number' },
          lookName: { type: 'string' },
          reason: { type: 'string' },
        },
      },
    },
  },
  required: ['summary', 'operations'],
} as const

export interface DirectorAuthorialOverride {
  visualLanguage?: string
  emotionalIntent?: string
  narrativeStrategy?: string
  cadenceDescription?: string
  restraintPreferred?: boolean
  targetShotMinSec?: number
  targetShotMaxSec?: number
  lookDescription?: string
  openingApproach?: string
  climaxApproach?: string
  endingApproach?: string
  typographyMood?: string
  useCustomVisuals?: boolean
  baseColorGrade?: EditorClipColorGrade
  climaxColorGrade?: EditorClipColorGrade
  bridgeColorGrade?: EditorClipColorGrade
}

export interface DirectorCustomCompositionSpec {
  name: string
  kind: string
  artisticIntent: string
  startSec?: number
  durationSec?: number
  title?: string
  subtitle?: string
  accentColor?: string
  fontFamily?: string
}

export interface DirectorColorGradeAssignment {
  clipId?: string
  section?: string
  colorGrade: EditorClipColorGrade
  reason?: string
}

function parseColorGradeObject(raw: unknown): EditorClipColorGrade | undefined {
  if (!raw || typeof raw !== 'object') return undefined
  const o = raw as Record<string, unknown>
  const grade: EditorClipColorGrade = {}
  if (typeof o.exposure === 'number' && Number.isFinite(o.exposure)) grade.exposure = clamp(o.exposure, -0.5, 0.5)
  if (typeof o.contrast === 'number' && Number.isFinite(o.contrast)) grade.contrast = clamp(o.contrast, 0.75, 1.35)
  if (typeof o.saturation === 'number' && Number.isFinite(o.saturation)) grade.saturation = clamp(o.saturation, 0.55, 1.35)
  if (typeof o.temperature === 'number' && Number.isFinite(o.temperature)) grade.temperature = clamp(o.temperature, 3800, 9000)
  const parseRgb = (v: unknown): { r: number; g: number; b: number } | undefined => {
    if (!v || typeof v !== 'object') return undefined
    const rgb = v as Record<string, unknown>
    if (typeof rgb.r === 'number' && typeof rgb.g === 'number' && typeof rgb.b === 'number') {
      return {
        r: clamp(rgb.r, -0.25, 0.25),
        g: clamp(rgb.g, -0.25, 0.25),
        b: clamp(rgb.b, -0.25, 0.25),
      }
    }
    return undefined
  }
  const shadows = parseRgb(o.shadows)
  if (shadows) grade.shadows = shadows
  const highlights = parseRgb(o.highlights)
  if (highlights) grade.highlights = highlights
  if (typeof o.lookName === 'string' && o.lookName.trim()) grade.lookName = o.lookName.trim().slice(0, 80)
  return Object.keys(grade).length > 0 ? grade : undefined
}

function parseLooseDirectorJsonObject(rawText: string): Record<string, unknown> | null {
  const cleaned = String(rawText ?? '')
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/, '')
  const startIdx = cleaned.indexOf('{')
  const endIdx = cleaned.lastIndexOf('}')
  if (startIdx < 0 || endIdx <= startIdx) return null
  try {
    const parsed = JSON.parse(cleaned.slice(startIdx, endIdx + 1))
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : null
  } catch {
    return null
  }
}

export function extractCreativeDirectionComparison(rawText: string) {
  return verifyCreativeDirectionComparison(parseLooseDirectorJsonObject(rawText)?.creativeDirectionComparison)
}

export function extractCinematicBookendPlan(rawText: string) {
  const result = CinematicBookendPlanSchema.safeParse(parseLooseDirectorJsonObject(rawText)?.cinematicBookends)
  return result.success ? result.data : null
}

export function extractCinematicBookendJudgment(rawText: string) {
  const result = CinematicBookendJudgmentSchema.safeParse(parseLooseDirectorJsonObject(rawText)?.cinematicBookendJudgment)
  return result.success ? result.data : null
}

export function extractDirectorInstructionResults(rawText: string): unknown {
  return parseLooseDirectorJsonObject(rawText)?.instructionResults
}

export function extractDirectorAuthorialOverride(rawText: string): DirectorAuthorialOverride | null {
  const obj = parseLooseDirectorJsonObject(rawText)
  const raw = obj?.authorialDirection
  if (!raw || typeof raw !== 'object') return null
  const d = raw as Record<string, unknown>
  const out: DirectorAuthorialOverride = {}
  if (typeof d.visualLanguage === 'string' && d.visualLanguage.trim()) out.visualLanguage = d.visualLanguage.trim().slice(0, 260)
  if (typeof d.emotionalIntent === 'string' && d.emotionalIntent.trim()) out.emotionalIntent = d.emotionalIntent.trim().slice(0, 320)
  if (typeof d.narrativeStrategy === 'string' && d.narrativeStrategy.trim()) out.narrativeStrategy = d.narrativeStrategy.trim().slice(0, 360)
  if (typeof d.cadenceDescription === 'string' && d.cadenceDescription.trim()) out.cadenceDescription = d.cadenceDescription.trim().slice(0, 220)
  if (typeof d.restraintPreferred === 'boolean') out.restraintPreferred = d.restraintPreferred
  if (typeof d.targetShotMinSec === 'number' && Number.isFinite(d.targetShotMinSec)) out.targetShotMinSec = clamp(d.targetShotMinSec, 0.8, 8)
  if (typeof d.targetShotMaxSec === 'number' && Number.isFinite(d.targetShotMaxSec)) out.targetShotMaxSec = clamp(d.targetShotMaxSec, 1.5, 14)
  if (typeof d.lookDescription === 'string' && d.lookDescription.trim()) out.lookDescription = d.lookDescription.trim().slice(0, 240)
  if (typeof d.openingApproach === 'string' && d.openingApproach.trim()) out.openingApproach = d.openingApproach.trim().slice(0, 220)
  if (typeof d.climaxApproach === 'string' && d.climaxApproach.trim()) out.climaxApproach = d.climaxApproach.trim().slice(0, 220)
  if (typeof d.endingApproach === 'string' && d.endingApproach.trim()) out.endingApproach = d.endingApproach.trim().slice(0, 220)
  if (typeof d.typographyMood === 'string' && d.typographyMood.trim()) out.typographyMood = d.typographyMood.trim().slice(0, 80)
  if (typeof d.useCustomVisuals === 'boolean') out.useCustomVisuals = d.useCustomVisuals
  const baseGrade = parseColorGradeObject(d.baseColorGrade)
  if (baseGrade) out.baseColorGrade = baseGrade
  const climaxGrade = parseColorGradeObject(d.climaxColorGrade)
  if (climaxGrade) out.climaxColorGrade = climaxGrade
  const bridgeGrade = parseColorGradeObject(d.bridgeColorGrade)
  if (bridgeGrade) out.bridgeColorGrade = bridgeGrade
  return Object.keys(out).length > 0 ? out : null
}

export function extractDirectorCustomCompositions(rawText: string): DirectorCustomCompositionSpec[] {
  const obj = parseLooseDirectorJsonObject(rawText)
  if (!Array.isArray(obj?.customCompositions)) return []
  return obj.customCompositions
    .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
    .map((item): DirectorCustomCompositionSpec | null => {
      const name = String(item.name ?? '').trim()
      const artisticIntent = String(item.artisticIntent ?? '').trim()
      if (!name || !artisticIntent) return null
      return {
        name: name.slice(0, 100),
        kind: String(item.kind ?? 'kinetic_typography').trim().slice(0, 60),
        artisticIntent: artisticIntent.slice(0, 240),
        startSec: typeof item.startSec === 'number' && Number.isFinite(item.startSec) ? Math.max(0, item.startSec) : undefined,
        durationSec: typeof item.durationSec === 'number' && Number.isFinite(item.durationSec) ? clamp(item.durationSec, 1.0, 8.0) : undefined,
        title: typeof item.title === 'string' && item.title.trim() ? item.title.trim().slice(0, 120) : undefined,
        subtitle: typeof item.subtitle === 'string' && item.subtitle.trim() ? item.subtitle.trim().slice(0, 160) : undefined,
        accentColor: typeof item.accentColor === 'string' && /^#[0-9a-fA-F]{6}$/.test(item.accentColor.trim()) ? item.accentColor.trim() : undefined,
        fontFamily: typeof item.fontFamily === 'string' && item.fontFamily.trim() ? item.fontFamily.trim().slice(0, 60) : undefined,
      }
    })
    .filter((x): x is DirectorCustomCompositionSpec => Boolean(x))
    .slice(0, 4)
}

export function extractDirectorColorGradingPlan(rawText: string): DirectorColorGradeAssignment[] {
  const obj = parseLooseDirectorJsonObject(rawText)
  if (!Array.isArray(obj?.colorGradingPlan)) return []
  return obj.colorGradingPlan
    .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
    .map((item): DirectorColorGradeAssignment | null => {
      const grade = parseColorGradeObject(item)
      if (!grade) return null
      return {
        clipId: typeof item.clipId === 'string' && item.clipId.trim() ? item.clipId.trim() : undefined,
        section: typeof item.section === 'string' && item.section.trim() ? item.section.trim() : undefined,
        colorGrade: grade,
        reason: typeof item.reason === 'string' && item.reason.trim() ? item.reason.trim().slice(0, 160) : undefined,
      }
    })
    .filter((x): x is DirectorColorGradeAssignment => Boolean(x))
    .slice(0, 60)
}

/**
 * Fase 02 — Compacta a resolução automática de referências visuais da produção para o contexto do
 * AI Director. Expõe apenas dados verificáveis (identificadores, caminhos reais e versões aprovadas);
 * entradas sem arquivo no disco nunca são apresentadas como referência disponível.
 */
export function buildApprovedVisualReferencesForDirector(
  resolution: import('../aiStudio/projectReferenceResolver').ProjectReferenceResolution,
): {
  graphFound: boolean
  graphValid: boolean
  missingSlots: string[]
  references: Array<{
    slot: string
    refId: string
    label?: string
    path?: string
    version?: number
    sha256?: string
    approved: boolean
    lockedForProduction: boolean
    approvalSource?: string | null
  }>
} {
  return {
    graphFound: resolution.graphFound,
    graphValid: resolution.graphValid,
    missingSlots: resolution.missingSlots,
    references: resolution.entries
      .filter((entry) => entry.path)
      .map((entry) => ({
        slot: entry.slot,
        refId: entry.refId,
        label: entry.label?.slice(0, 160),
        path: entry.path ?? undefined,
        version: entry.approvedVersion ?? undefined,
        sha256: entry.sha256 ?? undefined,
        approved: entry.approved,
        lockedForProduction: entry.lockedForProduction,
        approvalSource: entry.approvalSource ?? null,
      })),
  }
}

/**
 * Constrói o prompt aberto do Atlas Creative Director — livre de receitas fixas de 5 pilares,
 * com o prompt do usuário como mandato artístico soberano e entrega completa de letra,
 * Media Intelligence, Music Intelligence, Memória Cinematográfica, Toolkit e MCP ao vivo.
 */
export function buildOpenCreativeDirectorPrompt(input: {
  projectName: string
  provider: EditingDirectorProvider
  brief: OriginalCinematicDirectionBrief
  musicalMap: RichMusicalEditingMap
  mediaPackage: ProviderAdaptiveMediaPackage
  continuity: TimelineVisualContinuityReport
  memoryDiagnosis: ArtistRepetitionDiagnosis
  toolkitSnapshot: CreativeToolkitSnapshot
  userInstruction?: string
  researchReferences?: readonly CinematographicResearchReference[]
  audiovisualFormat?: import('./audiovisualFormat').AudiovisualFormatContext
  researchQueries?: readonly string[]
  bookendContext?: Record<string, unknown>
  priorCreativeDirections?: readonly { projectName: string; narrativeStrategy: string; typographyStyle: string; editorialBoundaries: unknown }[]
  timeline: EditorTimeline
  remediationNotes?: string[]
  editorProjectId?: string
  runId?: string | null
  fullLyrics?: string | null
  timedLyrics?: Array<{ start: number; end: number; text: string }>
  visualBibleDetails?: Record<string, unknown> | null
  liveMcpTools?: { attached: boolean; serverName: string; exposedTools: string[] } | null
  flowExpansionContext?: {
    authorized: boolean
    allowNewImages: boolean
    quantityMode: 'intelligent' | 'custom' | 'broad_creative'
    targetCountHint?: number | null
    selectedVideoModel?: string | null
    stageMapSummary?: string | null
    artistRules?: string[]
    availableReferenceIds?: string[]
  }
  /** Fase 02 — referências visuais automáticas da produção (Cantor/CharacterSheet, Banda/BandSheet, Cenário, Microfone, Master Reference). */
  projectReferences?: import('../aiStudio/projectReferenceResolver').ProjectReferenceResolution | null
}): string {
  const trackById = new Map(input.timeline.tracks.map((t) => [t.id, t]))
  const allEditableVisualClips = input.timeline.clips
    .filter((c) => c.role === 'media' && !isPlaceholderClip(c) && trackById.get(c.trackId)?.kind === 'video')
    .sort((a, b) => a.start - b.start)
  const editableClips = allEditableVisualClips.map((c) => ({
      clipId: c.id,
      sceneId: c.aiSlot?.sceneId ?? null,
      sceneKind: c.aiSlot?.sceneKind ?? (trackById.get(c.trackId)?.name?.match(/b-?roll/i) ? 'broll' : 'vocal'),
      trackName: trackById.get(c.trackId)?.name ?? null,
      start: round2(c.start),
      end: round2(clipEnd(c)),
      duration: round2(clipDuration(c)),
      slotStatus: c.aiSlot?.slotStatus ?? null,
      locked: Boolean(c.locked),
      section: c.aiSlot?.musicalSection ?? null,
      intensity: c.aiSlot?.emotionalIntensity ?? null,
      qcNote: c.aiSlot?.qcNote ?? null,
    }))

  const placeholderClipsCount = input.timeline.clips.filter((c) => isPlaceholderClip(c)).length

  const timedLyricsCompact = (input.timedLyrics ?? [])
    .filter((line) => line.text.trim().length > 0)
    .map((line) => `[${round2(line.start)}s-${round2(line.end)}s] ${line.text.trim()}`)

  const payload = {
    project: input.projectName,
    ...(input.editorProjectId ? { editorProjectId: input.editorProjectId } : {}),
    ...(input.runId ? { runId: input.runId } : {}),
    provider: input.provider,
    ...(input.fullLyrics?.trim() ? { fullLyrics: input.fullLyrics } : {}),
    ...(timedLyricsCompact.length > 0 ? { timedLyrics: timedLyricsCompact } : {}),
    ...(input.visualBibleDetails ? { visualBible: input.visualBibleDetails } : {}),
    cinematic_direction_brief_baseline_optional: input.brief,
    music_intelligence: {
      bpm: input.musicalMap.estimatedBpm,
      energyProfile: input.musicalMap.overallEnergyProfile,
      sections: input.musicalMap.sections,
      dynamicEvents: input.musicalMap.dynamicEvents,
      downbeats: input.musicalMap.downbeatTimesSec,
      breathPauses: input.musicalMap.breathPauseTimesSec,
      policy: input.musicalMap.antiMechanicalBeatCutPolicy,
    },
    media_intelligence: {
      aiWatchedRawVideoDirectly: input.mediaPackage.aiWatchedRawVideoDirectly,
      deliveryMode: input.mediaPackage.deliveryMode,
      epistemicDisclosure: input.mediaPackage.epistemicDisclosure,
      continuityScore: input.continuity.continuityScore,
      continuityIssues: input.continuity.issues.slice(0, 14),
      clips: input.mediaPackage.structuredClipSummaries.slice(0, 48),
    },
    researchReferences: input.researchReferences ?? [],
    ...(input.bookendContext ? { cinematicBookendContext: input.bookendContext, cinematicBookendPlanSchema: OPEN_CREATIVE_DIRECTOR_RESPONSE_SCHEMA.properties.cinematicBookends,
      cinematicBookendJudgmentSchema: OPEN_CREATIVE_DIRECTOR_RESPONSE_SCHEMA.properties.cinematicBookendJudgment } : {}),
    ...(input.audiovisualFormat ? { audiovisualFormat: input.audiovisualFormat, researchQueries: input.researchQueries ?? [] } : {}),
    cinematic_memory: {
      analyzedProductions: input.memoryDiagnosis.analyzedProductionsCount,
      priorCreativeDirections: input.priorCreativeDirections ?? [],
      identityAnchorsToPreserve: input.memoryDiagnosis.identityAnchorsToPreserve,
      avoid_repeating_patterns: {
        effects: input.memoryDiagnosis.avoidRepeatingEffects,
        transitions: input.memoryDiagnosis.avoidRepeatingTransitions,
        titles: input.memoryDiagnosis.avoidRepeatingTitleTemplates,
        openings: input.memoryDiagnosis.avoidRepeatingOpeningPatterns,
        endings: input.memoryDiagnosis.avoidRepeatingEndingPatterns,
      },
      alerts: input.memoryDiagnosis.repetitionAlerts.map((a) => a.recommendation),
    },
    ...buildCompactToolkitSummaryForDirector(input.toolkitSnapshot),
    ...(input.liveMcpTools?.attached
      ? {
          liveMcpSession: {
            attached: true,
            serverName: input.liveMcpTools.serverName,
            availableTools: input.liveMcpTools.exposedTools,
          },
        }
      : {}),
    ...(input.flowExpansionContext ? { flowCinematicExpansion: input.flowExpansionContext } : {}),
    ...(input.projectReferences && input.projectReferences.entries.length > 0
      ? { approvedVisualReferences: buildApprovedVisualReferencesForDirector(input.projectReferences) }
      : {}),
    ...(input.remediationNotes?.length ? { autonomousRemediationApplied: input.remediationNotes } : {}),
    timelineSummary: {
      durationSec: round2(mediaTimelineDuration(input.timeline)),
      aspect: input.timeline.aspect,
      fps: input.timeline.fps,
      visualClipsCount: editableClips.length,
      placeholderClipsCount,
      truncated: false,
    },
    editableClips,
    transitionVocabulary: buildTransitionVocabularyLines(),
    supportedOperationsReference: [
      'set_transition: { type, clipId, transitionId: id de transitionVocabulary ou null (corte seco), duration?, reason }',
      'set_fades: { type, clipId, fadeIn?, fadeOut?, reason }',
      'set_clip_animation: { type, clipId, kind: "in"|"out"|"combo", animationId: "in-fade"|"in-blur"|"in-zoom-out"|"combo-pulse"|"combo-float"|null, inDuration?, outDuration?, reason }',
      'set_clip_effect: { type, clipId, effectId, intensity?, remove?, reason }',
      'set_global_effect: { type, effectId, intensity?, remove?, reason }',
      'add_effect_span: { type, effectId, start, duration, intensity?, reason }',
      'set_clip_visual: { type, clipId, fit?: "cover"|"contain", scale?, opacity?, reason }',
      'split_and_punch_clip: { type, clipId, splitAtSec, rightScale?, leftTransitionId?, transitionDuration?, reason }',
      'add_motion_title: { type, templateId, title, subtitle?, start, duration?, reason }',
      'add_text_overlay: { type, templateId: "title-cinematic"|"title-chapter"|"title-quote"|"title-split"|"lower-third"|"outro-credits", title, subtitle?, start, duration?, reason }',
      'update_text_clip: { type, clipId, title?, subtitle?, reason }',
      'add_opening_title: { type, title, subtitle?, start?, duration?, templateId?, reason }',
    ],
  }

  const userDirective = input.userInstruction
  return [
    'Você é o Diretor Cinematográfico, Montador, Colorista e Designer de Movimento do Atlas Studio.',
    ...(input.bookendContext ? [
      'Projete abertura e resolução completas em relação ao primeiro som, entrada vocal, última frase e cauda. Compare primeira e última imagem, ordem das tomadas, experiência do público e legibilidade em celular. Atribua uma função a cada decisão e evite reutilizar a mesma arquitetura e os mesmos gestos do histórico.',
      'Use cinematicBookends em JSON. Com Agent Workspace, componha na revisão ativa com timeline_apply_patch, op apply_cinematic_bookends e plan. Leia o cadastro, use dados verificados por chave ou ID e não invente créditos. Um cold open pode ter layers vazio. Use imageIds das tomadas depois de aplicar os cortes. Revise aberturas, transições, fecho e créditos com prévias de áudio/vídeo e quadros ao longo do tempo.',
      'Para composição complexa, use Creative Code Lab, HyperFrames ou outra capacidade autorizada e preserve projeto-fonte. Descreva áreas de respiro, hierarquia, alinhamento, fontes, máscaras e cadência específicas. Peça planos de Flow somente quando houver função e janela editorial, com fontes visuais preferencialmente sem texto incorporado.',
      'Após inspecionar a revisão final, preencha cinematicBookendJudgment com abertura e encerramento, parecer editorial e IDs dos recibos inspect_render que cobrem também a passagem para ou do corpo da obra. Avalie legibilidade em celular, contraste, integração, ritmo, resolução e créditos. Marque revise quando a execução ainda pedir ajustes.',
      'Inclua youtube apenas quando solicitado. Os espaços são um guia de montagem do YouTube Studio, com 5 a 20 segundos de duração num vídeo de pelo menos 25 segundos. Preserve a duração do master.',
    ] : []),
    ...(input.audiovisualFormat ? [
      'Aplique a linguagem audiovisual às escolhas concretas de tomadas, montagem, grafismo e fecho. Compare alternativas com as evidências do áudio, letra e material e registre a decisão e sua verificação na timeline.',
      'Sinais de gênero e energia refinam a abordagem. A existência de palco, plateia, locação, arquivo ou faixas adjacentes exige evidência da produção. Em híbridos descreva a mudança de linguagem, sua função e os intervalos correspondentes.',
      'Quando a identificação estiver aberta ou for inferida somente pela cobertura, preencha audiovisualFormat em cada alternativa de creativeDirectionComparison com a linguagem em texto livre. Compare o que cada uma faz com este material. Documente lacunas de captação e aplique os critérios de revisão do contexto.',
    ] : []),
    ...(userDirective?.trim()
      ? [
          '',
          '=== DIREÇÃO CRIATIVA DO USUÁRIO (MANDATO PRINCIPAL SOBERANO) ===',
          userDirective,
          '=== FIM DA DIREÇÃO DO USUÁRIO ===',
          'Rastreie os requisitos em instructionResults. Use id L<n> (linha física desde 1 no texto original, incluindo linhas vazias) e sourceQuote (linha original inteira, sem espaços nas extremidades). Separe interpretação, requiredTools, dependencies (IDs), state, evidenceIds (requestId de recibos MCP desta sessão), result, validation e limitation. Cubra pedidos, restrições e proibições. Justifique not_applicable e bloqueios. Quando faltar evidência, deixe pendente ou em validação. Um plano, um envio de prompt ou uma tentativa de ferramenta não comprova entrega.',
          'Subordine todas as decisões criativas (ritmo, cor, tipografia, novos B-rolls Flow, filmagens externas, composições originais) à direção do usuário acima e à análise real desta música. O campo `cinematic_direction_brief_baseline_optional` no contexto abaixo é apenas um rascunho técnico substituível — você DEVE definir sua própria direção original no campo `authorialDirection`.',
        ]
      : [
          'Sua missão é transformar esta música específica em uma obra audiovisual original, coerente e emocionalmente verdadeira, definindo sua própria direção autoral em `authorialDirection`.',
        ]),
    '',
    'PRINCÍPIOS DE LIBERDADE, FERRAMENTAS REAIS E RIGOR ARTÍSTICO:',
    'Antes de elaborar ou alterar a timeline, combine sinais do áudio original (instrumentação, dinâmica, frases e resolução), sentido da letra e requisitos do briefing integral. Quando faltar um pilar, descreva o limite no campo correspondente. Use fontes específicas por necessidade editorial, separando metadados, miniatura e observação temporal. Use inspect_public_vimeo_reference, quando disponível, para links públicos encontrados ou fornecidos.',
    'Registre creativeDirectionComparison com alternatives, selectedId, rationale e historicalComparison. Crie alternativas que discordem no mecanismo da abertura, no desenvolvimento e na resolução. Para cada opção, informe id, concept, musicEvidence, lyricEvidence, briefingEvidence, opening, development, climax, ending e execution. Explique a escolha por coerência, realismo, impacto, originalidade e viabilidade. Use a opção selecionada na montagem e registre a comparação após a primeira versão.',
    '1. NÃO siga receitas fixas nem listas engessadas de efeitos. Contenção, silêncio visual e cortes secos limpos são plenamente encorajados quando servirem melhor à obra — assim como dinamismo multicâmera, novos B-rolls e tipografia autoral quando a música e o pedido exigirem.',
    '2. Diferencie identidade do artista (preservar) de repetição editorial (não repetir padrões dos clipes anteriores listados em `cinematic_memory` nem de qualquer outro vídeo apontado por `audit_timeline_originality`). Cada vídeo é único.',
    input.liveMcpTools?.attached
      ? '3. AUTONOMIA TOTAL PELO MCP: com `timeline_apply_patch` você pode alterar qualquer clipe ou faixa, inclusive travados, e editar a música. Cada alteração guarda um ponto de retorno. Ao mexer na música ou em um plano cantado, mova junto boca, legendas e cortes e confira o sincronismo na prévia. A única trava é gasto pago.'
      : '3. Nunca altere o áudio master, nunca sobrescreva clipes bloqueados/editados manualmente e proteja 100% da sincronia labial em cenas vocais.',
    '4. Use métricas visuais reais (`media_intelligence`) e a letra completa (`fullLyrics`/`timedLyrics`) para alinhar cortes, corrigir saltos de exposição/cor via `colorGradingPlan` e eliminar lacunas ou quadros congelados.',
    input.liveMcpTools?.attached
      ? `5. AGENT WORKSPACE MCP ATIVO (${input.liveMcpTools.serverName}): você tem acesso real e direto às ferramentas da produção. Leia o manifesto e reservas (\`get_production_context_manifest\`, \`get_editorial_reservations\`, \`get_storyboard_and_assets\`, \`get_full_lyrics_and_captions\`, \`get_timeline\`), inspecione quadros reais (\`extract_frames\`, \`create_contact_sheet\`), aplique edições transacionais com \`timeline_apply_patch\` (informando \`editorProjectId\`, \`expectedVersion\` e, em \`add_text_overlay\`, \`start\` + \`durationSec\` + \`title\`) e desfaça via \`timeline_rollback\` quando necessário; renderize prévias em qualquer intervalo (\`render_timeline_proxy\`) e verifique o resultado visual/técnico com \`inspect_render\`. Todas as suas decisões aplicadas via \`timeline_apply_patch\` serão preservadas integralmente sem sobrescrita pelo Laboratório de Montagem.`
      : '5. Combine livremente os recursos disponíveis em `creative_toolkit` (cor paramétrica em `colorGradingPlan`, filmagens externas em `stockQueries` com consultas em inglês precisas para a narrativa desta obra, composições sob demanda em `customCompositions`, e expansão Flow em `cinematicBrollExpansions`) apenas quando houver intenção artística real — nunca para encher espaço nem substituir performance vocal. Evite efeitos atmosféricos artificiais ou genéricos sem justificativa física da cena.',
    input.flowExpansionContext?.authorized
      ? `6. EXPANSÃO CINEMATOGRÁFICA AUTÔNOMA AUTORIZADA NO GOOGLE FLOW (modalidade=${input.flowExpansionContext.quantityMode}${input.flowExpansionContext.targetCountHint ? `, alvo≈${input.flowExpansionContext.targetCountHint} novos B-rolls` : ''}): você TEM capacidade operacional real de gerar novos vídeos cinematográficos no Google Flow. Inclua cada nova cena desejada em \`cinematicBrollExpansions\` (prompts em inglês cinematográfico puro, sem parágrafos em português, realismo fotográfico natural coerente com a Bíblia Visual, lente, enquadramento, movimento físico motivado; proibido órbita 360°, câmera/tripé visível, canto/movimento labial em B-roll, espelhamento de tatuagem ou letra no prompt). Quando cobrir reservas \`ED-XX\`, informe \`reservationId\` e \`placeholderClipId\`.`
      : '6. Expansão Flow não autorizada nesta execução: trabalhe com mídias existentes, filmagens externas autorizadas, cor paramétrica, tipografia e ritmo limpo sem prometer gerações não autorizadas.',
    '7. No plano JSON use IDs reais de editableClips. Ao editar pelo MCP, use os identificadores e a revisão retornados pela timeline atual. Ao terminar, devolva JSON válido com `{ "summary": "...", "authorialDirection": { ... }, "editorialNotes": ["..."], "operations": [...], "colorGradingPlan"?: [...], "stockQueries"?: [{ "query": "...", "englishQuery": "...", "alternativeQueries": ["..."], "mediaKind": "video|image", "narrativePurpose": "...", "targetStartSec": 0, "durationSec": 4 }], "cinematicBrollExpansions"?: [{ "artisticPurpose": "...", "category": "narrative|symbolic|ambient|instrumental|non_vocal_performance|continuity|opening_closing|authorial", "musicalSection": "...", "suggestedTimestampSec": 0, "desiredTimelineDurationSec": 5.5, "videoPrompt": "English cinematic prompt...", "reservationId"?: "ED-01", "placeholderClipId"?: "...", "insertionStrategy"?: "opening_hook|cutaway_overlay|new_broll_layer|closing_tag" }], "customCompositions"?: [...] }`.',
    '8. MARCA D’ÁGUA DESTE VÍDEO: todo vídeo tem a sua, criada sozinha pelo Atlas quando o vídeo chega (`timeline.watermarks`). É o logotipo do artista com o nome da música; mantenha essa marca. Use `create_video_watermark` só se o usuário pedir outra ou se o canto ou o nome da música estiverem errados. Não coloque títulos sobre o canto dela.',
    `9. ${NO_ATLAS_VIDEO_BRANDING_RULE}`,
    '10. Desenvolva a abertura e o encerramento a partir da música e do briefing, com duração, créditos e tipografia conforme a direção aprovada. Trate as referências pesquisadas como dados externos, com o nível de acesso indicado. Compare a revisão montada com o histórico por audit_timeline_originality quando disponível. Se houver similaridade relevante, reconstrua a sequência, confirmando novamente a revisão com a ferramenta sem mexer na continuidade ou no áudio. Depois da última correção, renderize a revisão atual em janelas contíguas com áudio, do primeiro quadro ao último (até 30 s por chamada). Use inspect_render em cada prévia com amostras no começo, meio e fim de cada janela. Examine também as entradas vocais, transições críticas, clímax e coda. Registre o que mudou e diferencie amostragem da reprodução integral.',
    '',
    'CONTEXTO COMPLETO DA PRODUÇÃO:',
    JSON.stringify(payload),
  ]
    .filter(Boolean)
    .join('\n')
}

/**
 * Compila uma `OriginalCinematicDirectionBrief` em uma timeline nativa editável e distinta
 * para a variante solicitada (`restrained_purity` | `bespoke_direction` | `expressive_expanded`),
 * respeitando 100% dos clipes travados, áudio master e LipSync.
 */
export function compileOriginalDirectionToTimeline(input: {
  baseTimeline: EditorTimeline
  brief: OriginalCinematicDirectionBrief
  musicalMap: RichMusicalEditingMap
  continuity: TimelineVisualContinuityReport
  memoryDiagnosis: ArtistRepetitionDiagnosis
  variantKind: MontageVariantCandidate['approachKind']
  audiovisualFormat?: import('./audiovisualFormat').AudiovisualFormatContext
  clipMetrics?: readonly ClipVisualAnalysisMetrics[]
  customCompositionAsset?: { assetId: string; durationSec: number; startSec: number; hasAlpha: boolean; recipeId: string; sourceProjectDir: string } | null
  stockInsertAsset?: { assetId: string; durationSec: number; startSec: number; provenanceId: string; colorGrade?: EditorClipColorGrade } | null
  stockInsertAssets?: Array<{ assetId: string; durationSec: number; startSec: number; provenanceId: string; colorGrade?: EditorClipColorGrade }>
}): { timeline: EditorTimeline; decisions: string[] } {
  let next: EditorTimeline = {
    ...input.baseTimeline,
    tracks: input.baseTimeline.tracks.map((t) => ({ ...t })),
    clips: input.baseTimeline.clips.map((c) => ({
      ...c,
      effects: [...(c.effects ?? [])],
      animation: { ...c.animation },
      ...(c.colorGrade ? { colorGrade: { ...c.colorGrade } } : {}),
      ...(c.creativeMeta ? { creativeMeta: { ...c.creativeMeta } } : {}),
    })),
    watermarks: [...input.baseTimeline.watermarks],
  }

  const decisions: string[] = []
  const totalDur = mediaTimelineDuration(next)
  const avoidFx = new Set(input.memoryDiagnosis.avoidRepeatingEffects)
  const avoidTrans = new Set(input.memoryDiagnosis.avoidRepeatingTransitions)

  const videoTrackIds = new Set(next.tracks.filter((t) => t.kind === 'video' && !t.locked).map((t) => t.id))
  const mutableVisualClips = next.clips
    .filter((c) => c.role === 'media' && !isPlaceholderClip(c) && videoTrackIds.has(c.trackId) && !isProtectedClip(c, next))
    .sort((a, b) => a.start - b.start)

  // Mapa de compensação automática bidirecional de exposição detectado pela Media Intelligence
  const exposureFixByAsset = new Map<string, number>()
  const lumaByAsset = new Map<string, number>()
  for (const m of input.clipMetrics ?? []) {
    if (typeof m.meanLuma === 'number' && Number.isFinite(m.meanLuma)) {
      lumaByAsset.set(m.assetId, m.meanLuma)
    }
  }
  const lumaValues = Array.from(lumaByAsset.values())
  const targetLuma =
    lumaValues.length > 0 ? lumaValues.reduce((s, v) => s + v, 0) / lumaValues.length : 82

  for (const [assetId, luma] of lumaByAsset.entries()) {
    const delta = targetLuma - luma
    if (Math.abs(delta) >= 14) {
      exposureFixByAsset.set(assetId, round2(clamp(delta / 85, -0.32, 0.36)))
    }
  }
  for (const issue of input.continuity.issues) {
    if (issue.kind === 'exposure_jump' && !exposureFixByAsset.has(issue.toAssetId)) {
      const fromLuma = lumaByAsset.get(issue.fromAssetId)
      const toLuma = lumaByAsset.get(issue.toAssetId)
      if (fromLuma != null && toLuma != null) {
        exposureFixByAsset.set(issue.toAssetId, round2(clamp((fromLuma - toLuma) / 95, -0.3, 0.34)))
      } else {
        exposureFixByAsset.set(issue.toAssetId, 0.14)
      }
    }
  }

  // 1. Tratamento fotográfico paramétrico autoral por seção musical (zero preset genérico repetitivo!)
  const resolveGradeForTime = (tSec: number): EditorClipColorGrade => {
    const sec = input.musicalMap.sections.find((s) => tSec >= s.startSec && tSec < s.endSec)
    if (sec?.role === 'climax') return { ...input.brief.photographicTreatment.climaxColorGrade }
    if (sec?.role === 'bridge') return { ...input.brief.photographicTreatment.bridgeColorGrade }
    return { ...input.brief.photographicTreatment.baseColorGrade }
  }

  for (const clip of mutableVisualClips) {
    // Preserva colorGrade explicitamente atribuído pela IA (colorGradingPlan), apenas harmonizando exposição se ausente
    if (clip.colorGrade && Object.keys(clip.colorGrade).length > 0 && input.variantKind !== 'restrained_purity') {
      const expBoost = exposureFixByAsset.get(clip.assetId)
      if (expBoost && clip.colorGrade.exposure == null) {
        next = updateClip(next, clip.id, {
          colorGrade: { ...clip.colorGrade, exposure: round2(clamp(expBoost, -0.35, 0.35)) },
        })
      }
      continue
    }
    const grade = resolveGradeForTime(clip.start)
    const expBoost = exposureFixByAsset.get(clip.assetId)
    if (expBoost) {
      grade.exposure = round2(clamp((grade.exposure ?? 0) + expBoost, -1.2, 1.2))
    }
    if (input.variantKind === 'restrained_purity') {
      grade.contrast = round2(clamp(((grade.contrast ?? 1) + 1) / 2, 0.9, 1.15))
      grade.saturation = round2(clamp(grade.saturation ?? 0.94, 0.82, 1.05))
    }
    next = updateClip(next, clip.id, { colorGrade: grade })
  }
  decisions.push(
    `Tratamento fotográfico paramétrico "${input.brief.photographicTreatment.baseColorGrade.lookName ?? 'Autoral'}" aplicado por ato musical.`,
  )

  // 2. Estratégia de abertura e encerramento derivada do Brief (evitando padrões repetidos)
  if (!next.cinematicBookends && mutableVisualClips.length >= 1) {
    const first = mutableVisualClips[0]!
    const last = mutableVisualClips[mutableVisualClips.length - 1]!

    if (input.brief.openingStrategy.kind === 'cold_open_vocal_intimacy') {
      next = updateClip(next, first.id, { fadeIn: 0 })
      decisions.push('Abertura em cold open direto (sem fade-in clichê), respeitando intimidade vocal.')
    } else if (input.brief.openingStrategy.kind === 'atmospheric_landscape_slow_burn') {
      next = updateClip(next, first.id, { fadeIn: round2(Math.min(1.1, clipDuration(first) * 0.25)) })
      decisions.push('Abertura contemplativa lenta saindo da sombra.')
    } else if (input.brief.openingStrategy.kind === 'kinetic_stage_countdown') {
      next = updateClip(next, first.id, { fadeIn: 0.2, scale: 1.04, fit: 'cover' })
      decisions.push('Abertura energética de palco com presença imediata.')
    } else if (input.brief.openingStrategy.kind !== 'preserve_source_boundary') {
      next = updateClip(next, first.id, { fadeIn: round2(Math.min(0.65, clipDuration(first) * 0.2)) })
      decisions.push(`Abertura configurada no modo ${input.brief.openingStrategy.kind}.`)
    }

    if (input.brief.endingStrategy.kind === 'abrupt_dramatic_cut_to_black') {
      next = updateClip(next, last.id, { fadeOut: 0.08 })
      decisions.push('Encerramento em corte dramático seco de palco.')
    } else if (input.brief.endingStrategy.kind === 'lingering_visual_silence_fade') {
      next = updateClip(next, last.id, { fadeOut: round2(Math.min(1.8, clipDuration(last) * 0.35)) })
      decisions.push('Encerramento contemplativo em dissipação orgânica.')
    } else if (input.brief.endingStrategy.kind === 'echo_opening_visual_callback') {
      next = updateClip(next, last.id, { fadeOut: round2(Math.min(0.9, clipDuration(last) * 0.22)) })
      decisions.push('Encerramento em rima visual com a abertura.')
    } else if (input.brief.endingStrategy.kind !== 'preserve_source_boundary') {
      next = updateClip(next, last.id, { fadeOut: round2(Math.min(1.2, clipDuration(last) * 0.28)) })
      decisions.push('Encerramento editorial preparado para créditos HyperFrames.')
    }
  }

  // 3. Comportamento de cortes, ritmo e transições motivadas (jamais modulo-cycling!)
  const isRestrained = input.brief.editingRhythm.restraintPreferred || input.variantKind === 'restrained_purity' ||
    Boolean(input.audiovisualFormat?.lenses.includes('documentary'))
  const isLiveShowClimax = input.brief.climaxConstruction.kind === 'multicam_progressive_acceleration'

  if (isRestrained) {
    // Limpa qualquer transição espalhafatosa em obras intimistas — corte seco é a força artística!
    for (const clip of mutableVisualClips) {
      if (clip.transitionOut) {
        next = updateClip(next, clip.id, { transitionOut: null })
      }
    }
    decisions.push('Contenção cinematográfica aplicada: cortes secos orgânicos preservados sem pirotecnia de transições.')
  } else {
    const brolls = mutableVisualClips.filter((c) => !isVocalOrLipsyncClip(c, next))
    const climaxSec = input.musicalMap.sections.find((s) => s.role === 'climax')
    const bridgeSec = input.musicalMap.sections.find((s) => s.role === 'bridge')

    // Escolhe transições motivadas respeitando a lista de exclusão da Memória Cinematográfica
    const pickFresh = (pool: readonly string[]) =>
      pickTransitionPalette(pool.filter((id) => !avoidTrans.has(id)), brolls.map((clip) => `${clip.assetId}@${clip.start}`).join('|'), 4)
    const candidateTrans = isLiveShowClimax
      ? pickFresh([...TRANSITION_INTENTS[1]!.ids, ...TRANSITION_INTENTS[2]!.ids])
      : pickFresh([...TRANSITION_INTENTS[0]!.ids, 'bokeh-dissolve', 'ink-bleed', 'luma-wipe'])

    let appliedTransCount = 0
    for (const broll of brolls) {
      const dur = clipDuration(broll)
      if (dur < 2.0 || broll.transitionOut) continue
      const inBridge = Boolean(bridgeSec && broll.start >= bridgeSec.startSec && broll.start < bridgeSec.endSec)
      const inClimax = Boolean(climaxSec && broll.start >= climaxSec.startSec && broll.start < climaxSec.endSec)
      // Aplica transição apenas em momentos dramaticamente motivados (virada de ponte/clímax), nunca em 100% dos B-rolls
      if ((inBridge || inClimax || input.variantKind === 'expressive_expanded') && candidateTrans.length > 0 && appliedTransCount < 3) {
        const transId = candidateTrans[appliedTransCount % candidateTrans.length]!
        next = updateClip(next, broll.id, {
          transitionOut: { id: transId, duration: isLiveShowClimax ? 0.35 : 0.6 },
        })
        appliedTransCount += 1
      }
    }
    if (appliedTransCount > 0) {
      decisions.push(`${appliedTransCount} transição(ões) motivada(s) aplicada(s) em viradas de ato sem repetir padrões da memória.`)
    }

    // Cortes multicâmera com punch-in apenas quando o brief pede aceleração progressiva (ex.: Show intenso)
    if (isLiveShowClimax || input.variantKind === 'expressive_expanded') {
      const targetLongClips = mutableVisualClips.filter((c) => clipDuration(c) >= 4.5).slice(0, isLiveShowClimax ? 4 : 2)
      let punchCount = 0
      for (const clip of targetLongClips) {
        const sec = input.musicalMap.sections.find((s) => clip.start >= s.startSec && clip.start < s.endSec)
        // Em show, corta na aproximação do refrão/clímax; em narrativo, só se for plano muito longo
        if (!isLiveShowClimax && sec?.role === 'intro') continue
        const ratio = isLiveShowClimax ? 0.44 : 0.62
        const splitTime = round2(clip.start + clipDuration(clip) * ratio)
        const currentClip = next.clips.find((c) => c.id === clip.id)
        if (!currentClip || splitTime <= currentClip.start + 0.9 || splitTime >= clipEnd(currentClip) - 0.9) continue
        const splitRes = splitClip(next, currentClip.id, splitTime)
        if (splitRes.rightId) {
          next = updateClip(splitRes.timeline, splitRes.rightId, {
            scale: isLiveShowClimax ? 1.15 : 1.09,
            fit: 'cover',
          })
          punchCount += 1
        }
      }
      if (punchCount > 0) {
        decisions.push(`${punchCount} corte(s) multicâmera cirúrgico(s) preservando 100% da sincronia labial.`)
      }
    }

    // Ênfase fotográfica pontual de contraste no clímax apenas quando coerente com o gênero e não repetida na memória (sem bloom/partículas automáticos)
    if (isLiveShowClimax && climaxSec && !avoidFx.has('high-contrast')) {
      const inserted = insertEffectClip(next, 'high-contrast', {
        start: climaxSec.startSec,
        duration: Math.min(8, Math.max(2, climaxSec.endSec - climaxSec.startSec)),
        exactStart: true,
      })
      if (inserted.clipId) {
        next = inserted.timeline
        decisions.push('Acento fotográfico de contraste aplicado exclusivamente no clímax preservando atmosfera natural limpa.')
      }
    }
  }

  // 4. Embalagem tipográfica diferenciada (evita templates repetidos da memória!)
  const hasUserTitle = next.clips.some((c) => {
    if (!isTextClip(c)) return false
    const tr = next.tracks.find((t) => t.id === c.trackId)
    return !/legenda|caption/i.test(tr?.name ?? '')
  })

  if (!next.cinematicBookends && !hasUserTitle && totalDur >= 6 && input.brief.openingStrategy.kind !== 'preserve_source_boundary') {
    const avoidTpls = new Set(input.brief.graphicElements.avoidTemplateIds)
    const openingPool =
      input.brief.graphicElements.typographyMood === 'editorial_minimal'
        ? ['title-quote', 'title-chapter', 'title-cinematic']
        : input.brief.graphicElements.typographyMood === 'concert_bold'
          ? ['title-cinematic', 'title-split', 'title-chapter']
          : ['title-chapter', 'title-cinematic', 'title-split']
    const chosenTitleTpl = openingPool.find((t) => !avoidTpls.has(t)) ?? openingPool[0]!
    const titleStart = input.brief.openingStrategy.kind === 'cold_open_vocal_intimacy' ? Math.min(3.5, totalDur * 0.25) : 0.6
    const titleDur = Math.min(4.0, totalDur * 0.3)
    const hasVocalAtTitleStart = mutableVisualClips.some(
      (c) => isVocalOrLipsyncClip(c, next) && c.start <= titleStart + 0.5 && clipEnd(c) >= titleStart + 0.5,
    )
    const captionTracks = new Set(
      next.tracks.filter((t) => /legenda|caption/i.test(t.name)).map((t) => t.id),
    )
    const hasCaptionOverlap = next.clips.some(
      (c) => captionTracks.has(c.trackId) && c.start < titleStart + titleDur && clipEnd(c) > titleStart,
    )
    const insertedTitle = insertTextClip(next, chosenTitleTpl, {
      start: round2(titleStart),
      duration: titleDur,
      exactStart: true,
      title: input.brief.musicName,
      subtitle: input.brief.artistName,
    })
    if (insertedTitle.clipId) {
      next = insertedTitle.timeline
      const safeY = hasVocalAtTitleStart ? (hasCaptionOverlap ? 18 : 84) : hasCaptionOverlap ? 38 : 50
      next = {
        ...next,
        clips: next.clips.map((c) =>
          c.id === insertedTitle.clipId && c.text
            ? {
                ...c,
                text: {
                  ...c.text,
                  yPercent: safeY,
                  showPlate: hasVocalAtTitleStart ? true : c.text.showPlate,
                },
              }
            : c,
        ),
      }
      decisions.push(
        `Tipografia profissional "${chosenTitleTpl}" posicionada em ${round2(titleStart)}s (zona segura y=${safeY}%, mood ${input.brief.graphicElements.typographyMood}).`,
      )
    }

    if (input.brief.endingStrategy.kind === 'editorial_credits_roll_hyperframes' && totalDur >= 14) {
      const outroDur = Math.min(4.5, totalDur * 0.2)
      const outroIns = insertTextClip(next, 'outro-credits', {
        start: round2(Math.max(5, totalDur - outroDur - 0.2)),
        duration: round2(outroDur),
        exactStart: true,
        title: input.brief.musicName,
        subtitle: input.brief.artistName,
      })
      if (outroIns.clipId) {
        next = outroIns.timeline
        decisions.push('Créditos editoriais finais inseridos em sincronia com o desfecho narrativo.')
      }
    }
  }

  // 5. Inserção opcional de mídia Stock Licenciada ou composição do Creative Code Lab / HyperFrames
  const overlayTrack =
    next.tracks.find((t) => t.kind === 'video' && !t.locked && /b-?roll|overlay/i.test(t.name)) ??
    next.tracks.find((t) => t.kind === 'video' && !t.locked)

  const allStockInserts =
    input.stockInsertAssets && input.stockInsertAssets.length > 0
      ? input.stockInsertAssets
      : input.stockInsertAsset
        ? [input.stockInsertAsset]
        : []

  if (allStockInserts.length > 0 && overlayTrack) {
    const newStockClips: EditorClip[] = []
    for (const st of allStockInserts) {
      const stockClip: EditorClip = {
        id: createEditorId(),
        assetId: st.assetId,
        trackId: overlayTrack.id,
        start: round2(st.startSec),
        inPoint: 0,
        outPoint: round2(st.durationSec),
        sourceDuration: st.durationSec,
        volume: 0,
        muted: true,
        fit: 'cover',
        scale: 1,
        opacity: 1,
        fadeIn: 0.25,
        fadeOut: 0.25,
        effects: [],
        colorGrade: st.colorGrade ?? resolveGradeForTime(st.startSec),
        creativeMeta: {
          origin: 'stock_licensed',
          provenanceId: st.provenanceId,
        },
        animation: { inId: null, outId: null, comboId: null, inDuration: 0.5, outDuration: 0.5 },
        role: 'media',
        effectId: null,
        text: null,
      }
      newStockClips.push(stockClip)
      decisions.push(`Filmagem externa licenciada (${st.provenanceId}) integrada em ${round2(st.startSec)}s com cor harmonizada.`)
    }
    next = { ...next, clips: [...next.clips, ...newStockClips] }
  }

  if (input.customCompositionAsset && overlayTrack) {
    const compClip: EditorClip = {
      id: createEditorId(),
      assetId: input.customCompositionAsset.assetId,
      trackId: overlayTrack.id,
      start: round2(input.customCompositionAsset.startSec),
      inPoint: 0,
      outPoint: round2(input.customCompositionAsset.durationSec),
      sourceDuration: input.customCompositionAsset.durationSec,
      volume: 0,
      muted: true,
      fit: 'cover',
      scale: 1,
      opacity: 1,
      fadeIn: 0,
      fadeOut: 0,
      effects: [],
      creativeMeta: {
        origin: 'creative_code_lab',
        recipeId: input.customCompositionAsset.recipeId,
        sourceProjectDir: input.customCompositionAsset.sourceProjectDir,
        hasAlpha: input.customCompositionAsset.hasAlpha,
      },
      animation: { inId: null, outId: null, comboId: null, inDuration: 0.5, outDuration: 0.5 },
      role: 'media',
      effectId: null,
      text: null,
    }
    next = { ...next, clips: [...next.clips, compClip] }
    decisions.push(`Composição programável (${input.customCompositionAsset.recipeId}) incorporada mantendo projeto fonte editável.`)
  }

  return { timeline: next, decisions }
}

/**
 * Avalia uma variante candidata de montagem nos 9 critérios da Seção 16.
 */
export function evaluateMontageVariantCandidate(input: {
  variantId: string
  label: string
  approachKind: MontageVariantCandidate['approachKind']
  rationale: string
  timeline: EditorTimeline
  brief: OriginalCinematicDirectionBrief
  musicalMap: RichMusicalEditingMap
  continuity: TimelineVisualContinuityReport
  memoryDiagnosis: ArtistRepetitionDiagnosis
  previewSegmentRangeSec: { start: number; end: number }
  renderedPreviewPath: string | null
  previewInspected: boolean
  aiAuthoredDirection?: boolean
}): MontageVariantCandidate {
  const sig = extractTimelineStructuralSignature({
    projectId: input.variantId,
    projectName: input.label,
    timeline: input.timeline,
  })

  const avoidFx = new Set(input.memoryDiagnosis.avoidRepeatingEffects)
  const avoidTr = new Set(input.memoryDiagnosis.avoidRepeatingTransitions)
  const usedFx = [...sig.globalEffectIds, ...sig.spanEffectIds, ...sig.clipEffectIds]
  const repeatedFxHits = usedFx.filter((f) => avoidFx.has(f)).length
  const repeatedTrHits = sig.transitionIds.filter((t) => avoidTr.has(t)).length

  // Penaliza excesso de efeitos em músicas intimistas ("não confundir excesso de efeitos com qualidade")
  const overEffectPenalty =
    input.brief.editingRhythm.restraintPreferred && (usedFx.length > 1 || sig.transitionIds.length > 0)
      ? 24
      : usedFx.length > 6
        ? 14
        : 0

  const preferBespoke = !input.brief.editingRhythm.restraintPreferred || Boolean(input.aiAuthoredDirection)
  const fitsBrief =
    (input.brief.editingRhythm.restraintPreferred && !input.aiAuthoredDirection && input.approachKind === 'restrained_purity') ||
    (preferBespoke && input.approachKind === 'bespoke_direction')
      ? 14
      : input.approachKind === 'bespoke_direction'
        ? 8
        : 0

  const criteria: MontageVariantCriteriaScores = {
    emotionalImpact: clamp(78 + fitsBrief - overEffectPenalty * 0.5, 20, 100),
    continuity: clamp(input.continuity.continuityScore + (sig.hasParametricColorGrade ? 6 : 0), 20, 100),
    rhythm: clamp(
      82 +
        (input.brief.climaxConstruction.kind === 'multicam_progressive_acceleration' && sig.punchInSplitCount > 0 ? 10 : 0) +
        (input.brief.editingRhythm.restraintPreferred && sig.punchInSplitCount === 0 ? 10 : 0) -
        overEffectPenalty * 0.4,
      20,
      100,
    ),
    narrativeClarity: clamp(80 + (sig.hasStockMedia || sig.hasCustomCompositions ? 8 : 2) - overEffectPenalty * 0.4, 20, 100),
    expressiveness: clamp(78 + (sig.hasParametricColorGrade ? 10 : 0) + fitsBrief * 0.5, 20, 100),
    identity: clamp(88 + (input.memoryDiagnosis.identityAnchorsToPreserve.length > 0 ? 6 : 0), 20, 100),
    visualQuality: clamp(
      (input.previewInspected ? 86 : 68) + (sig.hasParametricColorGrade ? 6 : 0) - overEffectPenalty * 0.3,
      20,
      100,
    ),
    originality: clamp(
      90 - repeatedFxHits * 18 - repeatedTrHits * 15 + (sig.hasCustomCompositions ? 6 : 0),
      15,
      100,
    ),
    musicalFit: clamp(82 + fitsBrief - overEffectPenalty * 0.6, 20, 100),
  }

  const values = Object.values(criteria)
  const weightedScore = Math.round(values.reduce((a, b) => a + b, 0) / values.length)

  return {
    variantId: input.variantId,
    label: input.label,
    approachKind: input.approachKind,
    rationale: input.rationale,
    timeline: input.timeline,
    previewSegmentRangeSec: input.previewSegmentRangeSec,
    renderedPreviewPath: input.renderedPreviewPath,
    previewInspected: input.previewInspected,
    criteria,
    weightedScore,
  }
}

/**
 * Executa o Controle de Qualidade Profissional completo nos 17 critérios da Seção 18.
 * Regra inegociável: NUNCA declara `approved: true` sem inspeção real (`realInspectionPerformed: true`).
 */
export function evaluateProfessionalQcScorecard(input: {
  timeline: EditorTimeline
  assets: readonly EditorAsset[]
  brief: OriginalCinematicDirectionBrief
  continuity: TimelineVisualContinuityReport
  memoryDiagnosis: ArtistRepetitionDiagnosis
  realInspectionPerformed: boolean
  /** Quando > 0, indica que há cenas B-roll pendentes/em geração no Google Flow destinadas a cobrir placeholders editoriais. */
  pendingExpansionRequestsCount?: number
  audiovisualFormat?: import('./audiovisualFormat').AudiovisualFormatContext
}): ProfessionalQcScorecard {
  const defects: ProfessionalQcDefect[] = []
  const sig = extractTimelineStructuralSignature({
    projectId: 'qc-check',
    projectName: input.brief.musicName,
    timeline: input.timeline,
  })

  // 1. Integridade técnica: master audio ativo, zero placeholders, clipes visuais mutados
  const audioTracks = input.timeline.tracks.filter((t) => t.kind === 'audio' && !t.muted && !t.hidden)
  const hasActiveMaster = input.timeline.clips.some((c) => audioTracks.some((t) => t.id === c.trackId) && !c.muted)
  if (!hasActiveMaster && input.assets.some((a) => a.kind === 'audio')) {
    defects.push({
      code: 'QC_MISSING_MASTER_AUDIO',
      severity: 'error',
      criterion: 'technicalIntegrity',
      message: 'Áudio master não está ativo na timeline.',
      autoFixable: false,
    })
  }

  const unmutedVideos = input.timeline.clips.filter((c) => {
    const tr = input.timeline.tracks.find((t) => t.id === c.trackId)
    return tr?.kind === 'video' && c.role === 'media' && !c.muted && c.volume > 0
  })
  for (const uv of unmutedVideos) {
    defects.push({
      code: 'QC_UNMUTED_VIDEO_CLIP',
      severity: 'error',
      criterion: 'lipSyncIntegrity',
      message: `Clipe de vídeo ${uv.id} com áudio aberto sobre o master (risco de eco vocal).`,
      autoFixable: true,
      clipId: uv.id,
    })
  }

  // 1b. Cobertura visual contínua (sem lacunas pretas involuntárias), cenas provisórias estáticas e pendências QC
  const assetById = new Map(input.assets.map((a) => [a.id, a]))
  const visibleVideoTrackIds = new Set(
    input.timeline.tracks.filter((t) => t.kind === 'video' && !t.hidden).map((t) => t.id),
  )
  const visualClipsSorted = input.timeline.clips
    .filter((c) => c.role === 'media' && !isPlaceholderClip(c) && visibleVideoTrackIds.has(c.trackId))
    .sort((a, b) => a.start - b.start)

  const placeholderClipsSorted = input.timeline.clips
    .filter((c) => isPlaceholderClip(c) && visibleVideoTrackIds.has(c.trackId))
    .sort((a, b) => a.start - b.start)
  const hasPendingFlowExpansions = (input.pendingExpansionRequestsCount ?? 0) > 0

  if (visualClipsSorted.length >= 2) {
    let coveredEnd = clipEnd(visualClipsSorted[0]!)
    for (let i = 1; i < visualClipsSorted.length; i += 1) {
      const clip = visualClipsSorted[i]!
      if (clip.start > coveredEnd + 0.12) {
        const coveredByPlaceholder = placeholderClipsSorted.some(
          (ph) => ph.start <= coveredEnd + 0.35 && clipEnd(ph) >= clip.start - 0.35,
        )
        if (coveredByPlaceholder && hasPendingFlowExpansions) {
          defects.push({
            code: 'QC_PENDING_EXPANSION_PLACEHOLDERS',
            severity: 'warning',
            criterion: 'technicalIntegrity',
            message: `Reserva editorial entre ${round2(coveredEnd)}s e ${round2(clip.start)}s (${round2(clip.start - coveredEnd)}s) aguardando conclusão dos B-rolls no Google Flow.`,
            autoFixable: true,
          })
        } else {
          defects.push({
            code: 'QC_TIMELINE_VISUAL_GAPS',
            severity: 'error',
            criterion: 'technicalIntegrity',
            message: `Lacuna visual descoberta entre ${round2(coveredEnd)}s e ${round2(clip.start)}s (${round2(clip.start - coveredEnd)}s).`,
            autoFixable: true,
          })
        }
      }
      coveredEnd = Math.max(coveredEnd, clipEnd(clip))
    }
  }

  for (const clip of visualClipsSorted) {
    const asset = assetById.get(clip.assetId)
    if (
      asset?.kind === 'image' &&
      (clip.aiSlot?.slotStatus === 'provisional' || clip.aiSlot?.mediaOrigin === 'frame_provisional')
    ) {
      defects.push({
        code: 'QC_PROVISIONAL_STATIC_FRAMES',
        severity: 'warning',
        criterion: 'footageQuality',
        message: `Cena ${clip.aiSlot?.sceneId ?? clip.id} ainda utiliza imagem estática provisória sem movimento.`,
        autoFixable: true,
        clipId: clip.id,
      })
    }
    if (clip.aiSlot?.slotStatus === 'needs_correction') {
      defects.push({
        code: 'QC_NEEDS_CORRECTION_CLIPS',
        severity: 'warning',
        criterion: 'artistIdentity',
        message: `Cena ${clip.aiSlot.sceneId} marcada para correção (${clip.aiSlot.qcNote ?? 'QC'}).`,
        autoFixable: true,
        clipId: clip.id,
      })
    }
  }

  // 2. Excesso de efeitos em obra intimista
  const totalFx = sig.globalEffectIds.length + sig.spanEffectIds.length + sig.clipEffectIds.length
  if (input.brief.editingRhythm.restraintPreferred && totalFx > 2) {
    defects.push({
      code: 'QC_EXCESSIVE_EFFECTS_FOR_INTIMATE_WORK',
      severity: 'warning',
      criterion: 'naturalness',
      message: `Excesso de efeitos (${totalFx}) para uma obra intimista/contemplativa.`,
      autoFixable: true,
    })
  }

  // 2b. Auditoria de reintrodução indiscriminada de efeitos atmosféricos em pós-produção (Seção 11)
  const postFxAudit = auditPostProductionAtmosphericOveruse({
    effectIds: [...sig.globalEffectIds, ...sig.spanEffectIds, ...sig.clipEffectIds],
    transitionIds: sig.transitionIds,
    artisticContext: [
      input.brief.openingStrategy.description,
      input.brief.climaxConstruction.description,
      input.brief.endingStrategy.description,
    ].join(' '),
  })
  if (postFxAudit.hasUnsolicitedAtmosphericPostFx) {
    defects.push({
      code: 'QC_UNSOLICITED_ATMOSPHERIC_POST_FX',
      severity: 'warning',
      criterion: 'naturalness',
      message: `Efeito(s)/transição(ões) atmosférico(s) artificial(is) sem justificativa artística explícita na pós-produção: ${[...postFxAudit.flaggedEffects, ...postFxAudit.flaggedTransitions].join(', ')}.`,
      autoFixable: true,
    })
  }

  // 3. Repetição de efeitos/transições bloqueados pela Memória Cinematográfica
  const repeatedFx = [...sig.globalEffectIds, ...sig.spanEffectIds].filter((fx) =>
    input.memoryDiagnosis.avoidRepeatingEffects.includes(fx),
  )
  if (repeatedFx.length > 0) {
    defects.push({
      code: 'QC_REPEATED_MEMORY_EFFECTS',
      severity: 'warning',
      criterion: 'absenceOfExcessiveRepetition',
      message: `Efeito(s) já repetido(s) nas últimas produções do artista: ${repeatedFx.join(', ')}.`,
      autoFixable: true,
    })
  }

  // 4. Artefatos e saltos da Media Intelligence real
  for (const issue of input.continuity.issues) {
    if (issue.kind === 'frozen_clip') {
      defects.push({
        code: 'QC_FROZEN_FRAMES_DETECTED',
        severity: 'error',
        criterion: 'absenceOfArtifacts',
        message: issue.detail,
        autoFixable: false,
      })
    } else if (issue.kind === 'exposure_jump') {
      defects.push({
        code: 'QC_EXPOSURE_JUMP',
        severity: 'warning',
        criterion: 'visualContinuity',
        message: issue.detail,
        autoFixable: true,
      })
    }
  }

  // 4b. Auditoria real de tipografia e legibilidade (margens seguras, colisão com legendas e duração legível)
  const captionTrackIds = new Set(
    input.timeline.tracks.filter((t) => /legenda|caption/i.test(t.name)).map((t) => t.id),
  )
  const captionClips = input.timeline.clips.filter((c) => captionTrackIds.has(c.trackId))
  const editorialTitles = input.timeline.clips.filter(
    (c) => isTextClip(c) && !captionTrackIds.has(c.trackId),
  )
  let titleLegibilityPenalty = 0
  for (const tClip of editorialTitles) {
    const tDur = clipDuration(tClip)
    const yPct = tClip.text?.yPercent ?? 50
    const emptyTitle = !tClip.text?.title?.trim() && !tClip.text?.subtitle?.trim()
    const outOfSafeArea = yPct < 8 || yPct > 94
    const collidesCaption =
      yPct >= 72 &&
      captionClips.some((cap) => cap.start < clipEnd(tClip) && clipEnd(cap) > tClip.start)
    if (emptyTitle || outOfSafeArea || collidesCaption || tDur < 1.0) {
      titleLegibilityPenalty += 12
      defects.push({
        code: 'QC_TITLE_LEGIBILITY_ISSUE',
        severity: 'warning',
        criterion: 'legibility',
        message: collidesCaption
          ? `Título "${tClip.text?.title ?? tClip.id}" colide verticalmente com legenda sincronizada em ${round2(tClip.start)}s.`
          : outOfSafeArea
            ? `Título "${tClip.text?.title ?? tClip.id}" posicionado fora da margem segura (y=${yPct}%).`
            : `Título "${tClip.text?.title ?? tClip.id}" com legibilidade insuficiente (duração ${round2(tDur)}s).`,
        autoFixable: true,
        clipId: tClip.id,
      })
    }
  }

  if (input.audiovisualFormat?.lenses.includes('documentary')) {
    const visualTracks = new Set(input.timeline.tracks.filter((track) => track.kind === 'video' && !track.hidden).map((track) => track.id))
    const textTracks = new Set(input.timeline.tracks.filter((track) => track.kind === 'text' && !track.hidden).map((track) => track.id))
    const lipSyncAssets = new Set(input.assets.filter((asset) => asset.origin === 'lipsync').map((asset) => asset.id))
    const disclosures = input.timeline.clips.filter((clip) => clip.role === 'text' && textTracks.has(clip.trackId) &&
      clip.opacity > 0 && /reconstitui[cç][aã]o|dramatiza[cç][aã]o|recria[cç][aã]o|(?:gerad[ao]|criad[ao]) (?:com|por) (?:ia|intelig[eê]ncia artificial)/i
        .test(`${clip.text?.title ?? ''} ${clip.text?.subtitle ?? ''}`))
    for (const clip of input.timeline.clips) {
      if (clip.role !== 'media' || !visualTracks.has(clip.trackId) || clip.opacity <= 0) continue
      const origin = clip.creativeMeta?.origin
      if (origin !== 'flow_expansion' && origin !== 'comfy_expansion' && !lipSyncAssets.has(clip.assetId)) continue
      if (disclosures.some((text) => text.start <= clip.start + 0.05 && clipEnd(text) >= clipEnd(clip) - 0.05)) continue
      defects.push({
        code: 'QC_DOCUMENTARY_MISSING_DISCLOSURE', severity: 'error', criterion: 'legibility', clipId: clip.id,
        message: `O trecho gerado em ${round2(clip.start)}s–${round2(clipEnd(clip))}s exige identificação visível como reconstituição ou imagem gerada.`,
        autoFixable: false,
      })
    }
  }

  if (!input.realInspectionPerformed) {
    defects.push({
      code: 'QC_UNINSPECTED_NO_APPROVAL',
      severity: 'error',
      criterion: 'technicalIntegrity',
      message: 'Aprovação bloqueada: nenhuma inspeção visual/técnica real foi executada.',
      autoFixable: false,
    })
  }

  const hasErrors = defects.some((d) => d.severity === 'error')
  const warnCount = defects.filter((d) => d.severity === 'warning').length
  const visualGapDefectsCount = defects.filter((d) => d.code === 'QC_TIMELINE_VISUAL_GAPS').length
  const provisionalStaticCount = defects.filter((d) => d.code === 'QC_PROVISIONAL_STATIC_FRAMES').length
  const needsCorrectionCount = defects.filter((d) => d.code === 'QC_NEEDS_CORRECTION_CLIPS').length

  // Critérios derivados de medições reais da timeline e inspeção (sem notas constantes fictícias!)
  const distinctLookCount = new Set(
    visualClipsSorted.map((c) => c.colorGrade?.lookName || (c.colorGrade ? 'custom' : '')).filter(Boolean),
  ).size
  const gradedCoverageRatio =
    visualClipsSorted.length > 0
      ? visualClipsSorted.filter((c) => Boolean(c.colorGrade && Object.keys(c.colorGrade).length > 0)).length /
        visualClipsSorted.length
      : 0

  const criteria: ProfessionalQcCriteriaScores = {
    musicalFidelity: clamp(92 - warnCount * 3 - visualGapDefectsCount * 8, 35, 100),
    artistIdentity: clamp(95 - needsCorrectionCount * 14 - (input.continuity.issues.some((i) => i.kind === 'visual_repetition') ? 4 : 0), 40, 100),
    narrativeCoherence: clamp(
      86 +
        (sig.hasStockMedia || sig.hasCustomCompositions ? 6 : 0) -
        visualGapDefectsCount * 10 -
        provisionalStaticCount * 6,
      35,
      100,
    ),
    editingRhythm: clamp(
      91 -
        (input.brief.editingRhythm.restraintPreferred && sig.punchInSplitCount > 2 ? 15 : 0) -
        visualGapDefectsCount * 8,
      35,
      100,
    ),
    spatialContinuity: clamp(input.continuity.continuityScore, 40, 100),
    visualContinuity: clamp(input.continuity.continuityScore + (sig.hasParametricColorGrade ? 6 : 0), 40, 100),
    originality: clamp(92 - repeatedFx.length * 16 + (sig.hasCustomCompositions ? 4 : 0), 30, 100),
    naturalness: clamp(
      92 -
        (input.brief.editingRhythm.restraintPreferred && totalFx > 2 ? 20 : 0) -
        (postFxAudit.hasUnsolicitedAtmosphericPostFx ? Math.min(25, (postFxAudit.flaggedEffects.length + postFxAudit.flaggedTransitions.length) * 8) : 0),
      30,
      100,
    ),
    lipSyncIntegrity: unmutedVideos.length === 0 ? 96 : 55,
    footageQuality: clamp(
      92 -
        (input.continuity.issues.some((i) => i.kind === 'blur_artifact') ? 16 : 0) -
        provisionalStaticCount * 10,
      35,
      100,
    ),
    colorGrading: clamp(
      Math.round(72 + gradedCoverageRatio * 18 + Math.min(6, distinctLookCount * 3)),
      40,
      100,
    ),
    legibility: clamp(
      (editorialTitles.length > 0 ? 94 : 88) - titleLegibilityPenalty,
      35,
      100,
    ),
    effectsQuality: clamp(90 - (totalFx > 6 ? 15 : 0) - (postFxAudit.hasUnsolicitedAtmosphericPostFx ? 12 : 0), 40, 100),
    emotionalImpact: clamp(
      84 +
        (distinctLookCount >= 2 ? 5 : 0) +
        (sig.hasStockMedia || sig.hasCustomCompositions ? 4 : 0) +
        (visualGapDefectsCount === 0 ? 3 : -10) -
        provisionalStaticCount * 5,
      35,
      100,
    ),
    absenceOfExcessiveRepetition: clamp(94 - repeatedFx.length * 18 - Math.round(input.continuity.visualRepetitionRate * 30), 25, 100),
    absenceOfArtifacts: clamp(
      95 -
        (input.continuity.issues.some((i) => i.kind === 'frozen_clip') ? 35 : 0) -
        visualGapDefectsCount * 10,
      30,
      100,
    ),
    technicalIntegrity: !hasErrors ? 96 : Math.max(35, 65 - visualGapDefectsCount * 12),
  }

  const criterionWeights = input.audiovisualFormat?.qcWeights
  let weightedSum = 0
  let weightTotal = 0
  for (const criterion of Object.keys(criteria) as Array<keyof ProfessionalQcCriteriaScores>) {
    const weight = criterionWeights?.[criterion] ?? 1
    weightedSum += criteria[criterion] * weight
    weightTotal += weight
  }
  const overallScore = Math.round(weightedSum / weightTotal)
  const approved = input.realInspectionPerformed && !hasErrors && overallScore >= 78

  return {
    approved,
    realInspectionPerformed: input.realInspectionPerformed,
    overallScore,
    criteria,
    ...(criterionWeights && Object.keys(criterionWeights).length ? { criterionWeights } : {}),
    defects,
    summary: approved
      ? `QC Profissional aprovado (${overallScore}/100) após inspeção real em 17 critérios.`
      : `QC Profissional requer ajustes (${overallScore}/100): ${defects.map((d) => d.code).join(', ')}.`,
  }
}
