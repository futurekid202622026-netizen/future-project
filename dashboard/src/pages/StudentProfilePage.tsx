import { useEffect, useMemo, useState, type FormEvent } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { useAuth } from '@/auth/AuthContext'
import { useBranchScope } from '@/auth/BranchContext'
import {
  getStudent,
  getStudentParentAccount,
  createOrLinkStudentParentAccount,
  listClasses,
  updateStudent,
  withdrawStudent,
  type ParentAccountStatus,
} from '@/lib/api'
import type { ClassRoom, Student, StudentStatus } from '@/types/nursery'
import {
  DELIVERY_LABELS_AR,
  emptyStudentHealth,
  emptyStudentParent,
  emptyStudentPickup,
  ENROLLMENT_PAYMENT_LABELS_AR,
  FEE_CYCLE_LABELS_AR,
  GENDER_LABELS_AR,
  NURSERY_SHIFT_LABELS_AR,
  STUDENT_STATUS_LABELS_AR,
} from '@/types/nursery'
import {
  applicationSelectClass,
  emptyApplicationValues,
  StudentApplicationForm,
  type StudentApplicationValues,
} from '@/components/students/StudentApplicationForm'
import { StudentReportShare } from '@/components/reports/StudentReportShare'
import { StudentContractShare } from '@/components/students/StudentContractShare'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card'
import { SecureImg } from '@/components/ui/secure-img'
import { SecureMediaLink } from '@/components/ui/secure-media-link'

function toDateInput(iso: string) {
  return iso.slice(0, 10)
}

function toApplicationValues(student: Student): StudentApplicationValues {
  return {
    name: student.name,
    dob: toDateInput(student.dob),
    gender: student.gender ?? '',
    address: student.address ?? '',
    photoUrl: student.photoUrl ?? '',
    father: { ...emptyStudentParent(), ...(student.father ?? {}) },
    mother: { ...emptyStudentParent(), ...(student.mother ?? {}) },
    pickup: student.pickup ?? emptyStudentPickup(),
    health: student.health ?? emptyStudentHealth(),
    applicationConsent: Boolean(student.applicationConsentAt),
    feeCycle: student.feeCycle ?? '',
    nurseryShift: student.nurseryShift ?? '',
    monthlyFee: student.monthlyFee ? String(student.monthlyFee) : '',
    annualFee: student.annualFee ? String(student.annualFee) : '',
    birthCertificateReceived: Boolean(student.birthCertificateReceived),
    birthCertificateUrl: student.birthCertificateUrl ?? '',
    receivedUniform: Boolean(student.receivedUniform),
    receivedBooks: Boolean(student.receivedBooks),
    enrollmentPaymentMethod: student.enrollmentPaymentMethod ?? '',
    paymentReceiptUrl: student.paymentReceiptUrl ?? '',
  }
}

function Detail({ label, value }: { label: string; value: string }) {
  return (
    <p>
      <span className="text-muted">{label}: </span>
      {value || '—'}
    </p>
  )
}

