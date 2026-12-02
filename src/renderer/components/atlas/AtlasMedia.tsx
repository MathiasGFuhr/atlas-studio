import { useEffect, useState } from 'react'
import { FileWarning, ImageOff, Loader2, Sparkles } from 'lucide-react'
import { cn } from '../../lib/utils'
import { AtlasStatus } from './AtlasStatus'
import { ATLAS_MEDIA_COPY, resolveMediaState } from './atlasState'

/**
 * Moldura de mídia com estados distintos (problema E2): "Ainda não gerada" ≠ "Arquivo não encontrado".
 * `missingOnDisk` vem do processo principal quando ele sabe que o arquivo não existe; sem isso, uma falha de
 * carregamento vira "Não foi possível abrir".
 */
export function AtlasMedia({
  src,
  alt,
  aspect = '16 / 9',
  generating = false,
  missingOnDisk = false,
  caption,
  className,
}: {
  src?: string | null
  alt: string
  aspect?: string
  generating?: boolean
  missingOnDisk?: boolean
  caption?: string
  className?: string
}) {
  const [loaded, setLoaded] = useState(false)
  const [failed, setFailed] = useState(false)

  useEffect(() => {
    setLoaded(false)
    setFailed(false)
  }, [src])

  const state = resolveMediaState({ src, generating, missingOnDisk, failed, loading: Boolean(src) && !loaded })

  return (
    <figure className={cn('min-w-0', className)}>
      <div
        className="relative overflow-hidden rounded-xl border border-border-soft bg-night"
        style={{ aspectRatio: aspect }}
      >
        {src && !missingOnDisk && !failed ? (
          <img
            src={src}
            alt={alt}
            onLoad={() => setLoaded(true)}
            onError={() => setFailed(true)}
            className={cn(
              'h-full w-full object-cover transition-opacity duration-(--atlas-dur-base) ease-atlas',
              loaded ? 'opacity-100' : 'opacity-0',
            )}
          />
        ) : null}
        {state === 'loading' ? <div aria-hidden className="atlas-skeleton absolute inset-0 bg-elevated" /> : null}
        {state !== 'ready' && state !== 'loading' ? <MediaPlaceholder state={state} /> : null}
      </div>
      {caption ? <figcaption className="mt-2 truncate text-body-sm text-muted">{caption}</figcaption> : null}
    </figure>
  )
}

function MediaPlaceholder({ state }: { state: keyof typeof ATLAS_MEDIA_COPY }) {
  const copy = ATLAS_MEDIA_COPY[state]
  const Icon = state === 'generating' ? Loader2 : state === 'missing-file' ? FileWarning : state === 'error' ? ImageOff : Sparkles
  return (
    <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 p-3 text-center">
      <Icon
        aria-hidden
        className={cn('h-6 w-6', state === 'generating' ? 'animate-spin text-accent' : state === 'not-generated' ? 'text-muted-2' : 'text-muted')}
      />
      <AtlasStatus tone={copy.tone} label={copy.title} pulsing={state === 'generating'} />
    </div>
  )
}
