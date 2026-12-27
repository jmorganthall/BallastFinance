/**
 * Settle your parks: which park on which day, decided before Lightning Lane
 * booking opens, because a Lightning Lane ties the family to that park that
 * day. How much each park matters is asked here; the plan, what every other
 * park would cost, when booking opens and what data is missing are the
 * derivation module's, through engine.parkSettleView(). This screen renders.
 */

import Link from 'next/link'
import { notFound } from 'next/navigation'
import { Card, Hint, humanDate, PageHeader, Pill, Problem } from '@/components/ui'
import {
  busynessStep,
  crowdWord,
  headCount,
  hourWords,
  LIGHTNING_LANE_OTHER_DAYS,
  LIGHTNING_LANE_PASS_NAMES,
  stayOnNight,
  mustDoSentence,
  parkDaysField,
  universalOn,
  isUniversalPark,
  type UniversalOnDay,
  PARK_LABELS,
  PARK_PRIORITIES,
  PARK_PRIORITY_WORDS,
  QUEUE_TIMES_ATTRIBUTION,
  shortDate,
  WEATHER_HORIZON_WORDS,
  weekdayName,
  worseWords,
  type ParkDayComparison,
  type ParkOnDay,
  type ParkPriorities,
  type TripPark,
  type TripReservation,
  type TripStay,
  type VersusPlan,
} from '@/domain'
import { applyParkDayPlanAction, bookedLightningLaneAction, letPlanChooseDayAction, pickParkAction, removeReservationAction, saveParkPrioritiesAction } from '@/server/actions'
import { requireEngine } from '@/server/session'
import { clockWords } from '../../park-calendar'
import { input, primaryButton, sectionTitle, smallButton } from '../../shared'

export const dynamic = 'force-dynamic'

const soft = 'text-sm text-[var(--color-ink-soft)]'
const fine = 'text-xs text-[var(--color-ink-soft)]'
const quiet = 'min-h-11 text-sm text-[var(--color-accent)] underline underline-offset-4'

const dayName = (date: string) => `${weekdayName(date).slice(0, 3)} ${shortDate(date)}`

/** What picking this park would mean, in a few words, with the rest on a tap. */
function Verdict({ versus, crowdsKnown }: { versus: VersusPlan; crowdsKnown: boolean }) {
  switch (versus.kind) {
    case 'plan':
      return <span className="font-medium text-[var(--color-ahead)]">The plan&apos;s choice</span>
    case 'closed':
      return <>closed that day</>
    case 'skipped':
      return <>you said skip</>
    case 'enough':
      return <>all your park days are already picked</>
    case 'repeat':
      return <>a second day before every park has had one</>
    case 'other': {
      if (versus.losesMustDo.length > 0) return <span className="text-[var(--color-behind)]">leaves no day for {versus.losesMustDo.map((p) => PARK_LABELS[p]).join(' or ')}</span>
      const moves = versus.moves.map((m) => `${dayName(m.date)} becomes ${m.to === 'day_off' ? 'a day off' : PARK_LABELS[m.to]}`).join(', ')
      return (
        <Hint detail={`The whole trip comes out ${versus.worseBy} levels of busy worse, counting rain, heat and hours.${moves ? ` ${moves}.` : ''}`}>
          {worseWords(versus.worseBy)} {crowdsKnown ? 'for the trip' : 'on hours and weather alone'}
        </Hint>
      )
    }
  }
}

