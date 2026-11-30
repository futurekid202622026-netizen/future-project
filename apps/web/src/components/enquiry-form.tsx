'use client'

import { useId, useState, type FormEvent } from 'react'
import Link from 'next/link'
import { CheckCircle2 } from 'lucide-react'
import { Alert, Button, Field, Input, Select, Textarea } from '@fk/ui'
import { publicEnquirySchema } from '@fk/shared'
import { api, ApiError } from '@/lib/api'

type Locale = 'ar' | 'en'
const copy = {
  ar: {
    name: 'الاسم',
    email: 'البريد الإلكتروني',
    phone: 'رقم الهاتف',
    message: 'رسالتك',
    optionalMessage: 'ملاحظات للزيارة (اختياري)',
    contactDetails: 'وسيلة التواصل',
    kind: 'نوع الطلب',
    contact: 'استفسار',
    visit: 'طلب زيارة',
    consent: 'أوافق على استخدام بياناتي للتواصل بشأن طلبي وفق سياسة الخصوصية.',
    newsletterConsent: 'أوافق على تلقي أخبار الأكاديمية عبر البريد وفق سياسة الخصوصية.',
    privacy: 'سياسة الخصوصية',
    send: 'إرسال الطلب',
    sendVisit: 'إرسال طلب الزيارة',
    visitHint: 'اترك بيانات التواصل، وسيتواصل معك فريق الأكاديمية لتأكيد موعد الزيارة.',
    subscribe: 'طلب الاشتراك',
    success: 'تم استلام طلبك. سيتواصل معك فريق الأكاديمية.',
    subscribed: 'تم تسجيل طلب الاشتراك. شكراً لاهتمامك.',
    required: 'أدخل الاسم ووسيلة تواصل واحدة على الأقل.',
    invalidEmail: 'أدخل بريداً إلكترونياً صالحاً.',
    invalidPhone: 'أدخل رقم هاتف صالحاً.',
    requiredMessage: 'أدخل رسالتك.',
    requiredConsent: 'يجب الموافقة على سياسة الخصوصية.',
    error: 'تعذر إرسال الطلب. حاول مرة أخرى بعد قليل.',
    limit: 'محاولات كثيرة. حاول مرة أخرى بعد قليل.',
    hint: 'استخدم البريد أو الهاتف، ويمكنك إدخال كليهما. لا ترسل بيانات صحية أو وثائق خاصة بالطفل هنا.',
  },
  en: {
    name: 'Name',
    email: 'Email address',
    phone: 'Phone number',
    message: 'Your message',
    optionalMessage: 'Visit notes (optional)',
    contactDetails: 'Contact details',
    kind: 'Request type',
    contact: 'Enquiry',
    visit: 'Visit request',
    consent:
      'I agree to my details being used to respond to this request under the privacy policy.',
    newsletterConsent: 'I agree to receive academy updates by email under the privacy policy.',
    privacy: 'Privacy policy',
    send: 'Send request',
    sendVisit: 'Send visit request',
    visitHint: 'Leave your contact details. Our team will contact you to confirm a visit time.',
    subscribe: 'Request subscription',
    success: 'Your request has been received. The academy team will contact you.',
    subscribed: 'Your subscription request has been recorded. Thank you for your interest.',
    required: 'Enter your name and at least one contact method.',
    invalidEmail: 'Enter a valid email address.',
    invalidPhone: 'Enter a valid phone number.',
    requiredMessage: 'Enter your message.',
    requiredConsent: 'Please agree to the privacy policy.',
    error: 'We could not send your request. Please try again shortly.',
    limit: 'Too many attempts. Please try again shortly.',
    hint: 'Provide an email or phone number, or both. Please do not send your child’s health information or private documents here.',
  },
}

