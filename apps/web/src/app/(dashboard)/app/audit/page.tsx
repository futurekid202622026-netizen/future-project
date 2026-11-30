'use client'

import { Button, EmptyState, Field, Input, PageHeader, Select } from '@fk/ui'
import { History } from 'lucide-react'
import { useState } from 'react'
import { QueryState } from '@/components/query-state'
import { useBranch } from '@/lib/branch'
import { formatDateTime, formatMonth, money, ROLE_LABELS } from '@/lib/format'
import { usePagedList } from '@/lib/hooks'

type Entry = {
  id: string
  at: string
  actorName: string | null
  actorRole: string | null
  action: string
  entity: string
  entityId: string | null
  ip: string | null
  before: Record<string, unknown> | null
  after: Record<string, unknown> | null
}

/** Readable names for the most common actions; others are shown as recorded. */
const ACTIONS: Record<string, string> = {
  'auth.login': 'تسجيل دخول',
  'auth.login_failed': 'محاولة دخول فاشلة',
  'auth.login_locked': 'إيقاف مؤقت بعد محاولات فاشلة',
  'auth.password_changed': 'تغيير كلمة المرور',
  'auth.password_reset': 'إعادة تعيين كلمة المرور',
  'auth.account_activated': 'تفعيل حساب',
  'auth.mfa_enrolled': 'تفعيل التحقق بخطوتين',
  'auth.mfa_failed': 'رمز تحقق خاطئ',
  'auth.refresh_reuse_detected': 'اشتباه سرقة جلسة (تم إنهاؤها)',
  'auth.activation_link_issued': 'إرسال رابط تفعيل',
  'auth.reset_link_issued': 'إرسال رابط إعادة تعيين',
  'user.create': 'إضافة مستخدم',
  'user.update': 'تعديل مستخدم',
  'user.delete': 'حذف مستخدم',
  'user.permissions': 'تعديل صلاحيات',
  'user.branches': 'تعديل فروع مستخدم',
  'user.2fa_reset': 'إعادة ضبط التحقق بخطوتين',
  'student.create': 'تسجيل طفل',
  'student.update': 'تعديل بيانات طفل',
  'student.status': 'تغيير حالة طفل',
  'student.health_update': 'تعديل البيانات الصحية',
  'student.enrollment_update': 'تعديل بيانات التسجيل',
  'evaluation.save': 'حفظ مسودة تقييم',
  'evaluation.publish': 'نشر تقرير تقييم',
  'evaluation.withdraw': 'سحب تقرير تقييم',
  'transport.route_update': 'تعديل خط حافلة',
  'student.contract_download': 'تنزيل عقد',
  'guardian.national_id_view': 'عرض رقم قومي',
  'share_link.create': 'إنشاء رابط مشاركة',
  'share_link.access': 'فتح رابط مشاركة',
  'share_link.revoke': 'إلغاء رابط مشاركة',
  'payment.create': 'تسجيل دفعة',
  'payment.reverse': 'إلغاء دفعة',
  'invoice.create': 'إصدار فاتورة',
  'invoice.generate': 'إصدار فواتير الشهر',
  'invoice.credit_note': 'إشعار دائن',
  'expense.create': 'تسجيل مصروف',
  'expense.reverse': 'إلغاء مصروف',
  'payroll.finalize': 'اعتماد مرتب',
  'payroll.payout': 'صرف مرتب',
  'file.upload': 'رفع ملف',
  'file.access': 'فتح مستند حساس',
  'export.students': 'تصدير تقرير الطلاب',
  'export.attendance': 'تصدير تقرير الحضور',
  'export.finance': 'تصدير التقرير المالي',
  'attendance.record': 'تسجيل حضور',
}

const feeFields = [
  ['feeCycle', 'دورة الرسوم'],
  ['monthlyFeeMinor', 'الاشتراك الشهري'],
  ['annualFeeMinor', 'الاشتراك السنوي'],
  ['enrollmentPaymentMethod', 'طريقة الدفع'],
] as const

function feeValue(value: unknown) {
  if (typeof value === 'number') return money(value)
  if (value === 'monthly') return 'شهري'
  if (value === 'annual') return 'سنوي'
  if (value === 'cash') return 'نقدي'
  if (value === 'wallet') return 'محفظة إلكترونية'
  return '—'
}

