import type { ComponentType } from 'react'
import { Download, Film, Image as ImageIcon, Library, Tags, Trash2 } from 'lucide-react'
import type { AtlasFlowTab } from '@shared/flowVideo'
import { cn } from '../../lib/utils'

export type FlowEditorRailTab = Exclude<AtlasFlowTab, 'projects'>

const RAIL_ITEMS: Array<{
  id: FlowEditorRailTab
  label: string
  tooltip: string
  icon: ComponentType<{ className?: string }>
}> = [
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
      className="flex w-[68px] shrink-0 flex-col items-center gap-1.5 border-r border-white/[0.06] bg-[#0b0f14] py-3"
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
              'group relative flex w-14 flex-col items-center gap-1 rounded-xl py-2 transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/60',
              active
                ? 'bg-accent/15 text-accent'
                : 'text-muted hover:bg-white/[0.05] hover:text-text',
            )}
          >
            <Icon className="h-[18px] w-[18px]" />
            <span className="text-[10px] font-medium leading-none tracking-tight">
              {item.label}
            </span>
            {count > 0 && (
              <span
                className={cn(
                  'absolute right-1.5 top-1 flex h-4 min-w-4 items-center justify-center rounded-full px-1 text-[9.5px] font-semibold tabular-nums leading-none',
                  active
                    ? 'bg-accent text-on-accent'
                    : 'bg-white/[0.09] text-muted',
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
