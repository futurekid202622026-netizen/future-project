'use client'

import {
  siteContentInputSchema,
  siteSettingsSchema,
  type SiteContent,
  type SiteContentInput,
  type SiteData,
  type SiteSettings,
} from '@fk/shared'
import {
  Alert,
  Badge,
  Button,
  Card,
  Checkbox,
  ConfirmDialog,
  Dialog,
  EmptyState,
  Field,
  Input,
  PageHeader,
  Select,
  Textarea,
} from '@fk/ui'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { ExternalLink, Pencil, Plus, Trash2 } from 'lucide-react'
import { useState } from 'react'
import { toast } from 'sonner'
import { QueryState } from '@/components/query-state'
import { api } from '@/lib/api'
import { errorMessage } from '@/lib/errors'
import { useMe } from '@/lib/session'

const KIND_LABELS = { page: 'صفحة', program: 'برنامج', article: 'مقال', activity: 'نشاط' }
const requiredPage = (item: SiteContent) =>
  item.kind === 'page' && ['home', 'about', 'teachers', 'privacy', 'terms'].includes(item.slug)
function publicPath(item: SiteContent) {
  return item.kind === 'page'
    ? item.slug === 'home'
      ? '/'
      : `/${item.slug}`
    : item.kind === 'program'
      ? `/programs/${item.slug}`
      : item.kind === 'article'
        ? `/blog/${item.slug}`
        : '/activities'
}
export default function CmsPage() {
  const me = useMe()
  const client = useQueryClient()
  const [editor, setEditor] = useState<SiteContent | 'new' | null>(null)
  const [deleting, setDeleting] = useState<SiteContent | null>(null)
  const query = useQuery({
    queryKey: ['cms-site'],
    queryFn: ({ signal }) => api<SiteData>('/cms/site', { signal }),
    enabled: me.role === 'super_admin',
  })
  const remove = useMutation({
    mutationFn: (id: string) => api(`/cms/content/${id}`, { method: 'DELETE' }),
    onSuccess: async () => {
      setDeleting(null)
      toast.success('تم حذف المحتوى')
      await client.invalidateQueries({ queryKey: ['cms-site'] })
    },
    onError: (err) => toast.error(errorMessage(err)),
  })
  if (me.role !== 'super_admin') return <Alert tone="danger">ليست لديك صلاحية لإدارة الموقع.</Alert>
  return (
    <>
      <PageHeader
        title="إدارة الموقع"
        description="محتوى الموقع العام بالعربية والإنجليزية. المسودات لا تظهر للزوار. يظهر التحديث على الموقع خلال 30 ثانية."
        actions={
          <Button onClick={() => setEditor('new')}>
            <Plus className="size-4" aria-hidden />
            محتوى جديد
          </Button>
        }
      />
      <QueryState query={query}>
        {(data) => (
          <div className="flex flex-col gap-8">
            <SettingsForm key={JSON.stringify(data.settings)} settings={data.settings} />
            <section>
              <h2 className="mb-4 text-lg font-bold">الصفحات والبرامج والمقالات والأنشطة</h2>
              {!data.content.length ? (
                <EmptyState
                  title="لا يوجد محتوى"
                  description="أضف المحتوى ثم انشره ليظهر على الموقع."
                />
              ) : (
                <ul className="grid gap-3 lg:grid-cols-2">
                  {data.content.map((item) => (
                    <li key={item.id}>
                      <Card className="flex h-full flex-col gap-4">
                        <div className="flex flex-wrap items-start justify-between gap-2">
                          <div>
                            <h3 className="font-bold">{item.ar.title}</h3>
                            <p className="mt-1 text-sm text-muted" dir="ltr">
                              {item.en.title}
                            </p>
                          </div>
                          <Badge tone={item.published ? 'success' : 'neutral'}>
                            {item.published ? 'منشور' : 'مسودة'}
                          </Badge>
                        </div>
                        <p className="text-xs text-muted">
                          {KIND_LABELS[item.kind]} · <span dir="ltr">{item.slug}</span>
                        </p>
                        <div className="mt-auto flex flex-wrap gap-2">
                          <Button variant="outline" size="sm" onClick={() => setEditor(item)}>
                            <Pencil className="size-4" aria-hidden />
                            تعديل
                          </Button>
                          {item.published ? (
                            <a
                              href={publicPath(item)}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex min-h-9 items-center gap-1 rounded-xl border border-border px-3 text-sm"
                            >
                              <ExternalLink aria-hidden className="size-4" />
                              عرض
                            </a>
                          ) : null}
                          {!requiredPage(item) ? (
                            <Button variant="ghost" size="sm" onClick={() => setDeleting(item)}>
                              <Trash2 className="size-4" aria-hidden />
                              حذف
                            </Button>
                          ) : null}
                        </div>
                      </Card>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          </div>
        )}
      </QueryState>
      {editor ? (
        <ContentEditor
          item={editor === 'new' ? undefined : editor}
          onClose={() => setEditor(null)}
        />
      ) : null}
      <ConfirmDialog
        open={!!deleting}
        onOpenChange={(open) => !open && setDeleting(null)}
        title="حذف المحتوى؟"
        description="سيُزال من الموقع العام. يمكن إلغاء نشره بدلاً من الحذف."
        danger
        loading={remove.isPending}
        onConfirm={() => deleting && remove.mutate(deleting.id)}
      />
    </>
  )
}

function ContentEditor({ item, onClose }: { item?: SiteContent; onClose: () => void }) {
  const client = useQueryClient()
  const [v, setV] = useState<SiteContentInput>(
    item
      ? {
          kind: item.kind,
          slug: item.slug,
          ar: item.ar,
          en: item.en,
          published: item.published,
          sortOrder: item.sortOrder,
          imageUrl: item.imageUrl,
        }
      : {
          kind: 'article',
          slug: '',
          ar: { title: '', summary: '', body: '' },
          en: { title: '', summary: '', body: '' },
          published: false,
          sortOrder: 0,
          imageUrl: null,
        },
  )
  const [locale, setLocale] = useState<'ar' | 'en'>('ar')
  const [errors, setErrors] = useState<Record<string, string>>({})
  const locked = !!item && requiredPage(item)
  const save = useMutation({
    mutationFn: () =>
      api(item ? `/cms/content/${item.id}` : '/cms/content', {
        method: item ? 'PUT' : 'POST',
        body: v,
      }),
    onSuccess: async () => {
      toast.success('تم حفظ المحتوى')
      await client.invalidateQueries({ queryKey: ['cms-site'] })
      onClose()
    },
    onError: (err) => toast.error(errorMessage(err)),
  })
  function submit() {
    const result = siteContentInputSchema.safeParse(v)
    if (!result.success) {
      const issues = Object.fromEntries(
        result.error.issues.map((issue) => [
          issue.path.join('.'),
          'تحقق من القيمة: العنوان مطلوب، والرابط بحروف إنجليزية صغيرة وأرقام وشرطات.',
        ]),
      )
      setErrors(issues)
      if (result.error.issues.some((issue) => issue.path[0] === 'en')) setLocale('en')
      else if (result.error.issues.some((issue) => issue.path[0] === 'ar')) setLocale('ar')
      return
    }
    setErrors({})
    save.mutate()
  }
  return (
    <Dialog
      open
      onOpenChange={(open) => !open && onClose()}
      title={item ? 'تعديل المحتوى' : 'محتوى جديد'}
      description="اكتب المحتوى كنص عادي. لا يتم تشغيل HTML أو أكواد."
      wide
      footer={
        <Button loading={save.isPending} onClick={submit}>
          حفظ المحتوى
        </Button>
      }
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="النوع">
          {(props) => (
            <Select
              {...props}
              disabled={locked}
              value={v.kind}
              onChange={(event) =>
                setV({ ...v, kind: event.target.value as SiteContentInput['kind'] })
              }
            >
              {Object.entries(KIND_LABELS).map(([kind, label]) => (
                <option key={kind} value={kind}>
                  {label}
                </option>
              ))}
            </Select>
          )}
        </Field>
        <Field label="الرابط المختصر" hint="مثال: play-group" error={errors.slug} required>
          {(props) => (
            <Input
              {...props}
              disabled={locked}
              value={v.slug}
              dir="ltr"
              onChange={(event) => setV({ ...v, slug: event.target.value })}
              maxLength={100}
            />
          )}
        </Field>
        <div className="flex gap-2 sm:col-span-2" role="group" aria-label="لغة المحتوى">
          <Button
            variant={locale === 'ar' ? 'primary' : 'outline'}
            aria-pressed={locale === 'ar'}
            onClick={() => setLocale('ar')}
          >
            العربية
          </Button>
          <Button
            variant={locale === 'en' ? 'primary' : 'outline'}
            aria-pressed={locale === 'en'}
            onClick={() => setLocale('en')}
          >
            English
          </Button>
        </div>
        <div
          className="flex flex-col gap-4 sm:col-span-2"
          lang={locale}
          dir={locale === 'ar' ? 'rtl' : 'ltr'}
        >
          <Field
            label={locale === 'ar' ? 'العنوان العربي' : 'English title'}
            error={errors[`${locale}.title`]}
            required
          >
            {(props) => (
              <Input
                {...props}
                value={v[locale].title}
                onChange={(event) =>
                  setV({ ...v, [locale]: { ...v[locale], title: event.target.value } })
                }
                maxLength={160}
              />
            )}
          </Field>
          <Field
            label={locale === 'ar' ? 'وصف مختصر' : 'Summary'}
            error={errors[`${locale}.summary`]}
          >
            {(props) => (
              <Textarea
                {...props}
                value={v[locale].summary}
                onChange={(event) =>
                  setV({ ...v, [locale]: { ...v[locale], summary: event.target.value } })
                }
                rows={2}
                maxLength={1000}
              />
            )}
          </Field>
          <Field
            label={locale === 'ar' ? 'النص الكامل' : 'Full text'}
            error={errors[`${locale}.body`]}
            hint={
              locale === 'ar' ? 'افصل الفقرات بسطر فارغ.' : 'Separate paragraphs with a blank line.'
            }
          >
            {(props) => (
              <Textarea
                {...props}
                value={v[locale].body}
                onChange={(event) =>
                  setV({ ...v, [locale]: { ...v[locale], body: event.target.value } })
                }
                rows={8}
                maxLength={20000}
              />
            )}
          </Field>
        </div>
        <Field
          label="الصورة"
          hint="صورة عامة محلية مثل /media/hero.png؛ لا تستخدم صور ملفات الأطفال."
          error={errors.imageUrl}
        >
          {(props) => (
            <Input
              {...props}
              dir="ltr"
              value={v.imageUrl ?? ''}
              onChange={(event) => setV({ ...v, imageUrl: event.target.value || null })}
              maxLength={240}
            />
          )}
        </Field>
        <Field label="ترتيب العرض" error={errors.sortOrder}>
          {(props) => (
            <Input
              {...props}
              type="number"
              min={0}
              max={10000}
              value={v.sortOrder}
              onChange={(event) => setV({ ...v, sortOrder: Number(event.target.value) })}
            />
          )}
        </Field>
        <Checkbox
          label="منشور على الموقع"
          disabled={locked}
          checked={v.published}
          onChange={(event) => setV({ ...v, published: event.target.checked })}
        />
      </div>
    </Dialog>
  )
}

function SettingsForm({ settings }: { settings: SiteSettings }) {
  const client = useQueryClient()
  const [v, setV] = useState(settings)
  const [error, setError] = useState<string | null>(null)
  const save = useMutation({
    mutationFn: () => api('/cms/settings', { method: 'PUT', body: v }),
    onSuccess: async () => {
      toast.success('تم حفظ بيانات الموقع')
      await client.invalidateQueries({ queryKey: ['cms-site'] })
    },
    onError: (err) => setError(errorMessage(err)),
  })
  const fields: {
    key: keyof SiteSettings
    label: string
    multiline?: boolean
    dir?: 'ltr' | 'rtl'
  }[] = [
    { key: 'phone', label: 'الهاتف الأساسي', dir: 'ltr' },
    { key: 'secondaryPhone', label: 'الهاتف الإضافي', dir: 'ltr' },
    { key: 'email', label: 'البريد الإلكتروني الحقيقي', dir: 'ltr' },
    { key: 'whatsapp', label: 'واتساب', dir: 'ltr' },
    { key: 'addressAr', label: 'العناوين بالعربية', multiline: true },
    { key: 'addressEn', label: 'Addresses in English', multiline: true, dir: 'ltr' },
    { key: 'hoursAr', label: 'مواعيد العمل بالعربية' },
    { key: 'hoursEn', label: 'Hours in English', dir: 'ltr' },
    { key: 'facebookUrl', label: 'Facebook URL', dir: 'ltr' },
    { key: 'instagramUrl', label: 'Instagram URL', dir: 'ltr' },
  ]
  return (
    <Card>
      <h2 className="text-lg font-bold">بيانات التواصل</h2>
      <p className="mt-1 mb-5 text-sm text-muted">
        اترك الحقول غير المتوفرة فارغة. لا تضف بيانات مؤقتة.
      </p>
      <form
        onSubmit={(event) => {
          event.preventDefault()
          setError(null)
          if (!siteSettingsSchema.safeParse(v).success) {
            setError('تحقق من أرقام الهواتف بصيغة دولية والبريد وروابط HTTPS.')
            return
          }
          save.mutate()
        }}
        className="grid gap-4 sm:grid-cols-2"
      >
        {error ? (
          <Alert tone="danger" className="sm:col-span-2">
            {error}
          </Alert>
        ) : null}
        {fields.map(({ key, label, multiline, dir }) => (
          <Field key={key} label={label}>
            {(props) => {
              const control = {
                ...props,
                dir,
                value: v[key] ?? '',
                onChange: (event: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) =>
                  setV({
                    ...v,
                    [key]:
                      event.target.value ||
                      ([
                        'phone',
                        'secondaryPhone',
                        'email',
                        'whatsapp',
                        'facebookUrl',
                        'instagramUrl',
                      ].includes(key)
                        ? null
                        : ''),
                  }),
              }
              return multiline ? (
                <Textarea {...control} rows={2} maxLength={1000} />
              ) : (
                <Input {...control} />
              )
            }}
          </Field>
        ))}
        <Button type="submit" loading={save.isPending} className="justify-self-start sm:col-span-2">
          حفظ بيانات التواصل
        </Button>
      </form>
    </Card>
  )
}
