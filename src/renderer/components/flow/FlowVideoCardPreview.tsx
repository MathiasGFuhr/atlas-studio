import { memo, useEffect, useRef, useState } from 'react'
import { Film, Maximize2, Play } from 'lucide-react'
import { atlasFlowMediaUrl } from './flowDesignHelpers'

/** Mostra um frame do próprio vídeo salvo, sem autoplay ou dezenas de streams fora da tela. */
export const FlowVideoCardPreview = memo(function FlowVideoCardPreview({
  filePath,
  fallbackImagePath,
  isMock,
  label,
  onOpenViewer,
}: {
  filePath: string
  fallbackImagePath?: string | null
  isMock: boolean
  label: string
  onOpenViewer: () => void
}) {
  const containerRef = useRef<HTMLDivElement>(null)
  const videoRef = useRef<HTMLVideoElement>(null)
  const [visible, setVisible] = useState(typeof IntersectionObserver === 'undefined')
  const [activated, setActivated] = useState(false)
  const [failed, setFailed] = useState(false)
  const src = atlasFlowMediaUrl(filePath)
  const poster = atlasFlowMediaUrl(fallbackImagePath, 360) ?? undefined

  useEffect(() => {
    const container = containerRef.current
    if (!container || typeof IntersectionObserver === 'undefined') return
    const observer = new IntersectionObserver(([entry]) => setVisible(Boolean(entry?.isIntersecting)), {
      rootMargin: '160px',
    })
    observer.observe(container)
    return () => observer.disconnect()
  }, [])

  const playInline = () => {
    const video = videoRef.current
    if (!video || !video.getAttribute('src') || failed) {
      onOpenViewer()
      return
    }
    setActivated(true)
    video.muted = false
    try { video.currentTime = 0 } catch { /* aguarda os metadados do vídeo */ }
    void video.play().catch(() => onOpenViewer())
  }

  return (
    <div ref={containerRef} className="relative h-full w-full bg-cinema-stage">
      {src && !failed ? (
        <video
          ref={videoRef}
          src={visible || activated ? src : undefined}
          poster={poster}
          preload="metadata"
          playsInline
          muted={!activated}
          controls={activated}
          aria-label={label}
          onLoadedMetadata={(event) => {
            const video = event.currentTarget
            // Força a decodificação de um frame inicial em vez de mostrar o quadro preto
            // de um elemento que ainda carregou somente os metadados.
            if (!activated && video.paused && Number.isFinite(video.duration) && video.duration > 0) {
              try { video.currentTime = Math.min(0.15, video.duration / 2) } catch { /* mantém o primeiro frame */ }
            }
          }}
          onError={(event) => { if (event.currentTarget.getAttribute('src')) setFailed(true) }}
          className="h-full w-full object-contain"
        />
      ) : poster ? (
        <img src={poster} alt={label} loading="lazy" decoding="async" className="h-full w-full object-cover" />
      ) : (
        <div className="flex h-full w-full flex-col items-center justify-center gap-1.5 text-xs text-muted">
          <Film className="h-5 w-5" />
          <span>{isMock && !src ? 'Vídeo simulado pronto' : 'Prévia indisponível'}</span>
        </div>
      )}

      {(!activated || failed) && (
        <button
          type="button"
          aria-label={`Reproduzir ${label}`}
          onClick={playInline}
          className="group absolute inset-0 flex items-center justify-center bg-black/10 text-ivory transition hover:bg-black/25"
        >
          <span className="flex h-11 w-11 items-center justify-center rounded-full border border-border bg-topbar/90">
            <Play className="ml-0.5 h-5 w-5 fill-current" />
          </span>
        </button>
      )}
      <button
        type="button"
        aria-label={`Abrir ${label} em tela ampliada`}
        title="Abrir vídeo em tela ampliada"
        onClick={onOpenViewer}
        className="absolute right-2 top-2 rounded-md border border-white/20 bg-black/55 p-1.5 text-white hover:bg-black/80"
      >
        <Maximize2 className="h-3.5 w-3.5" />
      </button>
    </div>
  )
})
