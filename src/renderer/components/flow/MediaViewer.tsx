import { useEffect, useState } from 'react'
import {
  Check,
  ChevronLeft,
  ChevronRight,
  Download,
  Maximize2,
  RefreshCw,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react'
import type { FlowVideoAsset } from '@shared/flowVideo'
import { Button } from '../Button'
import { Modal } from '../Modal'
import { atlasFlowMediaUrl } from './flowDesignHelpers'

export type FlowMediaViewerItem = {
  kind: 'image' | 'video'
  title: string
  filePath: string
  isMock?: boolean
  asset?: FlowVideoAsset
  sceneId?: string
  subtitle?: string
}

const ZOOM_LEVELS = [1, 1.5, 2, 3] as const

export function MediaViewer({
  target,
  items = [],
  onSelectTarget,
  onClose,
  onApproveImage,
  onRejectImage,
  onRegenerate,
  onExportAsset,
}: {
  target: FlowMediaViewerItem | null
  items?: FlowMediaViewerItem[]
  onSelectTarget?: (next: FlowMediaViewerItem) => void
  onClose: () => void
  onApproveImage?: (sceneId: string, assetId: string) => void
  onRejectImage?: (sceneId: string, assetId: string) => void
  onRegenerate?: (sceneId: string, kind: 'image' | 'video') => void
  onExportAsset?: (assetId: string) => void
}) {
  const [zoom, setZoom] = useState<number>(1)

  useEffect(() => {
    setZoom(1)
  }, [target?.filePath])

  const currentIdx = target
    ? items.findIndex((item) => item.filePath === target.filePath)
    : -1
  const canPrev = currentIdx > 0 && Boolean(onSelectTarget)
  const canNext = currentIdx >= 0 && currentIdx < items.length - 1 && Boolean(onSelectTarget)

  useEffect(() => {
    if (!target || !onSelectTarget) return
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'ArrowLeft' && canPrev) {
        e.preventDefault()
        onSelectTarget(items[currentIdx - 1]!)
      } else if (e.key === 'ArrowRight' && canNext) {
        e.preventDefault()
        onSelectTarget(items[currentIdx + 1]!)
      }
    }
    window.addEventListener('keydown', handleKey)
    return () => window.removeEventListener('keydown', handleKey)
  }, [target, items, currentIdx, canPrev, canNext, onSelectTarget])

  if (!target) return null
  const url = atlasFlowMediaUrl(target.filePath)

  function stepZoom(dir: 1 | -1) {
    setZoom((curr) => {
      const idx = ZOOM_LEVELS.findIndex((z) => z >= curr)
      if (dir > 0) return ZOOM_LEVELS[Math.min(ZOOM_LEVELS.length - 1, (idx < 0 ? 0 : idx) + 1)]!
      return ZOOM_LEVELS[Math.max(0, (idx < 0 ? 0 : idx) - 1)]!
    })
  }

  return (
    <Modal
      open={Boolean(target)}
      title={target.title}
      size="2xl"
      onClose={onClose}
      footer={
        <div className="flex w-full flex-wrap items-center justify-between gap-2">
          <div className="flex min-w-0 flex-wrap items-center gap-2 text-xs text-muted">
            {target.isMock && (
              <span className="rounded-md border border-caution/30 bg-caution/15 px-2 py-0.5 text-xs font-semibold text-caution">
                SIMULADO (DEV)
              </span>
            )}
            <span className="max-w-md truncate font-mono text-xs" title={target.filePath}>
              {target.filePath}
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {target.asset && target.sceneId && target.asset.kind === 'generated_image' && (
              <>
                {onApproveImage && (
                  <Button
                    type="button"
                    variant="primary"
                    icon={<Check className="h-3.5 w-3.5" />}
                    onClick={() => {
                      onApproveImage(target.sceneId!, target.asset!.id)
                      onClose()
                    }}
                  >
                    Aprovar
                  </Button>
                )}
                {onRejectImage && (
                  <Button
                    type="button"
                    variant="danger"
                    icon={<X className="h-3.5 w-3.5" />}
                    onClick={() => {
                      onRejectImage(target.sceneId!, target.asset!.id)
                      onClose()
                    }}
                  >
                    Rejeitar
                  </Button>
                )}
              </>
            )}
            {target.sceneId && onRegenerate && (
              <Button
                type="button"
                variant="secondary"
                icon={<RefreshCw className="h-3.5 w-3.5" />}
                onClick={() => {
                  onRegenerate(target.sceneId!, target.kind)
                  onClose()
                }}
              >
                Regenerar
              </Button>
            )}
            {target.asset && onExportAsset && (target.kind !== 'image' || target.asset.approvalStatus === 'approved') && (
              <Button
                type="button"
                variant="secondary"
                icon={<Download className="h-3.5 w-3.5" />}
                onClick={() => onExportAsset(target.asset!.id)}
              >
                Baixar
              </Button>
            )}
            <Button type="button" variant="ghost" onClick={onClose}>
              Fechar
            </Button>
          </div>
        </div>
      }
    >
      <div className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-xs text-muted">{target.subtitle || 'Visualização de mídia'}</p>

          <div className="flex items-center gap-1.5">
            {target.kind === 'image' && (
              <div className="inline-flex items-center gap-1 rounded-lg border border-border-soft bg-topbar px-1.5 py-1 text-xs">
                <button
                  type="button"
                  aria-label="Reduzir zoom"
                  disabled={zoom <= 1}
                  onClick={() => stepZoom(-1)}
                  className="rounded p-1 text-muted hover:bg-hover hover:text-text disabled:opacity-35"
                >
                  <ZoomOut className="h-3.5 w-3.5" />
                </button>
                <span className="min-w-[44px] text-center font-mono text-xs tabular-nums text-text">
                  {Math.round(zoom * 100)}%
                </span>
                <button
                  type="button"
                  aria-label="Aumentar zoom"
                  disabled={zoom >= 3}
                  onClick={() => stepZoom(1)}
                  className="rounded p-1 text-muted hover:bg-hover hover:text-text disabled:opacity-35"
                >
                  <ZoomIn className="h-3.5 w-3.5" />
                </button>
                {zoom > 1 && (
                  <button
                    type="button"
                    aria-label="Ajustar à tela"
                    onClick={() => setZoom(1)}
                    className="rounded p-1 text-muted hover:bg-hover hover:text-text"
                    title="Ajustar à tela"
                  >
                    <Maximize2 className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>
            )}

            {(canPrev || canNext) && (
              <div className="inline-flex items-center gap-1 rounded-lg border border-border-soft bg-topbar p-1">
                <button
                  type="button"
                  aria-label="Mídia anterior"
                  disabled={!canPrev}
                  onClick={() => onSelectTarget?.(items[currentIdx - 1]!)}
                  className="rounded p-1 text-muted hover:bg-hover hover:text-text disabled:opacity-30"
                >
                  <ChevronLeft className="h-3.5 w-3.5" />
                </button>
                <span className="px-1 font-mono text-xs tabular-nums text-muted">
                  {currentIdx + 1}/{items.length}
                </span>
                <button
                  type="button"
                  aria-label="Próxima mídia"
                  disabled={!canNext}
                  onClick={() => onSelectTarget?.(items[currentIdx + 1]!)}
                  className="rounded p-1 text-muted hover:bg-hover hover:text-text disabled:opacity-30"
                >
                  <ChevronRight className="h-3.5 w-3.5" />
                </button>
              </div>
            )}
          </div>
        </div>

        <div className="flex max-h-[68vh] min-h-[300px] items-center justify-center overflow-auto rounded-xl border border-border-soft bg-cinema-stage p-3">
          {url ? (
            target.kind === 'image' ? (
              <img
                src={url}
                alt={target.title}
                onClick={() => setZoom((curr) => (curr === 1 ? 2 : 1))}
                style={
                  zoom > 1
                    ? { width: `${zoom * 100}%`, maxWidth: 'none' }
                    : undefined
                }
                className={
                  zoom > 1
                    ? 'cursor-zoom-out rounded-lg object-contain transition-transform'
                    : 'max-h-[62vh] w-auto max-w-full cursor-zoom-in rounded-lg object-contain'
                }
              />
            ) : (
              <video
                src={url}
                controls
                autoPlay
                playsInline
                className="max-h-[62vh] w-full rounded-lg bg-black"
              />
            )
          ) : (
            <p className="py-12 text-xs text-muted">Arquivo indisponível no disco.</p>
          )}
        </div>
      </div>
    </Modal>
  )
}
