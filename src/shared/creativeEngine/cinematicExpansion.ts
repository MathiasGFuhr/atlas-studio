/**
 * Contratos compartilhados e motor puro de planejamento, validação e governança
 * da Expansão Cinematográfica Autônoma de B-rolls (Google Flow + ComfyUI + Editor).
 *
 * Princípios invariantes:
 * - Zero receitas fixas por música; cada cena nasce da letra, estrutura musical,
 *   conceito aprovado, Bíblia Visual e memória do artista.
 * - Separação estrita entre B-roll cinematográfico não-vocal (Google Flow) e
 *   performance vocal sincronizada (ComfyUI LTX-2.3 Multi-GPU).
 * - Diferenciação explícita entre duração gerada pelo modelo (`supportedModelDurationSec`)
 *   e duração utilizada na timeline (`desiredTimelineDurationSec`).
 * - Estados operacionais verdadeiros: jamais reporta "Gerando no Flow" antes de evidência
 *   real de aceitação pelo provedor (`providerAcceptedAt` / `remoteVideoJobId` / `remoteImageJobId`),
 *   e jamais exibe porcentagens fictícias.
 */

import type { EditorClip, EditorTimeline } from '../editor/types'
import { clipDuration, clipEnd, isEffectClip, isPlaceholderClip } from '../editor/timelineOps'
import type { FlowModality } from './mediaExpansionContracts'
import type { RichMusicalEditingMap, TimelineVisualContinuityReport } from './mediaAndMusicIntelligence'
import type { ArtistRepetitionDiagnosis, OriginalCinematicDirectionBrief } from './cinematicMemory'

export type BrollExpansionQuantityMode = 'intelligent' | 'custom' | 'broad_creative'

/** Sugestões rápidas de interface — NÃO representam limite máximo. */
export const BROLL_EXPANSION_QUICK_COUNTS = [3, 5, 8, 10, 15, 20] as const

export type CinematicBrollCategory =
  | 'narrative'
  | 'symbolic'
  | 'ambient'
  | 'instrumental'
  | 'non_vocal_performance'
  | 'continuity'
  | 'opening_closing'
  | 'authorial'

export const CINEMATIC_BROLL_CATEGORY_LABELS: Record<CinematicBrollCategory, string> = {
  narrative: 'B-roll narrativo',
  symbolic: 'B-roll simbólico',
  ambient: 'B-roll ambiental',
  instrumental: 'B-roll instrumental',
  non_vocal_performance: 'Performance não vocal',
  continuity: 'Continuidade de cena',
  opening_closing: 'Abertura / Encerramento',
  authorial: 'Cinematográfico autoral',
}

export type FlowGenerationStrategy =
  | 'text_to_video'
  | 'image_to_video_new_frame'
  | 'image_to_video_existing_ref'

export const FLOW_GENERATION_STRATEGY_LABELS: Record<FlowGenerationStrategy, string> = {
  text_to_video: 'Text-to-Video direto',
  image_to_video_new_frame: 'Image-to-Video (novo frame + QC)',
  image_to_video_existing_ref: 'Image-to-Video (referência existente)',
}

export type CinematicExpansionOperationalStatus =
  | 'planned'
  | 'awaiting_queue'
  | 'generating_image'
  | 'inspecting_image'
  | 'awaiting_video_queue'
  | 'accepted_by_provider'
  | 'generating_video'
  | 'downloading'
  | 'inspecting_qc'
  | 'replanning'
  | 'approved'
  | 'imported_to_timeline'
  | 'paused'
  | 'cancelled'
  | 'blocked_policy'
  | 'failed'

export type ExpansionQcCanonicalState =
  | 'approved'
  | 'rejected'
  | 'inconclusive'
  | 'evaluator_technical_error'
  | 'not_evaluated'

export type TimelineInsertionStrategy =
  | 'cutaway_overlay'
  | 'split_insert'
  | 'replace_inferior_nonvocal'
  | 'new_broll_layer'
  | 'opening_hook'
  | 'closing_tag'

export interface CinematicExpansionAttemptRecord {
  attemptNumber: number
  stage: 'image' | 'video' | 'download' | 'qc'
  strategy: FlowGenerationStrategy
  promptFingerprint: string
  remoteJobId: string | null
  remoteMediaId: string | null
  outcome: 'submitted' | 'completed' | 'qc_rejected' | 'technical_error' | 'provider_error' | 'recovered' | 'cancelled'
  failureKind: 'none' | 'evaluator_technical_error' | 'artistic_rejection' | 'provider_transient' | 'policy_or_fatal'
  errorCode: string | null
  note: string
  at: string
}

export interface CinematicExpansionQcResult {
  state: ExpansionQcCanonicalState
  evaluatedAt: string
  inspectorEngine: string
  technicalChecks: {
    fileIntegrityOk: boolean
    durationSec: number | null
    width: number | null
    height: number | null
    fps: number | null
    hasBlackFrames: boolean
    hasFrozenFrames: boolean
    meanLuma: number | null
    blurScore: number | null
    motionDetected: boolean | null
  }
  artisticChecks: {
    relevanceToSong: boolean | null
    naturalMotion: boolean | null
    temporalConsistency: boolean | null
    visualBibleCoherence: boolean | null
    characterAndAnatomyStable: boolean | null
    noOutOfSyncMouthing: boolean
    originalRelativeToExisting: boolean | null
  }
  issues: string[]
  replanHint: string | null
  evaluatorErrorMessage: string | null
  evaluationAttemptsOnSameMedia: number
}

export interface CinematicExpansionTimelineInsertion {
  strategy: TimelineInsertionStrategy
  trackName: string
  startSec: number
  durationSec: number
  replaceClipId?: string | null
  reservationId?: string | null
  placeholderClipId?: string | null
  placedClipId?: string | null
  placedTrackId?: string | null
  preservesMasterAudio: true
  preservesSyncOffset: true
  avoidsOutOfSyncSingerMouth: true
}

export interface CinematicBrollExpansionRequestRecord {
  expansionId: string
  productionId: string
  runId: string | null
  editorProjectId: string
  creativeSessionId: string
  sceneId: string
  sceneNumber: number
  artisticPurpose: string
  category: CinematicBrollCategory
  creativeRationale: string
  musicalSection: string
  suggestedTimestampSec: number
  /** Duração desejada na montagem final da timeline (pode diferir do clipe bruto do modelo). */
  desiredTimelineDurationSec: number
  /** Duração suportada e solicitada ao modelo Flow (ex.: 5s, 6s, 8s). */
  supportedModelDurationSec: number
  priority: number
  dependencies: string[]
  generationStrategy: FlowGenerationStrategy
  requiredReferenceIds: string[]
  reusedReferencePath: string | null
  imagePrompt: string | null
  videoPrompt: string
  selectedModel: string
  selectedImageModel: string | null
  selectedModality: FlowModality
  status: CinematicExpansionOperationalStatus
  /** Somente preenchido quando há confirmação real de aceitação pelo provedor Flow. */
  providerAcceptedAt: string | null
  remoteFlowProjectId: string | null
  remoteFlowProjectUrl: string | null
  remoteImageJobId: string | null
  remoteVideoJobId: string | null
  remoteMediaId: string | null
  resultingAssets: {
    generatedImagePath: string | null
    videoPath: string | null
    editorAssetId: string | null
    sha256: string | null
    actualDurationSec: number | null
    width: number | null
    height: number | null
    fps: number | null
  }
  attempts: CinematicExpansionAttemptRecord[]
  qcResult: CinematicExpansionQcResult | null
  timelineInsertion: CinematicExpansionTimelineInsertion
  dedupeFingerprint: string
  maxAttempts: number
  /** Proteção estrita LipSync: B-roll Flow jamais pode mostrar cantor articulando letra fora de sincronia. */
  showsSingerMouthingLyrics: false
  requiresIdentityContinuity: boolean
  preserveStageMap: boolean
  errorMessage: string | null
  createdAt: string
  updatedAt: string
}

export type CinematicExpansionSessionPhase =
  | 'phase_a_planning'
  | 'phase_a_parallel_editing'
  | 'awaiting_flow_jobs'
  | 'phase_b_reconciling'
  | 'phase_b_montage_review'
  | 'completed'
  | 'paused'
  | 'cancelled'
  | 'failed'

export interface CinematicExpansionMontageReviewRecord {
  executedAt: string
  comparedAlternatives: Array<{
    id: string
    label: string
    includedExpansionsCount: number
    narrativeDensity: 'original' | 'contained' | 'balanced' | 'dynamic'
    artisticAssessment: string
    selected: boolean
  }>
  selectedAlternativeId: string
  selectionJustification: string
  fullThreeWayRendered: boolean
}

