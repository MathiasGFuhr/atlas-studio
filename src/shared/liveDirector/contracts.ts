import type { AiStudioIntervalClass } from '../aiStudio/types'
import type { FlowMusicPlan } from '../flowMusic'
import type { NeuralChatProvider, NeuralChatProviderStatus } from '../neural/contracts'
import { detectDuplicateSignatureGestures } from './creativeRepertoire'

export type LiveDirectorReferenceRole =
  | 'singer'
  | 'co_singer'
  | 'band'
  | 'microphone'
  | 'venue'
  | 'stage'
  | 'instrument'
  | 'audience'
  | 'other'

export const LIVE_DIRECTOR_ROLE_LABELS: Record<LiveDirectorReferenceRole, string> = {
  singer: 'Cantor (CharacterSheet Look)',
  co_singer: '2º Cantor / Participação (CharacterSheet Look)',
  band: 'Banda (CharacterSheet Look)',
  microphone: 'Microfone (CharacterSheet)',
  venue: 'Cenário / Local do Show',
  stage: 'Palco com Todos (Plano Geral)',
  instrument: 'Instrumento',
  audience: 'Plateia',
  other: 'Outro',
}

export type LiveDirectorVocalistSlot = 'primary' | 'secondary' | 'both' | 'instrumental'

export const LIVE_DIRECTOR_VOCALIST_LABELS: Record<LiveDirectorVocalistSlot, string> = {
  primary: 'Cantor 1 (Principal)',
  secondary: 'Cantor 2 (Participação)',
  both: 'Os dois juntos (Dueto)',
  instrumental: 'Instrumental / Banda',
}

export type LiveDirectorBrollKind =
  | 'guitar_solo'
  | 'band_interaction'
  | 'audience_singing'
  | 'fan_reaction'
  | 'stage_wide'
  | 'lighting_beat'
  | 'instrument_close'

export const LIVE_DIRECTOR_BROLL_LABELS: Record<LiveDirectorBrollKind, string> = {
  guitar_solo: 'Solo / Guitarra',
  band_interaction: 'Banda em cena',
  audience_singing: 'Plateia cantando',
  fan_reaction: 'Reação de fã',
  stage_wide: 'Plano amplo do palco',
  lighting_beat: 'Luzes no ritmo',
  instrument_close: 'Close de instrumento',
}

export type LiveDirectorBrollEngine = 'atlas_flow' | 'comfy_music_broll'
export type LiveDirectorFrameStatus = 'pending' | 'sent_to_flow' | 'approved'
export type LiveDirectorAudioSource = 'original_master' | 'instrumental_no_vocals' | 'none'
export type LiveDirectorMicRig = 'handheld_wireless' | 'stand_fixed'
export type LiveDirectorSingerInstrument = 'none' | 'acoustic_guitar' | 'electric_guitar'

export const LIVE_DIRECTOR_MIC_RIG_LABELS: Record<LiveDirectorMicRig, string> = {
  handheld_wireless: 'Microfone sem fio na mão (movimento livre e contínuo no palco)',
  stand_fixed: 'Microfone fixo no pedestal (cantor fixo na marca — só mudam as câmeras)',
}

export const LIVE_DIRECTOR_SINGER_INSTRUMENT_LABELS: Record<LiveDirectorSingerInstrument, string> = {
  none: 'Só microfone (sem violão ou guitarra no cantor)',
  acoustic_guitar: 'Violão acústico em todas as cenas (trava pedestal)',
  electric_guitar: 'Guitarra elétrica em todas as cenas (trava pedestal)',
}

export interface LiveDirectorInstrumentalTrack {
  status: 'ready' | 'missing'
  source: 'demucs_cache' | 'demucs_generated' | 'uploaded' | 'none'
  trackId?: string | null
  filePath: string | null
  fileName: string | null
  durationSec: number | null
  durationDeltaSec: number | null
  detail: string
}

export interface LiveDirectorConcept {
  id: string
  title: string
  venue: string
  atmosphere: string
  wardrobeSummary: string
  bandLineup: string
  lightingPalette: string
  userBrief: string
  approved: boolean
  /** Tipo físico de microfone travado para o show inteiro (sem fio na mão vs pedestal fixo). */
  micRig?: LiveDirectorMicRig
  /** Instrumento físico tocado pelo cantor em TODAS as cenas (ou 'none' = só microfone). */
  singerInstrument?: LiveDirectorSingerInstrument
}

export interface LiveDirectorReference {
  id: string
  role: LiveDirectorReferenceRole
  label: string
  prompt: string
  filePath: string | null
  source: 'uploaded' | 'flow_planned' | 'flow_generated' | 'artist_existing'
  approved: boolean
}

export interface LiveDirectorConceptProposal {
  id: string
  title: string
  venue: string
  atmosphere: string
  wardrobeSummary: string
  bandLineup: string
  lightingPalette: string
  micRig?: LiveDirectorMicRig
  singerInstrument?: LiveDirectorSingerInstrument
  suggestedReferences: Array<{
    role: LiveDirectorReferenceRole
    label: string
    prompt: string
  }>
}

export interface LiveDirectorCameraStation {
  id: string
  name: string
  lensAndFraming: string
  angleAndBackground: string
}

/**
 * Parte 1 fixa + linha de áudio final no padrão oficial Lightricks LTX-2.3 (Reference Sheet / Ingredients).
 * Mantida 100% idêntica em todos os planos do show; só a Parte 2 (Target Description) muda por cena.
 */
export interface LiveDirectorLtxReferenceSheet {
  leftSinger: string
  /** Continuidade opcional do 2º cantor quando o show é um dueto / participação. */
  leftCoSinger?: string
  topRightBand: string
  bottomRightStage: string
  audioLine: string
}

/** Camada A: base contínua 100% LipSync/Performance cobrindo a música sem reiniciar o sincronismo. */
export interface LiveDirectorLayerAScene {
  id: string
  cutNumber: number
  startSec: number
  endSec: number
  durationSec: number
  section: string
  intervalClass: AiStudioIntervalClass
  requiresLipSync: boolean
  /** Em shows de dueto, indica qual cantor faz o LipSync neste corte (Cantor 1, Cantor 2, ambos ou instrumental). */
  vocalist?: LiveDirectorVocalistSlot
  lyricExcerpt: string
  /** Câmera fixa da mesa de corte usada neste corte (ex.: CAM 1, CAM 2, CAM 3). */
  cameraId?: string
  framing: string
  cameraAngle: string
  cameraMotion: string
  performerAction: string
  stageState: string
  lightingCue: string
  referenceIds: string[]
  imagePrompt: string
  videoPrompt: string
  audioSource: 'original_master'
  frameStatus: LiveDirectorFrameStatus
  frameImagePath?: string | null
  videoPath?: string | null
  /** Número exato da cena no lote RunPod/ComfyUI (1..N), garantindo encaixe fiel em lotes A+B juntos. */
  runpodSceneNumber?: number | null
  approved: boolean
}

/** Camada B: cenas complementares de show (guitarra, plateia, fãs, luzes, banda) sobrepostas à Camada A. */
export interface LiveDirectorLayerBScene {
  id: string
  index: number
  startSec: number
  endSec: number
  durationSec: number
  kind: LiveDirectorBrollKind
  title: string
  actionDescription: string
  cameraMotion: string
  stageStateSync: string
  lightingCueSync: string
  engine: LiveDirectorBrollEngine
  audioSource: LiveDirectorAudioSource
  referenceIds: string[]
  imagePrompt: string
  videoPrompt: string
  frameStatus: LiveDirectorFrameStatus
  frameImagePath?: string | null
  videoPath?: string | null
  /** Número exato da cena no lote RunPod/ComfyUI unificado A+B (ex.: 25..34 na pasta lipsync/). */
  runpodSceneNumber?: number | null
  approved: boolean
}

export interface LiveDirectorValidationSummary {
  valid: boolean
  layerACount: number
  layerALipSyncCount: number
  layerACoveragePct: number
  layerBCount: number
  layerBCoveragePct: number
  framesApprovedCount: number
  framesTotalCount: number
  warnings: string[]
}

export interface LiveShowDirectionPlan {
  generatedAt: string
  provider: NeuralChatProvider
  showArcSummary: string
  /** Mapa imutável do palco: onde fica o cantor, cada integrante da banda e o fundo do cenário. */
  stageBlockingSummary?: string
  /** Mesa de câmeras fixas do show (CAM 1..CAM 6) reutilizadas com fundo coerente em todos os cortes. */
  cameraRig?: LiveDirectorCameraStation[]
  /** Parte 1 fixa (Left/Top Right/Bottom Right) + linha de áudio padrão Lightricks LTX-2.3. */
  ltxReferenceSheet?: LiveDirectorLtxReferenceSheet
  neuralMemoriesUsed: number
  antiRepetitionNote: string
  approved: boolean
  layerA: LiveDirectorLayerAScene[]
  layerB: LiveDirectorLayerBScene[]
  validation: LiveDirectorValidationSummary
}

export interface LiveDirectorFlowBatchMap {
  batchId: string
  kind:
    | 'references'
    | 'references_sheets'
    | 'references_stage'
    | 'layerA_frames'
    | 'layerB_frames'
    | 'all_frames'
    | 'layerB_videos'
  items: Array<{
    sceneNumber: number
    sceneId?: string
    surface?: 'images' | 'videos'
    target: 'ref' | 'A' | 'B'
    itemId: string
  }>
}

