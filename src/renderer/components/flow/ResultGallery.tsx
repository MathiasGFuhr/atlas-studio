import { memo, useEffect, useMemo, useRef, useState } from 'react'
import { Download, Film, Grid2X2, Image as ImageIcon, Layers, List, Paperclip, Sparkles } from 'lucide-react'
import {
  filterVideoScenes,
  type FlowProjectImageItem,
  type FlowProviderCapabilities,
  type FlowVideoBatch,
  type FlowVideoFilter,
  type FlowVideoScene,
} from '@shared/flowVideo'
import type { FlowDownloadTask } from '@shared/flowAssetDownload'
import { cn } from '../../lib/utils'
import type { FlowMediaViewerItem } from './MediaViewer'
import { SceneCard } from './SceneCard'
import { resolveFlowImageDownloadFilter, type FlowImageDownloadFilter } from './flowDesignHelpers'
import { getFlowBulkSceneIds } from './flowDirectGeneration'
import { FLOW_GALLERY_LAYOUT_KEY, readFlowGalleryLayout, type FlowGalleryLayout } from './flowReferenceInteractions'

const SCENES_PAGE_SIZE = 24

type FlowGalleryFilter = FlowVideoFilter | FlowImageDownloadFilter
type GalleryFilterOption = { id: FlowGalleryFilter; label: string; title?: string }

function isImageDownloadFilter(filter: FlowGalleryFilter): filter is FlowImageDownloadFilter {
  return filter === 'downloaded' || filter === 'not_downloaded'
}

const FILTER_OPTIONS: GalleryFilterOption[] = [
  { id: 'all', label: 'Todas' },
  { id: 'pending', label: 'Pendentes' },
  { id: 'generating', label: 'Em progresso' },
  { id: 'waiting_approval', label: 'Aguardando aprovação' },
  { id: 'completed', label: 'Concluídas' },
  { id: 'failed', label: 'Falhas' },
]
const IMAGE_DOWNLOAD_FILTERS: GalleryFilterOption[] = [
  { id: 'downloaded', label: 'Baixadas', title: 'Cenas cuja versão selecionada já foi baixada' },
  { id: 'not_downloaded', label: 'Faltam baixar', title: 'Imagens geradas sem download concluído, inclusive na fila, baixando ou com falha' },
]

