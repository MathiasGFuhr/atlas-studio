import type { AtlasAiProviderId } from '../ai/providers'
import type { NeuralProductionAction } from './productionActions'
import type { NeuralEditorAction } from './editorActions'
import type { NeuralEditorPackagePreview } from './editorPackage'
import type { NeuralCinematographyKnowledge } from './cinematography'
import type { VoiceAudioMeta } from '../voice/voiceInput'
export * from './cinematography'

/** N01: leitura local da memória pessoal. Não autoriza contexto, aprendizado ou continuidade. */
export interface NeuralSnapshot {
  accountId: string | null
  enabled: boolean
  contextEnabled?: boolean
  learningEnabled?: boolean
  continuityEnabled?: boolean
  visionEnabled?: boolean
  webResearchEnabled?: boolean
  personalMemoryCounts: { confirmed: number; candidate: number } | null
}

/** Ações locais: API estreita, sem ferramenta livre, payload MCP ou ID de consentimento no renderer. */
export interface NeuralActionAccessQuery {
  expectedAccountId: string
}
export interface NeuralActionAccess {
  enabled: boolean
  available: boolean
  reason?: string
}
export interface NeuralSetActionAccessInput extends NeuralActionAccessQuery {
  enabled: boolean
}
export interface NeuralActionProject {
  projectId: string
  editorProjectId: string
  label: string
}
export interface NeuralActionProjectQuery extends NeuralActionAccessQuery {
  projectId: string
  editorProjectId: string
}
export interface NeuralActionClip {
  clipId: string
  label: string
  startSec?: number
  endSec?: number
  inPoint?: number
  outPoint?: number
  fadeIn?: number
  fadeOut?: number
  scale?: number
  opacity?: number
  fit?: 'cover' | 'contain'
}
export interface NeuralActionClips {
  version: number
  /** Somente clipes desbloqueados elegíveis, consultados pelo processo principal. */
  clips: NeuralActionClip[]
}
export interface NeuralProposeLockActionInput extends NeuralActionProjectQuery {
  clipId: string
  expectedVersion: number
}
export interface NeuralProposeEditorActionInput extends NeuralActionProjectQuery {
  expectedVersion: number
  action: NeuralEditorAction
}
/** Vários ajustes em um plano só: uma confirmação, uma versão salva, um desfazer. */
export interface NeuralProposeEditorPackageInput extends NeuralActionProjectQuery {
  expectedVersion: number
  actions: NeuralEditorAction[]
}
export interface NeuralUndoEditorActionInput extends NeuralActionProjectQuery {
  planId: string
}
export interface NeuralConfirmLockActionInput extends NeuralActionProjectQuery {
  planId: string
  planHash: string
}
export interface NeuralReconcileLockActionInput extends NeuralActionProjectQuery {
  planId: string
}
export interface NeuralLockActionView {
  planId: string
  planHash: string
  projectId: string
  editorProjectId: string
  clipId: string
  expectedVersion: number
  createdAt: number
  expiresAt: number
  action?: NeuralEditorAction
  /** Lista completa do plano; `action` é a primeira. */
  actions?: NeuralEditorAction[]
  /** Só em ações concluídas. `changed`: a timeline recebeu outras edições depois, e voltar as apagaria. */
  undo?: 'available' | 'done' | 'changed'
  state: 'proposed' | 'approved' | 'started' | 'uncertain' | 'succeeded'
  receipt?: {
    previousVersion: number
    newVersion: number
    snapshotId: string
    observedAt: number
    source: 'broker_response' | 'canonical_idempotency'
  }
}

export interface NeuralSetEnabledInput {
  /** Proteção contra tela desatualizada: nunca é a fonte de identidade. */
  expectedAccountId: string
  enabled: boolean
  /** Modo automático local: aprendizagem e continuidade, sem web, visão nem envio de contexto. */
  automaticLocal?: boolean
}

/** Consentimento independente para ler bytes de mídias gerenciadas na fronteira. */
export interface NeuralSetContinuityInput extends NeuralSetEnabledInput {
  verifyManagedMedia?: boolean
}

export function unavailableNeuralSnapshot(): NeuralSnapshot {
  return { accountId: null, enabled: false, personalMemoryCounts: null }
}