export interface LiveDirectorProjectPlan {
  schemaVersion: 1
  projectId: string
  projectName: string
  channelId: string | null
  /** Canal opcional do 2º cantor cadastrado para shows em dueto / participação (feat). */
  secondaryChannelId?: string | null
  /** Mapa opcional de quem canta cada corte vocal (`cutNumber` -> `'primary' | 'secondary' | 'both' | 'instrumental'`). */
  cutVocalAssignments?: Record<number, LiveDirectorVocalistSlot>
  trackId: string | null
  trackName: string | null
  durationSec: number
  bpm: number | null
  musicPlanId: string | null
  musicFingerprint: string | null
  lipSyncCoverageMode: 'full_100'
  instrumentalAudio: LiveDirectorInstrumentalTrack
  concept: LiveDirectorConcept | null
  conceptProposals: LiveDirectorConceptProposal[]
  references: LiveDirectorReference[]
  direction: LiveShowDirectionPlan | null
  flowLinks: {
    referencesBatchId: string | null
    framesBatchId: string | null
    videosBatchId?: string | null
    batchMaps?: LiveDirectorFlowBatchMap[]
  }
  updatedAt: string
}

export interface LiveDirectorArtistCast {
  channelId: string
  stageName: string
  hasProfile: boolean
  formationType: 'solo' | 'band'
  characterSheetPath: string | null
  primaryPhotoPath: string | null
  bandSheetPath: string | null
  bandMembers: Array<{ name: string; instrument: string; appearanceNotes?: string }>
  immutableTraits: string
  distinctiveMarks: string
  wardrobeNotes: string
  musicalStyleNotes: string
  singerSheetSummary?: string
  bandSheetSummary?: string
  officialEquipmentNotes?: string
}

export interface LiveDirectorGalleryImageOption {
  sceneNumber: number
  assetId: string
  version: number
  filePath: string
  approvalStatus: 'pending' | 'approved' | 'rejected'
  promptSnippet: string
}

export interface LiveDirectorNeuralRuleCard {
  id: string
  scope: 'user' | 'artist' | 'project'
  status: 'confirmed' | 'candidate'
  category: string
  title: string
  text: string
  revision: string
  updatedAt: string
  isAntiError: boolean
  rejectedImagePath?: string | null
  rejectedSceneNumber?: number | null
}

export interface LiveDirectorNeuralPanelSnapshot {
  enabled: boolean
  accountId: string | null
  confirmedCount: number
  candidateCount: number
  rules: LiveDirectorNeuralRuleCard[]
  galleryImages?: LiveDirectorGalleryImageOption[]
}

export interface LiveDirectorSaveNeuralRuleInput {
  projectId: string
  scope: 'user' | 'artist' | 'project'
  category: string
  title: string
  text: string
  confirmImmediately?: boolean
  rejectedImagePath?: string | null
  rejectedSceneNumber?: number | null
}

export interface LiveDirectorReviewNeuralRuleInput {
  projectId: string
  memoryId: string
  expectedRevision: string
  decision: 'confirmed' | 'dismissed' | 'deleted'
}

export type LiveDirectorBackgroundTaskKind =
  | 'analyze'
  | 'instrumental'
  | 'concepts'
  | 'direction'
  | 'refine'
  | 'flow_send'
  | 'lipsync_prepare'
  | 'export_audios'
  | 'assemble_editor'

export interface LiveDirectorBackgroundTask {
  id: string
  projectId: string
  kind: LiveDirectorBackgroundTaskKind
  /** Chave compatível com o estado visual `busy` da UI (ex.: 'concepts', 'direction', 'analyze', 'flow_layerA_frames'). */
  busyKey: string
  label: string
  status: 'running' | 'completed' | 'failed'
  startedAt: string
  finishedAt?: string | null
  message?: string | null
  error?: string | null
}

export interface LiveDirectorWorkspaceSnapshot {
  plan: LiveDirectorProjectPlan
  musicPlan: FlowMusicPlan | null
  artistCast: LiveDirectorArtistCast | null
  /** Ficha completa do 2º cantor cadastrado quando o show está em modo dueto / participação. */
  secondaryArtistCast?: LiveDirectorArtistCast | null
  providers: NeuralChatProviderStatus[]
  neuralContextAvailable: boolean
  neuralConfirmedCount: number
  neuralCandidateCount?: number
  artistHistoryCount: number
  demucsAvailable: boolean
  /** Tarefas em andamento neste show dentro do processo principal (sobrevivem à troca de aba/show). */
  activeTasks?: LiveDirectorBackgroundTask[]
}

export interface LiveDirectorAnalyzeMusicInput {
  projectId: string
  trackId: string
  language: 'pt' | 'en' | 'es' | 'de' | 'fr' | 'auto'
  /** Teto máximo por corte da Camada A (4s a 25s, compatível com takes longos de LipSync LTX-2.3). */
  maxCutSec: number
  /** Quando true, inicia a separação Demucs em segundo plano no processo principal após concluir a análise. */
  autoSeparateInstrumental?: boolean
}

export interface LiveDirectorImportTrackInput {
  projectId: string
  filePath: string
  /** Quando true, inicia a separação Demucs em segundo plano no processo principal após importar. */
  autoSeparateInstrumental?: boolean
}

export interface LiveDirectorImportTrackResult {
  trackId: string
  trackName: string
  folderPath: string
  workspace: LiveDirectorWorkspaceSnapshot
}

export interface LiveDirectorPrepareInstrumentalInput {
  projectId: string
  trackId: string
  uploadedFilePath?: string | null
  clearUploaded?: boolean
}

export interface LiveDirectorExportDualAudioInput {
  projectId: string
  trackId: string
}

export interface LiveDirectorExportDualAudioResult {
  exportDir: string
  layerADir: string
  layerBDir: string | null
  layerACount: number
  layerBCount: number
  usedInstrumental: boolean
}

export interface LiveDirectorDeleteShowResult {
  deleted: boolean
  projectId: string
  projectName: string
  removedFolderFiles: number
  removedFolderDirs: number
  preservedMusicFiles: string[]
  folderPreserved: string | null
}

export interface LiveDirectorAssembleEditorResult {
  editorProjectId: string
  editorProjectName: string
  placedCounts: {
    singer: number
    band: number
    audience: number
    broll: number
  }
  totalPlaced: number
  missingLayerACount: number
  missingLayerBCount: number
}

export interface LiveDirectorProposeConceptsInput {
  projectId: string
  trackId: string
  provider: NeuralChatProvider
  userBrief?: string
}

export interface LiveDirectorGenerateDirectionInput {
  projectId: string
  trackId: string
  provider: NeuralChatProvider
  extraNotes?: string
}

export interface LiveDirectorRefineSceneInput {
  projectId: string
  provider: NeuralChatProvider
  layer: 'A' | 'B'
  sceneId: string
  instruction: string
}

export interface LiveDirectorSendToFlowInput {
  projectId: string
  target:
    | 'references'
    | 'references_sheets'
    | 'references_stage'
    | 'layerA_frames'
    | 'layerB_frames'
    | 'all_frames'
    | 'layerB_videos'
  /** Quando true, inicia automaticamente a fila do Estúdio Flow no processo principal (não depende da aba ficar aberta). */
  autoStart?: boolean
}

export interface LiveDirectorSendToFlowResult {
  batchId: string
  sceneCount: number
  affectedSceneIds?: string[]
  startedCount?: number
  autoStartError?: string | null
  plan: LiveDirectorProjectPlan
}

export interface LiveDirectorSyncFlowResult {
  workspace: LiveDirectorWorkspaceSnapshot
  syncedReferences: number
  syncedLayerA: number
  syncedLayerB: number
  syncedVideos: number
}

export type LiveDirectorPrepareLipSyncLayer = 'A' | 'B' | 'AB'

export interface LiveDirectorPrepareLipSyncInput {
  projectId: string
  trackId: string
  layer: LiveDirectorPrepareLipSyncLayer
}

export interface LiveDirectorPrepareLipSyncResult {
  workspace: LiveDirectorWorkspaceSnapshot
  layer: LiveDirectorPrepareLipSyncLayer
  preparedCount: number
  layerACount?: number
  layerBCount?: number
  missingFrameCount: number
  refIds: string[]
  outputDir: string
}

export interface LiveDirectorContinuityContext {
  micRig: LiveDirectorMicRig
  singerInstrument: LiveDirectorSingerInstrument
  hasBand: boolean
  /** Indica se o corte atual da Camada A exige sincronia labial (LTX-2.3), travando proximidade facial nítida. */
  requiresLipSync?: boolean
  /** Indica se o show possui dois cantores oficiais cadastrados (dueto / participação). */
  isDuet?: boolean
  primarySingerName?: string
  secondarySingerName?: string
  /** Vocalista ativo no corte atual da Camada A (quando aplicável em dueto). */
  activeVocalist?: LiveDirectorVocalistSlot
}

