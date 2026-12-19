import { useEffect, useRef } from 'react'
import type { EditorAsset, EditorWatermark } from '@shared/editor/types'
import { EDITOR_LIBRARY_TOOLS, type EditorLibraryTool } from './editorLibraryTools'
import { assetPlaybackUrl } from '../../lib/editor/editorMedia'
import { cn } from '../../lib/utils'

export const EDITOR_LIBRARY_BAR_HEIGHT = 44

type Props = {
  tool: EditorLibraryTool
  onToolChange: (tool: EditorLibraryTool) => void
  watermarks: EditorWatermark[]
  watermarkAssets: EditorAsset[]
  onOpenWatermarkConfig?: () => void
}

export function EditorLibraryBar({
  tool,
  onToolChange,
  watermarks,
  watermarkAssets,
  onOpenWatermarkConfig,
}: Props) {
  const firstAsset = watermarkAssets[0] ?? null
  const previewUrl = assetPlaybackUrl(firstAsset ?? undefined) || firstAsset?.coverUrl || null
  const watermarkCount = watermarks.length
  const barRef = useRef<HTMLElement>(null)

  // A tool can also be selected by editor shortcuts or the header. Keep the
  // selection visible without scrolling the timeline or the rest of the page.
  useEffect(() => {
    const bar = barRef.current
    const active = bar?.querySelector<HTMLElement>('[aria-pressed="true"]')
    if (!bar || !active) return
    const bounds = bar.getBoundingClientRect()
    const item = active.getBoundingClientRect()
    if (active === bar.firstElementChild) bar.scrollLeft = 0
    else if (item.left < bounds.left + 4) bar.scrollLeft += item.left - bounds.left - 4
    else if (item.right > bounds.right - 4) bar.scrollLeft += item.right - bounds.right + 4
  }, [tool])

  return (
    <nav
      ref={barRef}
      data-testid="editor-library-toolbar"
      style={{ height: EDITOR_LIBRARY_BAR_HEIGHT }}
      className="flex min-w-0 w-full shrink-0 flex-row items-center gap-1 overflow-x-auto overflow-y-hidden overscroll-x-contain border-b border-border-soft bg-topbar px-2 py-0.5 [scrollbar-width:thin]"
      aria-label="Ferramentas da biblioteca"
    >
      {EDITOR_LIBRARY_TOOLS.map(({ id, label, Icon, hint }) => {
        const active = tool === id
        const isWatermark = id === 'watermark'
        return (
          <button
            key={id}
            type="button"
            title={
              isWatermark && watermarkCount > 0
                ? `${hint} (${watermarkCount} ativa${watermarkCount > 1 ? 's' : ''} · duplo clique abre ajuste visual)`
                : hint
            }
            aria-pressed={active}
            onClick={() => onToolChange(id)}
            onDoubleClick={() => {
              if (isWatermark && watermarkCount > 0) {
                onOpenWatermarkConfig?.()
              }
            }}
            className={cn(
              'relative inline-flex h-8 shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-md px-2.5 text-xs leading-none transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent focus-visible:-outline-offset-2',
              active
                ? 'bg-elevated font-medium text-ivory'
                : 'text-muted hover:bg-hover/70 hover:text-text',
            )}
          >
            {active ? (
              <span
                aria-hidden
                className="pointer-events-none absolute bottom-0 left-2 right-2 h-0.5 rounded-t bg-accent"
              />
            ) : null}

            {isWatermark && previewUrl ? (
              <img
                src={previewUrl}
                alt=""
                className="h-[17px] w-[17px] shrink-0 rounded-[2px] object-contain"
              />
            ) : (
              <Icon
                className={cn('h-[17px] w-[17px] shrink-0', active ? 'text-accent' : '')}
                strokeWidth={1.7}
                aria-hidden
              />
            )}

            <span className="whitespace-nowrap">{label}</span>

            {isWatermark && watermarkCount > 0 ? (
              <span className="pointer-events-none flex h-3.5 min-w-3.5 items-center justify-center rounded-full bg-accent px-1 text-[9px] font-bold tabular-nums text-on-accent">
                {watermarkCount}
              </span>
            ) : null}
          </button>
        )
      })}
    </nav>
  )
}
