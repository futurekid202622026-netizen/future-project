import 'server-only'
import { cache } from 'react'
import type { SiteData } from '@fk/shared'
import { loadPublicSite } from './public-site-source'
export type { SiteContent, SiteSettings } from '@fk/shared'

export type Locale = 'ar' | 'en'
export type PublicSite = SiteData

/** Public, unauthenticated content is shared for 30 seconds across visitors. */
export const getPublicSite = cache(loadPublicSite)

export function sitePath(locale: Locale, path = ''): string {
  return `${locale === 'en' ? '/en' : ''}${path ? `/${path}` : ''}` || '/'
}

export function resolveSiteRoute(segments: string[] = []) {
  const locale: Locale = segments[0] === 'en' ? 'en' : 'ar'
  const parts = ['ar', 'en'].includes(segments[0] ?? '') ? segments.slice(1) : segments
  return { locale, parts, path: parts.join('/') }
}

export const siteLabels = {
  ar: {
    home: 'الرئيسية',
    about: 'من نحن',
    programs: 'البرامج',
    activities: 'الأنشطة',
    teachers: 'المعلمون',
    blog: 'المدونة',
    contact: 'تواصل معنا',
    visit: 'احجز زيارة',
    privacy: 'سياسة الخصوصية',
    terms: 'شروط الاستخدام',
    login: 'دخول الموظفين وأولياء الأمور',
    signIn: 'تسجيل الدخول',
    menu: 'القائمة',
    skip: 'تخطّي إلى المحتوى',
    more: 'اكتشف المزيد',
    allPrograms: 'تعرّف على برامجنا',
    hero: 'بداية مبهجة لطفلك… وراحة بال لك',
    intro:
      'في Future Kid Academy نمزج دفء الرعاية بالتعليم المبكر — مكان يلعب فيه طفلك ويتعلّم ويكبر بثقة.',
    eyebrow: 'مساحة للّعب، ووقت للاكتشاف',
    programIntro: 'من أول خطوة… إلى باب المدرسة',
    programSummary: 'تعرّف على برامجنا، واختر البداية المناسبة لطفلك.',
    careBenefit: 'رعاية واهتمام',
    playBenefit: 'تعلّم باللعب',
    familyBenefit: 'تواصل مع الأسرة',
    visitConfirmation: 'سيتواصل معك فريقنا لتأكيد الموعد.',
    illustrativeImages: 'صور تعبيرية',
    heroImageAlt: 'صورة تعبيرية لمعلمة وأطفال يتعلّمون باللعب بالمكعبات',
    discoveryImageAlt: 'صورة تعبيرية لطفل يستكشف النباتات',
    discoverDay: 'يوم مليان اكتشاف',
    allActivities: 'اكتشف الأنشطة',
    familyPortal: 'بوابة الأسرة',
    visitTitle: 'تعالوا نتعرّف على بعض',
    contactIntro: 'اسأل عن البرامج أو تفاصيل الزيارة. فريق الأكاديمية هنا لمساعدتك.',
    contactDetails: 'يسعدنا تواصلك',
    address: 'العنوان',
    openingHours: 'مواعيد العمل',
    phone: 'الهاتف',
    email: 'البريد الإلكتروني',
    visitRequest: 'طلب زيارة',
    contactRequest: 'أرسل استفسارك',
    noActivities: 'تابعنا للتعرّف على الأنشطة القادمة.',
    journalIntro: 'أخبار وأفكار من الأكاديمية لمرافقة طفلك في رحلة التعلم.',
    backToPrograms: 'كل البرامج',
    backToJournal: 'كل المقالات',
    activityIntro: 'لعب وفن وحركة وقصص — تجارب يومية تنمّي الفضول والثقة وروح المشاركة.',
    approach: 'رعاية تتمحور حول الطفل',
    approachBody:
      'نبني يوم طفلك حول راحته وفضوله، مع أنشطة تناسب عمره وفرص للتعلّم واللعب والتواصل.',
    family: 'معاً في رحلة النمو',
    familyBody:
      'يتابع أولياء الأمور الحضور والتقييمات والدروس عبر بوابة الأسرة، ويتواصلون مع الإدارة لمتابعة احتياجات أطفالهم.',
    visitBody:
      'تعرّف على المكان، واسأل عن البرامج وروتين اليوم. أرسل طلب زيارة وسيتواصل معك فريق الأكاديمية لتأكيد الموعد.',
    noPosts: 'لا توجد مقالات منشورة بعد.',
    noPrograms: 'تواصل معنا للتعرّف على البرامج المتاحة.',
    unavailable: 'تعذر تحميل محتوى الموقع حالياً. حاول مرة أخرى بعد قليل أو تواصل معنا هاتفياً.',
    newsletter: 'أخبار الأكاديمية',
    newsletterBody: 'سجّل بريدك لطلب تلقي أخبار البرامج والقبول.',
    rights: 'جميع الحقوق محفوظة.',
    back: 'العودة',
  },
  en: {
    home: 'Home',
    about: 'About us',
    programs: 'Programs',
    activities: 'Activities',
    teachers: 'Our team',
    blog: 'Journal',
    contact: 'Contact us',
    visit: 'Request a visit',
    privacy: 'Privacy policy',
    terms: 'Terms of use',
    login: 'Staff & parent sign in',
    signIn: 'Sign in',
    menu: 'Menu',
    skip: 'Skip to content',
    more: 'Explore more',
    allPrograms: 'Explore our programs',
    hero: 'A joyful beginning for your child. Peace of mind for you.',
    intro:
      'At Future Kid Academy, warm care meets early learning — a place where your child can play, discover, and grow with confidence.',
    eyebrow: 'Room to play. Time to discover.',
    programIntro: 'From first steps to the school door',
    programSummary: 'Explore our programs and find the right beginning for your child.',
    careBenefit: 'Care and attention',
    playBenefit: 'Learning through play',
    familyBenefit: 'Connected with families',
    visitConfirmation: 'Our team will contact you to confirm a time.',
    illustrativeImages: 'Illustrative images',
    heroImageAlt: 'Illustrative image of a teacher and children learning with building blocks',
    discoveryImageAlt: 'Illustrative image of a child exploring plants',
    discoverDay: 'A day full of discovery',
    allActivities: 'Explore activities',
    familyPortal: 'Family portal',
    visitTitle: 'Let’s get to know each other',
    contactIntro: 'Ask about our programs or arrange a visit. Our academy team is here to help.',
    contactDetails: 'We’d love to hear from you',
    address: 'Address',
    openingHours: 'Opening hours',
    phone: 'Phone',
    email: 'Email',
    visitRequest: 'Your visit request',
    contactRequest: 'Send an enquiry',
    noActivities: 'Check back to discover upcoming activities.',
    journalIntro: 'News and ideas from the academy to support your child’s learning journey.',
    backToPrograms: 'All programs',
    backToJournal: 'All articles',
    activityIntro:
      'Play, art, movement, and stories — everyday experiences that nurture curiosity, confidence, and sharing.',
    approach: 'Care centred on your child',
    approachBody:
      'We build each day around your child’s comfort and curiosity, with age-appropriate activities and opportunities to learn, play, and connect.',
    family: 'Growing together',
    familyBody:
      'Parents can follow attendance, evaluations, and lessons in the family portal, and contact the academy to discuss their child’s needs.',
    visitBody:
      'Explore the space and ask about programs and daily routines. Send a visit request and our team will contact you to confirm a time.',
    noPosts: 'There are no published articles yet.',
    noPrograms: 'Contact us to discuss available programs.',
    unavailable:
      'Website content is temporarily unavailable. Please try again shortly or contact us by phone.',
    newsletter: 'Academy updates',
    newsletterBody: 'Register your email to request program and admissions updates.',
    rights: 'All rights reserved.',
    back: 'Back',
  },
} as const
