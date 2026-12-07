import type { ReactNode } from 'react'
import { cn } from '../../lib/utils'
import { CountUp } from '../bits/CountUp'

export function HomeStatCard({
  icon,
  label,
  value,
  hint,
  onClick,
  className,
}: {
  icon: ReactNode
  label: string
  value: string | number
  hint?: string
  onClick?: () => void
  className?: string
}) {
  const interactive = Boolean(onClick)
  const classes = cn(
    'group/stat relative flex min-h-[92px] min-w-0 flex-col justify-between gap-2.5 px-4 py-4 text-left transition-colors duration-150',
    interactive && 'cursor-pointer hover:bg-hover/40',
    className,
  )

  const content = (
    <>
      <div className="flex items-center justify-between gap-2">
        <p className="truncate text-xs font-medium text-muted">{label}</p>
        <span className="shrink-0 text-muted-2 transition-colors group-hover/stat:text-accent">
          {icon}
        </span>
      </div>
      <div className="min-w-0">
        <p className={cn('font-display truncate leading-tight tabular-nums', typeof value === 'number' ? 'text-[30px]' : 'text-[19px]')}>
          {typeof value === 'number' ? <CountUp value={value} /> : value}
        </p>
        {hint ? <p className="mt-1.5 truncate text-xs text-muted-2">{hint}</p> : null}
      </div>
    </>
  )

  if (!interactive) {
    return <div className={classes}>{content}</div>
  }

  return (
    <button type="button" className={classes} onClick={onClick}>
      {content}
    </button>
  )
}
