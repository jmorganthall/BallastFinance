/**
 * Where to eat each day: once a day has its parks, the restaurants there that
 * are hard to book, when a table tends to come back, and a link to book at
 * Disney. A table booked is an ordinary reservation. What each day shows is
 * the derivation module's (dining.ts), through engine.diningView(); this
 * screen renders, and never says a table is open now.
 */

import Link from 'next/link'
import { notFound } from 'next/navigation'
import { Card, humanDate, PageHeader, Pill, Problem } from '@/components/ui'
import {
  dataAge,
  DINING_CREDIT,
  DINING_TIER_WORDS,
  DISNEY_DINING_URL,
  headCount,
  isBooked,
  PARK_LABELS,
  shortDate,
  weekdayName,
  whenToLook,
  type DiningDay,
  type DiningTable,
} from '@/domain'
import { addReservationAction, readDiningAction, removeReservationAction, watchTableAction } from '@/server/actions'
import { parkDataFetchEnabled, supaParkKey } from '@/server/park-fetch'
import { requireEngine } from '@/server/session'
import { clockWords } from '../../park-calendar'
import { input, smallButton } from '../../shared'

export const dynamic = 'force-dynamic'

const link = 'text-[var(--color-accent)] underline underline-offset-4'
const fine = 'text-xs text-[var(--color-ink-soft)]'
const opens = `flex min-h-11 cursor-pointer items-center text-sm text-[var(--color-accent)]`

function BookedForm({ tripId, day, table, party }: { tripId: string; day: DiningDay; table: DiningTable | null; party: number }) {
  return (
    <form action={addReservationAction} className="mb-2 space-y-2">
      <input type="hidden" name="trip_id" value={tripId} />
      <input type="hidden" name="day_id" value={day.dayId} />
      <input type="hidden" name="date" value={day.date} />
      <input type="hidden" name="kind" value="dining" />
      <input type="hidden" name="back" value="dining" />
      {table ? (
        <>
          <input type="hidden" name="name" value={table.name} />
          {table.park ? <input type="hidden" name="park" value={table.park} /> : null}
        </>
      ) : (
        <label className={`block ${fine}`}>
          Restaurant
          <input name="name" required className={input} />
        </label>
      )}
      <div className="grid grid-cols-3 gap-2">
        <label className={`block ${fine}`}>
          Time
          <input name="time" type="time" className={input} />
        </label>
        <label className={`block ${fine}`}>
          People
          <input name="party" type="number" inputMode="numeric" min={1} defaultValue={party} className={input} />
        </label>
        <label className={`block ${fine}`}>
          Confirmation
          <input name="confirmation" className={input} />
        </label>
      </div>
      <button type="submit" className={`${smallButton} min-h-11`}>
        Save this table
      </button>
    </form>
  )
}

interface DayProps {
  tripId: string
  day: DiningDay
  party: number
  editable: boolean
  /** The household put its own SupaPark key on this machine, so an alert can be asked for. */
  canWatch: boolean
}

function Table({ tripId, day, table, party, editable, canWatch }: DayProps & { table: DiningTable }) {
  const look = whenToLook(table)
  const booked = isBooked(day, table)
  const hard = table.tier === 'very_hard' || table.tier === 'hard'
  return (
    <li className="py-2">
      <p className="text-sm">
        <span className="font-medium">{table.name}</span>
        {table.tier ? <span className={`ml-2 text-xs ${hard ? 'font-medium text-[var(--color-caution)]' : 'text-[var(--color-ink-soft)]'}`}>{DINING_TIER_WORDS[table.tier]}</span> : null}
      </p>
      {table.foundRate ? <p className={fine}>A table was found in {table.foundRate} of checks.</p> : null}
      {look ? <p className={fine}>{look}</p> : null}
      {editable && canWatch && !booked && party <= 10 ? (
        <form action={watchTableAction}>
          <input type="hidden" name="trip_id" value={tripId} />
          <input type="hidden" name="day_id" value={day.dayId} />
          <input type="hidden" name="restaurant" value={table.slug} />
          <input type="hidden" name="party" value={party} />
          <button type="submit" aria-label={`Watch for a table at ${table.name} on ${shortDate(day.date)}`} className={`${smallButton} mt-1 min-h-11`}>
            Watch for a table for {party}
          </button>
        </form>
      ) : null}
      {editable && !booked ? (
        <details>
          <summary className={opens} aria-label={`I booked ${table.name} for ${shortDate(day.date)}`}>
            I booked this
          </summary>
          <BookedForm tripId={tripId} day={day} table={table} party={party} />
        </details>
      ) : null}
    </li>
  )
}

