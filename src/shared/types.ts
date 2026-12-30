import type { WorldClock } from './worldClocks'
import type { AtlasMotionSavedPreset } from './editor/atlasMotion/types'
import type {
  AtlasAiProviderId,
  AtlasAiProviderOption,
  AtlasAiProvidersSnapshot,
} from './ai/providers'
import type {
  ClaudeIntegrationMode,
  ClaudeLoginStartResult,
  ClaudeProviderStatus,
  EditingDirectorAutonomyMode,
  EditingDirectorProvider,
} from './agents/claude'

/** Situação do backup automático do banco (Configurações → Diagnóstico). */
export type DatabaseBackupStatus = {
  folder: string
  enabled: boolean
  running: boolean
  lastAt: string | null
  lastSizeBytes: number | null
  count: number
  nextAt: string | null
  error: string | null
}

export type {
  AtlasAiProviderId,
  AtlasAiProviderOption,
  AtlasAiProvidersSnapshot,
  ClaudeIntegrationMode,
  ClaudeLoginStartResult,
  ClaudeProviderStatus,
  EditingDirectorAutonomyMode,
  EditingDirectorProvider,
}

export type ScriptStatus = 'pronto' | 'em_revisao' | 'rascunho' | 'erro'
export type ChannelVideoStatus = 'colocando' | 'editando' | 'agendando' | 'publicado'
/** Ambiente de produção ao qual um projeto pertence. */
export type ProjectType = 'music'
/** Classificação opcional de canais por ambiente. */
export type ChannelType = ProjectType
export type AntigravityAuthState =
  | 'initializing'
  | 'not_found'
  | 'not_authenticated'
  | 'authenticating'
  | 'connected'
  | 'error'
export type OutputStyle = 'original' | 'profissional' | 'alta_retencao'
export type ResearchMode = 'automatica' | 'sempre' | 'nunca'
export type DurationOption = '10' | '15' | '20' | '30' | 'custom'

export type SkillValidationStatus = 'valid' | 'invalid' | 'warning'

export const PROJECT_TYPES: ProjectType[] = ['music']

export function isProjectType(value: unknown): value is ProjectType {
  return value === 'music'
}

/** Rótulo do ambiente exibido na interface. */
export const PROJECT_TYPE_LABEL: Record<ProjectType, string> = {
  music: 'Música',
}

export interface Project {
  id: string
  name: string
  description: string
  /** Letra completa da música (Suno), colada uma vez no projeto. */
  songLyrics: string
  projectType: ProjectType
  /** Canal opcional vinculado ao projeto. `null` quando o usuário cria sem canal. */
  channelId: string | null
  /**
   * `music` é o vídeo/projeto do catálogo.
   * `flow` existe só na aba Flow e não entra na lista de vídeos.
   */
  workspace?: 'music' | 'flow'
  /** Estado operacional no módulo Atlas Flow ('active' | 'paused'). */
  flowStatus?: 'active' | 'paused'
  /** Nome do canal no momento da leitura. Calculado na leitura. */
  channelName?: string | null
  /** Caminho absoluto da pasta física vinculada. `null` enquanto não houver vínculo. */
  projectFolderPath: string | null
  /** Indica se a pasta vinculada ainda existe no disco. Calculado na leitura. */
  folderExists?: boolean
  /** Quantidade de roteiros vinculados (projetos de História). Calculado na leitura. */
  scriptCount?: number
  /** Quantidade de faixas vinculadas (projetos de Música). Calculado na leitura. */
  trackCount?: number
  /** Publicação do calendário vinculada a este projeto. Calculado na leitura. */
  scheduledVideoId?: string | null
  /** Canal da publicação vinculada. Calculado na leitura. */
  scheduledVideoChannelId?: string | null
  scheduledDate?: string | null
  scheduledVideoStatus?: ChannelVideoStatus | null
  scheduledVideoTitle?: string | null
  scheduledVideoDescription?: string | null
  scheduledVideoThumbnailDataUrl?: string | null
  /** Nome do canal da publicação vinculada. Calculado na leitura. */
  scheduledVideoChannelName?: string | null
  createdAt: string
  updatedAt: string
}

export type ProjectPatch = Partial<
  Pick<Project, 'name' | 'description' | 'projectFolderPath' | 'channelId' | 'songLyrics' | 'flowStatus'>
>

export interface Niche {
  id: string
  name: string
  defaultLanguage: string
  description: string
  /** Caminho absoluto da pasta da skill (com SKILL.md). Referência externa — nunca copiada. */
  skillPath: string
  /** Caminho absoluto opcional da pasta de roteiros do projeto (ex.: .../roteiros). */
  scriptsPath: string
  memoryPath: string
  thumbnail?: string | null
  active: boolean
  createdAt: string
  updatedAt: string
}

export interface DiscoveredSkill {
  name: string
  path: string
  skillMdPath: string
  modifiedAt: string | null
  hasReferences: boolean
  hasScripts: boolean
  hasTemplates: boolean
  hasTests: boolean
  hasAgents: boolean
  references: string[]
  scripts: string[]
  templates: string[]
  tests: string[]
  agents: string[]
  validationStatus: SkillValidationStatus
  validationMessage: string | null
}

export interface SkillValidationResult {
  status: SkillValidationStatus
  path: string
  issues: string[]
  warnings: string[]
}

export interface SkillRecord {
  id: string
  name: string
  path: string
  modifiedAt: string | null
  hasReferences: boolean
  hasScripts: boolean
  hasTemplates: boolean
  hasTests: boolean
  hasAgents: boolean
  validationStatus: SkillValidationStatus
  validationMessage: string | null
  active: boolean
  createdAt: string
  updatedAt: string
}

export interface SkillScanIgnoredDirectory {
  path: string
  reason: string
}

export interface SkillScanFilesystemError {
  path: string
  error: string
}

export interface SkillScanReport {
  libraryRoot: string
  visitedDirectories: string[]
  skillMdFound: string[]
  ignoredDirectories: SkillScanIgnoredDirectory[]
  filesystemErrors: SkillScanFilesystemError[]
}

export interface SkillRescanResult {
  libraryRoot: string
  total: number
  added: number
  updated: number
  removed: number
  skills: DiscoveredSkill[]
  report: SkillScanReport
  nichesCreated?: number
}

export interface Channel {
  id: string
  name: string
  description: string
  avatarPath: string
  /** Data URL gerada na leitura — não persistir. */
  avatarDataUrl?: string | null
  nicheId: string | null
  nicheName?: string | null
  youtubeUrl: string
  /** Idioma do canal (ex.: `en`, `pt-BR`). Vazio em canais antigos ainda sem escolha. */
  language?: string
  color: string
  /** Ambiente ao qual o canal está associado. Canais antigos assumem 'history'. */
  channelType: ChannelType
  active: boolean
  /** Pasta física do artista ou do canal. `null` enquanto não houver vínculo. */
  folderPath: string | null
  /** Indica se a pasta vinculada ainda existe no disco. Calculado na leitura. */
  folderExists?: boolean
  videoCount?: number
  createdAt: string
  updatedAt: string
}

export type SelectFolderOptions = {
  title?: string
  defaultPath?: string
  /** Pasta inicial do projeto vinculado; consultada novamente no processo principal. */
  projectId?: string | null
}

export type SelectedTextDocument = {
  fileName: string
  path: string
  text: string
}

export type TitleAnalysisProfile = 'music' | 'history' | 'general'
export type TitleAlternativeStrategy = 'original_refined' | 'hook_first' | 'compact'

export interface TitleAnalysisMetrics {
  hook: number
  clarity: number
  curiosity: number
  specificity: number
  emotion: number
  naturalness: number
  mobile: number
  channelFit: number
  originality: number
  musicIdentity?: number | null
  narrativePromise?: number | null
}

export interface TitleAlternative {
  strategy: TitleAlternativeStrategy
  title: string
  reason: string
}

export interface TitleAnalysisLocalFacts {
  charCount: number
  wordCount: number
  first45: string
  first60: string
  hasSeparator: boolean
  repeatedWords: string[]
}

