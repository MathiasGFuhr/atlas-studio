import { normalizeChannelLinks, type ChannelLink, type ReleaseArtRequest, type ReleaseTextsRequest, type ReleaseUseResult, type ReleaseView } from '../src/shared/releasePackage'
import { emptyProductionCenter, nextArtworkSelection, removeProductionArtwork, normalizeProductionConversationUrl, detectProductionProvider, type ProductionCenterSnapshot, type ProductionCenterAction, type ProductionCenterData, type ProductionArtworkKind } from '../src/shared/productionCenter'
import { AI_PROVIDERS, type AiModelsSnapshot, type AiProviderId, type AiTestResult, type AiUsageEntry } from '../src/shared/aiModels/contracts'
import type {
  AdjustScriptRequest,
  AppSettings,
  CodexStatus,
  AnalyzeTitleRequest,
  AnalyzeTitleResult,
  AnalyzeQuickPromptRequest,
  AnalyzeQuickPromptResult,
  AntigravityStatus,
  Channel,
  ChannelPrompt,
  ChannelVideo,
  ChannelVideoWriteInput,
  DiscoveredSkill,
  GenerateScriptRequest,
  GenerationProgressEvent,
  GenerationResult,
  GenerationStep,
  Niche,
  Project,
  ProjectType,
  ProjectRemovalItem,
  RemoveProjectOptions,
  ScriptRecord,
  ScriptVersion,
  SkillRescanResult,
  SkillValidationResult,
  AtlasTask,
  TaskStatus,
  TaskWriteInput,
  VideoListFilters,
} from '../src/shared/types'
import { MUSIC_PROJECT_HAS_PUBLICATION_ERROR } from '../src/shared/types'
import type { MusicTrack } from '../src/shared/musicAnalysis'
import { flowSurfaceScenes, flowSceneMatchesSurface, type FlowSceneSurface } from '../src/shared/flowVideo'
import { adviseCutsLocally, type MusicAdviseRequest } from '../src/shared/audio/audioCutAdvisor'
import { buildMusicCutResult, type MusicAiCutRequest } from '../src/shared/audio/aiCutPlan'
import type { ShortsAnalyzeInput, ShortsJob, ShortsProgressEvent, ShortsPublicationInput, ShortsPublicationDraft } from '../src/shared/shorts'
import { TEXT_ONLY_CAPABILITIES } from '../src/shared/agents/capabilities'
import type { ShortsImportResult } from '../src/shared/shortsProjectIdentity'
import type {
  CustomPrompt,
  CustomPromptTab,
  SharedPrompt,
  SharedPromptCatalogSnapshot,
} from '../src/shared/quickPrompts/types'
import { nextSharedCopyName } from '../src/shared/quickPrompts/sharedCopyName'
import type {
  ChatAgentStatusSnapshot,
  ChatAttachment,
  ChatConversation,
  ChatConversationDetail,
  ChatProgressEvent,
  ChatSendMessageRequest,
  ChatSendMessageResult,
} from '../src/shared/chat/types'
import { CHAT_DOCK_DEFAULT_HEIGHT, CHAT_DOCK_DEFAULT_WIDTH } from '../src/shared/chat/chatDockSize'
import { DEFAULT_WORLD_CLOCKS } from '../src/shared/worldClocks'
import { GENERATION_STEPS } from '../src/shared/types'
import {
  detectContentAreaPresence,
  preferenceFromSettings,
  resolveWorkspaceCapabilities,
} from '../src/shared/workspaceCapabilities'
import type { AgentModelSnapshot, AgentModelsBundle, AgentProviderId } from '../src/shared/agents/types'
import type {
  AtlasAccount,
  AtlasAuthInput,
  AtlasSession,
  TeamChatCreateGroupInput,
  TeamChatMember,
  TeamChatMessage,
  TeamChatPeer,
  TeamChatRoom,
  TeamChatSendInput,
} from '../src/shared/account'
import type {
  LipSyncRef,
  LipSyncRefCreateInput,
  LipSyncRefListFilters,
  LipSyncRefUpdateInput,
  LipSyncSubject,
} from '../src/shared/lipSyncRefs'
import {
  DEFAULT_COMFY_CONFIG,
  normalizeComfyConfig,
  type ComfyConfig,
  type ComfyConfigPatch,
} from '../src/shared/comfy'
import {
  DEFAULT_RUNPOD_SELECTION_STRATEGY,
  RUNPOD_ABSOLUTE_MAX_USD_PER_HOUR,
  type RunpodGpuSelectionLiveState,
} from '../src/shared/runpodGpuSelection'

/**
 * Mock API para preview no navegador (sem Electron).
 * Retorna listas vazias — dados reais vêm exclusivamente do SQLite via IPC.
 */

let mockAiModelsEnabled = false
let mockAiModelsAutoRotate = true
function mockAiModels(): AiModelsSnapshot {
  return {
    enabled: mockAiModelsEnabled,
    autoRotate: mockAiModelsAutoRotate,
    encryptionAvailable: true,
    providers: Object.values(AI_PROVIDERS).map((spec) => ({
      id: spec.id, name: spec.name, status: 'no_key', keyHint: null, usedToday: 0, dailyLimit: 50, pausedUntil: null,
      allowedClasses: [...spec.allowedClasses], keyUrl: spec.keyUrl, privacyUrl: spec.privacyUrl,
      privacyNote: spec.privacyNote, keyHelp: spec.keyHelp,
    })),
    catalog: { version: null, syncedAt: null },
  }
}
const projects: Project[] = []
const niches: Niche[] = []
const channels: Channel[] = []
const mockChannelLinks = new Map<string, ChannelLink[]>()
const videos: ChannelVideo[] = []
const prompts: ChannelPrompt[] = []
const quickPrompts: CustomPrompt[] = []
const quickPromptTabs: CustomPromptTab[] = []
const sharedPrompts: SharedPrompt[] = []
const MOCK_SHARED_AUTHOR_ID = 'mock-author'
const mockAccount: AtlasAccount = {
  id: MOCK_SHARED_AUTHOR_ID,
  email: 'preview@atlas.local',
  name: 'Preview',
}
let mockSession: AtlasSession = { user: mockAccount }
const mockPeer: TeamChatPeer = {
  id: 'mock-peer',
  email: 'colega@atlas.local',
  name: 'Colega',
}
const teamRooms: TeamChatRoom[] = []
const teamMembers = new Map<string, TeamChatMember[]>()
const teamMessages: TeamChatMessage[] = []
const teamRoomsHiddenForMe = new Set<string>()
const teamRoomsClearedBefore = new Map<string, string>()
const lipSyncRefs: LipSyncRef[] = []
const teamChatListeners = {
  message: new Set<(message: TeamChatMessage) => void>(),
  presence: new Set<(peers: TeamChatPeer[]) => void>(),
}

function upsertMockRoom(room: TeamChatRoom) {
  const index = teamRooms.findIndex((item) => item.id === room.id)
  if (index >= 0) teamRooms[index] = room
  else teamRooms.unshift(room)
}
const quickPromptFavorites = new Set<string>()
const scripts: ScriptRecord[] = []
const musicTracks: MusicTrack[] = []
const tasks: AtlasTask[] = []

function resolveRelated(
  relatedType?: AtlasTask['relatedType'],
  relatedId?: string | null,
): Pick<AtlasTask, 'relatedType' | 'relatedId'> {
  const type = relatedType ?? null
  const id = relatedId?.trim() || null
  if (!type || !id) return { relatedType: null, relatedId: null }
  return { relatedType: type, relatedId: id }
}

function withRelatedName(task: AtlasTask): AtlasTask {
  if (!task.relatedType || !task.relatedId) return { ...task, relatedName: null }
  if (task.relatedType === 'channel') {
    return {
      ...task,
      relatedName: channels.find((c) => c.id === task.relatedId)?.name ?? null,
    }
  }
  return {
    ...task,
    relatedName: projects.find((p) => p.id === task.relatedId)?.name ?? null,
  }
}

const settings: AppSettings = {
  accountName: '',
  accountRole: '',
  accountEmail: '',
  accountPhotoPath: '',
  workspacePath: '',
  projectsRoot: '',
  skillsPath: '',
  skillLibraryRoot: '',
  scriptsPath: '',
  defaultLanguage: 'Português',
  defaultNicheId: null,
  defaultOutputStyle: 'profissional',
  defaultDuration: '15',
  finalAuditEnabled: true,
  codexModel: '',
  defaultCodexModel: '',
  defaultCodexEffort: '',
  defaultAntigravityModel: '',
  defaultAntigravityEffort: '',
  allowExternalVideoAnalysis: false,
  autoApproval: false,
  backupEnabled: true,
  autoCheckUpdates: true,
  codexBinaryPath: '',
  antigravityBinaryPath: '',
  codexOnboardingDismissed: true,
  productTourCompleted: false,
  seenProductTours: [],
  notificationReadKeys: [],
  contentAreasAutoDetect: true,
  contentAreasHistoryEnabled: true,
  contentAreasMusicEnabled: true,
  chatPanelWidth: CHAT_DOCK_DEFAULT_WIDTH,
  chatPanelHeight: CHAT_DOCK_DEFAULT_HEIGHT,
  chatFabHidden: false,
  chatFabX: null,
  chatFabY: null,
  musicExportFolder: '',
  worldClocks: DEFAULT_WORLD_CLOCKS.map((clock) => ({ ...clock })),
  motionFavoriteIds: [],
  motionSavedPresets: [],
}

function emptyPublicationFields(): Pick<
  Project,
  | 'scheduledVideoId'
  | 'scheduledVideoChannelId'
  | 'scheduledDate'
  | 'scheduledVideoStatus'
  | 'scheduledVideoTitle'
  | 'scheduledVideoDescription'
  | 'scheduledVideoThumbnailDataUrl'
  | 'scheduledVideoChannelName'
> {
  return {
    scheduledVideoId: null,
    scheduledVideoChannelId: null,
    scheduledDate: null,
    scheduledVideoStatus: null,
    scheduledVideoTitle: null,
    scheduledVideoDescription: null,
    scheduledVideoThumbnailDataUrl: null,
    scheduledVideoChannelName: null,
  }
}

function applyVideoPublication(project: Project, video: ChannelVideo): Project {
  const channel = channels.find((item) => item.id === video.channelId)
  return {
    ...project,
    scheduledVideoId: video.id,
    scheduledVideoChannelId: video.channelId,
    scheduledDate: video.scheduledDate,
    scheduledVideoStatus: video.status,
    scheduledVideoTitle: video.title,
    scheduledVideoDescription: video.description ?? '',
    scheduledVideoThumbnailDataUrl: video.thumbnailDataUrl ?? null,
    scheduledVideoChannelName: channel?.name ?? project.channelName ?? null,
  }
}

function syncProjectPublication(video: ChannelVideo) {
  if (!video.projectId) return
  const idx = projects.findIndex((project) => project.id === video.projectId)
  if (idx < 0) return
  projects[idx] = applyVideoPublication(projects[idx], video)
}

function clearProjectPublication(projectId: string | null) {
  if (!projectId) return
  const idx = projects.findIndex((project) => project.id === projectId)
  if (idx < 0) return
  projects[idx] = { ...projects[idx], ...emptyPublicationFields() }
}

function emptyAgentSnapshot(provider: AgentProviderId): AgentModelSnapshot {
  return {
    provider,
    version: null,
    models: [],
    currentModel: null,
    currentReasoningEffort: null,
    reasoningEfforts: [],
    supportsReasoningEffort: false,
    configuredModelMissing: false,
    officialFallback: null,
    officialFallbackMessage: null,
    error: null,
    source: 'none',
    discoveredAt: new Date().toISOString(),
    fromCache: false,
  }
}

const emptyAgentBundle: AgentModelsBundle = {
  codex: emptyAgentSnapshot('codex'),
  antigravity: emptyAgentSnapshot('antigravity'),
  claude: emptyAgentSnapshot('claude'),
}

let progressListener: ((event: GenerationProgressEvent) => void) | null = null

let mockComfyConfig: ComfyConfig = normalizeComfyConfig(DEFAULT_COMFY_CONFIG)

