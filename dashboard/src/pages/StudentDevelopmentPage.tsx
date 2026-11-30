import { useEffect, useState, type FormEvent } from 'react'
import { Link, useParams } from 'react-router-dom'
import {
  createBehavior,
  createEvaluation,
  deleteBehavior,
  deleteEvaluation,
  fetchCriteriaTemplate,
  getStudent,
  listBehaviors,
  listEvaluations,
} from '@/lib/api'
import type {
  Behavior,
  BehaviorType,
  Evaluation,
  EvaluationCriterion,
  Student,
} from '@/types/nursery'
import {
  AGE_GROUP_LABELS_AR,
  BEHAVIOR_TYPE_LABELS_AR,
} from '@/types/nursery'
import { StudentReportShare } from '@/components/reports/StudentReportShare'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card'
import { cn } from '@/lib/utils'

type Tab = 'evaluations' | 'behaviors'

export function StudentDevelopmentPage() {
  const { id } = useParams<{ id: string }>()
  const [tab, setTab] = useState<Tab>('evaluations')
  const [student, setStudent] = useState<Student | null>(null)
  const [evaluations, setEvaluations] = useState<Evaluation[]>([])
  const [behaviors, setBehaviors] = useState<Behavior[]>([])
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const [ageGroup, setAgeGroup] = useState('general')
  const [period, setPeriod] = useState(new Date().toISOString().slice(0, 7))
  const [criteria, setCriteria] = useState<EvaluationCriterion[]>([])
  const [overallNote, setOverallNote] = useState('')

  const [behaviorType, setBehaviorType] = useState<BehaviorType>('positive')
  const [behaviorDesc, setBehaviorDesc] = useState('')
  const [behaviorDate, setBehaviorDate] = useState(
    new Date().toISOString().slice(0, 10),
  )

  async function load() {
    if (!id) return
    setLoading(true)
    setError(null)
    try {
      const [s, ev, bh, template] = await Promise.all([
        getStudent(id),
        listEvaluations(id),
        listBehaviors({ studentId: id }),
        fetchCriteriaTemplate(ageGroup),
      ])
      setStudent(s)
      setEvaluations(ev)
      setBehaviors(bh)
      if (criteria.length === 0) setCriteria(template.criteria)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر التحميل')
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    void load()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id])

  async function onAgeGroupChange(next: string) {
    setAgeGroup(next)
    try {
      const template = await fetchCriteriaTemplate(next)
      setCriteria(template.criteria)
    } catch {
      // keep current
    }
  }

  async function onSaveEvaluation(e: FormEvent) {
    e.preventDefault()
    if (!id) return
    setSaving(true)
    setError(null)
    try {
      await createEvaluation({
        studentId: id,
        period,
        ageGroup,
        criteria,
        overallNote,
      })
      setOverallNote('')
      await load()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر حفظ التقييم')
    } finally {
      setSaving(false)
    }
  }

  async function onSaveBehavior(e: FormEvent) {
    e.preventDefault()
    if (!id) return
    setSaving(true)
    setError(null)
    try {
      await createBehavior({
        studentId: id,
        type: behaviorType,
        description: behaviorDesc.trim(),
        date: behaviorDate,
      })
      setBehaviorDesc('')
      await load()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر حفظ السلوك')
    } finally {
      setSaving(false)
    }
  }

  if (loading && !student) {
    return <p className="text-muted">جارٍ التحميل…</p>
  }

  if (!student) {
    return (
      <div className="space-y-3">
        <p className="text-muted">{error ?? 'الطالب غير موجود'}</p>
        <Button asChild variant="outline">
          <Link to="/students">العودة</Link>
        </Button>
      </div>
    )
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="text-sm text-muted">
            <Link to="/students" className="hover:underline">
              الطلاب
            </Link>{' '}
            /{' '}
            <Link to={`/students/${student.id}`} className="hover:underline">
              {student.name}
            </Link>{' '}
            / التقييم والسلوك
          </p>
          <h1 className="mt-1 text-[1.75rem] font-semibold tracking-tight sm:text-[2rem]">التقييم والسلوك</h1>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button asChild variant="outline">
            <Link to={`/students/${student.id}`}>الملف</Link>
          </Button>
          <Button asChild>
            <Link to={`/students/${student.id}/report`}>التقرير الموحّد</Link>
          </Button>
          <StudentReportShare studentId={student.id} student={student} compact />
        </div>
      </div>

      <div className="flex flex-wrap gap-2">
        {(
          [
            ['evaluations', 'التقييمات'],
            ['behaviors', 'السلوكيات'],
          ] as const
        ).map(([key, label]) => (
          <button
            key={key}
            type="button"
            onClick={() => setTab(key)}
            className={cn(
              'rounded-full px-4 py-2 text-sm font-medium',
              tab === key
                ? 'bg-pastel-blue text-navy'
                : 'bg-surface text-muted hover:bg-pastel-yellow/50',
            )}
          >
            {label}
          </button>
        ))}
      </div>

      {error && (
        <p className="rounded-xl bg-pastel-pink/70 px-4 py-3 text-sm">{error}</p>
      )}

      {tab === 'evaluations' && (
        <>
          <Card>
            <CardHeader>
              <CardTitle>تقييم جديد</CardTitle>
              <CardDescription>
                معايير قابلة للتخصيص حسب الفئة العمرية (درجة من ٠ إلى ٥)
              </CardDescription>
            </CardHeader>
            <CardContent>
              <form
                className="space-y-4"
                onSubmit={(e) => void onSaveEvaluation(e)}
              >
                <div className="grid gap-4 sm:grid-cols-2">
                  <div className="space-y-2">
                    <label className="text-sm font-medium" htmlFor="period">
                      الفترة (شهر)
                    </label>
                    <Input
                      id="period"
                      type="month"
                      dir="ltr"
                      value={period}
                      onChange={(e) => setPeriod(e.target.value)}
                      required
                    />
                  </div>
                  <div className="space-y-2">
                    <label className="text-sm font-medium" htmlFor="ageGroup">
                      الفئة العمرية
                    </label>
                    <select
                      id="ageGroup"
                      className="fk-select w-full"
                      value={ageGroup}
                      onChange={(e) => void onAgeGroupChange(e.target.value)}
                    >
                      {Object.entries(AGE_GROUP_LABELS_AR).map(([k, v]) => (
                        <option key={k} value={k}>
                          {v}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                <div className="space-y-3">
                  {criteria.map((c, idx) => (
                    <div
                      key={`${c.name}-${idx}`}
                      className="grid gap-2 rounded-xl border border-navy/10 p-3 sm:grid-cols-[1fr_100px_1fr]"
                    >
                      <p className="text-sm font-medium self-center">{c.name}</p>
                      <Input
                        type="number"
                        min={0}
                        max={5}
                        step={0.5}
                        dir="ltr"
                        value={c.score}
                        onChange={(e) => {
                          const score = Number(e.target.value)
                          setCriteria((rows) =>
                            rows.map((row, i) =>
                              i === idx ? { ...row, score } : row,
                            ),
                          )
                        }}
                      />
                      <Input
                        placeholder="ملاحظة"
                        value={c.note}
                        onChange={(e) => {
                          const note = e.target.value
                          setCriteria((rows) =>
                            rows.map((row, i) =>
                              i === idx ? { ...row, note } : row,
                            ),
                          )
                        }}
                      />
                    </div>
                  ))}
                </div>

                <div className="space-y-2">
                  <label className="text-sm font-medium" htmlFor="overall">
                    ملاحظة عامة
                  </label>
                  <textarea
                    id="overall"
                    className="min-h-20 w-full rounded-xl border border-navy/10 bg-white px-3.5 py-2.5 text-sm shadow-sm"
                    value={overallNote}
                    onChange={(e) => setOverallNote(e.target.value)}
                  />
                </div>

                <Button type="submit" disabled={saving}>
                  {saving ? 'جارٍ الحفظ…' : 'حفظ التقييم'}
                </Button>
              </form>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>سجل التقييمات</CardTitle>
            </CardHeader>
            <CardContent className="space-y-3">
              {evaluations.length === 0 && (
                <p className="text-sm text-muted">لا توجد تقييمات بعد.</p>
              )}
              {evaluations.map((ev) => (
                <div
                  key={ev.id}
                  className="rounded-xl border border-navy/10 p-4"
                >
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div>
                      <p className="font-medium">
                        فترة {ev.period} · متوسط {ev.averageScore}/5
                      </p>
                      <p className="text-xs text-muted">
                        {AGE_GROUP_LABELS_AR[ev.ageGroup] ?? ev.ageGroup} ·{' '}
                        {ev.evaluatedByName ?? '—'}
                      </p>
                    </div>
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      onClick={() =>
                        void deleteEvaluation(ev.id).then(() => load())
                      }
                    >
                      حذف
                    </Button>
                  </div>
                  <ul className="mt-3 space-y-1 text-sm">
                    {ev.criteria.map((c) => (
                      <li key={c.name} className="flex justify-between gap-2">
                        <span>{c.name}</span>
                        <span dir="ltr">{c.score}</span>
                      </li>
                    ))}
                  </ul>
                  {ev.overallNote && (
                    <p className="mt-2 text-sm text-muted">{ev.overallNote}</p>
                  )}
                </div>
              ))}
            </CardContent>
          </Card>
        </>
      )}

      {tab === 'behaviors' && (
        <>
          <Card>
            <CardHeader>
              <CardTitle>تسجيل سلوك</CardTitle>
              <CardDescription>ملاحظة إيجابية أو سلبية</CardDescription>
            </CardHeader>
            <CardContent>
              <form
                className="grid gap-4 sm:grid-cols-2"
                onSubmit={(e) => void onSaveBehavior(e)}
              >
                <div className="space-y-2">
                  <label className="text-sm font-medium" htmlFor="btype">
                    النوع
                  </label>
                  <select
                    id="btype"
                    className="fk-select w-full"
                    value={behaviorType}
                    onChange={(e) =>
                      setBehaviorType(e.target.value as BehaviorType)
                    }
                  >
                    <option value="positive">إيجابي</option>
                    <option value="negative">سلبي</option>
                  </select>
                </div>
                <div className="space-y-2">
                  <label className="text-sm font-medium" htmlFor="bdate">
                    التاريخ
                  </label>
                  <Input
                    id="bdate"
                    type="date"
                    dir="ltr"
                    value={behaviorDate}
                    onChange={(e) => setBehaviorDate(e.target.value)}
                    required
                  />
                </div>
                <div className="space-y-2 sm:col-span-2">
                  <label className="text-sm font-medium" htmlFor="bdesc">
                    الوصف
                  </label>
                  <textarea
                    id="bdesc"
                    className="min-h-24 w-full rounded-xl border border-navy/10 bg-white px-3.5 py-2.5 text-sm shadow-sm"
                    value={behaviorDesc}
                    onChange={(e) => setBehaviorDesc(e.target.value)}
                    required
                    minLength={3}
                  />
                </div>
                <div className="sm:col-span-2">
                  <Button type="submit" disabled={saving}>
                    {saving ? 'جارٍ الحفظ…' : 'حفظ السلوك'}
                  </Button>
                </div>
              </form>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>سجل السلوكيات</CardTitle>
            </CardHeader>
            <CardContent className="space-y-3">
              {behaviors.length === 0 && (
                <p className="text-sm text-muted">لا توجد سجلات.</p>
              )}
              {behaviors.map((b) => (
                <div
                  key={b.id}
                  className={cn(
                    'rounded-xl border p-4',
                    b.type === 'positive'
                      ? 'border-pastel-green bg-pastel-green/30'
                      : 'border-pastel-pink bg-pastel-pink/30',
                  )}
                >
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div>
                      <p className="font-medium">
                        {BEHAVIOR_TYPE_LABELS_AR[b.type]}
                      </p>
                      <p className="text-xs text-muted" dir="ltr">
                        {b.date.slice(0, 10)} · {b.reportedByName ?? '—'}
                      </p>
                    </div>
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      onClick={() =>
                        void deleteBehavior(b.id).then(() => load())
                      }
                    >
                      حذف
                    </Button>
                  </div>
                  <p className="mt-2 text-sm">{b.description}</p>
                </div>
              ))}
            </CardContent>
          </Card>
        </>
      )}
    </div>
  )
}
