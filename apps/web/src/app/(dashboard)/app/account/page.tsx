'use client'

import { Badge, Button, Card, PageHeader } from '@fk/ui'
import { ChangePasswordForm } from '@/components/change-password-form'
import { QueryState } from '@/components/query-state'
import { usePagedList } from '@/lib/hooks'
import { formatMonth, money, ROLE_LABELS } from '@/lib/format'
import { useMe } from '@/lib/session'

type Statement = {
  id: string
  month: string
  status: 'draft' | 'finalized'
  netMinor: number
  paidMinor: number
}

export default function AccountPage() {
  const me = useMe()
  const salary = usePagedList<Statement>(
    ['payroll-mine'],
    '/payroll/mine',
    {},
    12,
    me.role !== 'super_admin',
  )
  return (
    <>
      <PageHeader
        title="حسابي"
        description={`${me.name} · ${me.customRoleName ?? ROLE_LABELS[me.role]}`}
      />
      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <h2 className="mb-4 font-bold">تغيير كلمة المرور</h2>
          <ChangePasswordForm />
        </Card>
        {me.role !== 'super_admin' ? (
          <Card>
            <h2 className="mb-4 font-bold">كشوف راتبي</h2>
            <QueryState
              query={salary}
              keepDataOnError
              onRetry={() =>
                salary.isFetchNextPageError ? salary.fetchNextPage() : salary.refetch()
              }
            >
              {() => (
                <>
                  {salary.items.length ? (
                    <ul className="divide-y divide-border text-sm">
                      {salary.items.map((row) => (
                        <li key={row.id} className="flex items-center justify-between py-2">
                          <span>{formatMonth(row.month)}</span>
                          <span className="flex items-center gap-2">
                            <span className="tabular-nums">{money(row.netMinor)}</span>
                            {row.status === 'draft' ? (
                              <Badge tone="warning">قيد الإعداد</Badge>
                            ) : row.paidMinor >= row.netMinor ? (
                              <Badge tone="success">مصروف</Badge>
                            ) : (
                              <Badge tone="info">معتمد</Badge>
                            )}
                          </span>
                        </li>
                      ))}
                    </ul>
                  ) : !salary.isError && !salary.isPaused ? (
                    <p className="text-sm text-muted">لا توجد كشوف بعد.</p>
                  ) : null}
                  {salary.hasNextPage ? (
                    <Button
                      variant="outline"
                      loading={salary.isFetchingNextPage}
                      disabled={salary.isError || salary.isPaused}
                      onClick={() => void salary.fetchNextPage()}
                    >
                      كشوف أقدم
                    </Button>
                  ) : null}
                </>
              )}
            </QueryState>
          </Card>
        ) : null}
      </div>
    </>
  )
}