function ParkRow({ on, day, tripId, priorities, editable }: { on: ParkOnDay; day: ParkDayComparison; tripId: string; priorities: ParkPriorities; editable: boolean }) {
  const chosen = day.park === on.park
  const pickable = editable && day.state !== 'locked' && !(day.state === 'yours' && chosen) && on.open
  return (
    <li className={`flex items-center gap-3 rounded-lg px-2 py-2 ${chosen ? 'bg-[var(--color-accent-soft)]' : ''}`}>
      <div className="min-w-0 flex-1">
        <p className={`text-sm ${chosen ? 'font-semibold' : ''}`}>
          {PARK_LABELS[on.park]}
          {priorities[on.park] === 'must_do' ? <span className="ml-1.5 text-xs font-normal text-[var(--color-ink-soft)]">must do</span> : null}
        </p>
        <p className={fine}>
          {on.busyness === null ? (
            'how busy: not known'
          ) : (
            <>
              <span className="inline-block h-3 w-3 rounded-sm align-middle" style={{ background: `var(--color-busy-${busynessStep(on.busyness)})` }} aria-hidden /> busy {on.busyness} ({crowdWord(on.busyness)}
              {on.source === 'last_year' ? ', the same weekday last year' : ''})
            </>
          )}
          {on.hours && on.open ? ` · ${hourWords(on.hours.opens)} to ${hourWords(on.hours.closes)}` : ''}
        </p>
        {on.versus ? (
          <p className={fine}>
            <Verdict versus={on.versus} crowdsKnown={on.busyness !== null} />
          </p>
        ) : null}
      </div>
      {pickable ? (
        <form action={pickParkAction} className="shrink-0">
          <input type="hidden" name="trip_id" value={tripId} />
          <input type="hidden" name="day_id" value={day.dayId} />
          <input type="hidden" name="park" value={on.park} />
          <button type="submit" aria-label={`Pick ${PARK_LABELS[on.park]} for ${dayName(day.date)}`} className={`${smallButton} min-h-11`}>
            Pick
          </button>
        </form>
      ) : null}
    </li>
  )
}

/** The day as something other than a Disney park: a tap each, the one it is now marked. */
function OtherPlaces({ day, tripId, universal }: { day: ParkDayComparison; tripId: string; universal: UniversalOnDay[] }) {
  const travelling = day.state === 'off'
  const places: { park: TripPark; busyness: number | null; lastYear?: boolean }[] = [
    ...(travelling ? day.parks : []).map((p) => ({ park: p.park, busyness: p.busyness, lastYear: p.source === 'last_year' })),
    ...universal.map((p) => ({ park: p.park, busyness: p.busyness, lastYear: p.source === 'last_year' })),
    ...(['disney_springs', 'citywalk', 'water_park', 'rest', 'travel'] as const).map((park) => ({ park, busyness: null })),
  ]
  // A "rest" nobody has settled on is a day with nothing decided, not a rest day.
  const now = day.current === 'rest' && day.undecided ? null : day.current
  return (
    <form action={pickParkAction} className="mt-2">
      <input type="hidden" name="trip_id" value={tripId} />
      <input type="hidden" name="day_id" value={day.dayId} />
      <p className={fine}>{travelling ? 'Doing something this day?' : 'Or make it'}</p>
      <div className="mt-1 flex flex-wrap gap-2">
        {places.map(({ park, busyness, lastYear }) => (
          <button
            key={park}
            type="submit"
            name="park"
            value={park}
            aria-pressed={now === park}
            aria-label={`${PARK_LABELS[park]} on ${dayName(day.date)}`}
            className={`${smallButton} min-h-11 ${now === park ? 'border-[var(--color-accent)] bg-[var(--color-accent-soft)] font-semibold' : ''}`}
          >
            {PARK_LABELS[park]}
            {busyness === null ? null : (
              <span className="ml-1 text-xs font-normal text-[var(--color-ink-soft)]">
                busy {busyness}
                {lastYear ? ' last year' : ''}
              </span>
            )}
          </button>
        ))}
      </div>
      {universal.some((p) => p.source === 'last_year') ? <p className={`${fine} mt-1`}>&ldquo;Last year&rdquo; is how busy it was on the same weekday a year earlier. It is not a forecast.</p> : null}
      {universal.some((p) => p.busyness === null) ? <p className={`${fine} mt-1`}>Some of Universal&rsquo;s parks have no crowd level for this day yet.</p> : null}
    </form>
  )
}