export interface CinematicExpansionSessionState {
  sessionId: string
  productionId: string
  runId: string | null
  editorProjectId: string
  artistId: string
  artistName: string
  projectName: string
  providerUsed: string
  modelUsed: string | null
  /** Diretor selecionado ao enfileirar um plano a partir do chat do Editor. */
  artisticReviewDirector?: { provider: import('../aiStudio/productionDirectorConfig').AiStudioDirectorProvider; model: string | null }
  phase: CinematicExpansionSessionPhase
  quantityMode: BrollExpansionQuantityMode
  requestedTargetCount: number
  achievedApprovedCount: number
  importedCount: number
  shortfallReason: string | null
  allowFlowNewImages: boolean
  allowFlowBrollVideos: boolean
  allowComfyPerformances: boolean
  flowModalityPolicy: 'auto' | 'free_only' | 'allow_paid'
  boundRemoteFlowProjectId: string | null
  boundRemoteFlowProjectTitle: string | null
  boundRemoteFlowProjectUrl: string | null
  /** Quando false (ex.: Atlas Agent Workspace via MCP), aprova e importa em `editor_assets` sem auto-inserir na timeline. */
  autoInsertIntoTimeline?: boolean
  /** Identidade real do proprietário da sessão para retomada consistente após reinício. */
  ownerUserId?: string
  /** Diretório raiz de saída da sessão para retomada consistente. */
  outputRootDir?: string
  requests: CinematicBrollExpansionRequestRecord[]
  creativeDecisions: string[]
  montageReview: CinematicExpansionMontageReviewRecord | null
  /** Contexto preservado para retomar a direção após reinício sem depender do Claude aberto. */
  resumableDirectorContext: {
    visualLanguage: string
    narrativeStrategy: string
    paletteSummary: string
    genreOrStyle: string
    lyricsDigest: string
    stageMapSummary: string | null
    artistRules: string[]
    avoidPatterns: string[]
    baselineTimelineClipIds: string[]
  }
  maxTotalDispatches: number
  totalDispatchesExecuted: number
  pausedAt: string | null
  cancelledAt: string | null
  createdAt: string
  updatedAt: string
  completedAt: string | null
}

export interface CinematicExpansionOperationalSummary {
  sessionId: string | null
  phase: CinematicExpansionSessionPhase | 'idle'
  quantityMode: BrollExpansionQuantityMode
  requestedTargetCount: number
  plannedCount: number
  approvedCount: number
  importedCount: number
  /** Conta SOMENTE jobs confirmadamente aceitos/em geração no provedor Flow. */
  generatingInFlowCount: number
  awaitingGenerationCount: number
  inInspectionCount: number
  replanningCount: number
  pausedCount: number
  cancelledCount: number
  failedCount: number
  blockedPolicyCount: number
  hasPendingMandatoryExpansions: boolean
  shortfallReason: string | null
  boundRemoteFlowProjectId: string | null
  boundRemoteFlowProjectTitle: string | null
}

export interface ExpansionQuantityComputationInput {
  mode: BrollExpansionQuantityMode
  customCount?: number | null
  songDurationSec: number
  sectionsCount: number
  existingVocalCount: number
  existingInstrumentalCount: number
  existingBrollCount: number
  provisionalStaticCount: number
  visualRepetitionRate: number
  continuityIssuesCount: number
  genreOrStyle: string
  conceptSummary?: string
  lyricsSummary?: string
  isHybridOrNarrative?: boolean
}

export interface ExpansionQuantityComputationResult {
  mode: BrollExpansionQuantityMode
  targetCount: number
  rationale: string
}

/**
 * Calcula a quantidade alvo de novos B-rolls para a obra conforme a modalidade (Seção 5):
 * - `intelligent`: decide com base na música, estrutura, diversidade visual e qualidade atual (jamais número fixo).
 * - `custom`: respeita exatamente a quantidade numérica solicitada (sem limite máximo artificial).
 * - `broad_creative`: expansão ampla mas artisticamente disciplinada, coerente com a duração e arcos da música.
 */
export function computeTargetBrollExpansionCount(
  input: ExpansionQuantityComputationInput,
): ExpansionQuantityComputationResult {
  const dur = Math.max(15, Number.isFinite(input.songDurationSec) ? input.songDurationSec : 180)
  const existingTotal = Math.max(1, input.existingVocalCount + input.existingInstrumentalCount + input.existingBrollCount)
  const brollRatio = input.existingBrollCount / existingTotal

  if (input.mode === 'custom') {
    const parsed = Math.floor(Number(input.customCount ?? 0))
    const targetCount = Number.isFinite(parsed) && parsed >= 1 ? parsed : 5
    return {
      mode: 'custom',
      targetCount,
      rationale: `Quantidade personalizada definida pelo usuário: ${targetCount} novo(s) B-roll(s) efetivamente aprovados e incorporados à montagem.`,
    }
  }

  const combinedText = `${input.genreOrStyle} ${input.conceptSummary ?? ''} ${input.lyricsSummary ?? ''}`.toLowerCase()
  const isNarrativeRich =
    Boolean(input.isHybridOrNarrative) ||
    /narrativ|h[ií]brid|gospel|natal|hist[oó]ri|met[aá]for|cinematogr|orquestr|adorac|worship|bel[eé]m|rei|pastor/i.test(
      combinedText,
    )

  // Base proporcional à duração musical (não fixa!)
  const durationFactor = dur / 38 // ~2 para 75s, ~4.7 para 180s, ~6.3 para 240s
  let score = durationFactor

  // Escassez real de B-roll / alta repetição de enquadramentos aumenta necessidade
  if (brollRatio < 0.2) score += 2.2
  else if (brollRatio < 0.35) score += 1.1
  else if (brollRatio > 0.55) score -= 1.2

  if (input.visualRepetitionRate >= 0.4) score += 1.6
  else if (input.visualRepetitionRate >= 0.25) score += 0.8

  if (input.provisionalStaticCount > 0) {
    // Cenas provisórias não-vocais ou oportunidades de cutaway sobre trechos sem performance pronta
    score += Math.min(3, input.provisionalStaticCount * 0.6)
  }

  if (input.continuityIssuesCount >= 3) score += 0.9
  if (isNarrativeRich) score += 1.4
  if (input.sectionsCount >= 6) score += 0.7

  if (input.mode === 'broad_creative') {
    // Expansão criativa ampla: forte participação narrativa/cinematográfica sem gerar arquivos indiscriminados
    const broadRaw = Math.round(score * 1.65 + (isNarrativeRich ? 2 : 1))
    // Disciplina artística proporcional à duração da música (no máximo ~1 cena nova a cada 14s de obra)
    const artisticMusicalDensityCap = Math.max(6, Math.round(dur / 14))
    const targetCount = Math.max(6, Math.min(artisticMusicalDensityCap, broadRaw))
    return {
      mode: 'broad_creative',
      targetCount,
      rationale: `Expansão criativa ampla calculada para ${Math.round(dur)}s de obra (${input.sectionsCount} seções, proporção atual de B-roll ${Math.round(brollRatio * 100)}%): ${targetCount} novas cenas cinematográficas distribuídas pelos arcos narrativos e emocionais.`,
    }
  }

  // Modo Inteligente — IA Decide
  const intelligentMin = dur < 45 ? 1 : 2
  const intelligentCap = Math.max(4, Math.round(dur / 20))
  const targetCount = Math.max(intelligentMin, Math.min(intelligentCap, Math.round(score)))
  return {
    mode: 'intelligent',
    targetCount,
    rationale: `Quantidade inteligente calculada para ${Math.round(dur)}s (${input.sectionsCount} seções, ${input.existingBrollCount} B-rolls atuais, ${input.existingVocalCount} performances vocais, repetição visual ${Math.round(input.visualRepetitionRate * 100)}%): ${targetCount} novas cenas recomendadas para elevar diversidade e narrativa.`,
  }
}

/**
 * Seleciona a melhor estratégia de geração no Flow (Seção 10):
 * - Estratégia C: reutilizar referência aprovada existente (0 créditos extras de imagem).
 * - Estratégia B: gerar novo frame + QC -> Image-to-Video (quando exige identidade/continuidade e permitido criar imagens).
 * - Estratégia A: Text-to-Video direto (quando não precisa preservar identidade específica e o modelo suporta).
 */
export function selectOptimalFlowStrategy(input: {
  requiresIdentityContinuity: boolean
  hasSuitableExistingReference: boolean
  allowFlowNewImages: boolean
  modelSupportsDirectTextToVideo: boolean
  modelSupportsImageToVideo: boolean
}): {
  strategy: FlowGenerationStrategy
  modality: FlowModality
  allowed: boolean
  blockReason: string | null
  rationale: string
} {
  if (input.hasSuitableExistingReference && input.modelSupportsImageToVideo) {
    return {
      strategy: 'image_to_video_existing_ref',
      modality: 'image_to_video',
      allowed: true,
      blockReason: null,
      rationale: 'Estratégia C: reaproveitamento de imagem de referência já aprovada na produção (economiza créditos de imagem preservando identidade).',
    }
  }

  if (input.requiresIdentityContinuity) {
    if (!input.modelSupportsImageToVideo) {
      return {
        strategy: 'image_to_video_new_frame',
        modality: 'image_to_video',
        allowed: false,
        blockReason: 'Modalidade image_to_video indisponível no modelo selecionado para cena que exige continuidade de identidade.',
        rationale: 'Identidade/continuidade exige frame de referência, mas o modelo atual não oferece image_to_video.',
      }
    }
    if (!input.allowFlowNewImages) {
      return {
        strategy: 'image_to_video_new_frame',
        modality: 'image_to_video',
        allowed: false,
        blockReason: 'Cena exige novo frame para preservar identidade/continuidade, mas a permissão "Criar novas imagens no Google Flow" está desativada.',
        rationale: 'Sem permissão para criar nova imagem de referência e nenhuma referência compatível existente.',
      }
    }
    return {
      strategy: 'image_to_video_new_frame',
      modality: 'image_to_video',
      allowed: true,
      blockReason: null,
      rationale: 'Estratégia B: cena exige preservação de identidade/cenário/continuidade — gerar frame no Flow, inspecionar e animar em Image-to-Video.',
    }
  }

  if (input.modelSupportsDirectTextToVideo) {
    return {
      strategy: 'text_to_video',
      modality: 'text_to_video',
      allowed: true,
      blockReason: null,
      rationale: 'Estratégia A: cena atmosférica/narrativa sem dependência de identidade específica — Text-to-Video direto sem gastar créditos de imagem.',
    }
  }

  if (input.modelSupportsImageToVideo && input.allowFlowNewImages) {
    return {
      strategy: 'image_to_video_new_frame',
      modality: 'image_to_video',
      allowed: true,
      blockReason: null,
      rationale: 'Modelo atual opera via Image-to-Video — gerar frame base aprovado e animar.',
    }
  }

  return {
    strategy: 'text_to_video',
    modality: 'text_to_video',
    allowed: false,
    blockReason: 'Nenhuma modalidade compatível (text_to_video ou image_to_video autorizada) disponível para o modelo selecionado.',
    rationale: 'Modalidade indisponível sem fallback pago silencioso.',
  }
}

