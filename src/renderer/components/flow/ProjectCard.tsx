import { memo, useEffect, useRef, useState } from 'react'
import {
  Copy,
  Film,
  FolderOpen,
  MoreHorizontal,
  Pause,
  Pencil,
  Play,
  Trash2,
} from 'lucide-react'
import type { FlowProjectCardSummary } from '@shared/flowVideo'
import { cn, formatRelativeDate } from '../../lib/utils'
import { atlasFlowMediaUrl } from './flowDesignHelpers'

export const ProjectCard = memo(function ProjectCard({
  project,
  onOpen,
  onRename,
  onDuplicate,
  onTogglePause,
  onDelete,
}: {
  project: FlowProjectCardSummary
  onOpen: (projectId: string) => void
  onRename: (projectId: string, nextName: string) => Promise<void>
  onDuplicate: (projectId: string) => Promise<void>
  onTogglePause: (project: FlowProjectCardSummary) => Promise<void>
  onDelete: (project: FlowProjectCardSummary) => void
}) {
  const [menuOpen, setMenuOpen] = useState(false)
  const [renaming, setRenaming] = useState(false)
  const [draftName, setDraftName] = useState(project.name)
  const [imgFailed, setImgFailed] = useState(false)
  const menuRef = useRef<HTMLDivElement>(null)
  const renameInputRef = useRef<HTMLInputElement>(null)

  const coverUrl = atlasFlowMediaUrl(project.coverImagePath, 360) ?? project.coverDataUrl
  const isPaused = project.flowStatus === 'paused'

  useEffect(() => {
    setDraftName(project.name)
  }, [project.name])

  useEffect(() => {
    setImgFailed(false)
  }, [coverUrl])

  useEffect(() => {
    if (!menuOpen) return
    const handlePointerDown = (event: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(event.target as Node)) {
        setMenuOpen(false)
      }
    }
    const handleKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setMenuOpen(false)
    }
    window.addEventListener('mousedown', handlePointerDown)
    window.addEventListener('keydown', handleKey)
    return () => {
      window.removeEventListener('mousedown', handlePointerDown)
      window.removeEventListener('keydown', handleKey)
    }
  }, [menuOpen])

  useEffect(() => {
    if (renaming) {
      renameInputRef.current?.focus()
      renameInputRef.current?.select()
    }
  }, [renaming])

  async function commitRename() {
    const clean = draftName.trim()
    setRenaming(false)
    if (!clean || clean === project.name) {
      setDraftName(project.name)
      return
    }
    await onRename(project.projectId, clean)
  }

  return (
    <article
      className={cn(
        'group relative flex flex-col overflow-hidden rounded-2xl border border-white/[0.06] bg-[#10151c] transition duration-200',
        'hover:border-white/[0.14] hover:bg-[#131922] focus-within:border-accent/40',
      )}
    >
      {/* Thumbnail / Cover */}
      <button
        type="button"
        onClick={() => {
          if (!renaming) onOpen(project.projectId)
        }}
        className="relative aspect-[16/10] w-full overflow-hidden bg-[#0a0e13] text-left focus:outline-none"
      >
        {coverUrl && !imgFailed ? (
          <img
            src={coverUrl}
            alt={project.name}
            loading="lazy"
            decoding="async"
            onError={() => setImgFailed(true)}
            className="h-full w-full object-cover transition duration-300 group-hover:scale-[1.03]"
          />
        ) : (
          <div className="flex h-full w-full flex-col items-center justify-center bg-[radial-gradient(ellipse_at_top_right,rgba(53,191,155,0.12),transparent_60%),linear-gradient(180deg,#111720_0%,#0b0f15_100%)]">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl border border-white/[0.06] bg-white/[0.03] text-muted-2">
              <Film className="h-4 w-4" />
            </div>
          </div>
        )}

        <div className="pointer-events-none absolute inset-x-0 bottom-0 h-14 bg-gradient-to-t from-black/65 to-transparent" />

        {/* State pill */}
        <span
          className={cn(
            'absolute left-3 top-3 inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[10.5px] font-medium backdrop-blur-md',
            isPaused
              ? 'bg-black/65 text-amber-300'
              : 'bg-black/60 text-text',
          )}
        >
          <span
            className={cn(
              'h-1.5 w-1.5 rounded-full',
              isPaused ? 'bg-amber-400' : 'bg-accent',
            )}
          />
          {isPaused ? 'Pausado' : 'Ativo'}
        </span>

        {/* Media count overlay when available */}
        {(project.imageCount > 0 || project.videoCount > 0) && (
          <span className="absolute bottom-2.5 left-3 rounded-md bg-black/60 px-2 py-0.5 text-[10.5px] tabular-nums text-white/85 backdrop-blur-sm">
            {project.imageCount > 0 ? `${project.imageCount} img` : ''}
            {project.imageCount > 0 && project.videoCount > 0 ? ' · ' : ''}
            {project.videoCount > 0 ? `${project.videoCount} víd` : ''}
          </span>
        )}
      </button>

      {/* Contextual menu trigger */}
      <div ref={menuRef} className="absolute right-2.5 top-2.5 z-10">
        <button
          type="button"
          aria-label={`Ações do projeto ${project.name}`}
          aria-expanded={menuOpen}
          onClick={(e) => {
            e.stopPropagation()
            setMenuOpen((prev) => !prev)
          }}
          className={cn(
            'flex h-7 w-7 items-center justify-center rounded-lg bg-black/60 text-white/80 backdrop-blur-md transition',
            'hover:bg-black/85 hover:text-white focus:opacity-100',
            menuOpen ? 'opacity-100' : 'opacity-85 sm:opacity-0 sm:group-hover:opacity-100',
          )}
        >
          <MoreHorizontal className="h-4 w-4" />
        </button>

        {menuOpen && (
          <div
            role="menu"
            className="absolute right-0 mt-1.5 w-44 overflow-hidden rounded-xl border border-white/[0.08] bg-[#141b24] p-1 shadow-popover"
          >
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                setMenuOpen(false)
                onOpen(project.projectId)
              }}
              className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-left text-xs text-text transition hover:bg-white/[0.06]"
            >
              <FolderOpen className="h-3.5 w-3.5 text-muted" />
              Abrir
            </button>
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                setMenuOpen(false)
                setRenaming(true)
              }}
              className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-left text-xs text-text transition hover:bg-white/[0.06]"
            >
              <Pencil className="h-3.5 w-3.5 text-muted" />
              Renomear
            </button>
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                setMenuOpen(false)
                void onDuplicate(project.projectId)
              }}
              className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-left text-xs text-text transition hover:bg-white/[0.06]"
            >
              <Copy className="h-3.5 w-3.5 text-muted" />
              Duplicar
            </button>
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                setMenuOpen(false)
                void onTogglePause(project)
              }}
              className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-left text-xs text-text transition hover:bg-white/[0.06]"
            >
              {isPaused ? (
                <>
                  <Play className="h-3.5 w-3.5 text-accent" />
                  Retomar
                </>
              ) : (
                <>
                  <Pause className="h-3.5 w-3.5 text-amber-300" />
                  Pausar
                </>
              )}
            </button>
            <div className="my-1 h-px bg-white/[0.06]" />
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                setMenuOpen(false)
                onDelete(project)
              }}
              className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-left text-xs text-danger transition hover:bg-danger/12"
            >
              <Trash2 className="h-3.5 w-3.5" />
              Excluir
            </button>
          </div>
        )}
      </div>

      {/* Metadata footer */}
      <div className="flex flex-col gap-1 px-3.5 py-3">
        {renaming ? (
          <input
            ref={renameInputRef}
            value={draftName}
            onChange={(e) => setDraftName(e.target.value)}
            onBlur={() => void commitRename()}
            onKeyDown={(e) => {
              if (e.key === 'Enter') void commitRename()
              if (e.key === 'Escape') {
                setDraftName(project.name)
                setRenaming(false)
              }
            }}
            className="w-full rounded-lg border border-accent/60 bg-[#0b0f15] px-2 py-1 text-sm font-medium text-text outline-none"
          />
        ) : (
          <button
            type="button"
            onClick={() => onOpen(project.projectId)}
            className="truncate text-left text-sm font-medium text-text transition hover:text-accent focus:outline-none"
          >
            {project.name}
          </button>
        )}

        <div className="flex items-center justify-between gap-2 text-[11.5px] text-muted-2">
          <span className="truncate">{formatRelativeDate(project.updatedAt)}</span>
          <span className="shrink-0 rounded-md bg-white/[0.04] px-1.5 py-0.5 text-[10.5px] text-muted">
            {project.workspace === 'flow' ? 'Flow' : 'Música'}
          </span>
        </div>
      </div>
    </article>
  )
})
