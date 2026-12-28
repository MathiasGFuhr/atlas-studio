import { useState } from 'react'
import { ArrowUpRight, FolderOpen, Music2 } from 'lucide-react'
import { Link } from 'react-router-dom'
import type { HomeRecentProject } from '../../lib/homeRecentProjects'
import { formatRelativeDate } from '../../lib/utils'
import { AtlasButton } from '../atlas'

function ProjectCover({ project }: { project: HomeRecentProject }) {
  const [failed, setFailed] = useState(false)
  return (
    <div className="relative flex aspect-video items-center justify-center overflow-hidden bg-elevated">
      {project.cover && !failed ? (
        <img src={project.cover} alt="" loading="lazy" onError={() => setFailed(true)} className="h-full w-full object-cover" />
      ) : (
        <Music2 aria-hidden className="h-9 w-9 text-muted-2" strokeWidth={1.3} />
      )}
    </div>
  )
}

export function HomeRecentProjects({
  projects,
  loading,
  failed,
  onRetry,
  onNewMusic,
}: {
  projects: HomeRecentProject[]
  loading: boolean
  failed: boolean
  onRetry: () => void
  onNewMusic: () => void
}) {
  const [limit, setLimit] = useState(3)
  const visible = projects.slice(0, limit)
  return (
    <section className="@container min-w-0" aria-labelledby="home-projects-heading">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
        <h2 id="home-projects-heading" className="text-lg font-semibold tracking-[-0.02em]">Projetos recentes</h2>
      </div>
      {failed ? (
        <div role="status" className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border-soft bg-card px-3 py-2.5 text-sm text-muted">
          <span>Não foi possível carregar todos os projetos.</span>
          <AtlasButton size="sm" onClick={onRetry}>Tentar novamente</AtlasButton>
        </div>
      ) : null}
      {loading && !projects.length ? (
        <div role="status" className="rounded-xl border border-border-soft bg-card px-4 py-12 text-center text-sm text-muted">Carregando projetos…</div>
      ) : visible.length ? (
        <>
          <div className="grid grid-cols-1 gap-3 @min-[420px]:grid-cols-2 @min-[650px]:grid-cols-3">
            {visible.map((project) => (
              <Link
                key={project.id}
                to={project.href}
                className="group flex min-w-0 flex-col overflow-hidden rounded-xl border border-border-soft bg-card text-left transition-colors hover:border-border-strong focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
              >
                <ProjectCover key={project.cover ?? 'empty'} project={project} />
                <div className="flex flex-1 flex-col gap-1.5 p-3">
                  <div className="flex items-center justify-between gap-2">
                    <span className="flex items-center gap-1.5 text-xs font-medium text-muted">
                      <Music2 aria-hidden className="h-3.5 w-3.5" />
                      Música
                    </span>
                    <ArrowUpRight aria-hidden className="h-4 w-4 shrink-0 text-muted group-hover:text-accent" />
                  </div>
                  <h3 className="truncate text-sm font-semibold text-text" title={project.name}>{project.name}</h3>
                  {project.channel ? <p className="truncate text-xs text-muted" title={project.channel}>{project.channel}</p> : null}
                  <p className="mt-auto pt-0.5 text-xs text-muted">{project.detail} · {formatRelativeDate(project.updatedAt)}</p>
                </div>
              </Link>
            ))}
          </div>
          <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-2">
            {projects.length > limit ? (
              <AtlasButton size="sm" variant="secondary" onClick={() => setLimit((current) => current + 3)}>Mostrar mais projetos</AtlasButton>
            ) : null}
            <Link className="text-xs font-medium text-muted hover:text-text hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent" to="/musica">Todos os projetos musicais <ArrowUpRight aria-hidden className="inline h-3.5 w-3.5" /></Link>
          </div>
        </>
      ) : (
        <div className="flex min-h-[150px] flex-col items-center justify-center gap-3 rounded-xl border border-border-soft bg-card p-5 text-center">
          <FolderOpen aria-hidden className="h-6 w-6 text-muted" />
          <p className="text-sm text-muted">{failed ? 'Os projetos não estão disponíveis no momento.' : 'Nenhum projeto ainda.'}</p>
          <div className="flex flex-wrap justify-center gap-2">
            <AtlasButton variant="secondary" size="sm" className="h-9" onClick={onNewMusic}>Novo projeto musical</AtlasButton>
          </div>
        </div>
      )}
    </section>
  )
}