const FORBIDDEN_PROMPT_PATTERNS: Array<{ code: string; regex: RegExp; reason: string }> = [
  {
    code: 'FORBIDDEN_360_ORBIT',
    regex: /\b(360[\s-]*deg(?:ree)?|orbit(?:ing)?\s+360|full\s+360\s+spin|c[aâ]mera\s+orbitando\s+360)\b/i,
    reason: 'Proibido movimento exagerado de câmera orbitando 360 graus.',
  },
  {
    code: 'FORBIDDEN_VOCAL_SINGING_IN_BROLL',
    regex: /\b(singing\s+lyrics|lip[\s-]*sync(?:ing)?|mouthing\s+words|cantando\s+a\s+letra|articulando\s+palavras|cantor\s+cantando\s+em\s+close)\b/i,
    reason: 'B-roll não vocal no Flow não pode incluir movimentos de canto ou articulação labial.',
  },
  {
    code: 'FORBIDDEN_MIRRORED_TATTOO',
    regex: /\b(mirror(?:ed)?\s+tattoo|flip(?:ped)?\s+tattoo|tatuagem\s+espelhada)\b/i,
    reason: 'Proibido espelhamento de tatuagens ou alteração de identidade física.',
  },
  {
    code: 'FORBIDDEN_LYRICS_IN_PROMPT',
    regex: /\b(sing(?:s|ing)?\s*["'“][^"'”]{4,}["'”]|letra\s*:\s*["'“]|lyrics\s*:\s*["'“])\b/i,
    reason: 'Não inserir trechos da letra da música dentro de prompts de animação.',
  },
  {
    code: 'FORBIDDEN_ARTIFICIAL_LOOK',
    regex: /\b(plastic\s+skin|cheap\s+cgi|cartoonish|neon\s+tiktok\s+filter|oversaturated\s+ai\s+glow)\b/i,
    reason: 'Evitar aparência artificial, plástica ou filtros exagerados.',
  },
]

export interface PromptQualityValidationResult {
  valid: boolean
  enrichedVideoPrompt: string
  enrichedImagePrompt: string | null
  violations: Array<{ code: string; reason: string }>
  appliedGuardrails: string[]
}

export const MAX_FLOW_EXPANSION_VIDEO_PROMPT_CHARS = 1_050
export const MAX_FLOW_EXPANSION_IMAGE_PROMPT_CHARS = 1_100

/**
 * Resume gênero/estilo musical para uso em prompts visuais sem despejar tags longas
 * de instrumentação/arranjo (ex.: "snowy cinematic strings", "sleigh bells") no Veo.
 */
export function summarizeGenreForPrompt(raw: string | null | undefined, maxChars = 90): string {
  const cleaned = String(raw ?? '')
    .replace(/\s*·\s*ai_decides\b/gi, '')
    .replace(/\[[^\]]*\]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
  if (!cleaned) return 'cinematic music film'
  // Usa apenas a primeira cláusula concisa (gênero + mood principal), sem listas longas de instrumentos
  const firstClause = cleaned.split(/[;|\n]/)[0]?.trim() || cleaned
  const parts = firstClause.split(',').map((s) => s.trim()).filter(Boolean)
  const concise = parts.slice(0, 2).join(', ')
  if (concise.length <= maxChars) return concise
  return concise.slice(0, maxChars).replace(/\s+\S*$/, '').trim() || concise.slice(0, maxChars).trim()
}

/**
 * Resume a paleta visual da Bíblia para caber limpa no prompt Veo sem colar parágrafos
 * inteiros em português (evita ultrapassar o limite prático do Google Flow).
 */
export function summarizePaletteForPrompt(raw: string | null | undefined, maxChars = 180): string {
  const cleaned = String(raw ?? '')
    .replace(/\s+/g, ' ')
    .trim()
  if (!cleaned) return ''
  if (cleaned.length <= maxChars) return cleaned
  const firstChunks = cleaned
    .split(/\s*·\s*|[.;]\s+/)
    .map((s) => s.trim())
    .filter(Boolean)
  let acc = ''
  for (const chunk of firstChunks) {
    const candidate = acc ? `${acc}; ${chunk}` : chunk
    if (candidate.length <= maxChars) {
      acc = candidate
    } else {
      break
    }
  }
  if (acc.length >= 28) return acc
  return cleaned.slice(0, maxChars).replace(/[,;:\s]+\S*$/, '').trim() || cleaned.slice(0, maxChars).trim()
}

/**
 * Compacta um prompt de expansão para dentro do limite seguro do Google Flow preservando
 * fronteiras de frase/palavra e guardrails finais essenciais.
 */
export function compactFlowPromptToLimit(
  prompt: string,
  maxChars = MAX_FLOW_EXPANSION_VIDEO_PROMPT_CHARS,
): string {
  const normalized = String(prompt ?? '').replace(/\s+/g, ' ').trim()
  if (!normalized || normalized.length <= maxChars) return normalized

  const tailGuardrailRe =
    /\s*(Purely cinematic non-vocal visual moment, natural realism, no singing mouth movement, no text or subtitles\.?)$/i
  const tailMatch = normalized.match(tailGuardrailRe)
  const tail = tailMatch ? tailMatch[1]!.trim() : ''
  const head = tail ? normalized.slice(0, normalized.length - tailMatch![0].length).trim() : normalized

  const headBudget = tail ? Math.max(120, maxChars - tail.length - 2) : maxChars
  let trimmedHead = head
  if (trimmedHead.length > headBudget) {
    const slice = trimmedHead.slice(0, Math.max(1, headBudget - 1))
    const lastPeriod = Math.max(slice.lastIndexOf('. '), slice.lastIndexOf('; '))
    if (lastPeriod >= Math.floor(headBudget * 0.55)) {
      trimmedHead = slice.slice(0, lastPeriod + 1).trim()
    } else {
      const lastComma = slice.lastIndexOf(', ')
      if (lastComma >= Math.floor(headBudget * 0.65)) {
        trimmedHead = slice.slice(0, lastComma).trim()
      } else {
        trimmedHead = slice.replace(/\s+\S*$/, '').trim() || slice.trim()
      }
      trimmedHead = trimmedHead.replace(/[,;:\s]+$/, '').trim()
      if (trimmedHead && !/[.!?]$/.test(trimmedHead) && trimmedHead.length < headBudget) trimmedHead += '.'
    }
  }
  if (!tail) return trimmedHead
  const needsDot = trimmedHead && !/[.!?]$/.test(trimmedHead)
  return `${trimmedHead}${needsDot ? '.' : ''} ${tail}`.trim()
}

/**
 * Remove metadados técnicos de clipes (`· PERF-01 · canto · edição 24,86–28,34 s...`)
 * de rótulos de seção musical para exibição limpa e prompts sem ruído.
 */
export function cleanMusicalSectionLabel(raw: string | null | undefined): string {
  const text = String(raw ?? '')
    .replace(/\s+/g, ' ')
    .trim()
  if (!text) return 'Seção musical'
  const stripped = text
    .replace(/\s*[·|]\s*PERF-\d+.*$/i, '')
    .replace(/^PERF-\d+\s*[—–-]\s*/i, '')
    .replace(/\s*[·|]\s*(canto|fala|instrumental)\s*[·|].*$/i, '')
    .replace(/\s*[·|]\s*edi[çc][ãa]o\s+\d.*$/i, '')
    .replace(/\s*[·|]\s*gera[çc][ãa]o\s+\d.*$/i, '')
    .replace(/\.{3,}$/, '')
    .trim()
  return (stripped || text).slice(0, 64)
}

/**
 * Identifica pranchas multiângulo / character sheets / band sheets que JAMAIS podem
 * ser usadas como frame inicial (`startFrame`) de Image-to-Video no Veo (pois animariam
 * uma grade de vários ângulos em vez de uma cena cinematográfica única).
 */
export function isUnsuitableI2vStartFrameReference(ref: {
  refId?: string | null
  path?: string | null
  label?: string | null
}): boolean {
  const hay = `${ref.refId ?? ''} ${ref.label ?? ''} ${ref.path ?? ''}`.toLowerCase()
  return /(?:character[_ -]?sheet|band[_ -]?sheet|multi[-_ ]?[aâ]ngulo|multi[-_ ]?angle|turnaround|ref[-_ ]?sheet|[-_ ]sheet[-_ .]|^sheet[-_ ]|perm-cantor|perm-banda|contact[_ -]?sheet|sprite[_ -]?grid|prancha\s+multi)/i.test(
    hay,
  )
}

/**
 * Valida e enriquece prompts cinematográficos segundo a Seção 11:
 * garante linguagem cinematográfica real, bloqueia 360°/canto em B-roll/letras no prompt/espelhamento,
 * preserva regras específicas do artista apenas quando há continuidade de identidade e respeita
 * o limite seguro de caracteres do Google Flow.
 */
export function validateAndEnrichExpansionPrompt(input: {
  videoPrompt: string
  imagePrompt?: string | null
  category: CinematicBrollCategory
  visualPalette?: string | null
  artistRules?: string[]
  stageMapSummary?: string | null
  preserveStageMap?: boolean
  requiresIdentityContinuity?: boolean
  generationStrategy: FlowGenerationStrategy
}): PromptQualityValidationResult {
  const rawVideo = String(input.videoPrompt ?? '').trim()
  const rawImage = input.imagePrompt ? String(input.imagePrompt).trim() : null
  const violations: Array<{ code: string; reason: string }> = []
  const appliedGuardrails: string[] = []

  if (rawVideo.length < 24) {
    violations.push({
      code: 'PROMPT_TOO_SHORT',
      reason: 'Prompt de vídeo muito curto — descreva cena, atmosfera, câmera, iluminação e movimento natural.',
    })
  }

  // Remove cláusulas negativas explícitas (ex.: "no vocal lip-sync close-ups", "without singing lyrics",
  // "zero artificial glow") antes de testar padrões proibidos, evitando falso positivo quando o prompt
  // está justamente proibindo o artefato.
  const stripNegativeClauses = (text: string): string =>
    text.replace(
      /\b(?:no|without|never|zero|avoid|strictly\s+no|sem|n[ãa]o|nunca|evit(?:ar|e))\s+(?:[\w-]+\s+){0,4}?(?:singing\s+lyrics|lip[\s-]*sync(?:ing)?|mouthing\s+words|cantando\s+a\s+letra|articulando\s+palavras|cantor\s+cantando\s+em\s+close|mirror(?:ed)?\s+tattoo|flip(?:ped)?\s+tattoo|tatuagem\s+espelhada|plastic\s+skin|cheap\s+cgi|cartoonish|neon\s+tiktok\s+filter|oversaturated\s+ai\s+glow|360[\s-]*deg(?:ree)?|orbit(?:ing)?\s+360|full\s+360\s+spin)/gi,
      ' ',
    )

  const checkVideo = stripNegativeClauses(rawVideo)
  const checkImage = rawImage ? stripNegativeClauses(rawImage) : null

  for (const rule of FORBIDDEN_PROMPT_PATTERNS) {
    if (rule.regex.test(checkVideo) || (checkImage && rule.regex.test(checkImage))) {
      violations.push({ code: rule.code, reason: rule.reason })
    }
  }

  let enrichedVideo = rawVideo
  if (!/\b(mm|lens|lente|focal|close-?up|medium|wide|plano|enquadramento|depth of field|profundidade)\b/i.test(enrichedVideo)) {
    enrichedVideo += ' Shot on 50mm anamorphic cinema lens with natural shallow depth of field.'
    appliedGuardrails.push('lens_and_depth_specified')
  }
  if (!/\b(dolly|push-?in|pan|tilt|handheld|static|locked-?off|tracking|glid|subtle|suave|lento|slow)\b/i.test(enrichedVideo)) {
    enrichedVideo += ' Subtle, controlled slow dolly camera movement with organic film cadence.'
    appliedGuardrails.push('natural_camera_motion_specified')
  }
  const concisePalette = summarizePaletteForPrompt(input.visualPalette, 180)
  if (
    !/\b(light|lighting|daylight|sunlight|backlight|rim\s+light|ilumina|warm|cool|golden|overcast|sky|sunset|dusk|dawn|lantern|candle|moon|shadow|sombra|kelvin|palette|paleta|cor|tones|muted|slate|earthy)\b/i.test(
      enrichedVideo,
    ) &&
    concisePalette
  ) {
    enrichedVideo += ` Lighting and color atmosphere aligned with visual bible: ${concisePalette}.`
    appliedGuardrails.push('visual_bible_lighting_applied')
  }
  if (input.preserveStageMap && input.stageMapSummary?.trim()) {
    const conciseStage = summarizePaletteForPrompt(input.stageMapSummary, 200)
    enrichedVideo += ` Preserve exact approved stage geography and musician positions: ${conciseStage}.`
    appliedGuardrails.push('stage_map_preserved')
  }
  const shouldIncludeArtistRules =
    input.requiresIdentityContinuity === true ||
    (input.requiresIdentityContinuity === undefined && input.category === 'non_vocal_performance')
  if (shouldIncludeArtistRules && input.artistRules && input.artistRules.length > 0) {
    const rulesStr = input.artistRules
      .slice(0, 2)
      .map((r) => String(r ?? '').replace(/\s+/g, ' ').trim().slice(0, 140))
      .filter(Boolean)
      .join('; ')
    if (rulesStr && !enrichedVideo.toLowerCase().includes('preserve identity')) {
      enrichedVideo += ` Preserve identity and continuity constraints: ${rulesStr}.`
      appliedGuardrails.push('artist_rules_preserved')
    }
  }
  if (!/\b(no singing|no lip|without speaking|sem cantar|sem falar|non-vocal)\b/i.test(enrichedVideo)) {
    enrichedVideo += ' Purely cinematic non-vocal visual moment, natural realism, no singing mouth movement, no text or subtitles.'
    appliedGuardrails.push('non_vocal_realism_guardrail')
  }
  if (enrichedVideo.length > MAX_FLOW_EXPANSION_VIDEO_PROMPT_CHARS) {
    enrichedVideo = compactFlowPromptToLimit(enrichedVideo, MAX_FLOW_EXPANSION_VIDEO_PROMPT_CHARS)
    appliedGuardrails.push('flow_prompt_length_compacted')
  }

  let enrichedImage: string | null = rawImage
  if (input.generationStrategy === 'image_to_video_new_frame') {
    if (!enrichedImage || enrichedImage.length < 20) {
      enrichedImage = `${rawVideo.replace(/\b(slow dolly|tracking shot|camera moves|camera glides)[^.]*\./gi, '').trim()} Photorealistic cinema still frame, rich natural textures, cohesive lighting, crisp optical focus, no text.`
      appliedGuardrails.push('image_prompt_derived_from_scene')
    }
    if (input.preserveStageMap && input.stageMapSummary?.trim() && !enrichedImage.includes(input.stageMapSummary.trim().slice(0, 24))) {
      enrichedImage += ` Stage geography locked: ${summarizePaletteForPrompt(input.stageMapSummary, 200)}.`
    }
  }
  if (enrichedImage && enrichedImage.length > MAX_FLOW_EXPANSION_IMAGE_PROMPT_CHARS) {
    enrichedImage = compactFlowPromptToLimit(enrichedImage, MAX_FLOW_EXPANSION_IMAGE_PROMPT_CHARS)
  }

  return {
    valid: violations.length === 0,
    enrichedVideoPrompt: enrichedVideo.trim(),
    enrichedImagePrompt: enrichedImage ? enrichedImage.trim() : null,
    violations,
    appliedGuardrails,
  }
}

/**
 * Replanejamento inteligente pós-reprovação artística (Seção 17):
 * jamais repete o mesmo prompt falho — altera enquadramento, iluminação, movimento de câmera
 * e reforça correção específica dos defeitos encontrados no QC.
 */
export function buildIntelligentReplanPrompt(input: {
  previousVideoPrompt: string
  previousImagePrompt: string | null
  attemptNumber: number
  qcIssues: string[]
  replanHint?: string | null
  generationStrategy: FlowGenerationStrategy
}): {
  nextVideoPrompt: string
  nextImagePrompt: string | null
  strategyAdjustmentNote: string
} {
  const issuesText = input.qcIssues.join(' ').toLowerCase()
  const adjustments: string[] = []

  if (/anat|hand|finger|face|rosto|m[aã]o|dedo|distor/i.test(issuesText)) {
    adjustments.push('Reframe to medium-wide atmospheric composition avoiding extreme finger/face close-ups; keep subject silhouettes and posture naturally grounded.')
  }
  if (/flicker|morph|warping|artifact|artefato|instab|trem/i.test(issuesText)) {
    adjustments.push('Stabilize temporal continuity with minimal locked-off tripod framing, slower micro-movement, and clean steady practical lighting.')
  }
  if (/dark|escuro|black|preto|expos|underexpos/i.test(issuesText)) {
    adjustments.push('Increase motivated practical key light and rim separation so shadows retain cinematic detail and balanced exposure.')
  }
  if (/static|frozen|congelad|sem movimento|parado/i.test(issuesText)) {
    adjustments.push('Introduce clear organic physical motion (drifting embers, gentle wind in fabric, subtle forward dolly glide, natural breathing and dust motes in light beams).')
  }
  if (/mouth|lip|sing|boca|cant/i.test(issuesText)) {
    adjustments.push('Frame from over-the-shoulder, profile silhouette, or environment detail with mouth closed and zero singing articulation.')
  }
  if (/repet|similar|igual|duplic/i.test(issuesText)) {
    adjustments.push('Choose a completely distinct camera angle, focal length (85mm detail or 28mm wide vista), and fresh foreground depth element.')
  }

  if (adjustments.length === 0) {
    const pivotVariants = [
      'Pivot to a cleaner 35mm establishing angle with motivated warm practical light and gentle lateral dolly.',
      'Pivot to a tactile 85mm shallow-focus detail shot emphasizing atmospheric texture and steady natural motion.',
      'Pivot to a contemplative low-angle composition with strong depth layering and unhurried cinematic drift.',
    ]
    adjustments.push(pivotVariants[(Math.max(1, input.attemptNumber) - 1) % pivotVariants.length]!)
  }

  if (input.replanHint?.trim()) {
    adjustments.push(input.replanHint.trim())
  }

  // Remove sufixos anteriores de replanejamento para não empilhar lixo textual
  const cleanBaseVideo = input.previousVideoPrompt.replace(/\s*\[Revision\s+\d+:[^\]]*\]/gi, '').trim()
  const revisionBlock = `[Revision ${input.attemptNumber + 1}: ${adjustments.join(' ')}]`
  const nextVideoPrompt = `${cleanBaseVideo} ${revisionBlock}`.trim()

  const cleanBaseImage = input.previousImagePrompt
    ? input.previousImagePrompt.replace(/\s*\[Revision\s+\d+:[^\]]*\]/gi, '').trim()
    : null
  const nextImagePrompt =
    input.generationStrategy === 'image_to_video_new_frame' && cleanBaseImage
      ? `${cleanBaseImage} ${revisionBlock}`.trim()
      : cleanBaseImage

  return {
    nextVideoPrompt,
    nextImagePrompt,
    strategyAdjustmentNote: `Estratégia ajustada na tentativa ${input.attemptNumber + 1}: ${adjustments.join(' ')}`,
  }
}

