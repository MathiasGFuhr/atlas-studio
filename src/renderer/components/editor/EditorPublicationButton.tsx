import { useCallback, useEffect, useRef, useState } from 'react'
import { ArrowUpRight, CalendarDays, Loader2 } from 'lucide-react'
import type { EditorProject } from '@shared/editor/types'
import type { Channel, Project } from '@shared/types'
import { getAtlasApi } from '../../lib/api'
import { notifyProjectsChanged, onProjectsChanged } from '../../lib/projectEvents'
import { onVideosChanged } from '../../lib/videoEvents'
import { cn } from '../../lib/utils'
import { formatCompactScheduledDate } from './editorPublicationState'
import { resolveEditorPublicationTarget } from './editorPublicationNavigation'

type Props = {
  editorProjectId: string
  musicProjectId: string | null
  routeProductionId: string | null
  channelId: string | null
  onMusicProjectLinked: (musicProject: Project, updatedEditor: EditorProject) => void
  onNavigateExternal: (path: string) => void
  onToastError: (error: unknown, fallback: string) => void
}

type ScheduleBadge = {
  scheduledVideoId: string | null
  scheduledDate: string
}

/**
 * Atalho na barra superior do Editor que leva direto à aba completa de Publicação
 * (títulos com IA, descrição, thumbs, capa SomVibe e agendamento no calendário).
 * Em montagens avulsas sem cantor vinculado, abre um popover leve para escolher o cantor.
 */
export function EditorPublicationButton({
  editorProjectId,
  musicProjectId,
  routeProductionId,
  channelId,
  onMusicProjectLinked,
  onNavigateExternal,
  onToastError,
}: Props) {
  const api = getAtlasApi()
  const rootRef = useRef<HTMLDivElement>(null)
  const [opening, setOpening] = useState(false)
  const [singers, setSingers] = useState<Channel[] | null>(null)
  const [badge, setBadge] = useState<ScheduleBadge | null>(null)

  const knownMusicProjectId = musicProjectId?.trim() || routeProductionId?.trim() || null

  const refreshBadge = useCallback(async () => {
    if (!knownMusicProjectId) {
      setBadge(null)
      return
    }
    try {
      const proj = await api.projects.get(knownMusicProjectId)
      if (!proj || proj.workspace === 'flow') {
        setBadge(null)
        return
      }
      setBadge({
        scheduledVideoId: proj.scheduledVideoId ?? null,
        scheduledDate: proj.scheduledDate ?? '',
      })
    } catch {
      /* badge é apenas informativo */
    }
  }, [api, knownMusicProjectId])

  useEffect(() => {
    void refreshBadge()
  }, [refreshBadge])

  useEffect(() => {
    if (!knownMusicProjectId) return
    const sync = () => void refreshBadge()
    const offProjects = onProjectsChanged(sync)
    const offVideos = onVideosChanged(sync)
    return () => {
      offProjects()
      offVideos()
    }
  }, [knownMusicProjectId, refreshBadge])

  useEffect(() => {
    if (!singers) return
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setSingers(null)
    }
    const onDown = (event: MouseEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setSingers(null)
    }
    document.addEventListener('keydown', onKey)
    document.addEventListener('mousedown', onDown)
    return () => {
      document.removeEventListener('keydown', onKey)
      document.removeEventListener('mousedown', onDown)
    }
  }, [singers])

  async function openWithChannel(chosenChannelId?: string | null) {
    if (opening) return
    setOpening(true)
    try {
      const target = await resolveEditorPublicationTarget({
        api,
        editorProjectId,
        musicProjectId,
        routeProductionId,
        channelId: chosenChannelId ?? channelId,
      })
      if (target.kind === 'needs_singer') {
        const list = await api.channels.list({ channelType: 'music' })
        setSingers(list.filter((channel) => channel.active !== false))
        return
      }
      setSingers(null)
      if (target.linked) {
        onMusicProjectLinked(target.linked.musicProject, target.linked.editorProject)
        notifyProjectsChanged()
      }
      onNavigateExternal(target.path)
    } catch (error) {
      onToastError(error, 'Não foi possível abrir a aba Publicação.')
    } finally {
      setOpening(false)
    }
  }

  function handleTriggerClick() {
    if (singers) {
      setSingers(null)
      return
    }
    void openWithChannel()
  }

  const compactDate = formatCompactScheduledDate(badge?.scheduledDate)

  return (
    <div ref={rootRef} className="relative">
      <button
        type="button"
        data-testid="editor-open-publication"
        disabled={opening}
        aria-expanded={singers ? true : undefined}
        aria-haspopup={singers ? 'menu' : undefined}
        title={
          compactDate
            ? `Publicação agendada para ${compactDate} — abrir aba Publicação (títulos, descrição, thumb e capa)`
            : 'Abrir aba Publicação para criar títulos, descrição, thumb, capa e agendar'
        }
        onClick={handleTriggerClick}
        className={cn(
          'inline-flex h-8 items-center gap-1.5 rounded-md border px-2.5 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent disabled:opacity-50',
          singers
            ? 'border-accent/60 bg-accent-subtle text-accent'
            : 'border-border-soft bg-elevated text-text hover:border-border hover:bg-hover',
        )}
      >
        {opening ? (
          <Loader2 className="h-3.5 w-3.5 animate-spin text-accent" aria-hidden />
        ) : (
          <CalendarDays
            className={cn(
              'h-3.5 w-3.5',
              singers ? 'text-accent' : badge?.scheduledVideoId ? 'text-success' : 'text-muted',
            )}
            aria-hidden
          />
        )}
        <span className="hidden md:inline">Publicação</span>
        {compactDate ? (
          <span className="hidden rounded bg-bg/70 px-1.5 py-0.5 text-xs leading-none tabular-nums text-success xl:inline">
            {compactDate}
          </span>
        ) : null}
        <ArrowUpRight className="hidden h-3.5 w-3.5 text-muted-2 md:inline" aria-hidden />
      </button>

      {singers ? (
        <div
          role="group"
          aria-label="Qual é o cantor?"
          data-testid="editor-publication-singer-picker"
          className="absolute right-0 top-full z-40 mt-1.5 max-h-80 w-60 overflow-y-auto rounded-xl border border-border bg-card p-1.5 shadow-lg"
        >
          <p className="px-2.5 py-1.5 text-xs font-semibold text-text">
            Escolha o cantor para abrir a Publicação
          </p>
          {singers.length > 0 ? (
            singers.map((singer) => (
              <button
                key={singer.id}
                type="button"
                disabled={opening}
                onClick={() => void openWithChannel(singer.id)}
                className="flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-left text-xs font-medium text-muted transition-colors hover:bg-hover hover:text-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent disabled:opacity-50"
              >
                <span className="truncate">{singer.name}</span>
                <ArrowUpRight className="h-3.5 w-3.5 shrink-0 text-muted-2" aria-hidden />
              </button>
            ))
          ) : (
            <button
              type="button"
              onClick={() => {
                setSingers(null)
                onNavigateExternal('/canais')
              }}
              className="flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-left text-xs font-medium text-muted transition-colors hover:bg-hover hover:text-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
            >
              <span>Cadastrar cantor</span>
              <ArrowUpRight className="h-3.5 w-3.5 shrink-0 text-muted-2" aria-hidden />
            </button>
          )}
        </div>
      ) : null}
    </div>
  )
}
