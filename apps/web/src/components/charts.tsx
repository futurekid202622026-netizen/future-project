import { formatShortDate } from '@/lib/format'

type Day = { date: string; present: number; absent: number; late: number }

/**
 * Stacked bars for the last days' attendance. Plain SVG (no chart library);
 * colours are the status tokens, and every bar has a text alternative.
 */
export function AttendanceBars({ days }: { days: Day[] }) {
  const max = Math.max(1, ...days.map((d) => d.present + d.absent + d.late))
  const empty = days.every((d) => d.present + d.absent + d.late === 0)
  if (empty) {
    return (
      <p className="flex h-40 items-center justify-center rounded-(--radius-control) bg-fg/4 text-sm text-muted">
        لم يُسجَّل حضور في الأيام السبعة الماضية بعد.
      </p>
    )
  }
  return (
    <figure>
      <div className="flex h-40 items-end gap-2" role="img" aria-label="الحضور في آخر 7 أيام">
        {days.map((day) => {
          const total = day.present + day.absent + day.late
          const part = (n: number) => `${total > 0 ? (n / total) * 100 : 0}%`
          return (
            <div
              key={day.date}
              className="flex h-full flex-1 flex-col items-center justify-end gap-1"
            >
              <div
                className="flex w-full max-w-10 flex-col-reverse overflow-hidden rounded-md"
                style={{ height: `${(total / max) * 100}%` }}
                title={`${formatShortDate(day.date)}: حاضر ${day.present}، متأخر ${day.late}، غائب ${day.absent}`}
              >
                <span className="block bg-success" style={{ height: part(day.present) }} />
                <span className="block bg-warning" style={{ height: part(day.late) }} />
                <span className="block bg-danger" style={{ height: part(day.absent) }} />
              </div>
            </div>
          )
        })}
      </div>
      <div className="mt-2 flex gap-2">
        {days.map((day) => (
          <span key={day.date} className="flex-1 text-center text-[11px] text-muted">
            {formatShortDate(day.date)}
          </span>
        ))}
      </div>
      <figcaption className="mt-3 flex flex-wrap gap-4 text-xs text-muted">
        <span className="inline-flex items-center gap-1.5">
          <span className="size-2.5 rounded-full bg-success" aria-hidden /> حاضر
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="size-2.5 rounded-full bg-warning" aria-hidden /> متأخر
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="size-2.5 rounded-full bg-danger" aria-hidden /> غائب
        </span>
      </figcaption>
      <table className="sr-only">
        <caption>الحضور في آخر 7 أيام</caption>
        <tbody>
          {days.map((day) => (
            <tr key={day.date}>
              <th scope="row">{day.date}</th>
              <td>حاضر {day.present}</td>
              <td>متأخر {day.late}</td>
              <td>غائب {day.absent}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </figure>
  )
}