/**
 * Impressão digital determinística para deduplicação de B-rolls (Seção 23).
 * Impede gerar cenas idênticas ou redundantes no mesmo trecho musical.
 */
export function computeExpansionDedupeFingerprint(input: {
  productionId: string
  category: CinematicBrollCategory
  musicalSection: string
  suggestedTimestampSec: number
  artisticPurpose: string
  videoPrompt: string
}): string {
  const bucketSec = Math.round(Math.max(0, input.suggestedTimestampSec) / 6) * 6
  const norm = (s: string) =>
    s
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-z0-9\s]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
  const coreWords = norm(`${input.artisticPurpose} ${input.videoPrompt}`)
    .split(' ')
    .filter((w) => w.length >= 4)
    .slice(0, 12)
    .sort()
    .join('_')
  const raw = `${input.productionId}|${input.category}|${norm(input.musicalSection)}|t${bucketSec}|${coreWords}`
  // Hash FNV-1a 64-bit determinístico puro (sem depender de node:crypto no shared/renderer)
  let h1 = 0x811c9dc5
  let h2 = 0x9e3779b9
  for (let i = 0; i < raw.length; i += 1) {
    const ch = raw.charCodeAt(i)
    h1 ^= ch
    h1 = Math.imul(h1, 0x01000193) >>> 0
    h2 ^= ch + i
    h2 = Math.imul(h2, 0x85ebca6b) >>> 0
  }
  return `expfp_${h1.toString(16).padStart(8, '0')}${h2.toString(16).padStart(8, '0')}`
}

