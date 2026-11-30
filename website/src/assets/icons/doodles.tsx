type IconProps = {
  className?: string
  color?: string
}

export function StarDoodle({ className = '', color = 'currentColor' }: IconProps) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill={color} aria-hidden="true" width={24} height={24}>
      <path d="M12 2.5l2.4 5.7 6.1.6-4.6 4 1.4 6-5.3-3.2-5.3 3.2 1.4-6-4.6-4 6.1-.6L12 2.5z" />
    </svg>
  )
}

export function CloudDoodle({ className = '', color = 'currentColor' }: IconProps) {
  return (
    <svg className={className} viewBox="0 0 48 28" fill={color} aria-hidden="true" width={48} height={28}>
      <path d="M14 24c-5.5 0-10-3.8-10-9s4.5-9 10-9c1.2 0 2.3.2 3.4.6C19.3 3.4 22.7 1 26.8 1 32.5 1 37 5.5 37 11.2c0 .5 0 1-.1 1.5 4.1.8 7.1 4.3 7.1 8.3 0 4.7-3.8 8.5-8.5 8.5H14z" />
    </svg>
  )
}

export function SquiggleDoodle({ className = '', color = 'currentColor' }: IconProps) {
  return (
    <svg className={className} viewBox="0 0 40 16" fill="none" aria-hidden="true" width={40} height={16}>
      <path
        d="M2 10c4-6 8 6 12 0s8 6 12 0 8 6 12 0"
        stroke={color}
        strokeWidth="2.5"
        strokeLinecap="round"
      />
    </svg>
  )
}

export function PencilDoodle({ className = '', color = 'currentColor' }: IconProps) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" aria-hidden="true" width={24} height={24}>
      <path
        d="M14.5 4.5l5 5L8 21H3v-5L14.5 4.5z"
        stroke={color}
        strokeWidth="2"
        strokeLinejoin="round"
      />
      <path d="M12.5 6.5l5 5" stroke={color} strokeWidth="2" strokeLinecap="round" />
    </svg>
  )
}
