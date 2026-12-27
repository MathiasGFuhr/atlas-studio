import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { ArrowLeft, Music2, Plus, Search, UserRound } from 'lucide-react'
import type { Channel, Project, ProjectType } from '@shared/types'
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
import { onVideosChanged } from '../lib/videoEvents'
import { useToast } from '../components/Toast'
import { projectPath } from '../lib/environments'
import { pendingInboxProjectIds } from '@shared/musicInbox'
import { useMusicInbox } from '../hooks/useMusicInbox'
import { CatalogViewSwitch } from '../components/musicInbox/CatalogViewSwitch'
import { groupProjectCatalog, matchesCatalogSearch, projectCatalogPath } from '../lib/projectCatalogGroups'

/** The catalogue opens as an artist gallery, never as a mixed list of projects. */
export function ProjectsPage({ projectType }: { projectType: ProjectType }) {
  const api = getAtlasApi()
  const navigate = useNavigate()
  const [params] = useSearchParams()
  const { push, pushError } = useToast()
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
  const loadSeq = useRef(0)
  const titleRef = useRef<HTMLHeadingElement>(null)

  const load = useCallback(async () => {
    const seq = ++loadSeq.current
    try {
      const [projectList, channelList] = await Promise.all([
        api.projects.list({ projectType }),
        api.channels.list({ channelType: projectType }),
      ])
      if (seq !== loadSeq.current) return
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

  // Projeto a fazer só sobe para cá depois de pronto.
  const { snapshot: inbox, loading: inboxLoading } = useMusicInbox()
  const pendingIds = useMemo(() => pendingInboxProjectIds(inbox.items), [inbox.items])
  const groups = useMemo(() => groupProjectCatalog(projects.filter(project => !pendingIds.has(project.id)), channels), [projects, channels, pendingIds])
  const selected = selectedKey !== null ? groups.find(group => group.key === selectedKey) : undefined
  const selectedProjects = selected?.projects
  const visibleArtists = useMemo(() => groups.filter(group => matchesCatalogSearch(query, group.name)), [groups, query])
  const visibleProjects = selected?.projects.filter(project =>
    matchesCatalogSearch(query, project.name, project.scheduledVideoTitle, project.description, project.scheduledVideoDescription),
  ) ?? []
  const canCreate = selected && (selected.channelId === null || channels.some(channel => channel.id === selected.channelId))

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

  function openCreate() {
    if (!selected || !canCreate) return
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

        {selectedKey === null && <CatalogViewSwitch pending={inbox.items.filter(item => item.status === 'todo').length} />}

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
              {canCreate && <Button icon={<Plus className="h-4 w-4" />} onClick={openCreate}>Novo projeto</Button>}
            </div>

            {visibleProjects.length ? (
              <div className="project-catalog-grid" aria-label={`Projetos de ${selected.name}`}>
                {visibleProjects.map(project => <ProjectCatalogCard key={project.id} project={project} showChannel={false} cover={coverResults.scope === scope ? coverResults.byId[project.id] : undefined} activity={activityResults.scope === scope ? activityResults.byId[project.id] : undefined} />)}
              </div>
            ) : (
              <Card className="flex flex-col items-center gap-3 py-12 text-center">
                <Music2 className="h-8 w-8 text-muted-2" aria-hidden="true" />
                <p className="text-sm font-medium text-text">{query.trim() ? 'Nenhum projeto encontrado' : 'Nenhum projeto ainda'}</p>
                {!query.trim() && canCreate && <Button icon={<Plus className="h-4 w-4" />} onClick={openCreate}>Criar primeiro projeto</Button>}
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
              <ProjectCatalogGroups groups={visibleArtists} />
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
