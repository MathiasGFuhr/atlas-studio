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
        'group relative flex flex-col overflow-hidden rounded-xl border border-border-soft bg-card transition duration-200',
        'hover:border-border-strong focus-within:border-accent/50',
      )}
    >
      {/* Thumbnail / Cover */}
      <button
        type="button"
        onClick={() => {
          if (!renaming) onOpen(project.projectId)
        }}
        className="relative aspect-[16/10] w-full overflow-hidden bg-cinema-stage text-left focus:outline-none"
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
          <div className="flex h-full w-full flex-col items-center justify-center bg-cinema-stage">
            <div className="flex h-10 w-10 items-center justify-center rounded-lg border border-border-soft bg-elevated text-muted-2">
              <Film className="h-4 w-4" />
            </div>
          </div>
        )}

        <div className="pointer-events-none absolute inset-x-0 bottom-0 h-14 bg-gradient-to-t from-black/75 to-transparent" />

        {/* State badge */}
        <span
          className={cn(
            'absolute left-2.5 top-2.5 inline-flex items-center gap-1.5 rounded-md border px-2 py-0.5 text-xs font-medium',
            isPaused
              ? 'border-caution/30 bg-topbar/90 text-caution'
              : 'border-border-soft bg-topbar/90 text-ivory',
          )}
        >
          <span
            className={cn(
              'h-1.5 w-1.5 rounded-full',
              isPaused ? 'bg-caution' : 'bg-accent',
            )}
          />
          {isPaused ? 'Pausado' : 'Ativo'}
        </span>

        {/* Media count overlay when available */}
        {(project.imageCount > 0 || project.videoCount > 0) && (
          <span className="absolute bottom-2.5 left-2.5 rounded-md border border-border-soft bg-topbar/90 px-2 py-0.5 font-mono text-xs tabular-nums text-text">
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
            'flex h-8 w-8 items-center justify-center rounded-lg border border-border-soft bg-topbar/90 text-text transition',
            'hover:border-border-strong hover:bg-elevated focus:opacity-100',
            menuOpen ? 'opacity-100' : 'opacity-90 sm:opacity-0 sm:group-hover:opacity-100',
          )}
        >
          <MoreHorizontal className="h-4 w-4" />
        </button>

        {menuOpen && (
          <div
            role="menu"
            className="absolute right-0 mt-1.5 w-44 overflow-hidden rounded-xl border border-border bg-elevated p-1 shadow-popover"
          >
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                setMenuOpen(false)
                onOpen(project.projectId)
              }}
              className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-left text-xs text-text transition hover:bg-hover"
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
              className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-left text-xs text-text transition hover:bg-hover"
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
              className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-left text-xs text-text transition hover:bg-hover"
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
              className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-left text-xs text-text transition hover:bg-hover"
            >
              {isPaused ? (
                <>
                  <Play className="h-3.5 w-3.5 text-accent" />
                  Retomar
                </>
              ) : (
                <>
                  <Pause className="h-3.5 w-3.5 text-caution" />
                  Pausar
                </>
              )}
            </button>
            <div className="my-1 h-px bg-border-soft" />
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
      <div className="flex flex-col gap-1.5 px-3.5 py-3">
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
            className="w-full rounded-lg border border-accent/60 bg-input px-2 py-1 text-sm font-medium text-text outline-none"
          />
        ) : (
          <button
            type="button"
            onClick={() => onOpen(project.projectId)}
            className="truncate text-left text-sm font-semibold text-ivory transition hover:text-accent focus:outline-none"
          >
            {project.name}
          </button>
        )}

        <div className="flex items-center justify-between gap-2 text-xs text-muted">
          <span className="truncate">{formatRelativeDate(project.updatedAt)}</span>
          <span className="shrink-0 rounded-md border border-border-soft bg-topbar px-1.5 py-0.5 text-xs text-muted">
            {project.workspace === 'flow' ? 'Flow' : 'Música'}
          </span>
        </div>
      </div>
    </article>
  )
})
