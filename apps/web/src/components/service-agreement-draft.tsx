'use client'
import { serviceAgreementDraftSchema, type ServiceAgreementDraft } from '@fk/shared'
import { Button, Field, Input, Select } from '@fk/ui'
import { formatDate } from '@/lib/format'
import styles from '@/components/staff-service-assignments.module.css'
export type AgreementForm = {
  billingModel: string
  currency: string
  amount: string
  paymentMode: string
  monthlyPeriod: string
  partialMonthBilling?: string
  terms: string
  installments: { dueOn: string; amount: string }[]
}
export const agreementForm = (v: ServiceAgreementDraft): AgreementForm => ({
  billingModel: v.billingModel ?? '',
  currency: v.currency ?? '',
  amount: v.amountMinor === null ? '' : (v.amountMinor / 100).toFixed(2),
  paymentMode: v.paymentMode ?? '',
  monthlyPeriod: v.monthlyPeriod ?? '',
  ...(Object.hasOwn(v, 'partialMonthBilling')
    ? { partialMonthBilling: v.partialMonthBilling ?? '' }
    : {}),
  terms: v.terms,
  installments: v.installments.map((i) => ({
    dueOn: i.dueOn ?? '',
    amount: i.amountMinor === null ? '' : (i.amountMinor / 100).toFixed(2),
  })),
})
function minor(value: string) {
  if (value === '') return null
  if (!/^(0|[1-9]\d{0,9})(\.\d{1,2})?$/.test(value))
    throw new Error('اكتب مبلغًا صحيحًا بحد أقصى منزلتين عشريتين.')
  const [whole, fraction = ''] = value.split('.')
  return Number(BigInt(whole!) * 100n + BigInt(fraction.padEnd(2, '0')))
}
export function agreementInput(v: AgreementForm): ServiceAgreementDraft {
  const parsed = serviceAgreementDraftSchema.safeParse({
    billingModel: v.billingModel || null,
    currency: v.currency || null,
    amountMinor: minor(v.amount),
    paymentMode: v.paymentMode || null,
    monthlyPeriod: v.monthlyPeriod || null,
    ...(v.partialMonthBilling !== undefined
      ? { partialMonthBilling: v.billingModel === 'monthly' ? v.partialMonthBilling || null : null }
      : {}),
    terms: v.terms,
    installments: v.installments.map((i) => ({
      dueOn: i.dueOn || null,
      amountMinor: minor(i.amount),
    })),
  })
  if (!parsed.success)
    throw new Error('راجع نمط الرسوم والعملة والمبالغ وطريقة السداد وبيانات الدفعات.')
  return parsed.data
}
export const AGREEMENT_GAPS: Record<string, string> = {
  billingModel: 'نمط الرسوم',
  currency: 'العملة',
  amountMinor: 'المبلغ',
  paymentMode: 'طريقة السداد',
  monthlyPeriod: 'تعريف الشهر',
  partialMonthBilling: 'حساب الشهر الجزئي في البداية أو النهاية',
  installments: 'بيانات الدفعات',
  installmentTotal: 'مجموع الدفعات لا يطابق الإجمالي',
}
export function AgreementSummary({ value: v }: { value: ServiceAgreementDraft }) {
  return (
    <div className="min-w-0 space-y-2 text-sm">
      <p>
        نمط الرسوم:{' '}
        {v.billingModel === 'fixed_total'
          ? 'إجمالي الكورس'
          : v.billingModel === 'monthly'
            ? 'قيمة الفترة الشهرية'
            : 'غير محدد'}
      </p>
      <p>
        المبلغ المقترح: {v.amountMinor === null ? 'غير محدد' : (v.amountMinor / 100).toFixed(2)} ·
        العملة: {v.currency ?? 'غير محددة'}
      </p>
      <p>
        السداد:{' '}
        {v.paymentMode === 'full'
          ? 'دفعة كاملة'
          : v.paymentMode === 'installments'
            ? 'دفعات'
            : 'غير محدد'}
      </p>
      {v.billingModel === 'monthly' ? (
        <div className="space-y-2">
          <p>
            تعريف الشهر:{' '}
            {v.monthlyPeriod === 'calendar'
              ? 'شهر تقويمي'
              : v.monthlyPeriod === 'subscription_date'
                ? 'من بداية الاشتراك'
                : 'غير محدد'}
          </p>
          <p>
            الشهر الجزئي في البداية أو النهاية:{' '}
            {v.partialMonthBilling === 'full'
              ? 'قيمة شهر كامل'
              : v.partialMonthBilling === 'prorated'
                ? 'بنسبة أيام الاشتراك الفعلية'
                : 'غير محدد'}
          </p>
        </div>
      ) : null}
      {v.installments.map((i, n) => (
        <p key={n}>
          الدفعة {n + 1}: {i.amountMinor === null ? 'غير محددة' : (i.amountMinor / 100).toFixed(2)}{' '}
          · {i.dueOn ? formatDate(i.dueOn) : 'موعد غير محدد'}
        </p>
      ))}
      <p className="whitespace-pre-wrap wrap-break-word">
        الشروط المقترحة: {v.terms || 'غير محددة'}
      </p>
    </div>
  )
}
export function AgreementFields({
  value: v,
  onChange,
  disabled,
}: {
  value: AgreementForm
  onChange: (v: AgreementForm) => void
  disabled: boolean
}) {
  return (
    <fieldset disabled={disabled} className="min-w-0 space-y-4 rounded-xl border border-border p-3">
      <legend className="px-2 font-bold">مسودة اتفاق السعر</legend>
      <Field label="نمط الرسوم">
        {(p) => (
          <Select
            {...p}
            value={v.billingModel}
            onChange={(e) =>
              onChange({
                ...v,
                billingModel: e.target.value,
                monthlyPeriod: e.target.value === 'monthly' ? v.monthlyPeriod : '',
                ...(e.target.value === 'monthly'
                  ? { partialMonthBilling: v.partialMonthBilling ?? '' }
                  : v.partialMonthBilling !== undefined
                    ? { partialMonthBilling: '' }
                    : {}),
                paymentMode:
                  e.target.value === 'monthly' && v.paymentMode === 'installments'
                    ? ''
                    : v.paymentMode,
                installments: e.target.value === 'monthly' ? [] : v.installments,
              })
            }
          >
            <option value="">غير محدد</option>
            <option value="fixed_total">إجمالي كورس محدد</option>
            <option value="monthly">اشتراك شهري</option>
          </Select>
        )}
      </Field>
      <Field label="عملة الاتفاق" hint="كود العملة من خطة السعر؛ لن تُختار عملة تلقائيًا.">
        {(p) => (
          <Input
            {...p}
            dir="ltr"
            value={v.currency}
            maxLength={3}
            onChange={(e) => onChange({ ...v, currency: e.target.value.toUpperCase() })}
          />
        )}
      </Field>
      <Field label="المبلغ المقترح" hint="بوحدة العملة، بحد أقصى منزلتين عشريتين.">
        {(p) => (
          <Input
            {...p}
            dir="ltr"
            inputMode="decimal"
            value={v.amount}
            onChange={(e) => onChange({ ...v, amount: e.target.value })}
          />
        )}
      </Field>
      <Field label="طريقة سداد الاتفاق">
        {(p) => (
          <Select
            {...p}
            value={v.paymentMode}
            onChange={(e) =>
              onChange({
                ...v,
                paymentMode: e.target.value,
                installments: e.target.value === 'installments' ? v.installments : [],
              })
            }
          >
            <option value="">غير محدد</option>
            <option value="full">دفعة كاملة</option>
            <option value="installments" disabled={v.billingModel === 'monthly'}>
              دفعات للإجمالي المحدد
            </option>
          </Select>
        )}
      </Field>
      {v.billingModel === 'monthly' ? (
        <div className="space-y-4">
          <Field label="تعريف الشهر">
            {(p) => (
              <Select
                {...p}
                value={v.monthlyPeriod}
                onChange={(e) => onChange({ ...v, monthlyPeriod: e.target.value })}
              >
                <option value="">غير محدد</option>
                <option value="calendar">شهر تقويمي</option>
                <option value="subscription_date">من بداية الاشتراك</option>
              </Select>
            )}
          </Field>
          <Field
            label="حساب الشهر الجزئي في البداية أو النهاية"
            required
            hint="يطبق على أول فترة وآخر فترة إذا لم تشمل شهرًا كاملًا."
          >
            {(p) => (
              <Select
                {...p}
                value={v.partialMonthBilling ?? ''}
                onChange={(e) => onChange({ ...v, partialMonthBilling: e.target.value })}
              >
                <option value="">اختر طريقة الحساب</option>
                <option value="full">قيمة شهر كامل</option>
                <option value="prorated">بنسبة أيام الاشتراك الفعلية</option>
              </Select>
            )}
          </Field>
        </div>
      ) : null}
      {v.paymentMode === 'installments' ? (
        <div className="space-y-3">
          {v.installments.map((i, n) => (
            <div key={n} className="min-w-0 space-y-2 rounded-lg border border-border p-2">
              <Field label={`قيمة الدفعة ${n + 1}`}>
                {(p) => (
                  <Input
                    {...p}
                    dir="ltr"
                    inputMode="decimal"
                    value={i.amount}
                    onChange={(e) =>
                      onChange({
                        ...v,
                        installments: v.installments.map((j, k) =>
                          k === n ? { ...j, amount: e.target.value } : j,
                        ),
                      })
                    }
                  />
                )}
              </Field>
              <Field label={`موعد الدفعة ${n + 1}`}>
                {(p) => (
                  <Input
                    {...p}
                    type="date"
                    className={styles.date}
                    value={i.dueOn}
                    onChange={(e) =>
                      onChange({
                        ...v,
                        installments: v.installments.map((j, k) =>
                          k === n ? { ...j, dueOn: e.target.value } : j,
                        ),
                      })
                    }
                  />
                )}
              </Field>
              <Button
                variant="ghost"
                onClick={() =>
                  onChange({ ...v, installments: v.installments.filter((_, k) => k !== n) })
                }
              >
                إزالة الدفعة {n + 1}
              </Button>
            </div>
          ))}
          <Button
            variant="outline"
            disabled={v.installments.length >= 24}
            onClick={() =>
              onChange({ ...v, installments: [...v.installments, { amount: '', dueOn: '' }] })
            }
          >
            إضافة دفعة
          </Button>
        </div>
      ) : null}
      <Field label="شروط الاتفاق المقترحة">
        {(p) => (
          <textarea
            {...p}
            className="min-h-24 w-full rounded-lg border border-border bg-surface p-2"
            maxLength={5000}
            value={v.terms}
            onChange={(e) => onChange({ ...v, terms: e.target.value })}
          />
        )}
      </Field>
    </fieldset>
  )
}
