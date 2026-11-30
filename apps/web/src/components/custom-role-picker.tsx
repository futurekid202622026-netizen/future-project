'use client'

import { requiresMfa, type Permission } from '@fk/shared'
import { Alert, Button, Checkbox, Field, Select } from '@fk/ui'
import { QueryState } from '@/components/query-state'
import { PERMISSION_LABELS } from '@/lib/format'
import { usePagedList } from '@/lib/hooks'

export type CustomRole = {
  id: string
  name: string
  description: string | null
  permissions: Permission[]
  scopeMode: 'branches' | 'classes'
  requireMfa: boolean
  status: 'active' | 'inactive'
  revision: string
  memberCount: number
}

export const permissionLabel = (permission: string) => PERMISSION_LABELS[permission] ?? permission

export function CustomRolePicker({
  value,
  onChange,
  currentName,
  disabled = false,
  error,
}: {
  value: string
  onChange: (id: string, role: CustomRole | null) => void
  currentName?: string | null
  disabled?: boolean
  error?: string
}) {
  const roles = usePagedList<CustomRole>(['custom-roles', 'assignment'], '/roles', {
    status: 'active',
  })
  const selected = roles.items.find((role) => role.id === value)
  return (
    <div className="sm:col-span-2">
      <QueryState query={roles} keepDataOnError onRetry={roles.retryFailedPage}>
        {() => (
          <>
            <Field
              label="الدور المخصص"
              error={error}
              hint="اختر الدور الذي يحدد صلاحيات الموظف ونطاق الوصول."
            >
              {(props) => (
                <Select
                  {...props}
                  value={value}
                  disabled={disabled || roles.isError || roles.isPaused}
                  onChange={(event) =>
                    onChange(
                      event.target.value,
                      roles.items.find((role) => role.id === event.target.value) ?? null,
                    )
                  }
                >
                  <option value="">اختر الدور المخصص</option>
                  {value && !selected ? (
                    <option value={value} disabled>
                      {currentName ?? 'الدور الحالي غير متاح للتعيين'}
                    </option>
                  ) : null}
                  {roles.items.map((role) => (
                    <option key={role.id} value={role.id}>
                      {role.name}
                    </option>
                  ))}
                </Select>
              )}
            </Field>
            {selected ? (
              <Alert className="mt-3">
                <p className="font-medium">{selected.name}</p>
                <p className="mt-1 text-sm">
                  {selected.scopeMode === 'classes'
                    ? 'الوصول داخل الفصول المحددة فقط، دون العمليات المالية أو الإدارية.'
                    : 'الوصول داخل الفروع المحددة فقط.'}
                  {requiresMfa('custom_staff', selected.permissions, selected.requireMfa)
                    ? ' التحقق بخطوتين مطلوب لهذا الدور.'
                    : ''}
                </p>
                <p className="mt-2 text-xs text-muted">
                  {selected.permissions.map(permissionLabel).join('، ')}
                </p>
              </Alert>
            ) : null}
            {roles.hasNextPage && !roles.isError && !roles.isPaused ? (
              <Button
                variant="outline"
                size="sm"
                className="mt-2"
                loading={roles.isFetchingNextPage}
                disabled={disabled}
                onClick={() => void roles.fetchNextPage()}
              >
                تحميل أدوار إضافية
              </Button>
            ) : null}
          </>
        )}
      </QueryState>
    </div>
  )
}

type ClassChoice = { id: string; name: string; branchId: string }

export function ClassScopePicker({
  branchIds,
  classIds,
  onChange,
  disabled = false,
  error,
}: {
  branchIds: string[]
  classIds: string[]
  onChange: (ids: string[]) => void
  disabled?: boolean
  error?: string
}) {
  const classes = usePagedList<ClassChoice>(
    ['classes', 'user-scope', branchIds.slice().sort().join(',')],
    '/classes',
    { branchId: branchIds.length === 1 ? branchIds[0] : null, status: 'active' },
    100,
    branchIds.length > 0,
  )
  return (
    <fieldset className="sm:col-span-2">
      <legend className="mb-1 text-sm font-medium">الفصول المسموح بها</legend>
      <p className="mb-2 text-xs text-muted">
        يقتصر الوصول إلى الطلاب والحضور على هذه الفصول داخل الفروع المختارة.
      </p>
      {error ? (
        <p role="alert" className="text-sm text-danger-fg">
          {error}
        </p>
      ) : null}
      {!branchIds.length ? (
        <p className="text-sm text-muted">اختر فرعاً أولاً.</p>
      ) : (
        <QueryState query={classes} keepDataOnError onRetry={classes.retryFailedPage}>
          {() => (
            <>
              <div className="grid gap-x-4 sm:grid-cols-2">
                {classes.items
                  .filter((item) => branchIds.includes(item.branchId))
                  .map((item) => (
                    <Checkbox
                      key={item.id}
                      label={item.name}
                      checked={classIds.includes(item.id)}
                      disabled={disabled || classes.isError || classes.isPaused}
                      onChange={(event) =>
                        onChange(
                          event.target.checked
                            ? [...classIds, item.id]
                            : classIds.filter((id) => id !== item.id),
                        )
                      }
                    />
                  ))}
              </div>
              {classes.hasNextPage && !classes.isError && !classes.isPaused ? (
                <Button
                  variant="outline"
                  size="sm"
                  className="mt-2"
                  loading={classes.isFetchingNextPage}
                  disabled={disabled}
                  onClick={() => void classes.fetchNextPage()}
                >
                  تحميل فصول إضافية
                </Button>
              ) : null}
            </>
          )}
        </QueryState>
      )}
    </fieldset>
  )
}
