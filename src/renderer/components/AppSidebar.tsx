import { NavLink, useLocation, useNavigate } from 'react-router-dom'
import { startTransition, useEffect, useLayoutEffect, useRef, useState, type ComponentType, type MouseEvent } from 'react'
import {
  CheckSquare,
  ChevronLeft,
  ChevronRight,
  Clapperboard,
  Film,
  Home,
  Image,
  Lightbulb,
  Loader2,
  MessageSquareText,
  MessagesSquare,
  Mic2,
  Scissors,
  Settings,
  Sparkles,
  Tv,
  Wallet,
  Workflow,
} from 'lucide-react'
import { AI_SETTINGS_HREF, deriveAtlasAiStatus } from '@shared/atlasAiStatus'
import type { CodexStatus } from '@shared/types'
import {
  MUSIC_AI_STUDIO_PATH,
  MUSIC_COVERS_PATH,
  MUSIC_FLOW_PATH,
  MUSIC_LIPSYNC_PATH,
  MUSIC_PROMPTS_PATH,
  MUSIC_TRACKS_PATH,
} from '@shared/workspaceCapabilities'
import { AtlasAiStatusCard } from './AtlasAiStatusCard'
import { AtlasLogo } from './AtlasLogo'
import { SidebarUpdateCard } from './SidebarUpdateCard'
import sidebarBg from '../assets/sidebar-bg.jpg'
import { ENVIRONMENTS } from '../lib/environments'
import { cn } from '../lib/utils'
import { getAtlasApi } from '../lib/api'
import { getCachedOnlinePeers, getCachedTasks } from '../lib/initialDataCache'
import { onTasksChanged } from '../lib/taskEvents'
import { useAntigravityStatus } from '../hooks/useAntigravityStatus'
import { useMediaQuery } from '../hooks/useMediaQuery'
import { useShortsGeneration } from '../hooks/useShortsGeneration'
import { useMusicCaptionGeneration } from '../hooks/useMusicCaptionGeneration'
import { useOptionalEditorExport } from '../hooks/useEditorExport'
import { PRODUCT_TOUR_ACTIVE_EVENT } from '../lib/productTourEvents'

type NavItem = {
  to: string
  label: string
  icon: ComponentType<{ className?: string; strokeWidth?: number }>
  end?: boolean
  badge?: string
}

type NavSection = {
  id: string
  label: string
  items: NavItem[]
}

const navSections: NavSection[] = [
  {
    id: 'geral',
    label: 'Geral',
    items: [{ to: '/', label: 'Início', icon: Home, end: true }],
  },
  {
    id: 'estudio',
    label: 'Estúdio',
    items: [
      { to: MUSIC_AI_STUDIO_PATH, label: 'Clipe com IA', icon: Sparkles },
      { to: MUSIC_PROMPTS_PATH, label: 'Prompts', icon: MessageSquareText },
      { to: MUSIC_TRACKS_PATH, label: 'Cortes', icon: Scissors },
      { to: MUSIC_COVERS_PATH, label: 'Capas', icon: Image },
      { to: MUSIC_LIPSYNC_PATH, label: 'Lipsync', icon: Mic2 },
      { to: MUSIC_FLOW_PATH, label: 'Flow', icon: Workflow },
      { to: '/editor', label: 'Editor', icon: Film },
      { to: '/ideias', label: 'Ideias', icon: Lightbulb },
      { to: '/shorts', label: 'Shorts', icon: Clapperboard },
    ],
  },
  {
    id: 'operacao',
    label: 'Operação',
    items: [
      { to: '/canais', label: 'Canais', icon: Tv },
      { to: '/equipe', label: 'Chat', icon: MessagesSquare },
      { to: '/tarefas', label: 'Tarefas', icon: CheckSquare },
      { to: '/financeiro', label: 'Financeiro', icon: Wallet },
    ],
  },
]

const settingsItem: NavItem = {
  to: '/configuracoes',
  label: 'Configurações',
  icon: Settings,
}

