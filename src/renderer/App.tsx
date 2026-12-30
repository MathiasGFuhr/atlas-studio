import { lazy, Suspense, useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { ProductionNavigation } from './components/production/ProductionNavigation'
import { HashRouter, Navigate, Route, Routes, useParams, useSearchParams } from 'react-router-dom'
import type { AtlasSession } from '@shared/account'
import type { AppSettings } from '@shared/types'
import { AppSidebar } from './components/AppSidebar'
import { ActiveProjectsBar } from './components/ActiveProjectsBar'
import { TopBar } from './components/TopBar'
import { ToastProvider } from './components/Toast'
import { ReleaseNotificationBridge } from './components/ReleaseNotificationBridge'
import { CreateActionsProvider } from './components/CreateActionsProvider'
import { RouteLoadingBar, RouteTransition } from './components/RouteTransition'
import { INTRO_TOUR_STEPS } from './tours/introTour'
import { PRODUCT_TOUR_REPLAY_EVENT } from './lib/productTourEvents'
import { getAtlasApi } from './lib/api'
import { getCachedSettings } from './lib/initialDataCache'
import { openAtlasChat } from './lib/chatEvents'
import { useCodexAuth } from './hooks/useCodexAuth'
import { WorkspaceCapabilitiesProvider } from './hooks/useWorkspaceCapabilities'
import { AiClipAccessProvider, useAiClipAccess } from './hooks/useAiClipAccess'
import {
  OwnerStationAccessProvider,
  useOptionalOwnerStationAccess,
} from './hooks/useOwnerStationAccess'
import { AppUpdateProvider } from './hooks/useAppUpdate'
import { ShortsGenerationProvider } from './hooks/useShortsGeneration'
import { MusicCaptionGenerationProvider } from './hooks/useMusicCaptionGeneration'
import { ComfyQueueProvider } from './hooks/useComfyQueue'
import { ActiveProjectProvider } from './hooks/useActiveProject'
import { EditorExportProvider } from './hooks/useEditorExport'
import {
  MUSIC_AI_STUDIO_PATH,
  MUSIC_COVERS_PATH,
  MUSIC_FLOW_PATH,
  MUSIC_FLOW_STUDIO_PATH,
  MUSIC_LIPSYNC_PATH,
  MUSIC_PROMPTS_PATH,
} from '@shared/workspaceCapabilities'
import { version as appVersion } from '../../package.json'
import { AtlasLogo } from './components/AtlasLogo'
import { markPremiereV2Seen, markWelcomeShownToday, shouldShowPremiereV2, shouldShowWelcome } from './lib/welcomeVisibility'
import {
  FIRST_EXPERIENCE_REPLAY_EVENT,
  markFirstExperienceSeen,
  shouldShowFirstExperience,
} from './lib/firstExperience'
import type { FirstExperienceExit } from './components/cinematic/CinematicFirstExperience'
import { AiClipLockedPage } from './pages/AiClipLockedPage'

function AiClipRouteGate() {
  const { unlocked, ready } = useAiClipAccess()
  if (!ready) return null
  return unlocked ? <AiStudioPage /> : <AiClipLockedPage />
}

function OwnerStationRouteGate({ children }: { children: ReactNode }) {
  const { allowed, ready } = useOptionalOwnerStationAccess()
  if (!ready) return null
  return allowed ? <>{children}</> : <Navigate to="/" replace />
}

/*
 * Páginas fora da Home viram chunks separados: o bundle inicial fica menor e
 * os chunks são pré-carregados quando a janela fica ociosa (ver preloadPages).
 */
const pageLoaders = {
  home: () => import('./pages/HomePage'),
  login: () => import('./pages/LoginPage'),
  projects: () => import('./pages/ProjectsPage'),
  projectDetail: () => import('./pages/ProjectDetailPage'),
  channels: () => import('./pages/ChannelsPage'),
  neural: () => import('./pages/AtlasNeuralPage'),
  atlasPreview: () => import('./pages/AtlasPreviewPage'),
  liveDirector: () => import('./pages/LiveDirectorPage'),
  compilations: () => import('./pages/CompilationsPage'),
  artistIdentity: () => import('./pages/ArtistIdentityPage'),
  channelCalendar: () => import('./pages/ChannelCalendarPage'),
  channelAgenda: () => import('./pages/ChannelAgendaPage'),
  channelPublished: () => import('./pages/ChannelPublishedVideosPage'),
  prompts: () => import('./pages/PromptsPage'),
  lipSync: () => import('./pages/LipSyncRefsPage'),
  aiStudio: () => import('./pages/AiStudioPage'),
  settings: () => import('./pages/SettingsPage'),
  music: () => import('./pages/MusicPage'),
  musicEditor: () => import('./pages/MusicEditorPage'),
  musicCovers: () => import('./pages/MusicCoversPage'),
  shortsStudio: () => import('./pages/ShortsStudioPage'),
  shortsProjects: () => import('./pages/ShortsProjectsPage'),
  editorProjects: () => import('./pages/EditorProjectsPage'),
  editor: () => import('./pages/EditorPage'),
  ideas: () => import('./pages/IdeasPage'),
  tasks: () => import('./pages/TasksPage'),
  teamChat: () => import('./pages/TeamChatPage'),
  financeiro: () => import('./pages/FinanceiroPage'),
}

const shellLoaders = {
  chatDock: () => import('./components/chat/ChatDock'),
  teamChatIncoming: () => import('./components/team/TeamChatIncoming'),
  comfyQueueDock: () => import('./components/lipsync/ComfyQueueDock'),
  editorExportTopBar: () => import('./components/editor/EditorExportTopBar'),
  codexOnboarding: () => import('./components/CodexOnboarding'),
  codexLinkModal: () => import('./components/CodexLinkModal'),
  pageTourHost: () => import('./components/PageTourHost'),
  welcomeSplash: () => import('./components/WelcomeSplash'),
  welcomePremiere: () => import('./components/WelcomePremiereV2'),
  productTour: () => import('./components/ProductTour'),
  firstExperience: () => import('./components/cinematic/CinematicFirstExperience'),
}

const HomePage = lazy(() => pageLoaders.home().then((m) => ({ default: m.HomePage })))
const LoginPage = lazy(() => pageLoaders.login().then((m) => ({ default: m.LoginPage })))
const ChatDock = lazy(() => shellLoaders.chatDock().then((m) => ({ default: m.ChatDock })))
const TeamChatIncoming = lazy(() =>
  shellLoaders.teamChatIncoming().then((m) => ({ default: m.TeamChatIncoming })),
)
const ComfyQueueDock = lazy(() =>
  shellLoaders.comfyQueueDock().then((m) => ({ default: m.ComfyQueueDock })),
)
const EditorExportTopBar = lazy(() =>
  shellLoaders.editorExportTopBar().then((m) => ({ default: m.EditorExportTopBar })),
)
const CodexOnboarding = lazy(() =>
  shellLoaders.codexOnboarding().then((m) => ({ default: m.CodexOnboarding })),
)
const CodexLinkModal = lazy(() =>
  shellLoaders.codexLinkModal().then((m) => ({ default: m.CodexLinkModal })),
)
const PageTourHost = lazy(() =>
  shellLoaders.pageTourHost().then((m) => ({ default: m.PageTourHost })),
)
const WelcomeSplash = lazy(() =>
  shellLoaders.welcomeSplash().then((m) => ({ default: m.WelcomeSplash })),
)
const WelcomePremiereV2 = lazy(() =>
  shellLoaders.welcomePremiere().then((m) => ({ default: m.WelcomePremiereV2 })),
)
const ProductTour = lazy(() =>
  shellLoaders.productTour().then((m) => ({ default: m.ProductTour })),
)
const CinematicFirstExperience = lazy(() =>
  shellLoaders.firstExperience().then((m) => ({ default: m.CinematicFirstExperience })),
)

const ProjectsPage = lazy(() => pageLoaders.projects().then((m) => ({ default: m.ProjectsPage })))
const ProjectDetailPage = lazy(() =>
  pageLoaders.projectDetail().then((m) => ({ default: m.ProjectDetailPage })),
)
const ChannelsPage = lazy(() => pageLoaders.channels().then((m) => ({ default: m.ChannelsPage })))
const AtlasNeuralPage = lazy(() => pageLoaders.neural().then((m) => ({ default: m.AtlasNeuralPage })))
const AtlasPreviewPage = lazy(() => pageLoaders.atlasPreview().then((m) => ({ default: m.AtlasPreviewPage })))
const LiveDirectorPage = lazy(() => pageLoaders.liveDirector().then((m) => ({ default: m.LiveDirectorPage })))
const CompilationsPage = lazy(() => pageLoaders.compilations().then((m) => ({ default: m.CompilationsPage })))
const ArtistIdentityPage = lazy(() =>
  pageLoaders.artistIdentity().then((m) => ({ default: m.ArtistIdentityPage })),
)
const ChannelCalendarPage = lazy(() =>
  pageLoaders.channelCalendar().then((m) => ({ default: m.ChannelCalendarPage })),
)
const ChannelAgendaPage = lazy(() =>
  pageLoaders.channelAgenda().then((m) => ({ default: m.ChannelAgendaPage })),
)
const ChannelPublishedVideosPage = lazy(() =>
  pageLoaders.channelPublished().then((m) => ({ default: m.ChannelPublishedVideosPage })),
)
const PromptsPage = lazy(() => pageLoaders.prompts().then((m) => ({ default: m.PromptsPage })))
const LipSyncRefsPage = lazy(() => pageLoaders.lipSync().then((m) => ({ default: m.LipSyncRefsPage })))
const AiStudioPage = lazy(() => pageLoaders.aiStudio().then((m) => ({ default: m.AiStudioPage })))
const SettingsPage = lazy(() => pageLoaders.settings().then((m) => ({ default: m.SettingsPage })))
const MusicPage = lazy(() => pageLoaders.music().then((m) => ({ default: m.MusicPage })))
const MusicEditorPage = lazy(() =>
  pageLoaders.musicEditor().then((m) => ({ default: m.MusicEditorPage })),
)
const MusicCoversPage = lazy(() =>
  pageLoaders.musicCovers().then((m) => ({ default: m.MusicCoversPage })),
)
const ShortsStudioPage = lazy(() =>
  pageLoaders.shortsStudio().then((m) => ({ default: m.ShortsStudioPage })),
)
const ShortsProjectsPage = lazy(() =>
  pageLoaders.shortsProjects().then((m) => ({ default: m.ShortsProjectsPage })),
)
const EditorProjectsPage = lazy(() =>
  pageLoaders.editorProjects().then((m) => ({ default: m.EditorProjectsPage })),
)
const EditorPage = lazy(() => pageLoaders.editor().then((m) => ({ default: m.EditorPage })))
const IdeasPage = lazy(() => pageLoaders.ideas().then((m) => ({ default: m.IdeasPage })))
const TasksPage = lazy(() => pageLoaders.tasks().then((m) => ({ default: m.TasksPage })))
const TeamChatPage = lazy(() => pageLoaders.teamChat().then((m) => ({ default: m.TeamChatPage })))
const FinanceiroPage = lazy(() =>
  pageLoaders.financeiro().then((m) => ({ default: m.FinanceiroPage })),
)

function preloadPages() {
  // Pré-carrega só telas leves e mais acessadas em janela ociosa.
  // Telas pesadas (EditorPage ~354 KB + GSAP, ShortsStudio, FlowPrompts, LipSync) carregam sob demanda.
  const queue = [
    pageLoaders.projects,
    pageLoaders.channels,
    pageLoaders.prompts,
    pageLoaders.tasks,
    pageLoaders.music,
  ]
  let handle = 0
  let cancelled = false
  const next = () => {
    if (cancelled) return
    const load = queue.shift()
    if (!load) return
    void load()
      .catch(() => {
        /* o lazy() da rota tenta de novo e mostra o erro se falhar */
      })
      .finally(() => {
        if (!cancelled && queue.length > 0) {
          handle = window.requestIdleCallback(next, { timeout: 5000 })
        }
      })
  }
  handle = window.requestIdleCallback(next, { timeout: 5000 })
  return () => {
    cancelled = true
    queue.length = 0
    window.cancelIdleCallback(handle)
  }
}

function RouteFallback() {
  return <RouteLoadingBar />
}

function AppBootFallback() {
  return (
    <div className="relative flex h-full w-full flex-col items-center justify-center gap-5 overflow-hidden bg-cinema-stage text-sm text-muted">
      <AtlasLogo
        variant="horizontal"
        className="atlas-rise relative h-auto w-56"
      />
      <div className="atlas-fade relative flex flex-col items-center gap-3" style={{ animationDelay: '120ms' }}>
        <span className="text-xs text-muted-2">Abrindo o Atlas Studio...</span>
        <span className="relative block h-[2px] w-36 overflow-hidden rounded-full bg-border-soft">
          <span className="atlas-route-bar" />
        </span>
      </div>
    </div>
  )
}

/** Mantém links antigos funcionando sem duplicar telas. */
function LegacyRedirect({ to }: { to: (id: string) => string }) {
  const { id } = useParams<{ id: string }>()
  return <Navigate to={to(id ?? '')} replace />
}

function OpenChatRedirect() {
  const [params] = useSearchParams()
  useEffect(() => {
    openAtlasChat({ projectId: params.get('projectId') })
  }, [params])
  return <Navigate to="/" replace />
}

export default function App() {
  const api = getAtlasApi()
  const [settings, setSettings] = useState<AppSettings | null>(null)
  const [session, setSession] = useState<AtlasSession | 'loading'>('loading')
  const [tourOpen, setTourOpen] = useState(false)
  const [tourChecked, setTourChecked] = useState(false)
  const codexAuth = useCodexAuth()
  const [linkModalOpen, setLinkModalOpen] = useState(false)
  const [pageTourOpen, setPageTourOpen] = useState(false)
  const [premiereOpen, setPremiereOpen] = useState(false)
  const [welcomeOpen, setWelcomeOpen] = useState(false)
  /** Abertura cinematográfica "Mergulho" + Sala de Estreia (uma vez por perfil; rever nas configurações). */
  const [firstExperienceOpen, setFirstExperienceOpen] = useState(false)
  const closePremiere = useCallback(() => {
    setPremiereOpen(false)
    // A première substitui o splash diário nesta abertura.
  }, [])
  const closeWelcome = useCallback(() => setWelcomeOpen(false), [])
  const settingsRef = useRef(settings)
  settingsRef.current = settings

  useEffect(() => {
    void getCachedSettings(api)
      .then((next) => {
        setSettings(next)
        if (!next.productTourCompleted) setTourOpen(true)
      })
      .catch((error) => console.error('[atlas] falha ao carregar configurações', error))
      .finally(() => setTourChecked(true))
    void api.account
      .getSession()
      .then(setSession)
      .catch((error) => {
        // Sem sessão legível, mostra o login em vez de travar em "Abrindo o Atlas...".
        console.error('[atlas] falha ao ler a sessão', error)
        setSession({ user: null })
      })
    return api.account.onChanged(setSession)
  }, [api])

  // Decide a abertura só depois do login — assim a première 2.0 não se perde no loading.
  useEffect(() => {
    if (session === 'loading' || !session.user || !tourChecked) return
    if (shouldShowFirstExperience(session.user.id)) {
      // A abertura substitui a première antiga e a saudação do dia nesta abertura.
      setFirstExperienceOpen(true)
      setPremiereOpen(false)
      setWelcomeOpen(false)
      return
    }
    if (shouldShowPremiereV2()) {
      setPremiereOpen(true)
      setWelcomeOpen(false)
      return
    }
    if (shouldShowWelcome()) setWelcomeOpen(true)
  }, [session, tourChecked])

  const signedIn = session !== 'loading' && Boolean(session.user)
  useEffect(() => {
    if (!signedIn) return
    return preloadPages()
  }, [signedIn])

  useEffect(() => {
    const replayIntro = () => setFirstExperienceOpen(true)
    window.addEventListener(FIRST_EXPERIENCE_REPLAY_EVENT, replayIntro)
    return () => window.removeEventListener(FIRST_EXPERIENCE_REPLAY_EVENT, replayIntro)
  }, [])

  const sessionUserId = session !== 'loading' ? session.user?.id ?? null : null
  const closeFirstExperience = useCallback(
    (exit: FirstExperienceExit) => {
      if (sessionUserId) markFirstExperienceSeen(sessionUserId)
      markPremiereV2Seen()
      markWelcomeShownToday()
      setFirstExperienceOpen(false)
      setWelcomeOpen(false)
      setPremiereOpen(false)
      // O onboarding é opcional: o tour só abre se a pessoa escolher "Conhecer o Atlas".
      setTourOpen(exit.kind === 'tour')
      if (exit.kind === 'codex-link') {
        codexAuth.dismissOnboarding()
        setLinkModalOpen(true)
      }
    },
    [sessionUserId, codexAuth],
  )

  useEffect(() => {
    function replay() {
      setTourOpen(true)
    }
    window.addEventListener(PRODUCT_TOUR_REPLAY_EVENT, replay)
    return () => window.removeEventListener(PRODUCT_TOUR_REPLAY_EVENT, replay)
  }, [])

  const finishTour = useCallback(() => {
    setTourOpen(false)
    const seen = settingsRef.current?.seenProductTours ?? []
    const seenProductTours = seen.includes('home') ? seen : [...seen, 'home']
    void api.settings.update({ productTourCompleted: true, seenProductTours }).then(setSettings).catch(() => undefined)
  }, [api])

  const finishTourAndConnect = useCallback(() => {
    setTourOpen(false)
    const seen = settingsRef.current?.seenProductTours ?? []
    const seenProductTours = seen.includes('home') ? seen : [...seen, 'home']
    void api.settings.update({ productTourCompleted: true, seenProductTours }).then(setSettings).catch(() => undefined)
    codexAuth.dismissOnboarding()
    setLinkModalOpen(true)
  }, [api, codexAuth])

  const markPageTourSeen = useCallback((id: string) => {
    const seen = settingsRef.current?.seenProductTours ?? []
    if (seen.includes(id)) return
    const seenProductTours = [...seen, id]
    settingsRef.current = settingsRef.current
      ? { ...settingsRef.current, seenProductTours }
      : settingsRef.current
    setSettings((current) => (current ? { ...current, seenProductTours } : current))
    void api.settings.update({ seenProductTours }).then(setSettings).catch(() => undefined)
  }, [api])

  const handleOnboardingLink = useCallback(() => {
    codexAuth.dismissOnboarding()
    setLinkModalOpen(true)
  }, [codexAuth])

  const handleOnboardingSkip = useCallback(() => {
    codexAuth.dismissOnboarding()
  }, [codexAuth])

  if (session === 'loading') {
    return <AppBootFallback />
  }

  if (!session.user) {
    return (
      <ToastProvider>
        <Suspense fallback={<AppBootFallback />}>
          <LoginPage onSignedIn={setSession} />
        </Suspense>
      </ToastProvider>
    )
  }

  return (
        <ToastProvider>
      <HashRouter>
        <AppUpdateProvider>
        <WorkspaceCapabilitiesProvider>
        <AiClipAccessProvider accountId={session.user.id}>
        <OwnerStationAccessProvider>
        <CreateActionsProvider>
        <ShortsGenerationProvider>
        <MusicCaptionGenerationProvider>
        <EditorExportProvider>
        <ComfyQueueProvider>
        <ActiveProjectProvider>
        <div className="atlas-shell flex h-full w-full flex-col overflow-hidden text-text">
          <Suspense fallback={null}>
            <EditorExportTopBar />
          </Suspense>
          <div className="flex min-h-0 flex-1 overflow-hidden">
          <AppSidebar codexStatus={codexAuth.status} accountId={session.user.id} appVersion={appVersion} />
          <div className="flex min-w-0 flex-1 flex-col bg-transparent">
            <TopBar settings={settings} />
            <ActiveProjectsBar />
            <ProductionNavigation />
            <main className="min-h-0 flex-1 overflow-hidden bg-transparent">
              <RouteTransition>
              <Suspense fallback={<RouteFallback />}>
              <Routes>
                <Route path="/" element={<HomePage />} />

                <Route path="/musica" element={<ProjectsPage projectType="music" />} />
                <Route path="/musica/a-fazer" element={<Navigate to="/musica" replace />} />
                <Route path="/musica/projetos/:id" element={<ProjectDetailPage projectType="music" />} />
                <Route path="/musica/faixas" element={<MusicPage />} />
                <Route path="/musica/faixas/:id" element={<MusicEditorPage />} />
                <Route path={MUSIC_COVERS_PATH} element={<MusicCoversPage />} />
                <Route path={MUSIC_PROMPTS_PATH} element={<PromptsPage />} />
                {/* O Atlas Flow trabalha por trás das outras telas: endereços antigos voltam aos projetos. */}
                <Route path={MUSIC_FLOW_PATH} element={<Navigate to="/musica" replace />} />
                <Route path={MUSIC_FLOW_STUDIO_PATH} element={<Navigate to="/musica" replace />} />
                <Route path={MUSIC_LIPSYNC_PATH} element={<LipSyncRefsPage />} />
                <Route path={MUSIC_AI_STUDIO_PATH} element={<AiClipRouteGate />} />
                <Route path={`${MUSIC_AI_STUDIO_PATH}/:runId`} element={<AiClipRouteGate />} />
                <Route path="/flow" element={<Navigate to="/musica" replace />} />

                <Route path="/neural" element={<AtlasNeuralPage />} />
                <Route path="/atlas-preview" element={<AtlasPreviewPage />} />
                <Route path="/live-director" element={<OwnerStationRouteGate><LiveDirectorPage /></OwnerStationRouteGate>} />
                <Route path="/coletaneas" element={<OwnerStationRouteGate><CompilationsPage /></OwnerStationRouteGate>} />
                <Route path="/canais" element={<ChannelsPage />} />
                <Route path="/canais/agenda" element={<ChannelAgendaPage />} />
                <Route path="/canais/publicados" element={<ChannelPublishedVideosPage />} />
                <Route path="/canais/:id/identidade" element={<ArtistIdentityPage />} />
                <Route path="/canais/:id/videos/:videoId" element={<ChannelCalendarPage />} />
                <Route path="/canais/:id" element={<ChannelCalendarPage />} />
                <Route path="/shorts" element={<ShortsProjectsPage />} />
                <Route path="/shorts/:jobId" element={<ShortsStudioPage />} />
                <Route path="/editor" element={<EditorProjectsPage />} />
                <Route path="/editor/:id" element={<EditorPage />} />
                <Route path="/ideias" element={<IdeasPage />} />
                <Route path="/tarefas" element={<TasksPage />} />
                <Route path="/financeiro" element={<FinanceiroPage />} />
                <Route path="/equipe" element={<TeamChatPage account={session.user} />} />
                <Route path="/chat" element={<OpenChatRedirect />} />
                <Route path="/prompts" element={<Navigate to={MUSIC_PROMPTS_PATH} replace />} />
                <Route
                  path="/configuracoes"
                  element={
                    <SettingsPage
                      onSettingsSaved={setSettings}
                      codexAuth={codexAuth}
                      onRequestLink={() => setLinkModalOpen(true)}
                    />
                  }
                />

                <Route path="/historia" element={<Navigate to="/musica" replace />} />
                <Route path="/historia/*" element={<Navigate to="/musica" replace />} />
                <Route path="/create" element={<Navigate to="/musica" replace />} />
                <Route path="/nichos" element={<Navigate to="/musica" replace />} />
                <Route path="/niches" element={<Navigate to="/musica" replace />} />
                <Route path="/roteiros" element={<Navigate to="/musica" replace />} />
                <Route path="/scripts" element={<Navigate to="/musica" replace />} />
                <Route path="/roteiros/:id" element={<Navigate to="/musica" replace />} />
                <Route path="/scripts/:id" element={<Navigate to="/musica" replace />} />
                <Route path="/musicas" element={<Navigate to="/musica" replace />} />
                <Route
                  path="/musicas/:id"
                  element={<LegacyRedirect to={(id) => `/musica/faixas/${id}`} />}
                />
                <Route path="/channels" element={<Navigate to="/canais" replace />} />
                <Route
                  path="/channels/:id"
                  element={<LegacyRedirect to={(id) => `/canais/${id}`} />}
                />
                <Route path="/settings" element={<Navigate to="/configuracoes" replace />} />
                <Route path="*" element={<Navigate to="/" replace />} />
              </Routes>
              </Suspense>
              </RouteTransition>
            </main>
          </div>
          </div>
        </div>
        <Suspense fallback={null}>
          <ChatDock />
          <ComfyQueueDock />
          <TeamChatIncoming accountId={session.user.id} />
          <ReleaseNotificationBridge />
        </Suspense>

        {firstExperienceOpen ? (
          <Suspense fallback={<div className="fixed inset-0 z-[400] bg-bg" aria-hidden />}>
            <CinematicFirstExperience
              name={settings?.accountName?.trim() || session.user.name}
              codexConnected={codexAuth.isConnected}
              onExit={closeFirstExperience}
            />
          </Suspense>
        ) : null}

        {premiereOpen && !firstExperienceOpen && tourChecked ? (
          <Suspense fallback={null}>
            <WelcomePremiereV2
              name={settings?.accountName?.trim() || session.user.name}
              onDone={closePremiere}
            />
          </Suspense>
        ) : null}

        {welcomeOpen && !premiereOpen && !firstExperienceOpen && tourChecked ? (
          <Suspense fallback={null}>
            <WelcomeSplash
              name={settings?.accountName?.trim() || session.user.name}
              onDone={closeWelcome}
            />
          </Suspense>
        ) : null}

        {tourOpen && !welcomeOpen && !premiereOpen && !firstExperienceOpen ? (
          <Suspense fallback={null}>
            <ProductTour
              open
              steps={INTRO_TOUR_STEPS}
              aiConnected={codexAuth.isConnected}
              offerConnect
              focusHome
              onComplete={finishTour}
              onConnectAi={finishTourAndConnect}
            />
          </Suspense>
        ) : null}
        <Suspense fallback={null}>
          <PageTourHost
            ready={tourChecked}
            blocked={welcomeOpen || premiereOpen || firstExperienceOpen || tourOpen || codexAuth.showOnboarding || linkModalOpen}
            seen={settings?.seenProductTours ?? []}
            onSeen={markPageTourSeen}
            onActiveChange={setPageTourOpen}
          />
        </Suspense>

        {/* Onboarding modal - first run only, depois do tour */}
        {tourChecked && !welcomeOpen && !firstExperienceOpen && !tourOpen && !pageTourOpen && codexAuth.showOnboarding ? (
          <Suspense fallback={null}>
            <CodexOnboarding open onLink={handleOnboardingLink} onSkip={handleOnboardingSkip} />
          </Suspense>
        ) : null}

        {/* Link/unlink modal */}
        {linkModalOpen ? (
          <Suspense fallback={null}>
            <CodexLinkModal
              open
              codexAuth={codexAuth}
              onClose={() => setLinkModalOpen(false)}
            />
          </Suspense>
        ) : null}
        </ActiveProjectProvider>
        </ComfyQueueProvider>
        </EditorExportProvider>
        </MusicCaptionGenerationProvider>
        </ShortsGenerationProvider>
        </CreateActionsProvider>
        </OwnerStationAccessProvider>
        </AiClipAccessProvider>
        </WorkspaceCapabilitiesProvider>
      </AppUpdateProvider>
      </HashRouter>
    </ToastProvider>
  )
}
