import Image from 'next/image'
import Link from 'next/link'
import { notFound } from 'next/navigation'
import {
  ArrowLeft,
  Blocks,
  BookOpen,
  Clock3,
  Heart,
  Mail,
  MapPin,
  Phone,
  Users,
} from 'lucide-react'
import { EnquiryForm } from './enquiry-form'
import {
  getPublicSite,
  siteLabels,
  sitePath,
  type Locale,
  type SiteContent,
} from '@/lib/public-site'

const illustrativePhotos = [
  '/media/site-a/play.webp',
  '/media/site-a/create.webp',
  '/media/site-a/discover.webp',
]

/** The original drawing is a placeholder. An editor's own CMS image always wins. */
function contentPhoto(imageUrl: string | null | undefined, fallback: string) {
  const src = imageUrl && imageUrl !== '/media/hero.svg' ? imageUrl : fallback
  return { src, illustrative: src.startsWith('/media/site-a/') }
}

function DirectionArrow({ reverse = false }: { reverse?: boolean }) {
  return (
    <ArrowLeft
      aria-hidden
      className={`size-4 shrink-0 ${reverse ? 'rotate-180 ltr:rotate-0' : 'ltr:rotate-180'}`}
    />
  )
}

function ContentCards({
  items,
  locale,
  base,
  section = false,
}: {
  items: SiteContent[]
  locale: Locale
  base?: string
  section?: boolean
}) {
  const t = siteLabels[locale]
  const compact = base === 'programs'
  const Heading = section ? 'h3' : 'h2'
  const hasIllustrations = items.some(
    (item, index) => contentPhoto(item.imageUrl, illustrativePhotos[index % 3]!).illustrative,
  )
  return (
    <>
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
        {items.map((item, index) => {
          const photo = contentPhoto(item.imageUrl, illustrativePhotos[index % 3]!)
          return (
            <article
              key={item.id}
              className={`group flex min-w-0 overflow-hidden rounded-2xl border border-border bg-surface shadow-[0_4px_18px_-12px_rgb(22_35_63/0.25)] ${compact ? 'flex-row' : 'flex-col'}`}
            >
              <div
                className={`relative shrink-0 overflow-hidden bg-(--public-sage) ${compact ? 'min-h-36 w-28 sm:w-32' : 'aspect-[16/10]'}`}
              >
                <Image
                  src={photo.src}
                  alt=""
                  fill
                  sizes={
                    compact ? '128px' : '(max-width: 640px) 100vw, (max-width: 1280px) 50vw, 400px'
                  }
                  className="object-cover motion-safe:transition-transform motion-safe:duration-300 motion-safe:group-hover:scale-[1.03]"
                />
              </div>
              <div className={`flex min-w-0 flex-1 flex-col ${compact ? 'p-4' : 'p-5 sm:p-6'}`}>
                <Heading className="text-lg leading-relaxed font-bold break-words">
                  {item[locale].title}
                </Heading>
                {item[locale].summary ? (
                  <p className="mt-2 flex-1 text-sm leading-6 break-words text-muted">
                    {item[locale].summary}
                  </p>
                ) : null}
                {base ? (
                  <Link
                    href={sitePath(locale, `${base}/${item.slug}`)}
                    className="mt-3 inline-flex min-h-11 items-center justify-between gap-3 text-sm font-semibold underline-offset-4 hover:underline"
                  >
                    <span>
                      {t.more}
                      <span className="sr-only"> — {item[locale].title}</span>
                    </span>
                    <DirectionArrow />
                  </Link>
                ) : item[locale].body ? (
                  <details className="mt-3 text-sm">
                    <summary className="min-h-11 cursor-pointer content-center font-semibold underline-offset-4 hover:underline">
                      {t.more}
                      <span className="sr-only"> — {item[locale].title}</span>
                    </summary>
                    <PlainBody body={item[locale].body} compact />
                  </details>
                ) : null}
              </div>
            </article>
          )
        })}
      </div>
      {hasIllustrations ? (
        <p className="mt-3 text-end text-xs text-muted">{t.illustrativeImages}</p>
      ) : null}
    </>
  )
}