function DayCompared({
  day,
  tripId,
  priorities,
  reservations,
  passName,
  party,
  editable,
  stay,
  universal,
}: {
  day: ParkDayComparison
  tripId: string
  priorities: ParkPriorities
  stay: TripStay | null
  universal: UniversalOnDay[]
  reservations: TripReservation[]
  passName: string
  party: number
  editable: boolean
}) {
  const lanes = reservations.filter((r) => r.kind === 'lightning_lane')
  const others = reservations.filter((r) => r.kind !== 'lightning_lane')
  return (
    <Card>
      <div id={`day-${day.dayId}`} className="flex items-start justify-between gap-4">
        <div>
          <h3 className="font-semibold">
            {weekdayName(day.date)} <span className="font-normal text-[var(--color-ink-soft)]">{shortDate(day.date)}</span>
          </h3>
          <p className={fine}>
            {day.weather
              ? `${day.weather.highF}° / ${day.weather.lowF}°${day.weather.precipChance === null ? '' : `, ${day.weather.precipChance}% rain`} (${WEATHER_HORIZON_WORDS[day.weather.horizon]})`
              : 'No weather yet'}
          </p>
          {stay ? <p className={fine}>Sleeping at {stay.name}</p> : null}
        </div>
        {day.state === 'locked' ? (
          <Pill tone="ahead">Lightning Lane booked</Pill>
        ) : day.state === 'yours' ? (
          <Pill tone="accent">Your pick: {PARK_LABELS[day.current]}</Pill>
        ) : day.state === 'off' || !day.undecided ? (
          <Pill tone={day.state === 'off' ? 'neutral' : 'ahead'}>{PARK_LABELS[day.current]}</Pill>
        ) : (
          <Pill tone="caution">Not decided</Pill>
        )}
      </div>

      {day.proposed ? (
        <p className="mt-2 rounded-lg bg-[var(--color-ahead-soft)] px-3 py-2 text-sm">
          <span className="font-medium">Recommended: {PARK_LABELS[day.proposed.park]}</span>
          <span className={`block ${fine}`}>{day.proposed.reasons.join(', ')}</span>
        </p>
      ) : null}

      {day.state === 'off' ? null : (
        <ul className="mt-2 space-y-1">
          {day.parks.map((on) => (
            <ParkRow key={on.park} on={on} day={day} tripId={tripId} priorities={priorities} editable={editable} />
          ))}
        </ul>
      )}
      {editable && day.state !== 'locked' ? <OtherPlaces day={day} tripId={tripId} universal={universal} /> : null}

      {others.length > 0 ? (
        <p className={`mt-2 ${fine}`}>
          Also booked: {others.map((r) => `${r.name}${r.park ? ` (${PARK_LABELS[r.park]})` : ''}${r.time ? ` at ${clockWords(r.time)}` : ''}`).join(', ')}.
        </p>
      ) : null}

      {lanes.map((r) => (
        <div key={r.id} className="mt-2 flex flex-wrap items-center justify-between gap-x-4">
          <p className={fine}>
            {r.name}
            {r.park ? `, ${PARK_LABELS[r.park]}` : ', no park named, so it holds nothing'}
            {r.confirmation ? ` · #${r.confirmation}` : ''}
          </p>
          {editable ? (
            <form action={removeReservationAction}>
              <input type="hidden" name="trip_id" value={tripId} />
              <input type="hidden" name="reservation_id" value={r.id} />
              <input type="hidden" name="back" value="parks" />
              <button type="submit" className={quiet}>
                Not booked after all
              </button>
            </form>
          ) : null}
        </div>
      ))}

      {editable && day.state === 'yours' ? (
        <form action={letPlanChooseDayAction}>
          <input type="hidden" name="trip_id" value={tripId} />
          <input type="hidden" name="day_id" value={day.dayId} />
          <input type="hidden" name="back" value="parks" />
          <button type="submit" className={quiet}>
            Let the plan choose this day
          </button>
        </form>
      ) : null}

      {editable && day.state !== 'locked' && day.state !== 'off' ? (
        <details className="mt-2">
          <summary className="flex min-h-11 cursor-pointer items-center text-sm text-[var(--color-accent)]">I booked Lightning Lane for this day</summary>
          <form action={bookedLightningLaneAction} className="mt-2 space-y-2">
            <input type="hidden" name="trip_id" value={tripId} />
            <input type="hidden" name="day_id" value={day.dayId} />
            <input type="hidden" name="date" value={day.date} />
            <input type="hidden" name="name" value={passName} />
            <input type="hidden" name="party" value={party} />
            <div className="grid grid-cols-2 gap-2">
              <label className={`block ${fine}`}>
                Which park
                <select name="park" defaultValue={day.park === null ? '' : day.park} required className={input}>
                  <option value="" disabled>
                    Pick a park
                  </option>
                  {day.parks.map((p) => (
                    <option key={p.park} value={p.park}>
                      {PARK_LABELS[p.park]}
                    </option>
                  ))}
                </select>
              </label>
              <label className={`block ${fine}`}>
                Confirmation (optional)
                <input name="confirmation" className={input} />
              </label>
            </div>
            <button type="submit" className={`${smallButton} min-h-11`}>
              Hold this day at that park
            </button>
          </form>
        </details>
      ) : null}
    </Card>
  )
}