function auditDetails(entry: Entry): [string, string][] {
  const { before, after } = entry
  if (!after) return []
  if (entry.action === 'student.enrollment_update') {
    return feeFields.flatMap(([key, label]) => {
      if (!(key in after) || (before && before[key] === after[key])) return []
      return [
        [
          label,
          before ? `${feeValue(before[key])} ← ${feeValue(after[key])}` : feeValue(after[key]),
        ],
      ]
    })
  }
  if (entry.action === 'transport.route_update' && 'pickupStaffName' in after) {
    const name = (value: typeof before) =>
      typeof value?.pickupStaffName === 'string'
        ? value.pickupStaffName
        : value?.pickupStaffUserId
          ? 'حساب غير متاح'
          : 'بدون تكليف'
    return [['مسؤول الاستلام', `${name(before)} ← ${name(after)}`]]
  }
  if (entry.action === 'evaluation.save') {
    const details: [string, string][] = []
    if (typeof after.month === 'string') details.push(['الشهر', formatMonth(after.month)])
    if (typeof after.criteria === 'number')
      details.push(['عدد البنود المحفوظة', String(after.criteria)])
    return details
  }
  if (entry.action === 'evaluation.publish' || entry.action === 'evaluation.withdraw') {
    return [['حالة التقرير', after.withdrawn ? 'تم سحبه' : 'منشور للأسرة']]
  }
  return []
}

export default function AuditPage() {
  const { branchId } = useBranch()
  const [entity, setEntity] = useState('')
  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')
  const list = usePagedList<Entry>(
    ['audit'],
    '/audit',
    { branchId, entity: entity || null, from: from || null, to: to || null },
    50,
  )
  return (
    <>
      <PageHeader
        title="سجل العمليات"
        description="من فعل ماذا ومتى. لا يمكن تعديل هذا السجل أو حذفه."
      />
      <div className="mb-4 flex flex-wrap items-end gap-2">
        <Field label="النوع">
          {(props) => (
            <Select {...props} value={entity} onChange={(e) => setEntity(e.target.value)}>
              <option value="">الكل</option>
              <option value="user">المستخدمون والدخول</option>
              <option value="student">الطلاب</option>
              <option value="evaluation">التقييمات</option>
              <option value="route">الحافلات</option>
              <option value="payment">المدفوعات</option>
              <option value="invoice">الفواتير</option>
              <option value="expense">المصروفات</option>
              <option value="payroll">المرتبات</option>
              <option value="file">الملفات</option>
              <option value="report">التصدير</option>
            </Select>
          )}
        </Field>
        <Field label="من">
          {(props) => (
            <Input {...props} type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
          )}
        </Field>
        <Field label="إلى">
          {(props) => (
            <Input {...props} type="date" value={to} onChange={(e) => setTo(e.target.value)} />
          )}
        </Field>
      </div>
      <QueryState query={list}>
        {() =>
          list.items.length === 0 ? (
            <EmptyState icon={<History className="size-10" />} title="لا توجد عمليات مطابقة" />
          ) : (
            <>
              <ul className="divide-y divide-border rounded-(--radius-card) border border-border bg-surface">
                {list.items.map((entry) => {
                  const details = auditDetails(entry)
                  return (
                    <li
                      key={entry.id}
                      className="flex flex-col gap-1 px-4 py-3 sm:flex-row sm:items-center sm:justify-between"
                    >
                      <div>
                        <p className="font-medium">{ACTIONS[entry.action] ?? entry.action}</p>
                        <p className="text-xs text-muted">
                          {entry.actorName ?? 'بدون حساب'}
                          {entry.actorRole
                            ? ` (${ROLE_LABELS[entry.actorRole] ?? entry.actorRole})`
                            : ''}
                          {entry.ip ? ` · ${entry.ip}` : ''}
                        </p>
                        {details.length ? (
                          <dl className="mt-2 space-y-1 text-sm">
                            {details.map(([label, value]) => (
                              <div className="flex flex-wrap gap-x-2" key={label}>
                                <dt className="text-muted">{label}</dt>
                                <dd>{value}</dd>
                              </div>
                            ))}
                          </dl>
                        ) : null}
                      </div>
                      <time className="text-xs text-muted" dateTime={entry.at}>
                        {formatDateTime(entry.at)}
                      </time>
                    </li>
                  )
                })}
              </ul>
              {list.hasNextPage ? (
                <div className="mt-4 flex justify-center">
                  <Button
                    variant="outline"
                    loading={list.isFetchingNextPage}
                    onClick={() => void list.fetchNextPage()}
                  >
                    عرض المزيد
                  </Button>
                </div>
              ) : null}
            </>
          )
        }
      </QueryState>
    </>
  )
}