function PlainBody({ body, compact = false }: { body: string; compact?: boolean }) {
  return (
    <div
      className={`${compact ? 'mt-3 text-sm' : 'mt-7 text-base'} space-y-5 leading-8 break-words text-muted`}
    >
      {body
        .split(/\n\s*\n/)
        .filter(Boolean)
        .map((paragraph, index) => (
          <p key={index} className="whitespace-pre-line">
            {paragraph}
          </p>
        ))}
    </div>
  )
}

function PageIntro({
  title,
  summary,
  section = false,
  eyebrow,
}: {
  title: string
  summary: string
  section?: boolean
  eyebrow?: string
}) {
  const Heading = section ? 'h2' : 'h1'
  return (
    <div className="mb-7 max-w-3xl sm:mb-9">
      {eyebrow ? <p className="public-eyebrow mb-3">{eyebrow}</p> : null}
      <Heading
        className={`${section ? 'text-2xl sm:text-3xl' : 'text-3xl sm:text-4xl lg:text-5xl'} font-bold leading-snug break-words`}
      >
        {title}
      </Heading>
      {summary ? <p className="mt-3 max-w-2xl text-base leading-8 text-muted">{summary}</p> : null}
    </div>
  )
}

function VisitCallout({ locale }: { locale: Locale }) {
  const t = siteLabels[locale]
  return (
    <section className="public-container public-section">
      <div className="relative overflow-hidden rounded-3xl bg-brand-navy px-6 py-8 text-brand-cream sm:p-10">
        <div
          aria-hidden
          className="pointer-events-none absolute -end-16 -bottom-32 size-72 rounded-full border-[48px] border-white/5"
        />
        <div className="relative flex flex-col gap-6 lg:flex-row lg:items-center lg:justify-between lg:gap-12">
          <div className="max-w-2xl">
            <h2 className="text-2xl font-bold sm:text-3xl">{t.visitTitle}</h2>
            <p className="mt-3 leading-8 text-brand-cream/90">{t.visitBody}</p>
          </div>
          <Link
            href={sitePath(locale, 'visit')}
            className="public-button shrink-0 self-start lg:self-center"
          >
            {t.visit}
            <DirectionArrow />
          </Link>
        </div>
      </div>
    </section>
  )
}

