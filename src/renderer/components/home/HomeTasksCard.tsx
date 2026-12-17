import type { AtlasTask } from '@shared/types'
import { ListTodo, Plus } from 'lucide-react'
import { Card } from '../Card'
import { HomeTaskRow } from './HomeTaskRow'

export function HomeTasksCard({
  tasks,
  hint,
  loading = false,
  failed = false,
  onToggle,
  onOpenRelated,
  onOpenAll,
  onCreate,
}: {
  tasks: AtlasTask[]
  hint: string
  loading?: boolean
  failed?: boolean
  onToggle: (task: AtlasTask) => void
  onOpenRelated: (path: string) => void
  onOpenAll: () => void
  onCreate: () => void
}) {
  return (
    <Card padding="md" className="flex flex-col">
      <div className="mb-3 flex items-center justify-between gap-2">
        <div className="min-w-0">
          <h2 className="text-[15px] font-semibold tracking-[-0.01em] text-text">Tarefas</h2>
          <p className="mt-0.5 truncate text-xs text-muted">{hint}</p>
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          <button
            type="button"
            onClick={onOpenAll}
            className="whitespace-nowrap rounded-lg px-2 py-1 text-xs font-medium text-muted transition-colors hover:bg-hover hover:text-text"
          >
            Ver todas
          </button>
          <button
            type="button"
            onClick={onCreate}
            aria-label="Nova tarefa"
            className="inline-flex h-7 items-center gap-1 whitespace-nowrap rounded-md border border-border-soft bg-elevated px-2 text-xs font-medium text-text transition-colors hover:border-border hover:bg-hover"
          >
            <Plus className="h-3.5 w-3.5" />
            Nova
          </button>
        </div>
      </div>

      {tasks.length === 0 ? (
        <div className="flex flex-1 flex-col items-center justify-center py-6 text-center">
          <ListTodo className="mb-2 h-5 w-5 text-muted-2" />
          <p className="text-sm text-muted">{loading ? 'Carregando tarefas…' : failed ? 'Não foi possível carregar as tarefas.' : 'Nenhuma tarefa pendente.'}</p>
        </div>
      ) : (
        <ul className="min-h-0 flex-1 divide-y divide-border-soft overflow-y-auto">
          {tasks.map((task) => (
            <HomeTaskRow
              key={task.id}
              task={task}
              onToggle={() => onToggle(task)}
              onOpenRelated={onOpenRelated}
            />
          ))}
        </ul>
      )}
    </Card>
  )
}
