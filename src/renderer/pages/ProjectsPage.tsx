import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { ArrowLeft, Disc3, FolderOpen, Music2, Plus, Search, UserRound } from 'lucide-react'
import { isCompilationFocusChannel } from '@shared/compilations'
import type { Channel, Project, ProjectRemovalItem, ProjectType } from '@shared/types'
import type { ProjectCatalogCovers } from '@shared/projectCatalogCover'
import type { ProjectCatalogActivities } from '@shared/projectCatalogActivity'
import { PageShell } from '../components/PageShell'
import { Card } from '../components/Card'
import { Button } from '../components/Button'
import { CatalogArtistPortrait, ProjectCatalogGroups } from '../components/ProjectCatalogGroups'
import { ProjectCatalogCard } from '../components/ProjectCatalogCard'
import { EMPTY_PROJECT_FORM, ProjectEditorModal, type ProjectFormValues } from '../components/ProjectEditorModal'
import { getAtlasApi } from '../lib/api'
import { notifyProjectsChanged, onProjectsChanged } from '../lib/projectEvents'
import { notifyVideosChanged, onVideosChanged } from '../lib/videoEvents'
import { markProjectPublished } from '../lib/markProjectPublished'
import { useToast } from '../components/Toast'
import { projectPath } from '../lib/environments'
import { parseDateKey } from '@shared/channelVideos'
import { doneProjectSortRank, isProjectVideoDone, splitSingerProjects, type ClipStates } from '@shared/projectClipState'
import { clipStepRank } from '@shared/projectClipStep'
import { useConfirm } from '../hooks/useConfirm'
import { useMusicInbox } from '../hooks/useMusicInbox'
import { NewSongs } from '../components/musicInbox/NewSongs'
import { ClipChoice } from '../components/ClipChoice'
import { Modal } from '../components/Modal'
import { useOptionalOwnerStationAccess } from '../hooks/useOwnerStationAccess'
import { groupProjectCatalog, matchesCatalogSearch, projectCatalogPath } from '../lib/projectCatalogGroups'

