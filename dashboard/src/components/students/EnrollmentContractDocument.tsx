import type { ReactNode } from 'react'
import type { Student } from '@/types/nursery'
import {
  DELIVERY_LABELS_AR,
  ENROLLMENT_PAYMENT_LABELS_AR,
  FEE_CYCLE_LABELS_AR,
  GENDER_LABELS_AR,
  NURSERY_SHIFT_LABELS_AR,
} from '@/types/nursery'
import { NURSERY_INSTRUCTIONS } from '@/components/students/StudentApplicationForm'
import { ORG_NAME_AR, ORG_NAME_EN } from '@/lib/brand'
import { SecureImg } from '@/components/ui/secure-img'

function dash(value?: string | null) {
  return value?.trim() ? value : '—'
}

function dateAr(iso?: string | null) {
  return iso ? iso.slice(0, 10) : '—'
}

function Field({
  label,
  value,
  dir,
}: {
  label: string
  value?: string | null
  dir?: 'ltr' | 'rtl'
}) {
  return (
    <p className="flex justify-between gap-4 border-b border-dashed border-navy/20 py-1.5 text-sm">
      <span className="text-muted">{label}</span>
      <span dir={dir}>{dash(value)}</span>
    </p>
  )
}

function IdPhotos({
  frontUrl,
  backUrl,
  person,
}: {
  frontUrl?: string
  backUrl?: string
  person: string
}) {
  return (
    <div className="mt-3 grid grid-cols-2 gap-3">
      <div>
        <p className="mb-1 text-xs text-muted">بطاقة {person} — الوجه</p>
        {frontUrl ? (
          <SecureImg
            path={frontUrl}
            alt={`بطاقة ${person} وجه`}
            className="h-24 w-full rounded-md object-cover"
            crossOrigin="anonymous"
          />
        ) : (
          <div className="flex h-24 items-center justify-center rounded-md border border-dashed border-navy/30 text-xs text-muted">
            غير مرفقة
          </div>
        )}
      </div>
      <div>
        <p className="mb-1 text-xs text-muted">بطاقة {person} — الظهر</p>
        {backUrl ? (
          <SecureImg
            path={backUrl}
            alt={`بطاقة ${person} ظهر`}
            className="h-24 w-full rounded-md object-cover"
            crossOrigin="anonymous"
          />
        ) : (
          <div className="flex h-24 items-center justify-center rounded-md border border-dashed border-navy/30 text-xs text-muted">
            غير مرفقة
          </div>
        )}
      </div>
    </div>
  )
}

function Section({
  title,
  children,
}: {
  title: string
  children: ReactNode
}) {
  return (
    <section className="space-y-2">
      <h2 className="rounded-md bg-navy px-3 py-1.5 text-sm font-semibold text-white">
        {title}
      </h2>
      <div>{children}</div>
    </section>
  )
}

