import { useLocation } from 'react-router-dom'
import { AccountMenu } from './AccountMenu'
import { GlobalSearch } from './GlobalSearch'
import { HeaderChannelSwitcher } from './HeaderChannelSwitcher'
import { NewMenuButton } from './NewMenuButton'
import { NotificationBell } from './NotificationBell'
import { InternalProcessMonitorButton } from './InternalProcessMonitor'
import type { AppSettings } from '@shared/types'

export function TopBar({ settings }: { settings: AppSettings | null }) {
  const location = useLocation()

  // Na tela ativa do editor de vídeo (/editor/:id), o cabeçalho próprio de 51px assume o topo.
  if (/^\/editor\/[^/]+/.test(location.pathname)) {
    return null
  }

  return (
    <header
      data-tour="topbar"
      className="relative flex h-14 shrink-0 items-center gap-2 border-b border-border-soft bg-topbar px-3 sm:h-[68px] sm:gap-4 sm:px-6"
    >
      <div className="min-w-0 flex-1 basis-[12rem] max-w-[22rem]">
        <GlobalSearch />
      </div>

      <div className="flex min-w-0 flex-[1.4] justify-center">
        <HeaderChannelSwitcher />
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
