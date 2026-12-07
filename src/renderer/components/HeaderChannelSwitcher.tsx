import { useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { Check, ChevronDown, Plus, Settings2, Tv } from 'lucide-react'
import type { Channel } from '@shared/types'
import { channelCalendarPath } from '@shared/channelVideos'
import { usePrimaryChannel } from '../hooks/usePrimaryChannel'
import { cn } from '../lib/utils'

function ChannelAvatar({
  channel,
  sizeClass,
  ring,
}: {
  channel: Channel | null
  sizeClass: string
  ring?: boolean
}) {
  const color = channel?.color || '#35bf9b'
  return (
    <div
      className={cn(
        'shrink-0 overflow-hidden rounded-full transition-[box-shadow,transform]',
        sizeClass,
        ring && 'ring-2 ring-accent ring-offset-2 ring-offset-[var(--color-topbar,#0d1414)]',
      )}
      style={{ background: `linear-gradient(145deg, ${color}45, var(--color-elevated))` }}
    >
      {channel?.avatarDataUrl ? (
        <img src={channel.avatarDataUrl} alt="" className="h-full w-full object-cover" />
      ) : (
        <div className="flex h-full w-full items-center justify-center">
          <Tv className="h-3.5 w-3.5 text-muted-2" style={channel ? { color } : undefined} />
        </div>
      )}
    </div>
  )
}

export function HeaderChannelSwitcher() {
  const navigate = useNavigate()
  const { pathname, channels, selected, setPrimaryChannel } = usePrimaryChannel()
  const [menuOpen, setMenuOpen] = useState(false)
  const rootRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!menuOpen) return
    function onKey(event: KeyboardEvent) {
      if (event.key === 'Escape') setMenuOpen(false)
    }
    function onPointer(event: MouseEvent) {
      if (rootRef.current && !rootRef.current.contains(event.target as Node)) {
        setMenuOpen(false)
      }
    }
    document.addEventListener('keydown', onKey)
    document.addEventListener('mousedown', onPointer)
    return () => {
      document.removeEventListener('keydown', onKey)
      document.removeEventListener('mousedown', onPointer)
    }
  }, [menuOpen])

  function selectChannel(channel: Channel) {
    setPrimaryChannel(channel)
    setMenuOpen(false)
    if (pathname !== '/') navigate(channelCalendarPath(channel.id))
  }

  function openManage() {
    setMenuOpen(false)
    navigate('/canais')
  }

  if (channels.length === 0) {
    return (
      // Sem canal: um convite discreto (o centro da barra é do canal ativo, não de um atalho de criação — N6).
      <button
        type="button"
        onClick={openManage}
        className="inline-flex h-9 items-center gap-2 rounded-full px-3 text-body-sm text-muted-2 transition-colors hover:bg-hover hover:text-muted"
      >
        <Plus aria-hidden className="h-3.5 w-3.5" />
        Adicionar o canal do artista
      </button>
    )
  }

  return (
    <div ref={rootRef} className="relative min-w-0">
      {/* Mobile: switcher compacto do canal atual */}
      <button
        type="button"
        aria-haspopup="menu"
        aria-expanded={menuOpen}
        onClick={() => setMenuOpen((value) => !value)}
        className="flex h-8.5 max-w-[11rem] items-center gap-2 rounded-lg border border-border-soft bg-card px-2 transition-colors hover:border-border md:hidden"
      >
        <ChannelAvatar channel={selected} sizeClass="h-5.5 w-5.5" />
        <span className="min-w-0 flex-1 text-left">
          <span className="block truncate text-xs font-medium text-text">
            {selected?.name ?? 'Canais'}
          </span>
        </span>
        <ChevronDown
          className={cn('h-3.5 w-3.5 shrink-0 text-muted-2 transition-transform', menuOpen && 'rotate-180')}
        />
      </button>

      {/* Desktop: seletor arquitetônico compacto */}
      <div className="hidden max-w-[min(42vw,28rem)] items-center gap-1 rounded-lg border border-border-soft bg-card p-0.5 md:flex">
        <div className="flex min-w-0 items-center gap-0.5 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
          {channels.map((channel) => {
            const current = selected?.id === channel.id
            return (
              <button
                key={channel.id}
                type="button"
                title={channel.name}
                aria-label={
                  current
                    ? `${channel.name}, canal principal`
                    : `Definir ${channel.name} como canal principal`
                }
                aria-pressed={current}
                onClick={() => selectChannel(channel)}
                className={cn(
                  'group flex h-7 shrink-0 items-center gap-2 rounded-md transition-colors duration-150',
                  current ? 'bg-elevated px-2 text-text' : 'px-1.5 text-muted hover:bg-hover/70',
                )}
              >
                <ChannelAvatar
                  channel={channel}
                  sizeClass={cn('h-5 w-5', !current && 'opacity-75 group-hover:opacity-100')}
                />
                {current ? (
                  <span className="max-w-[8.5rem] truncate text-xs font-medium text-text">
                    {channel.name}
                  </span>
                ) : null}
              </button>
            )
          })}
        </div>

        <button
          type="button"
          title="Gerenciar canais"
          aria-label="Gerenciar canais"
          aria-haspopup="menu"
          aria-expanded={menuOpen}
          onClick={() => setMenuOpen((value) => !value)}
          className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-muted-2 transition-colors hover:bg-hover hover:text-text"
        >
          <Settings2 className="h-3.5 w-3.5" />
        </button>
      </div>

      {menuOpen ? (
        <div
          role="menu"
          aria-label="Canais"
          className="atlas-pop [--pop-origin:top_center] absolute left-1/2 top-[calc(100%+10px)] z-50 w-[260px] -translate-x-1/2 overflow-hidden rounded-2xl border border-border/80 bg-elevated shadow-popover md:left-auto md:right-0 md:translate-x-0"
        >
          <div className="border-b border-border-soft px-3.5 py-2.5">
            <p className="text-xs font-semibold uppercase tracking-[0.1em] text-muted-2">
              Canal principal
            </p>
            <p className="mt-1 text-xs leading-snug text-muted">
              Define qual agenda aparece no Início.
            </p>
          </div>

          <div className="max-h-[min(16rem,46vh)] overflow-y-auto px-1.5 py-1.5">
            {channels.map((channel) => {
              const current = selected?.id === channel.id
              return (
                <button
                  key={channel.id}
                  type="button"
                  role="menuitem"
                  className={cn(
                    'flex w-full items-center gap-2.5 rounded-xl px-2 py-2 text-left transition-colors',
                    current ? 'bg-hover' : 'hover:bg-hover/60',
                  )}
                  onClick={() => selectChannel(channel)}
                >
                  <ChannelAvatar channel={channel} sizeClass="h-7 w-7" />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[13px] font-medium tracking-[-0.01em] text-text">
                      {channel.name}
                    </span>
                    {!channel.active ? (
                      <span className="mt-0.5 block truncate text-[11px] text-muted-2">
                        Inativo
                      </span>
                    ) : null}
                  </span>
                  {current ? (
                    <Check className="h-3.5 w-3.5 shrink-0 text-accent" strokeWidth={2.5} />
                  ) : null}
                </button>
              )
            })}
          </div>

          <div className="border-t border-border-soft p-1.5">
            <button
              type="button"
              role="menuitem"
              className="flex w-full items-center gap-2 rounded-xl px-2 py-2 text-left text-[12px] font-medium text-muted-2 transition-colors hover:bg-hover/60 hover:text-text"
              onClick={openManage}
            >
              <Plus className="h-3.5 w-3.5" />
              Gerenciar canais
            </button>
          </div>
        </div>
      ) : null}
    </div>
  )
}
