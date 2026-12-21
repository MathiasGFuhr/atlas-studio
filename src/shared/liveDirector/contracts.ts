import type { AiStudioIntervalClass } from '../aiStudio/types'
import type { FlowMusicPlan } from '../flowMusic'
import type { NeuralChatProvider, NeuralChatProviderStatus } from '../neural/contracts'

export type LiveDirectorReferenceRole =
  | 'singer'
  | 'band'
  | 'microphone'
  | 'venue'
  | 'stage'
  | 'instrument'
  | 'audience'
  | 'other'

export const LIVE_DIRECTOR_ROLE_LABELS: Record<LiveDirectorReferenceRole, string> = {
  singer: 'Cantor (CharacterSheet Look)',
  band: 'Banda (CharacterSheet Look)',
  microphone: 'Microfone (CharacterSheet)',
  venue: 'Cenário / Local do Show',
  stage: 'Palco com Todos (Plano Geral)',
  instrument: 'Instrumento',
  audience: 'Plateia',
  other: 'Outro',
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
  opts: { requiresLipSync?: boolean; includeSingleShotAnchor?: boolean } = {},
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
    !/\b(?:in sync with the vocals|precisely in sync|lip[- ]?sync|mouth (?:opens? and closes?|moves?)[^.]{0,40}sync)\b/i.test(
      target,
    )
  ) {
    const syncSentence =
      'The lead singer’s jaw and mouth open and close precisely in sync with the vocals, facial expression and breathing moving naturally with each phrase.'
    target = /[.!?]$/.test(target) ? `${target} ${syncSentence}` : `${target}. ${syncSentence}`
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
  opts: { requiresLipSync?: boolean; hasBand?: boolean } = {},
): string {
  return sanitizeLiveDirectorSingleFrameVideoPrompt(rawTargetBody, {
    requiresLipSync: opts.requiresLipSync,
    includeSingleShotAnchor: true,
  })
}

/** Validação determinística (0 tokens) da cobertura 100% Camada A, sobreposição Camada B e continuidade física. */
export function validateLiveDirectionPlan(
  durationSec: number,
  layerA: LiveDirectorLayerAScene[],
  layerB: LiveDirectorLayerBScene[],
  referenceIds: ReadonlySet<string>,
  continuity?: LiveDirectorContinuityContext,
): LiveDirectorValidationSummary {
  const warnings: string[] = []
  const safeDuration = Math.max(0.01, durationSec)

  const sortedA = [...layerA].sort((a, b) => a.startSec - b.startSec)
  let coveredA = 0
  let prevEnd = 0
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
    if (continuity && scene.imagePrompt.trim()) {
      const body = stripContinuityHeaderForAudit(scene.imagePrompt)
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
      const isTightClose = /\b(?:extreme\s+close|tight\s+close|tight\s+portrait|macro)\b/i.test(`${scene.framing} ${body}`)
      if (
        continuity.hasBand &&
        !isTightClose &&
        !/\b(?:band|musicians?|drummer|guitarist|bassist|players?|banda|m[uú]sicos)\b/i.test(body)
      ) {
        warnings.push(
          `Continuidade (Corte #${scene.cutNumber}): não descreve a banda oficial tocando no palco ao fundo.`,
        )
      }
    }
  }
  if (safeDuration - prevEnd > 0.25 && sortedA.length > 0) {
    warnings.push(`Camada A termina ${(safeDuration - prevEnd).toFixed(1)}s antes do fim da música.`)
  }

  const sortedB = [...layerB].sort((a, b) => a.startSec - b.startSec)
  let coveredB = 0
  let prevEndB = 0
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
