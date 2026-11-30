export type ButtonVariant = 'primary' | 'outline' | 'ghost'
export type ButtonSize = 'sm' | 'md' | 'lg'

export type WaveVariant = 'gentle' | 'playful'

export interface NavLink {
  label: string
  href: string
}

export interface SeoMeta {
  title: string
  description: string
  path?: string
  image?: string
  type?: string
}
