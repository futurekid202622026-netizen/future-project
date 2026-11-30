'use client'

import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { useEffect, useRef, useState } from 'react'
import { Menu, X } from 'lucide-react'

/** A plain disclosure menu keeps navigation accessible without a modal on phones. */
export function SiteNav({
  links,
  menuLabel,
}: {
  links: { href: string; label: string }[]
  menuLabel: string
}) {
  const [open, setOpen] = useState(false)
  const containerRef = useRef<HTMLDivElement>(null)
  const triggerRef = useRef<HTMLButtonElement>(null)
  const pathname = usePathname()
  useEffect(() => {
    if (!open) return
    function dismissOutside(event: PointerEvent) {
      if (event.target instanceof Node && !containerRef.current?.contains(event.target)) {
        setOpen(false)
      }
    }
    document.addEventListener('pointerdown', dismissOutside)
    return () => document.removeEventListener('pointerdown', dismissOutside)
  }, [open])
  return (
    <div
      ref={containerRef}
      className="public-navigation"
      onKeyDown={(event) => {
        if (event.key === 'Escape' && open) {
          setOpen(false)
          triggerRef.current?.focus()
        }
      }}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false)
      }}
    >
      <button
        ref={triggerRef}
        type="button"
        onClick={() => setOpen(!open)}
        aria-expanded={open}
        aria-controls="site-navigation"
        aria-label={menuLabel}
        className="public-menu-toggle"
      >
        {open ? <X aria-hidden className="size-5" /> : <Menu aria-hidden className="size-5" />}
      </button>
      <nav
        id="site-navigation"
        aria-label={menuLabel}
        className="public-nav-links"
        data-open={open}
      >
        {links.map(({ href, label }) => (
          <Link
            key={href}
            href={href}
            onClick={() => setOpen(false)}
            aria-current={
              pathname.replace(/^\/ar(?=\/|$)/, '') === href ||
              pathname.replace(/^\/ar(?=\/|$)/, '').startsWith(`${href}/`)
                ? 'page'
                : undefined
            }
            className="public-nav-link"
          >
            {label}
          </Link>
        ))}
      </nav>
    </div>
  )
}

export function SiteLanguageSwitcher({ locale }: { locale: 'ar' | 'en' }) {
  const path = usePathname().replace(/^\/(ar|en)(?=\/|$)/, '')
  const nextLocale = locale === 'ar' ? 'en' : 'ar'
  const href = `${nextLocale === 'en' ? '/en' : ''}${path === '/' ? '' : path}` || '/'
  // Full navigation also updates the document language and direction in the root layout.
  return (
    <a
      href={href}
      hrefLang={nextLocale}
      lang={nextLocale}
      aria-label={locale === 'ar' ? 'Switch to English' : 'التبديل إلى العربية'}
      className="public-language-switch"
    >
      {locale === 'ar' ? 'EN' : 'العربية'}
    </a>
  )
}