export function EnquiryForm({
  locale,
  initialKind = 'contact',
  newsletter = false,
}: {
  locale: Locale
  initialKind?: 'contact' | 'visit'
  newsletter?: boolean
}) {
  const t = copy[locale]
  const contactHintId = useId()
  const visitPage = initialKind === 'visit'
  const [selectedKind, setKind] = useState<'contact' | 'visit'>(initialKind)
  const kind = visitPage ? 'visit' : selectedKind
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [success, setSuccess] = useState(false)
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (busy) return
    const form = event.currentTarget
    const values = new FormData(form)
    const name = String(values.get('name') ?? '').trim()
    const email = String(values.get('email') ?? '').trim()
    const phone = String(values.get('phone') ?? '').trim()
    const message = String(values.get('message') ?? '').trim()
    setError(null)
    if (!newsletter && (!name || (!email && !phone))) return setError(t.required)
    if ((newsletter || email) && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))
      return setError(t.invalidEmail)
    if (!newsletter && kind === 'contact' && !message) return setError(t.requiredMessage)
    if (!values.has('consent')) return setError(t.requiredConsent)
    const body = publicEnquirySchema.safeParse({
      kind: newsletter ? 'newsletter' : kind,
      locale,
      ...(name ? { name } : {}),
      ...(email ? { email } : {}),
      ...(phone ? { phone } : {}),
      ...(message ? { message } : {}),
      consent: true,
      website: String(values.get('website') ?? ''),
    })
    if (!body.success)
      return setError(
        body.error.issues.some((issue) => issue.path[0] === 'phone') ? t.invalidPhone : t.required,
      )
    setBusy(true)
    try {
      await api('/public/enquiries', { method: 'POST', body: body.data })
      setSuccess(true)
      form.reset()
    } catch (err) {
      setError(err instanceof ApiError && err.status === 429 ? t.limit : t.error)
    } finally {
      setBusy(false)
    }
  }
  if (success)
    return (
      <Alert tone="success" className="rounded-2xl p-5">
        <div className="flex items-start gap-3">
          <CheckCircle2 className="mt-0.5 size-5 shrink-0 text-success-fg" aria-hidden />
          <p className="leading-7">{newsletter ? t.subscribed : t.success}</p>
        </div>
      </Alert>
    )
  return (
    <form method="post" onSubmit={submit} className="site-enquiry-form flex min-w-0 flex-col gap-5">
      {visitPage && !newsletter ? (
        <p className="text-sm leading-7 text-muted">{t.visitHint}</p>
      ) : null}
      {error ? <Alert tone="danger">{error}</Alert> : null}
      <div className="sr-only" aria-hidden="true">
        <label>
          Website
          <input name="website" tabIndex={-1} autoComplete="off" />
        </label>
      </div>
      {!newsletter ? (
        <>
          {!visitPage ? (
            <Field label={t.kind}>
              {(props) => (
                <Select
                  {...props}
                  value={kind}
                  onChange={(event) => setKind(event.target.value as 'contact' | 'visit')}
                >
                  <option value="contact">{t.contact}</option>
                  <option value="visit">{t.visit}</option>
                </Select>
              )}
            </Field>
          ) : null}
          <Field label={t.name} required>
            {(props) => (
              <Input {...props} name="name" required autoComplete="name" maxLength={160} />
            )}
          </Field>
        </>
      ) : null}
      <fieldset className="min-w-0">
        <legend className="sr-only">{t.contactDetails}</legend>
        <div className={newsletter ? '' : 'grid gap-4 sm:grid-cols-2'}>
          {!newsletter ? (
            <Field label={t.phone}>
              {(props) => (
                <Input
                  {...props}
                  name="phone"
                  type="tel"
                  autoComplete="tel"
                  dir="ltr"
                  maxLength={30}
                  aria-describedby={contactHintId}
                />
              )}
            </Field>
          ) : null}
          <Field label={t.email} required={newsletter}>
            {(props) => (
              <Input
                {...props}
                name="email"
                type="email"
                required={newsletter}
                autoComplete="email"
                dir="ltr"
                maxLength={254}
                aria-describedby={newsletter ? undefined : contactHintId}
              />
            )}
          </Field>
        </div>
        {!newsletter ? (
          <p id={contactHintId} className="mt-2 text-xs leading-6 text-muted">
            {t.hint}
          </p>
        ) : null}
      </fieldset>
      {!newsletter ? (
        <>
          <Field
            label={kind === 'visit' ? t.optionalMessage : t.message}
            required={kind === 'contact'}
          >
            {(props) => (
              <Textarea
                {...props}
                name="message"
                required={kind === 'contact'}
                maxLength={4000}
                rows={3}
              />
            )}
          </Field>
        </>
      ) : null}
      <label className="flex items-start gap-3 text-sm leading-relaxed">
        <input
          type="checkbox"
          name="consent"
          required
          className="mt-1 size-5 shrink-0 accent-(--color-primary)"
        />
        <span>
          {newsletter ? t.newsletterConsent : t.consent}{' '}
          <Link href={`${locale === 'en' ? '/en' : ''}/privacy`} className="text-link underline">
            {t.privacy}
          </Link>
        </span>
      </label>
      <Button type="submit" loading={busy} className="public-button w-full sm:w-auto sm:self-start">
        {newsletter ? t.subscribe : kind === 'visit' ? t.sendVisit : t.send}
      </Button>
    </form>
  )
}