function normalizeVocalMatchText(value: string): string {
  return String(value ?? '')
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

function nameAliases(name: string | null | undefined): string[] {
  const norm = normalizeVocalMatchText(name ?? '')
  if (!norm) return []
  const aliases = new Set<string>([norm])
  const words = norm.split(' ').filter((w) => w.length >= 3)
  if (words.length > 0) aliases.add(words[0]!)
  if (words.length >= 2) aliases.add(`${words[0]} ${words[1]}`)
  return [...aliases]
}

function detectSpeakerFromMarker(
  rawMarker: string,
  primaryAliases: string[],
  secondaryAliases: string[],
): LiveDirectorVocalistSlot | null {
  const norm = normalizeVocalMatchText(rawMarker)
  if (!norm) return null
  if (/\b(?:dueto|duet|juntos|ambos|todos|both|together|all|coro\s+duplo|vozes\s+juntas|1\s*e\s*2)\b/.test(norm)) {
    return 'both'
  }
  const hasPrimary =
    /\b(?:cantor\s*1|cantora\s*1|voz\s*1|1a?\s*voz|singer\s*1|lead\s*1|principal)\b/.test(norm) ||
    primaryAliases.some((alias) => new RegExp(`\\b${alias.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`).test(norm))
  const hasSecondary =
    /\b(?:cantor\s*2|cantora\s*2|voz\s*2|2a?\s*voz|singer\s*2|feat|participacao|convidado|convidada|co\s*singer|segundo\s+cantor|segunda\s+cantora)\b/.test(
      norm,
    ) ||
    secondaryAliases.some((alias) => new RegExp(`\\b${alias.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`).test(norm))
  if (hasPrimary && hasSecondary) return 'both'
  if (hasSecondary) return 'secondary'
  if (hasPrimary) return 'primary'
  return null
}

/**
 * Infere deterministicamente (0 tokens) quem canta cada corte vocal a partir de marcadores na letra
 * (ex.: `[Cantor 1]`, `[Cantor 2]`, `[Juntos]`, `[Dueto]`, `[Daniel]`, `[Maria]`, `Maria:`, `[Refrão - Daniel e Maria]`).
 * Preserva sempre escolhas manuais já existentes em `existingAssignments` (a menos que `overwriteExisting` seja true).
 */
export function inferLiveDirectorCutVocalists(input: {
  lyrics: string
  cuts: Array<{ sceneNumber: number; requiresLipSync: boolean; editorialLyricExcerpt?: string }>
  primarySingerName?: string | null
  secondarySingerName?: string | null
  existingAssignments?: Record<number, LiveDirectorVocalistSlot> | null
  overwriteExisting?: boolean
}): {
  assignments: Record<number, LiveDirectorVocalistSlot>
  matchedCount: number
  hasSpeakerTags: boolean
} {
  const primaryAliases = nameAliases(input.primarySingerName)
  const secondaryAliases = nameAliases(input.secondarySingerName)
  const existing = input.existingAssignments ?? {}
  const assignments: Record<number, LiveDirectorVocalistSlot> = {}
  for (const [k, v] of Object.entries(existing)) {
    const num = Number(k)
    if (Number.isInteger(num) && num >= 1 && (v === 'primary' || v === 'secondary' || v === 'both' || v === 'instrumental')) {
      assignments[num] = v
    }
  }

  const taggedLines: Array<{ speaker: LiveDirectorVocalistSlot; norm: string; tokens: Set<string> }> = []
  let currentSpeaker: LiveDirectorVocalistSlot | null = null
  let hasSpeakerTags = false

  for (const rawLine of String(input.lyrics ?? '').split(/\r?\n/)) {
    const trimmed = rawLine.trim()
    if (!trimmed) continue

    // Caso 1: cabeçalho em colchetes ou parênteses, ex.: [Verso 1 - Maria] ou [Juntos]
    const bracketOnly = /^[\[(]([^\]()]{1,100})[\])]\s*$/.exec(trimmed)
    if (bracketOnly) {
      const detected = detectSpeakerFromMarker(bracketOnly[1]!, primaryAliases, secondaryAliases)
      if (detected) {
        currentSpeaker = detected
        hasSpeakerTags = true
      }
      continue
    }

    // Caso 2: prefixo em colchetes ou "Nome:" na mesma linha da letra
    let lineText = trimmed
    const inlineBracket = /^[\[(]([^\]()]{1,80})[\])]\s*[:-]?\s*(.*)$/.exec(trimmed)
    if (inlineBracket) {
      const detected = detectSpeakerFromMarker(inlineBracket[1]!, primaryAliases, secondaryAliases)
      if (detected) {
        currentSpeaker = detected
        hasSpeakerTags = true
        lineText = inlineBracket[2]?.trim() ?? ''
      }
    } else {
      const colonPrefix = /^([^:]{2,45}):\s*(.*)$/.exec(trimmed)
      if (colonPrefix) {
        const detected = detectSpeakerFromMarker(colonPrefix[1]!, primaryAliases, secondaryAliases)
        if (detected) {
          currentSpeaker = detected
          hasSpeakerTags = true
          lineText = colonPrefix[2]?.trim() ?? ''
        }
      }
    }

    if (!lineText || !currentSpeaker) continue
    const norm = normalizeVocalMatchText(lineText)
    if (!norm) continue
    const tokens = new Set(norm.split(' ').filter((w) => w.length >= 2))
    if (tokens.size > 0) {
      taggedLines.push({ speaker: currentSpeaker, norm, tokens })
    }
  }

  let matchedCount = 0
  if (!hasSpeakerTags || taggedLines.length === 0) {
    return { assignments, matchedCount, hasSpeakerTags }
  }

  let cursor = 0
  for (const cut of input.cuts) {
    if (!cut.requiresLipSync) continue
    if (!input.overwriteExisting && assignments[cut.sceneNumber]) continue
    const excerptNorm = normalizeVocalMatchText(cut.editorialLyricExcerpt ?? '')
    if (!excerptNorm) continue
    const excerptTokens = excerptNorm.split(' ').filter((w) => w.length >= 2)
    if (excerptTokens.length === 0) continue

    const votes: Record<'primary' | 'secondary' | 'both', number> = { primary: 0, secondary: 0, both: 0 }
    let bestIdx = -1
    let bestScore = 0
    const searchStart = Math.max(0, cursor - 2)
    const searchEnd = Math.min(taggedLines.length, cursor + 16)

    const scoreWindow = (startIdx: number, endIdx: number) => {
      for (let i = startIdx; i < endIdx; i++) {
        const line = taggedLines[i]!
        let score = 0
        if (excerptNorm.includes(line.norm) || line.norm.includes(excerptNorm)) {
          score = Math.max(line.tokens.size, 3) * 2
        } else {
          let overlap = 0
          for (const t of excerptTokens) {
            if (line.tokens.has(t)) overlap++
          }
          const ratio = overlap / Math.max(1, Math.min(excerptTokens.length, line.tokens.size))
          if (overlap >= 2 && ratio >= 0.45) {
            score = overlap
          }
        }
        if (score > 0 && line.speaker !== 'instrumental') {
          votes[line.speaker] += score
          if (score > bestScore) {
            bestScore = score
            bestIdx = i
          }
        }
      }
    }

    scoreWindow(searchStart, searchEnd)
    if (bestScore === 0 && searchStart > 0) {
      scoreWindow(0, taggedLines.length)
    }

    if (bestScore > 0) {
      const winner: LiveDirectorVocalistSlot =
        votes.both > 0 && votes.both >= votes.primary && votes.both >= votes.secondary
          ? 'both'
          : votes.primary > 0 && votes.secondary > 0 && Math.min(votes.primary, votes.secondary) / Math.max(votes.primary, votes.secondary) >= 0.65
            ? 'both'
            : votes.secondary > votes.primary
              ? 'secondary'
              : 'primary'
      assignments[cut.sceneNumber] = winner
      matchedCount++
      if (bestIdx >= 0) cursor = Math.min(taggedLines.length - 1, bestIdx + 1)
    }
  }

  return { assignments, matchedCount, hasSpeakerTags }
}

/** Resolve o rig físico do show (microfone + instrumento do cantor) com física coerente. */
export function resolveLiveDirectorPerformanceRig(
  concept: Pick<LiveDirectorConcept, 'atmosphere' | 'wardrobeSummary' | 'micRig' | 'singerInstrument'> | null | undefined,
  stagePrompt = '',
): { micRig: LiveDirectorMicRig; singerInstrument: LiveDirectorSingerInstrument } {
  const singerCorpus = [stagePrompt, concept?.wardrobeSummary ?? '', concept?.atmosphere ?? ''].join(' ')
  let singerInstrument: LiveDirectorSingerInstrument = concept?.singerInstrument ?? 'none'
  if (!concept?.singerInstrument) {
    if (
      /\b(?:with\s+(?:an?\s+|his\s+|her\s+)?acoustic\s+guitar|playing\s+(?:an?\s+|his\s+|her\s+)?acoustic\s+guitar|com\s+(?:o\s+|um\s+)?viol[aã]o|tocando\s+viol[aã]o)\b/i.test(
        singerCorpus,
      )
    ) {
      singerInstrument = 'acoustic_guitar'
    } else if (
      /\b(?:singer|cantor|lead\s+vocalist)\b[^.]{0,60}\belectric\s+guitar\b|\bwith\s+(?:an?\s+|his\s+|her\s+)?electric\s+guitar\b/i.test(
        singerCorpus,
      )
    ) {
      singerInstrument = 'electric_guitar'
    }
  }

  // Com violão ou guitarra nas mãos, o microfone precisa fisicamente ficar fixo no pedestal.
  if (singerInstrument !== 'none') {
    return { micRig: 'stand_fixed', singerInstrument }
  }

  if (concept?.micRig === 'stand_fixed' || concept?.micRig === 'handheld_wireless') {
    return { micRig: concept.micRig, singerInstrument }
  }

  const wantsWireless =
    /\b(?:handheld|sem\s+fio|caminh|anda\s+pelo\s+palco|walk(?:s|ing)?\s+(?:along|down)\s+the\s+(?:runway|stage))\b/i.test(
      singerCorpus,
    ) && !/\b(?:mic(?:rophone)?\s+stand|boom\s+stand|no\s+pedestal|pedestal\s+fixo)\b/i.test(singerCorpus)

  return {
    micRig: wantsWireless ? 'handheld_wireless' : 'stand_fixed',
    singerInstrument,
  }
}

function stripContinuityHeaderForAudit(prompt: string): string {
  return prompt
    .replace(/^MULTICAM STATION \[[^\]]+\]:[^\n]*\n\n/i, '')
    .replace(/^LIVE CONCERT CONTINUITY LOCK(?:\s*\([^)]*\))?:[\s\S]*?\n\n/i, '')
    .replace(/^Atlas\s+(?:physical|conditional)\s+stage\s+continuity:[\s\S]*?\n\n/i, '')
    .trim()
}

const DISTANT_WIDE_POSITIVE_RE =
  /\b(?:24mm|28mm|full[- ]?stage(?:\s+master)?|entire\s+stage|plano\s+geral|plano\s+aberto\s+(?:da|pela)\s+plateia|from\s+behind\s+the\s+(?:audience|crowd)|rear\s+(?:auditorium|audience)|audience\s+wide|wide\s+establishing|establishing\s+wide|extreme\s+wide|wide\s+stage\s+shot|wide\s+concert\s+stage|elevated\s+full[- ]?stage|recuada\s+pela\s+plateia|distant\s+wide|long\s+shot\s+from\s+(?:the\s+)?(?:audience|crowd))\b/i

