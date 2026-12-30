import { useState } from 'react'
import { cn } from '../../lib/utils'

/** Foto do artista. Sem foto, ou com arquivo ilegível, mostra as iniciais. Decorativa: o nome vem ao lado. */
export function ArtistFace({ name, src, className }: { name: string; src?: string | null; className?: string }) {
  const [failedSrc, setFailedSrc] = useState<string | null>(null)
  if (src && src !== failedSrc) {
    return <img src={src} alt="" decoding="async" onError={() => setFailedSrc(src)} className={cn('shrink-0 rounded-full object-cover', className)} />
  }
  const initials = name.trim().split(/\s+/).slice(0, 2).map((word) => Array.from(word)[0]?.toUpperCase() ?? '').join('')
  return (
    <span aria-hidden className={cn('flex shrink-0 items-center justify-center overflow-hidden rounded-full bg-hover text-xs font-semibold text-text', className)}>
      {initials || '?'}
    </span>
  )
}
