import { useEffect, useState } from 'react'
import { Link, NavLink, useLocation } from 'react-router-dom'
import { AnimatePresence, motion } from 'framer-motion'
import { Menu, X } from 'lucide-react'
import { BrandLogo } from '@/components/layout/BrandLogo'
import { Button } from '@/components/ui/Button'
import { useScrollSolid } from '@/hooks/useScrollSolid'
import { useI18n } from '@/i18n/I18nProvider'

function isNavActive(href: string, pathname: string, hash: string) {
  if (href === '/') {
    return pathname === '/' && (!hash || hash === '#hero')
  }
  if (href.startsWith('/#')) {
    return pathname === '/' && hash === href.slice(1)
  }
  return pathname === href
}

export function Navbar() {
  const isSolid = useScrollSolid(20)
  const [isOpen, setIsOpen] = useState(false)
  const { pathname, hash } = useLocation()
  const { t } = useI18n()

  const navLinks = [
    { label: t.nav.home, href: '/' },
    { label: t.nav.about, href: '/#about' },
    { label: t.nav.programs, href: '/#programs' },
    { label: t.nav.activities, href: '/#activities' },
    { label: t.nav.contact, href: '/#contact' },
  ]

  useEffect(() => {
    document.body.style.overflow = isOpen ? 'hidden' : ''
    return () => {
      document.body.style.overflow = ''
    }
  }, [isOpen])

  useEffect(() => {
    setIsOpen(false)
  }, [pathname, hash])

  return (
    <motion.header
      className={`fixed inset-x-0 top-0 z-50 transition-colors duration-300 ${
        isSolid || isOpen ? 'border-b border-navy/8 bg-white/90 shadow-soft backdrop-blur-md' : 'bg-transparent'
      }`}
      initial={false}
      animate={{
        y: 0,
        backgroundColor: isSolid || isOpen ? 'rgba(255,255,255,0.95)' : 'rgba(255,255,255,0)',
      }}
      transition={{ duration: 0.25 }}
    >
      <nav
        className="container-page flex h-16 items-center justify-between gap-3 py-3 md:h-20 md:gap-4"
        aria-label="Primary"
      >
        <Link
          to="/"
          className="relative z-50 flex min-w-0 items-center gap-2"
          onClick={() => setIsOpen(false)}
        >
          <BrandLogo className="h-11 w-11 sm:h-12 sm:w-12 md:h-14 md:w-14" />
          <span className="truncate font-display text-lg font-semibold text-navy sm:text-xl md:text-2xl">
            {t.brand}
          </span>
        </Link>

        <ul className="hidden items-center gap-1 lg:flex">
          {navLinks.map((link) => {
            const active = isNavActive(link.href, pathname, hash)
            return (
              <li key={link.href}>
                <NavLink
                  to={link.href}
                  className={`relative inline-flex min-h-11 items-center px-3 py-2 text-sm font-medium transition-colors ${
                    active ? 'text-primary' : 'text-navy/80 hover:text-primary'
                  }`}
                >
                  {link.label}
                  {active ? (
                    <motion.span
                      layoutId="nav-underline"
                      className="absolute inset-x-3 -bottom-0.5 h-0.5 rounded-full bg-primary"
                      transition={{ type: 'spring', stiffness: 380, damping: 30 }}
                    />
                  ) : null}
                </NavLink>
              </li>
            )
          })}
        </ul>

        <div className="hidden items-center gap-3 lg:flex">
          <Button to="/#contact" size="md">
            {t.nav.bookVisit}
          </Button>
        </div>

        <button
          type="button"
          className="relative z-50 inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-surface text-navy shadow-soft lg:hidden"
          aria-expanded={isOpen}
          aria-controls="mobile-menu"
          aria-label={isOpen ? t.nav.closeMenu : t.nav.openMenu}
          onClick={() => setIsOpen((open) => !open)}
        >
          {isOpen ? <X size={22} /> : <Menu size={22} />}
        </button>
      </nav>

      <AnimatePresence>
        {isOpen ? (
          <motion.div
            id="mobile-menu"
            className="fixed inset-0 z-40 h-dvh bg-bg lg:hidden"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.2 }}
            onClick={() => setIsOpen(false)}
          >
            <motion.div
              className="flex h-full flex-col px-4 pb-8 pt-24 sm:px-6"
              initial={{ x: '-100%' }}
              animate={{ x: 0 }}
              exit={{ x: '-100%' }}
              transition={{ type: 'spring', stiffness: 280, damping: 32 }}
              onClick={(event) => event.stopPropagation()}
            >
              <ul className="flex flex-1 flex-col gap-1 overflow-y-auto">
                {navLinks.map((link, index) => {
                  const active = isNavActive(link.href, pathname, hash)
                  return (
                    <motion.li
                      key={link.href}
                      initial={{ opacity: 0, x: -24 }}
                      animate={{ opacity: 1, x: 0 }}
                      transition={{ delay: 0.05 * index }}
                    >
                      <NavLink
                        to={link.href}
                        onClick={() => setIsOpen(false)}
                        className={`flex min-h-12 items-center rounded-2xl px-4 py-3 font-display text-xl font-semibold transition-colors sm:text-2xl ${
                          active
                            ? 'bg-pastel-yellow text-primary'
                            : 'text-navy hover:bg-pastel-blue/60'
                        }`}
                      >
                        {link.label}
                      </NavLink>
                    </motion.li>
                  )
                })}
              </ul>

              <Button to="/#contact" size="lg" className="mt-4 w-full" onClick={() => setIsOpen(false)}>
                {t.nav.bookVisit}
              </Button>
            </motion.div>
          </motion.div>
        ) : null}
      </AnimatePresence>
    </motion.header>
  )
}