/** The catalogue opens as an artist gallery, never as a mixed list of projects. */
export function ProjectsPage({ projectType }: { projectType: ProjectType }) {
  const api = getAtlasApi()
  const navigate = useNavigate()
  const [params] = useSearchParams()
  const { push, pushError } = useToast()
  const { ask, dialog: confirmDialog } = useConfirm()
  const selectedKey = params.get('cantor')
  const scope = selectedKey ?? ''
  const [projects, setProjects] = useState<Project[]>([])
  const [channels, setChannels] = useState<Channel[]>([])
  const [loading, setLoading] = useState(true)
  const [loadFailed, setLoadFailed] = useState(false)
  const [search, setSearch] = useState({ scope: '', value: '' })
  const [createScope, setCreateScope] = useState<string | null>(null)
  const [form, setForm] = useState<ProjectFormValues>(EMPTY_PROJECT_FORM)
  const [saving, setSaving] = useState(false)
  const [coverResults, setCoverResults] = useState<{ scope: string; byId: ProjectCatalogCovers }>({ scope: '', byId: {} })
  const [activityResults, setActivityResults] = useState<{ scope: string; byId: ProjectCatalogActivities }>({ scope: '', byId: {} })
  const query = search.scope === scope ? search.value : ''
  const [clipStates, setClipStates] = useState<ClipStates>({})
  const [clipFor, setClipFor] = useState<{ id: string; channelId: string; name: string } | null>(null)
  const [importing, setImporting] = useState(false)
  const [markingPublishedId, setMarkingPublishedId] = useState<string | null>(null)
  const { allowed: canUseLiveDirector } = useOptionalOwnerStationAccess()
  const loadSeq = useRef(0)
  const titleRef = useRef<HTMLHeadingElement>(null)

  const load = useCallback(async () => {
    const seq = ++loadSeq.current
    try {
      const [projectList, channelList, states] = await Promise.all([
        api.projects.list({ projectType }),
        api.channels.list({ channelType: projectType }),
        // Sem esta leitura o catálogo continua valendo; só a separação em listas fica incompleta.
        Promise.resolve(api.projects.clipStates?.()).catch(() => undefined),
      ])
      if (seq !== loadSeq.current) return
      setClipStates(states ?? {})
      setProjects(projectList)
      setChannels(channelList)
      setLoadFailed(false)
    } catch (error) {
      if (seq !== loadSeq.current) return
      setLoadFailed(true)
      pushError(error, 'Não foi possível carregar os projetos.')
    } finally {
      if (seq === loadSeq.current) setLoading(false)
    }
  }, [api, projectType, pushError])

  useEffect(() => {
    setLoading(true)
    void load()
    const stopProjects = onProjectsChanged(() => void load())
    const stopVideos = onVideosChanged(() => void load())
    return () => {
      ++loadSeq.current
      stopProjects()
      stopVideos()
    }
  }, [load])

  async function askRemove(project: Project) {
    let details: ProjectRemovalItem[]
    try {
      details = await api.projects.removalItems(project.id)
    } catch (error) {
      pushError(error, 'Não foi possível conferir o que sai junto com o projeto.')
      return
    }
    const published = Boolean(project.scheduledVideoId)
    const day = project.scheduledDate ? parseDateKey(project.scheduledDate)?.toLocaleDateString('pt-BR') : null
    ask({
      title: 'Excluir projeto?',
      message: published
        ? `“${project.name}” sai do Atlas, junto com a publicação${day ? ` de ${day}` : ''} no calendário e tudo o que foi feito a partir dele. Os arquivos da pasta e o vídeo no YouTube não são apagados.`
        : `“${project.name}” sai do Atlas com tudo o que foi feito a partir dele. Os arquivos da pasta não são apagados.`,
      details,
      confirmLabel: published ? 'Excluir projeto e publicação' : 'Excluir projeto',
      tone: 'danger',
      onConfirm: async () => {
        try {
          await api.projects.remove(project.id, { alsoRemovePublication: published })
          push(published ? 'Projeto e publicação removidos.' : 'Projeto removido.', 'success')
          notifyProjectsChanged()
        } catch (error) {
          pushError(error, 'Não foi possível excluir o projeto.')
        }
      },
    })
  }

  function askMarkPublished(project: Project) {
    if (markingPublishedId) return
    const alreadyLinked = Boolean(project.scheduledVideoId)
    ask({
      title: 'Marcar como publicado',
      message: alreadyLinked
        ? `“${project.name}” passa para Publicado no calendário do canal.`
        : `“${project.name}” será registrado como publicado hoje no calendário do canal.`,
      confirmLabel: 'Marcar como publicado',
      onConfirm: async () => {
        setMarkingPublishedId(project.id)
        try {
          await markProjectPublished(api, project.id, () => {
            notifyVideosChanged()
            notifyProjectsChanged()
          })
          push(`“${project.name}” marcado como publicado.`, 'success')
        } catch (error) {
          pushError(error, 'Não foi possível marcar o projeto como publicado.')
        } finally {
          setMarkingPublishedId(null)
        }
      },
    })
  }

  const { snapshot: inbox, loading: inboxLoading, apply: applyInbox } = useMusicInbox()
  const channelIds = useMemo(() => new Set(channels.map(channel => channel.id)), [channels])
  const groups = useMemo(() => groupProjectCatalog(projects, channels), [projects, channels])
  const selected = selectedKey !== null ? groups.find(group => group.key === selectedKey) : undefined
  const selectedProjects = selected?.projects
  const visibleArtists = useMemo(() => groups.filter(group => matchesCatalogSearch(query, group.name)), [groups, query])
  const visibleProjects = selected?.projects.filter(project =>
    matchesCatalogSearch(query, project.name, project.scheduledVideoTitle, project.description, project.scheduledVideoDescription),
  ) ?? []
  // Projeto de música nasce sempre dentro de um cantor: sem ele não há calendário.
  const canCreate = selected && (projectType === 'music'
    ? channels.some(channel => channel.id === selected.channelId)
    : selected.channelId === null || channels.some(channel => channel.id === selected.channelId))
  const lists = splitSingerProjects(visibleProjects, inbox.items, clipStates)
  lists.inProgress.sort((a, b) => clipStepRank(clipStates[a.id]?.step) - clipStepRank(clipStates[b.id]?.step))
  const sameNames = useMemo(() => {
    const seen = new Map<string, number>()
    const key = (name: string) => name.trim().toLocaleLowerCase('pt-BR')
    for (const project of selectedProjects ?? []) seen.set(key(project.name), (seen.get(key(project.name)) ?? 0) + 1)
    return new Set((selectedProjects ?? []).filter(project => seen.get(key(project.name))! > 1).map(project => project.id))
  }, [selectedProjects])
  lists.scheduled.sort((a, b) => (a.scheduledDate ?? '').localeCompare(b.scheduledDate ?? ''))
  lists.done.sort((a, b) => doneProjectSortRank(a) - doneProjectSortRank(b))
  const newSongs = lists.fresh.flatMap(project => inbox.items.filter(item => item.projectId === project.id))
  const inboxFolder = inbox.folders.find(folder => folder.channelId === selected?.channelId)?.inboxPath
  const newByGroup = useMemo(() => {
    const counts = new Map<string, number>()
    const fresh = new Set(splitSingerProjects(projects, inbox.items, clipStates).fresh.map(project => project.id))
    for (const group of groups) counts.set(group.key, group.projects.filter(project => fresh.has(project.id)).length)
    return counts
  }, [groups, projects, inbox.items, clipStates])

  // Covers are requested only for the currently selected singer, in small batches.
  // Refresh on focus / periodic local discovery; navigation invalidates late responses.
  useEffect(() => {
    if (!selectedProjects?.length || typeof api.projects.catalogCovers !== 'function') return
    let cancelled = false
    let inFlight = false
    const ids = selectedProjects.map(project => project.id)
    async function refresh() {
      if (cancelled || inFlight) return
      inFlight = true
      try {
        // A etapa de cada clipe anda sozinha enquanto a tela está aberta.
        const states = await Promise.resolve(api.projects.clipStates?.()).catch(() => undefined)
        if (states && !cancelled) setClipStates(states)
        for (let i = 0; i < ids.length; i += 12) {
          if (cancelled) break
          const covers = await api.projects.catalogCovers(ids.slice(i, i + 12))
          if (cancelled) break
          setCoverResults(previous => {
            const sameScope = previous.scope === scope
            if (sameScope && Object.entries(covers).every(([id,cover]) => {
              const old = previous.byId[id]
              return old === cover || (old && cover && old.kind === cover.kind && old.url === cover.url)
            })) return previous
            return { scope, byId: { ...(sameScope ? previous.byId : {}), ...covers } }
          })
        }
      } catch { /* a missing preview must never block navigation or editing */ }
      finally { inFlight = false }
    }
    const onFocus = () => { void refresh() }
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') void refresh()
    }, 20000)
    window.addEventListener('focus', onFocus)
    void refresh()
    return () => {
      cancelled = true
      window.clearInterval(timer)
      window.removeEventListener('focus', onFocus)
    }
  }, [api, scope, selectedProjects])

  // A single lightweight IPC read covers every active local queue. No per-card lookups or provider polling.
  useEffect(() => {
    if (!selectedProjects?.length || typeof api.projects.catalogActivity !== 'function') return
    let cancelled = false
    let inFlight = false
    async function refresh() {
      if (cancelled || inFlight) return
      inFlight = true
      try {
        const byId = await api.projects.catalogActivity()
        if (!cancelled) setActivityResults(previous =>
          previous.scope === scope && JSON.stringify(previous.byId) === JSON.stringify(byId) ? previous : { scope, byId })
      } catch {
        // Do not show stale "generating" indicators after an unsuccessful read.
        if (!cancelled) setActivityResults({ scope, byId: {} })
      } finally { inFlight = false }
    }
    const onFocus = () => { void refresh() }
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') void refresh()
    }, 3000)
    const onVisibility = () => { if (document.visibilityState === 'visible') void refresh() }
    document.addEventListener('visibilitychange', onVisibility)
    window.addEventListener('focus', onFocus)
    void refresh()
    return () => {
      cancelled = true
      window.clearInterval(timer)
      document.removeEventListener('visibilitychange', onVisibility)
      window.removeEventListener('focus', onFocus)
    }
  }, [api, scope, selectedProjects])

  // A selection is in the URL: browser back/forward and reloading do not mix artists.
  // Remount the scroll area for a new scope and move keyboard focus to its title.
  useEffect(() => {
    if (!loading) titleRef.current?.focus({ preventScroll: true })
  }, [selectedKey, loading])

  useEffect(() => { setCreateScope(null) }, [scope])

  /** Em música, novo projeto é só importar o arquivo: o nome dele vira o nome do projeto. */
  async function importSong(channelId: string) {
    if (importing) return
    setImporting(true)
    try {
      const track = await api.music.import(null, channelId)
      if (!track?.projectId) return
      notifyProjectsChanged()
      if (canUseLiveDirector) setClipFor({ id: track.projectId, channelId, name: track.name })
      else navigate(projectPath(projectType, track.projectId))
    } catch (error) {
      pushError(error, 'Não foi possível importar a música.')
    } finally {
      setImporting(false)
    }
  }

  function openFolder(channelId: string) {
    void api.musicInbox.openFolder(channelId)
      .then(opened => { if (!opened) push('Não foi possível abrir a pasta.', 'error') })
      .catch(error => pushError(error, 'Não foi possível abrir a pasta.'))
  }

  function openCreate() {
    if (!selected || !canCreate) return
    if (projectType === 'music') { void importSong(selected.channelId!); return }
    setForm({ ...EMPTY_PROJECT_FORM, channelId: selected.channelId || '' })
    setCreateScope(scope)
  }

  function closeModal() {
    if (saving) return
    setCreateScope(null)
    setForm(EMPTY_PROJECT_FORM)
  }

  async function saveProject() {
    if (!form.name.trim()) {
      push('Informe o nome do projeto.', 'error')
      return
    }
    if (saving || createScope !== scope) return
    setSaving(true)
    try {
      const project = await api.projects.create({
        name: form.name.trim(),
        description: form.description.trim(),
        projectType,
        channelId: form.channelId || null,
      })
      setCreateScope(null)
      setForm(EMPTY_PROJECT_FORM)
      notifyProjectsChanged()
      navigate(projectPath(projectType, project.id))
    } catch (error) {
      pushError(error, 'Falha ao salvar projeto')
    } finally {
      setSaving(false)
    }
  }

  const searchField = (
    <div className="catalog-search relative">
      <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-2" aria-hidden="true" />
      <input
        value={query}
        aria-label={selected ? 'Buscar projetos' : 'Buscar cantor'}
        onChange={event => setSearch({ scope, value: event.target.value })}
        placeholder={selected ? 'Buscar projetos...' : 'Buscar cantor...'}
        className="h-10 w-full rounded-xl border border-border bg-input pl-10 pr-3 text-sm text-text placeholder:text-muted-2 focus:border-accent/55 focus:outline-none"
      />
    </div>
  )

  return (
    <PageShell key={scope || 'artists'}>
      <div className={selected ? "artist-catalog-workspace artist-catalog-projects" : "artist-catalog-workspace"}>
        {selectedKey !== null && (
          <Link to={projectCatalogPath()} className="catalog-back-link">
            <ArrowLeft className="h-4 w-4" aria-hidden="true" /> Todos os cantores
          </Link>
        )}

        {loading || inboxLoading ? (
          <p role="status" className="py-10 text-sm text-muted">Carregando cantores...</p>
        ) : loadFailed && !groups.length ? (
          <Card className="space-y-3 text-sm">
            <p>Não foi possível carregar o catálogo.</p>
            <Button onClick={() => { setLoading(true); void load() }}>Tentar novamente</Button>
          </Card>
        ) : selectedKey !== null && !selected ? (
          <Card className="space-y-2">
            <h1 ref={titleRef} tabIndex={-1} className="font-display text-xl text-text">Cantor não encontrado</h1>
            <p className="text-sm text-muted">Volte à galeria para selecionar outro cantor.</p>
          </Card>
        ) : selected ? (
          <>
            <header className="catalog-singer-header">
              <CatalogArtistPortrait group={selected} compact />
              <div className="catalog-singer-title">
                <h1 ref={titleRef} tabIndex={-1} title={selected.name}>{selected.name}</h1>
                <p>{selected.projects.length} {selected.projects.length === 1 ? 'projeto' : 'projetos'}</p>
              </div>
            </header>
            <div data-tour="page-actions" className="catalog-project-toolbar">
              {searchField}
              {canUseLiveDirector && selected.channelId && isCompilationFocusChannel(selected.name) && (
                <Button
                  variant="secondary"
                  icon={<Disc3 className="h-4 w-4" />}
                  onClick={() => navigate(`/coletaneas?canal=${encodeURIComponent(selected.channelId!)}`)}
                >
                  Coletâneas
                </Button>
              )}
              {inboxFolder && <Button variant="secondary" icon={<FolderOpen className="h-4 w-4" />} onClick={() => openFolder(selected.channelId!)}>Abrir pasta</Button>}
              {canCreate && <Button icon={<Plus className="h-4 w-4" />} disabled={importing} onClick={openCreate}>{importing ? 'Importando...' : 'Novo projeto'}</Button>}
            </div>
            {inbox.errors.length > 0 && (
              <div role="alert" className="mb-4 rounded-xl border border-danger/40 bg-danger-subtle px-4 py-3 text-sm text-text">
                <p className="font-medium">Precisa da sua atenção na pasta do cantor:</p>
                <ul className="mt-1 break-words text-muted">{inbox.errors.map(message => <li key={message}>{message}</li>)}</ul>
              </div>
            )}

            {visibleProjects.length ? (
              <>
                {newSongs.length > 0 && (
                  <section aria-labelledby="musicas-novas">
                    <h2 id="musicas-novas" className="mb-2 font-display text-base font-semibold text-text">Músicas novas <span className="tabular-nums text-muted">{newSongs.length}</span></h2>
                    <NewSongs items={newSongs} canMakeClip onChange={applyInbox} />
                  </section>
                )}
                {([['em-andamento', 'Em andamento', lists.inProgress], ['agendados', 'Agendados', lists.scheduled], ['prontos', 'Prontos', lists.done]] as const).map(([id, title, list]) => list.length > 0 && (
                  <section key={id} aria-labelledby={id} className="mb-6">
                    <h2 id={id} className="mb-2 font-display text-base font-semibold text-text">{title} <span className="tabular-nums text-muted">{list.length}</span></h2>
                    <div className="project-catalog-grid" aria-label={`${title} de ${selected.name}`}>
                      {list.map(project => {
                        const canPublish = Boolean(project.scheduledVideoId || (project.channelId && channelIds.has(project.channelId)))
                        return (
                          <ProjectCatalogCard
                            key={project.id}
                            project={project}
                            onDelete={askRemove}
                            onMarkPublished={canPublish ? askMarkPublished : undefined}
                            markingPublished={markingPublishedId === project.id}
                            done={id === 'prontos' || isProjectVideoDone(project, inbox.items, clipStates)}
                            showChannel={false}
                            step={clipStates[project.id]?.step}
                            liveShow={clipStates[project.id]?.liveShow}
                            publication={clipStates[project.id]?.publication}
                            sameName={sameNames.has(project.id)}
                            cover={coverResults.scope === scope ? coverResults.byId[project.id] : undefined}
                            activity={activityResults.scope === scope ? activityResults.byId[project.id] : undefined}
                          />
                        )
                      })}
                    </div>
                  </section>
                ))}
              </>
            ) : (
              <Card className="flex flex-col items-center gap-3 py-12 text-center">
                <Music2 className="h-8 w-8 text-muted-2" aria-hidden="true" />
                <p className="text-sm font-medium text-text">{query.trim() ? 'Nenhum projeto encontrado' : 'Nenhum projeto ainda'}</p>
                {!query.trim() && canCreate && <Button icon={<Plus className="h-4 w-4" />} disabled={importing} onClick={openCreate}>Criar primeiro projeto</Button>}
              </Card>
            )}
          </>
        ) : (
          <>
            <header data-tour="page-actions" className="catalog-gallery-header">
              <div className="min-w-0">
                <h1 ref={titleRef} tabIndex={-1}>Projetos</h1>
                <p>Selecione um cantor para abrir seus projetos.</p>
              </div>
              {searchField}
            </header>
            {visibleArtists.length ? (
              <ProjectCatalogGroups groups={visibleArtists} newSongs={newByGroup} />
            ) : (
              <Card className="flex flex-col items-center gap-3 py-12 text-center">
                <UserRound className="h-8 w-8 text-muted-2" aria-hidden="true" />
                <p className="text-sm font-medium text-text">{query.trim() ? 'Nenhum cantor encontrado' : 'Nenhum cantor cadastrado'}</p>
                {!query.trim() && <Button variant="secondary" onClick={() => navigate('/canais')}>Cadastrar cantor</Button>}
              </Card>
            )}
          </>
        )}
      </div>

      {confirmDialog}

      <Modal open={Boolean(clipFor)} onClose={() => setClipFor(null)} title="Como fazer o clipe?">
        {clipFor && <div className="space-y-4">
          <p className="text-sm text-muted">{clipFor.name}</p>
          <ClipChoice project={clipFor} onChoose={() => setClipFor(null)} />
        </div>}
      </Modal>

      <ProjectEditorModal
        open={createScope === scope}
        projectType={projectType}
        channels={channels}
        editing={null}
        form={form}
        saving={saving}
        onChange={patch => setForm(previous => ({ ...previous, ...patch }))}
        onClose={closeModal}
        onSubmit={() => void saveProject()}
      />
    </PageShell>
  )
}
