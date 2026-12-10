import { useEffect, useState } from 'react'
import { ExternalLink, FileWarning, ImageOff, Maximize2, X, ZoomIn, ZoomOut } from 'lucide-react'
import { getAtlasApi } from '../../lib/api'

const MAX_IMAGE_DATA_URL_CACHE = 60
const imageDataUrlCache = new Map<string, string>()

function rememberImageDataUrl(key: string, value: string): void {
  if (imageDataUrlCache.has(key)) {
    imageDataUrlCache.delete(key)
  }
  imageDataUrlCache.set(key, value)
  if (imageDataUrlCache.size > MAX_IMAGE_DATA_URL_CACHE) {
    const oldest = imageDataUrlCache.keys().next().value
    if (oldest !== undefined) imageDataUrlCache.delete(oldest)
  }
}

export function toLocalAtlasMediaUrl(filePath: string, width?: number): string {
  const base = `atlas-media://local/?p=${encodeURIComponent(filePath)}`
  return width && width > 0 ? `${base}&w=${Math.round(width)}` : base
}

export function LocalImageThumb({
  filePath,
  alt,
  className = 'h-32 w-full object-cover rounded-lg',
  thumbWidth,
  emptyLabel = 'Ainda não gerada',
  onClick,
}: {
  filePath: string | null | undefined
  alt: string
  className?: string
  thumbWidth?: number
  emptyLabel?: string
  onClick?: () => void
}) {
  const api = getAtlasApi()
  const [src, setSrc] = useState<string | null>(() => {
    if (!filePath) return null
    return imageDataUrlCache.get(filePath) ?? toLocalAtlasMediaUrl(filePath, thumbWidth)
  })
  const [triedFallback, setTriedFallback] = useState(false)
  const [failed, setFailed] = useState(false)

  useEffect(() => {
    if (!filePath) {
      setSrc(null)
      setFailed(false)
      setTriedFallback(false)
      return
    }
    const cached = imageDataUrlCache.get(filePath)
    setFailed(false)
    setTriedFallback(false)
    if (cached && !thumbWidth) {
      setSrc(cached)
      return
    }
    setSrc(toLocalAtlasMediaUrl(filePath, thumbWidth))
  }, [filePath, thumbWidth])

  // Visual Renaissance (C5): em miniaturas pequenas (< 96 px) só o ícone aparece — o texto completo fica na dica.
  if (!filePath) {
    return (
      <div
        title={emptyLabel}
        className={`@container flex items-center justify-center rounded-lg border border-border-soft bg-surface px-1 text-center text-xs text-muted ${className}`}
      >
        <ImageOff aria-hidden className="h-4 w-4 shrink-0 text-muted-2 @min-[96px]:hidden" />
        <span className="sr-only @min-[96px]:not-sr-only @min-[96px]:px-2">{emptyLabel}</span>
      </div>
    )
  }

  // Visual Renaissance (E2): havia um arquivo registrado e ele não abriu — não é "sem imagem", é arquivo ausente.
  if (failed) {
    return (
      <div
        title={`Arquivo não encontrado: ${filePath}`}
        className={`@container flex flex-col items-center justify-center gap-1.5 rounded-lg border border-caution/30 bg-caution-subtle/40 px-1 text-center text-xs font-medium text-caution ${className}`}
      >
        <FileWarning aria-hidden className="h-4 w-4 shrink-0" />
        <span className="sr-only @min-[96px]:not-sr-only @min-[96px]:px-2">Arquivo não encontrado</span>
      </div>
    )
  }

  const fillsContainer = /\bh-full\b/.test(className)

  return (
    <div
      className={`group relative overflow-hidden bg-cinema-stage ${
        fillsContainer ? 'h-full w-full' : 'rounded-lg'
      }`}
    >
      <img
        src={src ?? ''}
        alt={alt}
        loading="lazy"
        decoding="async"
        className={className}
        onClick={onClick}
        onError={() => {
          if (!triedFallback && filePath) {
            setTriedFallback(true)
            void api.dialog
              .readImageDataUrl(filePath)
              .then((url) => {
                if (url) {
                  rememberImageDataUrl(filePath, url)
                  setSrc(url)
                } else {
                  setFailed(true)
                }
              })
              .catch(() => setFailed(true))
          } else {
            setFailed(true)
          }
        }}
      />
      {onClick ? (
        <button
          type="button"
          onClick={onClick}
          title="Ampliar imagem"
          className="absolute right-2 top-2 rounded-md border border-border-soft bg-cinema-stage/85 p-1.5 text-ivory opacity-0 transition group-hover:opacity-100 hover:border-border-strong hover:bg-cinema-stage"
        >
          <Maximize2 className="h-3.5 w-3.5" />
        </button>
      ) : null}
    </div>
  )
}

