export type Locale = 'en' | 'ar'

export type ScheduleTabKey = 'playGroup' | 'pre' | 'kg1' | 'kg2'

export type Translations = {
  brand: string
  skipToContent: string
  nav: {
    home: string
    about: string
    programs: string
    activities: string
    teachers: string
    blog: string
    contact: string
    bookVisit: string
    openMenu: string
    closeMenu: string
  }
  lang: {
    switchTo: string
    en: string
    ar: string
  }
  seo: {
    homeTitle: string
    homeDescription: string
  }
  hero: {
    eyebrow: string
    title: string
    subtitle: string
    description: string
    enroll: string
    programs: string
    years: string
    safeCaring: string
    imageAlt: string
  }
  features: {
    ariaLabel: string
    items: Array<{ label: string; description: string }>
  }
  programs: {
    eyebrow: string
    title: string
    description: string
    learnMore: string
    items: Array<{
      slug: string
      title: string
      ageRange: string
      description: string
      imageAlt: string
    }>
  }
  whyChoose: {
    eyebrow: string
    title: string
    description: string
    awardTitle: string
    awardSubtitle: string
    bookVisit: string
    imageAlt: string
    benefits: Array<{ label: string; text: string }>
  }
  stats: {
    ariaLabel: string
    items: Array<{ label: string }>
  }
  activities: {
    eyebrow: string
    title: string
    description: string
    featured: string
    tablistLabel: string
    moreLabel: string
    items: Array<{ title: string; description: string; imageAlt: string }>
    groups: Array<{
      title: string
      items: Array<{ title: string; description: string }>
    }>
  }
  schedule: {
    eyebrow: string
    title: string
    description: string
    tablistLabel: string
    tabs: Record<ScheduleTabKey, string>
    slots: Record<
      ScheduleTabKey,
      Array<{ time: string; label: string; description: string }>
    >
  }
  cta: {
    bookNow: string
    title: string
    description: string
    bookVisit: string
    reassurance: string
    imageAlt: string
  }
  teachers: {
    eyebrow: string
    title: string
    prev: string
    next: string
    items: Array<{ name: string; role: string; quote: string; imageAlt: string }>
  }
  faq: {
    eyebrow: string
    title: string
    description: string
    imageAlt: string
    items: Array<{ question: string; answer: string }>
  }
  testimonials: {
    eyebrow: string
    title: string
    description: string
    ratingLabel: string
    items: Array<{ quote: string; name: string; role: string }>
  }
  newsletter: {
    label: string
    title: string
    description: string
    placeholder: string
    submit: string
    emailLabel: string
    privacy: string
    success: string
    error: string
  }
  blog: {
    eyebrow: string
    title: string
    description: string
    viewAll: string
    items: Array<{
      slug: string
      title: string
      category: string
      date: string
      readTime: string
      imageAlt: string
    }>
  }
  footer: {
    tagline: string
    quickLinks: string
    ourPrograms: string
    extraActivities: string
    contact: string
    rights: string
    privacy: string
    terms: string
  }
  contactInfo: {
    addresses: string[]
    hours: string
  }
  notFound: {
    title: string
    description: string
    home: string
    contact: string
    programs: string
  }
  placeholder: {
    comingSoon: string
    backHome: string
  }
  pages: {
    about: { title: string; description: string; seoTitle: string; seoDescription: string }
    programs: { title: string; description: string; seoTitle: string; seoDescription: string }
    programDetails: { title: string; description: string; seoTitle: string; seoDescription: string }
    activities: { title: string; description: string; seoTitle: string; seoDescription: string }
    teachers: { title: string; description: string; seoTitle: string; seoDescription: string }
    blog: { title: string; description: string; seoTitle: string; seoDescription: string }
    article: { title: string; description: string; seoTitle: string; seoDescription: string }
    contact: { title: string; description: string; seoTitle: string; seoDescription: string }
    privacy: { title: string; description: string; seoTitle: string; seoDescription: string }
    terms: { title: string; description: string; seoTitle: string; seoDescription: string }
    notFound: { seoTitle: string; seoDescription: string }
  }
}
