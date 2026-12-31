/**
 * Settle your parks: which park on which day, decided before Lightning Lane
 * booking opens, because a Lightning Lane ties the family to that park that
 * day. How much each park matters is asked here; the plan, what every other
 * park would cost, when booking opens and what data is missing are the
 * derivation module's, through engine.parkSettleView(). This screen renders.
 */

import Link from 'next/link'
import { notFound } from 'next/navigation'
import { StayForm, StayPut } from '@/components/stay-put'
import { Card, humanDate, PageHeader, Problem } from '@/components/ui'
import {
  adviceOn,
  headCount,
  isUniversalPark,
  LIGHTNING_LANE_OTHER_DAYS,
  mustDoSentence,
  PARK_LABELS,
  PARK_PRIORITIES,
  PARK_PRIORITY_WORDS,
  parkDaysField,
  QUEUE_TIMES_ATTRIBUTION,
  stayOnNight,
  type ParkDayPlan,
  type DataAlarm,
  type ParkPriorities,
  type TripHopper,
} from '@/domain'
import { applyParkDayPlanHereAction, saveParkPrioritiesAction, setTripParkHopperAction } from '@/server/actions'
import { requireEngine } from '@/server/session'
import { input, primaryButton, sectionTitle, smallButton } from '../../shared'
import { DayCard, HopLine } from './day-card'
import { DayControls, DaySign, SwapLine } from './day-controls'
import { dayName } from './day-name'

export const dynamic = 'force-dynamic'

const soft = 'text-sm text-[var(--color-ink-soft)]'
const fine = 'text-xs text-[var(--color-ink-soft)]'

/** Sets every open day to what Ballast proposes, given the picks. */
function UsePlan({ tripId, plan, editable, label }: { tripId: string; plan: ParkDayPlan; editable: boolean; label: string }) {
  if (!editable) return null
  const changes = plan.assignments.filter((a) => a.changes).length
  if (changes === 0) return <p className={`mt-2 ${fine}`}>Your days already match this.</p>
  return (
    <StayForm action={applyParkDayPlanHereAction} className="mt-3">
      <input type="hidden" name="trip_id" value={tripId} />
      {plan.assignments.map((a) => (
        <input key={a.dayId} type="hidden" name="assignment" value={`${a.dayId}:${a.park}`} />
      ))}
      <button type="submit" className={`${primaryButton} min-h-11`}>
        {label}
      </button>
      <p className={`mt-1 ${fine}`}>
        Sets {changes} {changes === 1 ? 'day' : 'days'}. You can still change any day until its Lightning Lane is booked. Park hops are added day by day, below.
      </p>
    </StayForm>
  )
}

/** The page's data is too old to plan from: large past a week, solid red past a month or when it never came. */
function OldData({ alarm }: { alarm: DataAlarm }) {
  const loud = alarm.level === 'loud'
  return (
    <div
      role="alert"
      className={`mb-4 flex items-start gap-3 rounded-xl p-4 sm:p-5 ${loud ? 'bg-[var(--color-alarm)] text-white' : 'border-2 border-[var(--color-caution)] bg-[var(--color-caution-soft)]'}`}
    >
      <svg aria-hidden="true" viewBox="0 0 24 24" className={`shrink-0 ${loud ? 'h-10 w-10' : 'h-8 w-8 text-[var(--color-caution)]'}`} fill="currentColor">
        <path fillRule="evenodd" d="M12 2.5a1.6 1.6 0 0 1 1.4.8l9 15.8a1.6 1.6 0 0 1-1.4 2.4H3a1.6 1.6 0 0 1-1.4-2.4l9-15.8a1.6 1.6 0 0 1 1.4-.8Zm0 5.7a1.2 1.2 0 0 0-1.2 1.2v4.4a1.2 1.2 0 1 0 2.4 0V9.4A1.2 1.2 0 0 0 12 8.2Zm0 7.7a1.35 1.35 0 1 0 0 2.7 1.35 1.35 0 0 0 0-2.7Z" />
      </svg>
      <div className="min-w-0">
        <h2 className={`font-bold ${loud ? 'text-2xl' : 'text-xl'}`}>{alarm.headline}</h2>
        <ul className={`mt-2 space-y-1 ${loud ? 'text-lg' : 'text-base'}`}>
          {alarm.lines.map((l) => (
            <li key={l.feed}>
              <span className="font-semibold">{l.feed}:</span> {l.words}
            </li>
          ))}
        </ul>
        <Link href="/trips/data" className="mt-2 inline-flex min-h-11 items-center font-semibold underline underline-offset-4">
          Read it again on Data collection
        </Link>
      </div>
    </div>
  )
}