export type NeuralMemoryScope = 'user' | 'artist' | 'project'
export type NeuralMemoryStatus = 'candidate' | 'confirmed'
export interface NeuralScopeTarget {
  scope: NeuralMemoryScope
  id: string | null
  label: string
  channelId: string | null
}
export interface NeuralLibraryQuery {
  expectedAccountId: string
  scope: NeuralMemoryScope
  targetId: string | null
  search?: string
  status?: NeuralMemoryStatus | 'all'
  offset?: number
}
export interface NeuralMemoryCard {
  id: string
  title: string
  category: string
  text: string
  scope: NeuralMemoryScope
  status: NeuralMemoryStatus
  revision: string
  sourceKind: string
  origin?: 'imported_bundle' | 'web_research' | 'visual_reference_study'
  webSource?: NeuralWebSourceProvenance
  cinematography?: NeuralCinematographyKnowledge
  updatedAt: string
  editable: boolean
  reviewable: boolean
  evidenceStale?: boolean
}
export interface NeuralLibraryPage {
  targets: NeuralScopeTarget[]
  items: NeuralMemoryCard[]
  total: number
  nextOffset: number | null
}
export interface NeuralCreateMemoryInput {
  expectedAccountId: string
  scope: NeuralMemoryScope
  targetId: string | null
  title: string
  category: string
  text: string
}
export interface NeuralReviewMemoryInput {
  expectedAccountId: string
  memoryId: string
  expectedRevision: string
  decision: 'confirmed' | 'dismissed' | 'deleted'
  text?: string
}

export interface NeuralContinuityStage {
  index: number
  title: string
  startSec: number
  endSec: number
  status: 'pending' | 'running' | 'done' | 'failed'
  fromVersion: number | null
  toVersion: number | null
}
export interface NeuralContinuityProject {
  editorProjectId: string
  name: string
  state: 'unavailable' | 'working' | 'stale' | 'review' | 'completed'
  reason: string
  token: string | null
  timelineVersion: number
  checkpointVersion: number | null
  assetCount?: number
  checkpointAssetCount?: number | null
  externalEvidence?: {
    status: 'no_records' | 'pending' | 'uncertain' | 'recorded_terminal' | 'unavailable'
    asyncCount: number | null
    ledgerCount: number | null
    pendingCount: number | null
    uncertainCount: number | null
    changedSinceCheckpoint: boolean | null
  }
  mediaEvidence?: { status: 'captured' | 'empty' | 'unavailable'; assetCount: number }
  brokerEvidence?: {status: 'no_evidence'|'uncertain'|'local_broker_only'; sessions:number;openSessions:number;admitted:number;outstanding:number;uncertain:number}
  provider: string | null
  updatedAt: string | null
  stages: NeuralContinuityStage[]
}
export interface NeuralContinuitySnapshot {
  enabled: boolean
  verifyManagedMedia?: boolean
  projects: NeuralContinuityProject[]
}
export interface NeuralContinuityRequest {
  expectedAccountId: string
  editorProjectId: string
  expectedToken: string
}
export interface NeuralContinuityHandoff {
  editorProjectId: string
  text: string
  /** Inicialmente apenas revisão manual; nenhuma geração ou mutação é despachada. */
  readOnly: true
}

export interface NeuralSetFeatureInput extends NeuralSetEnabledInput {
  feature: 'context' | 'learning' | 'vision' | 'web'
}
export interface NeuralContextUsage {
  provider:'claude'|'codex'|'antigravity'
  promptCharacters:number
  reportedTotalTokens:number|null
  reportedInputTokens:number|null
  reportedCachedInputTokens:number|null
}
export interface NeuralContextReceipt {
  editorProjectId: string
  selected: Array<{ id: string; revision: string; scope: NeuralMemoryScope; reason: string }>
  characters: number
  hash: string
  preparedAt: string
  preparationId?:string
  consentId?:string
  usage?:NeuralContextUsage
}

export type NeuralGraphKind = 'root' | NeuralMemoryScope | NeuralMemoryStatus
export interface NeuralGraphNode {
  id: string
  kind: NeuralGraphKind
  label: string
  detail?: string
  count?: number
}
export interface NeuralGraphSnapshot {
  nodes: NeuralGraphNode[]
  edges: Array<{ from: string; to: string; kind: 'ownership' | 'scope' }>
  targets: NeuralScopeTarget[]
  shownMemories: number
  totalScopedMemories: number
  hiddenScopes: number
  receipts: Array<{ projectName: string; characters: number; selections: number; preparedAt: string; usage?:NeuralContextUsage }>
}
export interface NeuralGraphQuery {
  expectedAccountId: string
  focus?: { scope: NeuralMemoryScope; targetId: string | null }
}
export interface NeuralTransferQuery {
  expectedAccountId: string
  scope: NeuralMemoryScope
  targetId: string | null
  offset?: number
}
export interface NeuralTransferExport {
  json: string
  exported: number
  omitted: number
  nextOffset: number | null
}
export interface NeuralTransferImport extends Omit<NeuralTransferQuery,'offset'> { json: string }
export interface NeuralTransferResult { created: number; duplicates: number; conflicts: number; failed: number }

