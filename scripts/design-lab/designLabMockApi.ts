/**
 * Atlas Studio — Design Lab Mock API
 * Camada interativa isolada para vitrine e capturas comparativas do Design Lab.
 * Nenhuma operação externa (Flow, ComfyUI, RunPod, Supabase) é executada.
 */
import { mockApi as baseMockApi } from '../../mocks/mockApi'
import {
  DESIGN_LAB_ARTIST_IDENTITIES,
  DESIGN_LAB_ARTIST_IDENTITY_SNAPSHOTS,
  DESIGN_LAB_CHANNELS,
  DESIGN_LAB_EDITOR_ASSETS,
  DESIGN_LAB_EDITOR_PROJECT,
  DESIGN_LAB_HUB,
  DESIGN_LAB_IDS,
  DESIGN_LAB_TASKS,
  DESIGN_LAB_VIDEOS,
  DESIGN_LAB_WAVEFORM,
  DESIGN_LAB_WORKSPACE,
} from './designLabFixture'
import { partituraMedia } from './designLabPartitura'
import { firstExperienceKey } from '../../src/renderer/lib/firstExperience'

const MEDIA_ROOT = 'D:\\Projetos\\AtlasStudio-Design-Data\\fixtures\\media'
const mediaPath = (name: string) => `${MEDIA_ROOT}\\${name}`
const mediaUrl = (name: string) => `atlas-media://local/?p=${encodeURIComponent(mediaPath(name))}`

// Garante que a vitrine abra diretamente no estúdio (sem bloquear em tours ou splashes legados)
// e semeia ledger isolado de demonstração para o módulo Financeiro.
try {
  const d = new Date()
  const today = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
  // `?abertura=filme|premiere|saudacao` mostra uma das entradas; sem o parâmetro, todas contam como já vistas.
  const opening = new URLSearchParams(location.search).get('abertura')
  const seen = (key: string, value: string, show: boolean) => (show ? localStorage.removeItem(key) : localStorage.setItem(key, value))
  seen('atlas.premiere.v2.0', '1', opening === 'premiere')
  seen('atlas.welcomeShown', today, opening === 'saudacao')
  seen(firstExperienceKey('mock-author'), new Date().toISOString(), opening === 'filme')
  if (!localStorage.getItem('atlas.finance.ledger.v2')) {
    localStorage.setItem(
      'atlas.finance.ledger.v2',
      JSON.stringify({
        investments: [
          {
            id: 'dl-inv-1',
            name: 'Reserva Estúdio (Fixture)',
            kind: 'banco',
            amount: 42000,
            notes: 'Capital isolado Design Lab',
            createdAt: '2026-11-10T10:00:00.000Z',
            updatedAt: '2026-12-07T09:00:00.000Z',
          },
          {
            id: 'dl-inv-2',
            name: 'Fundo Equipamentos & Lentes (Fixture)',
            kind: 'renda_fixa',
            amount: 26500,
            notes: 'Tesouro Selic — Fixture',
            createdAt: '2026-11-15T10:00:00.000Z',
            updatedAt: '2026-12-07T09:00:00.000Z',
          },
        ],
        revenues: [
          {
            id: 'dl-rev-1',
            name: 'AdSense Estúdio Solis (Fixture)',
            source: 'youtube',
            amount: 14800,
            recurrence: 'monthly',
            notes: 'Fixture Design Lab',
            createdAt: '2026-11-01T10:00:00.000Z',
            updatedAt: '2026-12-07T09:00:00.000Z',
          },
          {
            id: 'dl-rev-2',
            name: 'Distribuição Digital · DistroKid (Fixture)',
            source: 'distribuicao',
            amount: 4200,
            recurrence: 'monthly',
            notes: 'Fixture Design Lab',
            createdAt: '2026-11-01T10:00:00.000Z',
            updatedAt: '2026-12-07T09:00:00.000Z',
          },
        ],
        expenses: [
          {
            id: 'dl-exp-1',
            name: 'Infraestrutura GPU & APIs (Fixture)',
            category: 'ferramentas',
            amount: 2350,
            recurrence: 'monthly',
            investmentId: null,
            investmentName: null,
            notes: 'Fixture Design Lab',
            createdAt: '2026-11-02T10:00:00.000Z',
            updatedAt: '2026-12-07T09:00:00.000Z',
          },
          {
            id: 'dl-exp-2',
            name: 'Mixagem & Masterização (Fixture)',
            category: 'equipe',
            amount: 3100,
            recurrence: 'monthly',
            investmentId: null,
            investmentName: null,
            notes: 'Fixture Design Lab',
            createdAt: '2026-11-02T10:00:00.000Z',
            updatedAt: '2026-12-07T09:00:00.000Z',
          },
        ],
      }),
    )
  }
} catch {
  /* ignore */
}

