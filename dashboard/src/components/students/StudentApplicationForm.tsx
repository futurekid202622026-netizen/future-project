import type { ReactNode } from 'react'
import {
  Baby,
  Bus,
  ClipboardCheck,
  HeartPulse,
  School,
  UserRound,
  Wallet,
} from 'lucide-react'
import type {
  EnrollmentPaymentMethod,
  FeeCycle,
  NurseryShift,
  StudentGender,
  StudentHealth,
  StudentParent,
  StudentPickup,
} from '@/types/nursery'
import { FileUploadField } from '@/components/students/FileUploadField'
import { Input } from '@/components/ui/input'
import { cn } from '@/lib/utils'
import { SecureImg } from '@/components/ui/secure-img'

export type StudentApplicationValues = {
  name: string
  dob: string
  gender: StudentGender
  address: string
  photoUrl: string
  father: StudentParent
  mother: StudentParent
  pickup: StudentPickup
  health: StudentHealth
  applicationConsent: boolean
  feeCycle: FeeCycle
  nurseryShift: NurseryShift
  monthlyFee: string
  annualFee: string
  birthCertificateReceived: boolean
  birthCertificateUrl: string
  receivedUniform: boolean
  receivedBooks: boolean
  enrollmentPaymentMethod: EnrollmentPaymentMethod
  paymentReceiptUrl: string
}

export const emptyApplicationValues = (): StudentApplicationValues => ({
  name: '',
  dob: '',
  gender: '',
  address: '',
  photoUrl: '',
  father: { name: '', qualification: '', job: '', phone: '', idFrontUrl: '', idBackUrl: '' },
  mother: { name: '', qualification: '', job: '', phone: '', idFrontUrl: '', idBackUrl: '' },
  pickup: { method: '', authorizedName: '', authorizedRelation: '' },
  health: { diseases: '', allergies: '', otherNotes: '' },
  applicationConsent: false,
  feeCycle: '',
  nurseryShift: '',
  monthlyFee: '',
  annualFee: '',
  birthCertificateReceived: false,
  birthCertificateUrl: '',
  receivedUniform: false,
  receivedBooks: false,
  enrollmentPaymentMethod: '',
  paymentReceiptUrl: '',
})

export const NURSERY_INSTRUCTIONS = [
  {
    title: 'الرسوم',
    items: [
      'تسدد الرسوم من تاريخ 1 إلى 3 من كل شهر.',
      'في حالة الالتحاق منتصف الشهر تحتسب الرسوم شهراً كاملاً.',
      'الإجازات الرسمية لا تخصم من الرسوم.',
    ],
  },
  {
    title: 'الغياب والمواعيد',
    items: [
      'الحضانة غير مسؤولة عن أيام الغياب.',
      'لا ترحّل الرسوم للشهر التالي بسبب الغياب.',
      'يجب الالتزام بمواعيد الحضانة المحددة على فترتين: الصباحية (7:30 صباحاً : 1:00 ظهراً) والمسائية (1:00 ظهراً : 4:00 عصراً).',
    ],
  },
] as const

const controlClass = 'fk-select w-full'

type Props = {
  idPrefix: string
  values: StudentApplicationValues
  onChange: (next: StudentApplicationValues) => void
  extraFields?: ReactNode
  requireConsent?: boolean
  consentLocked?: boolean
}

function FieldLabel({
  htmlFor,
  ar,
  en,
}: {
  htmlFor?: string
  ar: string
  en: string
}) {
  return (
    <label className="block space-y-0.5" htmlFor={htmlFor}>
      <span className="text-sm font-medium text-navy">{ar}</span>
      <span className="block text-[11px] text-muted" dir="ltr">
        {en}
      </span>
    </label>
  )
}

