import { useEffect, useState } from 'react'
import { useLocation } from 'react-router-dom'
import { AccountMenu } from './AccountMenu'
import { GlobalSearch } from './GlobalSearch'
import { HeaderChannelSwitcher } from './HeaderChannelSwitcher'
import { NewMenuButton } from './NewMenuButton'
import { NotificationBell } from './NotificationBell'
import { InternalProcessMonitorButton } from './InternalProcessMonitor'
import { getAtlasApi } from '../lib/api'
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

  // Na tela ativa do editor de vídeo (/editor/:id), o cabeçalho próprio de 51px assume o topo.
  if (/^\/editor\/[^/]+/.test(location.pathname)) {
    return null
  }

  const pilotBadgeLabel = buildInfo?.isDevPilot ? buildInfo.environmentBadgeLabel : null

  return (
    <header
      data-tour="topbar"
      className="relative flex h-14 shrink-0 items-center gap-2 border-b border-border-soft bg-topbar px-3 sm:h-[68px] sm:gap-4 sm:px-6"
    >
      <div className="min-w-0 flex-1 basis-[12rem] max-w-[22rem]">
        <GlobalSearch />
      </div>

      <div className="flex min-w-0 flex-[1.4] items-center justify-center gap-2.5">
        <HeaderChannelSwitcher />
        {pilotBadgeLabel ? (
          <span
            data-testid="app-pilot-environment-badge"
            title={`Ambiente isolado de desenvolvimento piloto (${buildInfo?.label ?? 'DEV'})`}
            className="inline-flex shrink-0 items-center gap-1.5 rounded-full border border-gold/40 bg-gold/10 px-2.5 py-0.5 text-xs font-semibold tracking-[0.08em] text-gold"
          >
            <span className="h-1.5 w-1.5 rounded-full bg-gold" aria-hidden="true" />
            {pilotBadgeLabel}
          </span>
        ) : null}
      </div>

      {/* Ordem: ferramentas discretas → ação principal (Novo) → conta */}
      <div className="flex shrink-0 items-center gap-1.5 sm:gap-3">
        <InternalProcessMonitorButton />
        <NotificationBell />
        <NewMenuButton />
        <AccountMenu settings={settings} />
      </div>
    </header>
  )
}