/**
 * Guarda de proteção do LipSync (Seção 16):
 * - Nunca permite classificar B-roll do Flow, zoom ou imagem animada como performance vocal sincronizada.
 * - Permite cutaway B-roll sobre trecho vocal APENAS quando não mostra o cantor articulando palavras fora de sincronia.
 * - Verifica que `syncOffsetSec` e áudio master permanecem intocados.
 */
export function validateExpansionLipSyncSafety(input: {
  targetClipUnderWindow?: EditorClip | null
  showsSingerMouthingLyrics: boolean
  claimedAsVocalLipsync?: boolean
  modifiesMasterAudio?: boolean
  modifiesVocalSyncOffset?: boolean
  modifiesVocalSpeed?: boolean
}): { safe: boolean; violations: string[] } {
  const violations: string[] = []
  if (input.claimedAsVocalLipsync) {
    violations.push('LIPSYNC_BROLL_MISCLASSIFICATION_BLOCKED: B-roll gerado no Google Flow jamais pode ser classificado como performance vocal sincronizada (use ComfyUI LTX-2.3).')
  }
  if (input.showsSingerMouthingLyrics) {
    violations.push('LIPSYNC_OUT_OF_SYNC_MOUTH_BLOCKED: B-roll do Flow não pode mostrar o cantor articulando palavras fora de sincronia.')
  }
  if (input.modifiesMasterAudio) {
    violations.push('MASTER_AUDIO_IMMUTABLE_BLOCKED: A expansão cinematográfica jamais pode alterar ou deslocar o áudio master.')
  }
  if (input.modifiesVocalSyncOffset) {
    violations.push('VOCAL_SYNC_OFFSET_LOCKED: A expansão cinematográfica jamais pode modificar syncOffsetSec de performances vocais.')
  }
  if (input.modifiesVocalSpeed) {
    violations.push('VOCAL_SPEED_LOCKED: Jamais alterar velocidade de performance vocal comprometendo o canto.')
  }
  if (input.targetClipUnderWindow?.locked && input.targetClipUnderWindow.aiSlot?.slotStatus === 'manually_edited') {
    violations.push('MANUAL_EDIT_PROTECTED: Clipe editado manualmente e protegido pelo usuário não pode ser sobrescrito.')
  }
  return { safe: violations.length === 0, violations }
}

/**
 * Auditoria de contenção e justificativa artística para efeitos complementares (Seção 19):
 * NÃO impõe limite numérico fixo, mas identifica acúmulo injustificado de glow/bloom/flash/zoom/shake/godrays
 * quando uma nova filmagem cinematográfica resolveria melhor a necessidade artística.
 */
export function auditComplementaryEffectsJustification(input: {
  timeline: EditorTimeline
  flowExpansionAuthorized: boolean
  plannedNewBrollsCount: number
}): {
  overusedEffects: string[]
  excessiveEffectAccumulation: boolean
  recommendation: string
} {
  const decorativeIds = new Set([
    'glow',
    'bloom',
    'white-flash',
    'camera-shake',
    'earthquake',
    'bits-particles',
    'godray',
    'lens-flare',
    'strobe',
    'zoom-blur',
  ])
  const counts = new Map<string, number>()
  let zoomPunchCount = 0

  for (const clip of input.timeline.clips) {
    if (isEffectClip(clip) && clip.effectId && decorativeIds.has(clip.effectId)) {
      counts.set(clip.effectId, (counts.get(clip.effectId) ?? 0) + 1)
    }
    for (const fx of clip.effects ?? []) {
      if (decorativeIds.has(fx.id)) {
        counts.set(fx.id, (counts.get(fx.id) ?? 0) + 1)
      }
    }
    if (clip.role === 'media' && clip.scale >= 1.12) {
      zoomPunchCount += 1
    }
  }

  const totalDecorative = Array.from(counts.values()).reduce((a, b) => a + b, 0)
  const videoCount = Math.max(
    1,
    input.timeline.clips.filter((c) => c.role === 'media' && !isPlaceholderClip(c)).length,
  )
  const overusedEffects = Array.from(counts.entries())
    .filter(([, n]) => n >= 4)
    .map(([id]) => id)
  if (zoomPunchCount >= Math.max(8, Math.round(videoCount * 0.6))) {
    overusedEffects.push('digital-zoom-punch-in')
  }

  const excessiveEffectAccumulation = totalDecorative > Math.max(10, Math.round(videoCount * 0.7)) || overusedEffects.length >= 2

  const recommendation = excessiveEffectAccumulation
    ? input.flowExpansionAuthorized
      ? `Detectado acúmulo de efeitos complementares (${totalDecorative} instâncias; zoom/punch-in=${zoomPunchCount}). Priorize novas filmagens cinematográficas no Flow (${input.plannedNewBrollsCount} planejadas) e cortes naturais com tratamento de cor em vez de empilhar efeitos.`
      : `Detectado acúmulo de efeitos complementares (${totalDecorative} instâncias). Exigir justificativa artística para cada efeito e priorizar cortes limpos e cor paramétrica.`
    : 'Uso equilibrado de efeitos como recurso complementar às filmagens.'

  return { overusedEffects, excessiveEffectAccumulation, recommendation }
}

/**
 * Avalia critérios de conclusão e proteção contra expansão infinita (Seção 23).
 */
export function evaluateExpansionTermination(session: CinematicExpansionSessionState): {
  shouldStop: boolean
  reason:
    | 'continuing'
    | 'target_achieved'
    | 'all_requests_settled'
    | 'paused_by_user'
    | 'cancelled_by_user'
    | 'dispatch_cap_reached'
    | 'no_authorized_providers'
} {
  if (session.phase === 'paused' || session.pausedAt) {
    return { shouldStop: true, reason: 'paused_by_user' }
  }
  if (session.phase === 'cancelled' || session.cancelledAt) {
    return { shouldStop: true, reason: 'cancelled_by_user' }
  }
  if (!session.allowFlowBrollVideos) {
    return { shouldStop: true, reason: 'no_authorized_providers' }
  }

  const approvedOrImported = session.requests.filter(
    (r) => r.status === 'approved' || r.status === 'imported_to_timeline',
  ).length
  if (session.requestedTargetCount > 0 && approvedOrImported >= session.requestedTargetCount) {
    return { shouldStop: true, reason: 'target_achieved' }
  }

  if (session.totalDispatchesExecuted >= session.maxTotalDispatches) {
    return { shouldStop: true, reason: 'dispatch_cap_reached' }
  }

  const terminalStatuses = new Set<CinematicExpansionOperationalStatus>([
    'approved',
    'imported_to_timeline',
    'failed',
    'blocked_policy',
    'cancelled',
  ])
  const allSettled = session.requests.length > 0 && session.requests.every((r) => terminalStatuses.has(r.status))
  if (allSettled) {
    return { shouldStop: true, reason: 'all_requests_settled' }
  }

  return { shouldStop: false, reason: 'continuing' }
}

/**
 * Gera resumo operacional honesto para a interface (Seção 20):
 * - Nunca contabiliza "Gerando no Flow" antes de `providerAcceptedAt` / ID remoto confirmado.
 * - Sem porcentagens fictícias.
 */
