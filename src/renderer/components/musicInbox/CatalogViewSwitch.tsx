import { NavLink } from 'react-router-dom'

const linkClass = ({ isActive }: { isActive: boolean }) =>
  `rounded-lg px-3 py-1.5 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/70 ${
    isActive ? 'bg-elevated text-text' : 'text-muted hover:text-text'
  }`

export const MUSIC_INBOX_PATH = '/musica/a-fazer'

/** Alterna entre os projetos prontos e as músicas que ainda esperam um clipe. */
export function CatalogViewSwitch({ pending }: { pending: number }) {
  return (
    <nav aria-label="Projetos" className="mb-4 inline-flex gap-1 rounded-xl border border-border-soft bg-surface p-1">
      <NavLink to="/musica" end className={linkClass}>Projetos</NavLink>
      <NavLink to={MUSIC_INBOX_PATH} className={linkClass}>
        Projetos a fazer{pending > 0 && <span className="ml-1.5 tabular-nums text-accent">{pending}</span>}
      </NavLink>
    </nav>
  )
}
