import logo from '@/assets/logo.png'

type BrandLogoProps = {
  className?: string
  alt?: string
}

export function BrandLogo({ className = 'h-12 w-12', alt = '' }: BrandLogoProps) {
  return (
    <img
      src={logo}
      alt={alt}
      width={80}
      height={80}
      className={`shrink-0 object-contain ${className}`}
    />
  )
}