export interface TitleChannelContext {
  name: string
  type?: TitleAnalysisProfile
  language?: string
}

export interface TitlePerformanceDatum {
  title: string
  views?: number
  ctr?: number
}

export interface TitleAnalysisPayload {
  projectType: TitleAnalysisProfile
  language?: string
  country?: string
  channel?: TitleChannelContext
  currentTitle: string
  songTitle?: string
  artistName?: string
  eventName?: string
  videoFormat?: string
  videoContext?: string
  thumbnailText?: string
  recentChannelTitles?: string[]
  performanceDataIfAvailable?: TitlePerformanceDatum[]
  localFacts?: TitleAnalysisLocalFacts
}

export interface TitleStrengthAnalysis {
  score: number
  verdict: string
  profile: TitleAnalysisProfile
  metrics: TitleAnalysisMetrics
  strengths: string[]
  weaknesses: string[]
  alternatives: TitleAlternative[]
  localFacts: TitleAnalysisLocalFacts
}

export interface AnalyzeTitleRequest {
  title: string
  videoId?: string
  channelId?: string
  channelName?: string
  description?: string
  projectType?: TitleAnalysisProfile
  language?: string
  country?: string
  songTitle?: string
  artistName?: string
  eventName?: string
  videoFormat?: string
  videoContext?: string
  thumbnailText?: string
  recentChannelTitles?: string[]
  performanceDataIfAvailable?: TitlePerformanceDatum[]
  /** IA escolhida pelo usuário para analisar a força do título. */
  provider?: AtlasAiProviderId | null
}

export interface AnalyzeTitleResult {
  analysis: TitleStrengthAnalysis
  video: ChannelVideo | null
}

export interface AntigravityStatus {
  connected: boolean
  authenticated: boolean
  authState: AntigravityAuthState
  version: string | null
  runtimePath: string | null
  message: string
  lastCheckedAt: string
}

export interface AntigravityLoginStartResult {
  loginId: string
}

export type QuickPromptKind = 'image' | 'animation'
export type QuickPromptAuditIntent = 'audit' | 'clean'
export type QuickPromptIssueCategory =
  | 'coherence'
  | 'lipsync'
  | 'camera'
  | 'preservation'
  | 'redundancy'
  | 'contradiction'
  | 'other'
export type QuickPromptIssueSeverity = 'warning' | 'error'

export interface AnalyzeQuickPromptRequest {
  prompt: string
  kind: QuickPromptKind
  /** audit = análise completa; clean = prioriza enxugar redundâncias. */
  intent?: QuickPromptAuditIntent
  performance: string
  action?: string
  framing?: string
  camera?: string
  context?: string
  lipSync: boolean
  target?: string
  purpose?: string
  /** IA escolhida pelo usuário para auditar o prompt. */
  provider?: AtlasAiProviderId | null
}

export interface QuickPromptOkItem {
  title: string
  detail?: string
}

export interface QuickPromptIssue {
  category: QuickPromptIssueCategory
  severity: QuickPromptIssueSeverity
  title: string
  detail: string
}

export interface QuickPromptAnalysis {
  score: number
  verdict: string
  okItems: QuickPromptOkItem[]
  issues: QuickPromptIssue[]
  correctedPrompt: string
  cleanedPrompt: string
}

export interface AnalyzeQuickPromptResult {
  analysis: QuickPromptAnalysis
}

export type ChannelPublicationKind = 'video' | 'short'

export interface ChannelVideo {
  id: string
  channelId: string
  title: string
  description: string
  thumbnailPath: string
  /** Data URL gerada na leitura — não persistir. */
  thumbnailDataUrl?: string | null
  scheduledDate: string
  status: ChannelVideoStatus
  /** Vídeo principal ou Short. Registros antigos são vídeos. */
  publicationKind?: ChannelPublicationKind
  shortsJobId?: string | null
  shortsClipId?: string | null
  shortsExportPath?: string | null
  scriptId: string | null
  /**
   * Projeto vinculado a esta publicação.
   * Obrigatório para vídeos principais de Música; Shorts usam shortsJobId/shortsClipId.
   * História continua podendo ficar `null`.
   */
  projectId: string | null
  /** Nome do projeto no momento da leitura. Calculado na leitura. */
  projectName?: string | null
  /** Pasta física do projeto de edição vinculada a este vídeo. */
  projectFolderPath: string | null
  /** Calculado na leitura — não persistir. */
  folderExists?: boolean
  titleScore?: number | null
  titleAnalysis?: TitleStrengthAnalysis | null
  titleAnalyzedAt?: string | null
  createdAt: string
  updatedAt: string
  /** Nome do canal no momento da leitura. Calculado na leitura. */
  channelName?: string | null
  /** Tipo do canal no momento da leitura. Calculado na leitura. */
  channelType?: ChannelType | null
  /** Cor do canal no momento da leitura. Calculado na leitura. */
  channelColor?: string | null
}

/** Entrada de criação/atualização de vídeo do calendário. */
export interface ChannelVideoWriteInput {
  channelId: string
  title: string
  description?: string
  thumbnailPath?: string
  scheduledDate: string
  status: ChannelVideoStatus
  publicationKind?: ChannelPublicationKind
  shortsJobId?: string | null
  shortsClipId?: string | null
  shortsExportPath?: string | null
  scriptId?: string | null
  projectFolderPath?: string | null
  /** Projeto de Música existente. Ignorado em canais de História. */
  projectId?: string | null
  /** Nome real da música — só usado para nomear o projeto criado automaticamente. */
  songTitle?: string | null
}

export const MUSIC_PROJECT_HAS_PUBLICATION_ERROR =
  'Este projeto possui uma publicação agendada. Exclua o projeto e a publicação juntos, ou cancele.'

/** Algo que sai do Atlas junto com o projeto: onde aparece e os nomes. */
export interface ProjectRemovalItem {
  label: string
  value: string
}

export interface RemoveProjectOptions {
  /** Quando o projeto de Música tem publicação, também remove o vídeo do calendário. */
  alsoRemovePublication?: boolean
}

export interface VideoListFilters {
  channelId?: string
  projectId?: string
  from?: string
  to?: string
  limit?: number
  /** Só vídeos com este status editorial. */
  status?: ChannelVideoStatus
  /** Exclui vídeos com este status (ex.: tirar `publicado` da agenda). */
  excludeStatus?: ChannelVideoStatus
}

export interface ChannelPrompt {
  id: string
  channelId: string
  channelName?: string | null
  title: string
  content: string
  createdAt: string
  updatedAt: string
}

export interface ScriptRecord {
  id: string
  nicheId: string
  nicheName?: string
  /** Projeto de História dono deste roteiro. */
  projectId?: string | null
  projectName?: string | null
  title: string
  topic: string
  language: string
  content: string
  status: ScriptStatus
  durationMinutes?: number | null
  outputStyle?: OutputStyle | null
  originalityScore?: number | null
  retentionScore?: number | null
  naturalnessScore?: number | null
  similarityScore?: number | null
  folderPath?: string | null
  createdAt: string
  updatedAt: string
}

export interface ScriptVersion {
  id: string
  scriptId: string
  versionNumber: number
  content: string
  adjustmentPrompt?: string | null
  createdAt: string
}