/** Asked where the days are picked, for this trip alone. */
function ParkHopper({ tripId, hopper, editable }: { tripId: string; hopper: TripHopper; editable: boolean }) {
  const has = hopper.who !== 'nobody'
  const whose = hopper.who === 'some' ? ` for ${hopper.names.join(' and ')} only` : ''
  return (
    <Card className="mb-4">
      <div id="park-hopper" className="flex scroll-mt-4 flex-wrap items-center justify-between gap-x-6 gap-y-3">
        <div className="min-w-0 grow basis-64">
          <h3 className="font-semibold">{has ? `You have Park Hopper${whose}` : 'Do you have Park Hopper?'}</h3>
          <p className={soft}>
            {has ? 'A day can have more than one Disney park. Pick the first one, then tap “+ Add” beside the next.' : 'With it, a day can have more than one Disney park.'}
            {hopper.said ? '' : has ? " That's what you usually buy." : " Say yes and I'll suggest a park to hop to each day."}
          </p>
        </div>
        {editable ? (
          <StayForm action={setTripParkHopperAction} className="flex gap-2">
            <input type="hidden" name="trip_id" value={tripId} />
            {(['yes', 'no'] as const).map((answer) => {
              const on = answer === 'yes' ? has : !has && hopper.said
              return (
                <button key={answer} type="submit" name="park_hopper" value={answer} aria-pressed={on} aria-label={answer === 'yes' ? 'Yes, this trip has Park Hopper' : 'No Park Hopper on this trip'} className={`${smallButton} min-h-11 min-w-16 ${on ? 'border-[var(--color-accent)] bg-[var(--color-accent-soft)] font-semibold' : ''}`}>
                  {answer === 'yes' ? 'Yes' : 'No'}
                </button>
              )
            })}
          </StayForm>
        ) : null}
      </div>
    </Card>
  )
}