export function EnrollmentContractDocument({ student }: { student: Student }) {
  const gender =
    student.gender === 'boy' || student.gender === 'girl'
      ? GENDER_LABELS_AR[student.gender]
      : '—'
  const delivery =
    student.pickup?.method === 'nursery' || student.pickup?.method === 'guardian'
      ? DELIVERY_LABELS_AR[student.pickup.method]
      : '—'
  const feeCycle =
    student.feeCycle === 'monthly' || student.feeCycle === 'annual'
      ? FEE_CYCLE_LABELS_AR[student.feeCycle]
      : '—'
  const payMethod =
    student.enrollmentPaymentMethod === 'cash' ||
    student.enrollmentPaymentMethod === 'wallet'
      ? ENROLLMENT_PAYMENT_LABELS_AR[student.enrollmentPaymentMethod]
      : '—'

  return (
    <article
      dir="rtl"
      lang="ar"
      className="enrollment-contract mx-auto max-w-[800px] rounded-xl border-2 border-navy bg-white p-6 text-navy shadow-soft print:max-w-none print:border print:shadow-none"
    >
      <header className="mb-6 flex items-start justify-between gap-4 border-b-2 border-amber-500 pb-4">
        <div>
          {student.photoUrl ? (
            <SecureImg
              path={student.photoUrl}
              alt={student.name}
              className="h-24 w-20 rounded-md object-cover"
              crossOrigin="anonymous"
            />
          ) : (
            <div className="flex h-24 w-20 items-center justify-center rounded-md border border-dashed border-navy/30 text-xs text-muted">
              صورة الطفل
            </div>
          )}
        </div>
        <div className="text-right">
          <p className="font-display text-2xl font-bold">{ORG_NAME_AR}</p>
          <p className="text-xs font-semibold tracking-[0.12em] text-muted" dir="ltr">
            {ORG_NAME_EN}
          </p>
          <h1 className="mt-1 text-xl font-semibold text-amber-700">
            عقد التحاق واستمارة تسجيل طالب
          </h1>
          <p className="mt-2 text-sm text-muted">
            {student.branchName ?? '—'} · {student.className ?? 'بدون فصل'}
          </p>
          <p className="text-sm text-muted" dir="ltr">
            {dateAr(student.enrollmentDate)}
          </p>
        </div>
      </header>

      <div className="space-y-5">
        <Section title="بيانات الطفل">
          <Field label="اسم الطفل" value={student.name} />
          <Field label="تاريخ الميلاد" value={dateAr(student.dob)} dir="ltr" />
          <Field label="النوع" value={gender} />
          <Field label="العنوان" value={student.address} />
        </Section>

        <Section title="بيانات الأب">
          <Field label="الاسم" value={student.father?.name} />
          <Field label="المؤهل" value={student.father?.qualification} />
          <Field label="الوظيفة" value={student.father?.job} />
          <Field label="رقم الهاتف" value={student.father?.phone} dir="ltr" />
          <IdPhotos
            person="الأب"
            frontUrl={student.father?.idFrontUrl}
            backUrl={student.father?.idBackUrl}
          />
        </Section>

        <Section title="بيانات الأم">
          <Field label="الاسم" value={student.mother?.name} />
          <Field label="المؤهل" value={student.mother?.qualification} />
          <Field label="الوظيفة" value={student.mother?.job} />
          <Field label="رقم الهاتف" value={student.mother?.phone} dir="ltr" />
          <IdPhotos
            person="الأم"
            frontUrl={student.mother?.idFrontUrl}
            backUrl={student.mother?.idBackUrl}
          />
        </Section>

        <Section title="توصيل الطفل واستلامه">
          <Field label="توصيل الطفل" value={delivery} />
          <Field
            label="الأشخاص المسموح لهم بالاستلام"
            value={student.pickup?.authorizedName}
          />
          <Field label="صلة القرابة" value={student.pickup?.authorizedRelation} />
        </Section>

        <Section title="الرسوم والمستندات">
          <Field
            label="مواعيد الحضانة"
            value={
              student.nurseryShift && student.nurseryShift in NURSERY_SHIFT_LABELS_AR
                ? NURSERY_SHIFT_LABELS_AR[student.nurseryShift]
                : '—'
            }
          />
          <Field label="نوع الرسوم" value={feeCycle} />
          <Field
            label="قيمة الاشتراك الشهري"
            value={student.monthlyFee ? String(student.monthlyFee) : '—'}
            dir="ltr"
          />
          <Field
            label="قيمة الاشتراك السنوي"
            value={student.annualFee ? String(student.annualFee) : '—'}
            dir="ltr"
          />
          <Field
            label="شهادة الميلاد"
            value={student.birthCertificateReceived ? 'تم التسليم' : 'لم تُسلَّم'}
          />
          <Field label="أخذ الزي" value={student.receivedUniform ? 'نعم' : 'لا'} />
          <Field label="أخذ الكتب" value={student.receivedBooks ? 'نعم' : 'لا'} />
          <Field label="طريقة الدفع" value={payMethod} />
          <Field
            label="إيصال الدفع"
            value={student.paymentReceiptUrl ? 'مرفق' : 'غير مرفق'}
          />
        </Section>

        <Section title="ملاحظات طبية">
          <Field label="هل يعاني من أي مرض؟" value={student.health?.diseases} />
          <Field label="هل لديه حساسية؟" value={student.health?.allergies} />
          <Field label="ملاحظات أخرى" value={student.health?.otherNotes} />
        </Section>

        <Section title="تعليمات هامة">
          <div className="grid gap-4 text-sm sm:grid-cols-2">
            {NURSERY_INSTRUCTIONS.map((group) => (
              <div key={group.title}>
                <p className="mb-1 font-semibold">{group.title}</p>
                <ul className="list-disc space-y-1 pr-5 text-muted">
                  {group.items.map((item) => (
                    <li key={item}>{item}</li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        </Section>

        <div className="rounded-lg bg-amber-50 p-4 text-sm leading-7">
          أقر أنا ولي الأمر بأنني قرأت التعليمات أعلاه وأوافق عليها، وأتعهد
          بالالتزام بها وسداد الرسوم في مواعيدها المحددة.
          {student.applicationConsentAt ? (
            <p className="mt-2 text-muted">تم تسجيل الموافقة إلكترونياً على النظام.</p>
          ) : null}
        </div>

        <div className="flex flex-wrap justify-between gap-6 pt-6 text-sm">
          <p>التاريخ: {dateAr(student.enrollmentDate)}</p>
          <p>توقيع ولي الأمر: ____________________</p>
        </div>
      </div>
    </article>
  )
}
