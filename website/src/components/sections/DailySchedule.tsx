import { useState } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import { Clock } from 'lucide-react'
import { Badge } from '@/components/ui/Badge'
import { SectionHeading } from '@/components/ui/SectionHeading'
import { scheduleTones } from '@/lib/data'
import { useI18n } from '@/i18n/I18nProvider'
import type { ScheduleTabKey } from '@/i18n'

const tabKeys: ScheduleTabKey[] = ['playGroup', 'pre', 'kg1', 'kg2']

export function DailySchedule() {
  const { t, locale } = useI18n()
  const [activeTab, setActiveTab] = useState<ScheduleTabKey>('playGroup')
  const slots = t.schedule.slots[activeTab]

  return (
    <section className="section-padding bg-surface" aria-labelledby="schedule-heading">
      <div className="container-page">
        <SectionHeading
          id="schedule-heading"
          eyebrow={t.schedule.eyebrow}
          title={t.schedule.title}
          description={t.schedule.description}
          align="center"
          className="mb-6 md:mb-8"
        />

        <div
          className="mx-auto mb-8 flex max-w-3xl gap-1 overflow-x-auto rounded-2xl bg-bg p-1.5 scrollbar-hide sm:mb-10 sm:flex-wrap sm:justify-center sm:overflow-visible"
          role="tablist"
          aria-label={t.schedule.tablistLabel}
        >
          {tabKeys.map((tab) => {
            const isActive = tab === activeTab
            return (
              <button
                key={tab}
                type="button"
                role="tab"
                aria-selected={isActive}
                onClick={() => setActiveTab(tab)}
                className={`min-h-11 shrink-0 rounded-xl px-4 py-2.5 font-display text-sm font-semibold whitespace-nowrap transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 md:px-5 md:text-base ${
                  isActive
                    ? 'bg-navy text-white shadow-sm'
                    : 'text-navy hover:bg-white'
                }`}
              >
                {t.schedule.tabs[tab]}
              </button>
            )
          })}
        </div>

        <AnimatePresence mode="wait">
          <motion.ul
            key={`${locale}-${activeTab}`}
            className="grid gap-3 sm:grid-cols-2 sm:gap-4 xl:grid-cols-4"
            initial="hidden"
            animate="show"
            exit={{ opacity: 0, y: 8 }}
            variants={{
              hidden: {},
              show: { transition: { staggerChildren: 0.08 } },
            }}
          >
            {slots.map((slot, index) => (
              <motion.li
                key={`${activeTab}-${slot.time}`}
                variants={{
                  hidden: { opacity: 0, y: 20 },
                  show: {
                    opacity: 1,
                    y: 0,
                    transition: { duration: 0.4, ease: [0.22, 1, 0.36, 1] },
                  },
                }}
              >
                <article
                  className={`flex h-full flex-col rounded-3xl ${scheduleTones[index]} p-5 shadow-[0_20px_50px_-15px_rgba(27,42,74,0.1)] sm:p-6`}
                >
                  <span className="mb-3 flex h-11 w-11 items-center justify-center rounded-2xl bg-surface text-primary sm:mb-4">
                    <Clock className="h-5 w-5" aria-hidden="true" />
                  </span>
                  <Badge tone="primary" className="mb-3 w-fit bg-surface/80">
                    <span dir="ltr">{slot.time}</span>
                  </Badge>
                  <h3 className="text-lg sm:text-xl">{slot.label}</h3>
                  <p className="mt-2 text-sm text-muted">{slot.description}</p>
                </article>
              </motion.li>
            ))}
          </motion.ul>
        </AnimatePresence>
      </div>
    </section>
  )
}
