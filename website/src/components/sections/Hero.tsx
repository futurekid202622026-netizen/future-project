import { motion } from 'framer-motion'
import { Play, Sparkles } from 'lucide-react'
import { Badge } from '@/components/ui/Badge'
import { Button } from '@/components/ui/Button'
import { useI18n } from '@/i18n/I18nProvider'

const HERO_IMAGE =
  'https://images.unsplash.com/photo-1587654780291-39c9404d746b?auto=format&fit=crop&w=900&q=80'

const container = {
  hidden: { opacity: 0 },
  show: {
    opacity: 1,
    transition: { staggerChildren: 0.12, delayChildren: 0.08 },
  },
}

const fadeUp = {
  hidden: { opacity: 0, y: 28 },
  show: {
    opacity: 1,
    y: 0,
    transition: { duration: 0.55, ease: [0.22, 1, 0.36, 1] as const },
  },
}

const scaleFade = {
  hidden: { opacity: 0, scale: 0.96 },
  show: {
    opacity: 1,
    scale: 1,
    transition: { duration: 0.65, ease: [0.22, 1, 0.36, 1] as const },
  },
}

export function Hero() {
  const { t } = useI18n()

  return (
    <section
      className="relative overflow-hidden bg-bg pt-24 pb-10 sm:pt-28 sm:pb-14 md:pt-36 md:pb-24"
      aria-labelledby="hero-heading"
    >
      <div className="pointer-events-none absolute inset-0" aria-hidden="true">
        <div className="absolute -start-16 top-8 h-48 w-48 rounded-full bg-pastel-pink/50 blur-3xl sm:h-72 sm:w-72" />
        <div className="absolute end-0 top-16 h-52 w-52 rounded-full bg-pastel-blue/40 blur-3xl sm:h-80 sm:w-80" />
      </div>

      <div className="container-page relative grid items-center gap-10 lg:grid-cols-2 lg:gap-16">
        <motion.div
          className="relative order-1 mx-auto w-full max-w-md lg:order-2 lg:max-w-none"
          variants={scaleFade}
          initial="hidden"
          animate="show"
        >
          <div className="relative">
            <img
              src={HERO_IMAGE}
              alt={t.hero.imageAlt}
              width={900}
              height={900}
              loading="eager"
              fetchPriority="high"
              className="aspect-square w-full rounded-[2rem] object-cover shadow-[0_24px_60px_-24px_rgb(22_35_63_/_0.45)] sm:rounded-[2.5rem]"
            />
            <div className="absolute start-4 bottom-4 rounded-2xl bg-white/95 px-4 py-3 shadow-soft backdrop-blur-sm">
              <p className="font-display text-2xl font-bold text-primary" dir="ltr">
                10+
              </p>
              <p className="text-xs font-medium text-muted sm:text-sm">{t.hero.years}</p>
            </div>
            <div className="absolute end-4 top-4 rounded-full bg-navy px-3 py-1.5 text-xs font-semibold text-white shadow-soft">
              {t.hero.safeCaring}
            </div>
          </div>
        </motion.div>

        <motion.div
          className="order-2 flex flex-col items-start lg:order-1"
          variants={container}
          initial="hidden"
          animate="show"
        >
          <motion.div variants={fadeUp}>
            <Badge tone="yellow">
              <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
              <span dir="ltr">{t.hero.eyebrow}</span>
            </Badge>
          </motion.div>

          <motion.h1
            id="hero-heading"
            className="mt-4 max-w-xl text-balance sm:mt-5"
            variants={fadeUp}
          >
            {t.hero.title}
          </motion.h1>

          <motion.p
            className="mt-3 max-w-xl font-display text-lg font-semibold text-navy sm:mt-4 sm:text-xl"
            variants={fadeUp}
          >
            {t.hero.subtitle}
          </motion.p>

          <motion.p
            className="mt-4 max-w-lg text-base text-muted sm:mt-5 md:text-lg"
            variants={fadeUp}
          >
            {t.hero.description}
          </motion.p>

          <motion.div
            className="mt-6 flex w-full flex-col gap-3 sm:mt-8 sm:w-auto sm:flex-row sm:flex-wrap sm:items-center"
            variants={fadeUp}
          >
            <Button to="/#contact" size="lg" className="w-full sm:w-auto">
              {t.hero.enroll}
            </Button>
            <Button to="/#programs" variant="outline" size="lg" className="w-full sm:w-auto">
              <Play className="h-4 w-4 fill-current" aria-hidden="true" />
              {t.hero.programs}
            </Button>
          </motion.div>
        </motion.div>
      </div>
    </section>
  )
}
