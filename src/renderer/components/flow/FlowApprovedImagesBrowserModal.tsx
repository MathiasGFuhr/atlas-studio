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
  multiSelect,
  aboveDrawer = false,
  onSelect,
  onClose,
}: {
  open: boolean
  title: string
  images: FlowProjectImageItem[]
  onlyApproved?: boolean
  selectedId?: string | null
  multiSelect?: {
    initialIds: string[]
    onSave: (ids: string[] | null) => Promise<void>
    automaticLabel: string
    maxReferences?: number
    description?: string
  }
  aboveDrawer?: boolean
  onSelect: (image: FlowProjectImageItem) => void
  onClose: () => void
}) {
  const [selectedIds, setSelectedIds] = useState(() => multiSelect?.initialIds ?? [])
  const [saving, setSaving] = useState(false)
  const [saveError, setSaveError] = useState('')
  const limit = multiSelect?.maxReferences ?? 0
  const exceedsLimit = limit > 0 && selectedIds.length > limit
  const unavailableIds = selectedIds.filter(id => !images.some(item => item.id === id && item.exists && item.approvalStatus !== 'rejected'))
  async function saveSelection(ids: string[] | null) {
    if (!multiSelect || saving) return
    setSaving(true)
    setSaveError('')
    try {
      await multiSelect.onSave(ids)
      onClose()
    } catch (error) {
      setSaveError(error instanceof Error ? error.message : 'Falha ao salvar referências.')
    } finally {
      setSaving(false)
    }
  }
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
      aboveDrawer={aboveDrawer}
      onClose={() => { if (!saving) onClose() }}
      footer={multiSelect ? (
        <>
          <span className="mr-auto self-center text-xs text-muted">{selectedIds.length} selecionada(s){limit > 0 ? ` · máximo ${limit}` : ''}</span>
          <Button type="button" variant="secondary" disabled={saving} onClick={() => void saveSelection(null)}>{multiSelect.automaticLabel}</Button>
          <Button type="button" variant="secondary" disabled={saving} onClick={onClose}>Cancelar</Button>
          <Button type="button" variant="primary" disabled={saving || exceedsLimit || unavailableIds.length > 0} onClick={() => void saveSelection(selectedIds)}>
            {saving ? 'Salvando…' : selectedIds.length ? 'Salvar referências' : 'Salvar sem referências'}
          </Button>
        </>
      ) : (
        <Button type="button" variant="secondary" onClick={onClose}>Fechar</Button>
      )}
    >
      <div className="space-y-3">
        {multiSelect && (
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border-soft pb-3">
            <div className="text-xs text-muted">{multiSelect.description ?? 'Selecione apenas as imagens que devem ser usadas. A seleção vazia não herda referências.'}</div>
            <Button type="button" variant="secondary" disabled={saving || selectedIds.length === 0} onClick={() => setSelectedIds([])}>Nenhuma referência</Button>
          </div>
        )}
        {unavailableIds.length > 0 && (
          <div className="flex flex-wrap items-center gap-2 text-xs text-caution">
            {unavailableIds.length} referência(s) selecionada(s) indisponível(is) ou rejeitada(s).
            <button type="button" disabled={saving} className="font-medium underline" onClick={() => setSelectedIds(ids => ids.filter(id => !unavailableIds.includes(id)))}>Remover indisponíveis</button>
          </div>
        )}
        {saveError && <p role="alert" className="text-xs text-danger">{saveError}</p>}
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
              const active = multiSelect ? selectedIds.includes(img.id) : selectedId === img.id
              return (
                <button
                  key={img.id}
                  type="button"
                  aria-pressed={multiSelect ? active : undefined}
                  disabled={Boolean(multiSelect && (saving || img.approvalStatus === 'rejected' || (!active && limit > 0 && selectedIds.length >= limit)))}
                  onClick={() => {
                    if (multiSelect) {
                      setSelectedIds(ids => ids.includes(img.id) ? ids.filter(id => id !== img.id) : [...ids, img.id])
                    } else {
                      onSelect(img)
                      onClose()
                    }
                  }}
                  className={`group flex flex-col overflow-hidden rounded-xl border text-left transition disabled:opacity-50 ${
                    active
                      ? 'border-accent bg-accent/10'
                      : 'border-border-soft bg-bg/50 hover:border-border'
                  }`}
                >
                  <div className="relative aspect-video w-full overflow-hidden bg-cinema-stage">
                    {src && (
                      <img src={src} alt={img.name} className="h-full w-full object-cover transition group-hover:scale-[1.03]" />
                    )}
                    <span className="absolute left-1.5 top-1.5 rounded bg-topbar/90 px-1.5 py-0.5 text-xs font-medium text-ivory">
                      {img.type}
                    </span>
                    {multiSelect && active ? (
                      <span className="absolute right-1.5 top-1.5 inline-flex items-center gap-1 rounded bg-accent px-1.5 py-0.5 text-xs font-semibold text-on-accent"><Check className="h-3.5 w-3.5" /> Selecionada</span>
                    ) : !multiSelect && img.approvalStatus === 'approved' ? (
                      <span className="absolute right-1.5 top-1.5 inline-flex items-center gap-0.5 rounded bg-accent px-1.5 py-0.5 text-xs font-semibold text-on-accent">
                        <Check className="h-3 w-3" /> Aprovada
                      </span>
                    ) : null}
                  </div>
                  <div className="p-2">
                    <p className="truncate text-xs font-medium text-ivory">{img.name}</p>
                    <p className="truncate text-xs text-muted-2">
                      {img.sceneNumber ? `Cena ${String(img.sceneNumber).padStart(2, '0')} · ` : ''}
                      {multiSelect ? (img.approvalStatus === 'rejected' ? 'Rejeitada' : img.uploadRightsConsented ? 'Direitos autorizados' : 'Direitos pendentes') : img.origin}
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
