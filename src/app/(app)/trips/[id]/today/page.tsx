/**
 * In the park: a trip's day on a phone, held in one hand. The park and its
 * hours, today's weather, what is booked, and the posted waits with when
 * each was posted. Outside the trip's dates it is a preview of a day.
 *
 * What is old or missing is the domain's to say (in-park.ts); this screen
 * marks it in words. Everything is on the park's own clock.
 */

import Link from 'next/link'
import { notFound } from 'next/navigation'
import { Card, humanDate, PageHeader, Problem } from '@/components/ui'
import { dataAge, dayParksWords, PARK_LABELS, QUEUE_TIMES_ATTRIBUTION, RESERVATION_KIND_LABELS, shortDate, THEME_PARKS, WEATHER_HORIZON_WORDS, weekdayName, type InParkView, type TripPark } from '@/domain'
import { checkWaitsAction } from '@/server/actions'
import { parkDataFetchEnabled } from '@/server/park-fetch'
import { requireEngine } from '@/server/session'
import { clockWords } from '../../park-calendar'
import { sectionTitle } from '../../shared'
import { WaitList } from './wait-list'

export const dynamic = 'force-dynamic'

const old = 'mt-1 block text-xs font-medium text-[var(--color-caution)]'
const soft = 'text-sm text-[var(--color-ink-soft)]'
const label = 'text-xs font-semibold uppercase tracking-wide text-[var(--color-ink-soft)]'

const chip = (on: boolean) =>
  `flex min-h-11 items-center justify-center rounded-lg border px-3 py-2 text-center text-sm ${
    on ? 'border-[var(--color-accent)] bg-[var(--color-accent-soft)] font-semibold' : 'border-[var(--color-line)]'
  }`

function Hours({ view }: { view: InParkView }) {
  const { hours, park } = view
  if (!park) return <p className={soft}>Pick a park to see its hours.</p>
  if (!hours) return <p className={soft}>Ballast has no hours for this day.</p>
  return (
    <>
      <p className="text-lg font-semibold">
        <span className="whitespace-nowrap">{clockWords(hours.opens)}</span> <span className="whitespace-nowrap">to {clockWords(hours.closes)}</span>
      </p>
      {hours.earlyEntry ? <p className={soft}>Early entry from {clockWords(hours.earlyEntry)}</p> : null}
      {hours.extendedEvening ? <p className={soft}>Extended evening to {clockWords(hours.extendedEvening)}</p> : null}
      {view.hoursOld ? <span className={old}>Old: {dataAge(hours.fetchedOn, view.today)}. Check before you count on it.</span> : null}
    </>
  )
}

function Weather({ view }: { view: InParkView }) {
  const { weather } = view
  if (!weather) return <p className={soft}>Ballast has no weather for this day.</p>
  return (
    <>
      <p className="text-lg font-semibold">
        {weather.highF}° / {weather.lowF}°
      </p>
      {weather.precipChance === null ? null : <p className={soft}>{weather.precipChance}% chance of rain</p>}
      {weather.horizon === 'normal' ? (
        <span className={old}>Typical for this date, not a forecast</span>
      ) : view.weatherOld ? (
        <span className={old}>
          Old {WEATHER_HORIZON_WORDS[weather.horizon]}: {dataAge(weather.fetchedOn, view.today)}
        </span>
      ) : (
        <p className={soft}>
          {WEATHER_HORIZON_WORDS[weather.horizon]}, {dataAge(weather.fetchedOn, view.today)}
        </p>
      )}
    </>
  )
}

