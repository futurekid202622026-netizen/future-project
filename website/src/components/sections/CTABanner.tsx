import { WhatsAppIcon } from '@/assets/icons/social'
import { CONTACT, whatsappUrl } from '@/lib/data'
import { useI18n } from '@/i18n/I18nProvider'

const BG =
  'https://images.unsplash.com/photo-1503454537195-1dcabb73ffb9?auto=format&fit=crop&w=1600&q=80'

export function CTABanner() {
  const { t, locale } = useI18n()

  return (
    <section
      id="contact"
      className="relative scroll-mt-20 overflow-hidden md:scroll-mt-28"
      aria-labelledby="cta-banner-heading"
    >
      <div className="relative min-h-[380px] sm:min-h-[440px] md:min-h-[500px]">
        <img
          src={BG}
          alt={t.cta.imageAlt}
          width={1600}
          height={900}
          loading="lazy"
          className="absolute inset-0 h-full w-full object-cover"
        />
        <div
          className={`absolute inset-0 ${
            locale === 'ar'
              ? 'bg-gradient-to-l from-navy/92 via-navy/78 to-navy/45'
              : 'bg-gradient-to-r from-navy/92 via-navy/78 to-navy/45'
          }`}
          aria-hidden="true"
        />

        <div className="container-page relative flex min-h-[380px] items-center py-12 sm:min-h-[440px] md:min-h-[500px] md:py-20">
          <div className="w-full max-w-lg rounded-3xl border border-white/10 bg-white p-6 shadow-[0_24px_60px_-18px_rgba(22,35,63,0.45)] sm:p-8 md:p-10 lg:ms-auto">
            <p className="text-sm font-semibold text-primary">{t.cta.bookNow}</p>
            <h3 id="cta-banner-heading" className="mt-2 text-xl text-balance sm:text-2xl md:text-3xl">
              {t.cta.title}
            </h3>
            <p className="mt-3 text-sm text-muted sm:text-base">{t.cta.description}</p>
            <a
              href={whatsappUrl()}
              target="_blank"
              rel="noopener noreferrer"
              className="mt-6 inline-flex min-h-12 w-full items-center justify-center gap-2 rounded-2xl bg-primary px-5 py-3 font-display text-base font-bold text-white shadow-[0_10px_24px_-8px_rgb(255_122_69_/_0.75)] transition hover:bg-primary-dark focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary sm:w-auto sm:text-lg"
            >
              {t.cta.bookVisit}
            </a>
            <a
              href={whatsappUrl()}
              target="_blank"
              rel="noopener noreferrer"
              className="mt-3 inline-flex min-h-12 w-full items-center justify-center gap-3 rounded-2xl bg-navy px-4 py-3 font-display text-base font-bold text-white transition hover:bg-navy/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary sm:w-auto sm:justify-start sm:px-5 sm:text-lg"
              dir="ltr"
            >
              <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-primary text-white">
                <WhatsAppIcon className="h-4 w-4" />
              </span>
              {CONTACT.phoneDisplay}
            </a>
            <p className="mt-3 text-sm text-muted">{t.cta.reassurance}</p>
          </div>
        </div>
      </div>
    </section>
  )
}
