import type { EditorAsset, EditorWatermark } from '@shared/editor/types'
import { EDITOR_LIBRARY_TOOLS, type EditorLibraryTool } from './editorLibraryTools'
import { assetPlaybackUrl } from '../../lib/editor/editorMedia'
import { cn } from '../../lib/utils'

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

  return (
    <nav
      className="flex w-[54px] shrink-0 flex-col items-center gap-1 overflow-y-auto overscroll-contain border-r border-border bg-topbar/90 px-1 py-2 xl:w-[62px]"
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
              'relative flex h-[50px] w-[46px] shrink-0 flex-col items-center justify-center gap-1 rounded-[5px] px-0.5 text-[10px] leading-none transition-colors xl:w-[54px]',
              active
                ? 'bg-accent-subtle text-accent font-medium'
                : 'text-muted hover:bg-hover hover:text-text',
            )}
          >
            {active ? (
              <span
                aria-hidden
                className="pointer-events-none absolute left-0 top-1/2 h-7 w-[2.5px] -translate-y-1/2 rounded-r bg-accent"
              />
            ) : null}

            {isWatermark && previewUrl ? (
              <img
                src={previewUrl}
                alt=""
                className="h-[18px] w-[18px] shrink-0 rounded-[2px] object-contain"
              />
            ) : (
              <Icon className="h-[18px] w-[18px] shrink-0" strokeWidth={1.65} aria-hidden />
            )}

            <span className="max-w-full truncate">{label}</span>

            {isWatermark && watermarkCount > 0 ? (
              <span className="pointer-events-none absolute right-1 top-1 flex h-3.5 min-w-3.5 items-center justify-center rounded-full bg-accent px-1 text-[8px] font-bold tabular-nums text-on-accent">
                {watermarkCount}
              </span>
            ) : null}
          </button>
        )
      })}
    </nav>
  )
}
