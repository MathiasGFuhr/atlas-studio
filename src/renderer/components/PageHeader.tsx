import { cn } from '../lib/utils'

export function PageHeader({
  breadcrumb,
  title,
  subtitle,
  hint,
  className,
}: {
  breadcrumb: string
  title: string
  subtitle: string
  hint?: string
  className?: string
}) {
  return (
    <div className={cn('atlas-page-header mb-5 min-w-0', className)}>
      <p className="mb-1 break-words text-body-sm text-muted">
        {breadcrumb}
      </p>
      <h1 className="font-display text-[28px] leading-[1.12] text-balance text-text break-words">
        {title}
      </h1>
      <p className="mt-1.5 max-w-3xl text-body-sm leading-relaxed text-pretty text-muted">
        {subtitle}
      </p>
      {hint ? (
        <p className="mt-1 max-w-3xl text-xs leading-relaxed text-pretty text-muted-2">{hint}</p>
      ) : null}
    </div>
  )
}