function isSidebarLinkActive(to: string, pathname: string, matched: boolean): boolean {
  if (to === ENVIRONMENTS.music.basePath) {
    return (
      pathname === ENVIRONMENTS.music.basePath ||
      (pathname.startsWith(`${ENVIRONMENTS.music.basePath}/`) &&
        !pathname.startsWith(MUSIC_PROMPTS_PATH) &&
        !pathname.startsWith(MUSIC_TRACKS_PATH) &&
        !pathname.startsWith(MUSIC_COVERS_PATH) &&
        !pathname.startsWith(MUSIC_LIPSYNC_PATH) &&
        !pathname.startsWith(MUSIC_FLOW_PATH) &&
        !pathname.startsWith(MUSIC_AI_STUDIO_PATH))
    )
  }
  if (to === MUSIC_AI_STUDIO_PATH) {
    return pathname === MUSIC_AI_STUDIO_PATH || pathname.startsWith(`${MUSIC_AI_STUDIO_PATH}/`)
  }
  if (to === MUSIC_PROMPTS_PATH) {
    return pathname === MUSIC_PROMPTS_PATH || pathname.startsWith(`${MUSIC_PROMPTS_PATH}/`)
  }
  if (to === MUSIC_TRACKS_PATH) {
    return pathname === MUSIC_TRACKS_PATH || pathname.startsWith(`${MUSIC_TRACKS_PATH}/`)
  }
  if (to === MUSIC_COVERS_PATH) {
    return pathname === MUSIC_COVERS_PATH || pathname.startsWith(`${MUSIC_COVERS_PATH}/`)
  }
  if (to === MUSIC_LIPSYNC_PATH) {
    return pathname === MUSIC_LIPSYNC_PATH || pathname.startsWith(`${MUSIC_LIPSYNC_PATH}/`)
  }
  return matched
}

const SIDEBAR_COLLAPSED_KEY = 'atlas.sidebar.collapsed'

