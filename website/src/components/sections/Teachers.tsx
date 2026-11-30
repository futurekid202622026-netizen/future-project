import { motion } from 'framer-motion'
import { SectionHeading } from '@/components/ui/SectionHeading'
import { nameInitials, teacherRings, teacherTones } from '@/lib/data'
import { useI18n } from '@/i18n/I18nProvider'

export function Teachers() {
  const { t } = useI18n()

  return (
    <section
      id="teachers"
      className="section-padding scroll-mt-20 bg-bg md:scroll-mt-28"
      aria-labelledby="teachers-heading"
    >
      <div className="container-page">
        <SectionHeading
          id="teachers-heading"
          eyebrow={t.teachers.eyebrow}
          title={t.teachers.title}
          align="center"
          className="mb-8 md:mb-12"
        />

        <ul className="grid grid-cols-1 gap-4 sm:grid-cols-2 sm:gap-5 lg:grid-cols-3">
          {t.teachers.items.map((teacher, index) => (
            <motion.li
              key={teacher.name}
              className="min-w-0"
              initial={{ opacity: 0, y: 20 }}
              whileInView={{ opacity: 1, y: 0 }}
              viewport={{ once: true, amount: 0.3 }}
              transition={{ duration: 0.45, delay: (index % 6) * 0.06 }}
            >
              <article className="flex h-full flex-col items-center rounded-3xl border border-navy/8 bg-white p-5 text-center shadow-[0_16px_40px_-20px_rgb(22_35_63_/_0.18)] sm:p-6">
                <div
                  className={`mb-4 flex h-24 w-24 items-center justify-center rounded-full font-display text-2xl font-bold text-navy ring-4 ${teacherTones[index]} ${teacherRings[index]} sm:mb-5 sm:h-28 sm:w-28`}
                  aria-hidden="true"
                >
                  {nameInitials(teacher.name)}
                </div>
                <h3 className="text-lg sm:text-xl">{teacher.name}</h3>
                <p className="mt-1 text-sm text-muted">{teacher.role}</p>
                {teacher.quote ? (
                  <p className="mt-3 text-sm leading-relaxed text-navy/80">“{teacher.quote}”</p>
                ) : null}
              </article>
            </motion.li>
          ))}
        </ul>
      </div>
    </section>
  )
}
