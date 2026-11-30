import { motion, useMotionValueEvent } from 'framer-motion'
import { useState } from 'react'
import { useCountUp } from '@/hooks/useCountUp'
import { statsMeta } from '@/lib/data'
import { useI18n } from '@/i18n/I18nProvider'

function StatBadge({
  value,
  suffix,
  label,
  tone,
  index,
}: {
  value: number
  suffix: string
  label: string
  tone: string
  index: number
}) {
  const { ref, rounded } = useCountUp(value)
  const [display, setDisplay] = useState(0)

  useMotionValueEvent(rounded, 'change', (latest) => {
    setDisplay(latest)
  })

  return (
    <motion.li
      className="flex justify-center"
      initial={{ opacity: 0, y: 24 }}
      whileInView={{ opacity: 1, y: 0 }}
      viewport={{ once: true, amount: 0.3 }}
      transition={{ duration: 0.45, delay: index * 0.08 }}
    >
      <div
        className={`flex aspect-square w-full max-w-[140px] flex-col items-center justify-center rounded-3xl ${tone} px-3 text-center shadow-[0_16px_40px_-20px_rgb(22_35_63_/_0.16)] sm:max-w-[160px] sm:px-4 md:max-w-[180px]`}
      >
        <p className="font-display text-3xl font-bold text-navy sm:text-4xl md:text-5xl" dir="ltr">
          <span ref={ref}>{display}</span>
          {suffix}
        </p>
        <p className="mt-1 text-xs font-medium leading-snug text-muted sm:mt-2 sm:text-sm">
          {label}
        </p>
      </div>
    </motion.li>
  )
}

export function StatsCounter() {
  const { t } = useI18n()

  return (
    <section className="bg-surface py-10 sm:py-14 md:py-20" aria-label={t.stats.ariaLabel}>
      <div className="container-page">
        <ul className="grid grid-cols-2 gap-3 sm:gap-6 lg:grid-cols-4 lg:gap-8">
          {statsMeta.map((stat, index) => (
            <StatBadge
              key={t.stats.items[index].label}
              value={stat.value}
              suffix={stat.suffix}
              label={t.stats.items[index].label}
              tone={stat.tone}
              index={index}
            />
          ))}
        </ul>
      </div>
    </section>
  )
}
