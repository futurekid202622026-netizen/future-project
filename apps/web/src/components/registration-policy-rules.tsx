'use client'

import { registrationRulesComplete, type CourseRegistrationRules } from '@fk/shared'
import { Alert, Badge, Button, Field, Select } from '@fk/ui'

const fields = [
  {
    key: 'groupSelection',
    label: 'اختيار المجموعة',
    options: [
      ['family_choice', 'تختار الأسرة المجموعة'],
      ['staff_assignment', 'توزع الإدارة على المجموعة لاحقًا'],
    ],
  },
  {
    key: 'seatConfirmation',
    label: 'تأكيد المقعد',
    options: [
      ['before_payment', 'قبل السداد'],
      ['after_payment', 'بعد السداد'],
    ],
  },
  {
    key: 'learnerAccess',
    label: 'حساب المتعلم في الخدمة',
    options: [
      ['family_only', 'التعامل من حساب الأسرة فقط'],
      ['learner_allowed', 'السماح بحساب متعلم وفق شروط السن والخدمة'],
    ],
  },
] as const
export function RegistrationRulesSummary({ rules }: { rules: CourseRegistrationRules | null }) {
  return (
    <div className="my-3 min-w-0 rounded-xl border border-border p-3 text-sm">
      <h4 className="mb-2 font-bold">قواعد تسجيل الكورس</h4>
      {!rules ? (
        <p className="text-muted">وثيقة فقط؛ اختيارات تسجيل الكورس غير محددة.</p>
      ) : (
        <>
          <Badge tone={registrationRulesComplete(rules) ? 'success' : 'warning'}>
            {registrationRulesComplete(rules)
              ? 'اختيارات التسجيل مكتملة'
              : 'اختيارات التسجيل غير مكتملة'}
          </Badge>
          <dl className="mt-3 space-y-2">
            {fields.map((field) => (
              <div key={field.key}>
                <dt className="text-muted">{field.label}</dt>
                <dd className="wrap-break-word">
                  {field.options.find(([value]) => value === rules[field.key])?.[1] ?? 'غير محدد'}
                </dd>
              </div>
            ))}
          </dl>
        </>
      )}
      <p className="mt-3 text-xs text-muted">
        اكتمال الاختيارات ليس قبول تسجيل. يلزم إصدار معتمد سارٍ واتفاق وسعة وشروط السن وصلاحيات
        العملية عند تنفيذ التسجيل.
      </p>
    </div>
  )
}
export function RegistrationRulesEditor({
  rules,
  disabled,
  onChange,
}: {
  rules: CourseRegistrationRules | null
  disabled: boolean
  onChange: (value: CourseRegistrationRules | null) => void
}) {
  return (
    <fieldset disabled={disabled} className="min-w-0 space-y-4 rounded-xl border border-border p-3">
      <legend className="px-2 font-bold">قواعد تسجيل الكورس</legend>
      <Alert>
        احفظ الاختيارات غير المكتملة كمسودة. يلزم تحديد الثلاثة قبل إرسال قواعد التسجيل للاعتماد.
        هذه الخيارات لا تنشئ حسابًا أو مقعدًا أو تحصيلًا.
      </Alert>
      {!rules ? (
        <Button
          variant="outline"
          onClick={() =>
            onChange({
              schemaVersion: 1,
              groupSelection: null,
              seatConfirmation: null,
              learnerAccess: null,
            })
          }
        >
          إعداد قواعد تسجيل الكورس
        </Button>
      ) : (
        <>
          {fields.map((field) => (
            <Field key={field.key} label={field.label}>
              {(p) => (
                <Select
                  {...p}
                  value={rules[field.key] ?? ''}
                  onChange={(e) => onChange({ ...rules, [field.key]: e.target.value || null })}
                >
                  <option value="">غير محدد</option>
                  {field.options.map(([value, label]) => (
                    <option key={value} value={value}>
                      {label}
                    </option>
                  ))}
                </Select>
              )}
            </Field>
          ))}
          <Button variant="outline" onClick={() => onChange(null)}>
            إزالة قواعد التسجيل من المسودة
          </Button>
        </>
      )}
    </fieldset>
  )
}
