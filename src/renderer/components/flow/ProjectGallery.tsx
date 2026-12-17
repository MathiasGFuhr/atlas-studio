import { useMemo, useState } from 'react'
import { AlertTriangle, ArrowUpDown, FolderPlus, LogIn, Play, Plus, RefreshCw, Search, Sparkles } from 'lucide-react'
import type { FlowProjectCardSummary, FlowProviderCapabilities } from '@shared/flowVideo'
import { Button } from '../Button'
import { ConfirmDialog } from '../Modal'
import { cn } from '../../lib/utils'
import { ProjectCard } from './ProjectCard'
import { getProviderConnectionBadge } from './flowDesignHelpers'

type StatusFilter = 'all' | 'active' | 'paused'
type SortOption = 'updated_desc' | 'updated_asc' | 'name_asc'

export function ProjectGallery({
  projects,
  loading,
  error,
  capabilities,
  onRetry,
  onNewProject,
  onOpenProject,
  onRenameProject,
  onDuplicateProject,
  onTogglePauseProject,
  onDeleteProject,
  onOpenProviderConfig,
  onConnectFlowPilot,
  onOpenFlowLogin,
  connectingFlowPilot,
}: {
  projects: FlowProjectCardSummary[]
  loading: boolean
  error: string | null
  capabilities: FlowProviderCapabilities | null
  onRetry: () => void
  onNewProject: () => void
  onOpenProject: (projectId: string) => void
  onRenameProject: (projectId: string, nextName: string) => Promise<void>
  onDuplicateProject: (projectId: string) => Promise<void>
  onTogglePauseProject: (project: FlowProjectCardSummary) => Promise<void>
  onDeleteProject: (project: FlowProjectCardSummary) => Promise<void>
  onOpenProviderConfig: () => void
  onConnectFlowPilot?: () => Promise<void>
  onOpenFlowLogin?: () => Promise<void>
  connectingFlowPilot?: boolean
}) {
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all')
  const [query, setQuery] = useState('')
  const [sortBy, setSortBy] = useState<SortOption>('updated_desc')
  const [confirmDeleteTarget, setConfirmDeleteTarget] = useState<FlowProjectCardSummary | null>(null)

  const counts = useMemo(() => {
    let active = 0
    let paused = 0
    for (const p of projects) {
      if (p.flowStatus === 'paused') paused += 1
      else active += 1
    }
    return { all: projects.length, active, paused }
  }, [projects])

  const visibleProjects = useMemo(() => {
    const q = query.trim().toLowerCase()
    const filtered = projects.filter((p) => {
      if (statusFilter === 'active' && p.flowStatus === 'paused') return false
      if (statusFilter === 'paused' && p.flowStatus !== 'paused') return false
      if (q && !p.name.toLowerCase().includes(q) && !(p.channelName ?? '').toLowerCase().includes(q)) {
        return false
      }
      return true
    })

    return filtered.sort((a, b) => {
      if (sortBy === 'name_asc') return a.name.localeCompare(b.name, 'pt-BR')
      if (sortBy === 'updated_asc') return a.updatedAt.localeCompare(b.updatedAt)
      return b.updatedAt.localeCompare(a.updatedAt)
    })
  }, [projects, statusFilter, query, sortBy])

  const connBadge = getProviderConnectionBadge(capabilities)

  return (
    <div className="flex h-full min-h-0 flex-col bg-bg text-text">
      {/* Lean Cinema Workbench Header */}
      <header className="shrink-0 border-b border-border-soft bg-topbar/75 px-6 py-5 lg:px-10">
        <div className="mx-auto flex max-w-[1600px] flex-wrap items-center justify-between gap-4">
          <div className="min-w-0">
            <div className="flex items-center gap-2.5">
              <h1 className="font-display text-3xl leading-none tracking-[-0.015em] text-ivory">
                Projetos
              </h1>
              <span className="rounded-md border border-gold/30 bg-gold/10 px-2 py-0.5 text-xs font-medium text-gold">
                Atlas Flow
              </span>
            </div>
            <p className="mt-1.5 text-xs text-muted">
              Crie imagens, vídeos diretos e animações em lote em uma bancada escura focada em mídia.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            {capabilities && !capabilities.isMock && !capabilities.connected && onConnectFlowPilot && (
              <Button
                type="button"
                variant="secondary"
                icon={<Play className="h-3.5 w-3.5 text-muted" />}
                disabled={connectingFlowPilot}
                onClick={() => void onConnectFlowPilot()}
                className="h-9 rounded-lg px-3 text-xs font-medium"
                title="Iniciar serviço FlowPilot local sem usar terminal"
              >
                {connectingFlowPilot ? 'Conectando…' : 'Conectar FlowPilot'}
              </Button>
            )}

            {capabilities && !capabilities.isMock && capabilities.connected && !capabilities.authenticated && onOpenFlowLogin && (
              <Button
                type="button"
                variant="secondary"
                icon={<LogIn className="h-3.5 w-3.5 text-caution" />}
                onClick={() => void onOpenFlowLogin()}
                className="h-9 rounded-lg px-3 text-xs font-medium"
                title="Abrir Google Flow no Chrome dedicado do FlowPilot"
              >
                Login Google
              </Button>
            )}

            <button
              type="button"
              onClick={onOpenProviderConfig}
              className={cn(
                'inline-flex h-9 items-center gap-2 rounded-lg border px-3 text-xs font-medium transition hover:border-border-strong',
                connBadge.pillClass,
              )}
              title="Configurar conexão Atlas Flow"
            >
              <span className={cn('h-1.5 w-1.5 rounded-full', connBadge.dotClass)} />
              <span>Configurar conexão</span>
              <span className="hidden sm:inline">· {connBadge.label}</span>
            </button>

            <Button
              type="button"
              variant="primary"
              icon={<Plus className="h-4 w-4" />}
              onClick={onNewProject}
              className="h-9 rounded-lg px-4 text-xs font-semibold"
            >
              Novo projeto
            </Button>
          </div>
        </div>

        {/* Compact filters strip */}
        <div className="mx-auto mt-4 flex max-w-[1600px] flex-wrap items-center justify-between gap-3">
          <div className="inline-flex items-center gap-1 rounded-lg border border-border-soft bg-surface p-1">
            {(
              [
                { id: 'all', label: 'Todos', count: counts.all },
                { id: 'active', label: 'Ativos', count: counts.active },
                { id: 'paused', label: 'Pausados', count: counts.paused },
              ] as const
            ).map((pill) => {
              const active = statusFilter === pill.id
              return (
                <button
                  key={pill.id}
                  type="button"
                  onClick={() => setStatusFilter(pill.id)}
                  className={cn(
                    'inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition',
                    active
                      ? 'bg-elevated text-ivory ring-1 ring-border'
                      : 'text-muted hover:text-text',
                  )}
                >
                  <span>{pill.label}</span>
                  <span className="font-mono text-xs tabular-nums text-muted-2">{pill.count}</span>
                </button>
              )
            })}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="relative">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-2" />
              <input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Buscar por nome…"
                aria-label="Buscar projetos por nome"
                className="h-9 w-56 rounded-lg border border-border-soft bg-input pl-8 pr-3 text-xs text-text placeholder:text-muted-2 focus:border-accent/60 focus:outline-none sm:w-64"
              />
            </div>

            <div className="relative flex items-center">
              <ArrowUpDown className="pointer-events-none absolute left-2.5 h-3.5 w-3.5 text-muted-2" />
              <select
                value={sortBy}
                onChange={(e) => setSortBy(e.target.value as SortOption)}
                aria-label="Ordenar projetos"
                className="h-9 rounded-lg border border-border-soft bg-input pl-8 pr-3 text-xs text-text focus:border-accent/60 focus:outline-none"
              >
                <option value="updated_desc">Mais recentes</option>
                <option value="name_asc">Nome (A–Z)</option>
                <option value="updated_asc">Mais antigos</option>
              </select>
            </div>
          </div>
        </div>
      </header>

      {/* Content area */}
      <div className="min-h-0 flex-1 overflow-y-auto px-6 py-6 lg:px-10">
        <div className="mx-auto max-w-[1600px]">
          {loading ? (
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
              {Array.from({ length: 8 }, (_, idx) => (
                <div
                  key={idx}
                  className="animate-pulse overflow-hidden rounded-xl border border-border-soft bg-card"
                >
                  <div className="aspect-[16/10] bg-elevated" />
                  <div className="space-y-2 p-3.5">
                    <div className="h-4 w-2/3 rounded bg-elevated" />
                    <div className="h-3 w-1/3 rounded bg-hover" />
                  </div>
                </div>
              ))}
            </div>
          ) : error ? (
            <div className="mx-auto mt-12 flex max-w-md flex-col items-center rounded-xl border border-danger/25 bg-card p-8 text-center">
              <AlertTriangle className="h-7 w-7 text-danger" />
              <p className="mt-3 text-sm font-medium text-ivory">Erro ao carregar projetos</p>
              <p className="mt-1 text-xs text-muted">{error}</p>
              <Button
                type="button"
                variant="secondary"
                icon={<RefreshCw className="h-3.5 w-3.5" />}
                onClick={onRetry}
                className="mt-4 h-9 px-4 text-xs"
              >
                Tentar novamente
              </Button>
            </div>
          ) : projects.length === 0 ? (
            <div className="mx-auto mt-14 flex max-w-md flex-col items-center rounded-xl border border-border-soft bg-card p-10 text-center">
              <div className="flex h-12 w-12 items-center justify-center rounded-xl border border-accent/25 bg-accent/10 text-accent">
                <Sparkles className="h-5 w-5" />
              </div>
              <h2 className="mt-4 font-display text-xl text-ivory">Nenhum projeto ainda</h2>
              <p className="mt-1.5 text-xs leading-relaxed text-muted">
                Crie seu primeiro projeto do Atlas Flow para organizar referências, imagens e lotes de vídeo.
              </p>
              <Button
                type="button"
                variant="primary"
                icon={<FolderPlus className="h-4 w-4" />}
                onClick={onNewProject}
                className="mt-5 h-9 px-4 text-xs font-semibold"
              >
                Criar primeiro projeto
              </Button>
            </div>
          ) : visibleProjects.length === 0 ? (
            <div className="mx-auto mt-14 flex max-w-md flex-col items-center rounded-xl border border-border-soft bg-card p-8 text-center">
              <p className="text-sm font-medium text-ivory">Nenhum projeto encontrado</p>
              <p className="mt-1 text-xs text-muted">
                Ajuste a busca ou o filtro de estado para visualizar seus projetos.
              </p>
              <Button
                type="button"
                variant="secondary"
                onClick={() => {
                  setQuery('')
                  setStatusFilter('all')
                }}
                className="mt-4 h-8 px-3 text-xs"
              >
                Limpar filtros
              </Button>
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
              {visibleProjects.map((project) => (
                <ProjectCard
                  key={project.projectId}
                  project={project}
                  onOpen={onOpenProject}
                  onRename={onRenameProject}
                  onDuplicate={onDuplicateProject}
                  onTogglePause={onTogglePauseProject}
                  onDelete={setConfirmDeleteTarget}
                />
              ))}
            </div>
          )}
        </div>
      </div>

      <ConfirmDialog
        open={Boolean(confirmDeleteTarget)}
        title="Excluir projeto"
        message={
          confirmDeleteTarget
            ? `Tem certeza que deseja excluir "${confirmDeleteTarget.name}"?\nOs registros de lotes e cenas no Atlas serão removidos. Arquivos salvos na pasta física do PC não serão apagados.`
            : ''
        }
        confirmLabel="Excluir projeto"
        tone="danger"
        onConfirm={async () => {
          if (!confirmDeleteTarget) return
          const target = confirmDeleteTarget
          setConfirmDeleteTarget(null)
          await onDeleteProject(target)
        }}
        onClose={() => setConfirmDeleteTarget(null)}
      />
    </div>
  )
}
