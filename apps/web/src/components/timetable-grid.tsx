import type { ReactNode } from 'react'

type Entry = { id: string; startsAt: string; endsAt: string }
const dateOf = (value: string, timeZone?: string) => {
  const parts = new Intl.DateTimeFormat('en', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(new Date(value))
  const part = (type: string) => parts.find((p) => p.type === type)!.value
  return `${part('year')}-${part('month')}-${part('day')}`
}

/** Time ranges are explicit: different-length and simultaneous class sessions keep their own rows. */
export function TimetableGrid<T extends Entry>({
  items,
  weekOf,
  renderItem,
  timeZone,
}: {
  items: T[]
  weekOf: string
  renderItem: (item: T) => ReactNode
  timeZone?: string
}) {
  const first = Date.parse(weekOf + 'T00:00:00Z')
  const days = Array.from({ length: 7 }, (_, i) =>
    new Date(first + i * 86400000).toISOString().slice(0, 10),
  )
  const clock = (value: string) =>
    new Intl.DateTimeFormat('en-GB', {
      timeZone,
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    }).format(new Date(value))
  const rows = new Map<
    string,
    { start: string; end: string; later: number; cells: Map<string, T[]> }
  >()
  const outside: T[] = []
  for (const item of items) {
    const date = dateOf(item.startsAt, timeZone)
    if (!days.includes(date)) {
      outside.push(item)
      continue
    }
    const start = clock(item.startsAt),
      end = clock(item.endsAt)
    const later = Math.round(
      (Date.parse(dateOf(item.endsAt, timeZone)) - Date.parse(date)) / 86400000,
    )
    const key = `${start}/${later}/${end}`
    let row = rows.get(key)
    if (!row) {
      row = { start, end, later, cells: new Map() }
      rows.set(key, row)
    }
    const entries = row.cells.get(date) ?? []
    entries.push(item)
    row.cells.set(date, entries)
  }
  return (
    <div className="min-w-0 max-w-full">
      <p className="mb-2 text-sm text-muted">
        المواعيد بتوقيت جهازك. اسحب الجدول أفقيًا على الشاشات الصغيرة.
      </p>
      <div
        role="region"
        aria-label="جدول الحصص الأسبوعي القابل للتمرير"
        tabIndex={0}
        className="max-w-full overflow-x-auto rounded-xl border border-border focus-visible:outline-2 focus-visible:outline-ring"
        data-timetable-grid
      >
        <table className="w-full min-w-[70rem] table-fixed border-collapse text-start text-sm">
          <caption className="sr-only">جدول حصص الأسبوع الذي يبدأ {weekOf}</caption>
          <colgroup>
            <col className="w-28" />
            {days.map((d) => (
              <col key={d} />
            ))}
          </colgroup>
          <thead className="bg-bg">
            <tr>
              <th
                scope="col"
                className="border-b border-border bg-bg p-3 text-start lg:sticky lg:right-0 lg:z-10"
              >
                الوقت
              </th>
              {days.map((d) => (
                <th scope="col" key={d} className="border-b border-s border-border p-3 text-start">
                  <span className="block font-bold">
                    {new Intl.DateTimeFormat('ar-EG', { weekday: 'long', timeZone: 'UTC' }).format(
                      new Date(d + 'T12:00:00Z'),
                    )}
                  </span>
                  <span dir="ltr" className="mt-1 block text-xs font-normal text-muted">
                    {d}
                  </span>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {[...rows.entries()]
              .sort(([a], [b]) => a.localeCompare(b))
              .map(([key, row]) => (
                <tr key={key}>
                  <th
                    scope="row"
                    className="border-b border-border bg-surface p-3 align-top text-start font-medium lg:sticky lg:right-0 lg:z-10"
                  >
                    <span dir="ltr" className="block whitespace-nowrap text-xs">
                      {row.start}–{row.end}
                    </span>
                    {row.later ? (
                      <span className="mt-1 block text-xs text-muted">بعد {row.later} يوم</span>
                    ) : null}
                  </th>
                  {days.map((d) => (
                    <td key={d} className="border-b border-s border-border p-2 align-top">
                      <div className="grid min-w-0 gap-2">
                        {row.cells.get(d)?.map((item) => (
                          <div key={item.id} className="min-w-0">
                            {renderItem(item)}
                          </div>
                        )) ?? (
                          <span className="p-2 text-muted" aria-label="لا توجد حصة">
                            —
                          </span>
                        )}
                      </div>
                    </td>
                  ))}
                </tr>
              ))}
            {!rows.size && !outside.length ? (
              <tr>
                <td colSpan={8} className="p-8 text-center text-muted">
                  لا توجد حصص متاحة لك في هذه الفترة.
                </td>
              </tr>
            ) : null}
          </tbody>
          {outside.length ? (
            <tfoot>
              <tr>
                <td colSpan={8} className="border-t border-border p-3">
                  <p className="mb-2 font-semibold">حصص ممتدة عبر حدود الفترة المعروضة</p>
                  <div className="grid gap-3 sm:grid-cols-3">
                    {outside.map((item) => (
                      <div key={item.id}>
                        <p className="mb-1 text-xs text-muted">
                          {new Intl.DateTimeFormat('ar-EG', {
                            timeZone,
                            dateStyle: 'medium',
                            timeStyle: 'short',
                          }).format(new Date(item.startsAt))}{' '}
                          —{' '}
                          {new Intl.DateTimeFormat('ar-EG', {
                            timeZone,
                            dateStyle: 'medium',
                            timeStyle: 'short',
                          }).format(new Date(item.endsAt))}
                        </p>
                        {renderItem(item)}
                      </div>
                    ))}
                  </div>
                </td>
              </tr>
            </tfoot>
          ) : null}
        </table>
      </div>
    </div>
  )
}
