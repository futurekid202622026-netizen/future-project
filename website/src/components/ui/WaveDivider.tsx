import type { WaveVariant } from '@/types'

type WaveDividerProps = {
  color?: string
  variant?: WaveVariant
  flip?: boolean
  className?: string
}

const paths: Record<WaveVariant, string> = {
  gentle:
    'M0,64L48,69.3C96,75,192,85,288,80C384,75,480,53,576,48C672,43,768,53,864,64C960,75,1056,85,1152,80C1248,75,1344,53,1392,42.7L1440,32L1440,120L1392,120C1344,120,1248,120,1152,120C1056,120,960,120,864,120C768,120,672,120,576,120C480,120,384,120,288,120C192,120,96,120,48,120L0,120Z',
  playful:
    'M0,48L40,58.7C80,69,160,91,240,96C320,101,400,91,480,74.7C560,59,640,37,720,42.7C800,48,880,80,960,90.7C1040,101,1120,91,1200,80C1280,69,1360,59,1400,53.3L1440,48L1440,120L1400,120C1360,120,1280,120,1200,120C1120,120,1040,120,960,120C880,120,800,120,720,120C640,120,560,120,480,120C400,120,320,120,240,120C160,120,80,120,40,120L0,120Z',
}

export function WaveDivider({
  color = 'var(--color-bg)',
  variant = 'gentle',
  flip = false,
  className = '',
}: WaveDividerProps) {
  return (
    <div
      className={`pointer-events-none relative w-full overflow-hidden leading-none ${className}`}
      aria-hidden="true"
    >
      <svg
        className={`block h-8 w-full sm:h-12 md:h-20 ${flip ? 'rotate-180' : ''}`}
        viewBox="0 0 1440 120"
        preserveAspectRatio="none"
        xmlns="http://www.w3.org/2000/svg"
      >
        <path d={paths[variant]} fill={color} />
      </svg>
    </div>
  )
}