const DESIGN_LAB_PROMPT_TABS = [
  { id: 'dl-ptab-1', name: 'Câmeras & Lentes', createdAt: '2026-11-20T10:00:00.000Z', updatedAt: '2026-12-01T10:00:00.000Z' },
  { id: 'dl-ptab-2', name: 'Iluminação 3200K', createdAt: '2026-11-21T10:00:00.000Z', updatedAt: '2026-12-02T10:00:00.000Z' },
  { id: 'dl-ptab-3', name: 'LipSync Vocal', createdAt: '2026-11-22T10:00:00.000Z', updatedAt: '2026-12-03T10:00:00.000Z' },
]

const DESIGN_LAB_PROMPTS = [
  {
    id: 'dl-pr-1',
    name: 'Close Anamórfico 85mm — Feixe Âmbar',
    text: 'Cinematic 85mm anamorphic close-up of male acoustic singer inside dark cedar theater, single warm 3200K tungsten key light carving facial structure, soft golden bokeh in balconies, subtle haze, Kodak 2383 color science, natural skin texture, microphone 4cm below chin.',
    category: 'image',
    tabId: 'dl-ptab-1',
    projectId: null,
    isPublic: true,
    createdAt: '2026-12-01T10:00:00.000Z',
    updatedAt: '2026-12-07T08:15:00.000Z',
  },
  {
    id: 'dl-pr-2',
    name: 'Master Ferradura — Teatro de Cedro',
    text: 'Wide 35mm anamorphic master shot of horseshoe acoustic chamber theater with vertical smoked cedar acoustic slats, warm practical amber beams descending through thin stage mist, grand piano stage left, cello and acoustic guitar stage right, audience silhouettes in deep slate blue.',
    category: 'image',
    tabId: 'dl-ptab-2',
    projectId: null,
    isPublic: false,
    createdAt: '2026-12-02T11:00:00.000Z',
    updatedAt: '2026-12-06T19:40:00.000Z',
  },
  {
    id: 'dl-pr-3',
    name: 'Performance LipSync HQ-A — Verso Contido',
    text: 'Steady 50mm medium shot on fluid head, subtle breathing and natural shoulder sway, clear unobstructed mouth articulation matching vocal phrasing, warm rim light on cheekbone, zero camera shake, realistic eyelid blink cadence.',
    category: 'animation',
    tabId: 'dl-ptab-3',
    projectId: null,
    isPublic: true,
    createdAt: '2026-12-03T15:00:00.000Z',
    updatedAt: '2026-12-06T14:20:00.000Z',
  },
]

const DESIGN_LAB_SHORTS_PROJECTS = [
  {
    id: 'dl-short-1',
    name: 'Onde a Luz Permanece · Cortes 9:16 (Fixture)',
    sourcePath: mediaPath('frame-03-gold.jpg'),
    sourceName: 'onde-a-luz-permanece-master.mp4',
    sourceExists: true,
    projectId: 'dl-proj-01',
    profile: 'music',
    status: 'done',
    clipCount: 5,
    requestedDuration: 30,
    durationMode: 'approximate',
    aspectMode: 'auto',
    captionsEnabled: true,
    thumbnailUrl: mediaUrl('frame-03-gold.jpg'),
    probe: { duration: 242, width: 1920, height: 1080, fps: 24 },
    clips: [
      { id: 'dl-sc-1', title: 'Clímax Refrão Final', start: 142, end: 174, exportedPath: 'C:\\Exports\\short-01.mp4', accepted: true },
      { id: 'dl-sc-2', title: 'Entrada Piano & Voz', start: 28, end: 56, exportedPath: null, accepted: false },
    ],
    createdAt: '2026-12-05T14:00:00.000Z',
    updatedAt: '2026-12-07T08:50:00.000Z',
  },
  {
    id: 'dl-short-2',
    name: 'Sessão Acústica · Prelúdio Vertical (Fixture)',
    sourcePath: mediaPath('frame-05-premiere.jpg'),
    sourceName: 'sessao-acustica-live.mp4',
    sourceExists: true,
    projectId: null,
    profile: 'music',
    status: 'ready',
    clipCount: 3,
    requestedDuration: 25,
    durationMode: 'exact',
    aspectMode: 'auto',
    captionsEnabled: true,
    thumbnailUrl: mediaUrl('frame-05-premiere.jpg'),
    probe: { duration: 196, width: 1920, height: 1080, fps: 24 },
    clips: [],
    createdAt: '2026-12-04T11:00:00.000Z',
    updatedAt: '2026-12-06T17:10:00.000Z',
  },
]