const mockProductions = new Map<string, ProductionCenterData>()
function mockProductionSnapshot(id: string): ProductionCenterSnapshot {
  const state = mockProductions.get(id) ?? emptyProductionCenter()
  const flow = projects.find(p => p.id === state.flowProjectId)
  return { projectId:id, data:{...state,artworks:state.artworks.map(a=>({...a,exists:true,previewUrl:null}))},
    flow:flow ? {id:flow.id,name:flow.name,total:0,images:0,videos:0,completed:0,active:0,failed:0,waitingApproval:0,paused:false}:null,
    flowCandidates:projects.filter(p=>p.workspace==='flow').map(p=>({id:p.id,name:p.name,channelName:p.channelName??null,folder:p.projectFolderPath,compatible:true})),
    editors:[],conversations:[],lipsyncCount:0 }
}
function mockProductionMutate(id:string, action:ProductionCenterAction):ProductionCenterSnapshot {
  let data=mockProductions.get(id)??emptyProductionCenter()
  switch(action.kind){
    case 'link_flow': data={...data,flowProjectId:action.flowProjectId};break
    case 'choose_editor':data={...data,editorProjectId:action.editorProjectId};break
    case 'add_conversation': {
      const url=normalizeProductionConversationUrl(action.url)
      if(data.conversationLinks.some(c=>c.url===url))throw new Error('Esta conversa já está vinculada.')
      data={...data,conversationLinks:[...data.conversationLinks,{id:crypto.randomUUID(),name:action.name,url,provider:action.provider||detectProductionProvider(url),createdAt:new Date().toISOString()}]};break
    }
    case 'remove_conversation':data={...data,conversationLinks:data.conversationLinks.filter(c=>c.id!==action.id)};break
    case 'select_artwork':data=nextArtworkSelection(data,action.id);break
    case 'remove_artwork':data=removeProductionArtwork(data,action.id);break
    case 'save_publication':data={...data,publication:action.publication};break
  }
  mockProductions.set(id,data);return mockProductionSnapshot(id)
}
export const mockApi = {
  atlasPreview: {
    catalog: async () => ({ sources: [], previews: [] }),
    create: async () => { throw new Error('Atlas Preview requer o aplicativo desktop.') },
    get: async () => { throw new Error('Atlas Preview requer o aplicativo desktop.') },
    resetIdea: async () => { throw new Error('Atlas Preview requer o aplicativo desktop.') },
    regenerateReference: async () => { throw new Error('Atlas Preview requer o aplicativo desktop.') },
    selectReferenceVersion: async () => { throw new Error('Atlas Preview requer o aplicativo desktop.') },
    importAutomaticReference: async () => null,
    reconcileFlow: async () => { throw new Error('Atlas Preview requer o aplicativo desktop.') },
    videoGet: async () => null,
    videoPrepare: async () => { throw new Error('Atlas Preview requer o aplicativo desktop.') },
    videoControl: async () => { throw new Error('Atlas Preview requer o aplicativo desktop.') },
    chatGet: async () => ({ previewId: '', providers: [], messages: [] }),
    chatSend: async () => { throw new Error('Atlas Preview requer o aplicativo desktop.') },
    chatClear: async () => ({ previewId: '', providers: [], messages: [] }),
    conceptGet: async (id: string) => ({ previewId: id, config: null, idea: null, ideaConfig: null, previous: null, messages: [], provider: null, basis: [], stage: null, error: null }),
    conceptSave: async () => undefined,
    conceptAsk: async () => { throw new Error('Atlas Preview requer o aplicativo desktop.') },
    voicesGet: async (id: string) => ({ previewId: id, secondaryChannelId: null, status: 'idle', source: null, pitchChecked: false, turns: [], error: null }),
    voicesListen: async () => { throw new Error('Atlas Preview requer o aplicativo desktop.') },
    voicesCancel: async () => { throw new Error('Atlas Preview requer o aplicativo desktop.') },
    voicesSave: async () => { throw new Error('Atlas Preview requer o aplicativo desktop.') },
    voicesManual: async () => { throw new Error('Atlas Preview requer o aplicativo desktop.') },
    voicesTogether: async () => { throw new Error('Atlas Preview requer o aplicativo desktop.') },
  },
  projects: {
    clipStates:async()=>({}),
    productionGet:async(id:string,_syncNamedArtworks=false)=>mockProductionSnapshot(id),
    productionMutate:async(id:string,action:ProductionCenterAction)=>mockProductionMutate(id,action),
    productionImportArt:async(_id:string,_kind:ProductionArtworkKind,_paths:string[]):Promise<ProductionCenterSnapshot>=>{throw new Error('Importação de arquivos disponível no aplicativo desktop.')},
    releaseGet:async(id:string):Promise<ReleaseView>=>{
      const project=projects.find(p=>p.id===id)
      return {projectId:id,songName:project?.name??'',artistName:project?.channelName??'',hasLyrics:Boolean(project?.songLyrics),profile:null,genres:[],lyricsSource:null,learning:{approved:[],rejected:[],results:[],resultsNote:null},stage:null,stageKind:null,research:null,texts:null,links:mockChannelLinks.get(project?.channelId??'')??[],references:[],thumbReferences:[],art:[]}
    },
    releaseTexts:async(_id:string,_request?:ReleaseTextsRequest):Promise<ReleaseView>=>{throw new Error('Geração de textos disponível no aplicativo desktop.')},
    releaseSelectTitle:async(id:string,_title:string):Promise<ReleaseView>=>{
      const project=projects.find(p=>p.id===id)
      return {projectId:id,songName:project?.name??'',artistName:project?.channelName??'',hasLyrics:Boolean(project?.songLyrics),profile:null,genres:[],lyricsSource:null,learning:{approved:[],rejected:[],results:[],resultsNote:null},stage:null,stageKind:null,research:null,texts:null,links:mockChannelLinks.get(project?.channelId??'')??[],references:[],thumbReferences:[],art:[]}
    },
    releaseReferences:async(_id:string,_paths:string[]):Promise<ReleaseView>=>{throw new Error('Referências disponíveis no aplicativo desktop.')},
    releaseArt:async(_id:string,_request:ReleaseArtRequest):Promise<ReleaseView>=>{throw new Error('Geração de imagens disponível no aplicativo desktop.')},
    releaseUseArt:async(_id:string,_artId:string):Promise<ReleaseUseResult>=>{throw new Error('Arte disponível no aplicativo desktop.')},
    releaseNotifications:async()=>[],
    onReleaseNotification:()=>()=>{},
    productionCreateFlow:async(_id:string):Promise<ProductionCenterSnapshot>=>{throw new Error('Criação do Flow disponível no aplicativo desktop.')},

    list: async (filters?: {
      projectType?: ProjectType
      query?: string
      workspace?: 'music' | 'flow' | 'all'
    }) => {
      const q = filters?.query?.trim().toLowerCase()
      return projects
        .filter((p) => !filters?.projectType || p.projectType === filters.projectType)
        .filter((p) => {
          if (filters?.workspace === 'flow') return p.workspace === 'flow'
          if (filters?.workspace === 'all') return true
          return p.workspace !== 'flow'
        })
        .filter((p) => !q || p.name.toLowerCase().includes(q) || p.description.toLowerCase().includes(q))
    },
    get: async (id: string) => projects.find((p) => p.id === id) ?? null,
    create: async (input: {
      name: string
      description?: string
      projectType: ProjectType
      channelId?: string | null
      projectFolderPath?: string | null
      workspace?: 'music' | 'flow'
    }) => {
      const channel = input.channelId
        ? channels.find((c) => c.id === input.channelId) ?? null
        : null
      const project: Project = {
        id: crypto.randomUUID(),
        name: input.name.trim(),
        description: input.description?.trim() ?? '',
        songLyrics: '',
        projectType: input.projectType,
        channelId: channel?.id ?? null,
        workspace: input.workspace === 'flow' ? 'flow' : 'music',
        flowStatus: 'active',
        channelName: channel?.name ?? null,
        projectFolderPath: input.projectFolderPath?.trim() || null,
        folderExists: Boolean(input.projectFolderPath?.trim()),
        scriptCount: 0,
        trackCount: 0,
        ...emptyPublicationFields(),
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      }
      projects.unshift(project)
      return project
    },
    update: async (id: string, patch: Partial<Project>) => {
      const idx = projects.findIndex((p) => p.id === id)
      if (idx < 0) return null
      const next = { ...projects[idx], ...patch, updatedAt: new Date().toISOString() }
      if (patch.channelId !== undefined) {
        const channel = patch.channelId ? channels.find((c) => c.id === patch.channelId) ?? null : null
        next.channelId = channel?.id ?? null
        next.channelName = channel?.name ?? null
      }
      if (patch.name !== undefined) next.name = patch.name.trim()
      if (patch.description !== undefined) next.description = patch.description.trim()
      if (patch.songLyrics !== undefined) next.songLyrics = patch.songLyrics.replace(/\r\n/g, '\n')
      projects[idx] = next
      return projects[idx]
    },
    removalItems: async (_id: string): Promise<ProjectRemovalItem[]> => [],
    remove: async (id: string, options?: RemoveProjectOptions) => {
      const idx = projects.findIndex((p) => p.id === id)
      if (idx < 0) return false
      const linkedVideoIdx = videos.findIndex((v) => v.projectId === id)
      if (linkedVideoIdx >= 0) {
        if (!options?.alsoRemovePublication) {
          throw new Error(MUSIC_PROJECT_HAS_PUBLICATION_ERROR)
        }
        videos.splice(linkedVideoIdx, 1)
      }
      projects.splice(idx, 1)
      for (const script of scripts) {
        if (script.projectId === id) script.projectId = null
      }
      for (const track of musicTracks) {
        if (track.projectId === id) track.projectId = null
      }
      for (const prompt of quickPrompts) {
        if (prompt.projectId === id) prompt.projectId = null
      }
      return true
    },
    createFolder: async (): Promise<Project | null> => {
      throw new Error('Criar pasta indisponível no modo mock. Use o Electron.')
    },
    linkFolder: async (): Promise<Project | null> => {
      throw new Error('Selecionar pasta indisponível no modo mock. Use o Electron.')
    },
    openFolder: async () => {
      throw new Error('Abrir pasta indisponível no modo mock. Use o Electron.')
    },
  },
  niches: {
    list: async () => niches,
    get: async (id: string) => niches.find((n) => n.id === id) ?? null,
    create: async (input: Omit<Niche, 'id' | 'createdAt' | 'updatedAt'>) => {
      const niche: Niche = {
        ...input,
        scriptsPath: input.scriptsPath ?? '',
        id: crypto.randomUUID(),
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      }
      niches.push(niche)
      return niche
    },
    update: async (id: string, patch: Partial<Niche>) => {
      const idx = niches.findIndex((n) => n.id === id)
      if (idx < 0) return null
      niches[idx] = { ...niches[idx], ...patch, updatedAt: new Date().toISOString() }
      return niches[idx]
    },
  },
  channels: {
    linksGet: async (channelId: string) => mockChannelLinks.get(channelId) ?? [],
    linksSave: async (channelId: string, links: ChannelLink[]) => {
      const saved = normalizeChannelLinks(links)
      mockChannelLinks.set(channelId, saved)
      return saved
    },
    list: async (filters?: { query?: string; channelType?: ProjectType }) => {
      const q = filters?.query?.trim().toLowerCase()
      return channels
        .filter((c) => !filters?.channelType || c.channelType === filters.channelType)
        .filter((c) => !q || c.name.toLowerCase().includes(q) || c.description.toLowerCase().includes(q))
        .map((c) => ({
          ...c,
          videoCount: videos.filter((v) => v.channelId === c.id).length,
        }))
    },
    get: async (id: string) => {
      const channel = channels.find((c) => c.id === id)
      if (!channel) return null
      return { ...channel, videoCount: videos.filter((v) => v.channelId === id).length }
    },
    create: async (
      input: Omit<Channel, 'id' | 'createdAt' | 'updatedAt' | 'avatarDataUrl' | 'videoCount' | 'nicheName'>,
    ) => {
      const channel: Channel = {
        ...input,
        id: crypto.randomUUID(),
        videoCount: 0,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      }
      channels.push(channel)
      return channel
    },
    update: async (id: string, patch: Partial<Channel>) => {
      const idx = channels.findIndex((c) => c.id === id)
      if (idx < 0) return null
      channels[idx] = { ...channels[idx], ...patch, updatedAt: new Date().toISOString() }
      return channels[idx]
    },
    remove: async (id: string) => {
      const idx = channels.findIndex((c) => c.id === id)
      if (idx < 0) return false
      channels.splice(idx, 1)
      for (let i = videos.length - 1; i >= 0; i -= 1) {
        if (videos[i].channelId === id) videos.splice(i, 1)
      }
      for (let i = prompts.length - 1; i >= 0; i -= 1) {
        if (prompts[i].channelId === id) prompts.splice(i, 1)
      }
      return true
    },
    setAvatar: async (channelId: string, sourcePath: string) => {
      const idx = channels.findIndex((c) => c.id === channelId)
      if (idx < 0) return null
      channels[idx] = {
        ...channels[idx],
        avatarPath: sourcePath,
        avatarDataUrl: sourcePath,
        updatedAt: new Date().toISOString(),
      }
      return channels[idx]
    },
  },
  tasks: {
    list: async () => tasks.map(withRelatedName),
    get: async (id: string) => {
      const found = tasks.find((t) => t.id === id)
      return found ? withRelatedName(found) : null
    },
    create: async (input: TaskWriteInput) => {
      const title = input.title?.trim()
      if (!title) throw new Error('O título da tarefa é obrigatório.')
      const now = new Date().toISOString()
      const related = resolveRelated(input.relatedType, input.relatedId)
      const task: AtlasTask = {
        id: crypto.randomUUID(),
        title,
        description: input.description?.trim() ?? '',
        status: 'pending',
        priority: input.priority ?? 'normal',
        category: input.category ?? 'general',
        dueDate: input.dueDate?.trim() || null,
        relatedType: related.relatedType,
        relatedId: related.relatedId,
        createdAt: now,
        updatedAt: now,
        completedAt: null,
      }
      tasks.unshift(task)
      return withRelatedName(task)
    },
    update: async (id: string, patch: Partial<TaskWriteInput>) => {
      const idx = tasks.findIndex((t) => t.id === id)
      if (idx < 0) return null
      const current = tasks[idx]
      const title = patch.title !== undefined ? patch.title.trim() : current.title
      if (!title) throw new Error('O título da tarefa é obrigatório.')
      const related = resolveRelated(
        patch.relatedType !== undefined ? patch.relatedType : current.relatedType,
        patch.relatedId !== undefined ? patch.relatedId : current.relatedId,
      )
      tasks[idx] = {
        ...current,
        title,
        description: patch.description !== undefined ? patch.description.trim() : current.description,
        priority: patch.priority ?? current.priority,
        category: patch.category ?? current.category,
        dueDate: patch.dueDate !== undefined ? patch.dueDate?.trim() || null : current.dueDate,
        relatedType: related.relatedType,
        relatedId: related.relatedId,
        updatedAt: new Date().toISOString(),
      }
      return withRelatedName(tasks[idx])
    },
    setStatus: async (id: string, status: TaskStatus) => {
      const idx = tasks.findIndex((t) => t.id === id)
      if (idx < 0) return null
      const now = new Date().toISOString()
      tasks[idx] = {
        ...tasks[idx],
        status,
        completedAt: status === 'completed' ? now : null,
        updatedAt: now,
      }
      return withRelatedName(tasks[idx])
    },
    remove: async (id: string) => {
      const idx = tasks.findIndex((t) => t.id === id)
      if (idx < 0) return false
      tasks.splice(idx, 1)
      return true
    },
    pendingCount: async () => tasks.filter((t) => t.status === 'pending').length,
  },
  videos: {
    list: async (filters?: VideoListFilters) => {
      const matched = videos
        .filter((v) => {
          if (filters?.channelId && v.channelId !== filters.channelId) return false
          if (filters?.from && v.scheduledDate < filters.from) return false
          if (filters?.to && v.scheduledDate > filters.to) return false
          if (filters?.status && v.status !== filters.status) return false
          if (filters?.excludeStatus && v.status === filters.excludeStatus) return false
          return true
        })
        .sort((a, b) => a.scheduledDate.localeCompare(b.scheduledDate) || a.createdAt.localeCompare(b.createdAt))
        .map((v) => {
          const channel = channels.find((c) => c.id === v.channelId)
          return {
            ...v,
            channelName: channel?.name ?? v.channelName ?? null,
            channelType: channel?.channelType ?? v.channelType ?? null,
            channelColor: channel?.color ?? v.channelColor ?? null,
          }
        })
      return filters?.limit != null ? matched.slice(0, filters.limit) : matched
    },
    count: async (filters?: VideoListFilters) => {
      return videos.filter((v) => {
        if (filters?.channelId && v.channelId !== filters.channelId) return false
        if (filters?.projectId && v.projectId !== filters.projectId) return false
        if (filters?.from && v.scheduledDate < filters.from) return false
        if (filters?.to && v.scheduledDate > filters.to) return false
        if (filters?.status && v.status !== filters.status) return false
        if (filters?.excludeStatus && v.status === filters.excludeStatus) return false
        return true
      }).length
    },
    get: async (id: string) => videos.find((v) => v.id === id) ?? null,
    create: async (input: ChannelVideoWriteInput) => {
      const channel = channels.find((c) => c.id === input.channelId)
      let projectId = input.publicationKind === 'short' ? null : input.projectId?.trim() || null
      if (channel?.channelType === 'music' && !projectId && input.publicationKind !== 'short') {
        const existing = projects.find(
          (p) =>
            p.projectType === 'music' &&
            !p.scheduledVideoId &&
            (p.channelId === channel.id || !p.channelId) &&
            p.name.trim().toLowerCase() === input.title.trim().toLowerCase(),
        )
        const project =
          existing ??
          (await mockApi.projects.create({
            name: input.songTitle?.trim() || input.title.trim(),
            projectType: 'music',
            channelId: channel.id,
          }))
        projectId = project.id
        const idx = projects.findIndex((p) => p.id === project.id)
        if (idx >= 0) {
          projects[idx] = {
            ...projects[idx],
            scheduledVideoId: 'pending',
            scheduledVideoChannelId: channel.id,
            scheduledDate: input.scheduledDate,
            channelId: channel.id,
            channelName: channel.name,
          }
        }
      }
      const video: ChannelVideo = {
        id: crypto.randomUUID(),
        channelId: input.channelId,
        title: input.title.trim(),
        description: input.description ?? '',
        thumbnailPath: input.thumbnailPath ?? '',
        scheduledDate: input.scheduledDate,
        status: input.status,
        scriptId: input.scriptId ?? null,
        publicationKind: input.publicationKind ?? 'video',
        shortsJobId: input.shortsJobId ?? null,
        shortsClipId: input.shortsClipId ?? null,
        shortsExportPath: input.shortsExportPath ?? null,
        projectId,
        projectName: projectId ? projects.find((p) => p.id === projectId)?.name ?? null : null,
        projectFolderPath: input.projectFolderPath ?? null,
        folderExists: Boolean(input.projectFolderPath),
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      }
      if (projectId) {
        syncProjectPublication(video)
      }
      videos.push(video)
      return video
    },
    update: async (id: string, patch: Partial<ChannelVideo>) => {
      const idx = videos.findIndex((v) => v.id === id)
      if (idx < 0) return null
      videos[idx] = { ...videos[idx], ...patch, updatedAt: new Date().toISOString() }
      syncProjectPublication(videos[idx])
      return videos[idx]
    },
    remove: async (id: string) => {
      const idx = videos.findIndex((v) => v.id === id)
      if (idx < 0) return false
      const current = videos[idx]
      videos.splice(idx, 1)
      clearProjectPublication(current.projectId)
      return true
    },
    setThumbnail: async (videoId: string, sourcePath: string) => {
      const idx = videos.findIndex((v) => v.id === videoId)
      if (idx < 0) return null
      videos[idx] = {
        ...videos[idx],
        thumbnailPath: sourcePath,
        thumbnailDataUrl: sourcePath,
        updatedAt: new Date().toISOString(),
      }
      syncProjectPublication(videos[idx])
      return videos[idx]
    },
    analyzeTitle: async (_request: AnalyzeTitleRequest): Promise<AnalyzeTitleResult> => {
      throw new Error('Análise de título indisponível no modo mock. Use o Electron.')
    },
  },
  prompts: {
    list: async (filters?: { channelId?: string; query?: string }) => {
      const q = filters?.query?.trim().toLowerCase()
      return prompts
        .filter((p) => !filters?.channelId || p.channelId === filters.channelId)
        .filter(
          (p) =>
            !q || p.title.toLowerCase().includes(q) || p.content.toLowerCase().includes(q),
        )
        .map((p) => ({
          ...p,
          channelName: channels.find((c) => c.id === p.channelId)?.name ?? p.channelName,
        }))
    },
    get: async (id: string) => {
      const prompt = prompts.find((p) => p.id === id)
      if (!prompt) return null
      return {
        ...prompt,
        channelName: channels.find((c) => c.id === prompt.channelId)?.name ?? prompt.channelName,
      }
    },
    create: async (input: { channelId: string; title: string; content: string }) => {
      const channel = channels.find((c) => c.id === input.channelId)
      if (!channel) throw new Error('Canal não encontrado')
      const prompt: ChannelPrompt = {
        id: crypto.randomUUID(),
        channelId: input.channelId,
        channelName: channel.name,
        title: input.title.trim(),
        content: input.content.trim(),
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      }
      prompts.unshift(prompt)
      return prompt
    },
    update: async (id: string, patch: Partial<ChannelPrompt>) => {
      const idx = prompts.findIndex((p) => p.id === id)
      if (idx < 0) return null
      const nextChannelId = patch.channelId ?? prompts[idx].channelId
      const channel = channels.find((c) => c.id === nextChannelId)
      prompts[idx] = {
        ...prompts[idx],
        ...patch,
        channelId: nextChannelId,
        channelName: channel?.name ?? prompts[idx].channelName,
        updatedAt: new Date().toISOString(),
      }
      return prompts[idx]
    },
    remove: async (id: string) => {
      const idx = prompts.findIndex((p) => p.id === id)
      if (idx < 0) return false
      prompts.splice(idx, 1)
      return true
    },
  },
  quickPrompts: {
    list: async (filters?: { projectId?: string | null; query?: string }) => {
      const q = filters?.query?.trim().toLowerCase()
      return quickPrompts
        .filter((p) => !p.projectId || p.projectId === filters?.projectId)
        .filter(
          (p) =>
            !q ||
            p.name.toLowerCase().includes(q) ||
            p.text.toLowerCase().includes(q) ||
            p.category.toLowerCase().includes(q),
        )
    },
    create: async (input: {
      name: string
      category?: string
      text: string
      tabId?: string | null
      projectId?: string | null
    }) => {
      const tab = input.tabId
        ? quickPromptTabs.find((item) => item.id === input.tabId)
        : input.category?.trim() && input.category.trim().toLowerCase() !== 'custom'
          ? quickPromptTabs.find(
              (item) => item.name.toLowerCase() === input.category!.trim().toLowerCase(),
            ) ??
            (() => {
              const created: CustomPromptTab = {
                id: crypto.randomUUID(),
                name: input.category!.trim(),
                sortOrder: quickPromptTabs.length,
                createdAt: new Date().toISOString(),
                updatedAt: new Date().toISOString(),
              }
              quickPromptTabs.push(created)
              return created
            })()
          : null
      const prompt: CustomPrompt = {
        id: crypto.randomUUID(),
        name: input.name.trim(),
        category: tab?.name ?? (input.category?.trim() || 'custom'),
        text: input.text.trim(),
        tabId: tab?.id ?? null,
        projectId: input.projectId ?? null,
        isPublic: false,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      }
      quickPrompts.unshift(prompt)
      return prompt
    },
    update: async (id: string, patch: Partial<CustomPrompt>) => {
      const idx = quickPrompts.findIndex((p) => p.id === id)
      if (idx < 0) return null
      const tab =
        patch.tabId !== undefined
          ? quickPromptTabs.find((item) => item.id === patch.tabId) ?? null
          : undefined
      quickPrompts[idx] = {
        ...quickPrompts[idx],
        ...patch,
        tabId: tab === undefined ? quickPrompts[idx].tabId : tab?.id ?? null,
        category: tab?.name ?? patch.category ?? quickPrompts[idx].category,
        updatedAt: new Date().toISOString(),
      }
      return quickPrompts[idx]
    },
    remove: async (id: string) => {
      const idx = quickPrompts.findIndex((p) => p.id === id)
      if (idx < 0) return false
      quickPrompts.splice(idx, 1)
      quickPromptFavorites.delete(id)
      return true
    },
    listFavorites: async () => [...quickPromptFavorites],
    setFavorite: async (itemId: string, favorite: boolean) => {
      if (favorite) quickPromptFavorites.add(itemId)
      else quickPromptFavorites.delete(itemId)
      return [...quickPromptFavorites]
    },
    listTabs: async () => [...quickPromptTabs],
    createTab: async (input: { name: string }) => {
      const name = input.name.trim()
      if (!name) throw new Error('O nome da aba é obrigatório.')
      if (quickPromptTabs.some((tab) => tab.name.toLowerCase() === name.toLowerCase())) {
        throw new Error(`Já existe uma aba chamada "${name}".`)
      }
      const tab: CustomPromptTab = {
        id: crypto.randomUUID(),
        name,
        sortOrder: quickPromptTabs.length,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      }
      quickPromptTabs.push(tab)
      return tab
    },
    updateTab: async (id: string, patch: { name?: string; sortOrder?: number }) => {
      const idx = quickPromptTabs.findIndex((tab) => tab.id === id)
      if (idx < 0) return null
      const name = patch.name?.trim() ?? quickPromptTabs[idx].name
      if (!name) throw new Error('O nome da aba é obrigatório.')
      quickPromptTabs[idx] = {
        ...quickPromptTabs[idx],
        name,
        sortOrder: patch.sortOrder ?? quickPromptTabs[idx].sortOrder,
        updatedAt: new Date().toISOString(),
      }
      for (const prompt of quickPrompts) {
        if (prompt.tabId === id) prompt.category = name
      }
      return quickPromptTabs[idx]
    },
    removeTab: async (id: string) => {
      const idx = quickPromptTabs.findIndex((tab) => tab.id === id)
      if (idx < 0) return false
      quickPromptTabs.splice(idx, 1)
      for (const prompt of quickPrompts) {
        if (prompt.tabId === id) {
          prompt.tabId = null
          prompt.category = 'custom'
        }
      }
      return true
    },
    listShared: async (): Promise<SharedPromptCatalogSnapshot> => ({
      configured: true,
      authorId: MOCK_SHARED_AUTHOR_ID,
      items: [...sharedPrompts],
    }),
    setPublic: async (id: string, isPublic: boolean) => {
      const prompt = quickPrompts.find((item) => item.id === id)
      if (!prompt) throw new Error('Prompt não encontrado.')
      prompt.isPublic = isPublic
      prompt.updatedAt = new Date().toISOString()
      const existing = sharedPrompts.findIndex((item) => item.localPromptId === id)
      if (isPublic) {
        const tabName = prompt.tabId
          ? (quickPromptTabs.find((tab) => tab.id === prompt.tabId)?.name ?? prompt.category)
          : null
        const next: SharedPrompt = {
          id: existing >= 0 ? sharedPrompts[existing].id : crypto.randomUUID(),
          localPromptId: prompt.id,
          name: prompt.name,
          text: prompt.text,
          tabName,
          authorId: MOCK_SHARED_AUTHOR_ID,
          authorName: settings.accountName.trim() || 'Autor anônimo',
          publishedAt: existing >= 0 ? sharedPrompts[existing].publishedAt : prompt.updatedAt,
          updatedAt: prompt.updatedAt,
        }
        if (existing >= 0) sharedPrompts[existing] = next
        else sharedPrompts.unshift(next)
      } else if (existing >= 0) {
        sharedPrompts.splice(existing, 1)
      }
      return prompt
    },
    copyShared: async (sharedId: string, input?: { tabId?: string | null }) => {
      const shared = sharedPrompts.find((item) => item.id === sharedId)
      if (!shared) throw new Error('Prompt público não encontrado.')
      return mockApi.quickPrompts.create({
        name: nextSharedCopyName(
          shared.name,
          quickPrompts.map((item) => item.name),
        ),
        text: shared.text,
        tabId: input?.tabId ?? null,
        category: shared.tabName ?? undefined,
      })
    },
  },
  antigravity: {
    status: async (): Promise<AntigravityStatus> => ({
      connected: false,
      authenticated: false,
      authState: 'not_found',
      version: null,
      runtimePath: null,
      message: 'Modo mock — abra com npm run electron:dev',
      lastCheckedAt: new Date().toISOString(),
    }),
    healthCheck: async () => mockApi.antigravity.status(),
    loginStart: async () => ({ loginId: 'mock' }),
    loginCancel: async () => undefined,
    loginConfirm: async () => mockApi.antigravity.status(),
    logout: async () => mockApi.antigravity.status(),
    analyzeQuickPrompt: async (_request: AnalyzeQuickPromptRequest): Promise<AnalyzeQuickPromptResult> => {
      throw new Error('Antigravity indisponível no modo mock.')
    },
    onAuthStateChanged: () => () => undefined,
  },
  claude: {
    status: async () => ({
      connected: false,
      authenticated: false,
      authState: 'not_found' as const,
      activeModality: 'none' as const,
      configuredMode: 'auto' as const,
      cliInstalled: false,
      cliPath: null,
      cliVersion: null,
      cliAuth: {
        loggedIn: false,
        authMethod: null,
        apiProvider: null,
        email: null,
        subscriptionType: null,
        planTier: null,
        storedClaudeAiLogin: false,
        loginExpiresAt: null,
        envApiKeyOverrideRisk: false,
        parseStatus: 'empty' as const,
      },
      apiConfigured: false,
      apiValidated: false,
      apiKeyStorageMode: 'absent' as const,
      apiKeyMaskedHint: null,
      agentSdk: {
        availableInStage2: true,
        requiresApiKey: true as const,
        consumerOAuthAllowed: false as const,
        complianceNote: 'Modo mock — abra no Electron para detecção real.',
      },
      complianceMatrix: {
        localUserCli: {
          allowedForPersonalLocalUse: true as const,
          oauthTokenExtractionForbidden: true as const,
          note: 'A. Claude Code CLI original local.',
        },
        embeddedApiOrSdk: {
          requiresApiKey: true as const,
          consumerOAuthAllowed: false as const,
          note: 'B. Anthropic API / Claude Agent SDK com API Key oficial.',
        },
        externalCloudProviders: {
          supported: ['bedrock', 'vertex', 'foundry'] as Array<'bedrock' | 'vertex' | 'foundry'>,
          note: 'C. Provedores cloud externos suportados.',
        },
      },
      externalProviders: {
        bedrockConfigured: false,
        vertexConfigured: false,
        foundryConfigured: false,
        detectedProvider: null,
      },
      authorization: {
        authenticationValid: false,
        atlasExecutionAuthorized: false,
        requiresExplicitUserAuthorization: true,
        modalityCategory: 'none' as const,
        paidApiFallbackBlocked: false,
        summary: 'Modo mock — abra no Electron para detecção real.',
      },
      capabilities: {
        supportsText: true,
        supportsImages: true,
        supportsAudio: false,
        supportsVideo: false,
        mediaDelivery: 'none' as const,
        evidence: ['Modo mock'],
      },
      mcp: {
        supportsMcpConfig: false,
        supportsStrictMcpConfig: false,
        supportsAllowedTools: false,
        supportsDisallowedTools: false,
        supportsStreamJson: false,
        supportsJsonSchema: false,
        supportsBareMode: false,
        supportsMaxBudgetUsd: false,
        supportsAddDir: false,
        atlasMcpBundleReady: false,
        atlasMcpBundlePath: null,
        configuredServers: [],
        mcpProbeOk: false,
        mcpProbeWarning: null,
      },
      reasoningEfforts: [],
      usageLimits: {
        reported: false,
        subscriptionType: null,
        rateLimitTier: null,
        requestsRemaining: null,
        tokensRemaining: null,
        resetAt: null,
        note: 'Modo mock.',
      },
      diagnostics: [],
      diagnosticError: null,
      observedModelResolutions: {},
      message: 'Modo mock — abra com npm run electron:dev',
      lastCheckedAt: new Date().toISOString(),
    }),
    healthCheck: async () => mockApi.claude.status(),
    loginStart: async () => ({ started: false, message: 'Modo mock — indisponível.' }),
    loginCancel: async () => undefined,
    logout: async () => mockApi.claude.status(),
    saveApiKey: async (_apiKey: string) => mockApi.claude.status(),
    clearApiKey: async () => mockApi.claude.status(),
    setIntegrationMode: async (_mode: string) => mockApi.claude.status(),
    onAuthStateChanged: () => () => undefined,
  },
  musicInbox: {
    snapshot: async () => ({ items: [], folders: [], errors: [] }),
    markDone: async () => ({ items: [], folders: [], errors: [] }),
    dismiss: async () => ({ items: [], folders: [], errors: [] }),
    openFolder: async () => false,
    onChanged: () => () => undefined,
  },
  music: {
    list: async (filters?: { projectId?: string; channelId?: string }) =>
      musicTracks.filter(
        (track) =>
          (!filters?.projectId || track.projectId === filters.projectId) &&
          (!filters?.channelId || track.channelId === filters.channelId),
      ),
    get: async (id: string) => musicTracks.find((track) => track.id === id) ?? null,
    import: async (_projectId?: string | null, _channelId?: string | null) => {
      throw new Error('Importação de música indisponível no modo mock. Use o Electron.')
    },
    update: async (id: string, patch: Partial<MusicTrack>) => {
      const idx = musicTracks.findIndex((track) => track.id === id)
      if (idx < 0) return null
      musicTracks[idx] = { ...musicTracks[idx], ...patch, updatedAt: new Date().toISOString() }
      return musicTracks[idx]
    },
    remove: async (id: string) => {
      const idx = musicTracks.findIndex((track) => track.id === id)
      if (idx < 0) return false
      musicTracks.splice(idx, 1)
      return true
    },
    preview: async () => {
      throw new Error('Prévia indisponível no modo mock. Use o Electron.')
    },
    previewUrl: async () => {
      throw new Error('Prévia indisponível no modo mock. Use o Electron.')
    },
    export: async () => null,
    exportAll: async () => null,
    chooseExportFolder: async () => settings.musicExportFolder || null,
    adviseCuts: async (request: MusicAdviseRequest) => adviseCutsLocally(request),
    aiAutoCut: async (request: MusicAiCutRequest) =>
      buildMusicCutResult(request, null, 'Modo de demonstração: cortes criados pela análise local (frases protegidas).'),
    analyzeIntelligence: async () => {
      throw new Error('Motor de inteligência musical indisponível no modo mock. Use o Electron.')
    },
    cancelIntelligence: async () => false,
    getIntelligenceReport: async () => null,
    getIntelligenceHistory: async () => [],
    restoreIntelligenceReport: async () => null,
    mutateIntelligenceReport: async () => {
      throw new Error('Edição de estudo musical indisponível no modo mock. Use o Electron.')
    },
    environmentDiagnostics: async () => ({
      ffmpegAvailable: false,
      ffmpegPath: null,
      pythonAvailable: false,
      pythonVersion: null,
      pythonPath: null,
      fasterWhisperAvailable: false,
      demucsAvailable: false,
      onnxVocalAvailable: false,
      gpuAvailable: false,
      gpuDetail: null,
      antigravityConnected: false,
      antigravityMessage: 'Modo mock',
      warnings: ['Modo de demonstração do navegador.'],
    }),
    onIntelligenceProgress: () => () => {},
    transcribe: async (_id: string, _language?: 'pt' | 'en', _model?: string) => {
      throw new Error('Legenda indisponível no modo mock. Use o Electron.')
    },
    activeTranscriptions: async () => [],
    onTranscribeChanged: () => () => {},
    exportSrt: async () => null,
    importSrt: async () => {
      throw new Error('Importação de SRT indisponível no modo mock. Use o Electron.')
    },
    exportCutsToLipSync: async () => {
      throw new Error('Envio ao LipSync indisponível no modo mock. Use o Electron.')
    },
    saveCover: async () => null,
  },
  editor: {
    watermarkFolder: async () => ({folderPath:null,count:0}),
    chooseWatermarkFolder: async () => null,
    randomWatermark: async () => null,
    list: async () => [],
    get: async () => null,
    create: async () => {
      throw new Error('Editor de vídeo indisponível no modo mock. Use o Electron.')
    },
    update: async () => null,
    remove: async () => false,
    listAssets: async () => [],
    importFiles: async () => ({ assets: [], errors: ['Importação indisponível no modo mock.'] }),
    addFiles: async () => ({ assets: [], errors: ['Importação indisponível no modo mock.'] }),
    removeAsset: async () => false,
    setAssetOrigin: async () => null,
    waveform: async () => null,
    listLipsync: async () => [],
    alignToMusic: async () => ({
      placements: [],
      skipped: [],
      musicAssetId: '',
    }),
    export: async () => null,
    exportClips: async () => null,
    makeShort: async () => ({ outputPath: '', publication: null }),
    directShorts: async () => ({ shorts: [], source: 'local' as const, provider: null, notice: null }),
    approveShort: async () => ({ outputPath: '', publication: null }),
    discardShort: async () => undefined,
    ensurePublicationProject: async () => {
      throw new Error('Vínculo de publicação indisponível no modo mock. Use o Electron.')
    },
    restoreAiOriginal: async () => null,
    upgradeFramesToVideos: async () => null,
    runAiDirector: async () => ({
      ok: false,
      providerRequested: 'manual' as const,
      providerUsed: null,
      modelUsed: null,
      canonicalModel: null,
      costNote: null,
      silentSwitchBlocked: false,
      summary: '',
      editorialNotes: [],
      upgradedImagesCount: 0,
      appliedOperationsCount: 0,
      ignoredOperationsCount: 0,
      operations: [],
      nextTimeline: null,
      appliedToProject: false,
      error: 'Diretor IA indisponível no modo mock. Use o Electron.',
    }),
    runOpenCreativeDirector: async () => ({
      ok: false,
      silentSwitchBlocked: false,
      session: null,
      appliedToProject: false,
      error: 'Open Creative Engine indisponível no modo mock. Use o Electron.',
    }),
    getCreativeToolkit: async () => ({
      generatedAt: new Date().toISOString(),
      tools: [],
      mcps: [],
      libraries: [],
      renderEngines: [],
      externalServices: [],
      supportedFormats: {
        videoIn: ['.mp4', '.mov', '.webm'],
        videoOut: ['.mp4', '.webm'],
        alphaOverlay: ['.webm'],
        audioIn: ['.wav', '.mp3', '.flac'],
        imageIn: ['.png', '.jpg', '.webp'],
        timelineInterchange: ['.otio'],
      },
      visualAnalysis: [],
      musicAnalysis: [],
      composition: [],
      mediaGeneration: [],
      customAdaptersCount: 0,
    }),
    getCreativeSession: async () => null,
    getCinematicExpansionSession: async () => null,
    getAtlasFlowPlan: async () => null,
    controlCinematicExpansion: async () => ({ ok: false, session: null, error: 'Indisponível no modo mock.' }),
    getCreativeFreedom: async () => ({
      allowWebResearch: false,
      allowExternalStockMedia: true,
      allowPersonalLibrary: true,
      allowFlowNewImages: false,
      allowFlowComplementaryScenes: false,
      allowComfyAdditionalTakes: false,
      allowLocalCustomCompositions: true,
      brollExpansionQuantityMode: 'intelligent' as const,
      brollExpansionCustomCount: null,
    }),
    updateCreativeFreedom: async (_projectId: string, patch: Record<string, unknown>) => ({
      allowWebResearch: Boolean(patch?.allowWebResearch),
      allowExternalStockMedia: patch?.allowExternalStockMedia !== false,
      allowPersonalLibrary: patch?.allowPersonalLibrary !== false,
      allowFlowNewImages: Boolean(patch?.allowFlowNewImages),
      allowFlowComplementaryScenes: Boolean(patch?.allowFlowComplementaryScenes),
      allowComfyAdditionalTakes: Boolean(patch?.allowComfyAdditionalTakes),
      allowLocalCustomCompositions: patch?.allowLocalCustomCompositions !== false,
      brollExpansionQuantityMode:
        (patch?.brollExpansionQuantityMode as 'intelligent' | 'custom' | 'broad_creative') ?? 'intelligent',
      brollExpansionCustomCount:
        typeof patch?.brollExpansionCustomCount === 'number' ? patch.brollExpansionCustomCount : null,
    }),
    pathForFile: () => '',
    onAssetChanged: () => () => {},
    onExportProgress: () => () => {},
    onProjectChanged: () => () => {},
  },
  shorts: {
    list: async () => [] as ShortsJob[],
    get: async () => null,
    publicationDraft: async (_jobId: string, _clipId: string): Promise<ShortsPublicationDraft> => {
      throw new Error('Agendamento de Shorts indisponível no modo mock. Use o Electron.')
    },
    schedulePublication: async (_input: ShortsPublicationInput): Promise<ChannelVideo> => {
      throw new Error('Agendamento de Shorts indisponível no modo mock. Use o Electron.')
    },
    import: async (): Promise<ShortsImportResult | null> => {
      throw new Error('Importação de vídeo indisponível no modo mock. Use o Electron.')
    },
    createFromSourceVideo: async (): Promise<ShortsImportResult> => {
      throw new Error('Criação de projeto de Shorts indisponível no modo mock. Use o Electron.')
    },
    analyze: async (_request: ShortsAnalyzeInput) => {
      throw new Error('Análise de Shorts indisponível no modo mock. Use o Electron.')
    },
    getAnalysisPlan: async () => ({
      provider: 'antigravity' as const,
      currentModel: null,
      currentCapabilities: TEXT_ONLY_CAPABILITIES,
      compatibleVideoModels: [],
      allowExternalVideoAnalysis: false,
      recommendedMode: 'frames_audio_transcript' as const,
      needsVideoConsent: false,
      needsModelChoice: false,
      canSendVideo: false,
    }),
    updateClip: async () => null,
    removeClip: async () => null,
    regenerateCopy: async () => {
      throw new Error('Regenerar título/descrição indisponível no modo mock. Use o Electron.')
    },
    updateSettings: async () => null,
    setLogo: async () => null,
    clearLogo: async () => null,
    export: async () => null,
    remove: async () => false,
    mediaUrl: async () => {
      throw new Error('Prévia de vídeo indisponível no modo mock. Use o Electron.')
    },
    thumbnailUrl: async () => null,
    relink: async () => null,
    openExportsFolder: async (_jobId: string, _clipId?: string) => {
      throw new Error('Pasta de exports indisponível no modo mock. Use o Electron.')
    },
    onProgress: (_callback: (event: ShortsProgressEvent) => void) => () => undefined,
  },
  skills: {
    list: async (): Promise<DiscoveredSkill[]> => [],
    rescan: async (): Promise<SkillRescanResult> => ({
      libraryRoot: '',
      total: 0,
      added: 0,
      updated: 0,
      removed: 0,
      skills: [],
      nichesCreated: 0,
      report: {
        libraryRoot: '',
        visitedDirectories: [],
        skillMdFound: [],
        ignoredDirectories: [],
        filesystemErrors: [],
      },
    }),
    validate: async (skillPath: string): Promise<SkillValidationResult> => ({
      status: skillPath ? 'valid' : 'invalid',
      path: skillPath,
      issues: skillPath ? [] : ['Caminho vazio'],
      warnings: [],
    }),
  },
  scripts: {
    list: async (filters?: { projectId?: string }) =>
      scripts.filter((s) => !filters?.projectId || s.projectId === filters.projectId),
    get: async (id: string) => scripts.find((s) => s.id === id) ?? null,
    recent: async () => scripts.slice(0, 3),
    summary: async () => ({ total: 0, prontos: 0, rascunhos: 0, emRevisao: 0, erros: 0 }),
    versions: async (): Promise<ScriptVersion[]> => [],
    saveVersion: async (scriptId: string) => ({
      id: crypto.randomUUID(),
      scriptId,
      versionNumber: 2,
      content: '',
      createdAt: new Date().toISOString(),
    }),
    export: async () => null,
  },
  finance: {
    get: async () => null,
    save: async <T,>(ledger: T) => ledger,
  },
  settings: {
    get: async () => settings,
    update: async (patch: Partial<AppSettings>) => Object.assign(settings, patch),
    setProfilePhoto: async () => settings,
    clearProfilePhoto: async () => {
      settings.accountPhotoPath = ''
      settings.accountPhotoDataUrl = null
      return settings
    },
  },
  account: {
    getSession: async () => mockSession,
    signIn: async (input: AtlasAuthInput): Promise<AtlasSession> => {
      mockSession = {
        user: {
          id: MOCK_SHARED_AUTHOR_ID,
          email: input.email.trim().toLowerCase(),
          name: input.email.split('@')[0] || 'Preview',
        },
      }
      settings.accountEmail = mockSession.user?.email ?? ''
      settings.accountName = mockSession.user?.name ?? ''
      return mockSession
    },
    signUp: async (input: AtlasAuthInput) => mockApi.account.signIn({
      ...input,
      password: input.password,
    }),
    signOut: async () => {
      mockSession = { user: null }
      return mockSession
    },
    updateProfile: async (name: string) => {
      if (mockSession.user) mockSession = { user: { ...mockSession.user, name: name.trim() } }
      settings.accountName = name.trim()
      return mockSession
    },
    onChanged: () => () => undefined,
  },
  neural: {
    getWebResearch: async () => { throw new Error('Atlas Neural disponível apenas no aplicativo.') },
    runWebResearch: async () => { throw new Error('Atlas Neural disponível apenas no aplicativo.') },
    setWebBudget: async () => { throw new Error('Atlas Neural disponível apenas no aplicativo.') },
    createWebCandidate: async () => { throw new Error('Atlas Neural disponível apenas no aplicativo.') },
    inspectVideo: async () => { throw new Error('Atlas Neural disponível apenas no aplicativo.') },
    getVisionCatalog: async () => { throw new Error('Atlas Neural disponível apenas no aplicativo.') },
    getKnowledge: async () => { throw new Error('Atlas Neural disponível apenas no aplicativo.') },
    exportMemory: async () => { throw new Error('Atlas Neural disponível apenas no aplicativo.') },
    importMemory: async () => { throw new Error('Atlas Neural disponível apenas no aplicativo.') },
    getGraph: async () => { throw new Error('Atlas Neural disponível apenas no aplicativo.') },
    setFeature: async () => { throw new Error('Atlas Neural disponível apenas no aplicativo.') },
    getSnapshot: async () => ({ accountId: null, enabled: false, personalMemoryCounts: null }),
    setEnabled: async () => { throw new Error('Atlas Neural disponível apenas no aplicativo.') },
    listLibrary: async () => { throw new Error('Atlas Neural disponível apenas no aplicativo.') },
    createMemory: async () => { throw new Error('Atlas Neural disponível apenas no aplicativo.') },
    reviewMemory: async () => { throw new Error('Atlas Neural disponível apenas no aplicativo.') },
    getContinuity: async () => { throw new Error('Atlas Neural disponível apenas no aplicativo.') },
    setContinuityEnabled: async () => { throw new Error('Atlas Neural disponível apenas no aplicativo.') },
    prepareHandoff: async () => { throw new Error('Atlas Neural disponível apenas no aplicativo.') },
    getChat: async () => { throw new Error('Atlas Neural disponível apenas no aplicativo.') },
    sendChat: async () => { throw new Error('Atlas Neural disponível apenas no aplicativo.') },
    saveChatMemory: async () => { throw new Error('Atlas Neural disponível apenas no aplicativo.') },
    clearChat: async () => { throw new Error('Atlas Neural disponível apenas no aplicativo.') },
    studyVisualReferences: async () => { throw new Error('Atlas Neural disponível apenas no aplicativo.') },
    saveCinematographyMemory: async () => { throw new Error('Atlas Neural disponível apenas no aplicativo.') },
    planMusicCinematography: async () => { throw new Error('Atlas Neural disponível apenas no aplicativo.') },
    recordDecisionFeedback: async () => { throw new Error('Atlas Neural disponível apenas no aplicativo.') },
    getCinematographyMetrics: async () => { throw new Error('Atlas Neural disponível apenas no aplicativo.') },
    exportObsidianMarkdown: async () => { throw new Error('Atlas Neural disponível apenas no aplicativo.') },
    importObsidianMarkdown: async () => { throw new Error('Atlas Neural disponível apenas no aplicativo.') },
  },
  liveDirector: {
    getWorkspace: async () => { throw new Error('Live Director disponível apenas no aplicativo.') },
    savePlan: async () => { throw new Error('Live Director disponível apenas no aplicativo.') },
    proposeConcepts: async () => { throw new Error('Live Director disponível apenas no aplicativo.') },
    generateDirection: async () => { throw new Error('Live Director disponível apenas no aplicativo.') },
    refineScene: async () => { throw new Error('Live Director disponível apenas no aplicativo.') },
    sendToFlow: async () => { throw new Error('Live Director disponível apenas no aplicativo.') },
    syncFlowApproved: async () => { throw new Error('Live Director disponível apenas no aplicativo.') },
    prepareLipSyncQueue: async () => { throw new Error('Live Director disponível apenas no aplicativo.') },
    prepareInstrumental: async () => { throw new Error('Live Director disponível apenas no aplicativo.') },
    exportDualAudios: async () => { throw new Error('Live Director disponível apenas no aplicativo.') },
    analyzeMusic: async () => { throw new Error('Live Director disponível apenas no aplicativo.') },
    importTrack: async () => { throw new Error('Live Director disponível apenas no aplicativo.') },
    getNeuralPanel: async () => { throw new Error('Live Director disponível apenas no aplicativo.') },
    saveNeuralRule: async () => { throw new Error('Live Director disponível apenas no aplicativo.') },
    reviewNeuralRule: async () => { throw new Error('Live Director disponível apenas no aplicativo.') },
    deleteShow: async () => { throw new Error('Live Director disponível apenas no aplicativo.') },
    assembleEditor: async () => { throw new Error('Live Director disponível apenas no aplicativo.') },
    listSceneTakes: async () => [],
    selectSceneTake: async () => { throw new Error('Live Director disponível apenas no aplicativo.') },
    generateSceneTakes: async () => { throw new Error('Live Director disponível apenas no aplicativo.') },
    listTasks: async () => [],
    onTaskEvent: () => () => undefined,
  },
  teamChat: {
    listRooms: async () =>
      [...teamRooms]
        .filter((room) => !teamRoomsHiddenForMe.has(room.id))
        .map((room) => {
          const clearedBefore = teamRoomsClearedBefore.get(room.id)
          if (!clearedBefore) return room
          const preview =
            [...teamMessages]
              .reverse()
              .find((message) => message.roomId === room.id && message.createdAt > clearedBefore)
              ?.body ?? null
          return { ...room, lastMessagePreview: preview }
        })
        .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)),
    listDirectory: async () => [mockPeer],
    listMembers: async (roomId: string) => [...(teamMembers.get(roomId) ?? [])],
    listMessages: async (roomId: string) => {
      const clearedBefore = teamRoomsClearedBefore.get(roomId)
      return teamMessages.filter((message) => {
        if (message.roomId !== roomId) return false
        if (clearedBefore && message.createdAt <= clearedBefore) return false
        return true
      })
    },
    openDm: async (userId: string) => {
      const existing = teamRooms.find(
        (room) => room.kind === 'dm' && room.peer?.id === userId,
      )
      if (existing) {
        teamRoomsHiddenForMe.delete(existing.id)
        return existing
      }
      const peer = userId === mockPeer.id ? mockPeer : { id: userId, name: 'Usuário', email: '' }
      const me = mockSession.user ?? mockAccount
      const room: TeamChatRoom = {
        id: crypto.randomUUID(),
        kind: 'dm',
        name: '',
        title: peer.name,
        createdBy: me.id,
        updatedAt: new Date().toISOString(),
        myRole: 'member',
        memberCount: 2,
        lastMessagePreview: null,
        peer,
      }
      teamMembers.set(room.id, [
        { ...me, role: 'member' },
        { ...peer, role: 'member' },
      ])
      upsertMockRoom(room)
      return room
    },
    createGroup: async (input: TeamChatCreateGroupInput) => {
      const name = input.name.trim()
      if (!name) throw new Error('Informe o nome do grupo.')
      const me = mockSession.user ?? mockAccount
      const selected = (input.memberIds ?? [])
        .map((id) => (id === mockPeer.id ? mockPeer : { id, name: 'Usuário', email: '' }))
        .filter((peer) => peer.id !== me.id)
      const room: TeamChatRoom = {
        id: crypto.randomUUID(),
        kind: 'group',
        name,
        title: name,
        createdBy: me.id,
        updatedAt: new Date().toISOString(),
        myRole: 'admin',
        memberCount: 1 + selected.length,
        lastMessagePreview: null,
        peer: null,
      }
      teamMembers.set(room.id, [
        { ...me, role: 'admin' },
        ...selected.map((peer) => ({ ...peer, role: 'member' as const })),
      ])
      upsertMockRoom(room)
      return room
    },
    addGroupMembers: async (roomId: string, memberIds: string[]) => {
      const room = teamRooms.find((item) => item.id === roomId)
      if (!room || room.kind !== 'group') throw new Error('Grupo não encontrado.')
      if (room.myRole !== 'admin') throw new Error('Só o admin do grupo pode adicionar pessoas.')
      const current = teamMembers.get(roomId) ?? []
      const known = new Set(current.map((member) => member.id))
      for (const id of memberIds) {
        if (!id || known.has(id)) continue
        const peer = id === mockPeer.id ? mockPeer : { id, name: 'Usuário', email: '' }
        current.push({ ...peer, role: 'member' })
        known.add(id)
      }
      teamMembers.set(roomId, current)
      room.memberCount = current.length
      room.updatedAt = new Date().toISOString()
      return [...current]
    },
    sendMessage: async (input: TeamChatSendInput | string) => {
      const payload: TeamChatSendInput =
        typeof input === 'string' ? { roomId: '', body: input } : input ?? { roomId: '' }
      const roomId = payload.roomId?.trim() || ''
      const text = (payload.body ?? '').trim()
      const attachmentPath = payload.attachmentPath?.trim() || ''
      if (!roomId) throw new Error('Selecione uma conversa.')
      if (!text && !attachmentPath) throw new Error('Escreva uma mensagem ou anexe um arquivo.')
      const fileName = attachmentPath ? attachmentPath.split(/[/\\]/).pop() || 'arquivo' : ''
      const ext = fileName.includes('.') ? `.${fileName.split('.').pop()?.toLowerCase()}` : ''
      const isImage = ['.png', '.jpg', '.jpeg', '.gif', '.webp', '.bmp'].includes(ext)
      const message: TeamChatMessage = {
        id: crypto.randomUUID(),
        roomId,
        authorId: mockSession.user?.id ?? MOCK_SHARED_AUTHOR_ID,
        authorName: mockSession.user?.name ?? 'Preview',
        body: text || fileName,
        createdAt: new Date().toISOString(),
        attachment: attachmentPath
          ? {
              name: fileName,
              mime: isImage ? 'image/png' : 'application/octet-stream',
              url: isImage
                ? 'data:image/svg+xml;utf8,<svg xmlns="http://www.w3.org/2000/svg" width="320" height="180"><rect width="100%" height="100%" fill="%231a1a1a"/><text x="50%" y="50%" fill="%2388ff99" font-size="18" text-anchor="middle" dy=".3em">Preview</text></svg>'
                : `file://${attachmentPath.replace(/\\/g, '/')}`,
              kind: isImage ? 'image' : 'file',
            }
          : null,
      }
      teamMessages.push(message)
      const room = teamRooms.find((item) => item.id === roomId)
      if (room) {
        room.lastMessagePreview = message.body
        room.updatedAt = message.createdAt
      }
      // Nova mensagem traz a conversa de volta (como no Supabase)
      teamRoomsHiddenForMe.delete(roomId)
      teamChatListeners.message.forEach((listener) => listener(message))
      return message
    },
    hideForMe: async (roomId: string) => {
      const id = roomId.trim()
      if (!id) throw new Error('Conversa inválida.')
      if (!teamRooms.some((room) => room.id === id)) {
        throw new Error('Você não participa desta conversa.')
      }
      const now = new Date().toISOString()
      teamRoomsHiddenForMe.add(id)
      teamRoomsClearedBefore.set(id, now)
    },
    listOnline: async () =>
      mockSession.user ? [mockSession.user, mockPeer] : [mockPeer],
    onMessage: (callback: (message: TeamChatMessage) => void) => {
      teamChatListeners.message.add(callback)
      return () => {
        teamChatListeners.message.delete(callback)
      }
    },
    onPresence: (callback: (peers: TeamChatPeer[]) => void) => {
      teamChatListeners.presence.add(callback)
      return () => {
        teamChatListeners.presence.delete(callback)
      }
    },
    setActiveRoom: async () => undefined,
    setTyping: async () => undefined,
    onTyping: () => () => undefined,
    onPeerOnline: () => () => undefined,
    onOpenChat: () => () => undefined,
  },
  workspace: {
    capabilities: async () =>
      resolveWorkspaceCapabilities(
        detectContentAreaPresence({
          channelTypes: channels.map((channel) => channel.channelType),
          projectTypes: projects.map((project) => project.projectType),
        }),
        preferenceFromSettings(settings),
      ),
    getAiClipAccess: async () => ({ unlocked: false }),
    getOwnerStationAccess: async () => ({ allowed: false }),
    unlockAiClip: async () => ({
      unlocked: false,
      error: 'O desbloqueio do Clipe com IA requer o aplicativo desktop Atlas Studio.',
    }),
    lockAiClip: async () => ({ unlocked: false }),
    onAiClipAccessChanged: () => () => undefined,
  },
  codex: {
    status: async (): Promise<CodexStatus> => ({
      connected: false,
      authenticated: false,
      authState: 'not_authenticated',
      account: null,
      model: null,
      message: 'Modo mock — abra com npm run electron:dev (não use o navegador)',
      lastCheckedAt: new Date().toISOString(),
      runtimePath: null,
      codexVersion: null,
      appServerRunning: false,
    }),
    connect: async () => mockApi.codex.status(),
    disconnect: async () => undefined,
    accountRead: async () => null,
    loginStart: async () => ({ loginId: 'mock', authUrl: '' }),
    loginCancel: async () => undefined,
    logout: async () => undefined,
    healthCheck: async () => mockApi.codex.status(),
    listModels: async () => ({ models: [], configured: null, effective: '' }),
    onAuthStateChanged: () => () => undefined,
    dismissOnboarding: async () => undefined,
    isOnboardingDismissed: async () => true,
  },
  agents: {
    getCapabilities: async (): Promise<AgentModelsBundle> => emptyAgentBundle,
    listProviders: async (): Promise<import('../src/shared/ai/providers').AtlasAiProvidersSnapshot> => ({
      defaultProvider: 'antigravity',
      providers: [
        { id: 'codex', label: 'Codex', group: 'assistant', ready: false, supportsVision: true, supportsNativeWebSearch: true, editorProposalsReady: false, detail: 'Mock' },
        { id: 'claude', label: 'Claude', group: 'assistant', ready: false, supportsVision: true, supportsNativeWebSearch: false, editorProposalsReady: false, detail: 'Mock' },
        { id: 'antigravity', label: 'Antigravity', group: 'assistant', ready: false, supportsVision: true, supportsNativeWebSearch: false, editorProposalsReady: false, detail: 'Mock' },
        { id: 'free_auto', label: 'Grátis (Automático)', group: 'free', ready: false, supportsVision: true, supportsNativeWebSearch: false, editorProposalsReady: false, detail: 'Mock' },
      ],
    }),
    refreshModels: async (): Promise<AgentModelsBundle> => emptyAgentBundle,
    setDefaultModel: async (provider: AgentProviderId): Promise<AgentModelSnapshot> =>
      emptyAgentSnapshot(provider),
    setReasoningEffort: async (provider: AgentProviderId): Promise<AgentModelSnapshot> =>
      emptyAgentSnapshot(provider),
    onCapabilitiesChanged: () => () => undefined,
  },
  generation: {
    start: async (_request: GenerateScriptRequest): Promise<GenerationResult> => {
      throw new Error('Geração indisponível no modo mock. Use o Electron.')
    },
    adjust: async (_request: AdjustScriptRequest): Promise<GenerationResult> => {
      throw new Error('Ajuste indisponível no modo mock. Use o Electron.')
    },
    cancel: async () => undefined,
    interrupted: async () => [],
    onProgress: (callback: (event: GenerationProgressEvent) => void) => {
      progressListener = callback
      return () => {
        progressListener = null
      }
    },
  },
  chat: {
    listConversations: async (): Promise<ChatConversation[]> => [],
    getConversation: async (): Promise<ChatConversationDetail | null> => null,
    createConversation: async (): Promise<ChatConversation> => ({
      id: crypto.randomUUID(),
      title: 'Nova conversa',
      projectId: null,
      useProjectContext: false,
      lastAgent: null,
      modelOverride: null,
      effortOverride: null,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    }),
    renameConversation: async () => null,
    setContext: async () => null,
    removeConversation: async () => false,
    sendMessage: async (_request: ChatSendMessageRequest): Promise<ChatSendMessageResult> => {
      throw new Error('Chat indisponível no modo mock. Use o Electron.')
    },
    confirmActions: async (): Promise<ChatSendMessageResult> => {
      throw new Error('Chat indisponível no modo mock. Use o Electron.')
    },
    agentStatus: async (): Promise<ChatAgentStatusSnapshot> => ({
      agents: [
        { id: 'codex', label: 'Codex', ready: false, connected: false, message: 'Mock' },
        { id: 'antigravity', label: 'Antigravity', ready: false, connected: false, message: 'Mock' },
      ],
    }),
    prepareAttachments: async (): Promise<ChatAttachment[]> => [],
    onProgress: (_callback: (event: ChatProgressEvent) => void) => () => undefined,
  },
  dialog: {
    selectFolder: async () => null,
    selectImage: async () => null,
    selectAudio: async () => null,
    selectTextDocument: async () => null,
    selectImages: async () => [],
    readImageDataUrl: async () => null,
    selectFiles: async () => [],
    selectExecutable: async () => null,
  },
  lipSyncRefs: {
    completedProjectIds: async (): Promise<string[]> => [],
    getFlowProjectPromptDocument: async (_projectId: string) => null as import('../src/shared/lipSyncRefs').LipSyncDirectionDoc | null,
    list: async (filters?: LipSyncRefListFilters) => {
      let list = [...lipSyncRefs]
      if (filters?.unassignedOnly) {
        list = list.filter((item) => !item.projectId)
      } else if (filters?.projectId) {
        list = list.filter((item) => item.projectId === filters.projectId)
      }
      const status = filters?.status ?? 'active'
      if (status !== 'all') {
        list = list.filter((item) => item.status === status)
      }
      if (filters?.subject) {
        list = list.filter((item) => item.subject === filters.subject)
      }
      return list.sort((a, b) => a.sortOrder - b.sortOrder || a.createdAt.localeCompare(b.createdAt))
    },
    create: async (input: LipSyncRefCreateInput) => {
      const now = new Date().toISOString()
      const projectId = input.projectId?.trim() || null
      const project = projectId ? projects.find((item) => item.id === projectId) : null
      const imagePath = input.imagePath?.trim() ?? ''
      const item: LipSyncRef = {
        id: crypto.randomUUID(),
        label: input.label?.trim() || (imagePath ? 'Referência' : ''),
        prompt: input.prompt?.trim() || '',
        lyrics: input.lyrics?.trim() || '',
        imagePath,
        imageDataUrl: imagePath
          ? 'data:image/svg+xml;utf8,<svg xmlns="http://www.w3.org/2000/svg" width="320" height="400"><rect width="100%" height="100%" fill="%231a1a1a"/><text x="50%" y="50%" fill="%2388ff99" font-size="18" text-anchor="middle" dy=".3em">Lipsync</text></svg>'
          : null,
        audioPath: '',
        audioDuration: null,
        projectId,
        projectName: project?.name ?? null,
        subject: input.subject === 'band' ? 'band' : 'singer',
        status: 'active',
        sortOrder: lipSyncRefs.reduce((max, item) => Math.max(max, item.sortOrder), -1) + 1,
        createdAt: now,
        updatedAt: now,
      }
      lipSyncRefs.push(item)
      return item
    },
    createMany: async (imagePaths: string[], projectId?: string | null, subject?: LipSyncSubject) => {
      const created: LipSyncRef[] = []
      for (const imagePath of imagePaths) {
        created.push(await mockApi.lipSyncRefs.create({ imagePath, projectId, subject }))
      }
      return created
    },
    update: async (id: string, patch: LipSyncRefUpdateInput) => {
      const index = lipSyncRefs.findIndex((item) => item.id === id)
      if (index < 0) return null
      const current = lipSyncRefs[index]
      const projectId =
        patch.projectId !== undefined ? patch.projectId?.trim() || null : current.projectId
      const project = projectId ? projects.find((item) => item.id === projectId) : null
      if (patch.imagePath !== undefined && !patch.imagePath.trim()) {
        throw new Error('Selecione uma imagem.')
      }
      const next: LipSyncRef = {
        ...current,
        label: patch.label !== undefined ? patch.label.trim() : current.label,
        prompt: patch.prompt !== undefined ? patch.prompt : current.prompt,
        lyrics: patch.lyrics !== undefined ? patch.lyrics : current.lyrics,
        imagePath: patch.imagePath !== undefined ? patch.imagePath.trim() : current.imagePath,
        projectId,
        projectName: project?.name ?? null,
        subject: patch.subject === 'band' ? 'band' : patch.subject === 'singer' ? 'singer' : current.subject,
        updatedAt: new Date().toISOString(),
      }
      lipSyncRefs[index] = next
      return next
    },
    setAudio: async (id: string, audioPath: string) => {
      const index = lipSyncRefs.findIndex((item) => item.id === id)
      if (index < 0) return null
      const path = audioPath.trim()
      const next: LipSyncRef = {
        ...lipSyncRefs[index],
        audioPath: path,
        audioDuration: path ? 12.5 : null,
        updatedAt: new Date().toISOString(),
      }
      lipSyncRefs[index] = next
      return next
    },
    remove: async (id: string) => {
      const index = lipSyncRefs.findIndex((item) => item.id === id)
      if (index < 0) return false
      lipSyncRefs.splice(index, 1)
      return true
    },
    removeByProject: async (projectId: string, subject?: LipSyncSubject) => {
      const before = lipSyncRefs.length
      const remaining = lipSyncRefs.filter(
        (item) => item.projectId !== projectId || (subject && item.subject !== subject),
      )
      lipSyncRefs.length = 0
      lipSyncRefs.push(...remaining)
      return before - remaining.length
    },
    archiveByProject: async (projectId: string, subject?: LipSyncSubject) => {
      const archived = lipSyncRefs.filter(
        (item) => item.projectId === projectId && (!subject || item.subject === subject),
      )
      if (archived.length === 0) {
        throw new Error('Não há referências neste projeto para salvar.')
      }
      const remaining = lipSyncRefs.filter(
        (item) => item.projectId !== projectId || (subject && item.subject !== subject),
      )
      lipSyncRefs.length = 0
      lipSyncRefs.push(...remaining)
      return archived
    },
    watchSceneImages: async (projectId: string | null) => {
      const cleanId = projectId?.trim() || ''
      if (!cleanId) {
        return { projectId: '', lipsyncScenes: [], folderSceneNumbers: [], readySceneNumbers: [] }
      }
      const scenes = lipSyncRefs
        .filter((item) => item.projectId === cleanId && item.status === 'active')
        .sort((a, b) => a.sortOrder - b.sortOrder || a.createdAt.localeCompare(b.createdAt))
        .map((item) => ({ imagePath: item.imagePath ?? '' }))
      const readySceneNumbers = scenes
        .map((s, idx) => (s.imagePath.trim() ? idx + 1 : 0))
        .filter((n) => n > 0)
      return {
        projectId: cleanId,
        lipsyncScenes: scenes,
        folderSceneNumbers: [],
        readySceneNumbers,
      }
    },
    onSceneImagesChanged: () => () => undefined,
  },
  comfy: {
    selectModelSyncFolder: async () => null,
    listModelSyncVolumes: async () => [],
    prepareModelSync: async () => { throw new Error('Disponível no aplicativo desktop.') },
    getModelSyncStatus: async () => ({ phase: 'idle', plan: null, currentFile: null, completedFiles: 0, transferredBytes: 0, message: null }),
    startModelSync: async () => { throw new Error('Disponível no aplicativo desktop.') },
    cancelModelSync: async () => undefined,
    getConfig: async () => ({ ...mockComfyConfig }),
    saveConfig: async (patch: ComfyConfigPatch) => {
      mockComfyConfig = normalizeComfyConfig({ ...mockComfyConfig, ...patch })
      return { ...mockComfyConfig }
    },
    importWorkflow: async () => null,
    testConnection: async () => ({ ok: false, message: 'Disponível só no app do Atlas.' }),
    discoverUrl: async () => ({
      ok: false,
      changed: false,
      baseUrl: '',
      podId: '',
      podName: '',
      message: 'Disponível só no app do Atlas.',
      connection: null,
    }),
    setupGlobalModelLibrary: async () => { throw new Error('Disponível só no app do Atlas.') },
    getRunpodStatus: async () => ({
      fetchedAt: new Date().toISOString(),
      apiKeyPresent: false,
      apiKeyValid: null,
      error: 'Disponível só no app do Atlas.',
      autoInfraEnabled: false,
      preferredPodId: null,
      dryRunStarts: true,
      configuredUrl: '',
      urlStale: false,
      selectedPod: null,
      pods: [],
      suggestedUrl: null,
      comfy: null,
      gpuCatalog: [],
      networkVolumes: [],
      templates: [],
      mutationCalls: 0 as const,
      lifecycle: null,
    }),
    previewRunpodStart: async () => {
      throw new Error('Disponível só no app do Atlas.')
    },
    startRunpodPod: async () => {
      throw new Error('Disponível só no app do Atlas.')
    },
    stopRunpodPod: async () => {
      throw new Error('Disponível só no app do Atlas.')
    },
    cleanupSupersededRunpodPods: async () => ({
      dryRun: true,
      candidates: [],
      terminated: [],
      failed: [],
      message: 'Disponível só no app do Atlas.',
    }),
    getRunpodLifecycle: async () => null,
    prepareComfyConnect: async () => ({
      status: 'error' as const,
      phase: 'error' as const,
      message: 'Disponível só no app do Atlas.',
      diagnostics: [],
      config: { ...DEFAULT_COMFY_CONFIG },
    }),
    confirmComfyConnect: async () => {
      throw new Error('Disponível só no app do Atlas.')
    },
    confirmComfyGpuRecovery: async () => {
      throw new Error('Disponível só no app do Atlas.')
    },
    refreshComfyConnectStatus: async () => ({
      phase: 'error' as const,
      baseUrl: '',
      connection: null,
      message: 'Disponível só no app do Atlas.',
      config: { ...DEFAULT_COMFY_CONFIG },
      urlChanged: false,
    }),
    prepareLipsyncControlledTest: async () => ({
      readyToAuthorizeStart: false,
      readyToGenerateAfterConnect: false,
      dryRunStarts: true,
      autoShutdownImplemented: false as const,
      estimatedCostPerHr: null,
      preferredPod: null,
      scene: {
        refId: null,
        label: null,
        number: null,
        imagePath: null,
        audioPath: null,
        promptPreview: null,
        outputDir: null,
      },
      checks: [],
      blockers: ['Disponível só no app do Atlas.'],
      warnings: [],
      authorizationSteps: [],
      message: 'Disponível só no app do Atlas.',
    }),
    prepareGpuRecoveryValidation: async () => ({
      validation: {
        readyToAuthorizePaidRecovery: false,
        dryRunStarts: true,
        autoShutdownImplemented: false as const,
        batchProductionAllowed: false as const,
        estimatedCostPerHr: null,
        preferredPod: null,
        recovery: null,
        recommendedAction: 'none' as const,
        continuousBillingRisks: [],
        authorizationSteps: [],
        postSuccessReportFields: [],
        checks: [],
        blockers: ['Disponível só no app do Atlas.'],
        warnings: [],
        message: 'Disponível só no app do Atlas.',
      },
      autoShutdown: {
        implemented: false as const,
        enabledByDefault: false as const,
        stopAction: 'stop' as const,
        neverActions: ['terminate', 'delete', 'delete_volume'] as Array<
          'terminate' | 'delete' | 'delete_volume'
        >,
        waitForDownloads: true as const,
        graceSecondsAfterLastDownload: 30,
        triggers: [],
        safetyRules: [],
        uiRequirements: [],
        estimatedRiskWithoutIt: 'N/A',
        message: 'Disponível só no app do Atlas.',
      },
      fetchedAt: new Date().toISOString(),
      mutationCalls: 0 as const,
      paidOperationsExecuted: false as const,
    }),
    getCachedRunpodStatus: async () => null,
    getRunpodGpuSelectionState: async (): Promise<RunpodGpuSelectionLiveState> => ({
      updatedAt: new Date().toISOString(),
      source: 'idle',
      maxUsdPerHour: mockComfyConfig.runpodMaxUsdPerHour ?? RUNPOD_ABSOLUTE_MAX_USD_PER_HOUR,
      absoluteMaxUsdPerHour: RUNPOD_ABSOLUTE_MAX_USD_PER_HOUR,
      strategy: mockComfyConfig.runpodSelectionStrategy ?? DEFAULT_RUNPOD_SELECTION_STRATEGY,
      useNetworkVolume: mockComfyConfig.runpodUseNetworkVolume !== false,
      preferredStorageName: mockComfyConfig.runpodNetworkVolumeName || 'AtlasStudio-LTX23',
      workflowPreset: 'ltx-2.3-hq-a',
      minVramGb: 32,
      selectedGpu: null,
      dataCenterId: null,
      storageMode: 'none',
      storageSummary: null,
      realHourlyPriceUsd: null,
      priceConfirmed: false,
      selectionPriorityTier: null,
      selectionReason: null,
      selectionReasons: [],
      preparationPhase: 'idle',
      preparationMessage: 'Disponível no app desktop do Atlas.',
      waitingRetryAttempt: 0,
      nextRetryAtIso: null,
      downloadProgress: null,
      estimatedSessionCost: null,
      activeRunId: null,
      activeProjectName: null,
      eligibleCandidatesCount: 0,
      discardedCandidatesCount: 0,
      discardedHighlights: [],
      error: null,
    }),
    previewRunpodGpuSelection: async () => {
      const liveState = await mockApi.comfy.getRunpodGpuSelectionState()
      return {
        runpodApiKeyAvailable: false,
        plan: null,
        liveState: { ...liveState, error: 'Disponível só no app do Atlas.' },
        error: 'Disponível só no app do Atlas.',
      }
    },
    onRunpodGpuSelectionUpdated: () => () => undefined,
    getSavedLtxDetection: async () => ({
      detection: null,
      savedAt: null,
      inventoryVerifiedAt: null,
    }),
    bootstrapLtxEnvironment: async () => ({
      snapshot: null,
      detection: null,
      source: 'none' as const,
      inventoryFromCache: false,
      message: 'Disponível só no app do Atlas.',
    }),
    saveRunpodS3CredentialsAndBootstrap: async () => {
      throw new Error('Disponível só no app do Atlas.')
    },
    getLtxEnvironment: async () => ({
      dryRunOnly: true,
      accountFingerprint: null,
      templateImage: 'atlas-studio/comfyui-ltx2.3:pending-pin',
      templateTagPinned: false,
      containerPort: 8188,
      storageStrategy: 'undecided' as const,
      preferredDataCenterId: null,
      networkVolumeId: null,
      networkVolumeSizeGb: null,
      primaryGpuId: null,
      alternateGpuIds: [null, null] as [string | null, string | null],
      minVramGb: 16,
      recommendedVramGb: 24,
      maxUsdPerHour: null,
      preferredCloud: 'SECURE' as const,
      modelsMountPath: '/runpod-volume/models',
      comfyRootInContainer: '/ComfyUI',
      notes: '',
    }),
    saveLtxEnvironment: async () => {
      throw new Error('Disponível só no app do Atlas.')
    },
    diagnoseLtxEnvironment: async () => {
      throw new Error('Disponível só no app do Atlas.')
    },
    detectLtxEnvironment: async () => {
      throw new Error('Disponível só no app do Atlas.')
    },
    getRunpodS3Status: async () => ({ configured: false, accessKeyPreview: null }),
    saveRunpodS3Credentials: async () => {
      throw new Error('Disponível só no app do Atlas.')
    },
    start: async () => {
      throw new Error('O envio ao ComfyUI só funciona no app do Atlas.')
    },
    list: async () => [],
    latest: async () => null,
    pause: async () => null,
    resume: async () => null,
    cancel: async () => null,
    retryFailed: async () => null,
  },
  system: {
    copyText: async (text: string) => {
      await navigator.clipboard.writeText(text)
      return true
    },
    readText: async () => navigator.clipboard.readText(),
    openPath: async () => true,
    getDatabaseBackupStatus: async () => ({ folder: 'C:/Atlas/backups/automaticos', enabled: true, running: false, lastAt: '2026-12-22T14:30:00.000Z', lastSizeBytes: 13_585_000, count: 3, nextAt: '2026-12-25T14:30:00.000Z', error: null }),
    createDatabaseBackup: async () => ({ folder: 'C:/Atlas/backups/automaticos', enabled: true, running: false, lastAt: new Date().toISOString(), lastSizeBytes: 13_585_000, count: 3, nextAt: null, error: null }),
    listProcesses: async () => ({
      developerDiagnosticsMode: false,
      activeCount: 0,
      orphanWarnings: [],
      processes: [],
      updatedAt: new Date().toISOString(),
    }),
    cancelProcess: async () => false,
    clearProcessHistory: async () => ({
      developerDiagnosticsMode: false,
      activeCount: 0,
      orphanWarnings: [],
      processes: [],
      updatedAt: new Date().toISOString(),
    }),
    onProcessesUpdated: () => () => undefined,
  },
  updates: {
    status: async () => ({
      state: 'dev' as const,
      currentVersion: '1.24.0',
      availableVersion: null,
      releaseNotes: null,
      downloadPercent: null,
      errorMessage: null,
      packaged: false,
      autoCheckEnabled: true,
    }),
    check: async () => mockApi.updates.status(),
    download: async () => mockApi.updates.status(),
    install: async () => mockApi.updates.status(),
    onChanged: () => () => undefined,
  },
  flowStudio: {
    getStatus: async () => ({
      running: false,
      port: 47821,
      token: 'mock-token',
      extensionDir: null,
      extensionConnected: false,
      extensionVersion: null,
      flowTabReady: false,
      flowUrl: null,
      queueState: 'idle' as const,
      inFlightCount: 0,
      blockerReason: null,
      lastHeartbeatAt: null,
      activeProjectId: null,
    }),
    regenerateToken: async () => mockApi.flowStudio.getStatus(),
    setActiveProject: async () => null,
    getSnapshot: async () => null,
    updateQueueOptions: async () => null,
    upsertTag: async () => null,
    removeTag: async () => null,
    setTagOnAllScenes: async () => null,
    copyTagsFromProject: async () => null,
    syncFolder: async () => null,
    setFolderAutoApproval: async () => null,
    importPrompts: async () => null,
    updateScene: async () => null,
    resetStatuses: async () => null,
    clearScenes: async () => null,
    sendCommand: async () => false,
    openExtensionFolder: async () => '',
    onStatusChanged: () => () => undefined,
    onSnapshotChanged: () => () => undefined,
    onDownloadIngested: () => () => undefined,
  },
  flowVideo: (() => {
    type WorkspaceState = import('../src/shared/flowVideo').FlowVideoWorkspaceSnapshot
    type BatchState = import('../src/shared/flowVideo').FlowVideoBatch
    type SceneState = import('../src/shared/flowVideo').FlowVideoScene
    type ImageItemState = import('../src/shared/flowVideo').FlowProjectImageItem
    type ProviderConfigState = import('../src/shared/flowVideo').FlowProviderConfigSummary

    const mockSvgDataUrl = (label: string, accent: string) =>
      `data:image/svg+xml;utf8,${encodeURIComponent(
        `<svg xmlns="http://www.w3.org/2000/svg" width="1280" height="720" viewBox="0 0 1280 720"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#0d141b"/><stop offset="100%" stop-color="${accent}"/></linearGradient></defs><rect width="1280" height="720" fill="url(#g)"/><circle cx="640" cy="310" r="95" fill="none" stroke="#35bf9b" stroke-opacity="0.45" stroke-width="3"/><text x="640" y="370" text-anchor="middle" fill="#e5eef5" font-family="sans-serif" font-size="34" font-weight="600">${label}</text></svg>`,
      )}`

    let mockProviderMode: 'mock' | 'flowpilot' | 'atlas_flow' | 'mcp' = 'mock'
    let autoStartFlowPilot = true
    let flowpilotInstallDir: string | null = null

    const getProviderConfigState = (): ProviderConfigState => ({
      activeProviderId: mockProviderMode,
      mcpCommand: '',
      mcpArgs: [],
      localHttpUrl: 'http://127.0.0.1:47825',
      flowpilotHttpUrl: 'http://127.0.0.1:47820',
      hasToken: false,
      tokenHint: null,
      tokenSource: 'none',
      flowpilotTokenPath: '%APPDATA%\\FlowPilot\\token',
      autoStartFlowPilot,
      flowpilotInstallDir,
      flowpilotDetectedDir: null,
      flowpilotInstalled: false,
    })

    const mockCapabilities = (
      mode: 'mock' | 'flowpilot' | 'atlas_flow' | 'mcp' = 'mock',
    ): import('../src/shared/flowVideo').FlowProviderCapabilities => ({
      providerId: mode,
      providerKind: mode === 'mock' ? 'mock' : mode === 'atlas_flow' ? 'mcp_local' : mode === 'mcp' ? 'mcp_stdio' : 'local_http',
      providerLabel:
        mode === 'mock'
          ? 'Modo Simulado (Dev)'
          : 'Google Flow via FlowPilot (Offline no preview)',
      isMock: mode === 'mock',
      connected: mode === 'mock',
      authenticated: mode === 'mock',
      authHint:
        mode === 'mock'
          ? 'Modo simulado local ativo (sem consumo de créditos).'
          : 'Conecte o FlowPilot local no desktop Atlas.',
      supportsCancelJob: true,
      supportsQueuedCancelOnly: true,
      requiresFlowProjectSelection: mode !== 'mock',
      requiresUploadRightsConsent: true,
      acceptUploadRights: false,
      maxConcurrency: 1,
      maxReferenceImages: 4,
      maxReferenceSizeBytes: 10 * 1024 * 1024,
      supportedReferenceMimeTypes: ['image/png', 'image/jpeg', 'image/webp'],
      supportsPriority: false,
      priorities: [],
      directVideo: {
        supported: true,
        supportsReferenceImages: true,
        models: [
          {
            id: 'veo-3.1-fast',
            label: 'Veo 3.1 Fast (Mock)',
            supportsDirectVideo: true,
            supportsVideo: true,
            supportsReferenceImages: true,
            aspectRatios: ['16:9', '9:16', '1:1'],
            resolutions: ['720p', '1080p'],
            durations: [5, 8],
            maxImageVariants: 1,
          },
        ],
        durations: [5, 8],
        aspectRatios: ['16:9', '9:16', '1:1'],
        resolutions: ['720p', '1080p'],
      },
      image: {
        supported: true,
        supportsReferenceImages: true,
        models: [
          {
            id: 'nano-banana-2',
            label: 'Nano Banana 2 (Mock)',
            supportsImage: true,
            supportsReferenceImages: true,
            aspectRatios: ['16:9', '9:16', '1:1'],
            resolutions: ['1024px'],
            durations: [],
            maxImageVariants: 4,
          },
        ],
        aspectRatios: ['16:9', '9:16', '1:1'],
        maxVariants: 4,
      },
      imageToVideo: {
        supported: true,
        models: [
          {
            id: 'veo-3.1-i2v',
            label: 'Veo 3.1 Img→Video (Mock)',
            supportsImageToVideo: true,
            supportsVideo: true,
            supportsReferenceImages: false,
            aspectRatios: ['16:9', '9:16'],
            resolutions: ['720p', '1080p'],
            durations: [5, 8],
            maxImageVariants: 1,
          },
        ],
        durations: [5, 8],
        aspectRatios: ['16:9', '9:16'],
        resolutions: ['720p', '1080p'],
      },
      discoveredAt: new Date().toISOString(),
      flowProjects: [{ id: 'flow-demo-1', title: 'Clipe Principal', url: 'https://labs.google/fx/pt/tools/flow' }],
    })

    const workspaces = new Map<string, WorkspaceState>()
    const trashedScenesByProject = new Map<
      string,
      import('../src/shared/flowVideo').FlowTrashedSceneItem[]
    >()

    const ensureWorkspace = (projectId: string): WorkspaceState | null => {
      const proj = projects.find((p) => p.id === projectId)
      if (!proj) return null
      let ws = workspaces.get(projectId)
      if (!ws) {
        const now = new Date().toISOString()
        const batchId = `batch-${projectId}-1`
        const defaultSettings: import('../src/shared/flowVideo').FlowVideoGenerationSettings = {
          imageModel: 'nano-banana-2',
          videoModel: 'veo-3.1-fast',
          durationSec: 5,
          aspectRatio: '16:9',
          resolution: '720p',
          imageVariants: 1,
          priority: 'normal',
          maxCreditsPerJob: null,
        }
        const batch: BatchState = {
          id: batchId,
          projectId,
          title: 'Lote Principal',
          mode: 'direct_video',
          approvalPolicy: 'manual',
          batchWaitPolicy: 'wait_batch',
          concurrency: 1,
          providerId: mockProviderMode,
          flowProjectMode: 'create_new',
          flowProjectId: null,
          flowProjectTitle: proj.name,
          batchRefOverrides: { includeIds: [], excludeIds: [], snapshots: {} },
          defaultSettings,
          status: 'idle',
          scenes: [],
          createdAt: now,
          updatedAt: now,
        }
        const sampleRef: ImageItemState = {
          id: `ref-${projectId}-cantor`,
          projectId,
          name: 'Cantor Principal',
          tagKey: 'cantor',
          type: 'cantor',
          origin: 'flow_tag',
          localPath: mockSvgDataUrl('Ref: Cantor', '#173832'),
          exists: true,
          approvalStatus: 'approved',
          reusable: true,
          sceneNumber: null,
          fileHash: 'mock-cantor',
          fileSize: 1024,
          mimeType: 'image/svg+xml',
          uploadRightsConsented: false,
          createdAt: now,
          updatedAt: now,
        }
        ws = {
          projectId,
          projectName: proj.name,
          flowStatus: proj.flowStatus === 'paused' ? 'paused' : 'active',
          projectFolderPath: proj.projectFolderPath,
          capabilities: mockCapabilities(mockProviderMode),
          providerConfig: getProviderConfigState(),
          images: [sampleRef],
          batches: [batch],
          activeBatch: batch,
          trashedScenes: [],
          trashedAssets: [],
          updatedAt: now,
        }
        workspaces.set(projectId, ws)
      }
      ws.projectName = proj.name
      ws.flowStatus = proj.flowStatus === 'paused' ? 'paused' : 'active'
      ws.capabilities = mockCapabilities(mockProviderMode)
      ws.providerConfig = getProviderConfigState()
      ws.trashedScenes = trashedScenesByProject.get(projectId) ?? []
      ws.updatedAt = new Date().toISOString()
      return ws
    }

    const findBatchAndWs = (batchId: string) => {
      for (const ws of workspaces.values()) {
        const batch = ws.batches.find((b) => b.id === batchId)
        if (batch) return { ws, batch }
      }
      return null
    }

    return {
      getMusicPlan: async () => ({ plan: null, running: false, progress: null, percent: null, error: null }),
      analyzeMusic: async () => { throw new Error('Disponível no aplicativo desktop.') },
      exportMusicCuts: async () => { throw new Error('Disponível no aplicativo desktop.') },
      getWorkspace: async ({
        projectId,
        activeBatchId,
      }: {
        projectId: string
        activeBatchId?: string | null
      }) => {
        const ws = ensureWorkspace(projectId)
        if (!ws) return null
        if (activeBatchId) {
          const found = ws.batches.find((b) => b.id === activeBatchId)
          if (found) ws.activeBatch = found
        }
        return structuredClone(ws)
      },
      getCapabilities: async () => mockCapabilities(mockProviderMode),
      getProviderConfig: async () => getProviderConfigState(),
      updateProviderConfig: async (patch: {
        activeProviderId?: 'mock' | 'flowpilot' | 'atlas_flow' | 'mcp'
        autoStartFlowPilot?: boolean
        flowpilotInstallDir?: string | null
      }) => {
        if (patch.activeProviderId !== undefined) {
          mockProviderMode = patch.activeProviderId
        }
        if (patch.autoStartFlowPilot !== undefined) {
          autoStartFlowPilot = patch.autoStartFlowPilot
        }
        if (patch.flowpilotInstallDir !== undefined) {
          flowpilotInstallDir = patch.flowpilotInstallDir
        }
        return {
          config: getProviderConfigState(),
          capabilities: mockCapabilities(mockProviderMode),
        }
      },
      startFlowPilot: async () => ({
        started: false,
        alreadyRunning: false,
        installDir: flowpilotInstallDir,
        logPath: null,
        config: getProviderConfigState(),
        capabilities: mockCapabilities(mockProviderMode),
        error: 'No navegador preview, use o Modo Simulado ou abra o aplicativo Atlas Desktop.',
      }),
      stopFlowPilot: async () => ({
        stopped: false,
        wasRunning: false,
        capabilities: mockCapabilities(mockProviderMode),
      }),
      openFlowLogin: async () => ({
        launched: false,
        profileDir: null,
        message: 'Disponível no aplicativo Atlas Desktop.',
      }),
      runDoctor: async () => ({
        chromeRunning: false,
        connected: mockProviderMode === 'mock',
        signedIn: mockProviderMode === 'mock',
        profileDir: null,
        message: 'Modo Simulado ativo.',
        acceptUploadRights: false,
        flowpilotVersion: null,
      }),
      runSelftest: async () => ({ passed: true, checks: [], message: 'OK (Mock)' }),
      listFlowProjects: async () => [
        { id: 'flow-demo-1', title: 'Clipe Principal', url: 'https://labs.google/fx/pt/tools/flow' },
      ],
      getCredits: async () => null,
      listProjectMedia: async () => [],
      downloadExistingMedia: async () => {
        throw new Error('Disponível apenas no Atlas Desktop.')
      },
      syncImages: async ({ projectId }: { projectId: string }) => {
        const ws = ensureWorkspace(projectId)
        return ws ? structuredClone(ws.images) : []
      },
      updateImageMeta: async ({
        imageId,
        patch,
      }: {
        imageId: string
        patch: { approvalStatus?: 'approved' | 'pending' | 'rejected'; reusable?: boolean; uploadRightsConsented?: boolean }
      }) => {
        for (const ws of workspaces.values()) {
          const item = ws.images.find((i) => i.id === imageId)
          if (item) {
            Object.assign(item, patch, { updatedAt: new Date().toISOString() })
            return structuredClone(item)
          }
        }
        return null
      },
      createBatch: async (input: {
        projectId: string
        title?: string
        name?: string
        mode?: import('../src/shared/flowVideo').FlowVideoBatchMode
      }) => {
        const ws = ensureWorkspace(input.projectId)
        if (!ws) throw new Error('Projeto não encontrado.')
        const now = new Date().toISOString()
        const b: BatchState = {
          id: `batch-${Date.now()}`,
          projectId: input.projectId,
          title: input.title ?? input.name ?? 'Novo Lote',
          mode: input.mode ?? 'direct_video',
          approvalPolicy: 'manual',
          batchWaitPolicy: 'wait_batch',
          concurrency: 1,
          providerId: mockProviderMode,
          flowProjectMode: 'create_new',
          flowProjectId: null,
          flowProjectTitle: ws.projectName,
          batchRefOverrides: { includeIds: [], excludeIds: [], snapshots: {} },
          defaultSettings: ws.activeBatch?.defaultSettings ?? {
            imageModel: 'nano-banana-2',
            videoModel: 'veo-3.1-fast',
            durationSec: 5,
            aspectRatio: '16:9',
            resolution: '720p',
            imageVariants: 1,
            priority: 'normal',
            maxCreditsPerJob: null,
          },
          status: 'idle',
          scenes: [],
          createdAt: now,
          updatedAt: now,
        }
        ws.batches.unshift(b)
        ws.activeBatch = b
        return structuredClone(b)
      },
      updateBatch: async ({
        batchId,
        patch,
      }: {
        batchId: string
        patch: Partial<BatchState> & { applyVideoRefsToAllScenes?: boolean }
      }) => {
        const found = findBatchAndWs(batchId)
        if (!found) return null
        const { applyVideoRefsToAllScenes, ...batchPatch } = patch
        if (applyVideoRefsToAllScenes) {
          for (const scene of found.batch.scenes) {
            if (scene.mode !== 'image_only') scene.refOverrides = { includeIds: [], excludeIds: [], snapshots: {} }
          }
        }
        Object.assign(found.batch, batchPatch, { updatedAt: new Date().toISOString() })
        return structuredClone(found.batch)
      },
      importScenes: async ({
        batchId,
        entries,
        replaceExisting,
        preserveSceneNumbers,
        surface,
      }: {
        batchId: string
        entries: import('../src/shared/flowVideo').FlowBatchImportEntry[]
        replaceExisting?: boolean
        preserveSceneNumbers?: boolean
        surface?: FlowSceneSurface
      }) => {
        const found = findBatchAndWs(batchId)
        if (!found) return null
        const now = new Date().toISOString()
        const modeFor = (entry: import('../src/shared/flowVideo').FlowBatchImportEntry) => entry.mode ?? (surface === 'images' ? 'image_only' : found.batch.mode === 'image_then_animate' ? 'image_then_animate' : surface === 'videos' ? 'direct_video' : found.batch.mode === 'image_only' ? 'image_only' : 'direct_video')
        if (surface && entries.some(entry => !flowSceneMatchesSurface(modeFor(entry), surface))) throw new Error('A importação contém cenas de outra aba.')
        const scoped = surface ? flowSurfaceScenes(found.batch.scenes, surface) : found.batch.scenes
        if (preserveSceneNumbers) {
          if (replaceExisting) throw new Error('A preparação não permite substituir cenas existentes.')
          const used = new Set(found.ws.batches.flatMap(batch => batch.scenes.filter(scene => batch.id === batchId || scene.mode !== 'direct_video').map(scene => scene.sceneNumber)))
          for (const entry of entries) {
            if (!Number.isSafeInteger(entry.sceneNumber) || entry.sceneNumber <= 0 || used.has(entry.sceneNumber)) throw new Error('Número de cena inválido ou já existente.')
            used.add(entry.sceneNumber)
          }
        }
        if (replaceExisting) {
          if (surface) {
            if (scoped.some(scene => ['queued','generating_image','generating_video','paused'].includes(scene.status) || scene.jobs.some(job => job.reconciliationRequired || job.status==='queued' || job.status==='running'))) throw new Error('Conclua ou cancele as cenas desta aba antes de substituir.')
            const deleted = trashedScenesByProject.get(found.ws.projectId) ?? []
            deleted.unshift(...scoped.map(scene => ({scene, batchTitle:found.batch.title, deletedAt:now})))
            trashedScenesByProject.set(found.ws.projectId, deleted)
          }
          found.batch.scenes = surface ? found.batch.scenes.filter(scene => !flowSceneMatchesSurface(scene.mode, surface)) : []
        }
        const base = replaceExisting ? 0 : Math.max(0, ...scoped.map(scene => scene.sceneNumber))
        let imported = 0
        for (const entry of entries) {
          const idx = found.batch.scenes.length + 1
          const sc: SceneState = {
            id: `scene-${Date.now()}-${idx}`,
            batchId,
            projectId: found.ws.projectId,
            sceneNumber: preserveSceneNumbers || replaceExisting ? entry.sceneNumber || idx : base + ++imported,
            sortOrder: idx,
            mode: modeFor(entry),
            imagePrompt: entry.imagePrompt ?? '',
            motionPrompt: entry.motionPrompt ?? '',
            videoPrompt: entry.videoPrompt ?? '',
            status: 'draft',
            useApprovedImageId: null,
            selectedImageAssetId: null,
            selectedVideoAssetId: null,
            refOverrides: entry.refOverrides ?? { includeIds: [], excludeIds: [], snapshots: {} },
            settings: { ...found.batch.defaultSettings, ...(entry.musicTiming ? { musicTiming: entry.musicTiming } : {}), ...(entry.durationSec !== undefined ? { durationSec: entry.durationSec } : {}) },
            activeJobId: null,
            errorMessage: null,
            assets: [],
            jobs: [],
            createdAt: now,
            updatedAt: now,
          }
          found.batch.scenes.push(sc)
        }
        return structuredClone(found.batch)
      },
      addScene: async (input: {
        batchId: string
        mode?: import('../src/shared/flowVideo').FlowVideoSceneMode
        surface?: FlowSceneSurface
        imagePrompt?: string
        motionPrompt?: string
        videoPrompt?: string
        useApprovedImageId?: string | null
        refOverrides?: import('../src/shared/flowVideo').FlowRefScopeOverride
        settings?: Partial<import('../src/shared/flowVideo').FlowVideoGenerationSettings>
      }) => {
        const found = findBatchAndWs(input.batchId)
        if (!found) return null
        const now = new Date().toISOString()
        const idx = found.batch.scenes.length + 1
        const mode = input.mode ?? 'direct_video'
        const sceneNumber = Math.max(0, ...(input.surface ? flowSurfaceScenes(found.batch.scenes, input.surface) : found.batch.scenes).map(scene => scene.sceneNumber)) + 1
        const scene: SceneState = {
          id: `scene-${Date.now()}-${idx}`,
          batchId: found.batch.id,
          projectId: found.ws.projectId,
          sceneNumber,
          sortOrder: idx,
          mode,
          imagePrompt: input.imagePrompt ?? '',
          motionPrompt: input.motionPrompt ?? '',
          videoPrompt: input.videoPrompt ?? '',
          status: 'draft',
          useApprovedImageId: input.useApprovedImageId ?? null,
          selectedImageAssetId: null,
          selectedVideoAssetId: null,
          refOverrides: input.refOverrides ?? { includeIds: [], excludeIds: [], snapshots: {} },
          settings: { ...found.batch.defaultSettings, ...(input.settings ?? {}) },
          activeJobId: null,
          errorMessage: null,
          assets: [],
          jobs: [],
          createdAt: now,
          updatedAt: now,
        }
        found.batch.scenes.push(scene)
        found.batch.updatedAt = now
        return structuredClone(found.batch)
      },
      updateScene: async ({
        sceneId,
        patch,
      }: {
        sceneId: string
        patch: Partial<SceneState>
      }) => {
        for (const ws of workspaces.values()) {
          for (const batch of ws.batches) {
            const sc = batch.scenes.find((s) => s.id === sceneId)
            if (sc) {
              Object.assign(sc, patch, { updatedAt: new Date().toISOString() })
              return structuredClone(sc)
            }
          }
        }
        return null
      },
      duplicateScene: async (sceneId: string, surface?: FlowSceneSurface) => {
        for (const ws of workspaces.values()) {
          for (const batch of ws.batches) {
            const sc = batch.scenes.find((s) => s.id === sceneId)
            if (sc) {
              const clone = structuredClone(sc)
              clone.id = `scene-${Date.now()}-dup`
              clone.sceneNumber = Math.max(0, ...(surface ? flowSurfaceScenes(batch.scenes, surface) : batch.scenes).map(scene => scene.sceneNumber)) + 1
              clone.sortOrder = batch.scenes.length + 1
              clone.status = 'draft'
              clone.assets = []
              clone.jobs = []
              batch.scenes.push(clone)
              return structuredClone(batch)
            }
          }
        }
        return null
      },
      reorderScenes: async ({ batchId, orderedSceneIds, surface }: { batchId: string; orderedSceneIds: string[]; surface?: FlowSceneSurface }) => {
        const found = findBatchAndWs(batchId)
        if (!found) return null
        const byId = new Map(found.batch.scenes.map((s) => [s.id, s]))
        if (surface) {
          const scoped = flowSurfaceScenes(found.batch.scenes, surface)
          const ids = new Set(scoped.map(scene => scene.id))
          if (orderedSceneIds.length !== ids.size || new Set(orderedSceneIds).size !== ids.size || orderedSceneIds.some(id => !ids.has(id))) throw new Error('Ordem de cenas inválida.')
          const slots = scoped.map(scene => scene.sortOrder)
          orderedSceneIds.forEach((id, i) => { byId.get(id)!.sortOrder = slots[i]! })
          found.batch.scenes.sort((a,b) => a.sortOrder - b.sortOrder)
          return structuredClone(found.batch)
        }
        found.batch.scenes = orderedSceneIds
          .map((id, i) => {
            const sc = byId.get(id)
            if (!sc) return null
            sc.sortOrder = i + 1
            sc.sceneNumber = i + 1
            return sc
          })
          .filter((s): s is SceneState => Boolean(s))
        return structuredClone(found.batch)
      },
      removeScenes: async ({ batchId, sceneIds }: { batchId: string; sceneIds: string[] }) => {
        const found = findBatchAndWs(batchId)
        if (!found) return null
        found.batch.scenes = found.batch.scenes.filter((s) => !sceneIds.includes(s.id))
        return structuredClone(found.batch)
      },
      startBatch: async ({
        batchId,
        onlySceneIds,
        bulk,
      }: {
        batchId: string
        onlySceneIds?: string[]
        bulk?: boolean
      }) => {
        const found = findBatchAndWs(batchId)
        if (!found) return null
        const now = new Date().toISOString()
        const targetSet = onlySceneIds ? new Set(onlySceneIds) : null
        if (bulk) found.batch.concurrency = 3
        for (const sc of found.batch.scenes) {
          if (targetSet && !targetSet.has(sc.id)) continue
          if (!['draft', 'paused', 'failed', 'cancelled'].includes(sc.status)) continue
          if (sc.jobs.some(job => job.reconciliationRequired)) continue
          const isImg = sc.mode === 'image_only' || (sc.mode === 'image_then_animate' && !sc.selectedImageAssetId)
          const count = isImg ? Math.max(1, Math.min(4, sc.settings.imageVariants || 1)) : 1
          let firstAssetId: string | null = null
          for (let v = 0; v < count; v++) {
            const assetId = `asset-${Date.now()}-${sc.sceneNumber}-${v + 1}`
            if (!firstAssetId) firstAssetId = assetId
            sc.assets.push({
              id: assetId,
              projectId: found.ws.projectId,
              batchId: found.batch.id,
              sceneId: sc.id,
              jobId: `job-${Date.now()}`,
              kind: isImg ? 'generated_image' : 'direct_video',
              version: sc.assets.length + 1,
              filePath: isImg
                ? mockSvgDataUrl(
                    `Cena ${String(sc.sceneNumber).padStart(2, '0')} · v${sc.assets.length + 1}`,
                    '#1b3545',
                  )
                : '',
              mimeType: isImg ? 'image/svg+xml' : 'video/mp4',
              fileSize: 2048,
              isMock: true,
              approvalStatus: v === 0 ? 'approved' : 'pending',
              sourceImageAssetId: null,
              metadata: {},
              createdAt: now,
            })
          }
          if (isImg) sc.selectedImageAssetId = firstAssetId
          else sc.selectedVideoAssetId = firstAssetId
          sc.status = sc.mode === 'image_then_animate' && isImg ? 'waiting_image_approval' : 'completed'
        }
        return structuredClone(found.batch)
      },
      pauseBatch: async (batchId: string, sceneIds?: string[]) => {
        const found = findBatchAndWs(batchId)
        if (!found) return null
        for (const scene of found.batch.scenes) if ((!sceneIds || sceneIds.includes(scene.id)) && scene.status === 'queued') scene.status = 'paused'
        if (!sceneIds || !found.batch.scenes.some(scene => ['queued','generating_image','generating_video'].includes(scene.status))) found.batch.status = 'paused'
        return structuredClone(found.batch)
      },
      resumeBatch: async (batchId: string, sceneIds?: string[]) => {
        const found = findBatchAndWs(batchId)
        if (!found) return null
        for (const scene of found.batch.scenes) if ((!sceneIds || sceneIds.includes(scene.id)) && scene.status === 'paused') scene.status = 'queued'
        found.batch.status = 'running'
        return structuredClone(found.batch)
      },
      cancelPendingOrActive: async ({batchId,sceneIds}: {batchId:string;sceneIds?:string[]}) => {
        const found = findBatchAndWs(batchId)
        if (!found) return null
        for (const scene of found.batch.scenes) if ((!sceneIds || sceneIds.includes(scene.id)) && ['draft','queued','paused'].includes(scene.status)) scene.status = 'cancelled'
        return structuredClone(found.batch)
      },
      retryFailed: async () => null,
      regenerateScene: async ({ sceneId }: { sceneId: string }) => {
        for (const ws of workspaces.values()) {
          for (const batch of ws.batches) {
            const sc = batch.scenes.find((s) => s.id === sceneId)
            if (sc) {
              const assetId = `asset-regen-${Date.now()}`
              sc.assets.push({
                id: assetId,
                projectId: ws.projectId,
                batchId: batch.id,
                sceneId: sc.id,
                jobId: `job-${Date.now()}`,
                kind: 'generated_image',
                version: sc.assets.length + 1,
                filePath: mockSvgDataUrl(`Cena ${String(sc.sceneNumber).padStart(2, '0')} · Nova Versão`, '#1d3c2e'),
                mimeType: 'image/svg+xml',
                fileSize: 2048,
                isMock: true,
                approvalStatus: 'approved',
                sourceImageAssetId: null,
                metadata: {},
                createdAt: new Date().toISOString(),
              })
              sc.selectedImageAssetId = assetId
              sc.status = 'completed'
              return structuredClone(batch)
            }
          }
        }
        return null
      },
      approveSceneImage: async ({ sceneId, assetId }: { sceneId: string; assetId: string }) => {
        for (const ws of workspaces.values()) {
          for (const batch of ws.batches) {
            const sc = batch.scenes.find((s) => s.id === sceneId)
            if (sc) {
              sc.selectedImageAssetId = assetId
              sc.status = 'completed'
              return structuredClone(batch)
            }
          }
        }
        return null
      },
      rejectSceneImage: async () => null,
      selectSceneVideoVersion: async () => null,
      confirmReconciliation: async () => null,
      getDownloadOptions: async () => { throw new Error('Downloads locais estão disponíveis apenas no Atlas instalado.') },
      downloadProjectAssets: async () => { throw new Error('Downloads locais estão disponíveis apenas no Atlas instalado.') },
      enqueueProjectDownloads: async () => { throw new Error('Downloads locais estão disponíveis apenas no Atlas instalado.') },
      listDownloadTasks: async () => [],
      exportAsset: async () => null,
      exportBatch: async () => ({ exportedFiles: [], exportDir: '' }),
      listProjectSummaries: async () =>
        projects.map((p) => {
          const ws = workspaces.get(p.id)
          const allAssets = ws ? ws.batches.flatMap((b) => b.scenes.flatMap((s) => s.assets)) : []
          const firstCover = allAssets.find((a) => a.kind === 'generated_image')?.filePath ?? null
          return {
            projectId: p.id,
            name: p.name,
            workspace: p.workspace === 'flow' ? ('flow' as const) : ('music' as const),
            flowStatus: p.flowStatus === 'paused' ? ('paused' as const) : ('active' as const),
            channelName: p.channelName ?? null,
            projectFolderPath: p.projectFolderPath,
            folderExists: Boolean(p.folderExists),
            coverImagePath: null,
            coverDataUrl: firstCover ?? p.scheduledVideoThumbnailDataUrl ?? null,
            sceneCount: ws ? ws.batches.reduce((acc, b) => acc + b.scenes.length, 0) : 0,
            imageCount: allAssets.filter((a) => a.kind === 'generated_image').length,
            videoCount: allAssets.filter((a) => a.kind !== 'generated_image').length,
            activeBatchStatus: ws?.activeBatch?.status ?? null,
            flowProjectMode: ws?.activeBatch?.flowProjectMode ?? ('unspecified' as const),
            flowProjectId: ws?.activeBatch?.flowProjectId ?? null,
            flowProjectTitle: ws?.activeBatch?.flowProjectTitle ?? null,
            createdAt: p.createdAt,
            updatedAt: p.updatedAt,
          }
        }),
      getDefaultProjectRoot: async () => settings.projectsRoot || 'C:\\AtlasStudio\\Musica',
      createFlowProject: async (input: { name: string; projectFolderPath?: string | null }) => {
        const created = await mockApi.projects.create({
          name: input.name,
          projectType: 'music',
          projectFolderPath: input.projectFolderPath ?? null,
          workspace: 'flow',
        })
        ensureWorkspace(created.id)
        return created
      },
      duplicateFlowProject: async (projectId: string) => {
        const src = projects.find((p) => p.id === projectId)
        if (!src) return null
        const dup = await mockApi.projects.create({
          name: `${src.name} (Cópia)`,
          projectType: 'music',
          projectFolderPath: src.projectFolderPath,
          workspace: 'flow',
        })
        ensureWorkspace(dup.id)
        return dup
      },
      softDeleteScene: async (sceneId: string) => {
        for (const [projectId, ws] of workspaces.entries()) {
          for (const batch of ws.batches) {
            const idx = batch.scenes.findIndex((s) => s.id === sceneId)
            if (idx >= 0) {
              const [removed] = batch.scenes.splice(idx, 1)
              const list = trashedScenesByProject.get(projectId) ?? []
              list.unshift({
                scene: removed,
                batchTitle: batch.title,
                deletedAt: new Date().toISOString(),
              })
              trashedScenesByProject.set(projectId, list)
              return structuredClone(ensureWorkspace(projectId))
            }
          }
        }
        return null
      },
      restoreScene: async (sceneId: string) => {
        for (const [projectId, list] of trashedScenesByProject.entries()) {
          const idx = list.findIndex((t) => t.scene.id === sceneId)
          if (idx >= 0) {
            const [item] = list.splice(idx, 1)
            const ws = ensureWorkspace(projectId)
            const batch = ws?.activeBatch ?? ws?.batches[0]
            if (ws && batch) {
              batch.scenes.push({
                ...item.scene,
                status: 'draft',
                updatedAt: new Date().toISOString(),
              })
            }
            return structuredClone(ws)
          }
        }
        return null
      },
      purgeScene: async (sceneId: string) => {
        for (const [projectId, list] of trashedScenesByProject.entries()) {
          trashedScenesByProject.set(
            projectId,
            list.filter((t) => t.scene.id !== sceneId),
          )
          return structuredClone(ensureWorkspace(projectId))
        }
        return null
      },
      softDeleteAsset: async () => null,
      restoreAsset: async () => null,
      purgeAsset: async () => null,
      onWorkspaceChanged: () => () => undefined,
    }
  })(),
  aiStudio: {
    listHub: async () => ({
      runs: [],
      musicProjects: [],
      artists: [],
    }),
    createRun: async () => {
      throw new Error('AI Studio indisponível no modo mock. Execute o aplicativo Electron.')
    },
    getWorkspace: async () => {
      throw new Error('AI Studio indisponível no modo mock. Execute o aplicativo Electron.')
    },
    syncWorkspace: async () => {
      throw new Error('AI Studio indisponível no modo mock. Execute o aplicativo Electron.')
    },
    runMusicAnalysis: async () => {
      throw new Error('AI Studio indisponível no modo mock.')
    },
    confirmMusicStructure: async () => {
      throw new Error('AI Studio indisponível no modo mock.')
    },
    generateCreativeConcepts: async () => {
      throw new Error('AI Studio indisponível no modo mock.')
    },
    updateCaptionCue: async () => {
      throw new Error('AI Studio indisponível no modo mock.')
    },
    exportCaptions: async () => {
      throw new Error('AI Studio indisponível no modo mock.')
    },
    approveConcept: async () => {
      throw new Error('AI Studio indisponível no modo mock.')
    },
    runArtDirection: async () => {
      throw new Error('AI Studio indisponível no modo mock.')
    },
    planStoryboard: async () => {
      throw new Error('AI Studio indisponível no modo mock.')
    },
    updateReferencePrompt: async () => {
      throw new Error('AI Studio indisponível no modo mock.')
    },
    startReferenceBatch: async () => {
      throw new Error('AI Studio indisponível no modo mock.')
    },
    pauseReferenceBatch: async () => {
      throw new Error('AI Studio indisponível no modo mock.')
    },
    resumeReferenceBatch: async () => {
      throw new Error('AI Studio indisponível no modo mock.')
    },
    cancelReferenceBatch: async () => {
      throw new Error('AI Studio indisponível no modo mock.')
    },
    startSceneFrameBatch: async () => {
      throw new Error('AI Studio indisponível no modo mock.')
    },
    pauseSceneFrameBatch: async () => {
      throw new Error('AI Studio indisponível no modo mock.')
    },
    resumeSceneFrameBatch: async () => {
      throw new Error('AI Studio indisponível no modo mock.')
    },
    cancelSceneFrameBatch: async () => {
      throw new Error('AI Studio indisponível no modo mock.')
    },
    approveAndLockReference: async () => {
      throw new Error('AI Studio indisponível no modo mock.')
    },
    rejectReference: async () => {
      throw new Error('AI Studio indisponível no modo mock.')
    },
    importManualReference: async () => {
      throw new Error('AI Studio indisponível no modo mock.')
    },
    updateScenePrompt: async () => {
      throw new Error('AI Studio indisponível no modo mock.')
    },
    validateRunPrompts: async () => ({ valid: true, issues: [], sceneReports: [] }),
    getManualFlowKit: async () => {
      throw new Error('AI Studio indisponível no modo mock.')
    },
    exportManualFlowKit: async () => {
      throw new Error('AI Studio indisponível no modo mock.')
    },
    importManualSceneAsset: async () => {
      throw new Error('AI Studio indisponível no modo mock.')
    },
    reviewSceneAsset: async () => {
      throw new Error('AI Studio indisponível no modo mock.')
    },
    enqueueGeneration: async () => {
      throw new Error('AI Studio indisponível no modo mock.')
    },
    enqueueLipsyncBatch: async () => {
      throw new Error('AI Studio indisponível no modo mock.')
    },
    ensurePersistentLtx25Volume: async () => {
      throw new Error('AI Studio indisponível no modo mock.')
    },
    pauseRun: async () => {
      throw new Error('AI Studio indisponível no modo mock.')
    },
    resumeRun: async () => {
      throw new Error('AI Studio indisponível no modo mock.')
    },
    finalizeRun: async () => {
      throw new Error('AI Studio indisponível no modo mock.')
    },
    reopenRun: async () => {
      throw new Error('AI Studio indisponível no modo mock.')
    },
    cancelPendingJobs: async () => {
      throw new Error('AI Studio indisponível no modo mock.')
    },
    reconcileExternalJob: async () => {
      throw new Error('AI Studio indisponível no modo mock.')
    },
    assembleNativeTimeline: async () => {
      throw new Error('AI Studio indisponível no modo mock.')
    },
    exportLocalPreview: async () => {
      throw new Error('AI Studio indisponível no modo mock.')
    },
    checkProvidersHealth: async () => ({
      checkedAt: new Date().toISOString(),
      flowPilot: {
        healthy: false,
        httpUrl: 'http://127.0.0.1:43111',
        compatRevision: null,
        flowBalanceCredits: null,
        imageModels: [],
        videoModels: [],
        error: 'Modo mock',
      },
      runpodComfy: {
        runpodApiKeyAvailable: false,
        comfyDirectUrlAvailable: false,
        pod: null,
        watchdogLeases: [],
        error: 'Modo mock',
      },
      antigravity: { available: false, note: 'Modo mock' },
    }),
    listFlowImageModels: async () => ({
      connected: false,
      authenticated: false,
      discoveredLive: false,
      defaultModel: 'Nano Banana Pro',
      flowBalanceCredits: null,
      models: [
        {
          id: 'Nano Banana Pro',
          label: 'Nano Banana Pro',
          credits: null,
          estimatedCredits: null,
          creditsSource: 'unknown' as const,
          pricingStatus: 'unknown' as const,
          aspectRatios: ['16:9', '9:16', '4:3', '1:1', '3:4'],
          availableInFlow: false,
          discoveredFromFlowPilot: false,
          description: 'Máxima fidelidade facial, detalhes finos, tatuagens e consistência visual.',
        },
        {
          id: 'Nano Banana 2.1',
          label: 'Nano Banana 2.1',
          credits: null,
          estimatedCredits: null,
          creditsSource: 'unknown' as const,
          pricingStatus: 'unknown' as const,
          aspectRatios: ['16:9', '9:16', '4:3', '1:1', '3:4'],
          availableInFlow: false,
          discoveredFromFlowPilot: false,
          description: 'Nova geração ágil do Google Flow com equilíbrio entre fidelidade e velocidade.',
        },
      ],
      checkedAt: new Date().toISOString(),
      warning: 'Modo mock — custo desconhecido até conectar ao FlowPilot.',
    }),
    getFlowAccountCapabilities: async () => ({
      checkedAt: new Date().toISOString(),
      lastVerifiedAt: null,
      sourceStatus: 'unverified' as const,
      fromCache: false,
      refreshingInBackground: false,
      liveVerificationError: null,
      staleAgeSec: null,
      trigger: 'manual_refresh' as const,
      connected: false,
      authenticated: false,
      discoveredLive: false,
      accountLabel: 'Desconectada (modo mock)',
      profileDir: null,
      accountFingerprint: null,
      accountChangedSinceLastCheck: false,
      flowPilotVersion: null,
      flowBalanceCredits: null,
      flowBalanceReadAt: null,
      limits: {
        maxConcurrency: 1,
        maxReferenceImages: 10,
        maxOutputsPerJob: 4,
        maxCreditsPerJob: null,
        monthlyCreditLimit: null,
        monthTotalCredits: null,
        remainingMonthlyCredits: null,
      },
      imageModels: [],
      videoModels: [],
      benefits: {
        lowerPriorityAvailable: false,
        lowerPriorityModels: [],
        lowerPriorityFreeModels: [],
        omniAvailable: false,
        omniModels: [],
        hasConfirmedFreeImageModels: false,
        hasConfirmedFreeVideoModels: false,
        freeModalities: [],
        paidModalities: [],
        unknownCostModalities: [],
      },
      resolutions: {
        imageAspectRatios: [],
        videoResolutions: [],
        upscaleOptions: [],
      },
      warning: 'Modo mock',
    }),
    updateRunSettings: async () => {
      throw new Error('AI Studio indisponível no modo mock.')
    },
    reviewMemory: async () => {
      throw new Error('AI Studio indisponível no modo mock.')
    },
    listArtistIdentities: async () => [],
    getArtistIdentity: async () => {
      throw new Error('Identidade visual do artista indisponível no modo mock.')
    },
    saveArtistIdentity: async () => {
      throw new Error('Identidade visual do artista indisponível no modo mock.')
    },
    uploadArtistIdentityImage: async () => {
      throw new Error('Identidade visual do artista indisponível no modo mock.')
    },
    interpretArtistSheet: async () => {
      throw new Error('Interpretação de pranchas indisponível no modo mock.')
    },
    saveManualSheetCrop: async () => {
      throw new Error('Recorte manual indisponível no modo mock.')
    },
    removeExtractedSheetCrop: async () => {
      throw new Error('Remoção de recorte indisponível no modo mock.')
    },
    removeArtistReferenceImage: async () => {
      throw new Error('Identidade visual do artista indisponível no modo mock.')
    },
    reviewArtistMemory: async () => {
      throw new Error('Identidade visual do artista indisponível no modo mock.')
    },
    onRunUpdated: () => () => undefined,
    onAsyncJobUpdated: () => () => undefined,
    onFlowAccountCapabilitiesUpdated: () => () => undefined,
  },
  creativeRuntime: {
    getSnapshot: async () => ({
      schemaVersion: 1 as const,
      generatedAt: new Date().toISOString(),
      runtimeHome: 'D:\\AtlasStudio-CreativeRuntime',
      paths: {
        rootDir: 'D:\\AtlasStudio-CreativeRuntime',
        envsDir: 'D:\\AtlasStudio-CreativeRuntime\\envs',
        pythonVisionEnvDir: 'D:\\AtlasStudio-CreativeRuntime\\envs\\python-vision',
        nodeMotionEnvDir: 'D:\\AtlasStudio-CreativeRuntime\\envs\\node-motion',
        remotionEnvDir: 'D:\\AtlasStudio-CreativeRuntime\\envs\\remotion',
        cacheDir: 'D:\\AtlasStudio-CreativeRuntime\\cache',
        uvCacheDir: 'D:\\AtlasStudio-CreativeRuntime\\cache\\uv',
        npmCacheDir: 'D:\\AtlasStudio-CreativeRuntime\\cache\\npm',
        modelsDir: 'D:\\AtlasStudio-CreativeRuntime\\models',
        assetsDir: 'D:\\AtlasStudio-CreativeRuntime\\assets',
        fontsDir: 'D:\\AtlasStudio-CreativeRuntime\\assets\\fonts',
        lutsDir: 'D:\\AtlasStudio-CreativeRuntime\\assets\\luts',
        texturesDir: 'D:\\AtlasStudio-CreativeRuntime\\assets\\textures',
        toolsDir: 'D:\\AtlasStudio-CreativeRuntime\\tools',
        registryDir: 'D:\\AtlasStudio-CreativeRuntime\\registry',
        registryStateFile: 'D:\\AtlasStudio-CreativeRuntime\\registry\\runtime-state.json',
        jobsDir: 'D:\\AtlasStudio-CreativeRuntime\\jobs',
        workspacesDir: 'D:\\AtlasStudio-CreativeRuntime\\workspaces',
        demosDir: 'D:\\AtlasStudio-CreativeRuntime\\demos',
      },
      hardware: {
        platform: 'win32',
        arch: 'x64',
        cpuModel: 'Mock CPU',
        cpuCores: 4,
        ramTotalGb: 16,
        ramFreeGb: 8,
        gpuName: null,
        gpuVramMb: null,
        gpuDriverVersion: null,
        runtimeDriveFreeGb: 500,
        nodeVersion: 'v24.0.0',
        pythonAvailable: false,
        pythonVersion: null,
        uvAvailable: false,
        chromiumAvailable: true,
        chromiumPath: null,
        blenderAvailable: false,
        blenderPath: null,
      },
      resources: [],
      summary: {
        totalResources: 0,
        installedCount: 0,
        integratedCount: 0,
        validatedCount: 0,
        productionReadyCount: 0,
        readyCount: 0,
        availableToPrepareCount: 0,
        unavailableCount: 0,
        totalInstalledBytes: 0,
      },
    }),
    prepareDependency: async (input: { dependencyId: string }) => ({
      ok: false,
      dependencyId: input.dependencyId,
      resourceId: input.dependencyId,
      version: null,
      reusedExisting: false,
      sharedInstallPath: null,
      productionWorkspacePath: null,
      validationPassed: false,
      validationDetail: 'Modo mock',
      steps: [],
      totalElapsedMs: 0,
      error: 'Indisponível no modo mock.',
    }),
    listJobs: async () => ({
      jobs: [],
      budget: {
        cpuCores: 4,
        ramFreeGb: 8,
        maxConcurrentHeavyCpu: 2,
        maxConcurrentLightIo: 8,
        maxConcurrentProductions: 'unlimited' as const,
        activeHeavyCount: 0,
        activeLightCount: 0,
        queuedCount: 0,
      },
    }),
    cancelJob: async () => false,
    getMcpStatus: async () => ({ servers: [], ecosystemAudit: [] }),
    listReusableRecipes: async () => [],
    listRemotionCompositions: async () => [],
    getRemotionComposition: async () => null,
    renderRemotionComposition: async () => ({
      ok: false,
      manifest: null,
      inspection: null,
      editorAssetId: null,
      placedClipId: null,
      error: 'Remotion indisponível no modo preview web.',
    }),
    deleteRemotionComposition: async () => ({ deleted: 0 }),
  },
  aiModels: {
    getSnapshot: async () => mockAiModels(),
    listUsage: async (): Promise<AiUsageEntry[]> => [],
    setEnabled: async (enabled: boolean) => {
      mockAiModelsEnabled = enabled
      return mockAiModels()
    },
    setAutoRotate: async (autoRotate: boolean) => {
      mockAiModelsAutoRotate = autoRotate
      return mockAiModels()
    },
    saveKey: async () => {
      throw new Error('Armazenamento seguro indisponível no modo mock.')
    },
    clearKey: async () => {
      throw new Error('Armazenamento seguro indisponível no modo mock.')
    },
    testProvider: async (_provider: AiProviderId): Promise<AiTestResult> => {
      throw new Error('Teste de rede indisponível no modo mock.')
    },
    syncCatalog: async () => {
      throw new Error('Catálogo indisponível no modo mock.')
    },
  },
  stockMedia: {
    getSnapshot: async () => ({
      encryptionAvailable: true,
      encryptionBackendNote: 'Modo mock (simulado)',
      pexels: {
        provider: 'pexels' as const,
        name: 'Pexels',
        configured: false,
        storageMode: 'absent' as const,
        maskedHint: null,
        fingerprint: 'none',
        officialKeyUrl: 'https://www.pexels.com/api/',
        licenseSummary: 'Pexels License (uso comercial gratuito).',
        attributionPolicy: 'Atribuição recomendada.',
        cachePolicy: null,
        lastTest: null,
      },
      pixabay: {
        provider: 'pixabay' as const,
        name: 'Pixabay',
        configured: false,
        storageMode: 'absent' as const,
        maskedHint: null,
        fingerprint: 'none',
        officialKeyUrl: 'https://pixabay.com/api/docs/',
        licenseSummary: 'Pixabay Content License (uso comercial gratuito).',
        attributionPolicy: 'Atribuição opcional registrada no ledger.',
        cachePolicy: 'Cache local de 24h.',
        lastTest: null,
      },
      wikimediaCommons: {
        enabled: true,
        requiresApiKey: false as const,
        officialDocsUrl: 'https://commons.wikimedia.org/wiki/Commons:API',
        licenseSummary: 'CC0, Domínio Público e CC-BY.',
        attributionPolicy: 'Atribuição obrigatória em CC-BY.',
        lastTest: null,
      },
      personalLibraries: [],
      updatedAt: new Date().toISOString(),
    }),
    saveApiKey: async () => {
      throw new Error('Armazenamento seguro indisponível no modo mock.')
    },
    clearApiKey: async () => {
      throw new Error('Armazenamento seguro indisponível no modo mock.')
    },
    testConnection: async () => {
      throw new Error('Teste de rede indisponível no modo mock.')
    },
    setWikimediaEnabled: async () => {
      throw new Error('Indisponível no modo mock.')
    },
    addPersonalLibrary: async () => {
      throw new Error('Indisponível no modo mock.')
    },
    removePersonalLibrary: async () => {
      throw new Error('Indisponível no modo mock.')
    },
    search: async () => ({ candidates: [], rejectedCount: 0, sourceDiagnostics: [] }),
  },
  localEnv: {
    getStatus: async () => ({
      checkedAt: new Date().toISOString(),
      overallReady: true,
      ffmpeg: { ready: true, bundled: true, path: 'resources/ffmpeg.exe' },
      flowPilot: {
        ready: true,
        bundled: true,
        version: '0.1.5',
        installDir: 'resources/flowpilot',
        chromeDetected: true,
        chromePath: 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
      },
      uv: { ready: true, bundled: true, path: 'resources/tools/uv/uv.exe' },
      audioEngine: {
        ready: true,
        managedByAtlas: true,
        installHome: 'C:\\Users\\Demo\\.atlas-studio\\audio-runtime',
        pythonReady: true,
        pythonVersion: '3.11.11',
        pythonPath: 'C:\\Users\\Demo\\.atlas-studio\\audio-runtime\\venv\\Scripts\\python.exe',
        fasterWhisperReady: true,
        demucsReady: true,
        cachedWhisperModels: ['small'],
        demucsModelReady: true,
        gpuDetected: false,
        gpuName: null,
      },
      installProgress: {
        running: false,
        phase: 'idle' as const,
        percent: 0,
        message: '',
        detail: null,
        startedAt: null,
        finishedAt: null,
        error: null,
      },
    }),
    installAudio: async () => {
      throw new Error('Instalação de runtime indisponível no modo mock.')
    },
    cancelInstall: async () => false,
    onProgress: () => () => undefined,
  },
  voice: {
    status: async () => ({
      ready: false,
      pythonAvailable: false,
      fasterWhisperAvailable: false,
      cachedModels: [],
      recommendedModel: 'small',
      detail: 'Transcrição local de áudio disponível no aplicativo desktop.',
    }),
    transcribe: async () => {
      throw new Error('Transcrição de voz disponível no aplicativo desktop.')
    },
    deleteClip: async () => false,
    speak: async () => {
      throw new Error('Voz disponível no aplicativo desktop.')
    },
  },
}
