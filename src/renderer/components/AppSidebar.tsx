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
import type { AtlasRuntimeBuildInfo, CodexStatus } from '@shared/types'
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
  featured?: boolean
}

type NavSection = {
  id: string
  label: string
  items: NavItem[]
}

const navSections: NavSection[] = [
  {
    id: 'geral',
    label: 'Produzir',
    items: [
      { to: '/', label: 'Início', icon: Home, end: true },
      { to: MUSIC_AI_STUDIO_PATH, label: 'Clipe com IA', icon: Sparkles, featured: true },
    ],
  },
  {
    id: 'estudio',
    label: 'Estúdio',
    items: [
      { to: '/editor', label: 'Editor', icon: Film },
      { to: MUSIC_TRACKS_PATH, label: 'Cortes', icon: Scissors },
      { to: MUSIC_LIPSYNC_PATH, label: 'Lipsync', icon: Mic2 },
      { to: MUSIC_FLOW_PATH, label: 'Flow', icon: Workflow },
      { to: MUSIC_PROMPTS_PATH, label: 'Prompts', icon: MessageSquareText },
      { to: MUSIC_COVERS_PATH, label: 'Capas', icon: Image },
      { to: '/shorts', label: 'Shorts', icon: Clapperboard },
      { to: '/ideias', label: 'Ideias', icon: Lightbulb },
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
  appVersion = '1.0',
}: {
  codexStatus: CodexStatus | null
  accountId: string
  appVersion?: string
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
  const [buildInfo, setBuildInfo] = useState<AtlasRuntimeBuildInfo | null>(null)
  const compactViewport = useMediaQuery('(max-width: 1100px)')
  const shortViewport = useMediaQuery('(max-height: 840px)')
  const isEditorCanvasRoute = /^\/editor\/[^/]+/.test(pathname)
  const userToggledRef = useRef(false)
  const collapsedRef = useRef(false)
  const tourLockRef = useRef(false)
  const tourRestoreRef = useRef<boolean | null>(null)
  const editorRestoreRef = useRef<boolean | null>(null)

  const [collapsed, setCollapsed] = useState(() => {
    try {
      return localStorage.getItem(SIDEBAR_COLLAPSED_KEY) === '1'
    } catch {
      return false
    }
  })
  collapsedRef.current = collapsed

  useEffect(() => {
    let cancelled = false
    if (typeof api.system?.getBuildInfo === 'function') {
      void api.system
        .getBuildInfo()
        .then((info) => {
          if (!cancelled && info) setBuildInfo(info)
        })
        .catch(() => undefined)
    }
    return () => {
      cancelled = true
    }
  }, [api])

  const isDesignLabEnv = buildInfo?.environmentKind === 'design_lab'

  useEffect(() => {
    if ((isDesignLabEnv || buildInfo?.isDevPilot) && buildInfo?.environmentBadgeLabel) {
      document.title = buildInfo.environmentBadgeLabel
    }
  }, [isDesignLabEnv, buildInfo?.isDevPilot, buildInfo?.environmentBadgeLabel])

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
    if (userToggledRef.current || tourLockRef.current || isEditorCanvasRoute) return
    if (compactViewport) setCollapsed(true)
  }, [compactViewport, isEditorCanvasRoute])

  // No Editor de Vídeo (/editor/:id), recolhe automaticamente para trilho de 56px, liberando monitor e timeline.
  useEffect(() => {
    if (tourLockRef.current) return
    if (isEditorCanvasRoute) {
      if (editorRestoreRef.current === null) {
        editorRestoreRef.current = collapsedRef.current
      }
      if (!collapsedRef.current) {
        setCollapsed(true)
      }
      return
    }
    if (editorRestoreRef.current !== null) {
      const prev = editorRestoreRef.current
      editorRestoreRef.current = null
      setCollapsed(prev)
    }
  }, [isEditorCanvasRoute])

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
    editorRestoreRef.current = null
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
    const height = 20
    const y = link.offsetTop + (link.offsetHeight - height) / 2
    if (!indicatorPlacedRef.current) {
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
    startTransition(() => {
      navigate(to)
    })
  }

  const shortCommit = buildInfo?.commitShort
    ? `${buildInfo.commitShort}${buildInfo.dirty ? '+' : ''}`
    : null
  const envCompactLabel = isDesignLabEnv
    ? 'Design Lab'
    : buildInfo?.isDevPilot
      ? 'Dev Piloto'
      : buildInfo?.isIsolatedBeta
        ? 'Beta'
        : null
  const buildDisplayText = [`v${appVersion}`, envCompactLabel, shortCommit].filter(Boolean).join(' · ')
  const buildTitleText = buildInfo
    ? `${buildInfo.environmentBadgeLabel ?? buildInfo.label}${buildInfo.branch ? ` · ${buildInfo.branch}` : ''}`
    : `Atlas Studio v${appVersion}`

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
            'atlas-press group relative flex items-center rounded-lg text-[13px] tracking-[-0.01em] transition-colors duration-150',
            collapsed ? 'justify-center px-0' : 'gap-2.5 px-2.5',
            shortViewport ? 'h-8' : 'h-[34px]',
            item.featured ? 'font-medium' : 'font-normal',
            active
              ? 'bg-white/[0.06] font-medium text-text'
              : item.featured
                ? 'text-ivory hover:bg-gold/[0.08]'
                : 'text-muted hover:bg-white/[0.04] hover:text-text',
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
                  'relative flex h-5 w-5 shrink-0 items-center justify-center transition-colors',
                  active
                    ? 'text-accent'
                    : item.featured
                      ? 'text-gold group-hover:text-gold-hi'
                      : 'text-muted-2 group-hover:text-text',
                )}
              >
                <item.icon className="h-[16px] w-[16px]" strokeWidth={active ? 2 : 1.75} />
                {collapsed && item.badge ? (
                  <span className="absolute -right-1 -top-1 h-1.5 w-1.5 rounded-full bg-caution" />
                ) : null}
                {collapsed && item.to === '/tarefas' && pendingCount > 0 ? (
                  <span className="absolute -right-1 -top-1 h-1.5 w-1.5 rounded-full bg-accent" />
                ) : null}
                {collapsed && item.to === '/equipe' && onlineCount > 0 ? (
                  <span className="absolute -right-1.5 -top-1.5 flex h-3.5 min-w-3.5 items-center justify-center rounded-full bg-accent px-0.5 text-[10px] font-semibold leading-none text-on-accent">
                    {onlineCount > 9 ? '9+' : onlineCount}
                  </span>
                ) : null}
                {collapsed &&
                ((item.to === '/shorts' && shortsGeneration.hasActiveAnalysis) ||
                  (item.to === MUSIC_TRACKS_PATH && musicCaptionGeneration.hasActiveGeneration) ||
                  (item.to === '/editor' && editorExport?.hasActiveExport)) ? (
                  <span className="absolute -right-1 -top-1 h-1.5 w-1.5 rounded-full bg-accent" />
                ) : null}
              </span>

              {collapsed ? null : (
                <>
                  <span className="min-w-0 flex-1 truncate">{item.label}</span>
                  {item.badge ? (
                    <span className="rounded bg-warning-subtle px-1.5 py-0.5 text-xs font-medium text-warning">
                      {item.badge}
                    </span>
                  ) : null}
                  {item.to === '/tarefas' && pendingCount > 0 ? (
                    <span className="rounded bg-elevated px-1.5 py-0.5 text-xs font-medium tabular-nums text-muted">
                      {pendingCount}
                    </span>
                  ) : null}
                  {item.to === '/equipe' && onlineCount > 0 ? (
                    <span className="text-xs font-semibold tabular-nums text-accent">
                      {onlineCount}
                    </span>
                  ) : null}
                  {(item.to === '/shorts' && shortsGeneration.hasActiveAnalysis) ||
                  (item.to === MUSIC_TRACKS_PATH && musicCaptionGeneration.hasActiveGeneration) ||
                  (item.to === '/editor' && editorExport?.hasActiveExport) ? (
                    <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-accent" />
                  ) : null}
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
        collapsed ? 'w-[56px]' : 'w-[228px]',
      )}
    >
      <button
        type="button"
        title={collapseLabel}
        aria-label={collapseLabel}
        aria-expanded={!collapsed}
        onClick={toggleCollapsed}
        className="absolute right-0 top-[14px] z-20 flex h-6 w-6 translate-x-1/2 items-center justify-center rounded-md border border-border-soft bg-topbar text-muted-2 shadow-card transition-colors hover:border-border hover:bg-elevated hover:text-text"
      >
        {collapsed ? <ChevronRight className="h-3.5 w-3.5" /> : <ChevronLeft className="h-3.5 w-3.5" />}
      </button>

      {/* Identidade Atlas Studio */}
      <div
        className={cn(
          'relative flex h-[52px] shrink-0 items-center border-b border-border-soft/70',
          collapsed ? 'justify-center px-2' : 'gap-2.5 px-3.5',
        )}
      >
        <AtlasLogo
          variant="mark"
          className={cn(
            'shrink-0 rounded-lg border border-gold-line/80',
            collapsed ? 'h-8 w-8' : 'h-8 w-8',
          )}
        />
        {collapsed ? null : (
          <div className="min-w-0 leading-none">
            <p className="font-display text-[19px] leading-none tracking-[-0.01em] text-ivory">
              Atlas
            </p>
            <p className="mt-0.5 text-[11px] font-medium uppercase tracking-[0.2em] text-gold">
              Studio
            </p>
          </div>
        )}
      </div>

      {/* Navegação principal */}
      <nav
        ref={navRef}
        aria-label="Navegação principal"
        className={cn(
          'sidebar-nav relative flex min-h-0 flex-1 flex-col overflow-y-auto pb-2',
          collapsed ? 'gap-2.5 px-1.5 pt-2.5' : shortViewport ? 'gap-2.5 px-2.5 pt-2' : 'gap-4 px-2.5 pt-3',
        )}
      >
        <span
          ref={indicatorRef}
          aria-hidden
          className="atlas-nav-indicator pointer-events-none absolute left-0 top-0 h-5 w-[2.5px] rounded-r-full bg-accent opacity-0"
        />
        {navSections.map((section, sectionIndex) => (
          <div key={section.id} className="flex flex-col gap-0.5">
            {collapsed ? (
              sectionIndex > 0 ? <div className="mx-auto my-1 h-px w-5 bg-border-soft" aria-hidden /> : null
            ) : shortViewport && sectionIndex === 0 ? null : (
              <p className="px-2.5 pb-1 text-xs font-medium tracking-[0.04em] text-muted-2">
                {section.label}
              </p>
            )}
            {section.items.map((item) => renderNavLink(item))}
          </div>
        ))}
      </nav>

      {/* Rodapé operacional sem sobreposição flutuante */}
      <div
        className={cn(
          'relative mt-auto flex flex-col gap-1.5 border-t border-border-soft/80 py-2.5',
          collapsed ? 'px-1.5' : 'px-2.5',
        )}
      >
        {renderNavLink(settingsItem)}
        <SidebarUpdateCard compact={collapsed || shortViewport} />
        <AtlasAiStatusCard view={aiStatus} onClick={openAiSettings} compact={collapsed || shortViewport} />
        <div
          role="status"
          data-testid="app-build-badge"
          aria-label="Versão e identificador do build do aplicativo"
          title={buildTitleText}
          className={cn(
            'truncate tabular-nums text-muted-2',
            collapsed ? 'px-0.5 text-center text-[11px]' : 'px-2 pt-0.5 text-xs',
          )}
        >
          {collapsed ? `v${appVersion.split('.').slice(0, 2).join('.')}` : buildDisplayText}
        </div>
      </div>
    </aside>
  )
}
