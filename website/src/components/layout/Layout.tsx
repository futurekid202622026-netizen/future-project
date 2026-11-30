import { Outlet } from 'react-router-dom'
import { Footer } from './Footer'
import { Navbar } from './Navbar'
import { useScrollToTop } from '@/hooks/useScrollToTop'
import { useI18n } from '@/i18n/I18nProvider'

export function Layout() {
  useScrollToTop()
  const { t } = useI18n()

  return (
    <>
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:absolute focus:start-4 focus:top-4 focus:z-[100] focus:rounded-full focus:bg-primary focus:px-4 focus:py-2 focus:text-white"
      >
        {t.skipToContent}
      </a>
      <Navbar />
      <main id="main-content" className="min-h-screen">
        <Outlet />
      </main>
      <Footer />
    </>
  )
}
