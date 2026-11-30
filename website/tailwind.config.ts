import type { Config } from 'tailwindcss'

/**
 * Design tokens live in `src/styles/globals.css` via CSS variables + `@theme`.
 * This file documents the theme contract for Tailwind v4 / IDE tooling.
 */
const config: Config = {
  content: ['./index.html', './src/**/*.{js,ts,jsx,tsx}'],
  theme: {
    extend: {
      colors: {
        bg: 'var(--color-bg)',
        surface: 'var(--color-surface)',
        primary: {
          DEFAULT: 'var(--color-primary)',
          dark: 'var(--color-primary-dark)',
        },
        navy: 'var(--color-navy)',
        muted: 'var(--color-text-muted)',
        pastel: {
          blue: 'var(--color-pastel-blue)',
          pink: 'var(--color-pastel-pink)',
          yellow: 'var(--color-pastel-yellow)',
          purple: 'var(--color-pastel-purple)',
          green: 'var(--color-pastel-green)',
        },
      },
      fontFamily: {
        display: ['var(--font-display)', 'system-ui', 'sans-serif'],
        body: ['var(--font-body)', 'system-ui', 'sans-serif'],
      },
      boxShadow: {
        soft: 'var(--shadow-soft)',
      },
      borderRadius: {
        '4xl': '2rem',
      },
      maxWidth: {
        container: '80rem',
      },
    },
  },
}

export default config
