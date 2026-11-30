import { motion, useInView } from 'framer-motion'
import { useRef } from 'react'
import { Award, CheckCircle2 } from 'lucide-react'
import { WhatsAppIcon } from '@/assets/icons/social'
import { Badge } from '@/components/ui/Badge'
import { Button } from '@/components/ui/Button'
import { CONTACT, whatsappUrl } from '@/lib/data'
import { useI18n } from '@/i18n/I18nProvider'

const IMAGE =
  'https://images.unsplash.com/photo-1544776193-352d25ca82cd?auto=format&fit=crop&w=900&q=80'

const fadeRight = {
  hidden: { opacity: 0, x: 28 },
  show: (i: number) => ({
    opacity: 1,
    x: 0,
    transition: { delay: 0.08 * i, duration: 0.5, ease: [0.22, 1, 0.36, 1] as const },
  }),
}

export function WhyChooseUs() {
  const ref = useRef<HTMLElement>(null)
  const inView = useInView(ref, { once: true, amount: 0.2 })
  const { t, locale } = useI18n()
  const enterX = locale === 'ar' ? 24 : -24

  return (
    <section
      id="about"
      ref={ref}
      className="section-padding scroll-mt-20 bg-bg md:scroll-mt-28"
      aria-labelledby="why-choose-heading"
    >
      <div className="container-page grid items-center gap-8 sm:gap-10 lg:grid-cols-2 lg:gap-16">
        <motion.div
          className="relative mx-auto w-full max-w-[280px] sm:max-w-sm md:max-w-md lg:max-w-none"
          initial={{ opacity: 0, scale: 0.92, x: enterX }}
          animate={inView ? { opacity: 1, scale: 1, x: 0 } : undefined}
          transition={{ duration: 0.65, ease: [0.22, 1, 0.36, 1] }}
        >
          <div className="relative aspect-square overflow-hidden rounded-[2rem] sm:rounded-[2.5rem]">
            <img
              src={IMAGE}
              alt={t.whyChoose.imageAlt}
              width={900}
              height={900}
              loading="lazy"
              className="h-full w-full object-cover shadow-[0_24px_60px_-24px_rgb(22_35_63_/_0.4)]"
            />
            <div className="absolute bottom-4 start-4 flex max-w-[85%] items-center gap-2 rounded-2xl bg-white/95 px-3 py-2 shadow-soft backdrop-blur-sm sm:max-w-none sm:px-4 sm:py-3">
              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-pastel-yellow text-primary sm:h-10 sm:w-10">
                <Award className="h-4 w-4 sm:h-5 sm:w-5" aria-hidden="true" />
              </span>
              <div className="min-w-0">
                <p className="font-display text-xs font-bold text-navy sm:text-sm">
                  {t.whyChoose.awardTitle}
                </p>
                <p className="text-[11px] text-muted sm:text-xs">{t.whyChoose.awardSubtitle}</p>
              </div>
            </div>
          </div>
        </motion.div>

        <div className="min-w-0">
          <motion.div
            custom={0}
            variants={fadeRight}
            initial="hidden"
            animate={inView ? 'show' : 'hidden'}
          >
            <Badge tone="pink">{t.whyChoose.eyebrow}</Badge>
          </motion.div>

          <motion.h2
            id="why-choose-heading"
            className="mt-3 text-balance sm:mt-4"
            custom={1}
            variants={fadeRight}
            initial="hidden"
            animate={inView ? 'show' : 'hidden'}
          >
            {t.whyChoose.title}
          </motion.h2>

          <motion.p
            className="mt-3 text-base text-muted sm:mt-4 md:text-lg"
            custom={2}
            variants={fadeRight}
            initial="hidden"
            animate={inView ? 'show' : 'hidden'}
          >
            {t.whyChoose.description}
          </motion.p>

          <ul className="mt-6 grid gap-3 sm:mt-8 sm:grid-cols-2 sm:gap-4">
            {t.whyChoose.benefits.map((benefit, index) => (
              <motion.li
                key={benefit.label}
                className="flex gap-3 rounded-2xl border border-navy/8 bg-white p-4 shadow-[0_12px_30px_-16px_rgb(22_35_63_/_0.12)]"
                custom={index + 3}
                variants={fadeRight}
                initial="hidden"
                animate={inView ? 'show' : 'hidden'}
              >
                <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-primary" aria-hidden="true" />
                <div className="min-w-0">
                  <p className="font-display font-semibold text-navy">{benefit.label}</p>
                  <p className="mt-1 text-sm text-muted">{benefit.text}</p>
                </div>
              </motion.li>
            ))}
          </ul>

          <motion.div
            className="mt-6 flex flex-col gap-3 sm:mt-8 sm:flex-row sm:flex-wrap sm:items-center sm:gap-4"
            custom={7}
            variants={fadeRight}
            initial="hidden"
            animate={inView ? 'show' : 'hidden'}
          >
            <Button to="/#contact" size="lg" className="w-full sm:w-auto">
              {t.whyChoose.bookVisit}
            </Button>
            <div className="flex flex-col gap-2 sm:gap-1">
              <a
                href={whatsappUrl()}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex min-h-11 items-center gap-2 rounded-full px-2 py-2 font-display font-semibold text-navy transition-colors hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2"
                dir="ltr"
              >
                <span className="flex h-11 w-11 items-center justify-center rounded-full bg-pastel-green text-primary">
                  <WhatsAppIcon className="h-4 w-4" />
                </span>
                {CONTACT.phoneDisplay}
              </a>
              <a
                href={`tel:${CONTACT.phoneSecondary}`}
                className="inline-flex min-h-10 items-center gap-2 ps-[3.25rem] font-display text-sm font-semibold text-muted transition-colors hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2"
                dir="ltr"
              >
                {CONTACT.phoneSecondaryDisplay}
              </a>
            </div>
          </motion.div>
        </div>
      </div>
    </section>
  )
}