export const NEURAL_KNOWLEDGE_FORMATS = ['live','album','studio','acoustic','outdoor','narrative','cinematic','performance','documentary','hybrid'] as const
export type NeuralKnowledgeFormat = typeof NEURAL_KNOWLEDGE_FORMATS[number]
export interface NeuralKnowledgeQuery { expectedAccountId: string; format: NeuralKnowledgeFormat }
export interface NeuralKnowledgeSnapshot {
  title: string
  direction: string[]
  review: string[]
  sources: Array<{title:string;url:string;domain:string;principles:string[];accessMode:'source_found'}>
  onlineResearch: { available:false; classification:string; reason:string }
}

export interface NeuralVisionQuery { expectedAccountId:string; editorProjectId?:string; offset?:number }
export interface NeuralVisionSnapshot {
  editors:Array<{id:string;name:string}>
  selectedEditorId:string|null
  assets:Array<{id:string;name:string;kind:string;durationSec:number|null;width:number|null;height:number|null;fps:number|null;hasAudio:boolean;inspection:'metadata_only_uninspected'}>
  total:number
  nextOffset:number|null
}

export interface NeuralVisionInspectionInput {expectedAccountId:string;editorProjectId:string;assetId:string;confirmLocalInspection:true}
export interface NeuralVisionInspection {
  assetId:string
  sourceSha256:string
  sampleCount:number
  firstSampleSec:number
  lastSampleSec:number
  meanLuma:number
  contrastSpread:number
  meanSaturation:number
  inspection:'sampled_local_metrics'
}

/** Fixed public topics: private project text, prompts and URLs never travel to a search service. */
export const NEURAL_WEB_TOPICS = ['editing','continuity','lighting','camera','multicam','music_video','stage'] as const
export type NeuralWebTopic = typeof NEURAL_WEB_TOPICS[number]
export const NEURAL_WEB_TOPIC_LABELS: Record<NeuralWebTopic,string> = {
  editing:'Montagem e ritmo',continuity:'Continuidade de edição',lighting:'Iluminação de palco',
  camera:'Movimentos de câmera',multicam:'Captação multicâmera',music_video:'Videoclipe',stage:'Direção de palco'
}
export interface NeuralWebSourceProvenance { url:string; accessedAt:string }
export interface NeuralWebReference extends NeuralWebSourceProvenance {
  id:string; title:string; excerpt:string; suggestions:string[]
}
export interface NeuralWebResearchQuery { expectedAccountId:string; topic:NeuralWebTopic }
export interface NeuralWebResearchRequest extends NeuralWebResearchQuery { confirmPublicSearch:true }
export interface NeuralWebBudgetInput { expectedAccountId:string; dailyRequestLimit:number }
export interface NeuralWebResearchSnapshot {
  enabled:boolean
  dailyRequestLimit:number
  requestsUsed:number
  modelTokensUsed:0
  modelTokenLimit:0
  cooldownUntil:string|null
  cache: { receipt:string; fetchedAt:string; expiresAt:string; references:NeuralWebReference[] }|null
  result:'idle'|'cached'|'fetched'|'no_results'|'unavailable'|'throttled'
}
export interface NeuralWebCandidateInput extends NeuralWebResearchQuery {
  receipt:string
  sourceId:string
  rule:string
}

export type NeuralChatMode = 'local' | 'ai'
export type NeuralChatProvider = AtlasAiProviderId
export type NeuralChatAction = 'chat' | 'save_memory'

export const NEURAL_CHAT_CATEGORIES = [
  'Ideias',
  'Preferências',
  'Direção',
  'Plateia',
  'Banda',
  'Iluminação',
  'Edição',
  'Referências',
] as const

export interface NeuralChatProviderStatus {
  id: NeuralChatProvider
  label: string
  ready: boolean
  /** Capacidade de proposta separada do chat comum; depende de modalidade segura. */
  editorProposalsReady?: boolean
  message: string
}

export interface NeuralChatMemoryProposal {
  id: string
  title: string
  category: string
  text: string
  scope: NeuralMemoryScope
  targetId: string | null
  savedMemoryId?: string
  savedStatus?: NeuralMemoryStatus
}