export interface AppSettings {
  accountName: string
  accountRole: string
  accountEmail: string
  /** Caminho absoluto da foto de perfil copiada para o app. */
  accountPhotoPath: string
  /** Data URL gerada na leitura — não persistir. */
  accountPhotoDataUrl?: string | null
  workspacePath: string
  /** Raiz onde o Atlas cria as pastas físicas dos projetos (Historia/ e Musica/). */
  projectsRoot: string
  /** @deprecated Preferir skillLibraryRoot — mantido por compatibilidade. */
  skillsPath: string
  /** Raiz da biblioteca externa de skills (ex.: Documents/ChatGPT). */
  skillLibraryRoot: string
  scriptsPath: string
  defaultLanguage: string
  defaultNicheId: string | null
  defaultOutputStyle: OutputStyle
  defaultDuration: DurationOption
  finalAuditEnabled: boolean
  /** @deprecated Preferir defaultCodexModel — mantido por compatibilidade. */
  codexModel: string
  defaultCodexModel: string
  defaultCodexEffort: string
  defaultAntigravityModel: string
  defaultAntigravityEffort: string
  /** Modelo padrão do provedor Claude (ex.: opus, sonnet ou ID oficial da API Anthropic). */
  defaultClaudeModel?: string
  /** Nível de esforço de raciocínio padrão do Claude (ex.: low, medium, high, xhigh, max). */
  defaultClaudeEffort?: string
  /** Caminho opcional do executável Claude Code CLI (`claude`) salvo pelo usuário. */
  claudeBinaryPath?: string
  /** Modalidade oficial de integração do Claude (`auto`, `claude_cli`, `anthropic_api`). */
  claudeIntegrationMode?: ClaudeIntegrationMode
  /** IA padrão global para operações do Atlas (títulos, thumbs, capas, coletâneas, Shorts, prompts, etc.). */
  defaultAtlasAiProvider?: AtlasAiProviderId | null
  /** Diretor de edição padrão para novas produções (independente do provedor de planejamento). */
  defaultEditingDirectorProvider?: EditingDirectorProvider
  /** Nível de autonomia criativa padrão do diretor de edição. */
  defaultEditingDirectorAutonomyMode?: EditingDirectorAutonomyMode
  /** Modelo padrão de geração de imagens do Google Flow no Clipe com IA (ex.: Nano Banana Pro ou Nano Banana 2.1). */
  defaultAiStudioImageModel?: string
  /** Tempo limite configurável (ms) para validação ao vivo da conta Google Flow via FlowPilot (padrão: 75000 ms). */
  flowAccountProbeTimeoutMs?: number
  /** Quantidade máxima de retentativas automáticas com backoff progressivo na validação da conta Flow (padrão: 2). */
  flowAccountProbeMaxRetries?: number
  /** Modo de diagnóstico técnico opcional para desenvolvedores (desativado por padrão; nunca abre janelas de terminal). */
  developerDiagnosticsMode?: boolean
  /** Consentimento explícito para enviar o proxy de vídeo ao provedor de IA. */
  allowExternalVideoAnalysis: boolean
  autoApproval: boolean
  backupEnabled: boolean
  /** Em produção, verifica atualizações alguns segundos após abrir. */
  autoCheckUpdates: boolean
  /** Caminho opcional do executável Codex salvo pelo usuário. */
  codexBinaryPath: string
  /** Caminho opcional do executável Antigravity (`agy`) salvo pelo usuário. */
  antigravityBinaryPath: string
  /** Onboarding de vínculo com Codex já foi descartado. */
  codexOnboardingDismissed: boolean
  /** Tour guiado do primeiro acesso já foi concluído ou pulado. */
  productTourCompleted: boolean
  /** Tutoriais de tela já vistos (uma chave por página). */
  seenProductTours: string[]
  /** Chaves estáveis de notificações já lidas (ex.: task-overdue:<id>:<dueDate>). */
  notificationReadKeys: string[]
  /** Quando true, História/Música aparecem conforme canais e projetos existentes. */
  contentAreasAutoDetect: boolean
  /** Usado só com detecção automática desligada. */
  contentAreasHistoryEnabled: boolean
  /** Usado só com detecção automática desligada. */
  contentAreasMusicEnabled: boolean
  /** Largura persistida do painel flutuante de Chat (px). */
  chatPanelWidth: number
  /** Altura persistida do painel flutuante de Chat (px). */
  chatPanelHeight: number
  /** Botão flutuante “Fale com o Atlas” oculto pelo usuário. */
  chatFabHidden: boolean
  /** Posição X do botão (px a partir da esquerda da janela). Null = canto padrão. */
  chatFabX: number | null
  /** Posição Y do botão (px a partir do topo da janela). Null = canto padrão. */
  chatFabY: number | null
  /** Última pasta usada para exportar cortes de música. */
  musicExportFolder: string
  /** Fusos horários exibidos no topo do Início (upload por país/canal). */
  worldClocks: WorldClock[]
  /** IDs dos modelos AtlasMotion marcados como favoritos no editor. */
  motionFavoriteIds?: string[]
  /** Modelos personalizados salvos pelo usuário no Music Motion Engine. */
  motionSavedPresets?: AtlasMotionSavedPreset[]
}

export type CodexAuthState =
  | 'initializing'
  | 'not_found'
  | 'not_authenticated'
  | 'authenticating'
  | 'connected'
  | 'error'

export interface CodexAccountInfo {
  email?: string | null
  name?: string | null
  loginType?: string | null
}

export interface CodexRuntimeInfo {
  binaryPath: string | null
  version: string | null
  appServerRunning: boolean
  locatedVia: 'path' | 'settings' | 'known' | 'env' | null
}

export interface CodexStatus {
  connected: boolean
  authenticated: boolean
  authState: CodexAuthState
  account: CodexAccountInfo | null
  model: string | null
  message: string
  lastCheckedAt: string
  runtimePath?: string | null
  codexVersion?: string | null
  appServerRunning?: boolean
}

export interface CodexLoginStartResult {
  loginId: string
  authUrl?: string
  userCode?: string
  verificationUrl?: string
}

export interface CodexDeviceCodeInfo {
  userCode: string
  verificationUrl: string
}

export type GenerationStepId =
  | 'prepare'
  | 'skill'
  | 'memory'
  | 'research'
  | 'structure'
  | 'writing'
  | 'review'
  | 'audit'
  | 'saving'
  | 'done'

export type GenerationStepState = 'pending' | 'running' | 'done' | 'error' | 'cancelled'

export interface GenerationStep {
  id: GenerationStepId
  label: string
  state: GenerationStepState
}

export interface GenerateScriptRequest {
  nicheId: string
  language: string
  topic: string
  durationMinutes?: number
  outputStyle?: OutputStyle
  researchMode?: ResearchMode
  /** Projeto de História que receberá o roteiro. Ausente = projeto criado automaticamente. */
  projectId?: string | null
}

export interface AdjustScriptRequest {
  scriptId: string
  instruction: string
  /** Versão de origem. Se omitida, usa a mais recente do script. */
  versionId?: string
}

export interface GenerationProgressEvent {
  runId: string
  steps: GenerationStep[]
  message?: string
  elapsedMs?: number
  cancellable?: boolean
  phase?: string
}

export interface GenerationResult {
  runId: string
  script: ScriptRecord
  version: ScriptVersion
}

export interface UniquenessAuditResult {
  passed: boolean
  originalityScore: number | null
  structuralSimilarity: number
  lexicalSimilarity: number
  hookSimilarity: number
  endingSimilarity: number
  issues: string[]
  closestEpisodeTitle?: string | null
  themeSwapRisk: boolean
  genericTemplateRisk: boolean
}

export interface EditorialEpisodeMemory {
  scriptId?: string
  title: string
  topic: string
  hook: string
  openingType: string
  architecture: string
  throughLine: string
  retentionDevice: string
  climax: string
  endingType: string
  notablePhrases: string[]
  avoidNext: string[]
  recordedAt: string
}

export interface NicheEditorialMemory {
  nicheId: string
  nicheName: string
  episodes: EditorialEpisodeMemory[]
  doNotRepeat: string[]
  updatedAt: string
}

export interface InterruptedRun {
  id: string
  nicheId: string | null
  startedAt: string
  errorMessage?: string | null
}

export type TaskStatus = 'pending' | 'completed'
export type TaskPriority = 'low' | 'normal' | 'high' | 'urgent'
export type TaskCategory =
  | 'general'
  | 'channel'
  | 'history'
  | 'music'
  | 'script'
  | 'audio'
  | 'publishing'
export type TaskRelatedType = 'history' | 'music' | 'channel'
export type TaskFilter = 'all' | 'today' | 'pending' | 'completed'

export interface AtlasTask {
  id: string
  title: string
  description: string
  status: TaskStatus
  priority: TaskPriority
  category: TaskCategory
  /** Data no formato YYYY-MM-DD. Sem horário nesta versão. */
  dueDate: string | null
  relatedType: TaskRelatedType | null
  relatedId: string | null
  /** Nome do projeto ou canal no momento da leitura. */
  relatedName?: string | null
  createdAt: string
  updatedAt: string
  completedAt: string | null
}