const DESIGN_LAB_LIPSYNC_REFS = [
  {
    id: 'dl-ls-1',
    projectId: 'dl-proj-01',
    label: 'Luana Viana · Verso 1 (50mm Frontal)',
    subject: 'singer',
    status: 'active',
    imagePath: mediaPath('frame-05-premiere.jpg'),
    imageDataUrl: mediaUrl('frame-05-premiere.jpg'),
    imagePreviewUrl: mediaUrl('frame-05-premiere.jpg'),
    audioPath: mediaPath('clip-master-intro.mp4'),
    audioDuration: 11.4,
    lyrics: 'Quando a noite pesa sobre o silêncio da casa,\nhá uma luz acesa esperando o teu retorno.',
    prompt: 'Steady 50mm cinema performance, warm 3200K tungsten key light, subtle breathing and natural vocal articulation.',
    orderIndex: 0,
    createdAt: '2026-12-06T12:00:00.000Z',
    updatedAt: '2026-12-07T09:10:00.000Z',
  },
  {
    id: 'dl-ls-2',
    projectId: 'dl-proj-01',
    label: 'Luana Viana · Refrão Pleno (85mm Close)',
    subject: 'singer',
    status: 'active',
    imagePath: mediaPath('frame-03-gold.jpg'),
    imageDataUrl: mediaUrl('frame-03-gold.jpg'),
    imagePreviewUrl: mediaUrl('frame-03-gold.jpg'),
    audioPath: mediaPath('clip-master-intro.mp4'),
    audioDuration: 12.8,
    lyrics: 'Onde a luz permanece, o medo não faz morada!',
    prompt: 'Emotional 85mm close-up with golden rim light, expressive vocal chorus delivery, unobstructed lip movement.',
    orderIndex: 1,
    createdAt: '2026-12-06T13:00:00.000Z',
    updatedAt: '2026-12-07T09:12:00.000Z',
  },
]

const isLoggedOutPreview =
  typeof window !== 'undefined' && new URLSearchParams(window.location.search).get('auth') === 'loggedout'

let liveEditorProject = structuredClone(DESIGN_LAB_EDITOR_PROJECT)
let liveTasks = structuredClone(DESIGN_LAB_TASKS)
let liveWorkspace = structuredClone(DESIGN_LAB_WORKSPACE)

const baseAiStudio = baseMockApi.aiStudio as Record<string, unknown>

