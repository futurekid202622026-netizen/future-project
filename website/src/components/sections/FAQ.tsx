import { useState } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import { Minus, Plus } from 'lucide-react'
import { Badge } from '@/components/ui/Badge'
import { useI18n } from '@/i18n/I18nProvider'

const IMAGE =
  'https://images.unsplash.com/photo-1503919545889-aef636e10ad1?auto=format&fit=crop&w=800&q=80'

export function FAQ() {
  const [openIndex, setOpenIndex] = useState(0)
  const { t } = useI18n()

  return (
    <section className="section-padding bg-surface" aria-labelledby="faq-heading">
      <div className="container-page grid items-center gap-8 sm:gap-10 lg:grid-cols-2 lg:gap-16">
        <div className="relative mx-auto w-full max-w-[260px] sm:max-w-sm md:max-w-md lg:max-w-none">
          <div className="relative aspect-[4/5] overflow-hidden rounded-[2rem] sm:rounded-[2.5rem]">
            <img
              src={IMAGE}
              alt={t.faq.imageAlt}
              width={800}
              height={1000}
              loading="lazy"
              className="h-full w-full object-cover shadow-[0_24px_60px_-24px_rgb(22_35_63_/_0.4)]"
            />
          </div>
        </div>

        <div className="min-w-0">
          <Badge tone="purple">{t.faq.eyebrow}</Badge>
          <h2 id="faq-heading" className="mt-3 text-balance sm:mt-4">
            {t.faq.title}
          </h2>
          <p className="mt-3 text-base text-muted md:text-lg">{t.faq.description}</p>

          <ul className="mt-6 space-y-2 sm:mt-8 sm:space-y-3">
            {t.faq.items.map((faq, index) => {
              const isOpen = openIndex === index
              return (
                <li key={faq.question} className="overflow-hidden rounded-2xl border border-navy/8 bg-bg">
                  <button
                    type="button"
                    aria-expanded={isOpen}
                    aria-controls={`faq-panel-${index}`}
                    id={`faq-trigger-${index}`}
                    onClick={() => setOpenIndex(isOpen ? -1 : index)}
                    className="flex min-h-14 w-full items-center justify-between gap-3 px-4 py-3 text-start focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-inset sm:gap-4 sm:px-5 sm:py-4"
                  >
                    <span className="font-display text-sm font-semibold text-navy sm:text-base md:text-lg">
                      {faq.question}
                    </span>
                    <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-surface text-primary shadow-sm sm:h-9 sm:w-9">
                      {isOpen ? (
                        <Minus className="h-4 w-4" aria-hidden="true" />
                      ) : (
                        <Plus className="h-4 w-4" aria-hidden="true" />
                      )}
                    </span>
                  </button>

                  <AnimatePresence initial={false}>
                    {isOpen ? (
                      <motion.div
                        id={`faq-panel-${index}`}
                        role="region"
                        aria-labelledby={`faq-trigger-${index}`}
                        initial={{ height: 0, opacity: 0 }}
                        animate={{ height: 'auto', opacity: 1 }}
                        exit={{ height: 0, opacity: 0 }}
                        transition={{ duration: 0.28, ease: [0.22, 1, 0.36, 1] }}
                        className="overflow-hidden"
                      >
                        <p className="px-4 pb-4 text-sm text-muted sm:px-5 sm:pb-5 md:text-base">
                          {faq.answer}
                        </p>
                      </motion.div>
                    ) : null}
                  </AnimatePresence>
                </li>
              )
            })}
          </ul>
        </div>
      </div>
    </section>
  )
}