export interface NeuralChatSavedMemoryRef {
  id: string
  title: string
  category: string
  status: NeuralMemoryStatus
  scope: NeuralMemoryScope
}

export interface NeuralChatTokenUsage {
  totalTokens: number | null
  inputTokens: number | null
  cachedInputTokens: number | null
}

/** Metadados de auditoria; nenhum payload, token MCP ou caminho é persistido no recibo. */
export interface NeuralChatProjectContextReceipt {
  status: 'ok' | 'partial' | 'unavailable'
  attemptedTools: string[]
  successfulTools: string[]
  unavailableTools: string[]
}

/** Proposta temporária: não é autorização, plano durável ou execução. Não persistir. */
export interface NeuralChatEditorActionSuggestion {
  id: string
  projectId: string
  editorProjectId: string
  expectedVersion: number
  /** Pacote inteiro, aplicado de uma vez. */
  actions: NeuralEditorAction[]
  preview: NeuralEditorPackagePreview
  /** Ajustes da IA deixados de fora por não caberem na timeline. */
  skipped: number
}
export interface NeuralChatProductionSuggestion {
  id: string
  projectId: string
  label: string
  action: NeuralProductionAction
}
export interface NeuralChatMessage {
  id: string
  role: 'user' | 'assistant'
  mode: NeuralChatMode
  provider?: NeuralChatProvider
  text: string
  createdAt: string
  scope: NeuralMemoryScope
  targetId: string | null
  scopeLabel: string
  /** Marcação para excluir a conversa de ações da recuperação/reciclagem de memória. */
  editorActionTurn?: true
  editorActionSuggestions?: NeuralChatEditorActionSuggestion[]
  productionActionSuggestions?: NeuralChatProductionSuggestion[]
  proposals?: NeuralChatMemoryProposal[]
  savedMemory?: NeuralChatSavedMemoryRef
  usedMemories?: number
  projectContextReceipt?: NeuralChatProjectContextReceipt
  tokenUsage?: NeuralChatTokenUsage
  /** Quantidade de imagens de exemplo analisadas nesta mensagem (sem salvar bytes no banco). */
  attachedImageCount?: number
  /** Nomes de arquivo das imagens de exemplo anexadas nesta mensagem. */
  attachedImageNames?: string[]
  /** Áudio de voz gravado pelo usuário para esta mensagem (somente pasta voice-notes). */
  voiceAudio?: VoiceAudioMeta
}

export interface NeuralChatSnapshot {
  targets: NeuralScopeTarget[]
  providers: NeuralChatProviderStatus[]
  messages: NeuralChatMessage[]
}

export interface NeuralChatQuery {
  expectedAccountId: string
}

export interface NeuralChatSendInput {
  expectedAccountId: string
  mode: NeuralChatMode
  provider?: NeuralChatProvider
  scope: NeuralMemoryScope
  targetId: string | null
  text: string
  action?: NeuralChatAction
  title?: string
  category?: string
  confirmImmediately?: boolean
  /** Caminhos locais de até 10 imagens de exemplo para estudo visual com IA (Visão → cartões de memória). */
  imagePaths?: string[]
  /** Consentimento explícito para consultar e enviar somente o resumo do projeto neste turno. */
  readProjectContext?: boolean
  /** Opt-in independente, somente neste turno: permitir sugestões tipadas de edição local. */
  suggestEditorActions?: boolean
  /** Explicit project-scoped per-turn production proposals. */
  suggestProductionActions?: boolean
  /** Explicit read-only production status per turn. */
  readProductionStatus?: boolean
  /** Pesquisa nativa do provedor neste envio. Nunca combina com dados do projeto nem com propostas de ação. */
  webResearch?: boolean
  /** Metadados opcionais do áudio de voz gravado pelo usuário. */
  voiceAudio?: VoiceAudioMeta | null
}

export interface NeuralChatSendResult {
  chat: NeuralChatSnapshot
  memoryChanged: boolean
  savedCard?: NeuralMemoryCard
}

export interface NeuralChatSaveMemoryInput {
  expectedAccountId: string
  messageId?: string
  proposalId?: string
  scope: NeuralMemoryScope
  targetId: string | null
  title: string
  category: string
  text: string
  confirmImmediately?: boolean
}

export interface NeuralChatSaveMemoryResult {
  card: NeuralMemoryCard
  chat: NeuralChatSnapshot
}
