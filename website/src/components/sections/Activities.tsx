import { useState } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import {
  BookOpen,
  Heart,
  Moon,
  Music2,
  Palette,
  Puzzle,
  Sparkles,
  Sprout,
  Trophy,
} from 'lucide-react'
import { Badge } from '@/components/ui/Badge'
import { SectionHeading } from '@/components/ui/SectionHeading'
import { activityImages } from '@/lib/data'
import { useI18n } from '@/i18n/I18nProvider'

const icons = [Palette, Music2, Trophy, Sparkles]
const groupIcons = [Moon, BookOpen, Sprout, Palette, BookOpen, Heart]

export function Activities() {
  const [active, setActive] = useState(0)
  const { t, locale } = useI18n()
  const tabs = [...t.activities.items.map((item) => item.title), t.activities.moreLabel]
  const isMore = active === t.activities.items.length
  const current = t.activities.items[active]
  const ActiveIcon = icons[active] ?? Puzzle

  return (
    <section
      id="activities"
      className="section-padding scroll-mt-20 bg-bg md:scroll-mt-28"
      aria-labelledby="activities-heading"
    >
      <div className="container-page">
        <SectionHeading
          id="activities-heading"
          eyebrow={t.activities.eyebrow}
          title={t.activities.title}
          description={t.activities.description}
          align="center"
          className="mb-8 md:mb-12"
        />

        <div className="rounded-[1.75rem] border border-navy/8 bg-white p-3 sm:rounded-[2rem] sm:p-4 md:p-8">
          <div className="grid gap-3 sm:gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)] lg:gap-6">
            <div className="flex flex-col gap-2 sm:gap-3" role="tablist" aria-label={t.activities.tablistLabel}>
              {tabs.map((title, index) => {
                const Icon = icons[index] ?? Sparkles
                const isActive = active === index
                return (
                  <button
                    key={title}
                    type="button"
                    role="tab"
                    aria-selected={isActive}
                    aria-expanded={isActive}
                    aria-controls={`activity-panel-${index}`}
                    id={`activity-tab-${index}`}
                    onClick={() => setActive(index)}
                    className={`flex min-h-14 w-full items-center gap-3 rounded-2xl px-4 py-3 text-start transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 sm:gap-4 sm:px-5 sm:py-5 ${
                      isActive
                        ? 'bg-navy text-white shadow-sm'
                        : 'bg-bg text-navy hover:bg-pastel-yellow/60'
                    }`}
                  >
                    <span
                      className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl sm:h-12 sm:w-12 ${
                        isActive ? 'bg-white/20 text-white' : 'bg-pastel-blue text-primary'
                      }`}
                    >
                      <Icon className="h-5 w-5" aria-hidden="true" />
                    </span>
                    <span className="min-w-0 font-display text-base font-semibold sm:text-lg md:text-xl">
                      {title}
                    </span>
                  </button>
                )
              })}
            </div>

            <div
              id={`activity-panel-${active}`}
              role="tabpanel"
              aria-labelledby={`activity-tab-${active}`}
              className="overflow-hidden rounded-3xl bg-surface p-3 shadow-[0_20px_50px_-15px_rgba(27,42,74,0.12)] sm:p-4 md:p-6"
            >
              <AnimatePresence mode="wait">
                {isMore ? (
                  <motion.ul
                    key={`${locale}-more`}
                    initial={{ opacity: 0, x: locale === 'ar' ? -20 : 20 }}
                    animate={{ opacity: 1, x: 0 }}
                    exit={{ opacity: 0, x: locale === 'ar' ? 16 : -16 }}
                    transition={{ duration: 0.35 }}
                    className="grid gap-3 sm:grid-cols-2"
                  >
                    {t.activities.groups.map((group, index) => {
                      const Icon = groupIcons[index] ?? Sparkles
                      return (
                        <li
                          key={group.title}
                          className="rounded-2xl border border-navy/8 bg-white p-4"
                        >
                          <p className="mb-2 inline-flex items-center gap-2 font-display text-sm font-semibold text-navy">
                            <Icon className="h-4 w-4 text-primary" aria-hidden="true" />
                            {group.title}
                          </p>
                          <ul className="space-y-2">
                            {group.items.map((item) => (
                              <li key={item.title}>
                                <p className="text-sm font-semibold text-navy">{item.title}</p>
                                <p className="text-sm text-muted">{item.description}</p>
                              </li>
                            ))}
                          </ul>
                        </li>
                      )
                    })}
                  </motion.ul>
                ) : (
                  <motion.div
                    key={`${locale}-${current.title}`}
                    initial={{ opacity: 0, x: locale === 'ar' ? -20 : 20 }}
                    animate={{ opacity: 1, x: 0 }}
                    exit={{ opacity: 0, x: locale === 'ar' ? 16 : -16 }}
                    transition={{ duration: 0.35 }}
                    className="grid gap-4 sm:gap-5 md:grid-cols-[1.1fr_0.9fr] md:items-center"
                  >
                    <div className="overflow-hidden rounded-2xl aspect-[4/3]">
                      <img
                        src={activityImages[active]}
                        alt={current.imageAlt}
                        width={900}
                        height={675}
                        loading="lazy"
                        className="h-full w-full object-cover"
                      />
                    </div>
                    <div className="min-w-0">
                      <Badge tone="yellow" className="mb-3">
                        <ActiveIcon className="h-3.5 w-3.5" aria-hidden="true" />
                        {t.activities.featured}
                      </Badge>
                      <h3 className="text-xl sm:text-2xl">{current.title}</h3>
                      <p className="mt-2 text-sm text-muted sm:mt-3 sm:text-base">
                        {current.description}
                      </p>
                    </div>
                  </motion.div>
                )}
              </AnimatePresence>
            </div>
          </div>
        </div>
      </div>
    </section>
  )
}