/** The hardest few are the ones to plan around; the rest are a tap away. */
const SHOWN = 5

function Tables({ tables, ...rest }: DayProps & { tables: DiningTable[] }) {
  const list = (some: DiningTable[]) => (
    <ul className="divide-y divide-[var(--color-line)]">
      {some.map((t) => (
        <Table key={t.slug} table={t} {...rest} />
      ))}
    </ul>
  )
  const more = tables.slice(SHOWN)
  return (
    <>
      {list(tables.slice(0, SHOWN))}
      {more.length > 0 ? (
        <details>
          <summary className={opens}>{more.length} more here</summary>
          {list(more)}
        </details>
      ) : null}
    </>
  )
}

function Day({ today, haveFigures, ...shared }: DayProps & { today: string; haveFigures: boolean }) {
  const { day, tripId, party, editable } = shared
  const open = day.opensOn <= today
  return (
    <Card>
      <div id={`day-${day.dayId}`} className="flex items-start justify-between gap-4">
        <h2 className="font-semibold">
          {weekdayName(day.date)} <span className="font-normal text-[var(--color-ink-soft)]">{shortDate(day.date)}</span>
        </h2>
        <Pill tone={day.undecided ? 'caution' : 'neutral'}>{day.undecided ? 'Not decided' : day.parks.map((p) => PARK_LABELS[p]).join(', then ')}</Pill>
      </div>
      <p className={`mt-1 ${fine}`}>{open ? `Booking has been open since ${shortDate(day.opensOn)}.` : `Booking opens ${humanDate(day.opensOn)}, at about 6 AM Eastern.`}</p>

      {day.booked.map((r) => (
        <div key={r.id} className="mt-2 flex items-center justify-between gap-4 rounded-lg bg-[var(--color-ahead-soft)] px-3 py-1">
          <p className="text-sm">
            <span className="font-medium">{r.name}</span>
            {r.time ? ` at ${clockWords(r.time)}` : ''}
            <span className={`block ${fine}`}>
              Booked for {r.party}
              {r.confirmation ? ` · #${r.confirmation}` : ''}
            </span>
          </p>
          {editable ? (
            <form action={removeReservationAction} className="shrink-0">
              <input type="hidden" name="trip_id" value={tripId} />
              <input type="hidden" name="reservation_id" value={r.id} />
              <input type="hidden" name="day_id" value={day.dayId} />
              <input type="hidden" name="back" value="dining" />
              <button type="submit" aria-label={`Take off ${r.name}`} className={`min-h-11 text-sm ${link}`}>
                Take off
              </button>
            </form>
          ) : null}
        </div>
      ))}

      {day.undecided ? (
        <p className="mt-2 text-sm">
          <Link href={`/trips/${tripId}/parks#day-${day.dayId}`} className={link}>
            Pick a park for this day
          </Link>{' '}
          to see its restaurants.
        </p>
      ) : null}
      {day.atUniversal ? <p className="mt-2 text-sm">Ballast has no figures for Universal&rsquo;s restaurants.</p> : null}
      {haveFigures
        ? day.inParks.map(({ park, tables }) => (
            <section key={park} className="mt-3">
              {day.inParks.length > 1 ? <h3 className="text-sm font-semibold">{PARK_LABELS[park!]}</h3> : null}
              {tables.length > 0 ? <Tables tables={tables} {...shared} /> : <p className="text-sm">SupaPark lists no restaurants here.</p>}
            </section>
          ))
        : null}
      {day.outside.length > 0 && !day.atUniversal ? (
        <details className="mt-2">
          <summary className={opens}>At the hotels and Disney Springs</summary>
          <Tables tables={day.outside} {...shared} />
        </details>
      ) : null}
      {editable ? (
        <details>
          <summary className={opens}>I booked somewhere else</summary>
          <BookedForm table={null} tripId={tripId} day={day} party={party} />
        </details>
      ) : null}
    </Card>
  )
}