export function summarizeExpansionSessionOperationalState(
  session: CinematicExpansionSessionState | null,
): CinematicExpansionOperationalSummary {
  if (!session) {
    return {
      sessionId: null,
      phase: 'idle',
      quantityMode: 'intelligent',
      requestedTargetCount: 0,
      plannedCount: 0,
      approvedCount: 0,
      importedCount: 0,
      generatingInFlowCount: 0,
      awaitingGenerationCount: 0,
      inInspectionCount: 0,
      replanningCount: 0,
      pausedCount: 0,
      cancelledCount: 0,
      failedCount: 0,
      blockedPolicyCount: 0,
      hasPendingMandatoryExpansions: false,
      shortfallReason: null,
      boundRemoteFlowProjectId: null,
      boundRemoteFlowProjectTitle: null,
    }
  }

  let approvedCount = 0
  let importedCount = 0
  let generatingInFlowCount = 0
  let awaitingGenerationCount = 0
  let inInspectionCount = 0
  let replanningCount = 0
  let pausedCount = 0
  let cancelledCount = 0
  let failedCount = 0
  let blockedPolicyCount = 0

  for (const r of session.requests) {
    switch (r.status) {
      case 'imported_to_timeline':
        importedCount += 1
        approvedCount += 1
        break
      case 'approved':
        approvedCount += 1
        break
      case 'generating_image':
      case 'accepted_by_provider':
      case 'generating_video':
        // Invariante Seção 20: só conta como "gerando no Flow" se houver evidência real de aceitação pelo provedor!
        if (r.providerAcceptedAt || r.remoteVideoJobId || r.remoteImageJobId) {
          generatingInFlowCount += 1
        } else {
          awaitingGenerationCount += 1
        }
        break
      case 'planned':
      case 'awaiting_queue':
      case 'awaiting_video_queue':
        awaitingGenerationCount += 1
        break
      case 'downloading':
      case 'inspecting_image':
      case 'inspecting_qc':
        inInspectionCount += 1
        break
      case 'replanning':
        replanningCount += 1
        break
      case 'paused':
        pausedCount += 1
        break
      case 'cancelled':
        cancelledCount += 1
        break
      case 'blocked_policy':
        blockedPolicyCount += 1
        break
      case 'failed':
        failedCount += 1
        break
    }
  }

  const hasPendingMandatoryExpansions =
    session.phase !== 'completed' &&
    session.phase !== 'cancelled' &&
    session.phase !== 'paused' &&
    (generatingInFlowCount > 0 || awaitingGenerationCount > 0 || inInspectionCount > 0 || replanningCount > 0)

  return {
    sessionId: session.sessionId,
    phase: session.phase,
    quantityMode: session.quantityMode,
    requestedTargetCount: session.requestedTargetCount,
    plannedCount: session.requests.length,
    approvedCount,
    importedCount,
    generatingInFlowCount,
    awaitingGenerationCount,
    inInspectionCount,
    replanningCount,
    pausedCount,
    cancelledCount,
    failedCount,
    blockedPolicyCount,
    hasPendingMandatoryExpansions,
    shortfallReason: session.shortfallReason,
    boundRemoteFlowProjectId: session.boundRemoteFlowProjectId,
    boundRemoteFlowProjectTitle: session.boundRemoteFlowProjectTitle,
  }
}

export interface DirectorProposedExpansionScene {
  artisticPurpose: string
  category: CinematicBrollCategory
  creativeRationale: string
  musicalSection: string
  suggestedTimestampSec: number
  desiredTimelineDurationSec: number
  videoPrompt: string
  imagePrompt?: string | null
  requiresIdentityContinuity?: boolean
  preserveStageMap?: boolean
  requiredReferenceIds?: string[]
  insertionStrategy?: TimelineInsertionStrategy
  reservationId?: string | null
  placeholderClipId?: string | null
}

function tryParseExpansionJsonPayload(rawText: string): Record<string, unknown> | null {
  const source = String(rawText ?? '').trim()
  if (!source) return null

  // 1. Prioriza blocos ```json ... ``` que contenham explicitamente chaves de expansão
  const fencedMatches = [...source.matchAll(/```(?:json)?\s*([\s\S]*?)```/gi)]
  for (let i = fencedMatches.length - 1; i >= 0; i -= 1) {
    const block = fencedMatches[i]?.[1]?.trim() ?? ''
    if (!block) continue
    try {
      const parsed = JSON.parse(block) as Record<string, unknown>
      if (
        parsed &&
        typeof parsed === 'object' &&
        (Array.isArray(parsed.cinematicBrollExpansions) || Array.isArray(parsed.flowExpansionPlans))
      ) {
        return parsed
      }
    } catch {
      /* tenta próximo bloco */
    }
  }

  // 2. Fallback para objeto JSON mais externo após limpeza de cercas markdown
  const cleaned = source
    .replace(/```json/gi, '')
    .replace(/```/g, '')
    .trim()
  const startIdx = cleaned.indexOf('{')
  const endIdx = cleaned.lastIndexOf('}')
  if (startIdx < 0 || endIdx <= startIdx) return null
  try {
    const parsed = JSON.parse(cleaned.slice(startIdx, endIdx + 1)) as Record<string, unknown>
    return parsed && typeof parsed === 'object' ? parsed : null
  } catch {
    return null
  }
}

/**
 * Extrai solicitações estruturadas de novos B-rolls (`cinematicBrollExpansions`) da resposta JSON
 * do Diretor IA (Claude / Codex / Antigravity) tolerando sinônimos naturais do modelo
 * (`narrativePurpose`/`purpose`, `targetStartSec`/`startSec`, `durationSec`, `prompt`,
 * `reservationId`, `placeholderClipId`) para jamais descartar direções autorais reais.
 */
export function extractDirectorBrollExpansionProposals(rawText: string): DirectorProposedExpansionScene[] {
  const parsed = tryParseExpansionJsonPayload(rawText) as {
    cinematicBrollExpansions?: unknown
    flowExpansionPlans?: unknown
  } | null
  if (!parsed) return []

  const validCategories = new Set<CinematicBrollCategory>([
    'narrative',
    'symbolic',
    'ambient',
    'instrumental',
    'non_vocal_performance',
    'continuity',
    'opening_closing',
    'authorial',
  ])
  const validInsertionStrategies = new Set<TimelineInsertionStrategy>([
    'cutaway_overlay',
    'split_insert',
    'replace_inferior_nonvocal',
    'new_broll_layer',
    'opening_hook',
    'closing_tag',
  ])

  const rawList = Array.isArray(parsed.cinematicBrollExpansions)
    ? parsed.cinematicBrollExpansions
    : Array.isArray(parsed.flowExpansionPlans)
      ? parsed.flowExpansionPlans
      : []

  return rawList
    .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
    .map((item): DirectorProposedExpansionScene | null => {
      const videoPrompt = String(item.videoPrompt ?? item.prompt ?? item.visualPrompt ?? '').trim()
      const reservationIdRaw = item.reservationId ?? item.editorialReservationId ?? item.edId ?? item.slotId
      const reservationId =
        typeof reservationIdRaw === 'string' && reservationIdRaw.trim() ? reservationIdRaw.trim() : null
      const placeholderClipIdRaw = item.placeholderClipId ?? item.replaceClipId
      const placeholderClipId =
        typeof placeholderClipIdRaw === 'string' && placeholderClipIdRaw.trim()
          ? placeholderClipIdRaw.trim()
          : null

      const artisticPurpose = String(
        item.artisticPurpose ??
          item.narrativePurpose ??
          item.purpose ??
          item.title ??
          item.description ??
          item.creativeRationale ??
          item.rationale ??
          (typeof item.id === 'string' && item.id.trim()
            ? `Cena autoral ${item.id.trim()}${reservationId ? ` (${reservationId})` : ''}`
            : ''),
      ).trim()
      if (videoPrompt.length < 18 || !artisticPurpose) return null

      const tsRaw = item.suggestedTimestampSec ?? item.targetStartSec ?? item.startSec ?? item.start ?? 0
      const ts = Number(tsRaw)
      const safeTs = Number.isFinite(ts) && ts >= 0 ? Math.round(ts * 100) / 100 : 0

      const durRaw = item.desiredTimelineDurationSec ?? item.durationSec ?? item.duration ?? 5
      const dur = Number(durRaw)
      const safeDur = Number.isFinite(dur) ? Math.max(1.5, Math.min(12, Math.round(dur * 100) / 100)) : 5

      const rawCat = String(item.category ?? '').trim() as CinematicBrollCategory
      const inferredCategory: CinematicBrollCategory = validCategories.has(rawCat)
        ? rawCat
        : safeTs <= 22 && (reservationId === 'ED-01' || /intro|abertura|pr[oó]logo/i.test(artisticPurpose))
          ? 'opening_closing'
          : /simb[oó]l|met[aá]for/i.test(artisticPurpose)
            ? 'symbolic'
            : /instrument|viol|cello|fiddle|bateria|banda/i.test(artisticPurpose)
              ? 'instrumental'
              : /ambient|paisag|atmosfera|rio|estrada/i.test(artisticPurpose)
                ? 'ambient'
                : 'narrative'

      const rawIns = String(item.insertionStrategy ?? '').trim() as TimelineInsertionStrategy
      const insertionStrategy: TimelineInsertionStrategy = validInsertionStrategies.has(rawIns)
        ? rawIns
        : inferredCategory === 'opening_closing' && safeTs < 12
          ? 'opening_hook'
          : 'cutaway_overlay'

      const rawSection = String(
        item.musicalSection ??
          item.section ??
          (reservationId ? `Reserva ${reservationId}` : safeTs < 24 ? 'Introdução' : 'Narrativa'),
      ).trim()

      return {
        artisticPurpose: artisticPurpose.slice(0, 180),
        category: inferredCategory,
        creativeRationale: String(item.creativeRationale ?? item.rationale ?? artisticPurpose).trim().slice(0, 320),
        musicalSection: cleanMusicalSectionLabel(rawSection).slice(0, 60),
        suggestedTimestampSec: safeTs,
        desiredTimelineDurationSec: safeDur,
        videoPrompt: videoPrompt.slice(0, 1400),
        imagePrompt:
          typeof item.imagePrompt === 'string' && item.imagePrompt.trim()
            ? item.imagePrompt.trim().slice(0, 1200)
            : null,
        requiresIdentityContinuity: Boolean(item.requiresIdentityContinuity),
        preserveStageMap: Boolean(item.preserveStageMap),
        requiredReferenceIds: Array.isArray(item.requiredReferenceIds)
          ? item.requiredReferenceIds.map((v) => String(v ?? '').trim()).filter(Boolean)
          : [],
        insertionStrategy,
        reservationId,
        placeholderClipId,
      }
    })
    .filter((x): x is DirectorProposedExpansionScene => Boolean(x))
}

