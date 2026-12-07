import { useEffect, useState } from 'react'
import { useLocation } from 'react-router-dom'
import { MessageSquare } from 'lucide-react'
import { AccountMenu } from './AccountMenu'
import { GlobalSearch } from './GlobalSearch'
import { HeaderChannelSwitcher } from './HeaderChannelSwitcher'
import { NewMenuButton } from './NewMenuButton'
import { NotificationBell } from './NotificationBell'
import { InternalProcessMonitorButton } from './InternalProcessMonitor'
import { getAtlasApi } from '../lib/api'
import { openAtlasChat } from '../lib/chatEvents'
import type { AppSettings, AtlasRuntimeBuildInfo } from '@shared/types'

export function TopBar({ settings }: { settings: AppSettings | null }) {
  const location = useLocation()
  const [buildInfo, setBuildInfo] = useState<AtlasRuntimeBuildInfo | null>(null)

  useEffect(() => {
    let active = true
    const api = getAtlasApi()
    api?.system
      ?.getBuildInfo?.()
      .then((info) => {
        if (active) setBuildInfo(info)
      })
      .catch(() => undefined)
    return () => {
      active = false
    }
  }, [])

  // Na tela ativa do editor de vídeo (/editor/:id), o cabeçalho próprio assume o topo.
  if (/^\/editor\/[^/]+/.test(location.pathname)) {
    return null
  }

  const isDesignLabEnv = buildInfo?.environmentKind === 'design_lab'
  const environmentBadgeLabel =
    isDesignLabEnv || buildInfo?.isDevPilot ? buildInfo?.environmentBadgeLabel ?? null : null

  return (
    <header
      data-tour="topbar"
      className="relative flex h-[52px] shrink-0 items-center gap-3 border-b border-border-soft bg-topbar px-4 sm:px-5"
    >
      <div className="min-w-0 flex-1 basis-[10rem] max-w-[16rem]">
        <GlobalSearch />
      </div>

      <div className="flex min-w-0 shrink-0 items-center justify-center gap-2">
        <HeaderChannelSwitcher />
        {environmentBadgeLabel ? (
          <span
            data-testid={
              isDesignLabEnv ? 'app-design-lab-environment-badge' : 'app-pilot-environment-badge'
            }
            title={`Ambiente isolado (${buildInfo?.label ?? environmentBadgeLabel})`}
            className="hidden shrink-0 items-center gap-1.5 rounded-md border border-gold-line bg-gold-subtle px-2.5 py-1 text-xs font-medium tracking-[0.06em] text-ivory xl:inline-flex"
          >
            <span className="h-1.5 w-1.5 rounded-full bg-gold" aria-hidden="true" />
            {environmentBadgeLabel}
          </span>
        ) : null}
      </div>

      <div className="flex shrink-0 items-center gap-1.5 sm:gap-2">
        <InternalProcessMonitorButton />
        <NotificationBell />
        <button
          type="button"
          data-tour="chat"
          aria-label="Abrir assistente Atlas"
          title="Abrir assistente Atlas"
          onClick={() => openAtlasChat()}
          className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-transparent text-muted transition-colors hover:border-border-soft hover:bg-hover hover:text-text"
        >
          <MessageSquare className="h-4 w-4" />
        </button>
        <NewMenuButton />
        <AccountMenu settings={settings} />
      </div>
    </header>
  )
}
