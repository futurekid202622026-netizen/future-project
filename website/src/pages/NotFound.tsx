import { Link } from 'react-router-dom'
import { Seo } from '@/components/layout/Seo'
import { Button } from '@/components/ui/Button'
import { useI18n } from '@/i18n/I18nProvider'

export function NotFound() {
  const { t } = useI18n()

  return (
    <>
      <Seo
        title={t.pages.notFound.seoTitle}
        description={t.pages.notFound.seoDescription}
        path="/404"
      />
      <section className="container-page flex min-h-[70vh] flex-col items-center justify-center py-28 text-center">
        <p className="mb-3 font-display text-6xl font-bold text-primary" dir="ltr">
          404
        </p>
        <h1 className="max-w-xl">{t.notFound.title}</h1>
        <p className="mt-4 max-w-md text-muted">{t.notFound.description}</p>
        <div className="mt-8 flex flex-wrap justify-center gap-3">
          <Button to="/">{t.notFound.home}</Button>
          <Button to="/#contact" variant="outline">
            {t.notFound.contact}
          </Button>
        </div>
        <Link
          to="/#programs"
          className="mt-6 text-sm font-semibold text-primary hover:text-primary-dark focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
        >
          {t.notFound.programs}
        </Link>
      </section>
    </>
  )
}