function FormSection({
  title,
  subtitle,
  accent,
  icon,
  children,
}: {
  title: string
  subtitle: string
  accent: string
  icon: ReactNode
  children: ReactNode
}) {
  return (
    <section className="overflow-hidden rounded-2xl border border-navy/10 bg-white">
      <div
        className={cn(
          'flex items-center gap-3 border-b border-navy/5 px-4 py-3',
          accent,
        )}
      >
        <span className="flex size-9 items-center justify-center rounded-xl bg-white/70 text-navy">
          {icon}
        </span>
        <div>
          <h3 className="text-sm font-semibold text-navy">{title}</h3>
          <p className="text-[11px] text-navy/60" dir="ltr">
            {subtitle}
          </p>
        </div>
      </div>
      <div className="grid gap-4 p-4 sm:p-5">{children}</div>
    </section>
  )
}

function Choice({
  name,
  checked,
  onChange,
  required,
  children,
}: {
  name: string
  checked: boolean
  onChange: () => void
  required?: boolean
  children: ReactNode
}) {
  return (
    <label
      className={cn(
        'inline-flex min-h-10 cursor-pointer items-center justify-center rounded-full border px-4 text-sm font-medium transition',
        checked
          ? 'border-navy bg-navy text-white shadow-sm'
          : 'border-navy/15 bg-white text-navy hover:border-navy/30 hover:bg-pastel-yellow/60',
      )}
    >
      <input
        type="radio"
        name={name}
        checked={checked}
        onChange={onChange}
        required={required}
        className="sr-only"
      />
      {children}
    </label>
  )
}

function YesNo({
  name,
  value,
  onChange,
}: {
  name: string
  value: boolean
  onChange: (next: boolean) => void
}) {
  return (
    <div className="inline-flex rounded-full bg-bg p-1 ring-1 ring-navy/10">
      <Choice name={name} checked={value} onChange={() => onChange(true)}>
        نعم
      </Choice>
      <Choice name={name} checked={!value} onChange={() => onChange(false)}>
        لا
      </Choice>
    </div>
  )
}

