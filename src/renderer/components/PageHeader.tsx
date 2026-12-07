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
      <p className="mb-1.5 break-words text-xs font-medium uppercase tracking-[0.14em] text-gold">
        {breadcrumb}
      </p>
      <h1 className="font-display text-[30px] font-normal leading-[1.08] tracking-[-0.015em] text-balance text-ivory break-words sm:text-[34px]">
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