export type TaskWriteInput = {
  title: string
  description?: string
  priority?: TaskPriority
  category?: TaskCategory
  dueDate?: string | null
  relatedType?: TaskRelatedType | null
  relatedId?: string | null
}

export const GENERATION_STEPS: Array<{ id: GenerationStepId; label: string }> = [
  { id: 'prepare', label: 'Preparando...' },
  { id: 'skill', label: 'Carregando skill...' },
  { id: 'memory', label: 'Analisando roteiros anteriores...' },
  { id: 'research', label: 'Pesquisando...' },
  { id: 'structure', label: 'Estruturando...' },
  { id: 'writing', label: 'Escrevendo...' },
  { id: 'review', label: 'Revisando...' },
  { id: 'audit', label: 'Auditando...' },
  { id: 'saving', label: 'Salvando...' },
  { id: 'done', label: 'Concluído.' },
]

export interface AtlasRuntimeBuildInfo {
  version: string | null
  commit: string | null
  commitShort: string | null
  branch: string | null
  builtAt: string | null
  dirty: boolean
  isIsolatedBeta: boolean
  environmentKind?: import('./runtimeEnvironment').AtlasRuntimeEnvironmentKind
  isDevPilot?: boolean
  environmentBadgeLabel?: string | null
  environmentShortBadgeLabel?: string | null
  label: string
}

