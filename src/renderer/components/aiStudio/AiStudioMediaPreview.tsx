import { useEffect, useState } from 'react'
import { ExternalLink, Maximize2, X, ZoomIn, ZoomOut } from 'lucide-react'
import { getAtlasApi } from '../../lib/api'

const imageDataUrlCache = new Map<string, string>()

export function toLocalAtlasMediaUrl(filePath: string, width?: number): string {
  const base = `atlas-media://local/?p=${encodeURIComponent(filePath)}`
  return width && width > 0 ? `${base}&w=${Math.round(width)}` : base
}

export function LocalImageThumb({
  filePath,
  alt,
  className = 'h-32 w-full object-cover rounded-lg',
  thumbWidth,
  emptyLabel = 'Sem imagem cadastrada',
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

  if (!filePath || failed) {
    return (
      <div
        className={`flex items-center justify-center rounded-lg border border-white/10 bg-white/[0.03] px-3 text-center text-xs text-muted ${className}`}
      >
        {emptyLabel}
      </div>
    )
  }

  return (
    <div className="group relative overflow-hidden rounded-lg bg-black/40">
      <img
        src={src ?? ''}
        alt={alt}
        className={className}
        onClick={onClick}
        onError={() => {
          if (!triedFallback && filePath) {
            setTriedFallback(true)
            void api.dialog
              .readImageDataUrl(filePath)
              .then((url) => {
                if (url) {
                  imageDataUrlCache.set(filePath, url)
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
          className="absolute right-2 top-2 rounded-md bg-black/70 p-1.5 text-white opacity-0 transition group-hover:opacity-100 hover:bg-black"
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
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/90 p-4 backdrop-blur-sm sm:p-6"
      onClick={onClose}
    >
      <div
        className="flex max-h-[94vh] w-full max-w-6xl flex-col overflow-hidden rounded-2xl border border-white/15 bg-[#0b1115] shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/10 px-5 py-3">
          <div className="min-w-0 truncate text-sm font-semibold text-white">{title}</div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setFullScale((v) => !v)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-white/10 bg-white/5 px-3 py-1.5 text-xs text-slate-200 hover:bg-white/10"
            >
              {fullScale ? <ZoomOut className="h-3.5 w-3.5" /> : <ZoomIn className="h-3.5 w-3.5" />}
              {fullScale ? 'Ajustar inteira na tela' : 'Ampliar detalhes (100%)'}
            </button>
            <button
              type="button"
              onClick={() => void api.system.openPath(primaryPath)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-white/10 bg-white/5 px-3 py-1.5 text-xs text-slate-200 hover:bg-white/10"
            >
              <ExternalLink className="h-3.5 w-3.5" />
              Abrir arquivo
            </button>
            <button
              type="button"
              onClick={onClose}
              title="Fechar (Esc)"
              className="rounded-lg border border-white/10 bg-white/5 p-1.5 text-slate-300 hover:bg-white/10 hover:text-white"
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
              <div className="text-xs font-medium text-slate-400">
                {secondaryLabel || 'Referência de comparação'} (imagem completa sem cortes)
              </div>
              <LocalImageThumb
                filePath={secondaryPath}
                alt={secondaryLabel || 'Comparação'}
                className={
                  fullScale
                    ? 'h-auto w-full rounded-xl border border-white/10 object-contain bg-black/75'
                    : 'max-h-[78vh] w-full rounded-xl border border-white/10 object-contain bg-black/75'
                }
              />
            </div>
          ) : null}
          <div className="flex flex-col gap-2">
            <div className="text-xs font-medium text-emerald-300">
              {primaryLabel || 'Versão atual'} (imagem completa sem cortes)
            </div>
            <LocalImageThumb
              filePath={primaryPath}
              alt={primaryLabel || title}
              className={
                fullScale
                  ? 'h-auto w-full rounded-xl border border-white/10 object-contain bg-black/75'
                  : 'max-h-[78vh] w-full rounded-xl border border-white/10 object-contain bg-black/75'
              }
            />
          </div>
        </div>
      </div>
    </div>
  )
}
