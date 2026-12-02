/**
 * API simulada da auditoria visual: a `mockApi` do projeto + AI Studio alimentado por fixtures extraídas de uma
 * CÓPIA do banco (ver `workspaceFixture.extract.ts`). Só leitura: toda ação que mudaria dados continua recusada.
 *
 * Cenários (query `?audit=` na URL, guardado na sessão da aba):
 *   real (padrão) · empty (Hub vazio) · loading (promessas que nunca resolvem) · error (falha de leitura)
 */
import { mockApi as baseMockApi } from '../../mocks/mockApi'

type Fixture = {
  owners: string[]
  hubs: Record<string, { runs: unknown[]; musicProjects: unknown[]; artists: unknown[] }>
  workspaces: Record<string, unknown>
  channels?: Array<{ id: string }>
  artistIdentities?: unknown[]
  artistWorkspaces?: Record<string, unknown>
}

function scenario(): string {
  try {
    const fromUrl = new URLSearchParams(window.location.search).get('audit')
    if (fromUrl) sessionStorage.setItem('atlas-audit-scenario', fromUrl)
    return sessionStorage.getItem('atlas-audit-scenario') ?? 'real'
  } catch {
    return 'real'
  }
}

let fixturePromise: Promise<Fixture> | null = null
function loadFixture(): Promise<Fixture> {
  fixturePromise ??= fetch('/__audit_fixture.json').then((r) => r.json() as Promise<Fixture>)
  return fixturePromise
}

const never = <T,>() => new Promise<T>(() => undefined)
const readOnly = (what: string) => async () => {
  throw new Error(`Prévia de auditoria (somente leitura): "${what}" não é executado.`)
}

async function gate<T>(real: () => Promise<T>, empty: () => T): Promise<T> {
  const s = scenario()
  if (s === 'loading') return never<T>()
  if (s === 'error') throw new Error('Falha simulada ao carregar dados (cenário de erro da auditoria).')
  if (s === 'empty') return empty()
  return real()
}

const base = baseMockApi.aiStudio as Record<string, unknown>
const aiStudioOverrides: Record<string, unknown> = {
  listHub: () =>
    gate(
      async () => {
        const f = await loadFixture()
        const merged = { runs: [] as unknown[], musicProjects: [] as unknown[], artists: [] as unknown[] }
        for (const owner of f.owners) {
          const h = f.hubs[owner]
          merged.runs.push(...h.runs)
          merged.musicProjects.push(...h.musicProjects)
          merged.artists.push(...h.artists)
        }
        return merged
      },
      () => ({ runs: [], musicProjects: [], artists: [] }),
    ),
  getWorkspace: (runId: string) =>
    gate(
      async () => {
        const f = await loadFixture()
        const ws = f.workspaces[runId]
        if (!ws) throw new Error(`Produção ${runId} não existe na fixture.`)
        return ws
      },
      () => {
        throw new Error('Produção não encontrada.')
      },
    ),
}
aiStudioOverrides.syncWorkspace = aiStudioOverrides.getWorkspace
// Identidade do artista não participa dos cenários loading/error (só o Hub e o workspace), para não travar o shell.
aiStudioOverrides.listArtistIdentities = async () =>
  scenario() === 'empty' ? [] : ((await loadFixture()).artistIdentities ?? [])
aiStudioOverrides.getArtistIdentity = (channelId: string) =>
  gate(
    async () => {
      const ws = (await loadFixture()).artistWorkspaces?.[channelId]
      if (!ws) throw new Error('Identidade visual do artista não encontrada na fixture.')
      return ws
    },
    () => {
      throw new Error('Identidade visual do artista não encontrada.')
    },
  )

/** Canais reais da cópia do banco (somente leitura). */
const baseChannels = baseMockApi.channels
const channelsApi = {
  ...baseChannels,
  list: async (...args: Parameters<typeof baseChannels.list>) => {
    const fromFixture = scenario() === 'empty' ? [] : ((await loadFixture()).channels ?? [])
    return [...(fromFixture as Awaited<ReturnType<typeof baseChannels.list>>), ...(await baseChannels.list(...args))]
  },
  get: async (id: string) => {
    const hit = ((await loadFixture()).channels ?? []).find((c) => c.id === id)
    return (hit as Awaited<ReturnType<typeof baseChannels.get>>) ?? baseChannels.get(id)
  },
}

const MUTATING = /^(create|start|pause|resume|cancel|approve|reject|import|update|save|upload|run|plan|generate|enqueue|assemble|export|delete|remove|review|reconcile|ensure|interpret)/
for (const [key, value] of Object.entries(base)) {
  if (key in aiStudioOverrides) continue
  if (typeof value === 'function' && MUTATING.test(key)) aiStudioOverrides[key] = readOnly(`aiStudio.${key}`)
}

/** Chaves de `src/renderer/tours/pageTours.ts` (importar o módulo aqui cria ciclo com `lib/api`). */
const PAGE_TOUR_IDS = [
  'music-projects', 'music-project', 'music-tracks', 'music-editor', 'prompts', 'channels', 'channel-agenda',
  'channel-published', 'channel-calendar', 'shorts-projects', 'shorts-studio', 'tasks', 'settings',
]

/** `?first=1` mantém a première, a saudação e os tours (estado de primeiro acesso); sem ele, já foram vistos. */
function firstRun(): boolean {
  try {
    const fromUrl = new URLSearchParams(window.location.search).get('first')
    if (fromUrl !== null) sessionStorage.setItem('atlas-audit-first', fromUrl)
    const on = sessionStorage.getItem('atlas-audit-first') === '1'
    if (!on) {
      const d = new Date()
      const today = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
      localStorage.setItem('atlas.premiere.v2.0', '1')
      localStorage.setItem('atlas.welcomeShown', today)
      // Abertura cinematográfica "A Primeira Nota" (src/renderer/lib/firstExperience.ts), conta simulada "mock-author"
      localStorage.setItem('atlas.firstExperience.v1:mock-author', new Date().toISOString())
    }
    return on
  } catch {
    return false
  }
}

const baseSettings = baseMockApi.settings
const settings = {
  ...baseSettings,
  get: async () => {
    const s = await baseSettings.get()
    if (firstRun()) return s
    return { ...s, productTourCompleted: true, seenProductTours: ['home', ...PAGE_TOUR_IDS] }
  },
}

export const mockApi = {
  ...baseMockApi,
  settings,
  channels: channelsApi,
  aiStudio: { ...base, ...aiStudioOverrides },
} as typeof baseMockApi
