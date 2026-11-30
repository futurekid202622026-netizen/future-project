import { motion } from 'framer-motion'
import { Quote, Star } from 'lucide-react'
import { SectionHeading } from '@/components/ui/SectionHeading'
import { nameInitials, testimonialMeta, teacherTones } from '@/lib/data'
import { useI18n } from '@/i18n/I18nProvider'

export function Testimonials() {
  const { t } = useI18n()

  return (
    <section className="section-padding bg-bg" aria-labelledby="testimonials-heading">
      <div className="container-page">
        <SectionHeading
          id="testimonials-heading"
          eyebrow={t.testimonials.eyebrow}
          title={t.testimonials.title}
          description={t.testimonials.description}
          align="center"
          className="mb-8 md:mb-12"
        />

        <ul className="grid grid-cols-1 gap-4 sm:grid-cols-2 sm:gap-5 xl:grid-cols-4">
          {t.testimonials.items.map((item, index) => (
            <motion.li
              key={item.name}
              className="min-w-0"
              initial={{ opacity: 0, y: 20 }}
              whileInView={{ opacity: 1, y: 0 }}
              viewport={{ once: true, amount: 0.3 }}
              transition={{ duration: 0.45, delay: index * 0.07 }}
            >
              <article
                className={`relative flex h-full flex-col overflow-hidden rounded-3xl ${testimonialMeta[index].tone} p-5 shadow-[0_20px_50px_-15px_rgba(27,42,74,0.12)] sm:p-6`}
              >
                <Quote
                  className="absolute -end-1 -top-1 h-14 w-14 text-navy/10 sm:h-16 sm:w-16"
                  aria-hidden="true"
                />
                <div
                  className="mb-3 flex gap-1 text-primary sm:mb-4"
                  aria-label={t.testimonials.ratingLabel}
                >
                  {Array.from({ length: 5 }).map((_, i) => (
                    <Star key={i} className="h-4 w-4 fill-current" aria-hidden="true" />
                  ))}
                </div>
                <p className="relative z-10 flex-1 text-sm leading-relaxed text-navy/90 sm:text-base">
                  “{item.quote}”
                </p>
                <div className="mt-5 flex items-center gap-3 sm:mt-6">
                  <span
                    className={`inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-full font-display text-sm font-bold text-navy ring-2 ring-surface sm:h-12 sm:w-12 ${teacherTones[index]}`}
                    aria-hidden="true"
                  >
                    {nameInitials(item.name)}
                  </span>
                  <div className="min-w-0">
                    <p className="font-display font-semibold text-navy">{item.name}</p>
                    <p className="text-sm text-muted">{item.role}</p>
                  </div>
                </div>
              </article>
            </motion.li>
          ))}
        </ul>
      </div>
    </section>
  )
}
