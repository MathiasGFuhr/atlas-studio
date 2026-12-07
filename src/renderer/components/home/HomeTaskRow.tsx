import type { AtlasTask, TaskPriority } from '@shared/types'
import { TASK_CATEGORY_LABEL, dueDateLabel, dueDateState, relatedOpenPath } from '@shared/tasks'
import { cn } from '../../lib/utils'

const PRIORITY_BADGE: Record<TaskPriority, { label: string; className: string }> = {
  urgent: { label: 'Urgente', className: 'border-danger/35 bg-danger/10 text-danger' },
  high: { label: 'Alta', className: 'border-warning/35 bg-warning/10 text-warning' },
  normal: { label: 'Normal', className: 'border-border-soft bg-elevated text-muted' },
  low: { label: 'Baixa', className: 'border-border-soft bg-elevated text-muted-2' },
}

export function HomeTaskRow({
  task,
  onToggle,
  onOpenRelated,
}: {
  task: AtlasTask
  onToggle: () => void
  onOpenRelated: (path: string) => void
}) {
  const due = dueDateLabel(task.dueDate)
  const dueState = dueDateState(task.dueDate)
  const related = relatedOpenPath(task)
  const priority = PRIORITY_BADGE[task.priority] ?? PRIORITY_BADGE.normal

  return (
    <li className="flex items-start gap-2.5 rounded-lg px-1.5 py-2.5 transition-colors hover:bg-hover/45">
      <button
        type="button"
        onClick={onToggle}
        className="mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded border border-border bg-input transition-colors hover:border-accent hover:bg-accent/15"
        aria-label="Marcar como concluída"
      />
      <div className="min-w-0 flex-1">
        <div className="flex items-start justify-between gap-2">
          <p className="min-w-0 flex-1 text-[13px] font-medium leading-snug text-text">
            {task.title}
          </p>
          {task.priority === 'urgent' || task.priority === 'high' ? (
            <span
              className={cn(
                'inline-flex shrink-0 rounded border px-1.5 py-0.5 text-xs font-medium leading-none',
                priority.className,
              )}
            >
              {priority.label}
            </span>
          ) : null}
        </div>
        <div className="mt-1 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-xs text-muted">
          <span>{TASK_CATEGORY_LABEL[task.category]}</span>
          {due ? (
            <>
              <span aria-hidden className="text-muted-2">·</span>
              <span
                className={cn(
                  'tabular-nums',
                  dueState === 'overdue' && 'font-medium text-danger',
                  dueState === 'today' && 'font-medium text-warning',
                )}
              >
                {due}
              </span>
            </>
          ) : null}
          {task.relatedName ? (
            <>
              <span aria-hidden className="text-muted-2">·</span>
              {related ? (
                <button
                  type="button"
                  className="max-w-[11rem] truncate text-left font-medium text-accent hover:underline"
                  onClick={() => onOpenRelated(related)}
                >
                  {task.relatedName}
                </button>
              ) : (
                <span className="max-w-[11rem] truncate">{task.relatedName}</span>
              )}
            </>
          ) : null}
        </div>
      </div>
    </li>
  )
}