export function AppSidebar({
  codexStatus,
  accountId,
}: {
  codexStatus: CodexStatus | null
  accountId: string
}) {
  const api = getAtlasApi()
  const navigate = useNavigate()
  const { pathname, search } = useLocation()
  const antigravityStatus = useAntigravityStatus()
  const aiStatus = deriveAtlasAiStatus(codexStatus, antigravityStatus)
  const shortsGeneration = useShortsGeneration()
  const musicCaptionGeneration = useMusicCaptionGeneration()
  const editorExport = useOptionalEditorExport()
  const [pendingCount, setPendingCount] = useState(0)
  const [onlineCount, setOnlineCount] = useState(0)
  const compactViewport = useMediaQuery('(max-width: 1100px)')
  const userToggledRef = useRef(false)
  const collapsedRef = useRef(false)
  const tourLockRef = useRef(false)
  const tourRestoreRef = useRef<boolean | null>(null)
  const [collapsed, setCollapsed] = useState(() => {
    try {
      return localStorage.getItem(SIDEBAR_COLLAPSED_KEY) === '1'
    } catch {
      return false
    }
  })
  collapsedRef.current = collapsed

  useEffect(() => {
    function refresh() {
      void getCachedTasks(api)
        .then((tasks) => setPendingCount(tasks.filter((task) => task.status === 'pending').length))
        .catch((error) => console.error('[atlas] falha ao contar tarefas pendentes', error))
    }
    refresh()
    return onTasksChanged(refresh)
  }, [api])

  useEffect(() => {
    let cancelled = false

    function applyPeers(peers: { id: string }[]) {
      if (cancelled) return
      setOnlineCount(peers.filter((peer) => peer.id && peer.id !== accountId).length)
    }

    void getCachedOnlinePeers(api).then(applyPeers).catch(() => undefined)
    const offPresence = api.teamChat.onPresence(applyPeers)

    return () => {
      cancelled = true
      offPresence()
    }
  }, [accountId, api])

  useEffect(() => {
    if (userToggledRef.current || tourLockRef.current) return
    if (compactViewport) setCollapsed(true)
  }, [compactViewport])

  useEffect(() => {
    function onTour(event: Event) {
      const active = Boolean((event as CustomEvent<{ active?: boolean }>).detail?.active)
      tourLockRef.current = active
      if (active) {
        if (tourRestoreRef.current === null) tourRestoreRef.current = collapsedRef.current
        setCollapsed(false)
        return
      }
      if (tourRestoreRef.current !== null) {
        setCollapsed(tourRestoreRef.current)
        tourRestoreRef.current = null
      }
    }
    window.addEventListener(PRODUCT_TOUR_ACTIVE_EVENT, onTour)
    return () => window.removeEventListener(PRODUCT_TOUR_ACTIVE_EVENT, onTour)
  }, [])

  function toggleCollapsed() {
    userToggledRef.current = true
    setCollapsed((current) => {
      const next = !current
      try {
        localStorage.setItem(SIDEBAR_COLLAPSED_KEY, next ? '1' : '0')
      } catch {
        /* ignore */
      }
      return next
    })
  }

  function openAiSettings() {
    const onAiSection =
      pathname === '/configuracoes' && new URLSearchParams(search).get('secao') === 'ia'
    if (onAiSection) {
      document.getElementById('ia')?.scrollIntoView({ behavior: 'smooth', block: 'start' })
      return
    }
    navigate(AI_SETTINGS_HREF)
  }

  const collapseLabel = collapsed ? 'Expandir menu' : 'Recolher menu'

  // Indicador deslizante (transitions.dev · sliding indicator): mede o link ativo
  // e move uma única barra via transform — sem re-render, sem layout animado.
  const navRef = useRef<HTMLElement>(null)
  const indicatorRef = useRef<HTMLSpanElement>(null)
  const indicatorPlacedRef = useRef(false)
  useLayoutEffect(() => {
    const nav = navRef.current
    const indicator = indicatorRef.current
    if (!nav || !indicator) return
    const link = nav.querySelector('[data-nav-active]')?.closest('a') as HTMLElement | null
    if (!link) {
      indicator.style.opacity = '0'
      return
    }
    const height = 24
    const y = link.offsetTop + (link.offsetHeight - height) / 2
    if (!indicatorPlacedRef.current) {
      // Primeira medida: posiciona sem animar o deslize.
      const previous = indicator.style.transition
      indicator.style.transition = 'none'
      indicator.style.transform = `translateY(${y}px)`
      void indicator.offsetWidth
      indicator.style.transition = previous
      indicatorPlacedRef.current = true
    } else {
      indicator.style.transform = `translateY(${y}px)`
    }
    indicator.style.opacity = '1'
  }, [pathname, collapsed])

  function goToTab(event: MouseEvent<HTMLAnchorElement>, to: string) {
    if (
      event.defaultPrevented ||
      event.button !== 0 ||
      event.metaKey ||
      event.altKey ||
      event.ctrlKey ||
      event.shiftKey
    ) {
      return
    }
    event.preventDefault()
    // Mantém a sidebar responsiva enquanto a próxima página monta.
    startTransition(() => {
      navigate(to)
    })
  }

  function renderNavLink(item: NavItem) {
    return (
      <NavLink
        key={item.to}
        to={item.to}
        end={item.end}
        title={collapsed ? item.label : undefined}
        onClick={(event) => goToTab(event, item.to)}
        className={({ isActive }) => {
          const active = isSidebarLinkActive(item.to, pathname, isActive)
          return cn(
            'atlas-press group relative flex items-center rounded-xl text-[13px] font-medium tracking-[-0.01em]',
            collapsed ? 'h-12 justify-center px-0' : 'h-12 gap-3 px-1.5',
            active ? 'text-text' : 'text-muted hover:bg-white/[0.04] hover:text-text',
          )
        }}
      >
        {({ isActive }) => {
          const active = isSidebarLinkActive(item.to, pathname, isActive)
          return (
            <>
              {active ? <span data-nav-active hidden /> : null}
              <span
                className={cn(
                  'relative flex h-10 w-10 shrink-0 items-center justify-center rounded-[12px] border transition-[background-color,color,border-color,box-shadow] duration-200',
                  active
                    ? 'border-accent/20 bg-accent-subtle/90 text-accent shadow-[inset_0_1px_0_rgb(255_255_255/0.06)] backdrop-blur-[2px]'
                    : 'border-white/[0.04] bg-elevated/60 text-muted backdrop-blur-[2px] group-hover:bg-hover/80 group-hover:text-text',
                )}
              >
                <item.icon className="h-[18px] w-[18px]" strokeWidth={1.75} />
                {collapsed && item.badge ? (
                  <span className="absolute -right-0.5 -top-0.5 h-1.5 w-1.5 rounded-full bg-warning" />
                ) : null}
                {collapsed && item.to === '/tarefas' && pendingCount > 0 ? (
                  <span className="absolute -right-0.5 -top-0.5 h-1.5 w-1.5 rounded-full bg-accent" />
                ) : null}
                {collapsed && item.to === '/equipe' && onlineCount > 0 ? (
                  <span className="absolute -right-1 -top-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-accent-subtle px-1 text-[10px] font-semibold leading-none text-accent">
                    {onlineCount > 9 ? '9+' : onlineCount}
                  </span>
                ) : null}
                {collapsed && item.to === '/shorts' && shortsGeneration.hasActiveAnalysis ? (
                  <span className="absolute -right-0.5 -top-0.5 h-1.5 w-1.5 rounded-full bg-accent" />
                ) : null}
                {collapsed &&
                item.to === MUSIC_TRACKS_PATH &&
                musicCaptionGeneration.hasActiveGeneration ? (
                  <span className="absolute -right-0.5 -top-0.5 h-1.5 w-1.5 rounded-full bg-accent" />
                ) : null}
                {collapsed && item.to === '/editor' && editorExport?.hasActiveExport ? (
                  <span className="absolute -right-0.5 -top-0.5 h-1.5 w-1.5 rounded-full bg-accent" />
                ) : null}
              </span>

              {collapsed ? null : (
                <>
                  <span className="min-w-0 flex-1 truncate">{item.label}</span>
                  {item.badge ? (
                    <span className="rounded-md bg-warning-subtle px-1.5 py-0.5 text-[10px] font-semibold text-warning">
                      {item.badge}
                    </span>
                  ) : null}
                  {item.to === '/tarefas' && pendingCount > 0 ? (
                    <span className="rounded-md bg-hover px-1.5 py-0.5 text-[10px] font-semibold tabular-nums text-muted">
                      {pendingCount}
                    </span>
                  ) : null}
                  {item.to === '/equipe' && onlineCount > 0 ? (
                    <span className="text-[11px] font-semibold tabular-nums text-accent">
                      {onlineCount}
                    </span>
                  ) : null}
                  {(item.to === '/shorts' && shortsGeneration.hasActiveAnalysis) ||
                  (item.to === MUSIC_TRACKS_PATH && musicCaptionGeneration.hasActiveGeneration) ||
                  (item.to === '/editor' && editorExport?.hasActiveExport) ? (
                    <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-accent" />
                  ) : item.badge ? null : (
                    <ChevronRight className="h-4 w-4 shrink-0 text-muted-2/80 transition-[color,transform] duration-200 group-hover:translate-x-0.5 group-hover:text-muted" />
                  )}
                </>
              )}
            </>
          )
        }}
      </NavLink>
    )
  }

  return (
    <aside
      data-tour="sidebar"
      className={cn(
        'relative z-10 flex h-full shrink-0 flex-col border-r border-border-soft bg-sidebar transition-[width] duration-200 ease-out',
        collapsed ? 'w-[72px]' : 'w-[252px]',
      )}
    >
      <div className="pointer-events-none absolute inset-0 overflow-hidden" aria-hidden>
        <div className="absolute inset-0 bg-gradient-to-b from-sidebar via-sidebar/95 to-[#051210]/85" />
        <div
          className={cn(
            'absolute inset-x-0 bottom-0 transition-opacity duration-300',
            collapsed
              ? 'h-[52%] min-h-[300px] max-h-[440px] opacity-65'
              : 'h-[62%] min-h-[380px] max-h-[500px] opacity-90',
          )}
          style={{
            WebkitMaskImage:
              'linear-gradient(to bottom, transparent 0%, rgb(0 0 0 / 0.55) 20%, black 42%)',
            maskImage:
              'linear-gradient(to bottom, transparent 0%, rgb(0 0 0 / 0.55) 20%, black 42%)',
          }}
        >
          <img
            src={sidebarBg}
            alt=""
            draggable={false}
            className="h-full w-full select-none object-cover object-bottom"
          />
          <div className="absolute inset-0 bg-gradient-to-b from-[#071513]/75 via-[#071513]/28 to-transparent" />
        </div>
        <div className="absolute inset-x-0 bottom-0 h-24 bg-gradient-to-t from-black/30 via-transparent to-transparent" />
      </div>

      <button
        type="button"
        title={collapseLabel}
        aria-label={collapseLabel}
        aria-expanded={!collapsed}
        onClick={toggleCollapsed}
        className="absolute right-0 top-[1.55rem] z-20 flex h-6 w-6 translate-x-1/2 items-center justify-center rounded-full border border-border-soft bg-sidebar text-muted-2 shadow-card transition-colors hover:bg-elevated hover:text-text"
      >
        {collapsed ? <ChevronRight className="h-3.5 w-3.5" /> : <ChevronLeft className="h-3.5 w-3.5" />}
      </button>

      <div
        className={cn(
          'relative flex items-center overflow-hidden',
          collapsed ? 'justify-center px-2 pb-3 pt-5' : 'justify-center px-3 pb-2 pt-3',
        )}
      >
        {collapsed ? (
          <AtlasLogo
            variant="mark"
            className="relative h-10 w-10 rounded-[11px] border border-white/[0.08] shadow-card"
          />
        ) : (
          <div className="relative flex min-w-0 flex-1 justify-center">
            <AtlasLogo
              variant="horizontal"
              className="h-auto w-full max-w-[212px]"
              alt="Atlas Studio — Central de Produção Musical"
            />
          </div>
        )}
      </div>

      <nav
        ref={navRef}
        className="sidebar-nav relative flex min-h-0 flex-1 flex-col gap-5 overflow-y-auto px-3 pb-2 pt-3"
      >
        <span
          ref={indicatorRef}
          aria-hidden
          className="atlas-nav-indicator pointer-events-none absolute left-0 top-0 h-6 w-[3px] rounded-r-full bg-accent opacity-0 shadow-[0_0_12px_rgb(53_191_155/0.45)]"
        />
        {navSections.map((section) => (
          <div key={section.id} className="flex flex-col gap-1.5">
            {collapsed ? (
              <div className="mx-auto mb-0.5 h-px w-6 bg-border-soft" aria-hidden />
            ) : (
              <div className="flex items-center gap-2.5 px-1.5 pb-0.5">
                <p className="shrink-0 text-[10px] font-semibold uppercase tracking-[0.16em] text-muted-2">
                  {section.label}
                </p>
                <span className="h-px flex-1 bg-border-soft" aria-hidden />
              </div>
            )}
            {section.items.map((item) => renderNavLink(item))}
          </div>
        ))}
      </nav>

      <div className="relative mt-auto flex flex-col gap-2.5 border-t border-white/[0.08] px-3 pb-3 pt-3">
        <div className="relative flex flex-col gap-1.5">{renderNavLink(settingsItem)}</div>
        <div className="relative">
          <SidebarUpdateCard compact={collapsed} />
        </div>
        <div className="relative">
          <AtlasAiStatusCard view={aiStatus} onClick={openAiSettings} compact={collapsed} />
        </div>
      </div>
    </aside>
  )
}
