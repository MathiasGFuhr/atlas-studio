import type { HomeActivityItem } from '@shared/homeActivity'
import { Activity } from 'lucide-react'
import { Card } from '../Card'
import { HomeActivityRow } from './HomeActivityRow'

export function HomeActivityCard({
  items,
  onOpen,
}: {
  items: HomeActivityItem[]
  onOpen: (href: string) => void
}) {
  return (
    <Card padding="md" className="flex min-h-[200px] flex-col">
      <div className="mb-3">
        <h2 className="text-[15px] font-semibold tracking-[-0.01em] text-text">
          Atividade recente
        </h2>
      </div>

      {items.length === 0 ? (
        <div className="flex flex-1 flex-col items-center justify-center py-6 text-center">
          <Activity className="mb-2 h-5 w-5 text-muted-2" />
          <p className="text-sm text-muted">Sem movimento recente.</p>
        </div>
      ) : (
        <ul className="min-h-0 flex-1 divide-y divide-border-soft overflow-y-auto">
          {items.map((item) => (
            <HomeActivityRow key={item.id} item={item} onOpen={onOpen} />
          ))}
        </ul>
      )}
    </Card>
  )
}