const CLOSE_OR_MEDIUM_OVERRIDE_RE =
  /\b(?:extreme\s+close|tight\s+close|close[- ]?up|medium\s+close[- ]?up|chest[- ]?up|waist[- ]?up|head[- ]?and[- ]?shoulders|over[- ]the[- ]shoulder|band\s+close|85mm|100mm|135mm)\b/i

const LIPSYNC_TOO_FAR_FRAMING_RE =
  /\b(?:waist[- ]?up|cintura\s+para\s+cima|plano\s+americano|three[- ]?quarter\s+body|knees[- ]?up|thighs[- ]?up|full[- ]?length|full[- ]?body|head\s+to\s+(?:toe|boots|feet)|corpo\s+inteiro|32\s*mm|35\s*mm|40\s*mm|45\s*mm|medium[- ]?wide|m[ée]dio[- ]?aberto)\b/i

const LIPSYNC_WIDE_TWO_SHOT_LENS_RE =
  /\b(?:50\s*mm|55\s*mm|60\s*mm)\b/i

const LIPSYNC_FULL_BAND_ARC_RE =
  /\b(?:all\s+(?:three|four|five|six)\s+(?:official\s+)?(?:band\s+members|musicians|players|performers)|four\s+official\s+(?:band\s+members|musicians|players)|every\s+(?:official\s+)?(?:band\s+member|musician)\s+(?:visible|readable)|around\s+and\s+between\s+their\s+shoulders|far[- ]?left[\s\S]{0,160}far[- ]?right|far\s+wing[\s\S]{0,160}near\s+wing|full\s+semicircle\s+of\s+the\s+band)\b/i

function stripBeyondCropClauses(text: string): string {
  return String(text ?? '')
    .replace(
      /[^.!?\n]*\b(?:beyond\s+the\s+(?:tight\s+)?(?:crop|frame)|outside\s+the\s+(?:tight\s+)?(?:crop|frame)|cropped\s+(?:completely\s+)?(?:off[- ]?frame|outside\s+the\s+(?:tight\s+)?(?:crop|frame))|off[- ]?frame)\b[^.!?\n]*[.!?]?/gi,
      ' ',
    )
    .trim()
}

function countVisibleBandInstrumentsInBody(text: string): number {
  const visible = stripBeyondCropClauses(text)
  const families = [
    /\b(?:guitarist|electric\s+guitar|acoustic\s+guitar|viol[aã]o|guitarrista)\b/i,
    /\b(?:drummer|drum\s*kit|brown\s+kit|baterista|bateria)\b/i,
    /\b(?:bassist|sunburst\s+bass|electric\s+bass|baixista)\b/i,
    /\b(?:caj[oó]n|percussionist|percussionista|keyboardist|pianist|tecladista|sanfoneiro|accordionist|violinist)\b/i,
  ]
  let count = 0
  for (const re of families) {
    if (re.test(visible)) count += 1
  }
  return count
}

/** Detecta se um enquadramento/descrição representa uma tomada muito distante (plano geral lá de trás na plateia). */
export function isLiveDirectorDistantWideText(text: string): boolean {
  const clean = String(text ?? '').trim()
  if (!clean) return false
  if (CLOSE_OR_MEDIUM_OVERRIDE_RE.test(clean) && !/\b(?:24mm|28mm|full[- ]?stage|plano\s+geral|rear\s+auditorium)\b/i.test(clean)) {
    return false
  }
  return DISTANT_WIDE_POSITIVE_RE.test(clean)
}

/** Detecta se uma estação da mesa de câmeras é um plano geral distante (24–28mm / fundo da plateia). */
export function isLiveDirectorDistantWideCamera(camera?: LiveDirectorCameraStation | null): boolean {
  if (!camera) return false
  return isLiveDirectorDistantWideText(`${camera.name} ${camera.lensAndFraming} ${camera.angleAndBackground}`)
}

export interface LiveDirectorLipSyncFramingIssue {
  tooFar: boolean
  reason: 'distant_wide' | 'waist_or_full_body' | 'wide_duet_two_shot' | 'full_band_wide_layout' | null
  detail: string
}

/**
 * Avalia deterministicamente se um corte VOCAL (LipSync LTX-2.3) está enquadrado longe demais
 * (rosto pequeno no quadro -> olhos deformados e boca imprecisa no LTX-2.3):
 * - planos abertos/distantes (CAM 5, 24–40mm, full-body/full-length);
 * - planos da cintura para cima (`waist-up`) em vez de peito/ombros para cima (`chest-up`/`close-up`);
 * - planos duplos de dueto com lente aberta (`50–60mm`) ou tentando enquadrar todos os músicos de ponta a ponta.
 */
export function diagnoseLiveDirectorLipSyncFraming(
  scene: Pick<LiveDirectorLayerAScene, 'requiresLipSync' | 'vocalist' | 'framing' | 'cameraAngle' | 'imagePrompt'>,
  camera?: LiveDirectorCameraStation | null,
): LiveDirectorLipSyncFramingIssue {
  if (!scene.requiresLipSync) {
    return { tooFar: false, reason: null, detail: '' }
  }
  const body = stripContinuityHeaderForAudit(scene.imagePrompt)
  const camSpec = camera ? `${camera.name} ${camera.lensAndFraming} ${camera.angleAndBackground}` : ''
  const framingHead = `${scene.framing} ${scene.cameraAngle} ${camera?.lensAndFraming ?? ''} ${body.slice(0, 320)}`

  if (isLiveDirectorDistantWideCamera(camera) || isLiveDirectorDistantWideText(framingHead)) {
    return {
      tooFar: true,
      reason: 'distant_wide',
      detail: 'plano geral/distante deixa o rosto minúsculo e deforma os olhos no LTX-2.3',
    }
  }

  const hasTightChestAnchor =
    /\b(?:tight\s+chest[- ]?up|chest[- ]?up|shoulders[- ]?up|head[- ]?and[- ]?shoulders|collarbones[- ]?up|close[- ]?up|near[- ]?profile|85\s*mm|100\s*mm|105\s*mm|135\s*mm)\b/i.test(
      `${scene.framing} ${camera?.lensAndFraming ?? ''}`,
    )

  if (LIPSYNC_TOO_FAR_FRAMING_RE.test(framingHead)) {
    return {
      tooFar: true,
      reason: 'waist_or_full_body',
      detail: 'enquadramento de cintura/corpo inteiro (waist-up / 35–45mm) afasta demais o rosto para LipSync nítido',
    }
  }

  const isDuetTwoShot =
    scene.vocalist === 'both' ||
    /\b(?:two[- ]?shot|duet\s+(?:frame|registration|shot)|both\s+(?:singers|faces))\b/i.test(
      `${scene.framing} ${camera?.name ?? ''} ${camera?.lensAndFraming ?? ''}`,
    )

  const visibleBandCount = countVisibleBandInstrumentsInBody(`${camSpec} ${body}`)
  const asksForFullBandArc =
    LIPSYNC_FULL_BAND_ARC_RE.test(stripBeyondCropClauses(`${camSpec} ${body}`)) || visibleBandCount >= 3

  if (asksForFullBandArc && (isDuetTwoShot || !hasTightChestAnchor)) {
    return {
      tooFar: true,
      reason: 'full_band_wide_layout',
      detail: 'descrever todos os músicos da banda de ponta a ponta no mesmo quadro obriga o gerador a abrir a câmera para plano geral',
    }
  }

  if (isDuetTwoShot && LIPSYNC_WIDE_TWO_SHOT_LENS_RE.test(`${scene.framing} ${camera?.lensAndFraming ?? ''}`) && !hasTightChestAnchor) {
    return {
      tooFar: true,
      reason: 'wide_duet_two_shot',
      detail: 'plano duplo em 50–60mm afasta os dois rostos; use 75–85mm fechado do peito para cima sem alas externas da banda',
    }
  }

  return { tooFar: false, reason: null, detail: '' }
}

/** Atalho booleano para verificar se um corte LipSync está longe demais (risco de olhos deformados). */
export function isLiveDirectorLipSyncTooFarScene(
  scene: Pick<LiveDirectorLayerAScene, 'requiresLipSync' | 'vocalist' | 'framing' | 'cameraAngle' | 'imagePrompt'>,
  camera?: LiveDirectorCameraStation | null,
): boolean {
  return diagnoseLiveDirectorLipSyncFraming(scene, camera).tooFar
}