export async function SitePage({ locale, parts = [] }: { locale: Locale; parts?: string[] }) {
  const t = siteLabels[locale]
  const site = await getPublicSite()
  // The proxy serves 503 when no snapshot exists. Never turn an outage into a missing route.
  if (!site) throw new Error('Public site temporarily unavailable')
  const path = parts.join('/')
  const listKinds = { programs: 'program', activities: 'activity', blog: 'article' } as const
  const knownPage =
    ['about', 'teachers', 'privacy', 'terms'].includes(path) ||
    (parts.length === 1 &&
      site.content.some((item) => item.kind === 'page' && item.slug === path && item.published))
  const isList = path in listKinds
  const isDetail = parts.length === 2 && ['programs', 'blog'].includes(parts[0] ?? '')
  const isContact = path === 'contact' || path === 'visit'
  if (path && !knownPage && !isList && !isDetail && !isContact) notFound()
  const content = site.content.filter((item) => item.published)
  const programs = content.filter((item) => item.kind === 'program')
  const activities = content.filter((item) => item.kind === 'activity')

  if (!path) {
    const homeItem = content.find((item) => item.kind === 'page' && item.slug === 'home')
    const home = homeItem?.[locale]
    const heroPhoto = contentPhoto(homeItem?.imageUrl, '/media/site-a/hero.webp')
    const discoveryPhoto = contentPhoto(activities[0]?.imageUrl, '/media/site-a/discover.webp')
    return (
      <>
        <section className="public-container grid items-center gap-8 py-8 sm:gap-10 sm:py-10 lg:grid-cols-[0.95fr_1.05fr] lg:gap-12">
          <div className="min-w-0 text-center lg:text-start">
            <p className="public-eyebrow mb-4">{t.eyebrow}</p>
            <h1 className="text-[2rem] leading-[1.35] font-bold break-words sm:text-4xl xl:text-[3.25rem]">
              {home?.title ?? t.hero}
            </h1>
            <p className="mx-auto mt-4 max-w-xl text-base leading-8 text-muted lg:mx-0 lg:text-lg">
              {home?.summary ?? t.intro}
            </p>
            {home?.body ? <PlainBody body={home.body} compact /> : null}
            <div className="mt-6 flex flex-col justify-center gap-3 sm:flex-row lg:justify-start">
              <Link className="public-button" href={sitePath(locale, 'visit')}>
                {t.visit}
                <DirectionArrow />
              </Link>
              <Link
                className="public-button public-button-secondary"
                href={sitePath(locale, 'programs')}
              >
                {t.allPrograms}
              </Link>
            </div>
            <p className="mt-3 text-xs leading-6 text-muted sm:text-sm">{t.visitConfirmation}</p>
          </div>
          <figure className="relative min-w-0">
            <div
              aria-hidden
              className="absolute start-0 top-8 bottom-7 w-3/4 -translate-x-3 rounded-[2.5rem] bg-(--public-sage) rtl:translate-x-3"
            />
            <div className="relative overflow-hidden rounded-3xl rounded-ss-[3.5rem] rounded-ee-[3.5rem] bg-(--public-sage)">
              <Image
                src={heroPhoto.src}
                alt={heroPhoto.src === '/media/site-a/hero.webp' ? t.heroImageAlt : ''}
                width={1200}
                height={1000}
                preload
                className="aspect-[6/5] w-full object-cover"
                sizes="(max-width: 1023px) calc(100vw - 40px), 600px"
              />
            </div>
            {heroPhoto.illustrative ? (
              <figcaption className="relative mt-2 text-end text-xs text-muted">
                {t.illustrativeImages}
              </figcaption>
            ) : null}
          </figure>
        </section>

        <div className="public-container">
          <ul className="grid grid-cols-3 rounded-2xl bg-(--public-sage) px-2 py-4 sm:px-5 sm:py-5">
            {[
              { label: t.careBenefit, Icon: Heart },
              { label: t.playBenefit, Icon: Blocks },
              { label: t.familyBenefit, Icon: Users },
            ].map(({ label, Icon }) => (
              <li
                key={label}
                className="flex min-w-0 flex-col items-center justify-center gap-2 px-2 text-center text-xs leading-6 font-semibold not-first:border-s not-first:border-brand-navy/15 sm:flex-row sm:gap-3 sm:text-base"
              >
                <Icon
                  aria-hidden
                  className="size-6 shrink-0 stroke-[1.5] text-[#42573b] sm:size-7"
                />
                <span>{label}</span>
              </li>
            ))}
          </ul>
        </div>

        <section className="public-container public-section">
          <PageIntro
            title={t.programIntro}
            summary={t.programSummary}
            section
            eyebrow={t.programs}
          />
          {programs.length ? (
            <ContentCards items={programs} locale={locale} base="programs" section />
          ) : (
            <p className="rounded-2xl border border-border bg-surface p-6 text-muted">
              {t.noPrograms}
            </p>
          )}
        </section>

        <section className="public-container pb-4">
          <div className="grid overflow-hidden rounded-3xl bg-[#f3dfcc] md:grid-cols-[1fr_1fr]">
            <div className="flex flex-col justify-center px-6 py-8 sm:p-10">
              <p className="public-eyebrow mb-3">{t.activities}</p>
              <h2 className="text-2xl leading-snug font-bold sm:text-3xl">{t.discoverDay}</h2>
              <p className="mt-4 max-w-lg leading-8 text-muted">{t.activityIntro}</p>
              <Link
                href={sitePath(locale, 'activities')}
                className="mt-5 inline-flex min-h-11 items-center gap-3 self-start font-semibold underline-offset-4 hover:underline"
              >
                {t.allActivities}
                <DirectionArrow />
              </Link>
            </div>
            <figure className="relative min-h-60 overflow-hidden sm:min-h-72">
              <Image
                src={discoveryPhoto.src}
                alt={
                  discoveryPhoto.src === '/media/site-a/discover.webp' ? t.discoveryImageAlt : ''
                }
                fill
                sizes="(max-width: 767px) 100vw, 600px"
                className="object-cover"
              />
              {discoveryPhoto.illustrative ? (
                <figcaption className="absolute end-3 bottom-3 rounded-full bg-white/95 px-3 py-1 text-xs text-brand-navy">
                  {t.illustrativeImages}
                </figcaption>
              ) : null}
            </figure>
          </div>
        </section>

        <section className="public-container public-section grid gap-6 md:grid-cols-2 md:gap-12">
          {[
            { title: t.approach, body: t.approachBody, Icon: Heart },
            { title: t.family, body: t.familyBody, Icon: BookOpen },
          ].map(({ title, body, Icon }, index) => (
            <article key={title} className="flex items-start gap-4">
              <span className="grid size-12 shrink-0 place-items-center rounded-2xl bg-surface text-[#42573b]">
                <Icon className="size-6 stroke-[1.5]" aria-hidden />
              </span>
              <div className="min-w-0">
                <h2 className="text-xl font-bold">{title}</h2>
                <p className="mt-3 leading-8 text-muted">{body}</p>
                {index === 1 ? (
                  /* eslint-disable-next-line @next/next/no-html-link-for-pages -- A full navigation restores the Arabic language of the family portal. */
                  <a
                    href="/portal"
                    className="mt-3 inline-flex min-h-11 items-center gap-3 text-sm font-semibold underline-offset-4 hover:underline"
                  >
                    {t.familyPortal}
                    <DirectionArrow />
                  </a>
                ) : null}
              </div>
            </article>
          ))}
        </section>

        {activities.length ? (
          <section className="public-container pb-2">
            <PageIntro title={t.activities} summary={t.activityIntro} section />
            <ContentCards items={activities.slice(0, 3)} locale={locale} section />
            <Link
              href={sitePath(locale, 'activities')}
              className="mt-4 inline-flex min-h-11 items-center gap-3 font-semibold underline-offset-4 hover:underline"
            >
              {t.allActivities}
              <DirectionArrow />
            </Link>
          </section>
        ) : null}

        <VisitCallout locale={locale} />

        <section className="public-container pb-12">
          <div className="grid gap-6 rounded-2xl border border-border bg-surface p-6 md:grid-cols-[0.85fr_1.15fr] md:gap-12 sm:p-8">
            <div>
              <span className="mb-4 grid size-11 place-items-center rounded-xl bg-(--public-sage)">
                <Mail aria-hidden className="size-5" />
              </span>
              <h2 className="text-xl font-bold">{t.newsletter}</h2>
              <p className="mt-3 text-sm leading-7 text-muted">{t.newsletterBody}</p>
            </div>
            <EnquiryForm locale={locale} newsletter />
          </div>
        </section>
      </>
    )
  }

  if (isContact) {
    const settings = site.settings
    const address = locale === 'ar' ? settings.addressAr : settings.addressEn
    const hours = locale === 'ar' ? settings.hoursAr : settings.hoursEn
    return (
      <section className="public-container public-section">
        <PageIntro
          title={path === 'visit' ? t.visit : t.contact}
          summary={path === 'visit' ? t.visitBody : t.contactIntro}
          eyebrow="FUTURE KID ACADEMY"
        />
        <div className="grid items-start gap-6 lg:grid-cols-[0.8fr_1.2fr] lg:gap-10">
          <aside className="rounded-3xl bg-(--public-sage) p-6 sm:p-8">
            <h2 className="text-xl font-bold">{t.contactDetails}</h2>
            <dl className="mt-6 space-y-6">
              {address ? (
                <div>
                  <dt className="flex items-center gap-2 text-sm font-semibold">
                    <MapPin aria-hidden className="size-4" />
                    {t.address}
                  </dt>
                  <dd className="mt-2 leading-8 whitespace-pre-line">{address}</dd>
                </div>
              ) : null}
              {hours ? (
                <div>
                  <dt className="flex items-center gap-2 text-sm font-semibold">
                    <Clock3 aria-hidden className="size-4" />
                    {t.openingHours}
                  </dt>
                  <dd className="mt-2 leading-7 whitespace-pre-line">{hours}</dd>
                </div>
              ) : null}
              {settings.phone || settings.secondaryPhone ? (
                <div>
                  <dt className="flex items-center gap-2 text-sm font-semibold">
                    <Phone aria-hidden className="size-4" />
                    {t.phone}
                  </dt>
                  <dd className="mt-1 flex flex-col items-start">
                    {[...new Set([settings.phone, settings.secondaryPhone].filter(Boolean))].map(
                      (phone) => (
                        <a
                          key={phone}
                          href={`tel:${phone}`}
                          dir="ltr"
                          className="inline-flex min-h-11 items-center font-medium underline-offset-4 hover:underline"
                        >
                          {phone}
                        </a>
                      ),
                    )}
                  </dd>
                </div>
              ) : null}
              {settings.email ? (
                <div>
                  <dt className="flex items-center gap-2 text-sm font-semibold">
                    <Mail aria-hidden className="size-4" />
                    {t.email}
                  </dt>
                  <dd className="mt-1">
                    <a
                      href={`mailto:${settings.email}`}
                      dir="ltr"
                      className="inline-flex min-h-11 items-center break-all underline-offset-4 hover:underline"
                    >
                      {settings.email}
                    </a>
                  </dd>
                </div>
              ) : null}
            </dl>
            {settings.whatsapp ? (
              <a
                target="_blank"
                rel="noopener noreferrer"
                href={`https://wa.me/${settings.whatsapp.replace(/\D/g, '')}`}
                className="public-button public-button-secondary mt-6"
              >
                WhatsApp
                <DirectionArrow />
              </a>
            ) : null}
          </aside>
          <div className="rounded-3xl border border-border bg-surface p-6 shadow-[0_8px_30px_-20px_rgb(22_35_63/0.2)] sm:p-8">
            <h2 className="mb-6 text-xl font-bold">
              {path === 'visit' ? t.visitRequest : t.contactRequest}
            </h2>
            <EnquiryForm locale={locale} initialKind={path === 'visit' ? 'visit' : 'contact'} />
          </div>
        </div>
      </section>
    )
  }

  if (isList) {
    const kind = listKinds[path as keyof typeof listKinds]
    const items = content.filter((item) => item.kind === kind)
    const title = t[path as keyof typeof listKinds]
    return (
      <>
        <section className="public-container public-section">
          <PageIntro
            title={title}
            summary={
              path === 'activities'
                ? t.activityIntro
                : path === 'programs'
                  ? t.programSummary
                  : t.journalIntro
            }
            eyebrow="FUTURE KID ACADEMY"
          />
          {items.length ? (
            <ContentCards
              items={items}
              locale={locale}
              base={path === 'activities' ? undefined : path}
            />
          ) : (
            <p className="rounded-2xl border border-border bg-surface p-6 text-muted">
              {path === 'blog' ? t.noPosts : path === 'activities' ? t.noActivities : t.noPrograms}
            </p>
          )}
        </section>
        {path === 'programs' ? <VisitCallout locale={locale} /> : null}
      </>
    )
  }

  const kind = isDetail ? (parts[0] === 'programs' ? 'program' : 'article') : 'page'
  const item = content.find(
    (entry) => entry.kind === kind && entry.slug === (isDetail ? parts[1] : path),
  )
  if (!item) notFound()
  return (
    <>
      <article className="public-container public-section">
        <div className="mx-auto max-w-4xl">
          {isDetail ? (
            <Link
              href={sitePath(locale, parts[0])}
              className="mb-5 inline-flex min-h-11 items-center gap-2 text-sm font-semibold text-muted underline-offset-4 hover:underline"
            >
              <DirectionArrow reverse />
              {kind === 'program' ? t.backToPrograms : t.backToJournal}
            </Link>
          ) : null}
          <PageIntro
            title={item[locale].title}
            summary={item[locale].summary}
            eyebrow="FUTURE KID ACADEMY"
          />
          {item.imageUrl ? (
            <figure>
              <Image
                src={item.imageUrl}
                width={1200}
                height={750}
                alt=""
                sizes="(max-width: 900px) 100vw, 896px"
                className="max-h-[32rem] w-full rounded-3xl object-cover"
              />
              {item.imageUrl.startsWith('/media/site-a/') ? (
                <figcaption className="mt-2 text-end text-xs text-muted">
                  {t.illustrativeImages}
                </figcaption>
              ) : null}
            </figure>
          ) : null}
          <PlainBody body={item[locale].body} />
        </div>
      </article>
      {kind === 'program' ? <VisitCallout locale={locale} /> : null}
    </>
  )
}
