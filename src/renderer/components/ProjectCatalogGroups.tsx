import { useId, useState } from 'react'
import { ChevronDown, ChevronsDownUp, ChevronsUpDown, Music2, UserRound } from 'lucide-react'
import type { Project } from '@shared/types'
import type { ProjectCatalogGroup } from '../lib/projectCatalogGroups'
import { cn } from '../lib/utils'
import { ProjectCatalogCard } from './ProjectCatalogCard'
import '../styles/projectCatalog.css'

interface Props {
  groups: ProjectCatalogGroup[]
  autoExpand: boolean
  scope: string
  onEdit: (project: Project) => void
  onDelete: (project: Project) => void
}

function ChannelAvatar({ group }: { group: ProjectCatalogGroup }) {
  const [failedSrc, setFailedSrc] = useState<string | null>(null)
  const Icon = group.channelId ? UserRound : Music2
  return (
    <div className="project-channel-avatar flex h-11 w-11 shrink-0 items-center justify-center overflow-hidden rounded-xl border border-border bg-elevated text-muted">
      {group.avatarDataUrl && failedSrc !== group.avatarDataUrl ? (
        <img src={group.avatarDataUrl} alt="" loading="lazy" decoding="async" className="h-full w-full object-cover" onError={() => setFailedSrc(group.avatarDataUrl)} />
      ) : (
        <Icon className="h-5 w-5" aria-hidden="true" />
      )}
    </div>
  )
}

function ChannelSection({
  group, expanded, onToggle, onEdit, onDelete,
}: {
  group: ProjectCatalogGroup
  expanded: boolean
  onToggle: () => void
  onEdit: Props['onEdit']
  onDelete: Props['onDelete']
}) {
  const panelId = useId()
  const count = group.projects.length
  return (
    <section className="project-channel-section min-w-0" data-channel-key={group.key}>
      <h2 className="min-w-0">
        <button
          type="button"
          className={cn(
            'project-channel-heading w-full min-w-0 rounded-xl border bg-card text-left hover:border-border-strong hover:bg-elevated focus-visible:outline-2 focus-visible:outline-accent',
            expanded ? 'border-border' : 'border-border-soft',
          )}
          aria-expanded={expanded}
          aria-controls={panelId}
          onClick={onToggle}
        >
          <ChannelAvatar group={group} />
          <span className="min-w-0 flex-1">
            <span className="block break-words font-display text-base font-semibold leading-snug text-ivory">{group.name}</span>
            <span className="mt-0.5 block text-xs font-normal text-muted tabular-nums">{count} {count === 1 ? 'projeto' : 'projetos'}</span>
          </span>
          <ChevronDown className={cn('h-4 w-4 shrink-0 text-muted project-channel-chevron', expanded && 'rotate-180')} aria-hidden="true" />
        </button>
      </h2>
      <div id={panelId} hidden={!expanded} className="min-w-0">
        {expanded && (
          <div className="project-catalog-grid project-channel-grid">
            {group.projects.map(project => (
              <ProjectCatalogCard key={project.id} project={project} onEdit={onEdit} onDelete={onDelete} />
            ))}
          </div>
        )}
      </div>
    </section>
  )
}

/** Separate projects by their persistent channel ID; filtered views reveal matching projects automatically. */
export function ProjectCatalogGroups({ groups, autoExpand, scope, onEdit, onDelete }: Props) {
  const [expansion, setExpansion] = useState<{ scope: string; overrides: Map<string, boolean> }>({ scope, overrides: new Map() })
  const overrides = expansion.scope === scope ? expansion.overrides : undefined
  const isExpanded = (key: string) => overrides?.get(key) ?? autoExpand
  const allExpanded = groups.every(group => isExpanded(group.key))

  function toggle(key: string) {
    setExpansion(previous => {
      const next = new Map(previous.scope === scope ? previous.overrides : undefined)
      next.set(key, !(next.get(key) ?? autoExpand))
      return { scope, overrides: next }
    })
  }

  function toggleAll() {
    setExpansion({ scope, overrides: new Map(groups.map(group => [group.key, !allExpanded])) })
  }

  return (
    <div className="project-channel-groups">
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
        <p className="text-xs font-medium text-muted">
          {groups.length} {groups.length === 1 ? 'grupo' : 'grupos'}
        </p>
        {groups.length > 1 && (
          <button type="button" onClick={toggleAll} className="inline-flex min-h-9 shrink-0 items-center gap-1.5 rounded-lg px-3 text-xs font-medium text-muted hover:bg-hover hover:text-text focus-visible:outline-2 focus-visible:outline-accent">
            {allExpanded ? <ChevronsDownUp className="h-4 w-4" aria-hidden="true" /> : <ChevronsUpDown className="h-4 w-4" aria-hidden="true" />}
            {allExpanded ? 'Recolher todos' : 'Expandir todos'}
          </button>
        )}
      </div>
      {groups.map(group => (
        <ChannelSection key={group.key} group={group} expanded={isExpanded(group.key)} onToggle={() => toggle(group.key)} onEdit={onEdit} onDelete={onDelete} />
      ))}
    </div>
  )
}
