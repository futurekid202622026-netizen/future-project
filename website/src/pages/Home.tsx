import { lazy, Suspense } from 'react'
import { FeatureStrip } from '@/components/sections/FeatureStrip'
import { Hero } from '@/components/sections/Hero'
import { Seo } from '@/components/layout/Seo'
import { buildFaqSchema } from '@/lib/seo/schema'
import { useI18n } from '@/i18n/I18nProvider'

const Programs = lazy(() =>
  import('@/components/sections/Programs').then((m) => ({ default: m.Programs })),
)
const WhyChooseUs = lazy(() =>
  import('@/components/sections/WhyChooseUs').then((m) => ({ default: m.WhyChooseUs })),
)
const StatsCounter = lazy(() =>
  import('@/components/sections/StatsCounter').then((m) => ({ default: m.StatsCounter })),
)
const Activities = lazy(() =>
  import('@/components/sections/Activities').then((m) => ({ default: m.Activities })),
)
const DailySchedule = lazy(() =>
  import('@/components/sections/DailySchedule').then((m) => ({ default: m.DailySchedule })),
)
const CTABanner = lazy(() =>
  import('@/components/sections/CTABanner').then((m) => ({ default: m.CTABanner })),
)
const Teachers = lazy(() =>
  import('@/components/sections/Teachers').then((m) => ({ default: m.Teachers })),
)
const FAQ = lazy(() => import('@/components/sections/FAQ').then((m) => ({ default: m.FAQ })))
const Testimonials = lazy(() =>
  import('@/components/sections/Testimonials').then((m) => ({ default: m.Testimonials })),
)
const Newsletter = lazy(() =>
  import('@/components/sections/Newsletter').then((m) => ({ default: m.Newsletter })),
)

function SectionFallback() {
  return <div className="section-padding" aria-hidden="true" />
}

export function Home() {
  const { t } = useI18n()

  return (
    <>
      <Seo
        title={t.seo.homeTitle}
        description={t.seo.homeDescription}
        path="/"
        includeOrganizationSchema
        jsonLd={buildFaqSchema(t.faq.items)}
      />
      <Hero />
      <FeatureStrip />
      <Suspense fallback={<SectionFallback />}>
        <Programs />
        <WhyChooseUs />
        <StatsCounter />
        <Activities />
        <DailySchedule />
        <CTABanner />
        <Teachers />
        <FAQ />
        <Testimonials />
        <Newsletter />
      </Suspense>
    </>
  )
}
