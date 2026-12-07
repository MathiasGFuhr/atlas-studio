import type { SelectHTMLAttributes } from 'react'
import { ChevronDown } from 'lucide-react'
import { cn } from '../lib/utils'

interface SelectProps extends SelectHTMLAttributes<HTMLSelectElement> {
  label?: string
  options: Array<{ value: string; label: string }>
}

export function Select({ className, label, id, options, ...props }: SelectProps) {
  return (
    <label className="flex w-full min-w-0 flex-col gap-1.5">
      {label ? <span className="text-xs font-medium text-muted">{label}</span> : null}
      <div className="relative">
        <select
          id={id}
          className={cn(
            'h-10 w-full min-w-0 appearance-none rounded-lg border border-border-soft bg-input px-3 pr-9 text-sm text-text',
            'transition-[border-color,box-shadow] duration-150 ease-out hover:border-border focus:border-accent/70 focus:outline-none disabled:cursor-not-allowed disabled:text-disabled disabled:hover:border-border-soft',
            className,
          )}
          {...props}
        >
          {options.map((opt) => (
            <option key={opt.value} value={opt.value}>
              {opt.label}
            </option>
          ))}
        </select>
        <ChevronDown className="pointer-events-none absolute right-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" />
      </div>
    </label>
  )
}
