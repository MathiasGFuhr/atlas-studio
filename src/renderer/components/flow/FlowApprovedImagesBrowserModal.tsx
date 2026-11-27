import { useMemo, useState } from 'react'
import { Check, Search } from 'lucide-react'
import type { FlowImageRefType, FlowProjectImageItem } from '@shared/flowVideo'
import { Button } from '../Button'
import { Modal } from '../Modal'
import { atlasFlowMediaUrl } from './FlowMediaPreviewModal'

const TYPE_OPTIONS: Array<{ value: 'all' | FlowImageRefType; label: string }> = [
  { value: 'all', label: 'Todos os tipos' },
  { value: 'cantor', label: 'Cantor' },
  { value: 'banda', label: 'Banda' },
  { value: 'cenario', label: 'Cenário' },
  { value: 'microfone', label: 'Microfone' },
  { value: 'personagem', label: 'Personagem' },
  { value: 'objeto', label: 'Objeto' },
  { value: 'imagem_aprovada', label: 'Imagem aprovada' },
  { value: 'outro', label: 'Outro' },
]

export function FlowApprovedImagesBrowserModal({
  open,
  title,
  images,
  onlyApproved = false,
  selectedId = null,
  onSelect,
  onClose,
}: {
  open: boolean
  title: string
  images: FlowProjectImageItem[]
  onlyApproved?: boolean
  selectedId?: string | null
  onSelect: (image: FlowProjectImageItem) => void
  onClose: () => void
}) {
  const [query, setQuery] = useState('')
  const [typeFilter, setTypeFilter] = useState<'all' | FlowImageRefType>('all')
  const [sceneFilter, setSceneFilter] = useState<string>('all')

  const sceneNumbers = useMemo(() => {
    const nums = new Set<number>()
    for (const img of images) {
      if (img.sceneNumber != null) nums.add(img.sceneNumber)
    }
    return [...nums].sort((a, b) => a - b)
  }, [images])

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase()
    return images.filter((img) => {
      if (!img.exists) return false
      if (onlyApproved && img.approvalStatus !== 'approved') return false
      if (typeFilter !== 'all' && img.type !== typeFilter) return false
      if (sceneFilter !== 'all' && String(img.sceneNumber ?? '') !== sceneFilter) return false
      if (q && !img.name.toLowerCase().includes(q) && !(img.tagKey ?? '').toLowerCase().includes(q)) {
        return false
      }
      return true
    })
  }, [images, onlyApproved, typeFilter, sceneFilter, query])

  return (
    <Modal
      open={open}
      title={title}
      size="xl"
      onClose={onClose}
      footer={
        <Button type="button" variant="secondary" onClick={onClose}>
          Fechar
        </Button>
      }
    >
      <div className="space-y-3">
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative min-w-[200px] flex-1">
            <Search className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-muted-2" />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Buscar por nome ou tag…"
              className="w-full rounded-lg border border-border bg-input py-1.5 pl-8 pr-3 text-xs text-text outline-none focus:border-accent"
            />
          </div>

          <select
            value={typeFilter}
            onChange={(e) => setTypeFilter(e.target.value as 'all' | FlowImageRefType)}
            className="rounded-lg border border-border bg-input px-2.5 py-1.5 text-xs text-text outline-none focus:border-accent"
          >
            {TYPE_OPTIONS.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </select>

          {sceneNumbers.length > 0 && (
            <select
              value={sceneFilter}
              onChange={(e) => setSceneFilter(e.target.value)}
              className="rounded-lg border border-border bg-input px-2.5 py-1.5 text-xs text-text outline-none focus:border-accent"
            >
              <option value="all">Todas as cenas</option>
              {sceneNumbers.map((num) => (
                <option key={num} value={String(num)}>
                  Cena {String(num).padStart(2, '0')}
                </option>
              ))}
            </select>
          )}
        </div>

        {filtered.length === 0 ? (
          <div className="rounded-xl border border-dashed border-border-soft px-4 py-10 text-center text-xs text-muted">
            {onlyApproved
              ? 'Nenhuma imagem aprovada disponível na aba Images para este filtro.'
              : 'Nenhuma imagem encontrada na aba Images para este filtro.'}
          </div>
        ) : (
          <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 md:grid-cols-4">
            {filtered.map((img) => {
              const src = atlasFlowMediaUrl(img.localPath)
              const active = selectedId === img.id
              return (
                <button
                  key={img.id}
                  type="button"
                  onClick={() => {
                    onSelect(img)
                    onClose()
                  }}
                  className={`group flex flex-col overflow-hidden rounded-xl border text-left transition ${
                    active
                      ? 'border-accent bg-accent/10'
                      : 'border-border-soft bg-bg/50 hover:border-border'
                  }`}
                >
                  <div className="relative aspect-video w-full overflow-hidden bg-elevated">
                    {src && (
                      <img src={src} alt={img.name} className="h-full w-full object-cover transition group-hover:scale-[1.03]" />
                    )}
                    <span className="absolute left-1.5 top-1.5 rounded bg-black/75 px-1.5 py-0.5 text-[10px] font-medium text-white">
                      {img.type}
                    </span>
                    {img.approvalStatus === 'approved' && (
                      <span className="absolute right-1.5 top-1.5 inline-flex items-center gap-0.5 rounded bg-accent px-1.5 py-0.5 text-[10px] font-semibold text-on-accent">
                        <Check className="h-2.5 w-2.5" /> Aprovada
                      </span>
                    )}
                  </div>
                  <div className="p-2">
                    <p className="truncate text-xs font-medium text-text">{img.name}</p>
                    <p className="truncate text-[10.5px] text-muted-2">
                      {img.sceneNumber ? `Cena ${String(img.sceneNumber).padStart(2, '0')} · ` : ''}
                      {img.origin}
                    </p>
                  </div>
                </button>
              )
            })}
          </div>
        )}
      </div>
    </Modal>
  )
}