export function StudentApplicationForm({
  idPrefix,
  values,
  onChange,
  extraFields,
  requireConsent = true,
  consentLocked = false,
}: Props) {
  const set = (patch: Partial<StudentApplicationValues>) =>
    onChange({ ...values, ...patch })

  const setFather = (patch: Partial<StudentParent>) =>
    set({ father: { ...values.father, ...patch } })

  const setMother = (patch: Partial<StudentParent>) =>
    set({ mother: { ...values.mother, ...patch } })

  const setPickup = (patch: Partial<StudentPickup>) =>
    set({ pickup: { ...values.pickup, ...patch } })

  const setHealth = (patch: Partial<StudentHealth>) =>
    set({ health: { ...values.health, ...patch } })

  const textareaClass =
    'min-h-[88px] w-full rounded-xl border border-navy/10 bg-white px-3.5 py-2.5 text-sm shadow-sm'

  return (
    <div className="space-y-4">
      <FormSection
        title="بيانات الطفل"
        subtitle="Child information"
        accent="bg-pastel-yellow/80"
        icon={<Baby className="size-4" aria-hidden />}
      >
        <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_160px]">
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-2 sm:col-span-2">
              <FieldLabel htmlFor={`${idPrefix}-name`} ar="اسم الطفل" en="Child's Name" />
              <Input
                id={`${idPrefix}-name`}
                value={values.name}
                onChange={(e) => set({ name: e.target.value })}
                required
              />
            </div>
            <div className="space-y-2">
              <FieldLabel htmlFor={`${idPrefix}-dob`} ar="تاريخ الميلاد" en="Date of Birth" />
              <Input
                id={`${idPrefix}-dob`}
                type="date"
                dir="ltr"
                value={values.dob}
                onChange={(e) => set({ dob: e.target.value })}
                required
              />
            </div>
            <div className="space-y-2">
              <FieldLabel ar="النوع" en="Gender" />
              <div className="flex flex-wrap gap-2">
                <Choice
                  name={`${idPrefix}-gender`}
                  checked={values.gender === 'boy'}
                  required
                  onChange={() => set({ gender: 'boy' })}
                >
                  ولد
                </Choice>
                <Choice
                  name={`${idPrefix}-gender`}
                  checked={values.gender === 'girl'}
                  required
                  onChange={() => set({ gender: 'girl' })}
                >
                  بنت
                </Choice>
              </div>
            </div>
            <div className="space-y-2 sm:col-span-2">
              <FieldLabel htmlFor={`${idPrefix}-address`} ar="العنوان" en="Address" />
              <Input
                id={`${idPrefix}-address`}
                value={values.address}
                onChange={(e) => set({ address: e.target.value })}
              />
            </div>
          </div>
          <div className="space-y-2">
            <FieldLabel ar="صورة الطفل" en="Photo 4×6" />
            <div className="overflow-hidden rounded-2xl border-2 border-dashed border-navy/15 bg-pastel-yellow/30">
              <div className="flex aspect-3/4 items-center justify-center">
                {values.photoUrl ? (
                  <SecureImg
                    path={values.photoUrl}
                    alt="صورة الطفل"
                    className="h-full w-full object-cover"
                  />
                ) : (
                  <span className="px-3 text-center text-xs text-muted">
                    صورة اختيارية
                  </span>
                )}
              </div>
            </div>
            <FileUploadField
              id={`${idPrefix}-photo`}
              value={values.photoUrl}
              onChange={(photoUrl) => set({ photoUrl })}
              accept="image/*"
              previewAlt="صورة الطفل"
              showPreview={false}
              compact
            />
          </div>
        </div>
      </FormSection>

      {extraFields ? (
        <FormSection
          title="بيانات الالتحاق"
          subtitle="Branch & class"
          accent="bg-pastel-purple/60"
          icon={<School className="size-4" aria-hidden />}
        >
          {extraFields}
        </FormSection>
      ) : null}

      <div className="grid gap-4 lg:grid-cols-2">
        <FormSection
          title="بيانات الأب"
          subtitle="Father's data"
          accent="bg-pastel-green/80"
          icon={<UserRound className="size-4" aria-hidden />}
        >
          <div className="space-y-2">
            <FieldLabel htmlFor={`${idPrefix}-fname`} ar="اسم الأب" en="Father Name" />
            <Input
              id={`${idPrefix}-fname`}
              value={values.father.name}
              onChange={(e) => setFather({ name: e.target.value })}
            />
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-2">
              <FieldLabel htmlFor={`${idPrefix}-fqual`} ar="المؤهل" en="Qualification" />
              <Input
                id={`${idPrefix}-fqual`}
                value={values.father.qualification}
                onChange={(e) => setFather({ qualification: e.target.value })}
              />
            </div>
            <div className="space-y-2">
              <FieldLabel htmlFor={`${idPrefix}-fjob`} ar="الوظيفة" en="Job" />
              <Input
                id={`${idPrefix}-fjob`}
                value={values.father.job}
                onChange={(e) => setFather({ job: e.target.value })}
              />
            </div>
          </div>
          <div className="space-y-2">
            <FieldLabel htmlFor={`${idPrefix}-fphone`} ar="رقم الهاتف" en="Phone Number" />
            <Input
              id={`${idPrefix}-fphone`}
              dir="ltr"
              value={values.father.phone}
              onChange={(e) => setFather({ phone: e.target.value })}
            />
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-2">
              <FieldLabel ar="صورة بطاقة الأب — الوجه" en="Father ID front" />
              <FileUploadField
                id={`${idPrefix}-fid-front`}
                value={values.father.idFrontUrl}
                onChange={(idFrontUrl) => setFather({ idFrontUrl })}
                accept="image/*"
                previewAlt="وجه بطاقة الأب"
                compact
              />
            </div>
            <div className="space-y-2">
              <FieldLabel ar="صورة بطاقة الأب — الظهر" en="Father ID back" />
              <FileUploadField
                id={`${idPrefix}-fid-back`}
                value={values.father.idBackUrl}
                onChange={(idBackUrl) => setFather({ idBackUrl })}
                accept="image/*"
                previewAlt="ظهر بطاقة الأب"
                compact
              />
            </div>
          </div>
        </FormSection>

        <FormSection
          title="بيانات الأم"
          subtitle="Mother's data"
          accent="bg-pastel-blue/80"
          icon={<UserRound className="size-4" aria-hidden />}
        >
          <div className="space-y-2">
            <FieldLabel htmlFor={`${idPrefix}-mname`} ar="اسم الأم" en="Mother Name" />
            <Input
              id={`${idPrefix}-mname`}
              value={values.mother.name}
              onChange={(e) => setMother({ name: e.target.value })}
              required
            />
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-2">
              <FieldLabel htmlFor={`${idPrefix}-mqual`} ar="المؤهل" en="Qualification" />
              <Input
                id={`${idPrefix}-mqual`}
                value={values.mother.qualification}
                onChange={(e) => setMother({ qualification: e.target.value })}
              />
            </div>
            <div className="space-y-2">
              <FieldLabel htmlFor={`${idPrefix}-mjob`} ar="الوظيفة" en="Job" />
              <Input
                id={`${idPrefix}-mjob`}
                value={values.mother.job}
                onChange={(e) => setMother({ job: e.target.value })}
              />
            </div>
          </div>
          <div className="space-y-2">
            <FieldLabel htmlFor={`${idPrefix}-mphone`} ar="رقم الهاتف" en="Phone Number" />
            <Input
              id={`${idPrefix}-mphone`}
              dir="ltr"
              value={values.mother.phone}
              onChange={(e) => setMother({ phone: e.target.value })}
            />
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-2">
              <FieldLabel ar="صورة بطاقة الأم — الوجه" en="Mother ID front" />
              <FileUploadField
                id={`${idPrefix}-mid-front`}
                value={values.mother.idFrontUrl}
                onChange={(idFrontUrl) => setMother({ idFrontUrl })}
                accept="image/*"
                previewAlt="وجه بطاقة الأم"
                compact
              />
            </div>
            <div className="space-y-2">
              <FieldLabel ar="صورة بطاقة الأم — الظهر" en="Mother ID back" />
              <FileUploadField
                id={`${idPrefix}-mid-back`}
                value={values.mother.idBackUrl}
                onChange={(idBackUrl) => setMother({ idBackUrl })}
                accept="image/*"
                previewAlt="ظهر بطاقة الأم"
                compact
              />
            </div>
          </div>
        </FormSection>
      </div>

      <FormSection
        title="توصيل الطفل واستلامه"
        subtitle="Pickup & delivery"
        accent="bg-pastel-yellow/80"
        icon={<Bus className="size-4" aria-hidden />}
      >
        <div className="space-y-2">
          <FieldLabel ar="توصيل الطفل" en="Child Delivery" />
          <div className="flex flex-wrap gap-2">
            <Choice
              name={`${idPrefix}-delivery`}
              checked={values.pickup.method === 'nursery'}
              onChange={() => setPickup({ method: 'nursery' })}
            >
              الحضانة
            </Choice>
            <Choice
              name={`${idPrefix}-delivery`}
              checked={values.pickup.method === 'guardian'}
              onChange={() => setPickup({ method: 'guardian' })}
            >
              بمعرفة ولي الأمر
            </Choice>
          </div>
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="space-y-2">
            <FieldLabel
              htmlFor={`${idPrefix}-auth-name`}
              ar="الأشخاص المسموح لهم بالاستلام"
              en="Authorized Persons"
            />
            <Input
              id={`${idPrefix}-auth-name`}
              value={values.pickup.authorizedName}
              onChange={(e) => setPickup({ authorizedName: e.target.value })}
            />
          </div>
          <div className="space-y-2">
            <FieldLabel
              htmlFor={`${idPrefix}-auth-rel`}
              ar="صلة القرابة"
              en="Relationship"
            />
            <Input
              id={`${idPrefix}-auth-rel`}
              value={values.pickup.authorizedRelation}
              onChange={(e) => setPickup({ authorizedRelation: e.target.value })}
            />
          </div>
        </div>
      </FormSection>

      <FormSection
        title="الرسوم والمستندات"
        subtitle="Fees & documents"
        accent="bg-pastel-green/70"
        icon={<Wallet className="size-4" aria-hidden />}
      >
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="space-y-2">
            <FieldLabel ar="نوع الرسوم" en="Fee cycle" />
            <div className="flex flex-wrap gap-2">
              <Choice
                name={`${idPrefix}-fee-cycle`}
                checked={values.feeCycle === 'monthly'}
                onChange={() => set({ feeCycle: 'monthly' })}
              >
                شهري
              </Choice>
              <Choice
                name={`${idPrefix}-fee-cycle`}
                checked={values.feeCycle === 'annual'}
                onChange={() => set({ feeCycle: 'annual' })}
              >
                سنوي
              </Choice>
            </div>
          </div>
          <div className="space-y-2">
            <FieldLabel ar="طريقة الدفع" en="Payment method" />
            <div className="flex flex-wrap gap-2">
              <Choice
                name={`${idPrefix}-pay-method`}
                checked={values.enrollmentPaymentMethod === 'cash'}
                onChange={() => set({ enrollmentPaymentMethod: 'cash' })}
              >
                نقدي
              </Choice>
              <Choice
                name={`${idPrefix}-pay-method`}
                checked={values.enrollmentPaymentMethod === 'wallet'}
                onChange={() => set({ enrollmentPaymentMethod: 'wallet' })}
              >
                كاش
              </Choice>
            </div>
          </div>
          <div className="space-y-2 sm:col-span-2">
            <FieldLabel ar="مواعيد الحضانة داخل العقد" en="Nursery hours" />
            <div className="flex flex-wrap gap-2">
              <Choice
                name={`${idPrefix}-shift`}
                checked={values.nurseryShift === 'morning'}
                onChange={() => set({ nurseryShift: 'morning' })}
              >
                الفترة الصباحية (7:30 صباحاً : 1:00 ظهراً)
              </Choice>
              <Choice
                name={`${idPrefix}-shift`}
                checked={values.nurseryShift === 'evening'}
                onChange={() => set({ nurseryShift: 'evening' })}
              >
                الفترة المسائية (1:00 ظهراً : 4:00 عصراً)
              </Choice>
              <Choice
                name={`${idPrefix}-shift`}
                checked={values.nurseryShift === 'both'}
                onChange={() => set({ nurseryShift: 'both' })}
              >
                الفترتان
              </Choice>
            </div>
          </div>
          <div className="space-y-2">
            <FieldLabel htmlFor={`${idPrefix}-monthly-fee`} ar="قيمة الاشتراك الشهري" en="Monthly fee" />
            <Input
              id={`${idPrefix}-monthly-fee`}
              type="number"
              min={0}
              dir="ltr"
              value={values.monthlyFee}
              onChange={(e) => set({ monthlyFee: e.target.value })}
              placeholder="حسب الاتفاق"
            />
          </div>
          <div className="space-y-2">
            <FieldLabel htmlFor={`${idPrefix}-annual-fee`} ar="قيمة الاشتراك السنوي" en="Annual fee" />
            <Input
              id={`${idPrefix}-annual-fee`}
              type="number"
              min={0}
              dir="ltr"
              value={values.annualFee}
              onChange={(e) => set({ annualFee: e.target.value })}
              placeholder="حسب الاتفاق"
            />
          </div>
          <div className="space-y-2">
            <FieldLabel ar="هل أخذ الزي؟" en="Uniform" />
            <YesNo
              name={`${idPrefix}-uniform`}
              value={values.receivedUniform}
              onChange={(receivedUniform) => set({ receivedUniform })}
            />
          </div>
          <div className="space-y-2">
            <FieldLabel ar="هل أخذ الكتب؟" en="Books" />
            <YesNo
              name={`${idPrefix}-books`}
              value={values.receivedBooks}
              onChange={(receivedBooks) => set({ receivedBooks })}
            />
          </div>
        </div>
        <div className="grid gap-4 lg:grid-cols-2">
          <div className="space-y-2 rounded-xl bg-bg/80 p-3">
            <FieldLabel ar="شهادة الميلاد" en="Birth certificate" />
            <YesNo
              name={`${idPrefix}-birth-cert`}
              value={values.birthCertificateReceived}
              onChange={(birthCertificateReceived) =>
                set({ birthCertificateReceived })
              }
            />
            <FileUploadField
              id={`${idPrefix}-birth-file`}
              value={values.birthCertificateUrl}
              onChange={(birthCertificateUrl) =>
                set({
                  birthCertificateUrl,
                  birthCertificateReceived:
                    Boolean(birthCertificateUrl) || values.birthCertificateReceived,
                })
              }
              previewAlt="شهادة الميلاد"
            />
          </div>
          <div className="space-y-2 rounded-xl bg-bg/80 p-3">
            <FieldLabel ar="صورة إيصال الدفع" en="Payment receipt" />
            <FileUploadField
              id={`${idPrefix}-receipt`}
              value={values.paymentReceiptUrl}
              onChange={(paymentReceiptUrl) => set({ paymentReceiptUrl })}
              previewAlt="إيصال الدفع"
            />
          </div>
        </div>
      </FormSection>

      <FormSection
        title="ملاحظات طبية"
        subtitle="Medical notes"
        accent="bg-pastel-pink/50"
        icon={<HeartPulse className="size-4" aria-hidden />}
      >
        <div className="space-y-2">
          <FieldLabel
            htmlFor={`${idPrefix}-disease`}
            ar="هل الطفل يعاني من أي مرض؟"
            en="Any disease?"
          />
          <textarea
            id={`${idPrefix}-disease`}
            className={textareaClass}
            value={values.health.diseases}
            onChange={(e) => setHealth({ diseases: e.target.value })}
          />
        </div>
        <div className="space-y-2">
          <FieldLabel
            htmlFor={`${idPrefix}-allergy`}
            ar="هل لديه نوع معين من الحساسية؟"
            en="Any allergy?"
          />
          <textarea
            id={`${idPrefix}-allergy`}
            className={textareaClass}
            value={values.health.allergies}
            onChange={(e) => setHealth({ allergies: e.target.value })}
          />
        </div>
        <div className="space-y-2">
          <FieldLabel
            htmlFor={`${idPrefix}-notes`}
            ar="ملاحظات أخرى"
            en="Other notes"
          />
          <textarea
            id={`${idPrefix}-notes`}
            className={textareaClass}
            value={values.health.otherNotes}
            onChange={(e) => setHealth({ otherNotes: e.target.value })}
          />
        </div>
      </FormSection>

      {requireConsent && (
        <FormSection
          title="تعليمات هامة وإقرار ولي الأمر"
          subtitle="Terms & acknowledgement"
          accent="bg-pastel-blue/70"
          icon={<ClipboardCheck className="size-4" aria-hidden />}
        >
          <div className="grid gap-4 text-sm sm:grid-cols-2">
            {NURSERY_INSTRUCTIONS.map((group) => (
              <div
                key={group.title}
                className="rounded-xl bg-pastel-yellow/50 p-4"
              >
                <p className="mb-2 font-semibold">{group.title}</p>
                <ul className="list-disc space-y-1.5 pr-5 text-muted">
                  {group.items.map((item) => (
                    <li key={item}>{item}</li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
          <p className="rounded-xl bg-bg px-4 py-3 text-sm leading-7">
            أقر أنا ولي الأمر بأنني قرأت التعليمات أعلاه وأوافق عليها، وأتعهد
            بالالتزام بها وسداد الرسوم في مواعيدها المحددة.
          </p>
          <label className="flex cursor-pointer items-start gap-3 rounded-xl border border-navy/10 bg-white px-4 py-3 text-sm">
            <input
              type="checkbox"
              className="mt-1 size-4 accent-primary"
              checked={values.applicationConsent}
              disabled={consentLocked}
              onChange={(e) => set({ applicationConsent: e.target.checked })}
              required={!consentLocked}
            />
            <span>
              أوافق على التعليمات وأعتبر هذا إقراراً من ولي الأمر.
            </span>
          </label>
        </FormSection>
      )}
    </div>
  )
}

export { controlClass as applicationSelectClass }