export default async function SettleParksPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ error?: string; saved?: string }> }) {
  const { id } = await params
  const { error, saved } = await searchParams
  const { engine } = await requireEngine()
  const view = await engine.reading((e) => e.parkSettleView(id))
  if (!view) notFound()
  const { trip, plan, priorities, status, window, gaps } = view
  const today = engine.today()
  const editable = !trip.retiredAt
  const days = view.comparison.filter((d) => d.date >= today)
  const changes = plan.assignments.filter((a) => a.changes).length
  const passName = window ? LIGHTNING_LANE_PASS_NAMES[window.pass] : 'Lightning Lane'

  return (
    <>
      <PageHeader title="What are you doing each day?" subtitle={`${trip.name} · ${humanDate(trip.startDate)} to ${humanDate(trip.endDate)}`} />
      <p className="-mt-4 mb-4 text-sm">
        <Link href={`/trips/${trip.id}`} className="text-[var(--color-accent)] underline underline-offset-4">
          The whole trip
        </Link>
        {' · '}
        <Link href={`/trips/${trip.id}/dining`} className="text-[var(--color-accent)] underline underline-offset-4">
          Where to eat each day
        </Link>
      </p>
      {!trip.lockedOn && editable ? (
        <p className="mb-4 text-sm">
          These dates aren&apos;t locked in yet, so your hotels aren&apos;t counted.{' '}
          <Link href={`/trips/${trip.id}/lock`} className="text-[var(--color-accent)] underline underline-offset-4">
            Lock them in
          </Link>
        </p>
      ) : null}

      {error ? <Problem className="mb-4">{error}</Problem> : saved ? <p className="mb-4 rounded-xl bg-[var(--color-ahead-soft)] p-3 text-sm text-[var(--color-ahead)]">Saved.</p> : null}

      <Card className={`mb-4 ${status.settled ? 'bg-[var(--color-ahead-soft)]' : status.parkDays > 0 && window ? 'bg-[var(--color-caution-soft)]' : ''}`}>
        <h2 className="text-lg font-semibold">{status.headline}</h2>
        <p className="mt-1 text-sm">{status.bookingLine}</p>
        {status.mustDoWithoutADay.length > 0 ? <p className="mt-1 text-sm font-medium text-[var(--color-behind)]">{mustDoSentence(status.mustDoWithoutADay)}</p> : null}
        <p className={`mt-1 ${fine}`}>
          {window
            ? window.countedFrom === 'disney_check_in'
              ? `${window.daysBefore} days before you check in to your Disney hotel. It opens for the whole stay at once; a park day before that check-in opens ${LIGHTNING_LANE_OTHER_DAYS} days ahead of itself.`
              : window.countedFrom === 'check_in'
              ? `${window.daysBefore} days before check-in, taken as the trip's first day. If you check in later, it opens later.`
              : `${window.daysBefore} days before your first park day, for a stay outside a Disney resort.`
            : null}{' '}
          {window ? null : (
            <Link href={`/trips/${trip.id}#how`} className="text-[var(--color-accent)] underline underline-offset-4">
              Choose a pass under How
            </Link>
          )}
        </p>
      </Card>

      {gaps.length > 0 ? (
        <Card className="mb-4 border-[var(--color-caution)]">
          <h2 className="font-semibold">What this plan is missing</h2>
          <ul className="mt-1 list-disc space-y-1 pl-5 text-sm">
            {gaps.map((g) => (
              <li key={g}>{g}</li>
            ))}
          </ul>
          <p className="mt-2 text-sm">
            <Link href="/trips/data" className="text-[var(--color-accent)] underline underline-offset-4">
              Check Data collection
            </Link>
          </p>
        </Card>
      ) : null}

      <h2 className={sectionTitle}>How many park days, and which matter most</h2>
      <Card>
        <p className={soft}>A must do always gets a day, and gets any second day first. Crowds, weather and hours decide which day. A park you skip is never planned.</p>
        <form action={saveParkPrioritiesAction} className="mt-2">
          <input type="hidden" name="trip_id" value={trip.id} />
          <label className="block text-sm font-medium">
            Days in a Disney park
            <input type="hidden" name="park_days_was" value={parkDaysField(view.parkDays)} />
            <input name="park_days" type="number" inputMode="numeric" min={0} max={view.comparison.length} defaultValue={parkDaysField(view.parkDays)} disabled={!editable} placeholder="every open day" className={`${input} sm:max-w-40`} />
            <span className={`mt-1 block font-normal ${fine}`}>
              {trip.parkDaysWanted === null && view.parkDays !== null ? 'From your usual trip, under Preferences. Set it to the days on your tickets. ' : ''}
              The busiest and wettest days are the ones left for resting.
            </span>
          </label>
          <div className="mt-2 divide-y divide-[var(--color-line)]">
            {(Object.keys(priorities) as (keyof ParkPriorities)[]).filter((park) => !isUniversalPark(park) || view.universal.length > 0).map((park) => (
              <fieldset key={park} disabled={!editable} className="py-2 sm:flex sm:items-center sm:justify-between sm:gap-4">
                <legend className="text-sm font-medium sm:float-left">{PARK_LABELS[park]}</legend>
                <div className="flex flex-wrap gap-x-4">
                  {PARK_PRIORITIES.map((p) => (
                    <label key={p} className="flex min-h-11 items-center gap-2 text-sm">
                      <input type="radio" name={`priority_${park}`} value={p} defaultChecked={priorities[park] === p} className="h-5 w-5" />
                      {PARK_PRIORITY_WORDS[p]}
                    </label>
                  ))}
                </div>
              </fieldset>
            ))}
          </div>
          {editable ? (
            <button type="submit" className={`mt-2 ${smallButton} min-h-11`}>
              Save and plan again
            </button>
          ) : null}
        </form>
      </Card>

      {plan.assignments.length > 0 ? (
        <>
          <h2 className={sectionTitle}>The plan</h2>
          <Card>
            <ul className="divide-y divide-[var(--color-line)] text-sm">
              {plan.assignments.map((a) => (
                <li key={a.dayId} className="flex gap-4 py-2 first:pt-0">
                  <span className="w-20 shrink-0 text-[var(--color-ink-soft)]">{dayName(a.date)}</span>
                  <span className="min-w-0">
                    <span className="font-medium">{PARK_LABELS[a.park]}</span>
                    <span className={`block ${fine}`}>{a.reasons.join(', ')}</span>
                  </span>
                </li>
              ))}
            </ul>
            {!editable ? null : changes > 0 ? (
              <form action={applyParkDayPlanAction} className="mt-2">
                <input type="hidden" name="trip_id" value={trip.id} />
                <input type="hidden" name="back" value="parks" />
                {plan.assignments.map((a) => (
                  <input key={a.dayId} type="hidden" name="assignment" value={`${a.dayId}:${a.park}`} />
                ))}
                <button type="submit" className={`${primaryButton} min-h-11`}>
                  Use this plan
                </button>
                <p className={`mt-1 ${fine}`}>
                  Sets {changes} {changes === 1 ? 'day' : 'days'}. You can still change any day until its Lightning Lane is booked.
                </p>
              </form>
            ) : (
              <p className={`mt-2 ${fine}`}>Your days already match this plan.</p>
            )}
          </Card>
        </>
      ) : null}

      <h2 id="days" className={sectionTitle}>
        Day by day
      </h2>
      {days.length === 0 ? (
        <Card>
          <p className={soft}>No days still to come.</p>
        </Card>
      ) : (
        <div data-wide="" className="grid grid-cols-1 items-start gap-4 md:grid-cols-2 2xl:grid-cols-3">
          {days.map((d) => (
            <DayCompared
              key={d.dayId}
              day={d}
              tripId={trip.id}
              priorities={priorities}
              reservations={view.reservations.filter((r) => r.date === d.date)}
              passName={passName}
              party={headCount(trip.travelers).guests}
              editable={editable}
              stay={stayOnNight(view.stays, d.date)}
              universal={universalOn(view.universal, d.date)}
            />
          ))}
        </div>
      )}
      <p className={`mt-4 ${fine}`}>
        Crowds, park by park:{' '}
        <a href={QUEUE_TIMES_ATTRIBUTION.url} target="_blank" rel="noreferrer" className="underline underline-offset-4">
          {QUEUE_TIMES_ATTRIBUTION.text}
        </a>
      </p>
    </>
  )
}
