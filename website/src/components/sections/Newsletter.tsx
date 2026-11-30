import { useState, type FormEvent } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import { Mail, Sparkles } from 'lucide-react'
import { StarDoodle } from '@/assets/icons/doodles'
import { useI18n } from '@/i18n/I18nProvider'

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

export function Newsletter() {
  const { t } = useI18n()
  const [email, setEmail] = useState('')
  const [status, setStatus] = useState<'idle' | 'success' | 'error'>('idle')
  const [message, setMessage] = useState('')

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!EMAIL_REGEX.test(email.trim())) {
      setStatus('error')
      setMessage(t.newsletter.error)
      return
    }
    setStatus('success')
    setMessage(t.newsletter.success)
    setEmail('')
  }

  return (
    <section className="pb-6 sm:pb-8 md:pb-12" aria-labelledby="newsletter-heading">
      <div className="container-page">
        <div className="relative overflow-hidden rounded-[1.75rem] bg-navy px-4 py-10 text-center text-white sm:rounded-[2.5rem] sm:px-6 sm:py-14 md:px-12 md:py-16">
          <div className="pointer-events-none absolute start-4 top-4 hidden text-primary/80 sm:start-8 sm:top-8 sm:block" aria-hidden="true">
            <Mail className="h-7 w-7 sm:h-8 sm:w-8" />
          </div>
          <div className="pointer-events-none absolute end-4 top-4 hidden text-pastel-yellow sm:end-10 sm:top-10 sm:block" aria-hidden="true">
            <StarDoodle className="h-6 w-6 sm:h-7 sm:w-7" color="#FEF3D6" />
          </div>
          <div className="pointer-events-none absolute bottom-6 start-1/4 hidden text-primary/50 md:block" aria-hidden="true">
            <Sparkles className="h-6 w-6" />
          </div>

          <p className="text-sm font-semibold uppercase tracking-wider text-primary">
            {t.newsletter.label}
          </p>
          <h3 id="newsletter-heading" className="mx-auto mt-3 max-w-xl text-balance text-white">
            {t.newsletter.title}
          </h3>
          <p className="mx-auto mt-3 max-w-md text-sm text-white/70 sm:text-base">
            {t.newsletter.description}
          </p>

          <form
            onSubmit={onSubmit}
            className="mx-auto mt-6 flex w-full max-w-xl flex-col gap-3 sm:mt-8 sm:flex-row sm:rounded-full sm:bg-white/10 sm:p-2"
            noValidate
          >
            <label htmlFor="newsletter-email" className="sr-only">
              {t.newsletter.emailLabel}
            </label>
            <input
              id="newsletter-email"
              type="email"
              autoComplete="email"
              placeholder={t.newsletter.placeholder}
              value={email}
              onChange={(e) => {
                setEmail(e.target.value)
                if (status !== 'idle') setStatus('idle')
              }}
              className="min-h-12 w-full min-w-0 rounded-full border-0 bg-white px-5 py-3.5 text-base text-navy placeholder:text-muted focus:outline-none focus-visible:ring-2 focus-visible:ring-primary sm:flex-1"
              dir="ltr"
            />
            <button
              type="submit"
              className="min-h-12 w-full rounded-full bg-primary px-7 py-3.5 font-display font-semibold text-white transition-colors hover:bg-primary-dark focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 focus-visible:ring-offset-navy sm:w-auto"
            >
              {t.newsletter.submit}
            </button>
          </form>

          <p className="mx-auto mt-4 max-w-md text-xs text-white/55 sm:text-sm">{t.newsletter.privacy}</p>

          <div className="mt-4 min-h-6" aria-live="polite">
            <AnimatePresence mode="wait">
              {status !== 'idle' ? (
                <motion.p
                  key={status}
                  initial={{ opacity: 0, y: 6 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -4 }}
                  className={`text-sm ${status === 'success' ? 'text-pastel-green' : 'text-pastel-pink'}`}
                >
                  {message}
                </motion.p>
              ) : null}
            </AnimatePresence>
          </div>
        </div>
      </div>
    </section>
  )
}
