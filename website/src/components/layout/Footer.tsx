import { Link } from 'react-router-dom'
import { Clock3, Mail, MapPin, Phone } from 'lucide-react'
import { FacebookIcon, InstagramIcon, LinkedInIcon, WhatsAppIcon } from '@/assets/icons/social'
import { BrandLogo } from '@/components/layout/BrandLogo'
import { CONTACT, programImages, whatsappUrl } from '@/lib/data'
import { useI18n } from '@/i18n/I18nProvider'

const socials = [
  { label: 'Facebook', href: 'https://www.facebook.com/futurekid', icon: FacebookIcon },
  { label: 'Instagram', href: 'https://www.instagram.com/futurekid', icon: InstagramIcon },
  { label: 'LinkedIn', href: 'https://www.linkedin.com/company/futurekid', icon: LinkedInIcon },
]

export function Footer() {
  const { t } = useI18n()

  const quickLinks = [
    { label: t.nav.home, href: '/' },
    { label: t.nav.about, href: '/#about' },
    { label: t.nav.programs, href: '/#programs' },
    { label: t.nav.activities, href: '/#activities' },
    { label: t.nav.contact, href: '/#contact' },
  ]

  return (
    <footer className="relative mt-6 bg-navy text-white sm:mt-8">
      <div className="container-page grid gap-8 py-10 sm:gap-10 sm:py-14 md:grid-cols-2 lg:grid-cols-4 lg:gap-8">
        <div className="md:col-span-2 lg:col-span-1">
          <Link to="/" className="inline-flex items-center gap-2 font-display text-xl font-semibold sm:text-2xl">
            <BrandLogo className="h-12 w-12 sm:h-14 sm:w-14" />
            {t.brand}
          </Link>
          <p className="mt-4 max-w-xs text-sm leading-relaxed text-white/70">{t.footer.tagline}</p>
          <div className="mt-5 flex gap-3">
            {socials.map(({ label, href, icon: Icon }) => (
              <a
                key={label}
                href={href}
                target="_blank"
                rel="noopener noreferrer"
                aria-label={label}
                className="inline-flex h-11 w-11 items-center justify-center rounded-full bg-white/10 text-white transition-colors hover:bg-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
              >
                <Icon className="h-4 w-4" />
              </a>
            ))}
          </div>
        </div>

        <div>
          <h3 className="font-display text-lg font-semibold text-white">{t.footer.quickLinks}</h3>
          <ul className="mt-4 grid grid-cols-2 gap-x-4 gap-y-2 sm:block sm:space-y-2.5">
            {quickLinks.map((link) => (
              <li key={link.href}>
                <Link
                  to={link.href}
                  className="inline-flex min-h-10 items-center text-sm text-white/70 transition-colors hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                >
                  {link.label}
                </Link>
              </li>
            ))}
          </ul>
        </div>

        <div>
          <h3 className="font-display text-lg font-semibold text-white">{t.footer.ourPrograms}</h3>
          <ul className="mt-4 space-y-2.5">
            {t.programs.items.map((program, index) => (
              <li key={program.slug}>
                <Link
                  to={`/programs/${programImages[index]?.slug ?? program.slug}`}
                  className="inline-flex min-h-10 items-center text-sm text-white/70 transition-colors hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                >
                  {program.title}
                </Link>
              </li>
            ))}
            <li>
              <Link
                to="/#activities"
                className="inline-flex min-h-10 items-center text-sm text-white/70 transition-colors hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
              >
                {t.footer.extraActivities}
              </Link>
            </li>
          </ul>
        </div>

        <div>
          <h3 className="font-display text-lg font-semibold text-white">{t.footer.contact}</h3>
          <ul className="mt-4 space-y-3 text-sm text-white/70">
            {t.contactInfo.addresses.map((address) => (
              <li key={address} className="flex items-start gap-3">
                <MapPin className="mt-0.5 h-4 w-4 shrink-0 text-primary" aria-hidden="true" />
                <span>{address}</span>
              </li>
            ))}
            <li>
              <a
                href={whatsappUrl()}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex min-h-10 items-center gap-3 transition-colors hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                dir="ltr"
              >
                <WhatsAppIcon className="h-4 w-4 shrink-0 text-primary" />
                {CONTACT.phoneDisplay}
              </a>
            </li>
            <li>
              <a
                href={`tel:${CONTACT.phoneSecondary}`}
                className="inline-flex min-h-10 items-center gap-3 transition-colors hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                dir="ltr"
              >
                <Phone className="h-4 w-4 shrink-0 text-primary" aria-hidden="true" />
                {CONTACT.phoneSecondaryDisplay}
              </a>
            </li>
            <li>
              <a
                href={`mailto:${CONTACT.email}`}
                className="inline-flex min-h-10 items-center gap-3 break-all transition-colors hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                dir="ltr"
              >
                <Mail className="h-4 w-4 shrink-0 text-primary" aria-hidden="true" />
                {CONTACT.email}
              </a>
            </li>
            <li className="flex gap-3">
              <Clock3 className="mt-0.5 h-4 w-4 shrink-0 text-primary" aria-hidden="true" />
              <span>{t.contactInfo.hours}</span>
            </li>
          </ul>
        </div>
      </div>

      <div className="border-t border-white/10">
        <div className="container-page flex flex-col items-center justify-between gap-3 py-5 text-center text-sm text-white/55 sm:text-start md:flex-row">
          <p>
            © {new Date().getFullYear()} {t.brand}. {t.footer.rights}
          </p>
          <div className="flex flex-wrap items-center justify-center gap-4 sm:gap-5">
            <Link
              to="/privacy"
              className="inline-flex min-h-10 items-center hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
            >
              {t.footer.privacy}
            </Link>
            <Link
              to="/terms"
              className="inline-flex min-h-10 items-center hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
            >
              {t.footer.terms}
            </Link>
          </div>
        </div>
      </div>
    </footer>
  )
}