export const ResultGallery = memo(function ResultGallery({
  surfaceTab,
  batch,
  projectImages,
  capabilities,
  downloadTasks,
  onGenerateAll,
  onDownloadAll4k,
  onDownloadRemaining, remainingDownloadCount = 0,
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
  onUseGeneratedReference,
  onOpenBatchEditor,
  onOpenReferencesTab,
}: {
  surfaceTab: 'images' | 'videos'
  batch: FlowVideoBatch | null
  projectImages: FlowProjectImageItem[]
  capabilities: FlowProviderCapabilities | null
  downloadTasks?: readonly FlowDownloadTask[]
  onGenerateAll: (sceneIds: string[]) => Promise<void>
  onDownloadAll4k?: () => void
  onDownloadRemaining?: () => void
  remainingDownloadCount?: number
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
  onUseGeneratedReference: (assetId: string) => void
  onOpenBatchEditor: () => void
  onOpenReferencesTab: () => void
}) {
  const [layout, setLayout] = useState<FlowGalleryLayout>(() => {
    try { return readFlowGalleryLayout(window.localStorage.getItem(FLOW_GALLERY_LAYOUT_KEY)) } catch { return 'list' }
  })
  function changeLayout(next: FlowGalleryLayout) {
    setLayout(next)
    try { window.localStorage.setItem(FLOW_GALLERY_LAYOUT_KEY, next) } catch { /* preference is optional */ }
  }
  const [generatingAll, setGeneratingAll] = useState(false)
  const bulkSceneIds = useMemo(() => getFlowBulkSceneIds(batch, surfaceTab), [batch, surfaceTab])
  const [filter, setFilter] = useState<FlowGalleryFilter>('all')
  const activeFilter = surfaceTab === 'videos' && isImageDownloadFilter(filter) ? 'all' : filter
  const filterOptions = surfaceTab === 'images' ? [...FILTER_OPTIONS, ...IMAGE_DOWNLOAD_FILTERS] : FILTER_OPTIONS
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

  const downloadTasksByScene = useMemo(() => {
    const owner = new Map(tabScenes.flatMap(scene => scene.assets
      .filter(asset => asset.kind === 'generated_image')
      .map(asset => [asset.id, scene.id] as const)))
    const byScene = new Map<string, FlowDownloadTask[]>()
    for (const task of downloadTasks ?? []) {
      if (task.projectId !== batch?.projectId || task.kind !== 'image') continue
      const sceneId = owner.get(task.assetId)
      if (!sceneId) continue
      const current = byScene.get(sceneId)
      if (current) current.push(task)
      else byScene.set(sceneId, [task])
    }
    return byScene
  }, [tabScenes, downloadTasks, batch?.projectId])

  const downloadGroups = useMemo(() => {
    const groups: Record<FlowImageDownloadFilter, FlowVideoScene[]> = { downloaded: [], not_downloaded: [] }
    if (surfaceTab === 'images') {
      for (const scene of tabScenes) {
        const group = resolveFlowImageDownloadFilter(scene, downloadTasksByScene.get(scene.id))
        if (group) groups[group].push(scene)
      }
    }
    return groups
  }, [tabScenes, downloadTasksByScene, surfaceTab])

  const filteredScenes = useMemo(
    () => isImageDownloadFilter(activeFilter)
      ? downloadGroups[activeFilter]
      : filterVideoScenes(tabScenes, activeFilter),
    [tabScenes, activeFilter, downloadGroups],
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
      downloaded: downloadGroups.downloaded.length,
      not_downloaded: downloadGroups.not_downloaded.length,
    }),
    [tabScenes, downloadGroups],
  )

  if (!batch || tabScenes.length === 0) {
    return (
      <div className="flex min-h-[55vh] flex-col items-center justify-center px-6 pb-56 pt-12 text-center">
        <div className="flex h-14 w-14 items-center justify-center rounded-xl border border-border-soft bg-card text-accent">
          {surfaceTab === 'images' ? (
            <ImageIcon className="h-6 w-6" />
          ) : (
            <Film className="h-6 w-6" />
          )}
        </div>
        <h2 className="mt-4 font-display text-2xl tracking-[-0.01em] text-ivory">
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
            className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-border-soft bg-card px-3.5 text-xs font-medium text-text transition hover:border-border-strong hover:bg-elevated"
          >
            <Paperclip className="h-3.5 w-3.5 text-muted" />
            Adicionar referências ({projectImages.length})
          </button>
          <button
            type="button"
            onClick={onOpenBatchEditor}
            className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-border-soft bg-card px-3.5 text-xs font-medium text-text transition hover:border-border-strong hover:bg-elevated"
          >
            <Layers className="h-3.5 w-3.5 text-muted" />
            Abrir Modo Lote
          </button>
        </div>

        {capabilities?.isMock && (
          <span className="mt-4 inline-flex items-center gap-1.5 rounded-md border border-caution/30 bg-caution/10 px-3 py-1 text-xs text-caution">
            <Sparkles className="h-3.5 w-3.5" />
            Modo Simulado ativo — seguro para testes locais sem gastar créditos
          </span>
        )}
      </div>
    )
  }

  return (
    <div className={cn('mx-auto w-full px-5 pb-64 pt-5 lg:px-8', layout === 'grid' ? 'max-w-[1680px]' : 'max-w-5xl')}>
      {/* Compact filter bar */}
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1">
          {filterOptions.map((opt) => {
            const count = counts[opt.id]
            if (opt.id !== 'all' && !isImageDownloadFilter(opt.id) && opt.id !== activeFilter && count === 0) return null
            return (
              <button
                key={opt.id}
                type="button"
                onClick={() => setFilter(opt.id)}
                aria-pressed={activeFilter === opt.id}
                title={opt.title}
                className={cn(
                  'inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-xs font-medium transition',
                  activeFilter === opt.id
                    ? 'bg-elevated text-ivory ring-1 ring-border'
                    : 'text-muted hover:bg-hover hover:text-text',
                )}
              >
                <span>{opt.label}</span>
                <span className="font-mono text-xs tabular-nums text-muted-2">{count}</span>
              </button>
            )
          })}
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <span className="text-xs text-muted">{batch.title} · {tabScenes.length} cena(s)</span>
          <button
            type="button"
            disabled={generatingAll || bulkSceneIds.length === 0}
            title="Enfileirar todas as cenas pendentes desta aba (até 3 por vez, conforme o provedor)"
            onClick={async () => {
              if (generatingAll || !bulkSceneIds.length) return
              setGeneratingAll(true)
              try { await onGenerateAll(bulkSceneIds) } finally { setGeneratingAll(false) }
            }}
            className="inline-flex items-center gap-1.5 rounded-lg bg-accent px-3 py-1.5 text-xs font-semibold text-on-accent transition hover:bg-accent-hover disabled:cursor-not-allowed disabled:opacity-50"
          >
            <Sparkles className="h-3.5 w-3.5" />
            {generatingAll ? 'Enfileirando…' : `Gerar todos (${bulkSceneIds.length})`}
          </button>
          {surfaceTab === 'images' && onDownloadRemaining && (
            <button type="button" onClick={onDownloadRemaining} disabled={remainingDownloadCount === 0}
              title="Baixar somente as imagens prontas que ainda não foram baixadas ou enfileiradas"
              className="inline-flex items-center gap-1.5 rounded-lg border border-border-soft bg-elevated px-3 py-1.5 text-xs font-semibold text-text transition hover:bg-hover hover:border-border disabled:opacity-40 disabled:cursor-not-allowed">
              <Download className="h-3.5 w-3.5" /> Baixar restantes ({remainingDownloadCount})
            </button>
          )}
          {surfaceTab === 'images' && onDownloadAll4k && (
            <button type="button" onClick={onDownloadAll4k}
              title="Baixar em 4K a versão selecionada de cada cena do lote"
              className="inline-flex items-center gap-1.5 rounded-lg border border-border-soft bg-elevated px-3 py-1.5 text-xs font-semibold text-text transition hover:bg-hover hover:border-border">
              <Download className="h-3.5 w-3.5" /> Baixar todas em 4K
            </button>
          )}
          <div role="group" aria-label="Visualização das cenas" className="inline-flex rounded-lg border border-border-soft bg-topbar p-0.5">
            <button type="button" aria-pressed={layout === 'list'} onClick={() => changeLayout('list')}
              className={cn('inline-flex items-center gap-1.5 rounded-md px-2 py-1.5 text-xs transition', layout === 'list' ? 'bg-elevated text-ivory' : 'text-muted hover:text-text')}>
              <List className="h-3.5 w-3.5" /> Lista
            </button>
            <button type="button" aria-pressed={layout === 'grid'} onClick={() => changeLayout('grid')}
              className={cn('inline-flex items-center gap-1.5 rounded-md px-2 py-1.5 text-xs transition', layout === 'grid' ? 'bg-elevated text-ivory' : 'text-muted hover:text-text')}>
              <Grid2X2 className="h-3.5 w-3.5" /> Lado a lado
            </button>
          </div>
        </div>
      </div>

      {filteredScenes.length === 0 ? (
        <div className="rounded-xl border border-dashed border-border bg-card/60 p-10 text-center text-xs text-muted">
          {activeFilter === 'downloaded' ? 'Nenhuma imagem baixada neste lote.'
            : activeFilter === 'not_downloaded'
              ? downloadGroups.downloaded.length > 0 ? 'Todas as versões selecionadas disponíveis já foram baixadas.' : 'Nenhuma imagem gerada disponível para baixar.'
              : 'Nenhuma cena neste filtro.'}
        </div>
      ) : (
        <div className={cn(layout === 'grid' ? 'grid grid-cols-1 items-start gap-3.5 lg:grid-cols-2 2xl:grid-cols-3' : 'space-y-3.5')}>
          {visibleScenes.map((scene) => (
            <SceneCard
              key={scene.id}
              compact={layout === 'grid'}
              downloadTasks={downloadTasksByScene.get(scene.id)}
              onUseGeneratedReference={onUseGeneratedReference}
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
            <div ref={sentinelRef} className="col-span-full flex items-center justify-center pt-2">
              <button
                type="button"
                onClick={() =>
                  setVisibleCount((prev) => Math.min(filteredScenes.length, prev + SCENES_PAGE_SIZE))
                }
                className="rounded-lg border border-border-soft bg-card px-4 py-2 text-xs font-medium text-muted transition hover:border-border-strong hover:text-text"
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
