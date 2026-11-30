'use client'

import { Button, Card, DataTable, EmptyState, Field, Input } from '@fk/ui'
import { ArrowLeft, Search, WalletCards } from 'lucide-react'
import Link from 'next/link'
import { usePathname, useSearchParams } from 'next/navigation'
import { QueryState } from '@/components/query-state'
import { useBranch } from '@/lib/branch'
import { useDebounced, usePagedList } from '@/lib/hooks'
import { detailUrl, useListFilters, useListScroll } from '@/lib/list-context'

type Account = { id: string; name: string; branchId: string; branchName: string; code: string }

export function FinanceAccountsTab() {
  const { branchId } = useBranch()
  const pathname = usePathname()
  const params = useSearchParams()
  const [{ q }, setFilter] = useListFilters({ q: '' })
  const search = useDebounced(q)
  const list = usePagedList<Account>(['finance-accounts'], '/finance/students', {
    branchId,
    q: search || null,
  })
  useListScroll('/app/finance/accounts', list.items.length)
  const returnTo = `${pathname}?${params.toString()}`
  const accountHref = (id: string) =>
    `/app/finance/accounts/${id}?returnTo=${encodeURIComponent(returnTo)}`

  return (
    <div className="space-y-4">
      <Card className="rounded-2xl! shadow-none!">
        <div className="mb-4 flex items-center gap-3">
          <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-link">
            <WalletCards className="size-5" aria-hidden />
          </span>
          <div>
            <h2 className="font-bold">الحسابات المالية</h2>
            <p className="mt-1 text-xs leading-relaxed text-muted">
              ابحث عن الحساب، ثم افتح كشف الفواتير والدفعات.
            </p>
          </div>
        </div>
        <div className="max-w-xl">
          <Field label="بحث حساب مالي" hint="اسم الطفل أو الكود المالي">
            {(props) => (
              <div className="relative">
                <Search
                  className="pointer-events-none absolute inset-s-3 top-1/2 size-4 -translate-y-1/2 text-muted"
                  aria-hidden
                />
                <Input
                  {...props}
                  type="search"
                  className="ps-10"
                  value={q}
                  placeholder="ابحث بالاسم أو الكود…"
                  onChange={(event) => setFilter('q', event.target.value)}
                />
              </div>
            )}
          </Field>
        </div>
      </Card>

      <QueryState query={list} keepDataOnError onRetry={list.retryFailedPage}>
        {() =>
          list.items.length ? (
            <>
              <p className="text-xs text-muted">{list.items.length} حساب ظاهر</p>
              <DataTable
                caption="الحسابات المالية"
                rows={list.items}
                rowKey={(account) => account.id}
                columns={[
                  {
                    key: 'name',
                    header: 'الحساب',
                    cell: (account) => (
                      <Link
                        href={accountHref(account.id)}
                        onClick={() => detailUrl('/app/finance/accounts', account.id)}
                        className="inline-flex min-h-11 items-center font-semibold text-fg hover:text-link"
                      >
                        {account.name}
                      </Link>
                    ),
                  },
                  {
                    key: 'code',
                    header: 'الكود المالي',
                    cell: (account) => (
                      <bdi dir="ltr" className="break-all text-xs font-medium text-muted">
                        {account.code}
                      </bdi>
                    ),
                  },
                  {
                    key: 'branch',
                    header: 'الفرع',
                    cell: (account) => account.branchName,
                  },
                  {
                    key: 'statement',
                    header: 'كشف الحساب',
                    cell: (account) => (
                      <Link
                        href={accountHref(account.id)}
                        onClick={() => detailUrl('/app/finance/accounts', account.id)}
                        className="inline-flex min-h-11 items-center gap-1.5 text-sm font-semibold text-link hover:underline"
                      >
                        كشف الحساب المالي
                        <ArrowLeft className="size-3.5 shrink-0" aria-hidden />
                      </Link>
                    ),
                  },
                ]}
              />
              {list.hasNextPage ? (
                <div className="flex justify-center pt-2">
                  <Button
                    variant="outline"
                    loading={list.isFetchingNextPage}
                    disabled={list.isError || list.isPaused}
                    onClick={() => void list.fetchNextPage()}
                  >
                    عرض المزيد
                  </Button>
                </div>
              ) : null}
            </>
          ) : (
            <EmptyState
              title="لا توجد حسابات مطابقة"
              description={
                q ? 'جرّب اسمًا آخر أو الكود المالي للحساب.' : 'لا توجد حسابات في الفرع المحدد.'
              }
              icon={<WalletCards className="size-9" />}
            />
          )
        }
      </QueryState>
    </div>
  )
}