function tightenCameraStationTextForLipSync(
  camera: LiveDirectorCameraStation,
  isDuet: boolean,
): LiveDirectorCameraStation {
  const isTwoShotStation =
    isDuet &&
    (/\b(?:duet|dueto|two[- ]?shot|both)\b/i.test(`${camera.name} ${camera.lensAndFraming} ${camera.angleAndBackground}`) ||
      /^CAM\s*1$/i.test(camera.id.trim()))
  const isLateralCam6 = /^CAM\s*6$/i.test(camera.id.trim())

  if (isTwoShotStation && isLateralCam6) {
    return {
      ...camera,
      lensAndFraming:
        '85mm tight compressed oblique chest-up two-shot (upper chest to just above heads, both faces large and razor-sharp for LipSync)',
      angleAndBackground:
        'Fixed 35-40 degree viewer-right telephoto angle bringing both singers visually close together from mid-chest up with shallow f/2.0 bokeh; outer band wings, stage apron, floor, and ceiling stay completely outside the crop.',
    }
  }

  if (isTwoShotStation) {
    return {
      ...camera,
      lensAndFraming:
        '80mm eye-level tight chest-up two-shot (upper chest/collarbones to just above heads, both faces large and sharp for LipSync)',
      angleAndBackground:
        'Fixed close frontal telephoto camera on the duet centerline framing ONLY from upper chest to just above both heads. Soft shallow-DOF center-back bokeh between their shoulders; outer band wings, stage floor, apron edge, and ceiling trusses stay completely outside the crop.',
    }
  }

  const nextLens = camera.lensAndFraming
    .replace(/\b(?:32|35|40|45|50|55|60)\s*mm\b/gi, '85mm')
    .replace(/\bwaist[- ]?up\b/gi, 'tight chest-up')
    .replace(/\bfull[- ]?length\b/gi, 'tight chest-up')
    .replace(/\bmedium\s+shot\b/gi, 'tight chest-up medium close-up')

  const nextBg = camera.angleAndBackground
    .replace(
      /The\s+official\s+guitar[^.]*(?:cajon|drummer|bass)[^.]*\./gi,
      'Only 1-2 immediate center-back musicians appear softly blurred in shallow f/2.0 bokeh behind the shoulders while outer band wings stay cropped outside the frame.',
    )
    .replace(
      /The\s+shallow\s+inward\s+duet\s+registration[^.]*\./gi,
      'Tight oblique telephoto framing keeping both faces large and close together from chest-up with soft background bokeh and outer band wings cropped outside the frame.',
    )

  return {
    ...camera,
    lensAndFraming: nextLens,
    angleAndBackground: nextBg,
  }
}

function tightenImagePromptBodyForLipSync(body: string, isDuetTwoShot: boolean): string {
  const bokehReplacement =
    'Only soft shallow-DOF bokeh of the stage backdrop and immediate center-back depth sits behind the shoulders; outer band wings, lower bodies, stage floor, and ceiling rig remain completely off-frame.'

  let replacedFullBandArc = false
  const filteredSentences = body
    .split(/(?<=[.!?])\s+/)
    .map((sentence) => {
      const trimmed = sentence.trim()
      if (!trimmed) return ''
      const visible = stripBeyondCropClauses(trimmed)
      if (countVisibleBandInstrumentsInBody(visible) >= 3 || LIPSYNC_FULL_BAND_ARC_RE.test(visible)) {
        if (replacedFullBandArc) return ''
        replacedFullBandArc = true
        return bokehReplacement
      }
      return trimmed
    })
    .filter(Boolean)
    .join(' ')

  let out = filteredSentences
    .replace(/\b(?:32|35|40|45|50|55|60)\s*mm\b/gi, isDuetTwoShot ? '80mm' : '85mm')
    .replace(/\bnear\s+waist[- ]?up\b/gi, 'tight chest-up')
    .replace(/\bwaist[- ]?up\b/gi, 'tight chest-up')
    .replace(/\bfull[- ]?length\b/gi, 'tight chest-up')
    .replace(/\bmedium\s+two[- ]?shot\b/gi, 'tight chest-up two-shot')
    .replace(/\bnear\s+two[- ]?shot\b/gi, 'tight chest-up two-shot')
    .replace(/\bmedium\s+duet\b/gi, 'tight chest-up duet')
    .replace(/\bclose\s+duet\b/gi, 'tight chest-up duet')
    .replace(/\bduet\s+frame\b/gi, 'tight chest-up duet portrait')
    .replace(/\b(?:at\s+the\s+(?:same|established)\s+)?(?:low\s+)?(?:viewer[- ]?right\s+)?apron[- ]?side\s+duet\s+registration\b/gi, 'in a tight 85mm compressed oblique chest-up duet portrait')
    .replace(/\bduet\s+registration\b/gi, 'tight 85mm compressed oblique chest-up duet portrait')
    .replace(/\bjust\s+inside\s+the\s+viewer[- ]?right\s+apron\b/gi, 'from a tight 35-degree viewer-right telephoto angle')
    .replace(/\bfrom\s+the\s+close\s+apron\b/gi, 'at eye level')
    .replace(/\s{2,}/g, ' ')
    .trim()

  if (!/\b(?:tight\s+chest[- ]?up|shoulders[- ]?up|collarbones|upper\s+chest|close[- ]?up)\b/i.test(out.slice(0, 220))) {
    const prefix = isDuetTwoShot
      ? 'Tight 80mm chest-up duet close-up framed strictly from upper chest to just above both heads, with both faces, eyes, and mouths large and tack-sharp for LipSync. '
      : 'Tight 85mm chest-up portrait framed strictly from upper chest to just above the head, with the singer’s face, eyes, and mouth large and tack-sharp for LipSync. '
    out = `${prefix}${out}`
  }
  return out.trim()
}

/**
 * Monta um bloco enxuto de trava de proximidade facial para LipSync LTX-2.3 (evita rosto pequeno e olhos deformados).
 */
export function buildLiveDirectorLipSyncFaceLock(opts: {
  isDuetTwoShot: boolean
}): string {
  return opts.isDuetTwoShot
    ? 'LIPSYNC DUET CLOSE-UP LOCK (SHARP LARGE FACES & EYES): Tight 75-85mm chest-up two-shot cropped strictly at mid-chest/sternum to just above both heads. BOTH singers’ faces, eyes, and mouths MUST be large, tack-sharp, and clearly readable (each head filling ~24-32% of frame height for clean LTX-2.3 LipSync — NEVER zoom out to waist, hips, knees, full body, curved stage floor, overhead ceiling trusses, or a wide full-stage layout copying the master wide shot). Keep ONLY shallow f/2.0 center-back bokeh between their shoulders; crop outer stage wings completely OUTSIDE the frame.'
    : 'LIPSYNC CLOSE-UP LOCK (SHARP LARGE FACE & EYES): Tight 85-105mm portrait cropped strictly at upper chest/collarbones to just above the head. The singing vocalist’s face, eyes, and mouth MUST be large, tack-sharp, and crystal clear (head filling ~30-42% of frame height for clean LTX-2.3 LipSync — NEVER zoom out to waist, hips, knees, full body, stage floor, overhead ceiling trusses, or a wide full-stage layout copying the master wide shot). Show at most 1-2 immediate background musicians softly blurred in shallow f/2.0 bokeh; crop outer stage wings completely OUTSIDE the frame.'
}

/**
 * Aproxima deterministicamente (0 tokens) todos os cortes LipSync da Camada A que estiverem
 * enquadrados longe demais (waist-up, planos abertos ou tentando encaixar toda a banda de ponta a ponta),
 * preservando intactos os cortes que já estão em close/peito para cima.
 */
