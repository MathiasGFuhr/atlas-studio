import type { ImgHTMLAttributes } from 'react'
import logoMark from '../assets/brand/logo-mark.optimized.png'
import logoHorizontal from '../assets/brand/logo-horizontal.optimized.png'
import { cn } from '../lib/utils'

type AtlasLogoVariant = 'mark' | 'horizontal'

const sources: Record<AtlasLogoVariant, string> = {
  mark: logoMark,
  horizontal: logoHorizontal,
}

export function AtlasLogo({
  variant = 'mark',
  className,
  alt = 'Atlas Studio',
  ...props
}: {
  variant?: AtlasLogoVariant
  className?: string
  alt?: string
} & Omit<ImgHTMLAttributes<HTMLImageElement>, 'src' | 'alt'>) {
  return (
    <img
      src={sources[variant]}
      alt={alt}
      draggable={false}
      className={cn(
        'select-none',
        variant === 'mark' ? 'h-9 w-9 object-cover' : 'h-14 w-auto object-contain',
        className,
      )}
      {...props}
    />
  )
}

export { logoMark, logoHorizontal }
