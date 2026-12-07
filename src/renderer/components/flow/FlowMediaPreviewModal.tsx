import { Check, Download, RefreshCw, X } from 'lucide-react'
import type { FlowVideoAsset } from '@shared/flowVideo'
import { Button } from '../Button'
import { Modal } from '../Modal'

export function atlasFlowMediaUrl(filePath: string | null | undefined): string | null {
  const value = filePath?.trim()
  if (!value) return null
  return `atlas-media://local/?p=${encodeURIComponent(value)}`
}

export type FlowMediaPreviewTarget = {
  kind: 'image' | 'video'
  title: string
  filePath: string
  isMock?: boolean
  asset?: FlowVideoAsset
  sceneId?: string
  subtitle?: string
}

export function FlowMediaPreviewModal({
  target,
  onClose,
  onApproveImage,
  onRejectImage,
  onRegenerate,
  onExportAsset,
}: {
  target: FlowMediaPreviewTarget | null
  onClose: () => void
  onApproveImage?: (sceneId: string, assetId: string) => void
  onRejectImage?: (sceneId: string, assetId: string) => void
  onRegenerate?: (sceneId: string, kind: 'image' | 'video') => void
  onExportAsset?: (assetId: string) => void
}) {
  if (!target) return null
  const url = atlasFlowMediaUrl(target.filePath)

  return (
    <Modal
      open={Boolean(target)}
      title={target.title}
      size="2xl"
      onClose={onClose}
      footer={
        <div className="flex w-full flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2 text-xs text-muted">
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
                    Aprovar e animar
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
            {target.asset && onExportAsset && (
              <Button
                type="button"
                variant="secondary"
                icon={<Download className="h-3.5 w-3.5" />}
                onClick={() => onExportAsset(target.asset!.id)}
              >
                Baixar arquivo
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
        {target.subtitle && <p className="text-xs text-muted">{target.subtitle}</p>}
        <div className="flex max-h-[68vh] items-center justify-center overflow-hidden rounded-xl border border-border-soft bg-cinema-stage p-2">
          {url ? (
            target.kind === 'image' ? (
              <img
                src={url}
                alt={target.title}
                className="max-h-[64vh] w-auto max-w-full rounded-lg object-contain"
              />
            ) : (
              <video
                src={url}
                controls
                autoPlay
                playsInline
                className="max-h-[64vh] w-full rounded-lg bg-black"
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
