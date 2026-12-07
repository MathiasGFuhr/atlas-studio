/**
 * Atlas Studio — Design Lab Mock API
 * Camada interativa isolada para vitrine e capturas comparativas do Design Lab.
 * Nenhuma operação externa (Flow, ComfyUI, RunPod, Supabase) é executada.
 */
import { mockApi as baseMockApi } from '../../mocks/mockApi'
import {
  DESIGN_LAB_ARTIST_IDENTITIES,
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

// Garante que a vitrine abra diretamente no estúdio (sem bloquear em tours ou splashes legados).
try {
  const d = new Date()
  const today = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
  localStorage.setItem('atlas.premiere.v2.0', '1')
  localStorage.setItem('atlas.welcomeShown', today)
  localStorage.setItem('atlas.firstExperience.v1:mock-author', new Date().toISOString())
} catch {
  /* ignore */
}

let liveEditorProject = structuredClone(DESIGN_LAB_EDITOR_PROJECT)
let liveTasks = structuredClone(DESIGN_LAB_TASKS)
let liveWorkspace = structuredClone(DESIGN_LAB_WORKSPACE)

const baseAiStudio = baseMockApi.aiStudio as Record<string, unknown>

export const mockApi = {
  ...baseMockApi,
  account: {
    ...baseMockApi.account,
    getSession: async () => ({
      user: {
        id: 'mock-author',
        email: 'direcao@atlas.design-lab',
        name: 'Direção Criativa',
      },
    }),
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
        name: 'Onde a Luz Permanece · Fixture',
        description: 'Clipe oficial de referência do Design Lab',
        projectType: 'music',
        channelId: DESIGN_LAB_IDS.channelMain,
        channelName: 'Estúdio Solis',
        status: 'in_progress',
        createdAt: '2026-12-06T18:00:00.000Z',
        updatedAt: '2026-12-07T09:42:00.000Z',
      },
    ],
  },
  aiStudio: {
    ...baseAiStudio,
    listHub: async () => DESIGN_LAB_HUB,
    getWorkspace: async () => liveWorkspace,
    syncWorkspace: async () => liveWorkspace,
    listArtistIdentities: async () => DESIGN_LAB_ARTIST_IDENTITIES,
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
    status: async () => ({
      authState: 'authenticated',
      activeModality: 'cli',
      cliVersion: '2.1.335',
      message: 'Pronto (Fixture Design Lab)',
    }),
  },
  codex: {
    ...baseMockApi.codex,
    status: async () => ({
      authState: 'authenticated',
      message: 'Pronto (Fixture Design Lab)',
    }),
  },
  antigravity: {
    ...baseMockApi.antigravity,
    status: async () => ({
      authState: 'authenticated',
      message: 'Pronto (Fixture Design Lab)',
    }),
  },
} as typeof baseMockApi