export default async function InParkPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>
  searchParams: Promise<{ date?: string; park?: string; checked?: string }>
}) {
  const { id } = await params
  const { date, park, checked } = await searchParams
  const { engine } = await requireEngine()
  const now = new Date()
  const found = await engine.reading((e) => e.inPark(id, { date, park }, now))
  if (!found) notFound()
  const { view, waits } = found
  // Today carries no date, so a page kept open or bookmarked follows the trip to the next day.
  const href = (d: string, p: TripPark | null) => `/trips/${id}/today?${new URLSearchParams({ ...(d === view.today ? {} : { date: d }), ...(p ? { park: p } : {}) })}`

  return (
    <>
      <PageHeader title={view.park ? PARK_LABELS[view.park] : dayParksWords(view.planned)} subtitle={`${weekdayName(view.date)}, ${humanDate(view.date)} · ${view.trip.name}`} />

      <p className="-mt-4 mb-4 text-sm">
        <Link href={`/trips/${id}`} className="text-[var(--color-accent)] underline underline-offset-4">
          The whole trip
        </Link>
      </p>

      {view.isToday ? null : (
        <p className="mb-4 rounded-xl bg-[var(--color-accent-soft)] p-3 text-sm">
          <strong>Preview.</strong> This is {shortDate(view.date)}, not today. During the trip this page opens on the day you are having.
        </p>
      )}

      <nav aria-label="Park" className="mb-4 grid grid-cols-2 gap-2">
        {THEME_PARKS.map((p) => (
          <Link key={p} href={href(view.date, p)} aria-current={p === view.park ? 'page' : undefined} className={chip(p === view.park)}>
            <span>
              {PARK_LABELS[p]}
              {view.planned.includes(p) ? <span className="block text-xs font-normal text-[var(--color-ink-soft)]">{view.planned.length > 1 ? `your plan, ${['first', 'second', 'third', 'fourth'][view.planned.indexOf(p)]}` : 'your plan'}</span> : null}
            </span>
          </Link>
        ))}
      </nav>

      <Card>
        <div className="grid grid-cols-2 gap-4">
          <div>
            <h2 className={label}>Hours</h2>
            <Hours view={view} />
          </div>
          <div>
            <h2 className={label}>Weather</h2>
            <Weather view={view} />
          </div>
        </div>
      </Card>

      <h2 className={sectionTitle}>Booked for this day</h2>
      <Card>
        {view.reservations.length === 0 ? (
          <p className={soft}>Nothing booked in Ballast for this day.</p>
        ) : (
          <ul className="divide-y divide-[var(--color-line)]">
            {view.reservations.map((r) => (
              <li key={r.id} className="flex gap-4 py-2.5 first:pt-0 last:pb-0">
                <span className="w-20 shrink-0 font-semibold tabular-nums">{r.time ? clockWords(r.time) : 'All day'}</span>
                <span className="min-w-0">
                  <span className="block">{r.name}</span>
                  <span className="block text-xs text-[var(--color-ink-soft)]">
                    {RESERVATION_KIND_LABELS[r.kind]}
                    {r.park ? ` · ${PARK_LABELS[r.park]}` : ''}
                    {r.party > 0 ? ` · ${r.party} people` : ''}
                  </span>
                  {r.confirmation ? <span className="block select-all text-sm">Confirmation {r.confirmation}</span> : null}
                  {r.note ? <span className="block text-sm text-[var(--color-ink-soft)]">{r.note}</span> : null}
                </span>
              </li>
            ))}
          </ul>
        )}
      </Card>

      <h2 id="waits" className={sectionTitle}>
        Waits right now
      </h2>
      <Card>
        {view.park ? (
          <>
            {view.isToday ? null : <p className={`mb-3 ${soft}`}>These are for today, {shortDate(view.today)}, not for {shortDate(view.date)}.</p>}
            {checked === 'failed' ? <Problem className="mb-3">When you pressed Check now, the wait service did not answer for every park. What is below is the last Ballast has.</Problem> : null}
            <WaitList waits={waits} timezone={view.timezone} loadedAt={now.getTime()} />
            {parkDataFetchEnabled() ? (
              <form action={checkWaitsAction} className="mt-4">
                <input type="hidden" name="trip_id" value={id} />
                <input type="hidden" name="date" value={view.isToday ? '' : view.date} />
                <input type="hidden" name="park" value={view.park} />
                <button type="submit" className="min-h-11 w-full rounded-lg border border-[var(--color-line)] px-4 py-2 text-sm font-medium">
                  Check now
                </button>
              </form>
            ) : (
              <p className={`mt-4 ${soft}`}>Looking up waits is switched off on this machine.</p>
            )}
            <p className="mt-3 text-xs text-[var(--color-ink-soft)]">
              Shortest first; shows and anything else at 0 minutes come after the rides. Times are the park&apos;s.{' '}
              <a href={QUEUE_TIMES_ATTRIBUTION.url} className="underline" target="_blank" rel="noopener noreferrer">
                {QUEUE_TIMES_ATTRIBUTION.text}
              </a>
            </p>
          </>
        ) : (
          <p className={soft}>Pick a park above to see its waits.</p>
        )}
      </Card>

      <h2 className={sectionTitle}>Days of this trip</h2>
      <nav aria-label="Days of this trip" className="grid grid-cols-2 gap-2">
        {view.days.map((d) => (
          <Link key={d.date} href={href(d.date, null)} aria-current={d.date === view.date ? 'page' : undefined} className={chip(d.date === view.date)}>
            <span>
              {weekdayName(d.date).slice(0, 3)}, {shortDate(d.date)}
              <span className="block text-xs font-normal text-[var(--color-ink-soft)]">{dayParksWords(d.parks)}</span>
            </span>
          </Link>
        ))}
      </nav>
    </>
  )
}