export function StudentProfilePage() {
  const { id } = useParams<{ id: string }>()
  const navigate = useNavigate()
  const { hasRole } = useAuth()
  const { branches } = useBranchScope()
  const canManage = hasRole('super_admin', 'branch_manager')

  const [student, setStudent] = useState<Student | null>(null)
  const [classes, setClasses] = useState<ClassRoom[]>([])
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [editing, setEditing] = useState(false)
  const [parentAccount, setParentAccount] = useState<ParentAccountStatus | null>(
    null,
  )
  const [parentBusy, setParentBusy] = useState(false)
  const [tempPassword, setTempPassword] = useState<string | null>(null)

  const [form, setForm] = useState<
    StudentApplicationValues & {
      branchId: string
      classId: string
      enrollmentDate: string
      status: StudentStatus
    }
  >({
    ...emptyApplicationValues(),
    branchId: '',
    classId: '',
    enrollmentDate: '',
    status: 'active',
  })

  const classesForBranch = useMemo(
    () =>
      classes.filter(
        (c) => c.branchId === form.branchId && c.status === 'active',
      ),
    [classes, form.branchId],
  )

  async function load() {
    if (!id) return
    setLoading(true)
    setError(null)
    setTempPassword(null)
    try {
      const data = await getStudent(id)
      setStudent(data)
      setForm({
        ...toApplicationValues(data),
        branchId: data.branchId,
        classId: data.classId ?? '',
        enrollmentDate: toDateInput(data.enrollmentDate),
        status: data.status,
      })
      const classList = await listClasses(data.branchId)
      setClasses(classList)
      if (canManage) {
        try {
          const account = await getStudentParentAccount(id)
          setParentAccount(account)
        } catch {
          setParentAccount(null)
        }
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر التحميل')
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    void load()
  }, [id])

  async function onLinkParentAccount() {
    if (!id) return
    setParentBusy(true)
    setError(null)
    setTempPassword(null)
    try {
      const result = await createOrLinkStudentParentAccount(id)
      setParentAccount(result.status)
      if (result.temporaryPassword) {
        setTempPassword(result.temporaryPassword)
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر إنشاء حساب ولي الأمر')
    } finally {
      setParentBusy(false)
    }
  }

  async function onSave(e: FormEvent) {
    e.preventDefault()
    if (!id) return
    setSaving(true)
    setError(null)
    try {
      const updated = await updateStudent(id, {
        name: form.name.trim(),
        dob: form.dob,
        gender: form.gender,
        address: form.address.trim(),
        photoUrl: form.photoUrl.trim(),
        branchId: form.branchId,
        classId: form.classId || null,
        father: {
          ...form.father,
          name: form.father.name.trim(),
          phone: form.father.phone.trim(),
        },
        mother: {
          ...form.mother,
          name: form.mother.name.trim(),
          phone: form.mother.phone.trim(),
        },
        pickup: {
          ...form.pickup,
          authorizedName: form.pickup.authorizedName.trim(),
          authorizedRelation: form.pickup.authorizedRelation.trim(),
        },
        health: {
          diseases: form.health.diseases.trim(),
          allergies: form.health.allergies.trim(),
          otherNotes: form.health.otherNotes.trim(),
        },
        enrollmentDate: form.enrollmentDate,
        applicationConsent: form.applicationConsent,
        feeCycle: form.feeCycle,
        nurseryShift: form.nurseryShift,
        monthlyFee: Number(form.monthlyFee) || 0,
        annualFee: Number(form.annualFee) || 0,
        birthCertificateReceived: form.birthCertificateReceived,
        birthCertificateUrl: form.birthCertificateUrl,
        receivedUniform: form.receivedUniform,
        receivedBooks: form.receivedBooks,
        enrollmentPaymentMethod: form.enrollmentPaymentMethod,
        paymentReceiptUrl: form.paymentReceiptUrl,
        status: form.status,
      })
      setStudent(updated)
      setEditing(false)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر الحفظ')
    } finally {
      setSaving(false)
    }
  }

  async function onWithdraw() {
    if (!id || !confirm('تسجيل انسحاب هذا الطالب؟')) return
    try {
      const updated = await withdrawStudent(id, 'withdrawn')
      setStudent(updated)
      setForm((f) => ({ ...f, status: 'withdrawn' }))
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر التحديث')
    }
  }

  if (loading) {
    return <p className="text-muted">جارٍ تحميل ملف الطالب…</p>
  }

  if (!student) {
    return (
      <div className="space-y-4">
        <p className="text-muted">{error ?? 'الطالب غير موجود'}</p>
        <Button asChild variant="outline">
          <Link to="/students">العودة للقائمة</Link>
        </Button>
      </div>
    )
  }

  const genderLabel =
    student.gender === 'boy' || student.gender === 'girl'
      ? GENDER_LABELS_AR[student.gender]
      : '—'
  const deliveryLabel =
    student.pickup?.method === 'nursery' || student.pickup?.method === 'guardian'
      ? DELIVERY_LABELS_AR[student.pickup.method]
      : '—'

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <p className="text-sm text-muted">
            <Link to="/students" className="hover:underline">
              الطلاب
            </Link>{' '}
            / ملف الطالب
          </p>
          <h1 className="mt-1 text-[1.75rem] font-semibold tracking-tight sm:text-[2rem]">{student.name}</h1>
          <p className="mt-1 text-muted">
            {student.branchName ?? '—'} · {student.className ?? 'بدون فصل'} ·{' '}
            {STUDENT_STATUS_LABELS_AR[student.status]}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button asChild variant="outline">
            <Link to="/students">القائمة</Link>
          </Button>
          <Button asChild variant="outline">
            <Link to={`/students/${student.id}/development`}>التقييم والسلوك</Link>
          </Button>
          <Button asChild variant="secondary">
            <Link to={`/students/${student.id}/report`}>التقرير الموحّد</Link>
          </Button>
          <Button asChild variant="outline">
            <Link to={`/students/${student.id}/application`}>عقد الالتحاق PDF</Link>
          </Button>
          {canManage && !editing && (
            <Button type="button" onClick={() => setEditing(true)}>
              تعديل
            </Button>
          )}
          {canManage && student.status === 'active' && (
            <Button type="button" variant="outline" onClick={() => void onWithdraw()}>
              انسحاب
            </Button>
          )}
        </div>
      </div>

      <StudentReportShare studentId={student.id} student={student} />
      <StudentContractShare student={student} />

      {error && (
        <p className="rounded-xl bg-pastel-pink/70 px-4 py-3 text-sm">{error}</p>
      )}

      {!editing ? (
        <div className="grid gap-4 lg:grid-cols-2">
          <Card>
            <CardHeader>
              <CardTitle>بيانات الطفل</CardTitle>
            </CardHeader>
            <CardContent className="space-y-3 text-sm">
              {student.photoUrl ? (
                <SecureImg
                  path={student.photoUrl}
                  alt={student.name}
                  className="h-28 w-28 rounded-2xl object-cover"
                />
              ) : (
                <div className="flex h-28 w-28 items-center justify-center rounded-2xl bg-pastel-yellow text-lg font-semibold">
                  {student.name.slice(0, 1)}
                </div>
              )}
              <Detail label="النوع" value={genderLabel} />
              <p>
                <span className="text-muted">تاريخ الميلاد: </span>
                <span dir="ltr">{toDateInput(student.dob)}</span>
              </p>
              <Detail label="العنوان" value={student.address} />
              <p>
                <span className="text-muted">تاريخ التسجيل: </span>
                <span dir="ltr">{toDateInput(student.enrollmentDate)}</span>
              </p>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>الالتحاق</CardTitle>
            </CardHeader>
            <CardContent className="space-y-3 text-sm">
              <Detail label="الفرع" value={student.branchName ?? ''} />
              <Detail label="الفصل" value={student.className ?? ''} />
              <Detail
                label="موافقة ولي الأمر"
                value={student.applicationConsentAt ? 'تمّت' : 'غير مسجّلة'}
              />
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>الرسوم والمستندات</CardTitle>
            </CardHeader>
            <CardContent className="space-y-3 text-sm">
              <Detail
                label="نوع الرسوم"
                value={
                  student.feeCycle === 'monthly' || student.feeCycle === 'annual'
                    ? FEE_CYCLE_LABELS_AR[student.feeCycle]
                    : ''
                }
              />
              <Detail
                label="مواعيد الحضانة"
                value={
                  student.nurseryShift === 'morning' ||
                  student.nurseryShift === 'evening' ||
                  student.nurseryShift === 'both'
                    ? NURSERY_SHIFT_LABELS_AR[student.nurseryShift]
                    : ''
                }
              />
              <Detail
                label="الاشتراك الشهري"
                value={student.monthlyFee ? String(student.monthlyFee) : ''}
              />
              <Detail
                label="الاشتراك السنوي"
                value={student.annualFee ? String(student.annualFee) : ''}
              />
              <Detail
                label="شهادة الميلاد"
                value={student.birthCertificateReceived ? 'تم التسليم' : 'لم تُسلَّم'}
              />
              {student.birthCertificateUrl ? (
                <p>
                  <SecureMediaLink
                    path={student.birthCertificateUrl}
                    className="underline"
                  >
                    عرض شهادة الميلاد
                  </SecureMediaLink>
                </p>
              ) : null}
              <Detail
                label="أخذ الزي"
                value={student.receivedUniform ? 'نعم' : 'لا'}
              />
              <Detail
                label="أخذ الكتب"
                value={student.receivedBooks ? 'نعم' : 'لا'}
              />
              <Detail
                label="طريقة الدفع"
                value={
                  student.enrollmentPaymentMethod === 'cash' ||
                  student.enrollmentPaymentMethod === 'wallet'
                    ? ENROLLMENT_PAYMENT_LABELS_AR[student.enrollmentPaymentMethod]
                    : ''
                }
              />
              {student.paymentReceiptUrl ? (
                <SecureMediaLink
                  path={student.paymentReceiptUrl}
                >
                  <SecureImg
                    path={student.paymentReceiptUrl}
                    alt="إيصال الدفع"
                    className="h-28 w-28 rounded-2xl object-cover"
                  />
                </SecureMediaLink>
              ) : (
                <Detail label="إيصال الدفع" value="" />
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>بيانات الأب</CardTitle>
            </CardHeader>
            <CardContent className="space-y-3 text-sm">
              <Detail label="الاسم" value={student.father?.name ?? ''} />
              <Detail label="المؤهل" value={student.father?.qualification ?? ''} />
              <Detail label="الوظيفة" value={student.father?.job ?? ''} />
              <p>
                <span className="text-muted">الهاتف: </span>
                <span dir="ltr">{student.father?.phone || '—'}</span>
              </p>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>بيانات الأم</CardTitle>
            </CardHeader>
            <CardContent className="space-y-3 text-sm">
              <Detail label="الاسم" value={student.mother?.name ?? ''} />
              <Detail label="المؤهل" value={student.mother?.qualification ?? ''} />
              <Detail label="الوظيفة" value={student.mother?.job ?? ''} />
              <p>
                <span className="text-muted">الهاتف: </span>
                <span dir="ltr">{student.mother?.phone || '—'}</span>
              </p>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>التوصيل والاستلام</CardTitle>
            </CardHeader>
            <CardContent className="space-y-3 text-sm">
              <Detail label="توصيل الطفل" value={deliveryLabel} />
              <Detail
                label="المصرّح لهم بالاستلام"
                value={student.pickup?.authorizedName ?? ''}
              />
              <Detail
                label="صلة القرابة"
                value={student.pickup?.authorizedRelation ?? ''}
              />
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>ملاحظات طبية</CardTitle>
            </CardHeader>
            <CardContent className="space-y-3 text-sm">
              <Detail label="أمراض" value={student.health?.diseases ?? ''} />
              <Detail label="حساسية" value={student.health?.allergies ?? ''} />
              <Detail label="ملاحظات أخرى" value={student.health?.otherNotes ?? ''} />
            </CardContent>
          </Card>

          {canManage && (
            <Card className="lg:col-span-2">
              <CardHeader>
                <CardTitle>حساب ولي الأمر</CardTitle>
                <CardDescription>
                  يدخل ولي الأمر برقم الهاتف المسجّل وكلمة المرور لمتابعة المنهج
                  والواجبات
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-3 text-sm">
                <p>
                  <span className="text-muted">هاتف الدخول: </span>
                  <span dir="ltr">
                    {parentAccount?.phone || student.guardianPhone || '—'}
                  </span>
                </p>
                <Detail
                  label="الحالة"
                  value={
                    parentAccount?.linked
                      ? `مرتبط · ${parentAccount.parentName ?? ''} · ${
                          parentAccount.status === 'active' ? 'نشط' : 'معطّل'
                        }`
                      : 'لا يوجد حساب بعد'
                  }
                />
                {parentAccount?.linked ? (
                  <Detail
                    label="عدد الأبناء المرتبطين"
                    value={String(parentAccount.linkedChildrenCount)}
                  />
                ) : null}
                {tempPassword ? (
                  <div className="rounded-xl bg-pastel-yellow/70 px-4 py-3">
                    <p className="font-semibold text-navy">
                      كلمة المرور المؤقتة (اعرضها لولي الأمر مرة واحدة):
                    </p>
                    <p className="mt-2 font-mono text-lg" dir="ltr">
                      {tempPassword}
                    </p>
                  </div>
                ) : null}
                <Button
                  type="button"
                  disabled={parentBusy}
                  onClick={() => void onLinkParentAccount()}
                >
                  {parentBusy
                    ? 'جارٍ التنفيذ…'
                    : parentAccount?.linked
                      ? 'تحديث الربط'
                      : 'إنشاء / ربط حساب ولي الأمر'}
                </Button>
              </CardContent>
            </Card>
          )}
        </div>
      ) : (
        <Card className="overflow-hidden">
          <CardHeader className="bg-linear-to-l from-pastel-blue/50 to-white">
            <CardTitle>تعديل استمارة الطالب</CardTitle>
            <CardDescription>حدّث بيانات الالتحاق ثم احفظ</CardDescription>
          </CardHeader>
          <CardContent>
            <form className="space-y-6" onSubmit={(e) => void onSave(e)}>
              <StudentApplicationForm
                idPrefix="p"
                values={form}
                onChange={(next) => setForm((f) => ({ ...f, ...next }))}
                requireConsent={!student.applicationConsentAt}
                consentLocked={Boolean(student.applicationConsentAt)}
                extraFields={
                  <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
                    <div className="space-y-2">
                      <label className="block space-y-0.5" htmlFor="p-branch">
                        <span className="text-sm font-medium">الفرع</span>
                      </label>
                      <select
                        id="p-branch"
                        className={applicationSelectClass}
                        value={form.branchId}
                        disabled={!hasRole('super_admin')}
                        onChange={(e) =>
                          setForm((f) => ({
                            ...f,
                            branchId: e.target.value,
                            classId: '',
                          }))
                        }
                      >
                        {branches.map((b) => (
                          <option key={b.id} value={b.id}>
                            {b.name}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div className="space-y-2">
                      <label className="text-sm font-medium" htmlFor="p-class">
                        الفصل
                      </label>
                      <select
                        id="p-class"
                        className={applicationSelectClass}
                        value={form.classId}
                        onChange={(e) =>
                          setForm((f) => ({ ...f, classId: e.target.value }))
                        }
                      >
                        <option value="">— بدون فصل —</option>
                        {classesForBranch.map((c) => (
                          <option key={c.id} value={c.id}>
                            {c.name}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div className="space-y-2">
                      <label className="text-sm font-medium" htmlFor="p-enroll">
                        تاريخ التسجيل
                      </label>
                      <Input
                        id="p-enroll"
                        type="date"
                        dir="ltr"
                        value={form.enrollmentDate}
                        onChange={(e) =>
                          setForm((f) => ({
                            ...f,
                            enrollmentDate: e.target.value,
                          }))
                        }
                        required
                      />
                    </div>
                    <div className="space-y-2">
                      <label className="text-sm font-medium" htmlFor="p-status">
                        الحالة
                      </label>
                      <select
                        id="p-status"
                        className={applicationSelectClass}
                        value={form.status}
                        onChange={(e) =>
                          setForm((f) => ({
                            ...f,
                            status: e.target.value as StudentStatus,
                          }))
                        }
                      >
                        {(
                          Object.keys(STUDENT_STATUS_LABELS_AR) as StudentStatus[]
                        ).map((key) => (
                          <option key={key} value={key}>
                            {STUDENT_STATUS_LABELS_AR[key]}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>
                }
              />
              <div className="flex flex-wrap gap-2">
                <Button type="submit" disabled={saving}>
                  {saving ? 'جارٍ الحفظ…' : 'حفظ'}
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => {
                    setEditing(false)
                    void load()
                  }}
                >
                  إلغاء
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  onClick={() => navigate('/students')}
                >
                  رجوع
                </Button>
              </div>
            </form>
          </CardContent>
        </Card>
      )}
    </div>
  )
}
