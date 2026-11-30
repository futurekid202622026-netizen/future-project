import { Seo } from '@/components/layout/Seo'
import { Button } from '@/components/ui/Button'
import { buildBreadcrumbSchema } from '@/lib/seo/schema'
import { useI18n } from '@/i18n/I18nProvider'
import type { Translations } from '@/i18n'

type ContentPageKey = Exclude<keyof Translations['pages'], 'notFound'>

type PlaceholderPageProps = {
  pageKey: ContentPageKey
  path: string
}

export function PlaceholderPage({ pageKey, path }: PlaceholderPageProps) {
  const { t } = useI18n()
  const page = t.pages[pageKey]

  return (
    <>
      <Seo
        title={page.seoTitle}
        description={page.seoDescription}
        path={path}
        jsonLd={buildBreadcrumbSchema([
          { name: t.nav.home, path: '/' },
          { name: page.title, path },
        ])}
      />
      <section className="container-page flex min-h-[70vh] flex-col items-center justify-center py-28 text-center">
        <p className="mb-3 text-sm font-semibold uppercase tracking-wider text-primary">
          {t.placeholder.comingSoon}
        </p>
        <h1 className="max-w-xl">{page.title}</h1>
        <p className="mt-4 max-w-md text-muted">{page.description}</p>
        <Button to="/" className="mt-8" variant="outline">
          {t.placeholder.backHome}
        </Button>
      </section>
    </>
  )
}