/**
 * Identifica oportunidades reais de expansão cinematográfica a partir da música, letra,
 * conceito, Bíblia Visual, continuidade da timeline e memória anti-repetição do artista.
 * Jamais codifica ideias fixas de uma música específica — extrai motivos diretamente da obra atual.
 */
export function deriveMusicGroundedExpansionOpportunities(input: {
  targetCount: number
  projectName: string
  artistName: string
  genreOrStyle: string
  lyricsSummary?: string
  conceptSummary?: string
  visualPalette?: string
  stageMapSummary?: string | null
  timeline: EditorTimeline
  musicalMap: RichMusicalEditingMap
  continuity: TimelineVisualContinuityReport
  brief: OriginalCinematicDirectionBrief
  memoryDiagnosis: ArtistRepetitionDiagnosis
  directorProposals?: DirectorProposedExpansionScene[]
}): DirectorProposedExpansionScene[] {
  const target = Math.max(0, Math.floor(input.targetCount))
  if (target === 0) return []

  const results: DirectorProposedExpansionScene[] = []
  const usedFingerprints = new Set<string>()
  const totalDur = Math.max(
    input.musicalMap.durationSec || 0,
    ...input.timeline.clips.map((c) => clipEnd(c)),
    0,
  ) || 30

  const addProposal = (prop: DirectorProposedExpansionScene): boolean => {
    const fp = computeExpansionDedupeFingerprint({
      productionId: input.projectName,
      category: prop.category,
      musicalSection: prop.musicalSection,
      suggestedTimestampSec: prop.suggestedTimestampSec,
      artisticPurpose: prop.artisticPurpose,
      videoPrompt: prop.videoPrompt,
    })
    if (usedFingerprints.has(fp)) return false
    usedFingerprints.add(fp)
    results.push(prop)
    return true
  }

  // 1. Prioriza integralmente propostas autorais criadas pelo Diretor IA (Claude / Codex / Antigravity)
  for (const prop of input.directorProposals ?? []) {
    if (results.length >= target) break
    const boundedStart = Math.max(0, Math.min(Math.max(0, totalDur - 1.5), prop.suggestedTimestampSec))
    addProposal({ ...prop, suggestedTimestampSec: Math.round(boundedStart * 100) / 100 })
  }

  if (results.length >= target) return results.slice(0, target)

  // 2. Complementa dinamicamente com oportunidades fundamentadas na estrutura musical e na letra/conceito da obra
  const allLyricClauses = String(input.lyricsSummary ?? '')
    .split(/[/\n.;!?]+/)
    .map((s) => s.trim())
    .filter((s) => s.length >= 12)
  const nonBracketLyricClauses = allLyricClauses.filter((s) => !/^\[[^\]]+\]$/.test(s))
  const lyricClauses = nonBracketLyricClauses.length > 0 ? nonBracketLyricClauses : allLyricClauses
  const conceptFragments = String(input.conceptSummary ?? input.brief.narrativeStrategy ?? '')
    .split(/[|.;]+/)
    .map((s) => s.trim())
    .filter((s) => s.length >= 12)
  const genreHint = summarizeGenreForPrompt(input.genreOrStyle, 90)
  const paletteHint = summarizePaletteForPrompt(
    input.visualPalette?.trim() || input.brief.photographicTreatment.lookDescription,
    180,
  )
  const avoidSet = new Set([
    ...input.memoryDiagnosis.avoidRepeatingOpeningPatterns,
    ...input.memoryDiagnosis.avoidRepeatingEndingPatterns,
  ])

  // Mapeia momentos reais da timeline com planos longos, provisórios, placeholders ou lacunas descobertas
  const videoTrackIds = new Set(input.timeline.tracks.filter((t) => t.kind === 'video' && !t.hidden).map((t) => t.id))
  const visualClips = input.timeline.clips
    .filter((c) => c.role === 'media' && !isPlaceholderClip(c) && videoTrackIds.has(c.trackId))
    .sort((a, b) => a.start - b.start)
  const placeholderClips = input.timeline.clips
    .filter((c) => isPlaceholderClip(c) && videoTrackIds.has(c.trackId))
    .sort((a, b) => a.start - b.start)

  const sections =
    input.musicalMap.sections.length > 0
      ? input.musicalMap.sections.map((s) => ({ ...s, label: cleanMusicalSectionLabel(s.label) }))
      : [
          { label: 'Introdução', role: 'intro' as const, startSec: 0, endSec: totalDur * 0.14 },
          { label: 'Verso 1', role: 'verse' as const, startSec: totalDur * 0.14, endSec: totalDur * 0.34 },
          { label: 'Refrão 1', role: 'chorus' as const, startSec: totalDur * 0.34, endSec: totalDur * 0.54 },
          { label: 'Ponte', role: 'bridge' as const, startSec: totalDur * 0.54, endSec: totalDur * 0.72 },
          { label: 'Clímax', role: 'climax' as const, startSec: totalDur * 0.72, endSec: totalDur * 0.88 },
          { label: 'Encerramento', role: 'outro' as const, startSec: totalDur * 0.88, endSec: totalDur },
        ]

  const categoryCycle: Array<{
    category: CinematicBrollCategory
    rolePreference: string[]
    lens: string
    motion: string
    needsIdentity: boolean
    preserveStage: boolean
    insertion: TimelineInsertionStrategy
    purposeBuilder: (sectionLabel: string, motif: string) => string
    promptBuilder: (sectionLabel: string, motif: string) => string
  }> = [
    {
      category: 'opening_closing',
      rolePreference: ['intro'],
      lens: '35mm anamorphic prime',
      motion: 'unhurried forward dolly glide',
      needsIdentity: false,
      preserveStage: false,
      insertion: 'opening_hook',
      purposeBuilder: (sec, motif) => `Estabelecimento cinematográfico de ${sec} traduzindo a atmosfera central (${motif})`,
      promptBuilder: (_sec, motif) =>
        `Cinematic atmospheric establishing shot inspired by the emotional world of "${motif}" (${genreHint}), shot on 35mm anamorphic prime with deep environmental perspective, motivated practical light (${paletteHint}), organic wind and clean natural air, unhurried forward dolly glide, photorealistic cinema texture, purely environmental symbolic shot with no singer, no microphone, no concert crowd, zero text.`,
    },
    {
      category: 'narrative',
      rolePreference: ['verse', 'bridge'],
      lens: '50mm cinema prime',
      motion: 'gentle lateral tracking shot',
      needsIdentity: false,
      preserveStage: false,
      insertion: 'cutaway_overlay',
      purposeBuilder: (sec, motif) => `Plano narrativo original para ${sec} evocando visualmente "${motif}"`,
      promptBuilder: (_sec, motif) =>
        `Photorealistic narrative cinema cutaway visually translating the story theme "${motif}" for a ${genreHint} music film, natural human storytelling through quiet physical gesture and environment detail, 50mm cinema prime with shallow depth of field, motivated practical illumination (${paletteHint}), gentle lateral tracking shot, authentic film grain, no singer, no microphone, no singing mouth movement.`,
    },
    {
      category: 'symbolic',
      rolePreference: ['chorus', 'bridge', 'climax'],
      lens: '85mm macro-capable cinema lens',
      motion: 'delicate floating push-in',
      needsIdentity: false,
      preserveStage: false,
      insertion: 'cutaway_overlay',
      purposeBuilder: (sec, motif) => `Metáfora visual simbólica no arco de ${sec} (${motif})`,
      promptBuilder: (_sec, motif) =>
        `Poetic visual metaphor shot representing the emotional core of "${motif}", tactile close detail of light interacting with natural elements and organic shadow movement, 85mm cinema lens with creamy bokeh, rich lighting temperature (${paletteHint}), delicate slow push-in, grounded photorealism, zero artificial CGI glow.`,
    },
    {
      category: 'ambient',
      rolePreference: ['verse', 'intro', 'outro'],
      lens: '28mm wide cinema lens',
      motion: 'steady subtle pan across landscape and architecture',
      needsIdentity: false,
      preserveStage: false,
      insertion: 'new_broll_layer',
      purposeBuilder: (sec, motif) => `Respiro ambiental e textura do mundo visual em ${sec} (${motif})`,
      promptBuilder: (_sec, motif) =>
        `Wide architectural and environmental atmosphere frame rooted in "${motif}", rich tactile materials, real practical light sources casting long natural shadows (${paletteHint}), 28mm cinema lens, steady subtle horizontal pan, authentic atmospheric depth and natural stillness.`,
    },
    {
      category: 'instrumental',
      rolePreference: ['chorus', 'climax', 'bridge'],
      lens: '85mm cinema prime',
      motion: 'subtle handheld micro-dolly around instrument detail',
      needsIdentity: Boolean(input.stageMapSummary),
      preserveStage: Boolean(input.stageMapSummary),
      insertion: 'cutaway_overlay',
      purposeBuilder: (sec) => `Detalhe instrumental cinematográfico ampliando a energia musical em ${sec}`,
      promptBuilder: () =>
        `Intimate cinematic detail shot of live musicians' hands and acoustic/orchestral instruments resonating with the arrangement (${genreHint}), warm motivated stage rim light (${paletteHint}), shallow focus 85mm prime, subtle organic push-in along vibrating strings and wood grain, no singer face singing.`,
    },
    {
      category: 'non_vocal_performance',
      rolePreference: ['bridge', 'verse', 'climax'],
      lens: '50mm cinema prime',
      motion: 'contemplative slow side-profile tracking',
      needsIdentity: true,
      preserveStage: Boolean(input.stageMapSummary),
      insertion: 'cutaway_overlay',
      purposeBuilder: (sec) => `Momento contemplativo não-vocal do artista em ${sec} (sem articulação labial)`,
      promptBuilder: () =>
        `Contemplative non-vocal cinematic shot of the artist in quiet emotional reflection between verses, mouth completely closed, breathing naturally in the environment of "${input.projectName}", framed from subtle three-quarter back/profile angle on 50mm cinema lens, motivated lighting (${paletteHint}), slow steady tracking movement, strict visual continuity.`,
    },
    {
      category: 'continuity',
      rolePreference: ['verse', 'chorus'],
      lens: '40mm cinema prime',
      motion: 'smooth architectural glide bridging cuts',
      needsIdentity: Boolean(input.stageMapSummary),
      preserveStage: Boolean(input.stageMapSummary),
      insertion: 'split_insert',
      purposeBuilder: (sec) => `Plano de continuidade espacial conectando cenas em ${sec}`,
      promptBuilder: () =>
        `Spatial continuity bridge shot gliding organically through the established environment of "${input.projectName}", matching exposure, color temperature and set geometry (${paletteHint}), 40mm cinema lens, smooth restrained forward movement connecting adjacent performance shots seamlessly.`,
    },
    {
      category: 'opening_closing',
      rolePreference: ['outro', 'climax'],
      lens: '35mm cinema prime',
      motion: 'slow contemplative pull-back',
      needsIdentity: false,
      preserveStage: false,
      insertion: 'closing_tag',
      purposeBuilder: (sec, motif) => `Encerramento contemplativo autoral para ${sec} (${motif})`,
      promptBuilder: (_sec, motif) =>
        `Contemplative closing cinema shot concluding the emotional journey of "${motif}" (${genreHint}), lingering natural light fading softly across the environment (${paletteHint}), 35mm cinema lens, gentle slow pull-back with peaceful visual resolution, photorealistic film texture.`,
    },
  ]

  // 2a. Antes do ciclo genérico, prioriza reservas explícitas (placeholders ED-XX) ainda sem cobertura
  for (let pIdx = 0; pIdx < placeholderClips.length && results.length < target; pIdx += 1) {
    const ph = placeholderClips[pIdx]!
    const phStart = Math.max(0, ph.start)
    const phDur = Math.max(2, clipDuration(ph))
    const alreadyCovered = results.some(
      (r) =>
        (r.placeholderClipId && r.placeholderClipId === ph.id) ||
        (r.suggestedTimestampSec >= phStart - 0.5 && r.suggestedTimestampSec < phStart + phDur - 0.5),
    )
    if (alreadyCovered) continue

    const matchedSec =
      sections.find((s) => phStart >= s.startSec - 0.5 && phStart < s.endSec + 0.5) ??
      sections[pIdx % sections.length]!
    const template =
      phStart < 6
        ? categoryCycle[0]!
        : phStart >= totalDur - 18
          ? categoryCycle[categoryCycle.length - 1]!
          : categoryCycle[(pIdx % 4) + 1]!
    const motifSource =
      lyricClauses[pIdx % Math.max(1, lyricClauses.length)] ??
      conceptFragments[pIdx % Math.max(1, conceptFragments.length)] ??
      input.brief.emotionalIntent ??
      input.projectName
    const motifClean = motifSource.replace(/["'“”]/g, '').slice(0, 90)
    const resId = ph.aiSlot?.sceneId ?? (ph.assetId.startsWith('placeholder:') ? ph.assetId.slice('placeholder:'.length) : null)

    addProposal({
      artisticPurpose: template.purposeBuilder(matchedSec.label, motifClean),
      category: template.category,
      creativeRationale: `Reserva editorial ${resId ?? `#${pIdx + 1}`} (${Math.round(phStart)}s–${Math.round(phStart + phDur)}s) coberta com B-roll cinematográfico inédito.`,
      musicalSection: matchedSec.label,
      suggestedTimestampSec: Math.round(phStart * 100) / 100,
      desiredTimelineDurationSec: Math.round(Math.max(2.5, Math.min(8, phDur)) * 100) / 100,
      videoPrompt: template.promptBuilder(matchedSec.label, motifClean),
      imagePrompt: null,
      requiresIdentityContinuity: false,
      preserveStageMap: false,
      requiredReferenceIds: [],
      insertionStrategy: phStart < 6 ? 'opening_hook' : 'cutaway_overlay',
      reservationId: resId,
      placeholderClipId: ph.id,
    })
  }

  let cursor = 0
  let safetyCounter = 0
  while (results.length < target && safetyCounter < target * 6) {
    safetyCounter += 1
    const template = categoryCycle[cursor % categoryCycle.length]!
    const secIdx = cursor % sections.length
    const preferredSection =
      sections.find(
        (s) =>
          template.rolePreference.includes(s.role) &&
          !results.some((r) => Math.abs(r.suggestedTimestampSec - (s.startSec + (s.endSec - s.startSec) * 0.35)) < 4),
      ) ?? sections[secIdx]!

    const secSpan = Math.max(2, preferredSection.endSec - preferredSection.startSec)
    const offsetFrac = 0.2 + ((cursor * 0.23) % 0.55)
    let ts = Math.max(0.4, Math.min(totalDur - 2.5, preferredSection.startSec + secSpan * offsetFrac))
    if (
      template.insertion === 'opening_hook' &&
      !avoidSet.has('atmospheric_landscape_slow_burn') &&
      !results.some((r) => r.suggestedTimestampSec < 4)
    ) {
      ts = Math.min(2.0, totalDur * 0.04)
    } else if (template.insertion === 'closing_tag' && !results.some((r) => r.suggestedTimestampSec > totalDur - 8)) {
      ts = Math.max(0, totalDur - Math.min(5.5, secSpan * 0.85))
    }

    // Se houver clipe longo não-vocal ou provisório na seção, alinha o cutaway nele (sem colidir com timestamp já usado)
    const clipInSection = visualClips.find(
      (c) => c.start >= preferredSection.startSec - 1 && c.start <= preferredSection.endSec && clipDuration(c) >= 3.0,
    )
    if (clipInSection && template.insertion !== 'opening_hook' && template.insertion !== 'closing_tag') {
      const candidateTs = Math.round((clipInSection.start + Math.min(1.0, clipDuration(clipInSection) * 0.25)) * 100) / 100
      if (!results.some((r) => Math.abs(r.suggestedTimestampSec - candidateTs) < 2.5)) {
        ts = candidateTs
      }
    }

    // Garante espaçamento mínimo quando outro B-roll já ocupa o mesmo segundo
    if (results.some((r) => Math.abs(r.suggestedTimestampSec - ts) < 2.0)) {
      ts = Math.min(totalDur - 2.5, Math.max(0.4, (cursor * Math.max(4, totalDur / Math.max(2, target))) % Math.max(6, totalDur - 3)))
    }

    const motifSource =
      lyricClauses[cursor % Math.max(1, lyricClauses.length)] ??
      conceptFragments[cursor % Math.max(1, conceptFragments.length)] ??
      input.brief.emotionalIntent ??
      input.projectName
    const motifClean = motifSource.replace(/["'“”]/g, '').slice(0, 90)
    const desiredDur = Math.round(Math.max(2.5, Math.min(5.5, secSpan * 0.45)) * 100) / 100

    addProposal({
      artisticPurpose: template.purposeBuilder(preferredSection.label, motifClean),
      category: template.category,
      creativeRationale: `Oportunidade identificada na seção "${preferredSection.label}" (${Math.round(ts)}s) para ampliar linguagem visual e quebrar repetição de planos sem depender de efeitos artificiais.`,
      musicalSection: preferredSection.label,
      suggestedTimestampSec: Math.round(ts * 100) / 100,
      desiredTimelineDurationSec: desiredDur,
      videoPrompt: template.promptBuilder(preferredSection.label, motifClean),
      imagePrompt: template.needsIdentity
        ? `Photorealistic cinema still frame for ${preferredSection.label} of "${input.projectName}": ${motifClean}, lighting aligned with ${paletteHint}, ${template.lens}, crisp focus, strict continuity.`
        : null,
      requiresIdentityContinuity: template.needsIdentity,
      preserveStageMap: template.preserveStage,
      requiredReferenceIds: [],
      insertionStrategy: template.insertion,
    })
    cursor += 1
  }

  return results.slice(0, target)
}
