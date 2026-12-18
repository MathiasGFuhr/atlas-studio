import type { ComponentType } from 'react'
import { Download, FileText, Film, Image as ImageIcon, Library, Tags, Trash2 } from 'lucide-react'
import type { AtlasFlowTab } from '@shared/flowVideo'
import { cn } from '../../lib/utils'

export type FlowEditorRailTab = Exclude<AtlasFlowTab, 'projects'> | 'preparation'

const RAIL_ITEMS: Array<{
  id: FlowEditorRailTab
  label: string
  tooltip: string
  icon: ComponentType<{ className?: string }>
}> = [
  { id: 'preparation', label: 'Preparar', tooltip: 'Importar roteiro e preparar cenas', icon: FileText },
  { id: 'images', label: 'Imagens', tooltip: 'Gerar e gerenciar imagens do projeto', icon: ImageIcon },
  { id: 'videos', label: 'Vídeos', tooltip: 'Vídeos diretos, imagem → animação e lotes', icon: Film },
  { id: 'references', label: 'Refs', tooltip: 'Referências por tag e consentimento de upload', icon: Tags },
  { id: 'downloads', label: 'Downloads', tooltip: 'Arquivos gerados e exportação', icon: Download },
  { id: 'library', label: 'Biblioteca', tooltip: 'Mídias aprovadas e reutilizáveis', icon: Library },
  { id: 'trash', label: 'Lixeira', tooltip: 'Cenas e mídias removidas recentemente', icon: Trash2 },
]

export function FlowLeftRail({
  activeTab,
  counts,
  onSelectTab,
}: {
  activeTab: FlowEditorRailTab
  counts?: Partial<Record<FlowEditorRailTab, number>>
  onSelectTab: (tab: FlowEditorRailTab) => void
}) {
  return (
    <aside
      aria-label="Ferramentas do projeto Atlas Flow"
      className="flex w-[76px] shrink-0 flex-col items-center gap-1 border-r border-border-soft bg-topbar py-3"
    >
      {RAIL_ITEMS.map((item) => {
        const Icon = item.icon
        const active = activeTab === item.id
        const count = counts?.[item.id] ?? 0
        return (
          <button
            key={item.id}
            type="button"
            title={item.tooltip}
            aria-label={item.label}
            aria-current={active ? 'page' : undefined}
            onClick={() => onSelectTab(item.id)}
            className={cn(
              'group relative flex w-16 flex-col items-center gap-1 rounded-lg py-2 transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/60',
              active
                ? 'bg-accent/12 text-accent'
                : 'text-muted hover:bg-hover hover:text-text',
            )}
          >
            {active ? (
              <span
                aria-hidden="true"
                className="absolute inset-y-2 left-0 w-0.5 rounded-r bg-accent"
              />
            ) : null}
            <Icon className="h-[18px] w-[18px]" />
            <span className="text-xs font-medium leading-none tracking-tight">
              {item.label}
            </span>
            {count > 0 && (
              <span
                className={cn(
                  'absolute right-1 top-1 flex h-4 min-w-4 items-center justify-center rounded px-1 font-mono text-xs font-semibold tabular-nums leading-none',
                  active
                    ? 'bg-accent text-on-accent'
                    : 'border border-border-soft bg-elevated text-muted',
                )}
              >
                {count > 99 ? '99+' : count}
              </span>
            )}
          </button>
        )
      })}
    </aside>
  )
}
