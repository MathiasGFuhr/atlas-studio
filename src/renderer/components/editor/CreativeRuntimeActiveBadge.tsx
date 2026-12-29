import { Sparkles } from 'lucide-react'
import type { EditorTimeline } from '@shared/editor/types'

const ORIGIN_LABELS: Record<string, string> = {
  remotion: 'Remotion',
  hyperframes: 'HyperFrames',
  creative_code_lab: 'Code Lab',
  stock_licensed: 'Stock Licenciado',
  flow_expansion: 'Google Flow',
  comfy_expansion: 'ComfyUI',
}

/**
 * Indicador contextual discreto para o Editor (Seção 29):
 * só aparece quando a timeline utiliza efetivamente composições ou recursos
 * do Creative Runtime, mantendo a interface limpa em montagens simples.
 */
export function CreativeRuntimeActiveBadge({ timeline }: { timeline: EditorTimeline | null | undefined }) {
  if (!timeline) return null

  const activeOrigins = new Set<string>()
  let hasAlphaCompositions = false
  let hasColorGrading = false

  for (const clip of timeline.clips) {
    if (clip.creativeMeta?.origin && clip.creativeMeta.origin !== 'native') {
      activeOrigins.add(ORIGIN_LABELS[clip.creativeMeta.origin] || clip.creativeMeta.origin)
    }
    if (clip.creativeMeta?.hasAlpha) hasAlphaCompositions = true
    if (clip.colorGrade && Object.keys(clip.colorGrade).length > 0) hasColorGrading = true
  }

  if (activeOrigins.size === 0 && !hasAlphaCompositions && !hasColorGrading) {
    return null
  }

  const tags = [
    ...Array.from(activeOrigins),
    ...(hasAlphaCompositions ? ['Alpha Layer'] : []),
    ...(hasColorGrading ? ['Color Grade'] : []),
  ]

  return (
    <div
      className="hidden max-w-[210px] shrink-0 items-center gap-1 rounded-full border border-accent/25 bg-accent-subtle/60 px-2.5 py-0.5 text-xs font-medium text-accent 2xl:inline-flex"
      title={`Recursos ativos do Creative Runtime nesta montagem: ${tags.join(', ')}`}
    >
      <Sparkles className="h-3 w-3 shrink-0" />
      <span className="truncate">Toolkit: {tags.slice(0, 2).join(' · ')}</span>
    </div>
  )
}
