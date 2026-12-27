/**
 * Trips, Calendar (D29): the year strip and the month, each day's weather,
 * how busy, park hours and what a night costs. Refreshing and keeping park
 * data lives on Data collection.
 */
import Link from 'next/link'
import { requireEngine } from '@/server/session'
import { Card } from '@/components/ui'
import { addDays, shortDate } from '@/domain'
import { ParkCalendar } from '../park-calendar'
import { sectionTitle, smallButton, TripsHeader } from '../shared'

export const dynamic = 'force-dynamic'

export default async function TripsCalendarPage({
  searchParams,
}: {
  searchParams: Promise<{
    error?: string
    saved?: string
    month?: string
    day?: string
  }>
}) {
  const { error, saved, month: monthParam, day: dayParam } = await searchParams
  const { engine } = await requireEngine()
  const today = engine.today()
  // The calendar (D29): this month unless the URL says another; a tapped day offers to start a trip there. Explore's ranking (D55) shades the strip and numbers the month.
  const month = monthParam && /^\d{4}-(0[1-9]|1[0-2])$/.test(monthParam) ? monthParam : today.slice(0, 7)
  // The month does not wait on the ranking; the year strip does (it is shaded by Explore's start steps).
  // All of it reads one moment (docs/data-flow.md), so what the ranking and the calendars share is read once.
  const { explored, calendar, year } = await engine.reading(async (e) => {
    const [explored, calendar] = await Promise.all([e.explore({ parkDays: null, stay: null }), e.calendarMonth(month)])
    return { explored, calendar, year: await e.calendarYear('wdw', explored.startSteps) }
  })
  const ranks: Record<string, number> = {}
  explored.top.forEach((w, i) => {
    ranks[w.startDate] ??= i + 1
  })
  const isDate = (d: string | undefined): d is string => !!d && /^\d{4}-\d{2}-\d{2}$/.test(d)
  const tappedDay = isDate(dayParam) ? dayParam : null
  const calendarHref = (m: string, d?: string) => `/trips/calendar?month=${m}${d ? `&day=${d}` : ''}#calendar`

  // data-wide: the month takes the screen beside the sidebar, with the tapped day's detail at its side.
  return (
    <div data-wide="">
      <TripsHeader current="calendar" error={error} saved={saved} />
      <h2 id="calendar" className={sectionTitle + ' mt-0'}>
        Look at the year
      </h2>
      <Card>
        <ParkCalendar
          calendar={calendar}
          year={year}
          today={today}
          selected={tappedDay}
          monthHref={(m) => calendarHref(m)}
          dayHref={(d) => calendarHref(month, d)}
          ranks={ranks}
          refresh={
            <Link href={`/trips/data?month=${month}#park-data`} className={smallButton}>
              Refresh park data
            </Link>
          }
        >
          {tappedDay ? (
            <Link href={`/trips/new?start=${tappedDay}&end=${addDays(tappedDay, 6)}`} className={smallButton + ' inline-block'}>
              Start a trip on {shortDate(tappedDay)}
            </Link>
          ) : null}
        </ParkCalendar>
      </Card>
    </div>
  )
}
