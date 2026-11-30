import { motion } from 'framer-motion'
import {
  BookOpen,
  HeartHandshake,
  ShieldCheck,
  Users,
  type LucideIcon,
} from 'lucide-react'
import { featureTones } from '@/lib/data'
import { useI18n } from '@/i18n/I18nProvider'

const icons: LucideIcon[] = [BookOpen, Users, ShieldCheck, HeartHandshake]

export function FeatureStrip() {
  const { t } = useI18n()

  return (
    <section
      className="relative z-10 -mt-2 pb-10 sm:-mt-4 sm:pb-14 md:-mt-8 md:pb-20"
      aria-label={t.features.ariaLabel}
    >
      <div className="container-page">
        <ul className="grid grid-cols-1 gap-3 sm:grid-cols-2 sm:gap-4 lg:grid-cols-4">
          {t.features.items.map((feature, index) => {
            const Icon = icons[index]
            return (
              <motion.li
                key={feature.label}
                initial={{ opacity: 0, y: 20 }}
                whileInView={{ opacity: 1, y: 0 }}
                viewport={{ once: true, amount: 0.3 }}
                transition={{ duration: 0.45, delay: index * 0.08 }}
              >
                <motion.article
                  className={`flex h-full min-h-11 items-center gap-3 rounded-3xl border border-navy/8 ${featureTones[index]} p-4 shadow-[0_16px_40px_-20px_rgb(22_35_63_/_0.18)] sm:gap-4 sm:p-5`}
                  whileHover={{ y: -6 }}
                  transition={{ type: 'spring', stiffness: 320, damping: 22 }}
                >
                  <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-surface text-primary shadow-sm sm:h-12 sm:w-12">
                    <Icon className="h-5 w-5" aria-hidden="true" />
                  </span>
                  <div className="min-w-0">
                    <h3 className="font-display text-base font-semibold text-navy sm:text-lg">
                      {feature.label}
                    </h3>
                    <p className="mt-0.5 text-sm text-muted">{feature.description}</p>
                  </div>
                </motion.article>
              </motion.li>
            )
          })}
        </ul>
      </div>
    </section>
  )
}
