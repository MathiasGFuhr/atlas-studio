import { memo, useEffect, useMemo, useRef, useState } from 'react'
import { Film, Image as ImageIcon, Layers, Paperclip, Sparkles } from 'lucide-react'
import {
  filterVideoScenes,
  type FlowProjectImageItem,
  type FlowProviderCapabilities,
  type FlowVideoBatch,
  type FlowVideoFilter,
} from '@shared/flowVideo'
import { cn } from '../../lib/utils'
import type { FlowMediaViewerItem } from './MediaViewer'
import { SceneCard } from './SceneCard'

const SCENES_PAGE_SIZE = 24

const FILTER_OPTIONS: Array<{ id: FlowVideoFilter; label: string }> = [
  { id: 'all', label: 'Todas' },
  { id: 'pending', label: 'Pendentes' },
  { id: 'generating', label: 'Em progresso' },
  { id: 'waiting_approval', label: 'Aguardando aprovação' },
  { id: 'completed', label: 'Concluídas' },
  { id: 'failed', label: 'Falhas' },
]

export const ResultGallery = memo(function ResultGallery({
  surfaceTab,
  batch,
  projectImages,
  capabilities,
  onUpdateScene,
  onApproveImage,
  onRejectImage,
  onSelectVideoVersion,
  onRegenerate,
  onExportAsset,
  onTrashScene,
  onTrashAsset,
  onConfirmReconciliation,
  onPreviewMedia,
  onPickApprovedImage,
  onPickSceneRef,
  onOpenBatchEditor,
  onOpenReferencesTab,
}: {
  surfaceTab: 'images' | 'videos'
  batch: FlowVideoBatch | null
  projectImages: FlowProjectImageItem[]
  capabilities: FlowProviderCapabilities | null
  onUpdateScene: (sceneId: string, patch: Record<string, unknown>) => Promise<void>
  onApproveImage: (sceneId: string, assetId: string) => Promise<void>
  onRejectImage: (sceneId: string, assetId: string) => Promise<void>
  onSelectVideoVersion: (sceneId: string, assetId: string) => Promise<void>
  onRegenerate: (sceneId: string, target: 'auto' | 'image' | 'video') => Promise<void>
  onExportAsset: (assetId: string) => Promise<void>
  onTrashScene: (sceneId: string) => Promise<void>
  onTrashAsset: (assetId: string) => Promise<void>
  onConfirmReconciliation: (sceneId: string) => Promise<void>
  onPreviewMedia: (item: FlowMediaViewerItem) => void
  onPickApprovedImage: (sceneId: string) => void
  onPickSceneRef: (sceneId: string) => void
  onOpenBatchEditor: () => void
  onOpenReferencesTab: () => void
}) {
  const [filter, setFilter] = useState<FlowVideoFilter>('all')
  const [visibleCount, setVisibleCount] = useState(SCENES_PAGE_SIZE)
  const sentinelRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    setVisibleCount(SCENES_PAGE_SIZE)
  }, [batch?.id, filter, surfaceTab])

  // Scope scenes cleanly to the active tab:
  // 'images' shows image_only scenes (or scenes with generated images); 'videos' shows video scenes.
  const tabScenes = useMemo(() => {
    const all = batch?.scenes ?? []
    if (surfaceTab === 'images') {
      return all.filter((s) => s.mode === 'image_only')
    }
    return all.filter((s) => s.mode !== 'image_only')
  }, [batch, surfaceTab])

  const filteredScenes = useMemo(
    () => filterVideoScenes(tabScenes, filter),
    [tabScenes, filter],
  )

  const visibleScenes = useMemo(
    () => filteredScenes.slice(0, visibleCount),
    [filteredScenes, visibleCount],
  )

  useEffect(() => {
    const el = sentinelRef.current
    if (!el || visibleCount >= filteredScenes.length || typeof IntersectionObserver === 'undefined') {
      return
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setVisibleCount((prev) => Math.min(filteredScenes.length, prev + SCENES_PAGE_SIZE))
        }
      },
      { rootMargin: '320px' },
    )
    observer.observe(el)
    return () => observer.disconnect()
  }, [filteredScenes.length, visibleCount])

  const counts = useMemo(
    () => ({
      all: tabScenes.length,
      pending: filterVideoScenes(tabScenes, 'pending').length,
      generating: filterVideoScenes(tabScenes, 'generating').length,
      waiting_approval: filterVideoScenes(tabScenes, 'waiting_approval').length,
      completed: filterVideoScenes(tabScenes, 'completed').length,
      failed: filterVideoScenes(tabScenes, 'failed').length,
    }),
    [tabScenes],
  )

  if (!batch || tabScenes.length === 0) {
    return (
      <div className="flex min-h-[55vh] flex-col items-center justify-center px-6 pb-56 pt-12 text-center">
        <div className="flex h-14 w-14 items-center justify-center rounded-2xl border border-white/[0.06] bg-[#10151c] text-accent">
          {surfaceTab === 'images' ? (
            <ImageIcon className="h-6 w-6" />
          ) : (
            <Film className="h-6 w-6" />
          )}
        </div>
        <h2 className="mt-4 text-lg font-semibold tracking-tight text-text">
          Comece a criar ou adicione imagens
        </h2>
        <p className="mt-1.5 max-w-md text-xs leading-relaxed text-muted">
          {surfaceTab === 'images'
            ? 'Digite um prompt no compositor abaixo para gerar de 1 a 4 versões de imagem, ou adicione referências visuais do projeto.'
            : 'Use o compositor abaixo para gerar vídeo direto, criar imagem + animar, ou abra o Modo Lote para importar dezenas de cenas.'}
        </p>

        <div className="mt-5 flex flex-wrap items-center justify-center gap-2">
          <button
            type="button"
            onClick={onOpenReferencesTab}
            className="inline-flex items-center gap-1.5 rounded-xl border border-white/[0.08] bg-[#10151c] px-3.5 py-2 text-xs font-medium text-text transition hover:border-white/[0.18] hover:bg-[#151c26]"
          >
            <Paperclip className="h-3.5 w-3.5 text-accent" />
            Adicionar referências ({projectImages.length})
          </button>
          <button
            type="button"
            onClick={onOpenBatchEditor}
            className="inline-flex items-center gap-1.5 rounded-xl border border-white/[0.08] bg-[#10151c] px-3.5 py-2 text-xs font-medium text-text transition hover:border-white/[0.18] hover:bg-[#151c26]"
          >
            <Layers className="h-3.5 w-3.5 text-accent" />
            Abrir Modo Lote
          </button>
        </div>

        {capabilities?.isMock && (
          <span className="mt-4 inline-flex items-center gap-1.5 rounded-full bg-amber-500/10 px-3 py-1 text-[11px] text-amber-300">
            <Sparkles className="h-3 w-3" />
            Modo Simulado ativo — seguro para testes locais sem gastar créditos
          </span>
        )}
      </div>
    )
  }

  return (
    <div className="mx-auto w-full max-w-5xl px-5 pb-64 pt-5 lg:px-8">
      {/* Compact filter bar */}
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1">
          {FILTER_OPTIONS.map((opt) => {
            const count = counts[opt.id]
            if (opt.id !== 'all' && count === 0) return null
            return (
              <button
                key={opt.id}
                type="button"
                onClick={() => setFilter(opt.id)}
                className={cn(
                  'inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-xs font-medium transition',
                  filter === opt.id
                    ? 'bg-white/[0.1] text-text'
                    : 'text-muted hover:bg-white/[0.04] hover:text-text',
                )}
              >
                <span>{opt.label}</span>
                <span className="tabular-nums text-[10.5px] text-muted-2">{count}</span>
              </button>
            )
          })}
        </div>

        <span className="text-[11px] text-muted-2">
          {batch.title} · {tabScenes.length} cena(s)
        </span>
      </div>

      {filteredScenes.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-white/[0.08] bg-[#10151c]/50 p-10 text-center text-xs text-muted">
          Nenhuma cena neste filtro.
        </div>
      ) : (
        <div className="space-y-3.5">
          {visibleScenes.map((scene) => (
            <SceneCard
              key={scene.id}
              scene={scene}
              batch={batch}
              projectImages={projectImages}
              capabilities={capabilities}
              onUpdateScene={onUpdateScene}
              onApproveImage={onApproveImage}
              onRejectImage={onRejectImage}
              onSelectVideoVersion={onSelectVideoVersion}
              onRegenerate={onRegenerate}
              onExportAsset={onExportAsset}
              onTrashScene={onTrashScene}
              onTrashAsset={onTrashAsset}
              onConfirmReconciliation={onConfirmReconciliation}
              onPreviewMedia={onPreviewMedia}
              onPickApprovedImage={onPickApprovedImage}
              onPickSceneRef={onPickSceneRef}
            />
          ))}
          {visibleCount < filteredScenes.length && (
            <div ref={sentinelRef} className="flex items-center justify-center pt-2">
              <button
                type="button"
                onClick={() =>
                  setVisibleCount((prev) => Math.min(filteredScenes.length, prev + SCENES_PAGE_SIZE))
                }
                className="rounded-xl border border-white/[0.08] bg-[#10151c] px-4 py-2 text-xs font-medium text-muted transition hover:border-white/[0.18] hover:text-text"
              >
                Carregar mais cenas ({filteredScenes.length - visibleCount} restantes)
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  )
})
