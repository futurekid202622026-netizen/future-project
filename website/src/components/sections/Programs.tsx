import { Link } from 'react-router-dom'
import { motion } from 'framer-motion'
import { ArrowRight } from 'lucide-react'
import { Badge } from '@/components/ui/Badge'
import { SectionHeading } from '@/components/ui/SectionHeading'
import { programImages } from '@/lib/data'
import { useI18n } from '@/i18n/I18nProvider'

export function Programs() {
  const { t, locale } = useI18n()

  return (
    <section
      id="programs"
      className="section-padding scroll-mt-20 bg-surface md:scroll-mt-28"
      aria-labelledby="programs-heading"
    >
      <div className="container-page">
        <SectionHeading
          id="programs-heading"
          eyebrow={t.programs.eyebrow}
          title={t.programs.title}
          description={t.programs.description}
          align="center"
          className="mb-8 md:mb-12"
        />

        <ul className="grid grid-cols-1 gap-4 sm:gap-5 md:grid-cols-3">
            {t.programs.items.map((program, index) => (
              <li key={program.slug} className="min-w-0">
                <motion.article
                  className="group flex h-full flex-col overflow-hidden rounded-3xl border border-navy/8 bg-white p-3 shadow-[0_16px_40px_-20px_rgb(22_35_63_/_0.18)] sm:p-4"
                  whileHover={{ y: -6 }}
                  transition={{ type: 'spring', stiffness: 280, damping: 22 }}
                >
                  <div className="overflow-hidden rounded-xl aspect-[16/10] sm:rounded-2xl sm:aspect-[4/3]">
                    <motion.img
                      src={programImages[index].image}
                      alt={program.imageAlt}
                      width={800}
                      height={600}
                      loading="lazy"
                      className="h-full w-full object-cover"
                      whileHover={{ scale: 1.05 }}
                      transition={{ duration: 0.45 }}
                    />
                  </div>

                  <div className="flex flex-1 flex-col gap-2.5 px-0.5 pt-4 pb-1 sm:gap-3 sm:pt-5 sm:pb-2">
                    <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between sm:gap-3">
                      <h3 className="text-lg leading-snug sm:text-xl">{program.title}</h3>
                      <Badge tone="blue" className="w-fit shrink-0">
                        {program.ageRange}
                      </Badge>
                    </div>
                    <p className="text-sm leading-relaxed text-muted md:text-base">
                      {program.description}
                    </p>
                    <Link
                      to={`/programs/${program.slug}`}
                      className="mt-auto inline-flex min-h-11 items-center gap-1.5 font-display text-sm font-semibold text-primary transition-colors hover:text-primary-dark focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2"
                    >
                      {t.programs.learnMore}
                      <ArrowRight
                        className={`h-4 w-4 transition-transform group-hover:translate-x-1 ${
                          locale === 'ar' ? 'rotate-180 group-hover:-translate-x-1' : ''
                        }`}
                        aria-hidden="true"
                      />
                    </Link>
                  </div>
                </motion.article>
              </li>
            ))}
          </ul>
      </div>
    </section>
  )
}