export default async function SettleParksPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ error?: string; saved?: string }> }) {
  const { id } = await params
  const { error, saved } = await searchParams
  const { engine } = await requireEngine()
  const view = await engine.reading((e) => e.parkSettleView(id))
  if (!view) notFound()
  const { trip, plan, advice, priorities, status, window, gaps, alarm } = view
  const today = engine.today()
  const editable = !trip.retiredAt
  const days = view.comparison.filter((d) => d.date >= today)

  return (
    <StayPut>
      {alarm ? <OldData alarm={alarm} /> : null}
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
          {/* A plain link: only a full load opens the fold the ways sit in once the trip is booked. */}
          {window || status.booked > 0 ? null : (
            <a href={`/trips/${trip.id}#ways`} className="text-[var(--color-accent)] underline underline-offset-4">
              Choose a pass
            </a>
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
        <StayForm action={saveParkPrioritiesAction} className="mt-2">
          <input type="hidden" name="trip_id" value={trip.id} />
          <label id="park-days" className="block scroll-mt-4 text-sm font-medium">
            Days in a Disney park
            <input type="hidden" name="park_days_was" value={parkDaysField(view.parkDays)} />
            <input name="park_days" type="number" inputMode="numeric" min={0} max={view.comparison.length} defaultValue={parkDaysField(view.parkDays)} disabled={!editable} placeholder="every open day" className={`${input} sm:max-w-40`} />
            <span className={`mt-1 block font-normal ${fine}`}>
              {trip.parkDaysWanted === null && view.parkDays !== null ? 'From your usual trip, under Preferences. Set it to the days on your tickets. ' : ''}
              The busiest and wettest days are the ones left for resting.
            </span>
          </label>
          <div className="mt-2 divide-y divide-[var(--color-line)]">
            {(Object.keys(priorities) as (keyof ParkPriorities)[]).filter((park) => !isUniversalPark(park) || view.universal).map((park) => (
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
        </StayForm>
      </Card>

      {advice.onMyOwn.length > 0 ? (
        <>
          <h2 id="my-plan" className={`scroll-mt-4 ${sectionTitle}`}>If I was planning this trip</h2>
          <Card>
            <p className="font-medium">Here&apos;s what I&apos;d do.</p>
            <p className={fine}>The whole trip on my own, before any of your picks. It stays put while you pick.</p>
            <ul className="mt-2 divide-y divide-[var(--color-line)] text-sm">
              {advice.onMyOwn.map((a) => (
                <li key={a.dayId} className="grid grid-cols-[1.5rem_minmax(0,1fr)_auto] gap-x-3 gap-y-1 py-2 sm:grid-cols-[1.5rem_5rem_minmax(0,1fr)_auto]">
                  <DaySign day={a} />
                  <div className="col-start-2 sm:contents">
                    <span className="block text-[var(--color-ink-soft)] sm:col-start-2">{dayName(a.date)}</span>
                    <span className="block sm:col-start-3">
                      <span className="font-medium">{PARK_LABELS[a.park]}</span>
                      {a.yours && a.sign !== 'same' ? <span className="mt-1 block w-fit rounded-lg bg-[var(--color-accent-soft)] px-2 py-1 text-xs font-medium">You: {a.yours}</span> : null}
                    </span>
                  </div>
                  {a.yours && a.date >= today ? (
                    <div className="col-start-3 row-start-1 sm:col-start-4 sm:row-span-2">
                      <DayControls tripId={trip.id} day={a} held={a.held} editable={editable} />
                    </div>
                  ) : null}
                  <div className="col-span-2 col-start-2 sm:col-span-1 sm:col-start-3">
                    <span className={`block ${fine}`}>{a.reasons.join(', ')}</span>
                    {a.hop ? (
                      <span className="mt-1 block text-xs">
                        <HopLine hop={a.hop} />
                      </span>
                    ) : null}
                  </div>
                </li>
              ))}
            </ul>
            {advice.picked === 0 ? <UsePlan tripId={trip.id} plan={plan} editable={editable} label="Do all of this" /> : null}
          </Card>
        </>
      ) : null}

      {advice.picked > 0 && (plan.assignments.length > 0 || advice.swapsCompared) ? (
        <>
          <h2 id="around-your-picks" className={`scroll-mt-4 ${sectionTitle}`}>Around your picks</h2>
          {advice.swaps.map((s) => (
            <Card key={s.days[0].dayId} className="mb-4 border-dashed border-[var(--color-ahead)]">
              <SwapLine tripId={trip.id} swap={s} editable={editable} />
            </Card>
          ))}
          {advice.swapsCompared && advice.swaps.length === 0 ? <p className={`mb-4 ${soft}`}>No two of your unlocked days are better swapped.</p> : null}
          {plan.assignments.length > 0 ? (
          <Card>
            <p className="font-medium">
              You&apos;ve picked {advice.picked} {advice.picked === 1 ? 'day' : 'days'}. Given that, here&apos;s what I&apos;d do with the {plan.assignments.length === 1 ? 'one' : plan.assignments.length} still open.
            </p>
            <ul className="mt-2 flex flex-wrap gap-2 text-sm">
              {plan.assignments.map((a) => (
                <li key={a.dayId} className="rounded-lg border border-dashed border-[var(--color-ahead)] px-2 py-1">
                  <a href={`#day-${a.dayId}`}>
                    <span className="text-[var(--color-ink-soft)]">{dayName(a.date)}</span> {PARK_LABELS[a.park]}
                  </a>
                </li>
              ))}
            </ul>
            <UsePlan tripId={trip.id} plan={plan} editable={editable} label="Do this with the rest" />
          </Card>
          ) : null}
        </>
      ) : null}

      <h2 id="days" className={sectionTitle}>
        Day by day
      </h2>
      <ParkHopper tripId={trip.id} hopper={advice.hopper} editable={editable} />
      {days.length === 0 ? (
        <Card>
          <p className={soft}>No days still to come.</p>
        </Card>
      ) : (
        <div data-wide="" className="grid grid-cols-1 items-start gap-4 md:grid-cols-2 2xl:grid-cols-3">
          {days.map((d) => (
            <DayCard
              key={d.dayId}
              day={d}
              tripId={trip.id}
              priorities={priorities}
              reservations={view.reservations.filter((r) => r.date === d.date)}
              pass={window ? window.pass : 'multi_pass'}
              party={headCount(trip.travelers).guests}
              editable={editable}
              stay={stayOnNight(view.stays, d.date)}
              toUniversal={view.universal}
              advice={adviceOn(advice, d.dayId)}
              hopper={advice.hopper}
              picked={advice.picked}
              laneFigures={view.lightningLanes}
            />
          ))}
        </div>
      )}
      {view.lightningLanes.problems.length > 0 ? <p className={`mt-4 ${fine}`}>Some Lightning Lane figures are missing. {view.lightningLanes.problems.join(' ')}</p> : null}
      <p className={`mt-4 ${fine}`}>
        Crowds, park by park:{' '}
        <a href={QUEUE_TIMES_ATTRIBUTION.url} target="_blank" rel="noreferrer" className="underline underline-offset-4">
          {QUEUE_TIMES_ATTRIBUTION.text}
        </a>
      </p>
    </StayPut>
  )
}