export default async function DiningPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ error?: string; saved?: string; watching?: string }> }) {
  const { id } = await params
  const { error, saved, watching } = await searchParams
  const { engine } = await requireEngine()
  const view = await engine.reading((e) => e.diningView(id))
  if (!view) notFound()
  const { trip, days, readOn, problems } = view
  const today = engine.today()
  const editable = !trip.retiredAt
  const party = Math.max(1, headCount(trip.travelers).everyone)

  return (
    <>
      <PageHeader title="Where to eat each day" subtitle={`${trip.name} · ${humanDate(trip.startDate)} to ${humanDate(trip.endDate)}`} />
      <p className="-mt-4 mb-4 text-sm">
        <Link href={`/trips/${trip.id}`} className={link}>
          The whole trip
        </Link>
        {' · '}
        <Link href={`/trips/${trip.id}/parks`} className={link}>
          What we&rsquo;re doing each day
        </Link>
      </p>

      {error ? <Problem className="mb-4">{error}</Problem> : saved ? <p className="mb-4 rounded-xl bg-[var(--color-ahead-soft)] p-3 text-sm text-[var(--color-ahead)]">Saved.</p> : null}

      {watching && !error ? (
        <p className="mb-4 rounded-xl bg-[var(--color-ahead-soft)] p-3 text-sm text-[var(--color-ahead)]">SupaPark is watching for a table at {watching}. It sends the alert itself, and your watches are listed in your SupaPark account.</p>
      ) : null}

      <Card className="mb-4">
        <p className="text-sm">
          This is how hard each restaurant has been to book lately, and when tables other people gave up have come back. It can&rsquo;t show what is open now.{' '}
          <a href={DISNEY_DINING_URL} target="_blank" rel="noopener noreferrer" className={link}>
            Look and book at Disney ↗
          </a>
        </p>
        {problems.map((p) => (
          <p key={p} className="mt-2 text-sm text-[var(--color-caution)]">
            {p}
          </p>
        ))}
        {readOn === today ? null : (
          <form action={readDiningAction} className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-2">
            <input type="hidden" name="trip_id" value={trip.id} />
            <p className="text-sm">{readOn ? `SupaPark’s figures were ${dataAge(readOn, today)}.` : 'No restaurant figures have been read yet.'}</p>
            {parkDataFetchEnabled() ? (
              <button type="submit" className={`${smallButton} min-h-11`}>
                Read it now
              </button>
            ) : null}
          </form>
        )}
      </Card>

      {days.length === 0 ? (
        <Card>
          <p className="text-sm">No days still to come. If this trip is new, open the whole trip once and its days appear here.</p>
        </Card>
      ) : (
        <div data-wide="" className="grid grid-cols-1 items-start gap-4 md:grid-cols-2 2xl:grid-cols-3">
          {days.map((d) => (
            <Day key={d.dayId} day={d} tripId={trip.id} party={party} editable={editable} today={today} haveFigures={readOn !== null} canWatch={supaParkKey() !== null} />
          ))}
        </div>
      )}

      {readOn ? (
        <p className={`mt-4 ${fine}`}>
          {DINING_CREDIT.text}:{' '}
          <a href={DINING_CREDIT.hardestUrl} target="_blank" rel="noreferrer" className="underline underline-offset-4">
            how hard to book
          </a>
          ,{' '}
          <a href={DINING_CREDIT.openingsUrl} target="_blank" rel="noreferrer" className="underline underline-offset-4">
            when tables come back
          </a>
          . Read {humanDate(readOn)}. Times are Eastern. SupaPark is not affiliated with Disney.
        </p>
      ) : null}
    </>
  )
}