export function ImageZoomCompareModal({
  open,
  title,
  primaryPath,
  primaryLabel,
  secondaryPath,
  secondaryLabel,
  onClose,
}: {
  open: boolean
  title: string
  primaryPath: string | null
  primaryLabel?: string
  secondaryPath?: string | null
  secondaryLabel?: string
  onClose: () => void
}) {
  const api = getAtlasApi()
  const [fullScale, setFullScale] = useState(false)

  useEffect(() => {
    if (!open) {
      setFullScale(false)
      return
    }
    const onKey = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, onClose])

  if (!open || !primaryPath) return null

  return (
    <div
      data-testid="ai-studio-image-modal"
      className="fixed inset-0 z-50 flex items-center justify-center bg-overlay/90 p-4 sm:p-6"
      onClick={onClose}
    >
      <div
        className="flex max-h-[94vh] w-full max-w-6xl flex-col overflow-hidden rounded-2xl border border-border bg-card shadow-modal"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border-soft bg-topbar px-5 py-3">
          <div className="min-w-0 truncate font-display text-base text-ivory">{title}</div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setFullScale((v) => !v)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-elevated px-3 py-1.5 text-xs font-medium text-text transition-colors hover:border-border-strong hover:bg-hover"
            >
              {fullScale ? <ZoomOut className="h-3.5 w-3.5" /> : <ZoomIn className="h-3.5 w-3.5" />}
              {fullScale ? 'Ajustar inteira na tela' : 'Ampliar detalhes (100%)'}
            </button>
            <button
              type="button"
              onClick={() => void api.system.openPath(primaryPath)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-elevated px-3 py-1.5 text-xs font-medium text-text transition-colors hover:border-border-strong hover:bg-hover"
            >
              <ExternalLink className="h-3.5 w-3.5" />
              Abrir arquivo
            </button>
            <button
              type="button"
              onClick={onClose}
              title="Fechar (Esc)"
              className="rounded-lg border border-border bg-elevated p-1.5 text-muted transition-colors hover:bg-hover hover:text-ivory"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        <div
          className={`grid min-h-0 flex-1 gap-4 overflow-auto p-5 ${secondaryPath ? 'grid-cols-1 md:grid-cols-2' : 'grid-cols-1'}`}
        >
          {secondaryPath ? (
            <div className="flex flex-col gap-2">
              <div className="text-xs font-medium text-muted">
                {secondaryLabel || 'Referência de comparação'} (imagem completa sem cortes)
              </div>
              <LocalImageThumb
                filePath={secondaryPath}
                alt={secondaryLabel || 'Comparação'}
                thumbWidth={fullScale ? undefined : 1080}
                className={
                  fullScale
                    ? 'h-auto w-full rounded-xl border border-border-soft bg-cinema-stage object-contain'
                    : 'max-h-[78vh] w-full rounded-xl border border-border-soft bg-cinema-stage object-contain'
                }
              />
            </div>
          ) : null}
          <div className="flex flex-col gap-2">
            <div className="text-xs font-medium text-accent">
              {primaryLabel || 'Versão atual'} (imagem completa sem cortes)
            </div>
            <LocalImageThumb
              filePath={primaryPath}
              alt={primaryLabel || title}
              thumbWidth={fullScale ? undefined : 1080}
              className={
                fullScale
                  ? 'h-auto w-full rounded-xl border border-border-soft bg-cinema-stage object-contain'
                  : 'max-h-[78vh] w-full rounded-xl border border-border-soft bg-cinema-stage object-contain'
              }
            />
          </div>
        </div>
      </div>
    </div>
  )
}