export function tightenLiveDirectionForLipSync(
  plan: LiveDirectorProjectPlan,
  opts: {
    includeApproved?: boolean
    primarySingerName?: string
    secondarySingerName?: string
  } = {},
): {
  plan: LiveDirectorProjectPlan
  updatedSceneIds: string[]
  updatedCutNumbers: number[]
} {
  const direction = plan.direction
  if (!direction) return { plan, updatedSceneIds: [], updatedCutNumbers: [] }

  const isDuet = Boolean(
    opts.secondarySingerName || plan.secondaryChannelId || plan.references.some((r) => r.role === 'co_singer'),
  )
  const stagePrompt = plan.references.find((r) => r.role === 'stage')?.prompt ?? ''
  const rig = resolveLiveDirectorPerformanceRig(plan.concept, stagePrompt)
  const hasBand = Boolean(plan.references.some((r) => r.role === 'band') || plan.concept?.bandLineup?.trim())

  const originalRig = direction.cameraRig ?? []
  const origCamById = new Map(originalRig.map((c) => [c.id.toUpperCase(), c]))

  // Verifica quais cortes LipSync estão longe demais; por padrão protege cortes já aprovados,
  // a menos que `includeApproved` seja true ou não existam cortes pendentes problemáticos.
  const allFlagged = direction.layerA.filter((scene) => {
    const cam = scene.cameraId ? origCamById.get(scene.cameraId.toUpperCase()) ?? null : null
    return isLiveDirectorLipSyncTooFarScene(scene, cam)
  })
  if (allFlagged.length === 0) {
    return { plan, updatedSceneIds: [], updatedCutNumbers: [] }
  }
  const unapprovedFlagged = allFlagged.filter((s) => !s.approved)
  const targetSet = new Set(
    (opts.includeApproved || unapprovedFlagged.length === 0 ? allFlagged : unapprovedFlagged).map((s) => s.id),
  )

  const usedVocalCamIds = new Set(
    direction.layerA
      .filter((s) => targetSet.has(s.id) && s.cameraId)
      .map((s) => s.cameraId!.toUpperCase()),
  )
  const nextCameraRig = originalRig.map((cam) => {
    if (isLiveDirectorDistantWideCamera(cam)) return cam
    if (!usedVocalCamIds.has(cam.id.toUpperCase())) return cam
    return tightenCameraStationTextForLipSync(cam, isDuet)
  })
  const nextCamById = new Map(nextCameraRig.map((c) => [c.id.toUpperCase(), c]))
  const closeVocalPool = nextCameraRig.filter((c) => !isLiveDirectorDistantWideCamera(c))

  const updatedSceneIds: string[] = []
  const updatedCutNumbers: number[] = []

  const nextLayerA = direction.layerA.map((scene, idx) => {
    if (!targetSet.has(scene.id)) return scene
    let nextCam = scene.cameraId ? nextCamById.get(scene.cameraId.toUpperCase()) ?? null : null
    if (nextCam && isLiveDirectorDistantWideCamera(nextCam)) {
      if (isDuet) {
        nextCam =
          scene.vocalist === 'both'
            ? closeVocalPool[0] ?? null
            : scene.vocalist === 'secondary'
              ? closeVocalPool[Math.min(2, closeVocalPool.length - 1)] ?? closeVocalPool[0] ?? null
              : closeVocalPool[Math.min(1, closeVocalPool.length - 1)] ?? closeVocalPool[0] ?? null
      } else {
        nextCam = closeVocalPool[idx % Math.max(1, Math.min(4, closeVocalPool.length))] ?? null
      }
    }

    const isDuetTwoShot =
      isDuet &&
      (scene.vocalist === 'both' ||
        /\b(?:two[- ]?shot|duet|both)\b/i.test(`${scene.framing} ${nextCam?.name ?? ''}`))

    const rawBody = stripContinuityHeaderForAudit(scene.imagePrompt)
    const tightenedBody = tightenImagePromptBodyForLipSync(rawBody, isDuetTwoShot)
    const faceLock = buildLiveDirectorLipSyncFaceLock({ isDuetTwoShot })

    // Reconstrói o cabeçalho de continuidade sem perder locks físicos e sem copiar plano geral do Palco com Todos.
    const existingLockMatch = /LIVE CONCERT CONTINUITY LOCK(?:\s*\([^)]*\))?:[\s\S]*?(?=\n\n|$)/i.exec(
      scene.imagePrompt,
    )
    let lockBlock = existingLockMatch?.[0] ?? ''
    if (lockBlock) {
      lockBlock = lockBlock
        .replace(/LIPSYNC(?:\s+DUET)?\s+CLOSE-UP LOCK\b[\s\S]*?OUTSIDE the frame\.\s*/gi, '')
        .replace(
          /Anchor exact stage architecture, deck height, lighting, BOTH singers[’'] locked side-by-side marks \(([^)]+)\), and EVERY official band member[’']s fixed stage position strictly to the attached Master Stage \("Palco com Todos"\) and approved CharacterSheets\. Every visible band member is actively playing ON the stage deck — NEVER leave unmanned drums or an empty stage\./i,
          'Match ONLY venue backdrop color, lighting palette, and locked side-of-frame continuity ($1) from the attached Master Stage ("Palco com Todos") and approved CharacterSheets — DO NOT copy the wide full-stage framing of "Palco com Todos" or zoom out to fit all musicians. Any band member visible in soft bokeh behind the shoulders is actively playing — NEVER leave unmanned drums or an empty stage.',
        )
        .replace(
          /Anchor exact stage architecture, deck height, lighting, and EVERY band member[’']s fixed stage position strictly to the attached Master Stage \("Palco com Todos"\) and Band Look CharacterSheet\. Every visible band member is actively playing ON the stage deck at their established mark — NEVER leave unmanned drums, empty amps, or an empty stage behind the singer\. Never relocate any performer off the approved stage\./i,
          'Match ONLY venue backdrop color, lighting palette, and stage continuity from the attached Master Stage ("Palco com Todos") and Singer/Band CharacterSheets — DO NOT copy the wide full-stage framing of "Palco com Todos" or zoom out to fit every band member. Any musician visible in soft bokeh behind the singer is actively playing — NEVER leave unmanned drums or an empty stage.',
        )
        .replace(
          /STAGE DECK & PERSPECTIVE LOCK \(WIDE\):[^\n.]*\.?/i,
          'STAGE DECK & PERSPECTIVE LOCK (MEDIUM/CLOSE): Crop tightly at upper chest/collarbones so the waist, hips, stage floor, raised front stage lip/apron, and ceiling rig stay completely OUTSIDE the frame — NEVER show the horizontal front edge/drop-off of the stage.',
        )
        .replace(/\s{2,}/g, ' ')
        .trim()
      lockBlock = lockBlock.replace(
        /^(LIVE CONCERT CONTINUITY LOCK(?:\s*\([^)]*\))?:)\s*/i,
        `$1 ${faceLock} `,
      )
    } else {
      lockBlock = `LIVE CONCERT CONTINUITY LOCK${isDuet ? ' (DUET SHOW)' : ''}: ${faceLock}`
    }

    const camLine = nextCam
      ? rig.micRig === 'stand_fixed'
        ? `MULTICAM STATION [${nextCam.id} — ${nextCam.name}]: Fixed concert camera (${nextCam.lensAndFraming}). Exact angle & background: ${nextCam.angleAndBackground}. Only the camera switches — keep the exact same stage lighting, locked singer mark, outfit, and fixed mic stand.\n\n`
        : `MULTICAM STATION [${nextCam.id} — ${nextCam.name}]: Concert camera (${nextCam.lensAndFraming}). Exact angle & background: ${nextCam.angleAndBackground}. Keep the exact same stage lighting, outfit, and wireless handheld mic while framing tightly for LipSync.\n\n`
      : ''

    const nextFraming = isDuetTwoShot
      ? /^CAM\s*6$/i.test(nextCam?.id ?? '')
        ? 'Tight compressed oblique chest-up two-shot, 85mm'
        : 'Tight chest-up two-shot, 80mm'
      : 'Tight chest-up close-up, 85mm'

    updatedSceneIds.push(scene.id)
    updatedCutNumbers.push(scene.cutNumber)

    return {
      ...scene,
      cameraId: nextCam?.id,
      cameraAngle: nextCam ? nextCam.name : scene.cameraAngle,
      framing: nextFraming,
      imagePrompt: `${camLine}${lockBlock}\n\n${tightenedBody}`.slice(0, 3800),
      frameImagePath: null,
      videoPath: null,
      frameStatus: 'pending' as const,
      approved: false,
    }
  })

  const refIds = new Set(plan.references.map((r) => r.id))
  const nextValidation = validateLiveDirectionPlan(
    plan.durationSec || 1,
    nextLayerA,
    direction.layerB,
    refIds,
    {
      ...rig,
      hasBand,
      ...(isDuet ? { isDuet: true } : {}),
      ...(opts.primarySingerName ? { primarySingerName: opts.primarySingerName } : {}),
      ...(opts.secondarySingerName ? { secondarySingerName: opts.secondarySingerName } : {}),
    },
    nextCameraRig,
  )

  return {
    plan: {
      ...plan,
      direction: {
        ...direction,
        cameraRig: nextCameraRig,
        layerA: nextLayerA,
        validation: nextValidation,
      },
    },
    updatedSceneIds,
    updatedCutNumbers,
  }
}

/**
 * Atualiza (ou remove) o cabeçalho `MULTICAM STATION [...]` e o lock de perspectiva (`WIDE` vs `MEDIUM/CLOSE`)
 * ao trocar a câmera fixa de um corte na Camada A sem depender de IA (0 tokens).
 */
export function replaceLiveDirectorMulticamHeader(
  imagePrompt: string,
  nextCamera: LiveDirectorCameraStation | null,
  micRig: LiveDirectorMicRig,
): string {
  const withoutCam = String(imagePrompt ?? '')
    .replace(/^MULTICAM STATION \[[^\]]+\]:[^\n]*\n\n/i, '')
    .trim()
  if (!withoutCam) return ''

  const wideLockText =
    'STAGE DECK & PERSPECTIVE LOCK (WIDE): Whenever the raised front stage edge/apron is visible, frame the singer FULL-BODY from head to boots standing firmly ON TOP OF the stage deck well behind the front edge (same floor elevation as the band) — NEVER cut the singer off at the waist or hips overlapping the stage front lip.'
  const closeLockText =
    'STAGE DECK & PERSPECTIVE LOCK (MEDIUM/CLOSE): The singer stands firmly ON TOP OF the raised stage deck at the exact same floor height as the band behind him. Crop tightly on the stage so the raised front stage lip/apron and auditorium floor stay BELOW and OUTSIDE the bottom frame edge — NEVER show the horizontal front edge/drop-off of the stage passing behind the singer’s waist, hips, or thighs (NEVER place the singer down off-stage in front of the stage!).'

  const nextIsWide = nextCamera ? isLiveDirectorDistantWideCamera(nextCamera) : false
  let adjusted = withoutCam
  if (!nextIsWide && adjusted.includes('STAGE DECK & PERSPECTIVE LOCK (WIDE):')) {
    adjusted = adjusted.replace(/STAGE DECK & PERSPECTIVE LOCK \(WIDE\):[^\n.]*\.?(?=\s|$)/i, closeLockText)
  } else if (nextIsWide && adjusted.includes('STAGE DECK & PERSPECTIVE LOCK (MEDIUM/CLOSE):')) {
    adjusted = adjusted.replace(/STAGE DECK & PERSPECTIVE LOCK \(MEDIUM\/CLOSE\):[^\n.]*\.(?=\s|$)/i, wideLockText)
  }

  if (!nextCamera) return adjusted
  const camLine =
    micRig === 'stand_fixed'
      ? `MULTICAM STATION [${nextCamera.id} — ${nextCamera.name}]: Fixed concert camera (${nextCamera.lensAndFraming}). Exact angle & background: ${nextCamera.angleAndBackground}. Only the camera switches — keep the exact same stage, locked singer mark, outfit, fixed mic stand, and band positions.\n\n`
      : `MULTICAM STATION [${nextCamera.id} — ${nextCamera.name}]: Concert camera (${nextCamera.lensAndFraming}). Exact angle & background: ${nextCamera.angleAndBackground}. Keep the exact same stage, venue, band positions, outfit, and wireless handheld mic while following the singer’s continuous on-stage position for this cut.\n\n`
  return `${camLine}${adjusted}`
}

