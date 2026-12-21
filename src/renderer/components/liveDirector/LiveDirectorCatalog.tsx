import { useEffect, useMemo, useRef, useState } from 'react'
import {
  ArrowLeft,
  ArrowRight,
  ArrowUpRight,
  Clapperboard,
  FolderOpen,
  ImageOff,
  Loader2,
  Music2,
  Plus,
  Search,
  Trash2,
  UserRound,
} from 'lucide-react'
import type { Project } from '@shared/types'
import type { LiveDirectorBackgroundTask } from '@shared/liveDirector/contracts'
import type { ProjectCatalogCover, ProjectCatalogCovers } from '@shared/projectCatalogCover'
import { Card } from '../Card'
import { Button } from '../Button'
import { StatusBadge } from '../StatusBadge'
import { CatalogArtistPortrait } from '../ProjectCatalogGroups'
import { matchesCatalogSearch, type ProjectCatalogGroup } from '../../lib/projectCatalogGroups'
import { formatRelativeDate } from '../../lib/utils'
import '../../styles/projectCatalog.css'

export interface LiveDirectorCatalogProps {
  groups: ProjectCatalogGroup[]
  selectedGroupKey: string | null
  loading: boolean
  coversById: ProjectCatalogCovers
  activeTasksByProjectId?: Record<string, LiveDirectorBackgroundTask[]>
  onSelectArtist: (groupKey: string) => void
  onBackToArtists: () => void
  onOpenShow: (project: Project, groupKey: string) => void
  onCreateShow: (channelId: string | null) => void
  onDeleteShow?: (project: Project) => void
  onGoToChannels: () => void
}

function LiveDirectorShowCard({
  project,
  cover,
  activeTasks = [],
  onOpen,
  onDelete,
}: {
  project: Project
  cover?: ProjectCatalogCover | null
  activeTasks?: LiveDirectorBackgroundTask[]
  onOpen: () => void
  onDelete?: () => void
}) {
  const [failedImg, setFailedImg] = useState<string | null>(null)
  const thumbnail = cover?.url ?? (project.scheduledVideoId ? project.scheduledVideoThumbnailDataUrl : null) ?? null
  const trackCount = project.trackCount ?? 0
  const folder = project.projectFolderPath || 'Pasta definida ao subir a música'

  return (
    <Card
      padding="none"
      className="project-catalog-card flex min-w-0 flex-col transition-colors hover:border-border-strong"
    >
      <button
        type="button"
        onClick={onOpen}
        aria-label={`Abrir show ${project.name} no Live Director`}
        className="project-catalog-link flex min-w-0 flex-1 flex-col rounded-t-xl p-4 text-left focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent"
      >
        <div className="project-catalog-heading w-full">
          {thumbnail ? (
            <div className="project-catalog-cover overflow-hidden rounded-lg border border-border-soft bg-cinema-stage">
              {failedImg !== thumbnail ? (
                <img
                  src={thumbnail}
                  alt=""
                  loading="lazy"
                  decoding="async"
                  className="h-full w-full object-contain"
                  onError={() => setFailedImg(thumbnail)}
                />
              ) : (
                <div className="flex h-full w-full items-center justify-center text-muted-2">
                  <ImageOff className="h-5 w-5" aria-hidden="true" />
                </div>
              )}
            </div>
          ) : (
            <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-accent/25 bg-accent-subtle text-accent">
              <Clapperboard className="h-5 w-5" aria-hidden="true" />
            </div>
          )}

          <div className="min-w-0 flex-1">
            <h3
              title={project.name}
              className="project-catalog-title line-clamp-2 break-words font-display text-base leading-tight font-semibold text-text"
            >
              {project.name}
            </h3>
            {project.description?.trim() && (
              <p title={project.description} className="mt-1 truncate text-xs leading-relaxed text-muted-2">
                {project.description}
              </p>
            )}
          </div>
          <ArrowUpRight className="project-catalog-arrow h-4 w-4 shrink-0 text-muted-2" aria-hidden="true" />
        </div>

        <div className="project-catalog-meta text-xs text-muted">
          <StatusBadge status="rascunho" label="Live Director" />
          {activeTasks.length > 0 && (
            <span
              title={activeTasks.map((t) => t.label).join(' · ')}
              className="inline-flex shrink-0 items-center gap-1.5 rounded-full bg-accent/15 px-2.5 py-0.5 text-xs font-medium text-accent"
            >
              <Loader2 className="h-3 w-3 shrink-0 animate-spin" aria-hidden="true" />
              <span>Em andamento</span>
            </span>
          )}
          <span className="inline-flex shrink-0 items-center gap-1.5 tabular-nums">
            <Music2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            {trackCount} {trackCount === 1 ? 'faixa' : 'faixas'}
          </span>
        </div>

        <div className="mt-2.5 flex w-full min-w-0 items-center gap-1.5 text-xs text-muted-2">
          <FolderOpen className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span title={folder} className="min-w-0 truncate">
            {folder}
          </span>
        </div>
      </button>

      <div className="project-catalog-footer border-t border-border-soft px-4 py-2">
        <time
          dateTime={project.updatedAt}
          title={`Atualizado em ${new Date(project.updatedAt).toLocaleString('pt-BR')}`}
          className="min-w-0 text-xs text-muted-2"
        >
          {formatRelativeDate(project.updatedAt)}
        </time>
        <div className="ml-auto flex items-center gap-2">
          {onDelete && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation()
                onDelete()
              }}
              aria-label={`Excluir show ${project.name}`}
              title="Excluir show (mantém a pasta e a música original)"
              className="inline-flex h-7 w-7 items-center justify-center rounded-lg text-muted-2 transition-colors hover:bg-danger/12 hover:text-danger focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-danger/60"
            >
              <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          )}
          <span className="text-xs font-medium text-muted">Abrir mesa →</span>
        </div>
      </div>
    </Card>
  )
}

