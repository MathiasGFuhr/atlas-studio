import { useEffect, useState } from 'react'
import { ExternalLink, Maximize2, X } from 'lucide-react'
import { getAtlasApi } from '../../lib/api'

const imageDataUrlCache = new Map<string, string>()

export function toLocalAtlasMediaUrl(filePath: string): string {
  return `atlas-media://local/?p=${encodeURIComponent(filePath)}`
}

export function LocalImageThumb({
  filePath,
  alt,
  className = 'h-32 w-full object-cover rounded-lg',
  onClick,
}: {
  filePath: string | null | undefined
  alt: string
  className?: string
  onClick?: () => void
}) {
  const api = getAtlasApi()
  const [src, setSrc] = useState<string | null>(() =>
    filePath ? imageDataUrlCache.get(filePath) ?? null : null,
  )
  const [failed, setFailed] = useState(false)

  useEffect(() => {
    if (!filePath) {
      setSrc(null)
      return
    }
    const cached = imageDataUrlCache.get(filePath)
    if (cached) {
      setSrc(cached)
      setFailed(false)
      return
    }
    let cancelled = false
    setFailed(false)
    void api.dialog
      .readImageDataUrl(filePath)
      .then((url) => {
        if (cancelled) return
        if (url) {
          imageDataUrlCache.set(filePath, url)
          setSrc(url)
        } else {
          setSrc(toLocalAtlasMediaUrl(filePath))
        }
      })
      .catch(() => {
        if (!cancelled) setSrc(toLocalAtlasMediaUrl(filePath))
      })
    return () => {
      cancelled = true
    }
  }, [api, filePath])

  if (!filePath || failed) {
    return (
      <div
        className={`flex items-center justify-center rounded-lg border border-white/10 bg-white/[0.03] text-xs text-muted ${className}`}
      >
        Sem imagem gerada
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
        onError={() => setFailed(true)}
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
  if (!open || !primaryPath) return null

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/85 p-6 backdrop-blur-sm"
      onClick={onClose}
    >
      <div
        className="flex max-h-[92vh] w-full max-w-6xl flex-col overflow-hidden rounded-2xl border border-white/15 bg-[#0b1115] shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-white/10 px-5 py-3">
          <div className="text-sm font-semibold text-white">{title}</div>
          <div className="flex items-center gap-2">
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
              className="rounded-lg border border-white/10 bg-white/5 p-1.5 text-slate-300 hover:bg-white/10 hover:text-white"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        <div
          className={`grid flex-1 gap-4 overflow-auto p-5 ${secondaryPath ? 'grid-cols-1 md:grid-cols-2' : 'grid-cols-1'}`}
        >
          {secondaryPath ? (
            <div className="flex flex-col gap-2">
              <div className="text-xs font-medium text-slate-400">
                {secondaryLabel || 'Referência de comparação'}
              </div>
              <LocalImageThumb
                filePath={secondaryPath}
                alt={secondaryLabel || 'Comparação'}
                className="max-h-[72vh] w-full rounded-xl border border-white/10 object-contain bg-black/60"
              />
            </div>
          ) : null}
          <div className="flex flex-col gap-2">
            <div className="text-xs font-medium text-emerald-300">
              {primaryLabel || 'Versão atual'}
            </div>
            <LocalImageThumb
              filePath={primaryPath}
              alt={primaryLabel || title}
              className="max-h-[72vh] w-full rounded-xl border border-white/10 object-contain bg-black/60"
            />
          </div>
        </div>
      </div>
    </div>
  )
}
