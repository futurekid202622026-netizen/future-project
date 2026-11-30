import Image from 'next/image'
import Link from 'next/link'
import { headers } from 'next/headers'
import type { ReactNode } from 'react'
import { ArrowUpLeft, Mail, MapPin, Phone, UserRound } from 'lucide-react'
import { SiteLanguageSwitcher, SiteNav } from '@/components/site-nav'
import { getPublicSite, siteLabels, sitePath, type Locale } from '@/lib/public-site'
import './site.css'

export default async function SiteLayout({ children }: { children: ReactNode }) {
  const requestHeaders = await headers()
  const locale: Locale = requestHeaders.get('x-site-locale') === 'en' ? 'en' : 'ar'
  const t = siteLabels[locale]
  const site = await getPublicSite()
  const links = (['programs', 'activities', 'about', 'contact'] as const).map((key) => ({
    href: sitePath(locale, key),
    label: t[key],
  }))
  const address = locale === 'ar' ? site?.settings.addressAr : site?.settings.addressEn
  const hours = locale === 'ar' ? site?.settings.hoursAr : site?.settings.hoursEn
  return (
    <div className="site public-site min-h-dvh" lang={locale} dir={locale === 'ar' ? 'rtl' : 'ltr'}>
      <a
        href="#site-main"
        className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:start-2 focus:z-50 focus:rounded-xl focus:bg-surface focus:p-3"
      >
        {t.skip}
      </a>
      <header className="public-header">
        <div className="public-container public-header-inner">
          <Link href={sitePath(locale)} aria-label="Future Kid Academy" className="public-brand">
            <Image src="/media/logo.png" alt="" width={76} height={76} className="public-logo" />
          </Link>
          <div className="public-header-actions">
            <SiteLanguageSwitcher locale={locale} />
            {/* eslint-disable-next-line @next/next/no-html-link-for-pages -- Reload the document to restore the account area's Arabic language and direction. */}
            <a href="/login" title={t.login} aria-label={t.login} className="public-login">
              <UserRound aria-hidden className="size-5" />
              <span>{t.signIn}</span>
            </a>
            <Link href={sitePath(locale, 'visit')} className="public-button public-header-visit">
              {t.visit}
            </Link>
          </div>
          <SiteNav links={links} menuLabel={t.menu} />
        </div>
      </header>
      <main id="site-main" tabIndex={-1}>
        {children}
      </main>
      {site && process.env.PUBLIC_BASE_URL ? (
        <script
          type="application/ld+json"
          nonce={requestHeaders.get('x-nonce') ?? undefined}
          dangerouslySetInnerHTML={{
            __html: JSON.stringify({
              '@context': 'https://schema.org',
              '@type': 'EducationalOrganization',
              name: 'Future Kid Academy',
              url: process.env.PUBLIC_BASE_URL,
              logo: new URL('/media/logo.png', process.env.PUBLIC_BASE_URL).href,
              telephone: site.settings.phone,
              ...(site.settings.email ? { email: site.settings.email } : {}),
              address: locale === 'ar' ? site.settings.addressAr : site.settings.addressEn,
              sameAs: [site.settings.facebookUrl, site.settings.instagramUrl].filter(Boolean),
            }).replace(/</g, '\\u003c'),
          }}
        />
      ) : null}
      <footer className="public-footer">
        <div className="public-container public-footer-grid">
          <div>
            <Link href={sitePath(locale)} className="public-footer-brand">
              <Image src="/media/logo.png" alt="" width={60} height={60} />
              <span>Future Kid Academy</span>
            </Link>
            <p className="mt-4 max-w-sm text-sm leading-7 text-muted">{t.intro}</p>
            <Link href={sitePath(locale, 'visit')} className="public-footer-visit">
              {t.visit}
              <ArrowUpLeft aria-hidden className="size-4 ltr:rotate-90" />
            </Link>
          </div>
          <div>
            <h2 className="public-footer-heading">
              {locale === 'ar' ? 'اكتشف الأكاديمية' : 'Explore the academy'}
            </h2>
            <nav
              aria-label={locale === 'ar' ? 'روابط إضافية' : 'Additional links'}
              className="public-footer-links"
            >
              {[
                ...links,
                { href: sitePath(locale, 'teachers'), label: t.teachers },
                { href: sitePath(locale, 'blog'), label: t.blog },
                { href: sitePath(locale, 'privacy'), label: t.privacy },
                { href: sitePath(locale, 'terms'), label: t.terms },
              ].map((link) => (
                <Link key={link.href} href={link.href} className="public-footer-link">
                  {link.label}
                </Link>
              ))}
              {/* eslint-disable-next-line @next/next/no-html-link-for-pages -- Account pages need a full navigation to restore the Arabic root language. */}
              <a href="/login" className="public-footer-link col-span-2">
                {t.login}
              </a>
            </nav>
          </div>
          <div className="public-footer-contact">
            <h2 className="public-footer-heading">{t.contact}</h2>
            {address ? (
              <p className="public-contact-line">
                <MapPin aria-hidden className="mt-1 size-4 shrink-0" />
                <span className="whitespace-pre-line">{address}</span>
              </p>
            ) : null}
            {hours ? <p className="whitespace-pre-line leading-7 text-muted">{hours}</p> : null}
            {site?.settings.phone ? (
              <a
                href={`tel:${site.settings.phone}`}
                dir="ltr"
                className="public-contact-line public-footer-link"
              >
                <Phone aria-hidden className="size-4 shrink-0" />
                {site.settings.phone}
              </a>
            ) : null}
            {site?.settings.email ? (
              <a
                href={`mailto:${site.settings.email}`}
                dir="ltr"
                className="public-contact-line public-footer-link break-all"
              >
                <Mail aria-hidden className="size-4 shrink-0" />
                {site.settings.email}
              </a>
            ) : null}
            {[
              { url: site?.settings.facebookUrl, label: 'Facebook' },
              { url: site?.settings.instagramUrl, label: 'Instagram' },
            ]
              .filter((social) => social.url)
              .map(({ url, label }) => (
                <a
                  key={url}
                  href={url!}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="public-footer-link"
                >
                  {label}
                </a>
              ))}
          </div>
        </div>
        <p className="public-footer-copyright">
          © {new Date().getFullYear()} Future Kid Academy. {t.rights}
        </p>
      </footer>
    </div>
  )
}
