import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { useBranchScope } from '@/auth/BranchContext'
import { listLmsClasses, type LmsClassSummary } from '@/lib/api'
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import { Button } from '@/components/ui/button'

export function LmsClassesPage() {
  const { selectedBranchId } = useBranchScope()
  const [classes, setClasses] = useState<LmsClassSummary[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let cancelled = false
    async function load() {
      setLoading(true)
      setError(null)
      try {
        const list = await listLmsClasses(selectedBranchId)
        if (!cancelled) setClasses(list)
      } catch (err) {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : 'تعذر التحميل')
        }
      } finally {
        if (!cancelled) setLoading(false)
      }
    }
    void load()
    return () => {
      cancelled = true
    }
  }, [selectedBranchId])

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-[1.75rem] font-semibold tracking-tight sm:text-[2rem]">
          المنهج
        </h1>
        <p className="mt-1 text-muted">
          اختر فصلاً لإدارة المواد والدروس والواجبات
        </p>
      </div>

      {error && (
        <p className="rounded-xl bg-pastel-pink/70 px-4 py-3 text-sm">{error}</p>
      )}

      <Card>
        <CardHeader>
          <CardTitle>الفصول</CardTitle>
          <CardDescription>
            المنهج مربوط بالفصول الموجودة في النظام
          </CardDescription>
        </CardHeader>
        <CardContent>
          {loading ? (
            <p className="text-sm text-muted">جارٍ التحميل…</p>
          ) : classes.length === 0 ? (
            <p className="text-sm text-muted">لا توجد فصول نشطة</p>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>الفصل</TableHead>
                  <TableHead>المواد</TableHead>
                  <TableHead>دروس منشورة</TableHead>
                  <TableHead />
                </TableRow>
              </TableHeader>
              <TableBody>
                {classes.map((c) => (
                  <TableRow key={c.id}>
                    <TableCell className="font-medium">{c.name}</TableCell>
                    <TableCell>{c.subjectCount}</TableCell>
                    <TableCell>{c.publishedLessonCount}</TableCell>
                    <TableCell className="text-end">
                      <Button asChild size="sm">
                        <Link to={`/lms/classes/${c.id}`}>إدارة المنهج</Link>
                      </Button>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>
    </div>
  )
}
