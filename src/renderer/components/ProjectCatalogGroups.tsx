import { useState } from 'react'
import { ArrowRight, Music2, UserRound } from 'lucide-react'
import { Link } from 'react-router-dom'
import type { ProjectCatalogGroup } from '../lib/projectCatalogGroups'
import { projectCatalogPath } from '../lib/projectCatalogGroups'
import '../styles/projectCatalog.css'

/** Real channel portraits are reused; missing or unreadable images have a neutral fallback. */
export function CatalogArtistPortrait({
  group,
  compact = false,
}: {
  group: Pick<ProjectCatalogGroup, 'channelId' | 'name' | 'avatarDataUrl'>
  compact?: boolean
}) {
  const [failedSrc, setFailedSrc] = useState<string | null>(null)
  const Icon = group.channelId ? UserRound : Music2
  const initials = group.name.trim().split(/\s+/).slice(0, 2).map(word => Array.from(word)[0]?.toUpperCase() || '').join('')
  const hasImage = Boolean(group.avatarDataUrl && failedSrc !== group.avatarDataUrl)
  return (
    <div className={compact ? 'catalog-artist-portrait catalog-artist-portrait-compact' : 'catalog-artist-portrait'}>
      {hasImage ? (
        <img src={group.avatarDataUrl!} alt="" loading="lazy" decoding="async" onError={() => setFailedSrc(group.avatarDataUrl)} />
      ) : (
        <span className="catalog-artist-placeholder" aria-hidden="true">
          {group.channelId && initials ? <span>{initials}</span> : <Icon strokeWidth={1.35} />}
        </span>
      )}
    </div>
  )
}

/** The gallery contains artists only. Projects are rendered exclusively in the selected artist's view. */
export function ProjectCatalogGroups({ groups, newSongs }: { groups: ProjectCatalogGroup[]; newSongs?: Map<string, number> }) {
  return (
    <div className="catalog-artist-grid" aria-label="Cantores">
      {groups.map(group => {
        const count = group.projects.length
        const fresh = newSongs?.get(group.key) ?? 0
        return (
          <Link
            key={group.key}
            to={projectCatalogPath(group.key)}
            className="catalog-artist-card"
            data-channel-key={group.key}
            aria-label={`Abrir projetos de ${group.name} — ${count} ${count === 1 ? 'projeto' : 'projetos'}`}
          >
            <CatalogArtistPortrait group={group} />
            <div className="catalog-artist-info">
              <div className="catalog-artist-text">
                <h2 title={group.name}>{group.name}</h2>
                <p>{count} {count === 1 ? 'projeto' : 'projetos'}{fresh > 0 && <span className="text-accent"> · {fresh} {fresh === 1 ? 'música nova' : 'músicas novas'}</span>}</p>
              </div>
              <ArrowRight className="catalog-artist-arrow" aria-hidden="true" />
            </div>
          </Link>
        )
      })}
    </div>
  )
}