export const IPC = {
  projects: {
    list: 'projects:list',
    catalogCovers: 'projects:catalogCovers',
    catalogActivity: 'projects:catalogActivity',
    clipStates: 'projects:clipStates',
    get: 'projects:get',
    create: 'projects:create',
    update: 'projects:update',
    remove: 'projects:remove',
    removalItems: 'projects:removalItems',
    createFolder: 'projects:createFolder',
    linkFolder: 'projects:linkFolder',
    openFolder: 'projects:openFolder',
    productionGet: 'projects:productionGet',
    productionMutate: 'projects:productionMutate',
    productionImportArt: 'projects:productionImportArt',
    productionCreateFlow: 'projects:productionCreateFlow',
    releaseGet: 'projects:releaseGet',
    releaseTexts: 'projects:releaseTexts',
    releaseSelectTitle: 'projects:releaseSelectTitle',
    releaseGenres: 'projects:releaseGenres',
    releaseReferences: 'projects:releaseReferences',
    releaseArt: 'projects:releaseArt',
    releaseUseArt: 'projects:releaseUseArt',
    releaseNotifications: 'projects:releaseNotifications',
    releaseNotification: 'projects:releaseNotification',
  },
  channels: {
    list: 'channels:list',
    get: 'channels:get',
    create: 'channels:create',
    update: 'channels:update',
    remove: 'channels:remove',
    setAvatar: 'channels:setAvatar',
    linksGet: 'channels:linksGet',
    linksSave: 'channels:linksSave',
  },
  tasks: {
    list: 'tasks:list',
    get: 'tasks:get',
    create: 'tasks:create',
    update: 'tasks:update',
    setStatus: 'tasks:setStatus',
    remove: 'tasks:remove',
    pendingCount: 'tasks:pendingCount',
  },
  videos: {
    list: 'videos:list',
    count: 'videos:count',
    get: 'videos:get',
    create: 'videos:create',
    update: 'videos:update',
    remove: 'videos:remove',
    setThumbnail: 'videos:setThumbnail',
    analyzeTitle: 'videos:analyzeTitle',
  },
  quickPrompts: {
    list: 'quickPrompts:list',
    create: 'quickPrompts:create',
    update: 'quickPrompts:update',
    remove: 'quickPrompts:remove',
    listFavorites: 'quickPrompts:listFavorites',
    setFavorite: 'quickPrompts:setFavorite',
    listTabs: 'quickPrompts:listTabs',
    createTab: 'quickPrompts:createTab',
    updateTab: 'quickPrompts:updateTab',
    removeTab: 'quickPrompts:removeTab',
    listShared: 'quickPrompts:listShared',
    setPublic: 'quickPrompts:setPublic',
    copyShared: 'quickPrompts:copyShared',
  },
  lipSyncRefs: {
    list: 'lipSyncRefs:list',
    completedProjectIds: 'lipSyncRefs:completedProjectIds',
    create: 'lipSyncRefs:create',
    createMany: 'lipSyncRefs:createMany',
    update: 'lipSyncRefs:update',
    setAudio: 'lipSyncRefs:setAudio',
    remove: 'lipSyncRefs:remove',
    removeByProject: 'lipSyncRefs:removeByProject',
    archiveByProject: 'lipSyncRefs:archiveByProject',
    scanFolder: 'lipSyncRefs:scanFolder',
    getFlowProjectPromptDocument: 'lipSyncRefs:getFlowProjectPromptDocument',
    watchSceneImages: 'lipSyncRefs:watchSceneImages',
    sceneImagesChanged: 'lipSyncRefs:sceneImagesChanged',
  },
  comfy: {
    selectModelSyncFolder: 'comfy:selectModelSyncFolder',
    listModelSyncVolumes: 'comfy:listModelSyncVolumes',
    prepareModelSync: 'comfy:prepareModelSync',
    getModelSyncStatus: 'comfy:getModelSyncStatus',
    startModelSync: 'comfy:startModelSync',
    cancelModelSync: 'comfy:cancelModelSync',
    getConfig: 'comfy:getConfig',
    saveConfig: 'comfy:saveConfig',
    validateCredentials: 'comfy:validateCredentials',
    importWorkflow: 'comfy:importWorkflow',
    testConnection: 'comfy:testConnection',
    discoverUrl: 'comfy:discoverUrl',
    getRunpodStatus: 'comfy:getRunpodStatus',
    setupGlobalModelLibrary: 'comfy:setupGlobalModelLibrary',
    getCachedRunpodStatus: 'comfy:getCachedRunpodStatus',
    getRunpodGpuSelectionState: 'comfy:getRunpodGpuSelectionState',
    previewRunpodGpuSelection: 'comfy:previewRunpodGpuSelection',
    runpodGpuSelectionUpdated: 'comfy:runpodGpuSelectionUpdated',
    previewRunpodStart: 'comfy:previewRunpodStart',
    startRunpodPod: 'comfy:startRunpodPod',
    stopRunpodPod: 'comfy:stopRunpodPod',
    cleanupSupersededRunpodPods: 'comfy:cleanupSupersededRunpodPods',
    getRunpodLifecycle: 'comfy:getRunpodLifecycle',
    prepareComfyConnect: 'comfy:prepareComfyConnect',
    confirmComfyConnect: 'comfy:confirmComfyConnect',
    confirmComfyGpuRecovery: 'comfy:confirmComfyGpuRecovery',
    refreshComfyConnectStatus: 'comfy:refreshComfyConnectStatus',
    prepareLipsyncControlledTest: 'comfy:prepareLipsyncControlledTest',
    prepareGpuRecoveryValidation: 'comfy:prepareGpuRecoveryValidation',
    getLtxEnvironment: 'comfy:getLtxEnvironment',
    saveLtxEnvironment: 'comfy:saveLtxEnvironment',
    diagnoseLtxEnvironment: 'comfy:diagnoseLtxEnvironment',
    exportLtxWorkflow: 'comfy:exportLtxWorkflow',
    validateLtxPhase4: 'comfy:validateLtxPhase4',
    prepareLtxControlledValidation: 'comfy:prepareLtxControlledValidation',
    detectLtxEnvironment: 'comfy:detectLtxEnvironment',
    getSavedLtxDetection: 'comfy:getSavedLtxDetection',
    bootstrapLtxEnvironment: 'comfy:bootstrapLtxEnvironment',
    getRunpodS3Status: 'comfy:getRunpodS3Status',
    saveRunpodS3Credentials: 'comfy:saveRunpodS3Credentials',
    saveRunpodS3CredentialsAndBootstrap: 'comfy:saveRunpodS3CredentialsAndBootstrap',
    start: 'comfy:start',
    list: 'comfy:list',
    latest: 'comfy:latest',
    pause: 'comfy:pause',
    resume: 'comfy:resume',
    cancel: 'comfy:cancel',
    retryFailed: 'comfy:retryFailed',
  },
  prompts: {
    list: 'prompts:list',
    get: 'prompts:get',
    create: 'prompts:create',
    update: 'prompts:update',
    remove: 'prompts:remove',
  },
  antigravity: {
    status: 'antigravity:status',
    healthCheck: 'antigravity:healthCheck',
    loginStart: 'antigravity:loginStart',
    loginCancel: 'antigravity:loginCancel',
    loginConfirm: 'antigravity:loginConfirm',
    logout: 'antigravity:logout',
    authStateChanged: 'antigravity:authStateChanged',
    analyzeQuickPrompt: 'antigravity:analyzeQuickPrompt',
  },
  claude: {
    status: 'claude:status',
    healthCheck: 'claude:healthCheck',
    loginStart: 'claude:loginStart',
    loginCancel: 'claude:loginCancel',
    logout: 'claude:logout',
    saveApiKey: 'claude:saveApiKey',
    clearApiKey: 'claude:clearApiKey',
    setIntegrationMode: 'claude:setIntegrationMode',
    authStateChanged: 'claude:authStateChanged',
  },
  musicInbox: {
    snapshot: 'musicInbox:snapshot',
    markDone: 'musicInbox:markDone',
    dismiss: 'musicInbox:dismiss',
    openFolder: 'musicInbox:openFolder',
    changed: 'musicInbox:changed',
  },
  music: {
    list: 'music:list',
    get: 'music:get',
    import: 'music:import',
    update: 'music:update',
    remove: 'music:remove',
    preview: 'music:preview',
    previewUrl: 'music:previewUrl',
    export: 'music:export',
    exportAll: 'music:exportAll',
    chooseExportFolder: 'music:chooseExportFolder',
    adviseCuts: 'music:adviseCuts',
    aiAutoCut: 'music:aiAutoCut',
    analyzeIntelligence: 'music:analyzeIntelligence',
    cancelIntelligence: 'music:cancelIntelligence',
    getIntelligenceReport: 'music:getIntelligenceReport',
    getIntelligenceHistory: 'music:getIntelligenceHistory',
    restoreIntelligenceReport: 'music:restoreIntelligenceReport',
    mutateIntelligenceReport: 'music:mutateIntelligenceReport',
    environmentDiagnostics: 'music:environmentDiagnostics',
    intelligenceProgress: 'music:intelligenceProgress',
    transcribe: 'music:transcribe',
    activeTranscriptions: 'music:activeTranscriptions',
    transcribeChanged: 'music:transcribeChanged',
    exportSrt: 'music:exportSrt',
    importSrt: 'music:importSrt',
    exportCutsToLipSync: 'music:exportCutsToLipSync',
    saveCover: 'music:saveCover',
  },
  shorts: {
    list: 'shorts:list',
    get: 'shorts:get',
    import: 'shorts:import',
    createFromSourceVideo: 'shorts:createFromSourceVideo',
    analyze: 'shorts:analyze',
    getAnalysisPlan: 'shorts:getAnalysisPlan',
    updateClip: 'shorts:updateClip',
    removeClip: 'shorts:removeClip',
    regenerateCopy: 'shorts:regenerateCopy',
    publicationDraft: 'shorts:publicationDraft',
    schedulePublication: 'shorts:schedulePublication',
    updateSettings: 'shorts:updateSettings',
    setLogo: 'shorts:setLogo',
    clearLogo: 'shorts:clearLogo',
    export: 'shorts:export',
    remove: 'shorts:remove',
    mediaUrl: 'shorts:mediaUrl',
    thumbnailUrl: 'shorts:thumbnailUrl',
    relink: 'shorts:relink',
    openExportsFolder: 'shorts:openExportsFolder',
    progress: 'shorts:progress',
  },
  settings: {
    get: 'settings:get',
    update: 'settings:update',
    setProfilePhoto: 'settings:setProfilePhoto',
    clearProfilePhoto: 'settings:clearProfilePhoto',
  },
  finance: {
    get: 'finance:get',
    save: 'finance:save',
  },
  workspace: {
    capabilities: 'workspace:capabilities',
    getAiClipAccess: 'workspace:getAiClipAccess',
    unlockAiClip: 'workspace:unlockAiClip',
    lockAiClip: 'workspace:lockAiClip',
    aiClipAccessChanged: 'workspace:aiClipAccessChanged',
    getOwnerStationAccess: 'workspace:getOwnerStationAccess',
  },
  account: {
    getSession: 'account:getSession',
    signIn: 'account:signIn',
    signUp: 'account:signUp',
    signOut: 'account:signOut',
    updateProfile: 'account:updateProfile',
    changed: 'account:changed',
  },
  neural: {
    getSnapshot: 'neural:getSnapshot',
    getActionAccess: 'neural:getActionAccess',
    setActionAccess: 'neural:setActionAccess',
    listActionProjects: 'neural:listActionProjects',
    listActionClips: 'neural:listActionClips',
    proposeLockAction: 'neural:proposeLockAction',
    proposeEditorAction: 'neural:proposeEditorAction',
    proposeEditorPackage: 'neural:proposeEditorPackage',
    undoEditorAction: 'neural:undoEditorAction',
    getCapabilityCatalog: 'neural:getCapabilityCatalog',
    listProductionProjects: 'neural:listProductionProjects',
    getProductionWorkspace: 'neural:getProductionWorkspace',
    planRunPodBudget: 'neural:planRunPodBudget',
    proposeProductionAction: 'neural:proposeProductionAction',
    confirmProductionAction: 'neural:confirmProductionAction',
    reconcileProductionAction: 'neural:reconcileProductionAction',
    closeProductionAction: 'neural:closeProductionAction',
    getMission: 'neural:getMission',
    startMission: 'neural:startMission',
    endMission: 'neural:endMission',
    listUnresolvedActions: 'neural:listUnresolvedActions',
    checkAllUnresolvedActions: 'neural:checkAllUnresolvedActions',
    confirmLockAction: 'neural:confirmLockAction',
    listLockActions: 'neural:listLockActions',
    reconcileLockAction: 'neural:reconcileLockAction',
    setEnabled: 'neural:setEnabled',
    listLibrary: 'neural:listLibrary',
    createMemory: 'neural:createMemory',
    reviewMemory: 'neural:reviewMemory',
    setFeature: 'neural:setFeature',
    getGraph: 'neural:getGraph',
    getKnowledge: 'neural:getKnowledge',
    getWebResearch:'neural:getWebResearch',
    runWebResearch:'neural:runWebResearch',
    setWebBudget:'neural:setWebBudget',
    createWebCandidate:'neural:createWebCandidate',
    getVisionCatalog: 'neural:getVisionCatalog',
    inspectVideo:'neural:inspectVideo',
    exportMemory: 'neural:exportMemory',
    importMemory: 'neural:importMemory',
    getContinuity: 'neural:getContinuity',
    setContinuityEnabled: 'neural:setContinuityEnabled',
    prepareHandoff: 'neural:prepareHandoff',
    getChat: 'neural:getChat',
    sendChat: 'neural:sendChat',
    saveChatMemory: 'neural:saveChatMemory',
    clearChat: 'neural:clearChat',
    studyVisualReferences: 'neural:studyVisualReferences',
    saveCinematographyMemory: 'neural:saveCinematographyMemory',
    planMusicCinematography: 'neural:planMusicCinematography',
    recordDecisionFeedback: 'neural:recordDecisionFeedback',
    getCinematographyMetrics: 'neural:getCinematographyMetrics',
    exportObsidianMarkdown: 'neural:exportObsidianMarkdown',
    importObsidianMarkdown: 'neural:importObsidianMarkdown',
  },
  atlasPreview: {
    catalog: 'atlasPreview:catalog',
    create: 'atlasPreview:create',
    remove: 'atlasPreview:remove',
    get: 'atlasPreview:get',
    patch: 'atlasPreview:patch',
    importReference: 'atlasPreview:importReference',
    seedCuts: 'atlasPreview:seedCuts',
    guide: 'atlasPreview:guide',
    waveform: 'atlasPreview:waveform',
    generate: 'atlasPreview:generate',
    startAutomatic: 'atlasPreview:startAutomatic',
    pauseAutomatic: 'atlasPreview:pauseAutomatic',
    resumeAutomatic: 'atlasPreview:resumeAutomatic',
    finishAutomatic: 'atlasPreview:finishAutomatic',
    resetIdea: 'atlasPreview:resetIdea',
    regenerateReference: 'atlasPreview:regenerateReference',
    selectReferenceVersion: 'atlasPreview:selectReferenceVersion',
    importAutomaticReference: 'atlasPreview:importAutomaticReference',
    reconcileFlow: 'atlasPreview:reconcileFlow',
    videoGet: 'atlasPreview:videoGet',
    videoPrepare: 'atlasPreview:videoPrepare',
    videoControl: 'atlasPreview:videoControl',
    reviewImages: 'atlasPreview:reviewImages',
    chatGet: 'atlasPreview:chatGet',
    chatSend: 'atlasPreview:chatSend',
    chatClear: 'atlasPreview:chatClear',
    conceptGet: 'atlasPreview:conceptGet',
    conceptSave: 'atlasPreview:conceptSave',
    conceptAsk: 'atlasPreview:conceptAsk',
    voicesGet: 'atlasPreview:voicesGet',
    voicesListen: 'atlasPreview:voicesListen',
    voicesCancel: 'atlasPreview:voicesCancel',
    voicesSave: 'atlasPreview:voicesSave',
    voicesManual: 'atlasPreview:voicesManual',
    voicesTogether: 'atlasPreview:voicesTogether',
  },
  atlasPreviewShows: {
    list: 'atlasPreviewShows:list',
    create: 'atlasPreviewShows:create',
    get: 'atlasPreviewShows:get',
    reorder: 'atlasPreviewShows:reorder',
    start: 'atlasPreviewShows:start',
    pauseImages: 'atlasPreviewShows:pauseImages',
    resumeImages: 'atlasPreviewShows:resumeImages',
    applyVisual: 'atlasPreviewShows:applyVisual',
    startProof: 'atlasPreviewShows:startProof',
    approveProof: 'atlasPreviewShows:approveProof',
    startVideos: 'atlasPreviewShows:startVideos',
    pauseVideos: 'atlasPreviewShows:pauseVideos',
    acceptVideo: 'atlasPreviewShows:acceptVideo',
    assemble: 'atlasPreviewShows:assemble',
    remove: 'atlasPreviewShows:remove',
  },
  liveDirector: {
    getWorkspace: 'liveDirector:getWorkspace',
    savePlan: 'liveDirector:savePlan',
    proposeConcepts: 'liveDirector:proposeConcepts',
    generateDirection: 'liveDirector:generateDirection',
    refineScene: 'liveDirector:refineScene',
    sendToFlow: 'liveDirector:sendToFlow',
    syncFlowApproved: 'liveDirector:syncFlowApproved',
    prepareLipSyncQueue: 'liveDirector:prepareLipSyncQueue',
    prepareInstrumental: 'liveDirector:prepareInstrumental',
    exportDualAudios: 'liveDirector:exportDualAudios',
    analyzeMusic: 'liveDirector:analyzeMusic',
    importTrack: 'liveDirector:importTrack',
    getNeuralPanel: 'liveDirector:getNeuralPanel',
    saveNeuralRule: 'liveDirector:saveNeuralRule',
    reviewNeuralRule: 'liveDirector:reviewNeuralRule',
    deleteShow: 'liveDirector:deleteShow',
    assembleEditor: 'liveDirector:assembleEditor',
    listSceneTakes: 'liveDirector:listSceneTakes',
    selectSceneTake: 'liveDirector:selectSceneTake',
    generateSceneTakes: 'liveDirector:generateSceneTakes',
    listTasks: 'liveDirector:listTasks',
    taskEvent: 'liveDirector:taskEvent',
  },
  teamChat: {
    listMessages: 'teamChat:listMessages',
    listRooms: 'teamChat:listRooms',
    listDirectory: 'teamChat:listDirectory',
    listMembers: 'teamChat:listMembers',
    openDm: 'teamChat:openDm',
    createGroup: 'teamChat:createGroup',
    addGroupMembers: 'teamChat:addGroupMembers',
    hideForMe: 'teamChat:hideForMe',
    sendMessage: 'teamChat:sendMessage',
    listOnline: 'teamChat:listOnline',
    setActiveRoom: 'teamChat:setActiveRoom',
    setTyping: 'teamChat:setTyping',
    message: 'teamChat:message',
    typing: 'teamChat:typing',
    presence: 'teamChat:presence',
    peerOnline: 'teamChat:peerOnline',
    openChat: 'teamChat:openChat',
  },
  codex: {
    status: 'codex:status',
    connect: 'codex:connect',
    disconnect: 'codex:disconnect',
    accountRead: 'codex:accountRead',
    loginStart: 'codex:loginStart',
    loginCancel: 'codex:loginCancel',
    logout: 'codex:logout',
    healthCheck: 'codex:healthCheck',
    authStateChanged: 'codex:authStateChanged',
    loginUrl: 'codex:loginUrl',
    listModels: 'codex:listModels',
    onboardingDismissed: 'codex:onboardingDismissed',
    isOnboardingDismissed: 'codex:isOnboardingDismissed',
  },
  agents: {
    getCapabilities: 'agents:getCapabilities',
    refreshModels: 'agents:refreshModels',
    setDefaultModel: 'agents:setDefaultModel',
    setReasoningEffort: 'agents:setReasoningEffort',
    capabilitiesChanged: 'agents:capabilitiesChanged',
    listProviders: 'agents:listProviders',
  },
  chat: {
    listConversations: 'chat:listConversations',
    getConversation: 'chat:getConversation',
    createConversation: 'chat:createConversation',
    renameConversation: 'chat:renameConversation',
    setContext: 'chat:setContext',
    removeConversation: 'chat:removeConversation',
    sendMessage: 'chat:sendMessage',
    confirmActions: 'chat:confirmActions',
    agentStatus: 'chat:agentStatus',
    prepareAttachments: 'chat:prepareAttachments',
    progress: 'chat:progress',
  },
  dialog: {
    selectFolder: 'dialog:selectFolder',
    selectImage: 'dialog:selectImage',
    selectImages: 'dialog:selectImages',
    selectAudio: 'dialog:selectAudio',
    selectTextDocument: 'dialog:selectTextDocument',
    readImageDataUrl: 'dialog:readImageDataUrl',
    selectFiles: 'dialog:selectFiles',
    selectExecutable: 'dialog:selectExecutable',
  },
  system: {
    copyText: 'system:copyText',
    readText: 'system:readText',
    openPath: 'system:openPath',
    getDatabaseBackupStatus: 'system:getDatabaseBackupStatus',
    createDatabaseBackup: 'system:createDatabaseBackup',
    getBuildInfo: 'system:getBuildInfo',
    listProcesses: 'system:listProcesses',
    cancelProcess: 'system:cancelProcess',
    clearProcessHistory: 'system:clearProcessHistory',
    processesUpdated: 'system:processesUpdated',
  },
  ideas: {
    list: 'ideas:list',
    add: 'ideas:add',
    update: 'ideas:update',
    remove: 'ideas:remove',
  },
  updates: {
    status: 'updates:status',
    check: 'updates:check',
    download: 'updates:download',
    install: 'updates:install',
    changed: 'updates:changed',
  },
  editor: {
    watermarkFolder: 'editor:watermarkFolder',
    chooseWatermarkFolder: 'editor:chooseWatermarkFolder',
    randomWatermark: 'editor:randomWatermark',
    list: 'editor:list',
    get: 'editor:get',
    create: 'editor:create',
    update: 'editor:update',
    remove: 'editor:remove',
    listAssets: 'editor:listAssets',
    importFiles: 'editor:importFiles',
    addFiles: 'editor:addFiles',
    removeAsset: 'editor:removeAsset',
    setAssetOrigin: 'editor:setAssetOrigin',
    waveform: 'editor:waveform',
    musicGrid: 'editor:musicGrid',
    transcribeAsset: 'editor:transcribeAsset',
    listLipsync: 'editor:listLipsync',
    alignToMusic: 'editor:alignToMusic',
    export: 'editor:export',
    exportClips: 'editor:exportClips',
    makeShort: 'editor:makeShort',
    directShorts: 'editor:directShorts',
    songLanguage: 'editor:songLanguage',
    approveShort: 'editor:approveShort',
    discardShort: 'editor:discardShort',
    ensurePublicationProject: 'editor:ensurePublicationProject',
    restoreAiOriginal: 'editor:restoreAiOriginal',
    upgradeFramesToVideos: 'editor:upgradeFramesToVideos',
    runAiDirector: 'editor:runAiDirector',
    runOpenCreativeDirector: 'editor:runOpenCreativeDirector',
    startOpenCreativeDirectorSession: 'editor:startOpenCreativeDirectorSession',
    getSupervisedDirectorSession: 'editor:getSupervisedDirectorSession',
    listActiveDirectorSessions: 'editor:listActiveDirectorSessions',
    pauseDirectorSession: 'editor:pauseDirectorSession',
    resumeDirectorSession: 'editor:resumeDirectorSession',
    cancelDirectorSession: 'editor:cancelDirectorSession',
    getCreativeToolkit: 'editor:getCreativeToolkit',
    getCreativeSession: 'editor:getCreativeSession',
    getCinematicExpansionSession: 'editor:getCinematicExpansionSession',
    getAtlasFlowPlan: 'editor:getAtlasFlowPlan',
    controlCinematicExpansion: 'editor:controlCinematicExpansion',
    getCreativeFreedom: 'editor:getCreativeFreedom',
    updateCreativeFreedom: 'editor:updateCreativeFreedom',
    assetChanged: 'editor:assetChanged',
    exportProgress: 'editor:exportProgress',
    projectChanged: 'editor:projectChanged',
    directorSessionChanged: 'editor:directorSessionChanged',
    getEditorConversation: 'editor:getEditorConversation',
    clearEditorConversation: 'editor:clearEditorConversation',
    generateVisualsFromChat: 'editor:generateVisualsFromChat',
    createCreativeExtension: 'editor:createCreativeExtension',
    reviewTimelineFromChat: 'editor:reviewTimelineFromChat',
    sendChatMessage: 'editor:sendChatMessage',
    // Etapa 8B: envio com Optimistic UI (ack imediato + eventos de ciclo de vida + cancelamento)
    startChatTurn: 'editor:startChatTurn',
    cancelChatTurn: 'editor:cancelChatTurn',
    getActiveChatTurn: 'editor:getActiveChatTurn',
    chatTurnEvent: 'editor:chatTurnEvent',
  },
  flowStudio: {
    getStatus: 'flowStudio:getStatus',
    regenerateToken: 'flowStudio:regenerateToken',
    setActiveProject: 'flowStudio:setActiveProject',
    getSnapshot: 'flowStudio:getSnapshot',
    updateQueueOptions: 'flowStudio:updateQueueOptions',
    upsertTag: 'flowStudio:upsertTag',
    removeTag: 'flowStudio:removeTag',
    setTagOnAllScenes: 'flowStudio:setTagOnAllScenes',
    copyTagsFromProject: 'flowStudio:copyTagsFromProject',
    syncFolder: 'flowStudio:syncFolder',
    setFolderAutoApproval: 'flowStudio:setFolderAutoApproval',
    importPrompts: 'flowStudio:importPrompts',
    updateScene: 'flowStudio:updateScene',
    resetStatuses: 'flowStudio:resetStatuses',
    clearScenes: 'flowStudio:clearScenes',
    sendCommand: 'flowStudio:sendCommand',
    openExtensionFolder: 'flowStudio:openExtensionFolder',
    statusChanged: 'flowStudio:statusChanged',
    snapshotChanged: 'flowStudio:snapshotChanged',
    downloadIngested: 'flowStudio:downloadIngested',
  },
  flowVideo: {
    getMusicPlan: 'flowVideo:getMusicPlan',
    analyzeMusic: 'flowVideo:analyzeMusic',
    exportMusicCuts: 'flowVideo:exportMusicCuts',
    getWorkspace: 'flowVideo:getWorkspace',
    getCapabilities: 'flowVideo:getCapabilities',
    getProviderConfig: 'flowVideo:getProviderConfig',
    updateProviderConfig: 'flowVideo:updateProviderConfig',
    startFlowPilot: 'flowVideo:startFlowPilot',
    stopFlowPilot: 'flowVideo:stopFlowPilot',
    openFlowLogin: 'flowVideo:openFlowLogin',
    runDoctor: 'flowVideo:runDoctor',
    runSelftest: 'flowVideo:runSelftest',
    listFlowProjects: 'flowVideo:listFlowProjects',
    getCredits: 'flowVideo:getCredits',
    listProjectMedia: 'flowVideo:listProjectMedia',
    downloadExistingMedia: 'flowVideo:downloadExistingMedia',
    updateImageMeta: 'flowVideo:updateImageMeta',
    syncImages: 'flowVideo:syncImages',
    importReferenceFolder: 'flowVideo:importReferenceFolder',
    registerGeneratedReference: 'flowVideo:registerGeneratedReference',
    createBatch: 'flowVideo:createBatch',
    updateBatch: 'flowVideo:updateBatch',
    importScenes: 'flowVideo:importScenes',
    addScene: 'flowVideo:addScene',
    updateScene: 'flowVideo:updateScene',
    duplicateScene: 'flowVideo:duplicateScene',
    reorderScenes: 'flowVideo:reorderScenes',
    removeScenes: 'flowVideo:removeScenes',
    startBatch: 'flowVideo:startBatch',
    pauseBatch: 'flowVideo:pauseBatch',
    resumeBatch: 'flowVideo:resumeBatch',
    cancelPendingOrActive: 'flowVideo:cancelPendingOrActive',
    retryFailed: 'flowVideo:retryFailed',
    regenerateScene: 'flowVideo:regenerateScene',
    approveSceneImage: 'flowVideo:approveSceneImage',
    rejectSceneImage: 'flowVideo:rejectSceneImage',
    selectSceneVideoVersion: 'flowVideo:selectSceneVideoVersion',
    confirmReconciliation: 'flowVideo:confirmReconciliation',
    getDownloadOptions: 'flowVideo:getDownloadOptions',
    downloadProjectAssets: 'flowVideo:downloadProjectAssets',
    enqueueProjectDownloads: 'flowVideo:enqueueProjectDownloads',
    listDownloadTasks: 'flowVideo:listDownloadTasks',
    exportAsset: 'flowVideo:exportAsset',
    exportBatch: 'flowVideo:exportBatch',
    listProjectSummaries: 'flowVideo:listProjectSummaries',
    getDefaultProjectRoot: 'flowVideo:getDefaultProjectRoot',
    createFlowProject: 'flowVideo:createFlowProject',
    duplicateFlowProject: 'flowVideo:duplicateFlowProject',
    softDeleteScene: 'flowVideo:softDeleteScene',
    restoreScene: 'flowVideo:restoreScene',
    purgeScene: 'flowVideo:purgeScene',
    softDeleteAsset: 'flowVideo:softDeleteAsset',
    restoreAsset: 'flowVideo:restoreAsset',
    purgeAsset: 'flowVideo:purgeAsset',
    workspaceChanged: 'flowVideo:workspaceChanged',
  },
  aiStudio: {
    listHub: 'aiStudio:listHub',
    createRun: 'aiStudio:createRun',
    validateDestinationFolder: 'aiStudio:validateDestinationFolder',
    getWorkspace: 'aiStudio:getWorkspace',
    syncWorkspace: 'aiStudio:syncWorkspace',
    runMusicAnalysis: 'aiStudio:runMusicAnalysis',
    confirmMusicStructure: 'aiStudio:confirmMusicStructure',
    generateCreativeConcepts: 'aiStudio:generateCreativeConcepts',
    updateCaptionCue: 'aiStudio:updateCaptionCue',
    exportCaptions: 'aiStudio:exportCaptions',
    approveConcept: 'aiStudio:approveConcept',
    generateCoverageMap: 'aiStudio:generateCoverageMap',
    updateCoverageMap: 'aiStudio:updateCoverageMap',
    runArtDirection: 'aiStudio:runArtDirection',
    updateVisualBible: 'aiStudio:updateVisualBible',
    planStoryboard: 'aiStudio:planStoryboard',
    updateReferencePrompt: 'aiStudio:updateReferencePrompt',
    startReferenceBatch: 'aiStudio:startReferenceBatch',
    pauseReferenceBatch: 'aiStudio:pauseReferenceBatch',
    resumeReferenceBatch: 'aiStudio:resumeReferenceBatch',
    cancelReferenceBatch: 'aiStudio:cancelReferenceBatch',
    startSceneFrameBatch: 'aiStudio:startSceneFrameBatch',
    pauseSceneFrameBatch: 'aiStudio:pauseSceneFrameBatch',
    resumeSceneFrameBatch: 'aiStudio:resumeSceneFrameBatch',
    cancelSceneFrameBatch: 'aiStudio:cancelSceneFrameBatch',
    approveAndLockReference: 'aiStudio:approveAndLockReference',
    restoreReferenceVersion: 'aiStudio:restoreReferenceVersion',
    rejectReference: 'aiStudio:rejectReference',
    importManualReference: 'aiStudio:importManualReference',
    updateScenePrompt: 'aiStudio:updateScenePrompt',
    validateRunPrompts: 'aiStudio:validateRunPrompts',
    importManualSceneAsset: 'aiStudio:importManualSceneAsset',
    surgicalEditSceneFrame: 'aiStudio:surgicalEditSceneFrame',
    getManualFlowKit: 'aiStudio:getManualFlowKit',
    exportManualFlowKit: 'aiStudio:exportManualFlowKit',
    reviewSceneAsset: 'aiStudio:reviewSceneAsset',
    listSceneAssetVersions: 'aiStudio:listSceneAssetVersions',
    selectSceneAssetVersion: 'aiStudio:selectSceneAssetVersion',
    previewLocalizedInvalidation: 'aiStudio:previewLocalizedInvalidation',
    enqueueGeneration: 'aiStudio:enqueueGeneration',
    enqueueLipsyncBatch: 'aiStudio:enqueueLipsyncBatch',
    preparePerformanceBatch: 'aiStudio:preparePerformanceBatch',
    enqueueAllPerformances: 'aiStudio:enqueueAllPerformances',
    ensurePersistentLtx25Volume: 'aiStudio:ensurePersistentLtx25Volume',
    pauseRun: 'aiStudio:pauseRun',
    resumeRun: 'aiStudio:resumeRun',
    finalizeRun: 'aiStudio:finalizeRun',
    reopenRun: 'aiStudio:reopenRun',
    cancelPendingJobs: 'aiStudio:cancelPendingJobs',
    deleteRun: 'aiStudio:deleteRun',
    getFactoryStatus: 'aiStudio:getFactoryStatus',
    getStorageOverview: 'aiStudio:getStorageOverview',
    getOperationalDiagnostics: 'aiStudio:getOperationalDiagnostics',
    setComfyQueuePriority: 'aiStudio:setComfyQueuePriority',
    cancelComfyQueueItem: 'aiStudio:cancelComfyQueueItem',
    reconcileExternalJob: 'aiStudio:reconcileExternalJob',
    assembleNativeTimeline: 'aiStudio:assembleNativeTimeline',
    restoreAiOriginalTimeline: 'aiStudio:restoreAiOriginalTimeline',
    exportLocalPreview: 'aiStudio:exportLocalPreview',
    getProductionFinalReport: 'aiStudio:getProductionFinalReport',
    getProductionCostEstimate: 'aiStudio:getProductionCostEstimate',
    authorizeProductionBudget: 'aiStudio:authorizeProductionBudget',
    checkProvidersHealth: 'aiStudio:checkProvidersHealth',
    listFlowImageModels: 'aiStudio:listFlowImageModels',
    getFlowAccountCapabilities: 'aiStudio:getFlowAccountCapabilities',
    updateRunSettings: 'aiStudio:updateRunSettings',
    reviewMemory: 'aiStudio:reviewMemory',
    listArtistIdentities: 'aiStudio:listArtistIdentities',
    getArtistIdentity: 'aiStudio:getArtistIdentity',
    saveArtistIdentity: 'aiStudio:saveArtistIdentity',
    uploadArtistIdentityImage: 'aiStudio:uploadArtistIdentityImage',
    interpretArtistSheet: 'aiStudio:interpretArtistSheet',
    saveManualSheetCrop: 'aiStudio:saveManualSheetCrop',
    removeExtractedSheetCrop: 'aiStudio:removeExtractedSheetCrop',
    removeArtistReferenceImage: 'aiStudio:removeArtistReferenceImage',
    reviewArtistMemory: 'aiStudio:reviewArtistMemory',
    runUpdated: 'aiStudio:runUpdated',
    asyncJobUpdated: 'aiStudio:asyncJobUpdated',
    flowAccountCapabilitiesUpdated: 'aiStudio:flowAccountCapabilitiesUpdated',
    productionNotification: 'aiStudio:productionNotification',
  },
  creativeRuntime: {
    getSnapshot: 'creativeRuntime:getSnapshot',
    prepareDependency: 'creativeRuntime:prepareDependency',
    listJobs: 'creativeRuntime:listJobs',
    cancelJob: 'creativeRuntime:cancelJob',
    getMcpStatus: 'creativeRuntime:getMcpStatus',
    listReusableRecipes: 'creativeRuntime:listReusableRecipes',
    listRemotionCompositions: 'creativeRuntime:listRemotionCompositions',
    getRemotionComposition: 'creativeRuntime:getRemotionComposition',
    renderRemotionComposition: 'creativeRuntime:renderRemotionComposition',
    deleteRemotionComposition: 'creativeRuntime:deleteRemotionComposition',
  },
  stockMedia: {
    getSnapshot: 'stockMedia:getSnapshot',
    saveApiKey: 'stockMedia:saveApiKey',
    clearApiKey: 'stockMedia:clearApiKey',
    testConnection: 'stockMedia:testConnection',
    setWikimediaEnabled: 'stockMedia:setWikimediaEnabled',
    addPersonalLibrary: 'stockMedia:addPersonalLibrary',
    removePersonalLibrary: 'stockMedia:removePersonalLibrary',
    search: 'stockMedia:search',
  },
  aiModels: {
    getSnapshot: 'aiModels:getSnapshot',
    setEnabled: 'aiModels:setEnabled',
    setAutoRotate: 'aiModels:setAutoRotate',
    saveKey: 'aiModels:saveKey',
    clearKey: 'aiModels:clearKey',
    testProvider: 'aiModels:testProvider',
    listUsage: 'aiModels:listUsage',
    syncCatalog: 'aiModels:syncCatalog',
  },
  localEnv: {
    getStatus: 'localEnv:getStatus',
    installAudio: 'localEnv:installAudio',
    cancelInstall: 'localEnv:cancelInstall',
    progress: 'localEnv:progress',
  },
  voice: {
    transcribe: 'voice:transcribe',
    status: 'voice:status',
    deleteClip: 'voice:deleteClip',
    speak: 'voice:speak',
  },
  compilations: {
    getWorkspace: 'compilations:getWorkspace',
    previewSelection: 'compilations:previewSelection',
    create: 'compilations:create',
    update: 'compilations:update',
    remove: 'compilations:remove',
    generateTexts: 'compilations:generateTexts',
    generateThumbs: 'compilations:generateThumbs',
    applyThumb: 'compilations:applyThumb',
    pickImage: 'compilations:pickImage',
    buildEditorProject: 'compilations:buildEditorProject',
    scheduleInCalendar: 'compilations:scheduleInCalendar',
  },
} as const
