'use client'

import { Field, Input, Select, Textarea } from '@fk/ui'
import type { UseFormReturn } from 'react-hook-form'
import { z } from 'zod'
import { validDate } from '@/lib/format'

export const identityValuesSchema = z.object({
  name: z.string().trim().min(1, 'اكتب اسم المتعلم').max(200, 'الاسم طويل جداً'),
  dob: z
    .string()
    .refine((value) => validDate(value) && value >= '0001-01-01', 'أدخل تاريخ ميلاد صحيحاً'),
  gender: z.enum(['', 'boy', 'girl']),
  address: z.string().trim().max(500, 'العنوان طويل جداً'),
})

export type IdentityValues = z.infer<typeof identityValuesSchema>

export function IdentityFields({
  form,
  disabled = false,
}: {
  form: UseFormReturn<IdentityValues>
  disabled?: boolean
}) {
  return (
    <fieldset disabled={disabled} className="grid min-w-0 gap-4 sm:grid-cols-2">
      <legend className="sr-only">بيانات هوية المتعلم</legend>
      <Field label="اسم المتعلم" required error={form.formState.errors.name?.message}>
        {(props) => (
          <Input {...props} {...form.register('name')} maxLength={200} autoComplete="name" />
        )}
      </Field>
      <Field label="تاريخ الميلاد" required error={form.formState.errors.dob?.message}>
        {(props) => <Input {...props} {...form.register('dob')} type="date" />}
      </Field>
      <Field label="النوع" error={form.formState.errors.gender?.message}>
        {(props) => (
          <Select {...props} {...form.register('gender')}>
            <option value="">غير محدد</option>
            <option value="boy">ولد</option>
            <option value="girl">بنت</option>
          </Select>
        )}
      </Field>
      <Field label="العنوان" error={form.formState.errors.address?.message}>
        {(props) => (
          <Textarea
            {...props}
            {...form.register('address')}
            maxLength={500}
            rows={2}
            autoComplete="street-address"
          />
        )}
      </Field>
    </fieldset>
  )
}
