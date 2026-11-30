import { describe, expect, it } from 'vitest'
import {
  DEFAULT_SITE_SETTINGS,
  publicEnquirySchema,
  siteContentInputSchema,
  siteSettingsSchema,
} from '../src'

describe('website form contracts', () => {
  it('requires explicit consent and enough details to respond, and normalizes contacts', () => {
    expect(
      publicEnquirySchema.safeParse({
        kind: 'visit',
        name: 'Parent',
        phone: '01062847200',
        consent: false,
      }).success,
    ).toBe(false)
    expect(
      publicEnquirySchema.safeParse({
        kind: 'contact',
        name: 'Parent',
        email: 'a@b.test',
        consent: true,
      }).success,
    ).toBe(false)
    expect(
      publicEnquirySchema.safeParse({ kind: 'visit', name: 'Parent', consent: true }).success,
    ).toBe(false)
    expect(publicEnquirySchema.safeParse({ kind: 'newsletter', consent: true }).success).toBe(false)
    expect(
      publicEnquirySchema.parse({
        kind: 'visit',
        name: ' Parent ',
        phone: '0106 284 7200',
        consent: true,
      }),
    ).toMatchObject({ name: 'Parent', phone: '+201062847200', locale: 'ar', website: '' })
    expect(
      publicEnquirySchema.parse({ kind: 'newsletter', email: ' A@B.TEST ', consent: true }).email,
    ).toBe('a@b.test')
  })
  it('bounds free text and refuses unexpected fields and unsafe URLs', () => {
    const content = {
      kind: 'article',
      slug: 'reading',
      ar: { title: 'قراءة' },
      en: { title: 'Reading' },
    }
    expect(
      siteContentInputSchema.safeParse({ ...content, imageUrl: '/api/files/raw?t=secret' }).success,
    ).toBe(false)
    expect(
      siteContentInputSchema.safeParse({ ...content, imageUrl: 'javascript:alert(1)' }).success,
    ).toBe(false)
    expect(
      siteContentInputSchema.safeParse({ ...content, imageUrl: '/media/../secret.png' }).success,
    ).toBe(false)
    expect(
      siteContentInputSchema.parse({ ...content, imageUrl: '/media/hero.png' }).published,
    ).toBe(false)
    expect(
      siteContentInputSchema.safeParse({
        ...content,
        ar: { title: 'قراءة', body: 'x'.repeat(20_001) },
      }).success,
    ).toBe(false)
    expect(
      siteSettingsSchema.safeParse({ ...DEFAULT_SITE_SETTINGS, facebookUrl: 'http://example.com' })
        .success,
    ).toBe(false)
    expect(
      publicEnquirySchema.safeParse({
        kind: 'newsletter',
        email: 'a@b.test',
        consent: true,
        organizationId: 'spoof',
      }).success,
    ).toBe(false)
  })
})
