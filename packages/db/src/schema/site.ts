import { boolean, integer, jsonb, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core'
import type { SiteContentInput, SiteSettings } from '@fk/shared'
import { auditColumns, id, organizationId } from './core'

export const siteSettings = pgTable('site_settings', {
  id: id(),
  organizationId: organizationId(),
  data: jsonb('data').$type<SiteSettings>().notNull(),
  ...auditColumns(),
})

export const siteContent = pgTable('site_content', {
  id: id(),
  organizationId: organizationId(),
  kind: text('kind', { enum: ['page', 'program', 'article', 'activity'] }).notNull(),
  slug: text('slug').notNull(),
  ar: jsonb('ar').$type<SiteContentInput['ar']>().notNull(),
  en: jsonb('en').$type<SiteContentInput['en']>().notNull(),
  imageUrl: text('image_url'),
  published: boolean('published').notNull().default(false),
  sortOrder: integer('sort_order').notNull().default(0),
  ...auditColumns(),
})

export const siteEnquiries = pgTable('site_enquiries', {
  id: id(),
  organizationId: organizationId(),
  kind: text('kind', { enum: ['contact', 'visit', 'newsletter'] }).notNull(),
  locale: text('locale', { enum: ['ar', 'en'] })
    .notNull()
    .default('ar'),
  name: text('name'),
  email: text('email'),
  phoneE164: text('phone_e164'),
  message: text('message'),
  branchId: uuid('branch_id'),
  status: text('status', { enum: ['new', 'contacted', 'closed'] })
    .notNull()
    .default('new'),
  consentAt: timestamp('consent_at', { withTimezone: true, mode: 'date' }).notNull().defaultNow(),
  ...auditColumns(),
})
