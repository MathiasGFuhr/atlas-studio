import { useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { ChevronDown, Compass, LogOut, Settings } from 'lucide-react'
import type { AppSettings } from '@shared/types'
import { getAtlasApi } from '../lib/api'
import { requestProductTourReplay } from '../lib/productTourEvents'
import { cn } from '../lib/utils'
import { AtlasButton, AtlasDialog } from './atlas'

/**
 * Menu de conta da barra superior (Visual Renaissance, Etapa 3 — problema N3: o avatar levava direto às Configurações).
 * Sair pede confirmação, como em Configurações.
 */
export function AccountMenu({ settings }: { settings: AppSettings | null }) {
  const api = getAtlasApi()
  const navigate = useNavigate()
  const rootRef = useRef<HTMLDivElement>(null)
  const [open, setOpen] = useState(false)
  const [confirmSignOut, setConfirmSignOut] = useState(false)
  const name = settings?.accountName?.trim() || 'Atlas Studio'
  const role = settings?.accountRole || 'Editor'

  useEffect(() => {
    if (!open) return
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false)
    }
    const onPointer = (event: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(event.target as Node)) setOpen(false)
    }
    document.addEventListener('keydown', onKey)
    document.addEventListener('mousedown', onPointer)
    return () => {
      document.removeEventListener('keydown', onKey)
      document.removeEventListener('mousedown', onPointer)
    }
  }, [open])

  function go(action: () => void) {
    setOpen(false)
    action()
  }

  return (
    <div ref={rootRef} className="relative">
      <button
        type="button"
        aria-label={`Conta: ${name}`}
        aria-haspopup="menu"
        aria-expanded={open}
        className="atlas-press group flex items-center gap-3 rounded-xl px-2 py-1.5 hover:bg-hover"
        onClick={() => setOpen((value) => !value)}
      >
        <div className="flex h-9 w-9 items-center justify-center overflow-hidden rounded-full border border-border bg-hover text-body-sm font-semibold uppercase text-muted ring-2 ring-transparent transition-[box-shadow] duration-(--atlas-dur-quick) ease-atlas group-hover:ring-gold/30">
          {settings?.accountPhotoDataUrl ? (
            <img src={settings.accountPhotoDataUrl} alt="" className="h-full w-full object-cover" />
          ) : (
            name.charAt(0)
          )}
        </div>
        <div className="hidden min-w-0 text-left xl:block">
          <div className="max-w-[140px] truncate text-body-sm font-medium text-text">{name}</div>
          <div className="text-caption text-muted">{role}</div>
        </div>
        <ChevronDown aria-hidden className={cn('hidden h-4 w-4 text-muted transition-transform sm:block', open && 'rotate-180')} />
      </button>

      {open ? (
        <div
          role="menu"
          aria-label="Conta"
          className="atlas-pop absolute right-0 top-[calc(100%+8px)] z-50 w-[260px] overflow-hidden rounded-2xl border border-border bg-elevated shadow-popover"
        >
          <div className="border-b border-border-soft px-4 py-3">
            <p className="truncate text-body font-semibold text-text">{name}</p>
            <p className="text-caption text-muted">{role}</p>
          </div>
          <div className="p-1.5">
            <MenuItem icon={<Settings className="h-4 w-4" />} label="Configurações" onClick={() => go(() => navigate('/configuracoes'))} />
            <MenuItem icon={<Compass className="h-4 w-4" />} label="Rever o tour do Atlas" onClick={() => go(requestProductTourReplay)} />
          </div>
          <div className="border-t border-border-soft p-1.5">
            <MenuItem icon={<LogOut className="h-4 w-4" />} label="Sair da conta…" danger onClick={() => go(() => setConfirmSignOut(true))} />
          </div>
        </div>
      ) : null}

      <AtlasDialog
        open={confirmSignOut}
        onClose={() => setConfirmSignOut(false)}
        size="sm"
        title="Sair da conta?"
        description="As produções e os arquivos continuam neste computador. Para voltar, entre de novo com a sua conta."
        footer={
          <>
            <AtlasButton variant="ghost" onClick={() => setConfirmSignOut(false)}>
              Cancelar
            </AtlasButton>
            <AtlasButton
              variant="danger"
              onClick={() => {
                setConfirmSignOut(false)
                void api.account.signOut()
              }}
            >
              Sair
            </AtlasButton>
          </>
        }
      >
        <p className="text-body text-muted">Você está conectado como {name}.</p>
      </AtlasDialog>
    </div>
  )
}

function MenuItem({ icon, label, onClick, danger = false }: { icon: React.ReactNode; label: string; onClick: () => void; danger?: boolean }) {
  return (
    <button
      type="button"
      role="menuitem"
      onClick={onClick}
      className={cn(
        'flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2 text-left text-body transition-colors hover:bg-hover',
        danger ? 'text-danger' : 'text-text',
      )}
    >
      <span aria-hidden className={danger ? 'text-danger' : 'text-muted'}>
        {icon}
      </span>
      {label}
    </button>
  )
}