export const mockApi = {
  ...baseMockApi,
  account: {
    ...baseMockApi.account,
    getSession: async () =>
      isLoggedOutPreview
        ? { user: null }
        : {
            user: {
              id: 'mock-author',
              email: 'direcao@atlas.design-lab',
              name: 'Direção Criativa',
            },
          },
  },
  settings: {
    ...baseMockApi.settings,
    get: async () => {
      const s = await baseMockApi.settings.get()
      return {
        ...s,
        accountName: 'Direção Criativa',
        accountEmail: 'direcao@atlas.design-lab',
        productTourCompleted: true,
        seenProductTours: [
          'home', 'music-projects', 'music-project', 'music-tracks', 'music-editor', 'prompts',
          'channels', 'channel-agenda', 'channel-published', 'channel-calendar', 'shorts-projects',
          'shorts-studio', 'tasks', 'settings',
        ],
      }
    },
  },
  system: {
    ...baseMockApi.system,
    getBuildInfo: async () => ({
      version: '2.0.27',
      commit: 'design-lab',
      commitShort: 'design',
      branch: 'design/atlas-premium',
      builtAt: new Date().toISOString(),
      dirty: false,
      isIsolatedBeta: false,
      environmentKind: 'design_lab',
      isDevPilot: true,
      environmentBadgeLabel: 'ATLAS STUDIO — DESIGN LAB',
      environmentShortBadgeLabel: 'DESIGN LAB',
      label: 'ATLAS STUDIO — DESIGN LAB (Fixtures Isoladas)',
    }),
  },
  channels: {
    ...baseMockApi.channels,
    list: async () => DESIGN_LAB_CHANNELS,
    get: async (id: string) => DESIGN_LAB_CHANNELS.find((c) => c.id === id) ?? null,
  },
  tasks: {
    ...baseMockApi.tasks,
    list: async () => liveTasks,
    setStatus: async (id: string, status: string) => {
      liveTasks = liveTasks.map((t) =>
        t.id === id ? { ...t, status, completedAt: status === 'completed' ? new Date().toISOString() : null } : t,
      )
      return liveTasks.find((t) => t.id === id) ?? null
    },
  },
  videos: {
    ...baseMockApi.videos,
    list: async () => DESIGN_LAB_VIDEOS,
    count: async () => 14,
  },
  projects: {
    ...baseMockApi.projects,
    list: async () => [
      {
        id: 'dl-proj-01',
        name: 'Onde a Luz Permanece',
        description: 'Clipe oficial de referência do Design Lab',
        projectType: 'music',
        channelId: DESIGN_LAB_IDS.channelMain,
        channelName: 'Estúdio Solis',
        status: 'in_progress',
        trackCount: 1,
        createdAt: '2026-12-06T18:00:00.000Z',
        updatedAt: '2026-12-07T09:42:00.000Z',
      },
      {
        id: 'dl-proj-02',
        name: 'Vigília em Silêncio',
        description: 'Sessão acústica em câmara — Design Lab',
        projectType: 'music',
        channelId: DESIGN_LAB_IDS.channelAcoustic,
        channelName: 'Sessões Acústicas',
        status: 'in_progress',
        trackCount: 2,
        createdAt: '2026-12-04T15:00:00.000Z',
        updatedAt: '2026-12-06T18:10:00.000Z',
      },
    ],
  },
  quickPrompts: {
    ...(baseMockApi.quickPrompts as Record<string, unknown>),
    list: async () => DESIGN_LAB_PROMPTS,
    listTabs: async () => DESIGN_LAB_PROMPT_TABS,
    listFavorites: async () => ['dl-pr-1'],
    listShared: async () => ({ configured: true, authorId: 'mock-author', items: [] }),
  },
  shorts: {
    ...(baseMockApi.shorts as Record<string, unknown>),
    list: async () => DESIGN_LAB_SHORTS_PROJECTS,
  },
  lipSyncRefs: {
    ...(baseMockApi.lipSyncRefs as Record<string, unknown>),
    list: async () => DESIGN_LAB_LIPSYNC_REFS,
  },
  flowVideo: {
    ...((baseMockApi as Record<string, unknown>).flowVideo as Record<string, unknown>),
    listProjectSummaries: async () => [
      {
        projectId: 'dl-proj-01',
        name: 'Onde a Luz Permanece',
        workspace: 'music',
        flowStatus: 'active',
        channelName: 'Estúdio Solis',
        projectFolderPath: 'D:\\Projetos\\AtlasStudio-Design-Data\\workspace\\onde-a-luz-permanece',
        folderExists: true,
        coverImagePath: null,
        coverDataUrl: mediaUrl('frame-03-gold.jpg'),
        sceneCount: 18,
        imageCount: 18,
        videoCount: 12,
        activeBatchStatus: null,
        flowProjectMode: 'shared_project',
        flowProjectId: 'dl-flow-proj-01',
        flowProjectTitle: 'Onde a Luz Permanece',
        createdAt: '2026-12-06T18:00:00.000Z',
        updatedAt: '2026-12-07T09:42:00.000Z',
      },
      {
        projectId: 'dl-proj-02',
        name: 'Vigília em Silêncio',
        workspace: 'music',
        flowStatus: 'active',
        channelName: 'Sessões Acústicas',
        projectFolderPath: 'D:\\Projetos\\AtlasStudio-Design-Data\\workspace\\vigilia-em-silencio',
        folderExists: true,
        coverImagePath: null,
        coverDataUrl: mediaUrl('frame-05-premiere.jpg'),
        sceneCount: 14,
        imageCount: 10,
        videoCount: 4,
        activeBatchStatus: null,
        flowProjectMode: 'shared_project',
        flowProjectId: 'dl-flow-proj-02',
        flowProjectTitle: 'Vigília em Silêncio',
        createdAt: '2026-12-04T15:00:00.000Z',
        updatedAt: '2026-12-06T18:10:00.000Z',
      },
    ],
  },
  aiStudio: {
    ...baseAiStudio,
    listHub: async () => DESIGN_LAB_HUB,
    getWorkspace: async (runId: string) => {
      // As outras produções da vitrine usam os mesmos dados, com outro frame de capa.
      const cover = { [DESIGN_LAB_IDS.runReview]: 'retrato-2.jpg', [DESIGN_LAB_IDS.runDone]: 'dunas-2.jpg' }[runId]
      if (cover) {
        return {
          ...liveWorkspace,
          sceneAssets: liveWorkspace.sceneAssets.map((asset) =>
            asset.assetRole === 'frame_image' ? { ...asset, localPath: partituraMedia(cover) } : asset,
          ),
        }
      }
      // ?estado=sem-audio | sem-cenas: produções no começo, para conferir os vazios.
      // ?estado=lote: lote automático rodando, com cobrança externa sem confirmação e vídeo pausado.
      const estado = new URLSearchParams(window.location.search).get('estado')
      if (!estado) return liveWorkspace
      if (estado === 'lote') {
        const startedAt = new Date(Date.now() - 754_000).toISOString()
        const item = (sceneNumber: number, sceneId: string, extra: Record<string, unknown>) => ({
          sceneNumber,
          sceneId,
          category: sceneId.startsWith('B') ? 'NARRATIVE_BROLL' : 'VOCAL_PERFORMANCE',
          orderIndex: sceneNumber,
          status: 'approved',
          attempts: 1,
          maxAttempts: 3,
          currentJobId: null,
          providerJobId: null,
          latestAssetId: null,
          latestVersion: 1,
          lastError: null,
          ...extra,
        })
        return {
          ...liveWorkspace,
          sceneFrameBatch: {
            batchId: 'dl-lote',
            status: 'running',
            autoChainBrollVideos: true,
            currentSceneNumber: 23,
            currentSceneId: 'V10',
            nextSceneId: 'B11',
            currentStageLabel: 'Gerando o frame da cena V10',
            orderedSceneNumbers: [],
            items: {
              '12': item(12, 'B06', {
                videoStatus: 'paused_needs_intervention',
                lastVideoError: 'O Google Flow recusou o envio: limite diário de vídeos atingido.',
              }),
              '23': item(23, 'V10', { status: 'generating', framePipelineStage: 'generating_in_flow' }),
            },
            totalTargets: 24,
            completedCount: 19,
            generatedCount: 22,
            approvedCount: 19,
            rejectedCount: 1,
            pendingCount: 2,
            creditsUsedInBatch: 120,
            imagesGeneratedInBatch: 6,
            recoveredJobsCount: 2,
            providerMaxConcurrency: 1,
            startedAt,
            elapsedMs: 0,
            lastResumedAt: startedAt,
          },
          costLedger: [
            {
              id: 'dl-incerta',
              requestId: 'dl-incerta',
              toolName: 'comfy_generate_lipsync_video',
              status: 'uncertain_needs_reconciliation',
              sceneNumber: 14,
              reservedCredits: 0,
              reservedUsd: 0.42,
            },
          ],
        }
      }
      return {
        ...liveWorkspace,
        storyboardScenes: [],
        sceneAssets: [],
        asyncJobs: [],
        editorProject: null,
        track: estado === 'sem-audio' ? null : liveWorkspace.track,
      }
    },
    syncWorkspace: async () => liveWorkspace,
    listArtistIdentities: async () => DESIGN_LAB_ARTIST_IDENTITIES,
    getArtistIdentity: async (channelId: string) =>
      DESIGN_LAB_ARTIST_IDENTITY_SNAPSHOTS[channelId as keyof typeof DESIGN_LAB_ARTIST_IDENTITY_SNAPSHOTS] ??
      DESIGN_LAB_ARTIST_IDENTITY_SNAPSHOTS[DESIGN_LAB_IDS.channelMain],
    saveArtistIdentity: async (input: Record<string, unknown>) => {
      const current =
        DESIGN_LAB_ARTIST_IDENTITY_SNAPSHOTS[
          (input.channelId as keyof typeof DESIGN_LAB_ARTIST_IDENTITY_SNAPSHOTS) ?? DESIGN_LAB_IDS.channelMain
        ] ?? DESIGN_LAB_ARTIST_IDENTITY_SNAPSHOTS[DESIGN_LAB_IDS.channelMain]
      return {
        ...current,
        profile: { ...current.profile, ...input, updatedAt: new Date().toISOString() },
      }
    },
    checkProvidersHealth: async () => null,
    approveConcept: async ({ conceptId }: { conceptId: string }) => {
      const target = liveWorkspace.concepts.find((c) => c.id === conceptId)
      if (target) {
        liveWorkspace = {
          ...liveWorkspace,
          run: { ...liveWorkspace.run, approvedConceptId: target.id },
          conceptLock: {
            ...liveWorkspace.conceptLock,
            activeConceptId: target.id,
            activeConceptTitle: target.title,
          },
        }
      }
      return liveWorkspace
    },
    updateVisualBible: async ({ patch }: { patch: Record<string, unknown> }) => {
      if (liveWorkspace.visualBible) {
        liveWorkspace = {
          ...liveWorkspace,
          visualBible: {
            ...liveWorkspace.visualBible,
            version: (liveWorkspace.visualBible.version ?? 1) + 1,
            visualConceptSummary:
              typeof patch.visualConceptSummary === 'string'
                ? patch.visualConceptSummary
                : liveWorkspace.visualBible.visualConceptSummary,
          },
        }
      }
      return liveWorkspace
    },
  },
  editor: {
    ...baseMockApi.editor,
    list: async () => [liveEditorProject],
    get: async (id: string) => {
      if (!id || id === liveEditorProject.id) {
        return { project: liveEditorProject, assets: DESIGN_LAB_EDITOR_ASSETS }
      }
      return { project: liveEditorProject, assets: DESIGN_LAB_EDITOR_ASSETS }
    },
    update: async (_id: string, patch: Record<string, unknown>) => {
      liveEditorProject = {
        ...liveEditorProject,
        ...patch,
        updatedAt: new Date().toISOString(),
      }
      return liveEditorProject
    },
    listAssets: async () => DESIGN_LAB_EDITOR_ASSETS,
    waveform: async () => DESIGN_LAB_WAVEFORM,
    restoreAiOriginal: async () => {
      liveEditorProject = structuredClone(DESIGN_LAB_EDITOR_PROJECT)
      return liveEditorProject
    },
  },
  claude: {
    ...baseMockApi.claude,
    status: async () => {
      const base = await baseMockApi.claude.status()
      return {
        ...base,
        connected: true,
        authenticated: true,
        authState: 'authenticated',
        activeModality: 'claude_cli',
        cliInstalled: true,
        cliVersion: '2.1.335',
        message: 'Pronto (Fixture Design Lab)',
      }
    },
  },
  codex: {
    ...baseMockApi.codex,
    status: async () => {
      const base = await baseMockApi.codex.status()
      return {
        ...base,
        connected: true,
        authenticated: true,
        authState: 'authenticated',
        message: 'Pronto (Fixture Design Lab)',
      }
    },
  },
  antigravity: {
    ...baseMockApi.antigravity,
    status: async () => {
      const base = await baseMockApi.antigravity.status()
      return {
        ...base,
        connected: true,
        authenticated: true,
        authState: 'authenticated',
        message: 'Pronto (Fixture Design Lab)',
      }
    },
  },
} as typeof baseMockApi
