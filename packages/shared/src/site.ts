import { z } from 'zod'
import { emailSchema, nameSchema, phoneSchema, shortText } from './common'
import { uuidSchema } from './ids'
import { cursorPageQuerySchema } from './pagination'

export const siteLocaleSchema = z.enum(['ar', 'en'])
export const siteContentKindSchema = z.enum(['page', 'program', 'article', 'activity'])
export const siteSlugSchema = z
  .string()
  .min(1)
  .max(100)
  .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/)
const RESERVED_PAGE_SLUGS = new Set([
  'api',
  'app',
  'portal',
  'login',
  'activate',
  'reset-password',
  'forgot-password',
  'change-password',
  'healthz',
  'sitemap',
  'robots',
  'en',
  'ar',
  'programs',
  'activities',
  'blog',
  'contact',
  'visit',
])
export const localizedSiteContentSchema = z
  .object({
    title: nameSchema,
    summary: shortText(1000).default(''),
    // Plain text: the website renders this as text, never as HTML.
    body: shortText(20_000).default(''),
  })
  .strict()

/** Public images are purpose-built local assets, never private student file URLs. */
const siteImageSchema = z
  .string()
  .max(240)
  .regex(/^\/media\/[A-Za-z0-9/_-]+\.(?:png|jpe?g|webp|svg)$/i)
export const siteContentInputSchema = z
  .object({
    kind: siteContentKindSchema,
    slug: siteSlugSchema,
    ar: localizedSiteContentSchema,
    en: localizedSiteContentSchema,
    imageUrl: siteImageSchema.nullable().default(null),
    published: z.boolean().default(false),
    sortOrder: z.number().int().min(0).max(10_000).default(0),
  })
  .strict()
  .refine((value) => value.kind !== 'page' || !RESERVED_PAGE_SLUGS.has(value.slug), {
    path: ['slug'],
    message: 'This address is reserved for an application route',
  })

const socialUrl = z
  .url({ protocol: /^https$/ })
  .max(500)
  .nullable()
export const siteSettingsSchema = z
  .object({
    phone: phoneSchema.nullable(),
    secondaryPhone: phoneSchema.nullable(),
    email: emailSchema.nullable(),
    whatsapp: phoneSchema.nullable(),
    addressAr: shortText(1000),
    addressEn: shortText(1000),
    hoursAr: shortText(500),
    hoursEn: shortText(500),
    facebookUrl: socialUrl,
    instagramUrl: socialUrl,
  })
  .strict()

export const enquiryKindSchema = z.enum(['contact', 'visit', 'newsletter'])
export const enquiryStatusSchema = z.enum(['new', 'contacted', 'closed'])
export const publicEnquirySchema = z
  .object({
    kind: enquiryKindSchema,
    locale: siteLocaleSchema.default('ar'),
    name: nameSchema.optional(),
    email: emailSchema.optional(),
    phone: phoneSchema.optional(),
    message: shortText(5000).optional(),
    branchId: uuidSchema.optional(),
    consent: z.literal(true),
    // Bots get the same acknowledgement; their submission is not stored.
    website: shortText(200).default(''),
  })
  .strict()
  .superRefine((value, ctx) => {
    if (value.website) return
    const issue = (path: string, message: string) =>
      ctx.addIssue({ code: 'custom', path: [path], message })
    if (value.kind === 'newsletter') {
      if (!value.email) issue('email', 'An e-mail address is required')
    } else {
      if (!value.name) issue('name', 'A name is required')
      if (!value.email && !value.phone)
        issue('phone', 'A phone number or e-mail address is required')
      if (value.kind === 'contact' && !value.message) issue('message', 'A message is required')
    }
  })

export const enquiryListQuerySchema = cursorPageQuerySchema
  .extend({
    id: uuidSchema.optional(),
    kind: enquiryKindSchema.optional(),
    status: enquiryStatusSchema.optional(),
  })
  .strict()
export const updateEnquirySchema = z.object({ status: enquiryStatusSchema }).strict()

export type SiteContentInput = z.infer<typeof siteContentInputSchema>
export type SiteContent = SiteContentInput & { id: string; createdAt: string; updatedAt: string }
export type SiteSettings = z.infer<typeof siteSettingsSchema>
export type SiteData = { settings: SiteSettings; content: SiteContent[] }
export type PublicEnquiry = z.infer<typeof publicEnquirySchema>
export type Enquiry = {
  id: string
  kind: z.infer<typeof enquiryKindSchema>
  locale: z.infer<typeof siteLocaleSchema>
  name: string | null
  email: string | null
  phone: string | null
  message: string | null
  branchId: string | null
  status: z.infer<typeof enquiryStatusSchema>
  consentAt: string
  createdAt: string
  updatedAt: string
}

/** Only contact values copied from the existing site; no invented email or social profile. */
export const DEFAULT_SITE_SETTINGS: SiteSettings = {
  phone: '+201062847200',
  secondaryPhone: '+201558950361',
  whatsapp: '+201062847200',
  email: null,
  addressAr: 'أبو حمص، البحيرة، مصر\nالمحمودية، البحيرة، مصر',
  addressEn: 'Abu Hummus, Beheira, Egypt\nMahmoudiya, Beheira, Egypt',
  hoursAr: 'الأحد–الخميس · ٧:٣٠ ص – ٦:٠٠ م',
  hoursEn: 'Sun–Thu · 7:30 AM – 6:00 PM',
  facebookUrl: null,
  instagramUrl: null,
}
