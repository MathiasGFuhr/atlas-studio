import { useMemo, useState } from 'react'
import { Check, Plus, Search, ShieldCheck, X } from 'lucide-react'
import type { FlowImageRefType, FlowProjectImageItem } from '@shared/flowVideo'
import { cn } from '../../lib/utils'
import { atlasFlowMediaUrl } from './flowDesignHelpers'
import { FLOW_REFERENCE_DRAG_TYPE } from './flowReferenceInteractions'

const TYPE_FILTERS: Array<{ id: 'all' | FlowImageRefType; label: string }> = [
  { id: 'all', label: 'Todas' },
  { id: 'cantor', label: 'Cantor' },
  { id: 'banda', label: 'Banda' },
  { id: 'cenario', label: 'Cenário' },
  { id: 'microfone', label: 'Microfone' },
  { id: 'personagem', label: 'Personagem' },
  { id: 'objeto', label: 'Objeto' },
  { id: 'imagem_aprovada', label: 'Aprovadas' },
]

export function ReferencePicker({
  images,
  selectedIds,
  onlyApproved = false,
  requiresUploadConsent = false,
  disabledReason = null,
  onToggleSelect,
  onToggleConsent,
  onOpenReferencesTab,
  onClose,
}: {
  images: FlowProjectImageItem[]
  selectedIds: string[]
  onlyApproved?: boolean
  requiresUploadConsent?: boolean
  disabledReason?: string | null
  onToggleSelect: (item: FlowProjectImageItem) => void
  onToggleConsent?: (item: FlowProjectImageItem) => void
  onOpenReferencesTab?: () => void
  onClose: () => void
}) {
  const [query, setQuery] = useState('')
  const [typeFilter, setTypeFilter] = useState<'all' | FlowImageRefType>('all')

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase()
    return images.filter((img) => {
      if (!img.exists) return false
      if (onlyApproved && img.approvalStatus !== 'approved') return false
      if (typeFilter !== 'all' && img.type !== typeFilter) return false
      if (q && !img.name.toLowerCase().includes(q) && !(img.tagKey ?? '').toLowerCase().includes(q)) {
        return false
      }
      return true
    })
  }, [images, onlyApproved, typeFilter, query])

  return (
    <div
      role="dialog"
      aria-label="Selecionar referências do projeto"
      className="flex max-h-[340px] w-full flex-col overflow-hidden rounded-xl border border-border bg-surface shadow-modal"
    >
      <div className="flex items-center justify-between gap-2 border-b border-border-soft px-3.5 py-2.5">
        <div className="min-w-0">
          <p className="text-xs font-semibold text-ivory">
            {onlyApproved
              ? 'Escolher imagem aprovada (frame inicial)'
              : 'Referências do projeto'}
          </p>
          <p className="text-xs text-muted">
            Clique ou arraste para anexar sem reenviar arquivos.
          </p>
        </div>
        <div className="flex items-center gap-1.5">
          {onOpenReferencesTab && (
            <button
              type="button"
              onClick={() => {
                onClose()
                onOpenReferencesTab()
              }}
              className="rounded-lg border border-border-soft bg-elevated px-2.5 py-1 text-xs font-medium text-text hover:bg-hover"
            >
              Gerenciar refs
            </button>
          )}
          <button
            type="button"
            aria-label="Fechar seletor de referências"
            onClick={onClose}
            className="rounded-lg p-1 text-muted hover:bg-hover hover:text-text"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      {disabledReason && (
        <div className="border-b border-caution/25 bg-caution/10 px-3.5 py-2 text-xs text-caution">
          {disabledReason}
        </div>
      )}

      <div className="flex flex-wrap items-center gap-2 border-b border-border-soft px-3.5 py-2">
        <div className="relative min-w-[160px] flex-1">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-2" />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Filtrar por nome ou tag…"
            className="h-8 w-full rounded-lg border border-border-soft bg-input pl-8 pr-2.5 text-xs text-text placeholder:text-muted-2 focus:border-accent/60 focus:outline-none"
          />
        </div>
        <div className="flex flex-wrap gap-1">
          {TYPE_FILTERS.map((tf) => (
            <button
              key={tf.id}
              type="button"
              onClick={() => setTypeFilter(tf.id)}
              className={cn(
                'rounded-md px-2 py-0.5 text-xs font-medium transition',
                typeFilter === tf.id
                  ? 'bg-accent text-on-accent'
                  : 'bg-elevated text-muted hover:text-text',
              )}
            >
              {tf.label}
            </button>
          ))}
        </div>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto p-3">
        {filtered.length === 0 ? (
          <div className="flex flex-col items-center justify-center py-6 text-center">
            <p className="text-xs text-muted">
              {onlyApproved
                ? 'Nenhuma imagem aprovada disponível neste projeto.'
                : 'Nenhuma referência encontrada para este filtro.'}
            </p>
            {onOpenReferencesTab && (
              <button
                type="button"
                onClick={() => {
                  onClose()
                  onOpenReferencesTab()
                }}
                className="mt-2 inline-flex items-center gap-1 rounded-lg bg-accent/15 px-2.5 py-1 text-xs font-medium text-accent hover:bg-accent/25"
              >
                <Plus className="h-3 w-3" /> Adicionar em Referências
              </button>
            )}
          </div>
        ) : (
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 md:grid-cols-4">
            {filtered.map((item) => {
              const selected = selectedIds.includes(item.id)
              const url = atlasFlowMediaUrl(item.localPath, 360)
              return (
                <div
                  key={item.id}
                  draggable={!disabledReason}
                  onDragStart={(e) => {
                    e.dataTransfer.setData(FLOW_REFERENCE_DRAG_TYPE, item.id)
                    e.dataTransfer.effectAllowed = 'copy'
                  }}
                  className={cn(
                    'group relative flex flex-col overflow-hidden rounded-lg border text-left transition',
                    selected
                      ? 'border-accent bg-accent/10'
                      : 'border-border-soft bg-card hover:border-border-strong',
                  )}
                >
                  <button
                    type="button"
                    disabled={Boolean(disabledReason)}
                    onClick={() => onToggleSelect(item)}
                    className="relative aspect-[16/10] w-full overflow-hidden bg-cinema-stage disabled:opacity-50"
                  >
                    {url && (
                      <img
                        src={url}
                        alt={item.name}
                        loading="lazy"
                        decoding="async"
                        className="h-full w-full object-cover transition group-hover:scale-[1.03]"
                      />
                    )}
                    <span className="absolute left-1.5 top-1.5 rounded bg-topbar/90 px-1.5 py-0.5 text-xs font-medium text-ivory">
                      {item.tagKey ? `[${item.tagKey}]` : item.type}
                    </span>
                    {selected && (
                      <span className="absolute right-1.5 top-1.5 flex h-5 w-5 items-center justify-center rounded-full bg-accent text-on-accent">
                        <Check className="h-3 w-3" />
                      </span>
                    )}
                  </button>

                  <div className="flex items-center justify-between gap-1 px-2 py-1.5">
                    <span className="truncate text-xs font-medium text-text" title={item.name}>
                      {item.name}
                    </span>
                    {requiresUploadConsent && !onlyApproved && onToggleConsent && (
                      <button
                        type="button"
                        onClick={() => onToggleConsent(item)}
                        title="Autorizar direitos de upload desta referência no Google Flow"
                        className={cn(
                          'inline-flex shrink-0 items-center gap-0.5 rounded px-1.5 py-0.5 text-xs font-medium',
                          item.uploadRightsConsented
                            ? 'bg-accent/15 text-accent'
                            : 'bg-caution/15 text-caution',
                        )}
                      >
                        <ShieldCheck className="h-3 w-3" />
                        {item.uploadRightsConsented ? 'OK' : 'Autorizar'}
                      </button>
                    )}
                  </div>
                </div>
              )
            })}
          </div>
        )}
      </div>
    </div>
  )
}
