import type { ButtonHTMLAttributes, ReactNode } from 'react'
import { Loader2 } from 'lucide-react'
import { cn } from '../../lib/utils'

export type AtlasButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger' | 'brand'
export type AtlasButtonSize = 'sm' | 'md' | 'lg'

const VARIANTS: Record<AtlasButtonVariant, string> = {
  // Vermelhão = ação principal (uma por área visível)
  primary:
    'bg-accent text-on-accent shadow-[inset_0_1px_0_rgb(255_255_255/0.22)] hover:bg-accent-hover active:bg-accent-pressed',
  secondary: 'border border-border bg-elevated text-text hover:border-border-strong hover:bg-hover',
  ghost: 'text-muted hover:bg-hover hover:text-text',
  danger: 'border border-danger/35 bg-danger-subtle text-danger hover:border-danger/60',
  // Vermelhão claro = momento de marca (estreia, "Entrar no Atlas", exportar o filme final); nunca para alerta
  brand:
    'border border-gold-line bg-gold-subtle text-gold-hi shadow-[inset_0_1px_0_rgb(255_243_209/0.08)] hover:border-gold/50 hover:text-ivory',
}

const SIZES: Record<AtlasButtonSize, string> = {
  sm: 'h-8 gap-1.5 rounded-lg px-3 text-xs',
  md: 'h-9 gap-2 rounded-lg px-4 text-body-sm',
  lg: 'h-11 gap-2.5 rounded-xl px-5 text-body',
}

const ICON_ONLY: Record<AtlasButtonSize, string> = {
  sm: 'h-8 w-8 rounded-lg',
  md: 'h-9 w-9 rounded-lg',
  lg: 'h-11 w-11 rounded-xl',
}

type BaseProps = Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'children'> & {
  variant?: AtlasButtonVariant
  size?: AtlasButtonSize
  loading?: boolean
  icon?: ReactNode
}

/**
 * Botão único do sistema Atlas Noir.
 * Botão só com ícone exige `label` (nome acessível + dica) — a auditoria achou botões-ícone sem nome (N4).
 */
export type AtlasButtonProps = BaseProps & ({ children: ReactNode; label?: string } | { children?: undefined; label: string })

export function AtlasButton({
  variant = 'secondary',
  size = 'md',
  loading = false,
  icon,
  label,
  children,
  className,
  disabled,
  type = 'button',
  ...props
}: AtlasButtonProps) {
  const iconOnly = children === undefined
  return (
    <button
      type={type}
      aria-label={iconOnly ? label : undefined}
      title={iconOnly ? label : props.title}
      aria-busy={loading || undefined}
      disabled={disabled || loading}
      className={cn(
        'inline-flex shrink-0 select-none items-center justify-center whitespace-nowrap font-semibold',
        'transition-[background-color,border-color,color,box-shadow] duration-(--atlas-dur-quick) ease-atlas',
        'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/70 focus-visible:ring-offset-2 focus-visible:ring-offset-bg',
        'disabled:cursor-not-allowed disabled:opacity-45',
        VARIANTS[variant],
        iconOnly ? ICON_ONLY[size] : SIZES[size],
        className,
      )}
      {...props}
    >
      {loading ? <Loader2 aria-hidden className="h-4 w-4 shrink-0 animate-spin" /> : icon}
      {children}
    </button>
  )
}