/**
 * Hub de Cantores e Shows do Live Director — espelha exatamente a organização
 * visual da tela Projetos (1º escolha o cantor → 2º abra ou crie o show daquele cantor).
 */
export function LiveDirectorCatalog({
  groups,
  selectedGroupKey,
  loading,
  coversById,
  activeTasksByProjectId = {},
  onSelectArtist,
  onBackToArtists,
  onOpenShow,
  onCreateShow,
  onDeleteShow,
  onGoToChannels,
}: LiveDirectorCatalogProps) {
  const scope = selectedGroupKey ?? ''
  const [search, setSearch] = useState({ scope: '', value: '' })
  const titleRef = useRef<HTMLHeadingElement>(null)
  const query = search.scope === scope ? search.value : ''

  const selected = useMemo(
    () => (selectedGroupKey !== null ? groups.find((g) => g.key === selectedGroupKey) : undefined),
    [groups, selectedGroupKey],
  )

  const visibleArtists = useMemo(
    () => groups.filter((group) => matchesCatalogSearch(query, group.name)),
    [groups, query],
  )

  const visibleShows = useMemo(
    () =>
      selected?.projects.filter((project) =>
        matchesCatalogSearch(
          query,
          project.name,
          project.scheduledVideoTitle,
          project.description,
          project.scheduledVideoDescription,
        ),
      ) ?? [],
    [selected, query],
  )

  useEffect(() => {
    if (!loading) titleRef.current?.focus({ preventScroll: true })
  }, [selectedGroupKey, loading])

  const searchField = (
    <div className="catalog-search relative">
      <Search
        className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-2"
        aria-hidden="true"
      />
      <input
        value={query}
        aria-label={selected ? 'Buscar shows' : 'Buscar cantor'}
        onChange={(event) => setSearch({ scope, value: event.target.value })}
        placeholder={selected ? 'Buscar shows...' : 'Buscar cantor...'}
        className="h-10 w-full rounded-xl border border-border bg-input pl-10 pr-3 text-sm text-text placeholder:text-muted-2 focus:border-accent/55 focus:outline-none"
      />
    </div>
  )

  return (
    <div className={selected ? 'artist-catalog-workspace artist-catalog-projects w-full min-w-0' : 'artist-catalog-workspace w-full min-w-0'}>
      {selectedGroupKey !== null && (
        <button type="button" onClick={onBackToArtists} className="catalog-back-link">
          <ArrowLeft className="h-4 w-4" aria-hidden="true" /> Todos os cantores
        </button>
      )}

      {loading ? (
        <p role="status" className="py-10 text-sm text-muted">
          Carregando cantores…
        </p>
      ) : selectedGroupKey !== null && !selected ? (
        <Card className="space-y-2">
          <h1 ref={titleRef} tabIndex={-1} className="font-display text-xl text-text">
            Cantor não encontrado
          </h1>
          <p className="text-sm text-muted">Volte à galeria para selecionar outro cantor.</p>
        </Card>
      ) : selected ? (
        <>
          <header className="catalog-singer-header">
            <CatalogArtistPortrait group={selected} compact />
            <div className="catalog-singer-title">
              <h1 ref={titleRef} tabIndex={-1} title={selected.name}>
                {selected.name}
              </h1>
              <p>
                {selected.projects.length} {selected.projects.length === 1 ? 'show' : 'shows'} no Live Director
              </p>
            </div>
          </header>

          <div className="catalog-project-toolbar">
            {searchField}
            <Button icon={<Plus className="h-4 w-4" />} onClick={() => onCreateShow(selected.channelId)}>
              Novo show
            </Button>
          </div>

          {visibleShows.length > 0 ? (
            <div className="project-catalog-grid" aria-label={`Shows de ${selected.name}`}>
              {visibleShows.map((project) => (
                <LiveDirectorShowCard
                  key={project.id}
                  project={project}
                  cover={coversById[project.id]}
                  activeTasks={activeTasksByProjectId[project.id]}
                  onOpen={() => onOpenShow(project, selected.key)}
                  onDelete={onDeleteShow ? () => onDeleteShow(project) : undefined}
                />
              ))}
            </div>
          ) : (
            <Card className="flex flex-col items-center gap-3 py-12 text-center">
              <Music2 className="h-8 w-8 text-muted-2" aria-hidden="true" />
              <p className="text-sm font-medium text-text">
                {query.trim() ? 'Nenhum show encontrado' : `Nenhum show criado para ${selected.name} ainda`}
              </p>
              {!query.trim() && (
                <Button icon={<Plus className="h-4 w-4" />} onClick={() => onCreateShow(selected.channelId)}>
                  Criar primeiro show
                </Button>
              )}
            </Card>
          )}
        </>
      ) : (
        <>
          <header className="catalog-gallery-header">
            <div className="min-w-0">
              <h1 ref={titleRef} tabIndex={-1}>
                Live Director
              </h1>
              <p>Selecione um cantor para abrir ou criar seus shows ao vivo.</p>
            </div>
            <div className="flex flex-wrap items-center gap-2.5">
              {searchField}
              <Button icon={<Plus className="h-4 w-4" />} onClick={() => onCreateShow(null)}>
                Novo show
              </Button>
            </div>
          </header>

          {visibleArtists.length > 0 ? (
            <div className="catalog-artist-grid" aria-label="Cantores do Live Director">
              {visibleArtists.map((group) => {
                const count = group.projects.length
                return (
                  <button
                    key={group.key}
                    type="button"
                    onClick={() => onSelectArtist(group.key)}
                    className="catalog-artist-card text-left"
                    data-channel-key={group.key}
                    aria-label={`Abrir shows de ${group.name} — ${count} ${count === 1 ? 'show' : 'shows'}`}
                  >
                    <CatalogArtistPortrait group={group} />
                    <div className="catalog-artist-info">
                      <div className="catalog-artist-text">
                        <h2 title={group.name}>{group.name}</h2>
                        <p>
                          {count} {count === 1 ? 'show' : 'shows'}
                        </p>
                      </div>
                      <ArrowRight className="catalog-artist-arrow" aria-hidden="true" />
                    </div>
                  </button>
                )
              })}
            </div>
          ) : (
            <Card className="flex flex-col items-center gap-3 py-12 text-center">
              <UserRound className="h-8 w-8 text-muted-2" aria-hidden="true" />
              <p className="text-sm font-medium text-text">
                {query.trim() ? 'Nenhum cantor encontrado' : 'Nenhum cantor cadastrado'}
              </p>
              {!query.trim() && (
                <Button variant="secondary" onClick={onGoToChannels}>
                  Cadastrar cantor
                </Button>
              )}
            </Card>
          )}
        </>
      )}
    </div>
  )
}