/** Extrai apenas o corpo da Parte 2 (Target Description), sem duplicar Parte 1 nem a linha final de áudio. */
export function extractLiveDirectorTargetDescription(videoPrompt: string): string {
  let body = String(videoPrompt ?? '').trim()
  const targetIdx = body.search(/###\s*Target Description\b/i)
  if (targetIdx >= 0) {
    body = body.slice(targetIdx).replace(/^###\s*Target Description\s*/i, '').trim()
  } else {
    body = body.replace(/^###\s*Reference Sheet Description[\s\S]*?(?=###\s*Target Description|$)/i, '').trim()
  }
  body = body.replace(/\n*\s*the audio is the song:[^\n]*$/i, '').trim()
  return body
}

/**
 * Higieniza qualquer prompt de vídeo para o formato nativo de frame único do ComfyUI LTX-2.3 HQ-A (IA2V)
 * e Google Flow Veo 3 (Image-to-Video):
 * - Remove completamente blocos legados de "Reference Sheet Description" (Left / Top Right / Bottom Right),
 *   que pertencem apenas à LoRA de colagem de 3 painéis e fazem o LTX-2.3 IA2V gerar telas divididas/cartoons.
 * - Garante frase explícita de LipSync nos cortes vocais e boca fechada/silenciosa nos instrumentais e B-rolls.
 */
export function sanitizeLiveDirectorSingleFrameVideoPrompt(
  rawPrompt: string,
  opts: {
    requiresLipSync?: boolean
    includeSingleShotAnchor?: boolean
    vocalist?: LiveDirectorVocalistSlot
    isDuet?: boolean
    primarySingerName?: string
    secondarySingerName?: string
    /** Tipo de B-roll na Camada B: destrava boca aberta cantando em `audience_singing` e expressão livre em `fan_reaction`. */
    brollKind?: LiveDirectorBrollKind | null
  } = {},
): string {
  let target = extractLiveDirectorTargetDescription(rawPrompt)
  target = target
    .replace(/\b(?:from|in|on|of)\s+the\s+(?:bottom\s+right|top\s+right|bottom\s+left|top\s+left|left|right)\s+of\s+the\s+reference\s+sheet\b/gi, '')
    .replace(/\b(?:of|on|in|from)\s+the\s+(?:approved\s+)?(?:reference|attached|microphone|band|singer)\s+sheet\b/gi, '')
    .replace(/\bfrom\s+the\s+(?:bottom\s+right|top\s+right|bottom\s+left|top\s+left)\b/gi, '')
    .replace(/\bfrom\s+the\s+left(?!\s+(?:side|diagonal|wing|edge|corner|of\s+the\s+(?:stage|frame|room|theater)|to\b))\b/gi, '')
    .replace(/\b(?:the\s+)?(?:complete\s+)?official\s+Band\s+CharacterSheet\s+musicians\b/gi, 'the backing band musicians')
    .replace(/\b(?:the\s+)?(?:official\s+)?(?:Singer|Band)\s+CharacterSheet\b/gi, 'the approved look')
    .replace(/\bCharacterSheet\b/gi, '')
    .replace(/\breference\s+sheet\b/gi, '')
    .replace(/\bthe\s+audio\s+is\s+the\s+song:[\s\S]*$/i, '')

  const isCrowdSinging = opts.requiresLipSync !== true && opts.brollKind === 'audience_singing'
  const isFanReaction = opts.requiresLipSync !== true && opts.brollKind === 'fan_reaction'
  if (isCrowdSinging || isFanReaction) {
    target = target
      .replace(/Performers\s+keep\s+naturally\s+closed\s+silent\s+lips\s+with\s+no\s+singing(?:\s+while\s+moving\s+rhythmically\s+on\s+beat)?\.?/gi, '')
      .replace(/\bwith\s+(?:naturally\s+)?closed\s+(?:silent\s+)?lips\s*\(\s*no\s+singing\s*\)/gi, isCrowdSinging ? 'singing along with expressive open mouths' : 'with natural warm facial expressions')
      .replace(/\b(?:keep(?:ing)?\s+)?(?:naturally\s+)?closed\s+silent\s+lips(?:\s+with\s+no\s+singing)?\b/gi, isCrowdSinging ? 'singing along passionately with expressive open mouths' : 'with genuine lively facial expressions')
      .replace(/\(\s*no\s+singing\s*\)/gi, '')
      .replace(/\bwith\s+no\s+singing\b/gi, '')
  }

  target = target
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/\s+([,.;:!?])/g, '$1')
    .replace(/([,.;:])\s*,/g, '$1')
    .replace(/^\s*[,;:.]+\s*/g, '')
    .trim()

  if (!target) return ''

  if (
    opts.includeSingleShotAnchor !== false &&
    !/\b(?:single\s+continuous|unbroken\s+(?:live|concert)|one\s+continuous)\b/i.test(target)
  ) {
    target = `Single continuous photorealistic live concert shot matching the start frame. ${target}`
  }

  if (
    opts.requiresLipSync &&
    !/\b(?:in sync with the vocals|precisely in sync|lip[- ]?sync|mouths?\s+(?:open|opens?)\s+and\s+(?:close|closes?)|mouth (?:opens? and closes?|moves?)[^.]{0,40}sync)\b/i.test(
      target,
    )
  ) {
    const duetActive = Boolean(opts.isDuet || opts.secondarySingerName)
    let syncSentence: string
    if (duetActive && opts.vocalist === 'both') {
      const bothNames =
        opts.primarySingerName && opts.secondarySingerName
          ? `Both ${opts.primarySingerName} and ${opts.secondarySingerName}`
          : 'Both singers'
      syncSentence = `${bothNames} sing together in duet, their jaws and mouths opening and closing precisely in sync with the vocals while sharing natural chemistry, glances, and breathing.`
    } else if (duetActive && opts.vocalist === 'secondary') {
      const who = opts.secondarySingerName ? `${opts.secondarySingerName}’s` : 'The featured singer’s'
      syncSentence = `${who} jaw and mouth open and close precisely in sync with the vocals, facial expression and breathing moving naturally with each phrase, while any other visible performer keeps naturally closed silent lips.`
    } else if (duetActive && opts.vocalist === 'primary') {
      const who = opts.primarySingerName ? `${opts.primarySingerName}’s` : 'The lead singer’s'
      syncSentence = `${who} jaw and mouth open and close precisely in sync with the vocals, facial expression and breathing moving naturally with each phrase, while any other visible performer keeps naturally closed silent lips.`
    } else {
      syncSentence =
        'The lead singer’s jaw and mouth open and close precisely in sync with the vocals, facial expression and breathing moving naturally with each phrase.'
    }
    target = /[.!?]$/.test(target) ? `${target} ${syncSentence}` : `${target}. ${syncSentence}`
  } else if (isCrowdSinging) {
    if (
      !/\b(?:sing(?:s|ing)?(?:\s+along)?|mouth(?:s|ing)?\s+(?:the\s+)?(?:lyrics|chorus|words)|open\s+(?:expressive\s+)?mouths?|belt(?:s|ing)?\s+out|chant(?:s|ing)?|chorus\s+sing[- ]?along)\b/i.test(
        target,
      )
    ) {
      const singAlongSentence =
        'Audience members sing along passionately to the chorus with expressive open mouths, swaying heads, natural breathing, and genuine live concert joy.'
      target = /[.!?]$/.test(target) ? `${target} ${singAlongSentence}` : `${target}. ${singAlongSentence}`
    }
  } else if (isFanReaction) {
    // Reações humanas espontâneas da plateia (tchau, beijo soprado, riso, sorriso, emoção): nunca travar boca fechada artificial.
  } else if (
    opts.requiresLipSync === false &&
    !/\b(?:closed\s+(?:silent\s+)?lips|lips\s+(?:stay\s+|remain\s+)?closed|mouth\s+(?:naturally\s+)?closed|no\s+singing|silent\s+lips)\b/i.test(
      target,
    )
  ) {
    const silentSentence = 'Performers keep naturally closed silent lips with no singing while moving rhythmically on beat.'
    target = /[.!?]$/.test(target) ? `${target} ${silentSentence}` : `${target}. ${silentSentence}`
  }

  return target.trim()
}

/**
 * Monta o prompt de vídeo limpo de frame único para o ComfyUI LTX-2.3 HQ-A (IA2V — 1 imagem + 1 WAV).
 * Nunca injeta blocos de colagem (Left / Top Right / Bottom Right / Reference Sheet), pois o workflow
 * LTX-2.3 HQ-A anima um único frame aprovado e não usa LoRA de folha dividida em 3 painéis.
 */
export function assembleLiveDirectorLtxPrompt(
  _sheet: LiveDirectorLtxReferenceSheet,
  rawTargetBody: string,
  opts: {
    requiresLipSync?: boolean
    hasBand?: boolean
    vocalist?: LiveDirectorVocalistSlot
    isDuet?: boolean
    primarySingerName?: string
    secondarySingerName?: string
    brollKind?: LiveDirectorBrollKind | null
  } = {},
): string {
  return sanitizeLiveDirectorSingleFrameVideoPrompt(rawTargetBody, {
    requiresLipSync: opts.requiresLipSync,
    includeSingleShotAnchor: true,
    vocalist: opts.vocalist,
    isDuet: opts.isDuet,
    primarySingerName: opts.primarySingerName,
    secondarySingerName: opts.secondarySingerName,
    brollKind: opts.brollKind,
  })
}

/** Validação determinística (0 tokens) da cobertura 100% Camada A, sobreposição Camada B e continuidade física. */
export function validateLiveDirectionPlan(
  durationSec: number,
  layerA: LiveDirectorLayerAScene[],
  layerB: LiveDirectorLayerBScene[],
  referenceIds: ReadonlySet<string>,
  continuity?: LiveDirectorContinuityContext,
  cameraRig?: LiveDirectorCameraStation[],
): LiveDirectorValidationSummary {
  const warnings: string[] = []
  const safeDuration = Math.max(0.01, durationSec)
  const cameraById = new Map((cameraRig ?? []).map((c) => [c.id.toUpperCase(), c]))

  const sortedA = [...layerA].sort((a, b) => a.startSec - b.startSec)
  let coveredA = 0
  let prevEnd = 0
  let distantWideCountA = 0
  let lipSyncTooFarCountA = 0
  for (const scene of sortedA) {
    const start = Math.max(0, Math.min(safeDuration, scene.startSec))
    const end = Math.max(start, Math.min(safeDuration, scene.endSec))
    if (start > prevEnd + 0.15) {
      warnings.push(`Lacuna de ${(start - prevEnd).toFixed(1)}s na Camada A antes da cena #${scene.cutNumber}.`)
    }
    coveredA += Math.max(0, end - Math.max(start, prevEnd))
    prevEnd = Math.max(prevEnd, end)
    if (!scene.imagePrompt.trim()) warnings.push(`Cena Camada A #${scene.cutNumber} está sem prompt de imagem.`)
    if (referenceIds.size > 0 && scene.referenceIds.some((id) => !referenceIds.has(id))) {
      warnings.push(`Cena Camada A #${scene.cutNumber} referencia um ID inexistente.`)
    }
    const body = scene.imagePrompt.trim() ? stripContinuityHeaderForAudit(scene.imagePrompt) : ''
    const camStation = scene.cameraId ? cameraById.get(scene.cameraId.toUpperCase()) ?? null : null
    const sceneIsDistantWide =
      isLiveDirectorDistantWideCamera(camStation) ||
      isLiveDirectorDistantWideText(`${scene.framing} ${scene.cameraAngle} ${body.slice(0, 280)}`)
    const lipSyncIssue = scene.requiresLipSync
      ? diagnoseLiveDirectorLipSyncFraming(scene, camStation)
      : { tooFar: false, reason: null, detail: '' }
    if (sceneIsDistantWide) {
      distantWideCountA += 1
      if (scene.requiresLipSync) {
        lipSyncTooFarCountA += 1
        warnings.push(
          `Enquadramento distante (Corte #${scene.cutNumber}): corte vocal LipSync em plano muito aberto/de longe prejudica o rosto e deforma os olhos — troque para close fechado do peito para cima (75–105mm).`,
        )
      }
    } else if (lipSyncIssue.tooFar) {
      lipSyncTooFarCountA += 1
      warnings.push(
        `Rosto longe no LipSync (Corte #${scene.cutNumber}): ${lipSyncIssue.detail} — aproxime para close do peito/ombros para cima (75–105mm) sem tentar enquadrar toda a banda.`,
      )
    }
    if (continuity && body) {
      if (
        continuity.singerInstrument === 'none' &&
        /\b(?:with\s+(?:his\s+|her\s+|an?\s+)?acoustic\s+guitar|holding\s+(?:his\s+|her\s+|an?\s+)?(?:acoustic\s+|electric\s+)?guitar|guitar\s+(?:strap|shoulder|neck|body)\b|strumming|com\s+viol[aã]o)\b/i.test(
          body,
        ) &&
        !/\bno\s+(?:acoustic\s+|electric\s+)?guitar\b/i.test(body)
      ) {
        warnings.push(
          `Continuidade (Corte #${scene.cutNumber}): cita violão/guitarra no cantor, mas o show está travado em "Só microfone".`,
        )
      }
      if (
        continuity.micRig === 'handheld_wireless' &&
        /\b(?:mic(?:rophone)?\s+stand|boom\s+stand|pedestal)\b/i.test(body) &&
        !/\bno\s+(?:mic(?:rophone)?\s+|boom\s+)?stand\b/i.test(body)
      ) {
        warnings.push(
          `Continuidade (Corte #${scene.cutNumber}): menciona pedestal, mas o show está travado em microfone sem fio na mão.`,
        )
      }
      if (
        continuity.micRig === 'stand_fixed' &&
        /\b(?:handheld(?:\s+wireless)?\s+mic(?:rophone)?|holding\s+(?:the\s+)?mic(?:rophone)?\s+in\s+(?:his|her)\s+hand)\b/i.test(
          body,
        ) &&
        !/\bno\s+handheld\b/i.test(body)
      ) {
        warnings.push(
          `Continuidade (Corte #${scene.cutNumber}): descreve microfone na mão, mas o show está travado em microfone fixo no pedestal.`,
        )
      }
      const isTightClose = /\b(?:extreme\s+close|tight\s+close|tight\s+portrait|tight\s+chest[- ]?up|head[- ]?and[- ]?shoulders|shoulders[- ]?up|macro|85\s*mm|100\s*mm|105\s*mm|135\s*mm)\b/i.test(`${scene.framing} ${body}`)
      const isAudienceReverse = /AUDIENCE REVERSE-ANGLE/i.test(scene.imagePrompt)
      if (
        continuity.hasBand &&
        !isTightClose &&
        !(!scene.requiresLipSync && isAudienceReverse) &&
        !/\b(?:band|musicians?|drummer|guitarist|bassist|players?|banda|m[uú]sicos)\b/i.test(body)
      ) {
        warnings.push(
          `Continuidade (Corte #${scene.cutNumber}): não descreve a banda oficial tocando no palco ao fundo.`,
        )
      }
    }
  }
  if (sortedA.length >= 4 && distantWideCountA > 1) {
    warnings.push(
      `Excesso de cenas de longe na Camada A (${distantWideCountA} cortes em plano geral/distante): mantenha no máximo 1 plano aberto pontual e troque os demais por banda de perto, cantor mais próximo ou plateia.`,
    )
  }
  if (lipSyncTooFarCountA >= 2) {
    warnings.push(
      `${lipSyncTooFarCountA} cortes vocais LipSync estão longe demais para o LTX-2.3 (risco de olhos deformados e boca pequena): use "Aproximar cortes LipSync (0 tokens)" para enquadrar do peito/ombros para cima.`,
    )
  }
  if (safeDuration - prevEnd > 0.25 && sortedA.length > 0) {
    warnings.push(`Camada A termina ${(safeDuration - prevEnd).toFixed(1)}s antes do fim da música.`)
  }

  const sortedB = [...layerB].sort((a, b) => a.startSec - b.startSec)
  let coveredB = 0
  let prevEndB = 0
  let distantWideCountB = 0
  let audienceSingingCountB = 0
  for (const scene of sortedB) {
    const start = Math.max(0, Math.min(safeDuration, scene.startSec))
    const end = Math.max(start, Math.min(safeDuration, scene.endSec))
    if (end - start < 0.8) {
      warnings.push(`B-roll "${scene.title}" tem duração muito curta (${(end - start).toFixed(1)}s).`)
    }
    if (start < prevEndB - 0.05) {
      warnings.push(`B-roll "${scene.title}" sobrepõe outro B-roll na Camada B.`)
    }
    coveredB += Math.max(0, end - Math.max(start, prevEndB))
    prevEndB = Math.max(prevEndB, end)
    if (!scene.imagePrompt.trim()) warnings.push(`B-roll "${scene.title}" está sem prompt de imagem.`)
    if (scene.kind === 'audience_singing') {
      audienceSingingCountB += 1
      if (/\b(?:closed\s+silent\s+lips|no\s+singing)\b/i.test(scene.videoPrompt)) {
        warnings.push(
          `B-roll "${scene.title}" está marcado como Plateia cantando, mas o prompt de vídeo ainda trava lábios fechados ("no singing").`,
        )
      }
    }
    const bBody = scene.imagePrompt.trim() ? stripContinuityHeaderForAudit(scene.imagePrompt) : ''
    if (
      scene.kind === 'stage_wide' ||
      isLiveDirectorDistantWideText(`${scene.title} ${scene.actionDescription} ${bBody.slice(0, 280)}`)
    ) {
      distantWideCountB += 1
    }
  }
  if (sortedB.length >= 4 && distantWideCountB > 1) {
    warnings.push(
      `Excesso de planos abertos/distantes na Camada B (${distantWideCountB} B-rolls): priorize closes da banda/instrumentos e reações de perto da plateia (no máximo 1 plano aberto no show).`,
    )
  }
  if (sortedB.length >= 6 && sortedA.some((s) => s.requiresLipSync) && audienceSingingCountB === 0) {
    warnings.push(
      'Nenhuma cena de plateia cantando na Camada B: inclua 2 a 4 momentos do público cantando o refrão para deixar o show mais vivo e realista.',
    )
  }
  const duplicatedGestures = detectDuplicateSignatureGestures(sortedB)
  for (const dup of duplicatedGestures) {
    warnings.push(
      `Gesto repetido na Camada B ("${dup.titlePt}" apareceu ${dup.count}x): varie as ações espontâneas da plateia para manter o show original.`,
    )
  }

  const layerACoveragePct = Math.min(100, Math.round((coveredA / safeDuration) * 1000) / 10)
  const layerBCoveragePct = Math.min(100, Math.round((coveredB / safeDuration) * 1000) / 10)
  const layerALipSyncCount = layerA.filter((scene) => scene.requiresLipSync).length
  const framesTotalCount = layerA.length + layerB.length
  const framesApprovedCount =
    layerA.filter((scene) => scene.frameStatus === 'approved' || scene.approved).length +
    layerB.filter((scene) => scene.frameStatus === 'approved' || scene.approved).length

  if (sortedA.length === 0) warnings.push('Nenhuma cena na Camada A.')
  if (sortedB.length === 0) warnings.push('Nenhum B-roll de show planejado na Camada B.')

  return {
    valid: sortedA.length > 0 && layerACoveragePct >= 98 && warnings.length === 0,
    layerACount: layerA.length,
    layerALipSyncCount,
    layerACoveragePct,
    layerBCount: layerB.length,
    layerBCoveragePct,
    framesApprovedCount,
    framesTotalCount,
    warnings,
  }
}

export interface LiveDirectorSceneTake {
  path: string
  url: string
  createdAt: string
  /** Direção de take usada no prompt, quando o vídeo saiu de uma fila do Atlas. */
  optionId: 'sustain' | 'approach' | 'stage' | null
  /** false: o vídeo foi gerado a partir de outra imagem, não da aprovada hoje. */
  sameBaseImage: boolean | null
  inUse: boolean
}

export interface LiveDirectorSceneTakes {
  sceneId: string
  cutNumber: number
  section: string
  sceneNumber: number | null
  canGenerate: boolean
  takes: LiveDirectorSceneTake[]
}

export interface LiveDirectorSelectTakeResult {
  timelineUpdated: number
  /** Clipes de faixa ou versão travada, que continuam com o take antigo. */
  timelineBlocked: number
}
