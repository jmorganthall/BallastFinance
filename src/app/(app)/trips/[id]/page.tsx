/**
 * One trip (PRD §16, D22): planned here, not only priced. What it leads with
 * follows the trip (tripStep): when to go, how and for how much while that is
 * open; what each day is for once they are going; where to be next once the
 * days are set. The comparisons stay, folded, at the bottom of a booked trip. "Add to Plans" hands one way to the
 * reservation engine through the intake contract; after that the money is
 * read-only and the plan is the truth, while the days, reservations and
 * to-dos go on being planned.
 *
 * Every figure is the derivation module's, through engine.tripView() and
 * engine.tripPlanView(). This screen renders. Each section is a card that
 * folds up with its headline still showing, so a phone reads top to bottom.
 */

import Link from 'next/link'
import { notFound } from 'next/navigation'
import { Fragment, type ReactNode } from 'react'
import { requireEngine } from '@/server/session'
import { Card, Hint, humanDate, Money, PageHeader, Pill, Problem } from '@/components/ui'
import {
  addReservationAction,
  addTaskAction,
  addTripLineAction,
  addVariantAction,
  applyParkDayPlanAction,
  checkCrowdsAction,
  checkDriveAction,
  checkDvcListingsAction,
  checkGasPriceAction,
  discardCrowdPullAction,
  discardDvcPullAction,
  keepCrowdPullAction,
  keepDvcPullAction,
  letPlanChooseDayAction,
  rebuildTimelineAction,
  refreshParkDataAction,
  removeReservationAction,
  removeTaskAction,
  removeTripLineAction,
  removeVariantAction,
  retireTripAction,
  sendToPlansAction,
  toggleTaskAction,
  typeCrowdLevelAction,
  unlockTripAction,
  updateReservationAction,
  updateTaskAction,
  updateTripAction,
  updateTripDayAction,
  updateTripLineAction,
  updateVariantAction,
  useDatesAction,
  useDriveAction,
  useGasPriceAction,
  useWeekAction,
} from '@/server/actions'
import {
  BUSYNESS_SOURCE_WORDS,
  busynessStep,
  CATEGORY_LABELS,
  CROWD_SOURCES,
  CROWD_STALE_AFTER_DAYS,
  crowdFreshness,
  crowdPullSummary,
  crowdWord,
  describeSource,
  dollarsForInput,
  DVC_LISTING_SOURCES,
  type DvcListing,
  formatCents,
  headCount,
  homeIsLocated,
  lineTotalCents,
  PARK_LABELS,
  referenceFreshness,
  RESERVATION_KIND_LABELS,
  RESERVATION_KINDS,
  reservationCostCents,
  shortDate,
  TASK_KIND_LABELS,
  TASK_KINDS,
  taskBucket,
  THEME_PARKS,
  laidOutParkDays,
  lockedPark,
  dayParksWords,
  SETTLE_PARKS_KEY,
  taskHref,
  TRIP_LINE_CATEGORIES,
  TRIP_PARKS,
  tripNights,
  weekdayName,
  tripStayWords,
  nightsWithoutAStay,
  settledDays,
  tripNext,
  itinerary,
  tasksStillMeant,
  mapHref,
  placeOnMap,
  shortPassName,
  type ItineraryDay,
  type NextDay,
  type TripNext,
  type TripStep,
  isUniversalPark,
  type TripStay,
  type Trip,
  addDays,
  type Busyness,
  type DayView,
  type ParkDayAssignment,
  type ParkDayPlan,
  type ReserveAccount,
  type TripLine,
  type TripLineCategory,
  type TripReservation,
  type TripTask,
  type VariantChoices,
  weightsSentence,
  tripCarFormValues,
  tripCarSentence,
  peopleToPick,
} from '@/domain'
import { TravelerFields } from '../traveler-fields'
import { CarFields } from '../car-fields'
import { clockWords, ParkCalendar, WeatherWords } from '../park-calendar'

export const dynamic = 'force-dynamic'

const input =
  'mt-1 w-full rounded-lg border border-[var(--color-line)] bg-[var(--color-surface)] px-3 py-2 text-base text-[var(--color-ink)]'
const primaryButton = 'w-full rounded-lg bg-[var(--color-accent)] px-4 py-2 text-sm font-medium text-[var(--color-on-fill)] disabled:cursor-not-allowed disabled:opacity-40'
const secondaryButton = 'w-full rounded-lg border border-[var(--color-line)] px-4 py-2 text-sm font-medium disabled:cursor-not-allowed disabled:opacity-40'
const smallButton = 'rounded-lg border border-[var(--color-line)] px-3 py-2 text-sm font-medium disabled:cursor-not-allowed disabled:opacity-40'
const quietButton = 'text-sm text-[var(--color-behind)] underline underline-offset-4'
const subTitle = 'text-xs font-semibold uppercase tracking-wide text-[var(--color-ink-soft)]'

const CHOICE_WORDS = {
  travel: { drive: 'Drive', fly: 'Fly' },
  lodging: { disney_resort: 'Disney resort', dvc_rental: 'DVC rental', rental: 'House or condo rental' },
  lightningLane: { none: 'No Lightning Lane', multi_pass: 'Multi Pass', premier: 'Premier Pass' },
  dining: { plan: 'Dining plan', out_of_pocket: 'Food out of pocket' },
} as const

type Part = 'when' | 'how' | 'money' | 'to-do' | 'days' | 'reservations'

/** What the page shows below the top, in order, at each step. Once they are going the priced ways sit inside Money, not in a How of their own. */
const PARTS: Record<TripStep, readonly Part[]> = {
  choosing: ['when', 'how', 'money', 'to-do', 'days', 'reservations'],
  planning: ['days', 'reservations', 'to-do', 'money', 'when'],
  ready: ['reservations', 'to-do', 'days', 'money', 'when'],
  on: ['reservations', 'to-do', 'days', 'money', 'when'],
  over: ['reservations', 'to-do', 'days', 'money', 'when'],
}

/** Folded until somebody opens it: the comparisons once they are going, and the planning once it is done. */
const FOLDED: Record<TripStep, readonly Part[]> = {
  choosing: [],
  planning: ['when'],
  ready: ['when', 'money', 'days'],
  on: ['when', 'money', 'days'],
  over: ['when', 'money', 'days', 'to-do'],
}

const hoursAndMinutes = (minutes: number) => `${Math.floor(minutes / 60)} h ${minutes % 60} min`

/** Where a crowd level came from, in a word or two. */
function crowdSourceName(source: string): string {
  if (source === 'typed') return 'typed'
  return CROWD_SOURCES.find((s) => s.key === source)?.label ?? source
}

/** Which broker a listing came from; one kept before the AI reader was removed says so. */
function listingSourceName(source: string): string {
  if (source.startsWith('read:')) return 'read from the broker page'
  return DVC_LISTING_SOURCES.find((s) => s.key === source)?.label ?? source
}

/** A listing, as a dated fact: resort, room, dates, points and price, and when a broker had it. */
function ListingRow({ listing }: { listing: Omit<DvcListing, 'source' | 'sourceUrl' | 'seenOn'> & Partial<Pick<DvcListing, 'source' | 'seenOn'>> }) {
  return (
    <li className="py-1.5 text-sm">
      <span className="flex items-baseline justify-between gap-4">
        <span className="min-w-0">
          {listing.resort}, {listing.room}
        </span>
        <span className="shrink-0 font-medium">{listing.priceCents === null ? 'price not shown' : <Money cents={listing.priceCents} />}</span>
      </span>
      <span className="block text-xs text-[var(--color-ink-soft)]">
        {shortDate(listing.checkIn)}, {listing.nights} {listing.nights === 1 ? 'night' : 'nights'}
        {listing.points !== null ? ` · ${listing.points} points` : ''}
        {listing.seenOn && listing.source ? ` · what a broker had on ${humanDate(listing.seenOn)} (${listingSourceName(listing.source)})` : ''}
      </span>
    </li>
  )
}

export default async function TripPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>
  searchParams: Promise<{ error?: string; saved?: string; drive?: string; gas?: string; crowds?: string; dvc?: string; month?: string; day?: string; refreshed?: string }>
}) {
  const { id } = await params
  const { error, saved, drive: pendingDrive, gas: pendingGas, month: monthParam, day: dayParam, refreshed } = await searchParams
  const { engine } = await requireEngine()
  // Three reads that do not wait on each other; the calendar below needs the trip's dates, so it comes after.
  const [view, planView, accounts, people] = await Promise.all([engine.tripView(id), engine.tripPlanView(id), engine.reserveAccountsForViewer(), engine.people()])
  if (!view || !planView) notFound()
  const plan = planView
  const today = engine.today()
  const { trip } = view
  const heads = headCount(trip.travelers)
  const nights = tripNights(trip)
  const editable = !trip.packageId && !trip.retiredAt
  // Locked in, the dates move only from the lock-in page.
  const datesOpen = editable && !trip.lockedOn
  const planning = !trip.retiredAt
  const chosen = view.variants.find((v) => v.id === trip.chosenVariantId) ?? null
  const followed = plan.variant

  const hours = await engine.parkHours({ from: trip.startDate, to: trip.endDate }, trip.destination)
  const next = tripNext({ trip, dayViews: plan.dayViews, reservations: plan.reservations, stays: plan.stays, hours, now: new Date() })
  // A trip put away is read as it was, comparisons and all.
  const step: TripStep = trip.retiredAt ? 'choosing' : next.step
  const going = step !== 'choosing'
  const folded = (part: Part) => FOLDED[step].includes(part)
  const tasks = tasksStillMeant(plan.tasks, plan.dayViews)

  // A looked-up figure waits in the URL until the person accepts it; anything that does not read as one is ignored.
  const driveParts = pendingDrive?.split(':').map(Number) ?? []
  const gasParts = pendingGas?.split(':') ?? []
  const pending = {
    drive: driveParts.length === 2 && driveParts.every((n) => Number.isInteger(n) && n > 0) ? (driveParts as [number, number]) : null,
    gas:
      gasParts.length === 2 && Number.isInteger(Number(gasParts[0])) && Number(gasParts[0]) > 0 && /^\d{4}-\d{2}-\d{2}$/.test(gasParts[1]!)
        ? { centsPerGallon: Number(gasParts[0]), observationDate: gasParts[1]! }
        : null,
  }

  const openTasks = tasks.filter((t) => !t.doneOn)
  const buckets = {
    overdue: tasks.filter((t) => taskBucket(t, today) === 'overdue'),
    this_month: tasks.filter((t) => taskBucket(t, today) === 'this_month'),
    later: tasks.filter((t) => taskBucket(t, today) === 'later'),
    done: tasks.filter((t) => taskBucket(t, today) === 'done'),
  }
  const currentWeek = plan.weeks.find((w) => w.current)
  const lineName = (lineId: string | null) => (lineId ? followed?.lines.find((l) => l.id === lineId)?.label ?? null : null)
  // The park days the trip's days lay out, a park picked or not yet (D70, proposed).
  const parkDays = laidOutParkDays(plan.dayViews.flatMap((d) => (d.day ? [d.day] : [])))
  const withConfirmation = plan.reservations.filter((r) => r.confirmation).length
  const followedPrice = followed ? (view.variants.find((v) => v.id === followed.id)?.price.totalCents ?? null) : null

  // The calendar (D29): the month in the URL, else the trip's own; the tapped day in the URL too.
  const month = monthParam && /^\d{4}-(0[1-9]|1[0-2])$/.test(monthParam) ? monthParam : trip.startDate.slice(0, 7)
  const [calendar, year] = await Promise.all([engine.calendarMonth(month, trip.destination), engine.calendarYear(trip.destination)])
  const tappedDay = dayParam && /^\d{4}-\d{2}-\d{2}$/.test(dayParam) ? dayParam : null
  const calendarHref = (m: string, d?: string) => `/trips/${trip.id}?month=${m}${d ? `&day=${d}` : ''}#when`

  // The ways it was priced: the How section while they are choosing, a fold inside Money after.
  const ways = (
    <div id="ways" className="scroll-mt-4">
          {view.variants.length === 0 ? (
            <p className="text-sm text-[var(--color-ink-soft)]">
              None yet. Add one below: drive or fly, where to stay, how many park days. Each gets its own price tag under Money.
            </p>
          ) : (
            <ul className="divide-y divide-[var(--color-line)]">
              {view.variants.map((variant) => {
                const c = variant.choices
                const isChosen = variant.id === trip.chosenVariantId
                return (
                  <li key={variant.id} className="py-3 first:pt-0 last:pb-0">
                    <div className="flex items-start justify-between gap-4">
                      <div>
                        <h3 className="font-semibold">{variant.name}</h3>
                        <p className="mt-0.5 text-xs text-[var(--color-ink-soft)]">
                          {CHOICE_WORDS.travel[c.travel]} · {CHOICE_WORDS.lodging[c.lodging]} · {CHOICE_WORDS.lightningLane[c.lightningLane]} ·{' '}
                          {CHOICE_WORDS.dining[c.dining]} · {c.parkDays} park {c.parkDays === 1 ? 'day' : 'days'}
                          {c.promotion ? ` · ${c.promotion.name}` : ''}
                        </p>
                      </div>
                      <div className="shrink-0 text-right">
                        <Money cents={variant.price.totalCents} className="font-semibold" />
                        {isChosen ? (
                          <div className="mt-1">
                            <Pill tone="ahead">This is the plan</Pill>
                          </div>
                        ) : null}
                      </div>
                    </div>
                    {editable ? (
                      <details className="mt-2">
                        <summary className="cursor-pointer text-xs text-[var(--color-accent)]">Change the choices</summary>
                        <form action={updateVariantAction} className="mt-2 space-y-2">
                          <input type="hidden" name="trip_id" value={trip.id} />
                          <input type="hidden" name="variant_id" value={variant.id} />
                          <ChoiceFields choices={c} name={variant.name} maxParkDays={nights + 1} daysParkDays={parkDays} />
                          <p className="text-xs text-[var(--color-ink-soft)]">
                            The parts are re-listed for the new choices. Figures you typed stay; parts you added stay.
                          </p>
                          <button type="submit" className={secondaryButton}>
                            Save the choices
                          </button>
                        </form>
                        {/* Asked twice: a way taken off cannot be brought back. */}
                        <details className="mt-4">
                          <summary className={quietButton + ' w-fit cursor-pointer list-none [&::-webkit-details-marker]:hidden'}>Take this way off</summary>
                          <form action={removeVariantAction} className="mt-2 rounded-xl bg-[var(--color-behind-soft)] p-3">
                            <input type="hidden" name="trip_id" value={trip.id} />
                            <input type="hidden" name="variant_id" value={variant.id} />
                            <p className="text-sm">
                              {`"${variant.name}" and its parts go, with any figures typed on them, and it cannot be brought back.`}
                            </p>
                            <button type="submit" className={smallButton + ' mt-3'}>
                              Yes, take it off
                            </button>
                          </form>
                        </details>
                      </details>
                    ) : null}
                  </li>
                )
              })}
            </ul>
          )}
          {editable ? (
            <details className="mt-4">
              <summary className="cursor-pointer text-sm font-medium">Another way to do it</summary>
              <form action={addVariantAction} className="mt-2 space-y-2">
                <input type="hidden" name="trip_id" value={trip.id} />
                <ChoiceFields maxParkDays={nights + 1} daysParkDays={parkDays} />
                <button type="submit" className={primaryButton}>
                  Price it
                </button>
              </form>
            </details>
          ) : null}
    </div>
  )

  return (
    <>
      <PageHeader
        title={trip.name}
        subtitle={`${humanDate(trip.startDate)} to ${humanDate(trip.endDate)} · ${nights} ${nights === 1 ? 'night' : 'nights'} · ${heads.everyone} going`}
      />

      <p className="-mt-4 mb-4 text-sm">
        <Link href="/trips/ours" className="text-[var(--color-accent)] underline underline-offset-4">
          All trips
        </Link>
        {' · '}
        <Link href={`/trips/${trip.id}/today`} className="text-[var(--color-accent)] underline underline-offset-4">
          In the park
        </Link>
      </p>

      {error ? (
        <Problem className="mb-4">{error}</Problem>
      ) : saved ? (
        <p className="mb-4 rounded-xl bg-[var(--color-ahead-soft)] p-3 text-sm text-[var(--color-ahead)]">Saved.</p>
      ) : null}

      {/* What the How link opens once they are going: what is next, then what was decided. */}
      <div id={going ? 'how' : undefined} className="scroll-mt-20">
      {planning && going ? <NextUp next={next} trip={trip} openTasks={openTasks} /> : null}
      {planning ? (
        <DecidedCard
          trip={trip}
          step={step}
          stays={plan.stays}
          days={settledDays(plan.days, next.today)}
          itinerary={itinerary(plan.dayViews, next.today)}
          rooms={plan.reservations.filter((r) => r.kind === 'lodging')}
          // Said only when it is known: with several ways and none chosen, the first is a guess.
          travel={followed && (chosen || view.variants.length === 1) ? CHOICE_WORDS.travel[followed.choices.travel] : null}
        />
      ) : null}
      </div>

      <div className="grid items-start gap-x-4 xl:grid-cols-2">
        {trip.packageId ? (
          <Card className="mb-4 bg-[var(--color-ahead-soft)]">
            <h2 className="font-semibold text-[var(--color-ahead)]">This is a plan now</h2>
            <p className="mt-1 text-sm">
              {chosen ? `"${chosen.name}"` : 'One way of doing it'} went to Plans
              {trip.sentOn ? ` on ${humanDate(trip.sentOn)}` : ''}. Money changes are made on the plan from here; the
              days, reservations and to-dos below still go on.
            </p>
            <p className="mt-2 text-sm">
              <Link href={`/packages/${trip.packageId}`} className="font-medium text-[var(--color-accent)] underline underline-offset-4">
                Open the plan
              </Link>
            </p>
          </Card>
        ) : trip.retiredAt ? (
          <Card className="mb-4">
            <p className="text-sm">Put away on {humanDate(trip.retiredAt)}. Nothing here changes any more.</p>
          </Card>
        ) : null}

        {pending.drive && editable ? (
          <Card className="mb-4 bg-[var(--color-accent-soft)]">
            <h2 className="font-semibold">The drive, as the route service sees it</h2>
            <p className="mt-1 text-sm">
              About <strong>{pending.drive[0].toLocaleString('en-US')} miles</strong> and{' '}
              <strong>{hoursAndMinutes(pending.drive[1])}</strong> each way from {trip.home?.label ?? 'home'}. Use it?
              {pending.drive[1] > view.maxDriveMinutes ? ' That is more than a day at the wheel, so a hotel on the way will be added.' : ''}
            </p>
            <form action={useDriveAction} className="mt-4 flex gap-2">
              <input type="hidden" name="trip_id" value={trip.id} />
              <input type="hidden" name="miles" value={pending.drive[0]} />
              <input type="hidden" name="minutes" value={pending.drive[1]} />
              <button type="submit" className={primaryButton}>
                Use this drive
              </button>
              <Link href={`/trips/${trip.id}`} className={secondaryButton + ' text-center'}>
                Not now
              </Link>
            </form>
          </Card>
        ) : null}

        {pending.gas && editable ? (
          <Card className="mb-4 bg-[var(--color-accent-soft)]">
            <h2 className="font-semibold">Gas this week</h2>
            <p className="mt-1 text-sm">
              The US average for regular is <strong><Money cents={pending.gas.centsPerGallon} /></strong> a gallon for the week of{' '}
              {humanDate(pending.gas.observationDate)}. Use it?
            </p>
            <form action={useGasPriceAction} className="mt-4 flex gap-2">
              <input type="hidden" name="trip_id" value={trip.id} />
              <input type="hidden" name="dollars_per_gallon" value={dollarsForInput(pending.gas.centsPerGallon)} />
              <input type="hidden" name="observation_date" value={pending.gas.observationDate} />
              <button type="submit" className={primaryButton}>
                Use this price
              </button>
              <Link href={`/trips/${trip.id}`} className={secondaryButton + ' text-center'}>
                Not now
              </Link>
            </form>
          </Card>
        ) : null}

        {plan.pendingPull && planning ? (
          <Card className="mb-4 bg-[var(--color-accent-soft)]">
            <h2 className="font-semibold">How busy, as {plan.pendingPull.label} sees it</h2>
            <p className="mt-1 text-sm">
              {plan.pendingPull.levels.length} park-days read for {plan.pendingPull.months.join(', ')}, fetched{' '}
              {humanDate(plan.pendingPull.fetchedOn)}. Keep them? A level you typed yourself is always shown over these.
            </p>
            <ul className="mt-2 text-xs text-[var(--color-ink-soft)]">
              {crowdPullSummary(plan.pendingPull.levels).map((s) => (
                <li key={s.park}>
                  {s.label}: {s.days} days, {shortDate(s.from)} to {shortDate(s.to)}, how busy {s.lowest} to {s.highest}
                </li>
              ))}
              {plan.pendingPull.notes.map((n) => (
                <li key={n}>{n}</li>
              ))}
            </ul>
            <div className="mt-4 flex gap-2">
              <form action={keepCrowdPullAction} className="flex-1">
                <input type="hidden" name="trip_id" value={trip.id} />
                <button type="submit" className={secondaryButton}>
                  Keep these
                </button>
              </form>
              <form action={discardCrowdPullAction} className="flex-1">
                <input type="hidden" name="trip_id" value={trip.id} />
                <button type="submit" className={secondaryButton}>
                  Not now
                </button>
              </form>
            </div>
          </Card>
        ) : null}

        {plan.pendingDvcPull && planning ? (
          <Card className="mb-4 bg-[var(--color-accent-soft)]">
            <h2 className="font-semibold">What {plan.pendingDvcPull.label} had on {humanDate(plan.pendingDvcPull.seenOn)}</h2>
            <p className="mt-1 text-sm">
              {plan.pendingDvcPull.listings.length} {plan.pendingDvcPull.listings.length === 1 ? 'room' : 'rooms'} with a check-in from{' '}
              {shortDate(plan.pendingDvcPull.from)} to {shortDate(plan.pendingDvcPull.to)}. Keep them as a note beside where you stay? The
              lodging figure in the price tag stays what you typed.
            </p>
            <ul className="mt-2 max-h-64 divide-y divide-[var(--color-line)] overflow-y-auto">
              {plan.pendingDvcPull.listings.map((l) => (
                <ListingRow key={`${l.resort}|${l.room}|${l.checkIn}|${l.nights}`} listing={l} />
              ))}
            </ul>
            <ul className="mt-2 text-xs text-[var(--color-ink-soft)]">
              {plan.pendingDvcPull.notes.map((n) => (
                <li key={n}>{n}</li>
              ))}
            </ul>
            <div className="mt-4 flex gap-2">
              <form action={keepDvcPullAction} className="flex-1">
                <input type="hidden" name="trip_id" value={trip.id} />
                <button type="submit" className={secondaryButton}>
                  Keep these
                </button>
              </form>
              <form action={discardDvcPullAction} className="flex-1">
                <input type="hidden" name="trip_id" value={trip.id} />
                <button type="submit" className={secondaryButton}>
                  Not now
                </button>
              </form>
            </div>
          </Card>
        ) : null}

        <Card className="mb-4">
          <p className="text-sm">
            <strong>{trip.travelers.map((t) => t.name).join(', ')}</strong>
            {heads.children > 0 || heads.infants > 0 ? (
              <span className="text-[var(--color-ink-soft)]">
                {' '}
                — {heads.adults} {heads.adults === 1 ? 'adult' : 'adults'}
                {heads.children > 0 ? `, ${heads.children} ${heads.children === 1 ? 'child' : 'children'}` : ''}
                {heads.infants > 0 ? `, ${heads.infants} under 3` : ''}
              </span>
            ) : null}
          </p>
          <p className="mt-1 text-xs text-[var(--color-ink-soft)]">
            {tripCarSentence(trip.car, view.fuelEconomy)}{' '}
            {view.vehicle ? (
              <Link href={`/vehicles#vehicle-${view.vehicle.id}`} className="text-[var(--color-accent)] underline underline-offset-4">
                See the car
              </Link>
            ) : editable ? (
              <Link href={`/vehicles?trip=${trip.id}`} className="text-[var(--color-accent)] underline underline-offset-4">
                Pick its car
              </Link>
            ) : null}{' '}
            {trip.home
              ? homeIsLocated(trip.home)
                ? `Home: ${trip.home.label}.`
                : `Home: ${trip.home.label}, not found on the map yet, so the drive cannot be looked up.`
              : 'No home set, so the drive cannot be looked up.'}
          </p>
          {editable ? (
            <details className="mt-4">
              <summary className="cursor-pointer text-sm font-medium">Change the trip</summary>
              <form action={updateTripAction} className="mt-4 space-y-4">
                <input type="hidden" name="trip_id" value={trip.id} />
                <label className="block text-sm font-medium">
                  What to call it
                  <input name="name" required defaultValue={trip.name} className={input} />
                </label>
                {datesOpen ? (
                  <div className="grid grid-cols-2 gap-4">
                    <label className="block text-sm font-medium">
                      First day
                      <input name="start_date" type="date" required defaultValue={trip.startDate} className={input} />
                    </label>
                    <label className="block text-sm font-medium">
                      Last day
                      <input name="end_date" type="date" required defaultValue={trip.endDate} className={input} />
                    </label>
                  </div>
                ) : (
                  <>
                    <input type="hidden" name="start_date" value={trip.startDate} />
                    <input type="hidden" name="end_date" value={trip.endDate} />
                  </>
                )}
                <TravelerFields initial={trip.travelers} people={peopleToPick(people)} />
                <CarFields options={view.carOptions} {...tripCarFormValues(trip.car)} />
                <p className="text-xs text-[var(--color-ink-soft)]">
                  Changing who is going or the dates re-counts every part. Figures you typed stay as you typed them; days
                  that are still in the trip keep their plans.
                </p>
                <button type="submit" className={secondaryButton}>
                  Save the trip
                </button>
              </form>
              {/* Asked twice: nothing brings a trip back once it is put away. */}
              <details className="mt-4">
                <summary className={quietButton + ' w-fit cursor-pointer list-none [&::-webkit-details-marker]:hidden'}>Put this trip away</summary>
                <form action={retireTripAction} className="mt-2 rounded-xl bg-[var(--color-behind-soft)] p-3">
                  <input type="hidden" name="trip_id" value={trip.id} />
                  <p className="text-sm">
                    A trip put away cannot be brought back. It stays under Our trips to read, but nothing on it can be changed again.
                  </p>
                  <button type="submit" className={smallButton + ' mt-3'}>
                    Yes, put it away
                  </button>
                </form>
              </details>
            </details>
          ) : null}
        </Card>
      </div>

      {/* Wide screens: the calendar and the money across the page, the rest side by side (D48). */}
      <div data-wide="" className="grid grid-cols-1 items-start gap-x-4 xl:grid-cols-2">
        {inOrder(PARTS[step], {
        // ------------------------------------------------------------ When
        when: (
        <Section
          id="when"
          wide
          folded={(folded('when') || trip.lockedOn !== null) && !monthParam && !dayParam && !refreshed}
          title={going ? 'Other dates we looked at' : 'When'}
          headline={
            currentWeek?.crowd.average !== null && currentWeek?.crowd.average !== undefined
              ? `This week: how busy ${currentWeek.crowd.average} on average, ${currentWeek.crowd.worst} at worst`
              : 'No crowd calendar yet for these dates'
          }
        >
          {refreshed ? <p className="mb-4 rounded-xl bg-[var(--color-ahead-soft)] p-3 text-sm text-[var(--color-ahead)]">{refreshed}</p> : null}
          <h3 className="font-semibold">Look at the year</h3>
          <ParkCalendar
            calendar={calendar}
            year={year}
            today={today}
            selected={tappedDay}
            monthHref={(m) => calendarHref(m)}
            dayHref={(d) => calendarHref(month, d)}
            refresh={
              <form action={refreshParkDataAction}>
                <input type="hidden" name="trip_id" value={trip.id} />
                <input type="hidden" name="month" value={month} />
                <button type="submit" className={smallButton}>
                  Refresh park data
                </button>
              </form>
            }
          >
            {tappedDay && datesOpen ? (
              <form action={useDatesAction} className="flex items-center gap-2">
                <input type="hidden" name="trip_id" value={trip.id} />
                <input type="hidden" name="start_date" value={tappedDay} />
                <input type="hidden" name="end_date" value={addDays(tappedDay, nights)} />
                <button type="submit" className={smallButton}>
                  Use these dates
                </button>
                <span className="text-xs text-[var(--color-ink-soft)]">
                  {shortDate(tappedDay)} – {shortDate(addDays(tappedDay, nights))}, {nights} {nights === 1 ? 'night' : 'nights'}
                </span>
              </form>
            ) : null}
          </ParkCalendar>
          <h3 className="mt-4 font-semibold">Best weeks</h3>
          <p className="mb-2 text-xs leading-snug text-[var(--color-ink-soft)]">
            The ten best dates from {shortDate(plan.bestWeeks.horizonFrom)} to {shortDate(plan.bestWeeks.horizonTo)},{' '}
            {plan.bestWeeks.horizonTo.slice(0, 4)}: every {nights}-night window, and every long weekend a holiday or a day
            off school makes. {weightsSentence(plan.weekWeights)}
            {plan.bestWeeks.excludedByBlackout > 0 ? ` ${plan.bestWeeks.excludedByBlackout} left out for weeks you cannot go.` : ''}
            {plan.bestWeeks.daysOffKnown ? '' : ' No school calendar yet, so every weekday counts as school; add one under Trips, Settings.'}
          </p>
          {plan.bestWeeks.top.length === 0 ? (
            <p className="mb-4 text-sm text-[var(--color-ink-soft)]">Every window ahead runs into a week you cannot go.</p>
          ) : (
            <ol className="mb-4 divide-y divide-[var(--color-line)]">
              {plan.bestWeeks.top.map((c, i) => (
                <li key={`${c.startDate}|${c.endDate}`} className={`flex items-start justify-between gap-4 py-2 ${c.current ? 'bg-[var(--color-accent-soft)]' : ''}`}>
                  <div className="min-w-0 text-sm">
                    <span className="font-medium">
                      {i + 1}. {shortDate(c.startDate)} – {shortDate(c.endDate)}, {c.endDate.slice(0, 4)}
                    </span>
                    <span className="text-[var(--color-ink-soft)]">
                      {' '}
                      · {weekdayName(c.startDate)}, {c.nights} {c.nights === 1 ? 'night' : 'nights'}
                    </span>
                    <span className="block text-xs text-[var(--color-ink-soft)]">{c.reasons.join(' · ')}</span>
                  </div>
                  <div className="shrink-0 text-right">
                    <Money cents={c.priceCents} className="block text-sm" />
                    {datesOpen && !c.current ? (
                      <form action={useDatesAction} className="mt-1">
                        <input type="hidden" name="trip_id" value={trip.id} />
                        <input type="hidden" name="start_date" value={c.startDate} />
                        <input type="hidden" name="end_date" value={c.endDate} />
                        <button type="submit" className={smallButton}>
                          Use these dates
                        </button>
                      </form>
                    ) : c.current ? (
                      <span className="text-xs text-[var(--color-ink-soft)]">this trip</span>
                    ) : null}
                  </div>
                </li>
              ))}
            </ol>
          )}
          <h3 className="font-semibold">A few weeks either side</h3>
          <p className="mb-4 text-xs leading-snug text-[var(--color-ink-soft)]">
            The same trip a few weeks either side: how busy the parks are on{' '}
            {parkDays > 0 ? 'the park days' : 'each day'}, what it costs, and what it runs into. How busy is 1 (quiet)
            to 10 (packed).
          </p>
          <div className="-mx-4 overflow-x-auto px-4">
            <table className="w-full min-w-[36rem] text-sm">
              <thead>
                <tr className="text-left text-xs text-[var(--color-ink-soft)]">
                  <th className="py-1 pr-2 font-medium">Week</th>
                  <th className="py-1 pr-2 font-medium">How busy</th>
                  <th className="py-1 pr-4 text-right font-medium">Price</th>
                  <th className="py-1 pr-2 font-medium">Getting there</th>
                  <th className="py-1 pr-2 font-medium">Runs into</th>
                  <th className="py-1 font-medium"></th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--color-line)]">
                {plan.weeks.map((w) => (
                  <tr key={w.startDate} className={w.current ? 'bg-[var(--color-accent-soft)]' : ''}>
                    <td className="py-2 pr-2 align-top">
                      {shortDate(w.startDate)} – {shortDate(w.endDate)}
                      <span className="block text-xs text-[var(--color-ink-soft)]">
                        {weekdayName(w.startDate)}s{w.current ? ' · this trip' : w.past ? ' · already gone' : ''}
                      </span>
                    </td>
                    <td className="py-2 pr-2 align-top">
                      {w.crowd.average === null ? (
                        <span className="text-[var(--color-ink-soft)]">no data</span>
                      ) : (
                        <>
                          <strong>{w.crowd.average}</strong> <span className="text-xs text-[var(--color-ink-soft)]">avg</span>, {w.crowd.worst}{' '}
                          <span className="text-xs text-[var(--color-ink-soft)]">worst</span>
                          {w.crowd.daysWithData < w.crowd.parkDays ? (
                            <span className="block text-xs text-[var(--color-caution)]">
                              {w.crowd.daysWithData} of {w.crowd.parkDays} days known
                            </span>
                          ) : null}
                        </>
                      )}
                    </td>
                    <td className="whitespace-nowrap py-2 pr-4 text-right align-top">
                      <Money cents={w.price.totalCents} />
                    </td>
                    <td className="py-2 pr-2 align-top">
                      <Money cents={w.travelCents} />
                    </td>
                    <td className="py-2 pr-2 align-top">
                      {w.blackouts.length > 0 ? <Pill tone="behind">{w.blackouts.join(', ')}</Pill> : <span className="text-[var(--color-ink-soft)]">—</span>}
                    </td>
                    <td className="py-2 align-top">
                      {datesOpen && !w.current && !w.past ? (
                        <form action={useWeekAction}>
                          <input type="hidden" name="trip_id" value={trip.id} />
                          <input type="hidden" name="start_date" value={w.startDate} />
                          <button type="submit" className={smallButton}>
                            Use this week
                          </button>
                        </form>
                      ) : null}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="mt-2 text-xs text-[var(--color-ink-soft)]">
            &ldquo;Use this week&rdquo; and &ldquo;Use these dates&rdquo; move the whole trip, days and unconfirmed reservations
            with it; a long weekend of another length sets the first and last day afresh. Weeks you cannot go, the school
            calendar and how the best weeks are picked are set under Trips, Settings and Preferences.
          </p>
        </Section>

        ),
        // ------------------------------------------------------------ How
        how: (
        <Section
          id="how"
          wide
          title="How"
          headline={
            view.variants.length === 0
              ? 'No way of doing it priced yet'
              : `${view.variants.length} ${view.variants.length === 1 ? 'way' : 'ways'} priced${followed ? ` · to-dos follow "${followed.name}"` : ''}`
          }
        >
          {ways}
        </Section>

        ),
        // ------------------------------------------------------------ What to book, and when
        'to-do': (
        <Section
          id="to-do"
          folded={folded('to-do')}
          title="What to book, and when"
          headline={
            openTasks.length === 0
              ? tasks.length === 0
                ? 'Nothing yet'
                : 'All done'
              : [
                  buckets.overdue.length > 0 ? `${buckets.overdue.length} overdue` : null,
                  buckets.this_month.length > 0 ? `${buckets.this_month.length} this month` : null,
                  buckets.later.length > 0 ? `${buckets.later.length} later` : null,
                ]
                  .filter(Boolean)
                  .join(', ')
          }
        >
          <p className="mb-4 text-xs leading-snug text-[var(--color-ink-soft)]">
            When Disney opens each thing, and when the money is due, for the way the plan follows
            {followed ? ` ("${followed.name}")` : ''}. Edit a to-do and it is yours; a rebuild leaves it alone.
          </p>
          {(['overdue', 'this_month', 'later', 'done'] as const).map((bucket) => {
            const tasks = buckets[bucket]
            if (tasks.length === 0) return null
            const title = { overdue: 'Overdue', this_month: 'This month', later: 'Later', done: 'Done' }[bucket]
            return (
              <div key={bucket} className="mb-4 last:mb-0">
                <h3 className={subTitle}>{title}</h3>
                <ul className="mt-1 divide-y divide-[var(--color-line)]">
                  {tasks.map((task) => (
                    <TaskRow key={task.id} task={task} tripId={trip.id} editable={planning} lineName={lineName(task.lineId)} lines={followed?.lines ?? []} overdue={bucket === 'overdue'} />
                  ))}
                </ul>
              </div>
            )
          })}
          {planning ? (
            <div className="mt-4 space-y-4">
              <details>
                <summary className="cursor-pointer text-sm font-medium">Add a to-do</summary>
                <form action={addTaskAction} className="mt-2 space-y-2">
                  <input type="hidden" name="trip_id" value={trip.id} />
                  <label className="block text-xs text-[var(--color-ink-soft)]">
                    What
                    <input name="label" required placeholder="Book the airport parking" className={input} />
                  </label>
                  <div className="grid grid-cols-2 gap-2">
                    <label className="block text-xs text-[var(--color-ink-soft)]">
                      Kind
                      <select name="kind" defaultValue="do" className={input}>
                        {TASK_KINDS.map((k) => (
                          <option key={k} value={k}>
                            {TASK_KIND_LABELS[k]}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label className="block text-xs text-[var(--color-ink-soft)]">
                      By
                      <input name="due_on" type="date" required defaultValue={trip.startDate} className={input} />
                    </label>
                    <label className="block text-xs text-[var(--color-ink-soft)]">
                      Link (optional)
                      <input name="link" type="url" placeholder="https://" className={input} />
                    </label>
                    <label className="block text-xs text-[var(--color-ink-soft)]">
                      Part of the trip
                      <select name="line_id" defaultValue="" className={input}>
                        <option value="">None</option>
                        {(followed?.lines ?? []).map((l) => (
                          <option key={l.id} value={l.id}>
                            {l.label}
                          </option>
                        ))}
                      </select>
                    </label>
                  </div>
                  <button type="submit" className={secondaryButton}>
                    Add it
                  </button>
                </form>
              </details>
              <form action={rebuildTimelineAction}>
                <input type="hidden" name="trip_id" value={trip.id} />
                <button type="submit" className={secondaryButton}>
                  Rebuild the timeline
                </button>
                <p className="mt-1 text-xs text-[var(--color-ink-soft)]">
                  Re-dates the to-dos the app made from the trip&apos;s dates and choices.
                  Anything you edited or ticked stays as it is.
                </p>
              </form>
            </div>
          ) : null}
        </Section>

        ),
        // ------------------------------------------------------------ The days
        days: (
        <Section
          id="days"
          wide={going}
          folded={folded('days')}
          title="The days"
          headline={`${plan.dayViews.length} ${plan.dayViews.length === 1 ? 'day' : 'days'}, ${parkDays} in the parks`}
        >
          <div className="mb-4 flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
            <p className="text-xs leading-snug text-[var(--color-ink-soft)]">
              Which park, rope drop or a lie-in, and what is booked that day. How busy comes from a public crowd calendar
              (1 quiet to 10 packed), fetched only when you ask, shown before it is kept, and never over a level you typed.
              A level over {CROWD_STALE_AFTER_DAYS} days old is marked. Weather, by the National Weather Service and Open-Meteo, is what is typical for the date
              until the trip is close enough for an outlook, then a forecast.
            </p>
            {planning ? (
              <form action={checkCrowdsAction} className="shrink-0">
                <input type="hidden" name="trip_id" value={trip.id} />
                <button type="submit" className={smallButton}>
                  Check how busy
                </button>
              </form>
            ) : null}
          </div>
          <p className="mb-4 text-sm">
            <Link href={`/trips/${trip.id}/parks`} className="font-medium text-[var(--color-accent)] underline underline-offset-4">
              Settle your parks
            </Link>{' '}
            <span className="text-[var(--color-ink-soft)]">
              Say which parks matter most and see all four side by side, before a Lightning Lane ties you to one.
            </span>
          </p>
          <ParkDayPlanCard plan={plan.parkDayPlan} tripId={trip.id} editable={planning} />
          <div className="grid gap-4 md:grid-cols-2">
            {plan.dayViews.map((d) => (
              <DayCard
                key={d.date}
                day={d}
                tripId={trip.id}
                today={today}
                editable={planning}
                proposal={plan.parkDayPlan.assignments.find((a) => a.date === d.date) ?? null}
              />
            ))}
          </div>
        </Section>

        ),
        // ------------------------------------------------------------ Reservations
        reservations: (
        <Section
          id="reservations"
          title="Reservations"
          headline={
            plan.reservations.length === 0
              ? 'Nothing booked yet'
              : `${plan.reservations.length} booked${withConfirmation > 0 ? `, ${withConfirmation} with a confirmation` : ''}${
                  plan.money.uncountedCents > 0 ? ` · ${formatCents(plan.money.uncountedCents)} not in any part of the trip` : ''
                }`
          }
        >
          {plan.reservations.length === 0 ? (
            <p className="text-sm text-[var(--color-ink-soft)]">Tables, Lightning Lanes, flights, the room: each with its confirmation number, by date.</p>
          ) : (
            <ul className="divide-y divide-[var(--color-line)]">
              {plan.reservations.map((r) => (
                <ReservationRow key={r.id} reservation={r} tripId={trip.id} editable={planning} lines={followed?.lines ?? []} lineName={lineName(r.lineId)} />
              ))}
            </ul>
          )}
          {plan.money.countedIn.length > 0 || plan.money.uncountedCents > 0 ? (
            <p className="mt-4 text-xs text-[var(--color-ink-soft)]">
              {plan.money.countedIn.map((c) => (
                <span key={c.lineId} className="block">
                  <Money cents={c.cents} /> counted in {lineName(c.lineId) ?? 'a part of the trip'}.
                </span>
              ))}
              {plan.money.uncountedCents > 0 ? (
                <span className="block text-[var(--color-caution)]">
                  <Money cents={plan.money.uncountedCents} /> of reservations is not counted in any part of the trip. Pick the part each is
                  counted in, or add a part under Money.
                </span>
              ) : null}
            </p>
          ) : null}
          {planning ? (
            <details className="mt-4">
              <summary className="cursor-pointer text-sm font-medium">Add a reservation</summary>
              <form action={addReservationAction} className="mt-2 space-y-2">
                <input type="hidden" name="trip_id" value={trip.id} />
                <ReservationFields tripStart={trip.startDate} lines={followed?.lines ?? []} />
                <button type="submit" className={secondaryButton}>
                  Add it
                </button>
              </form>
            </details>
          ) : null}
        </Section>

        ),
        // ------------------------------------------------------------ Money
        money: (
        <Section
          id="money"
          wide
          folded={folded('money')}
          title="Money"
          headline={followedPrice !== null && followed ? `${formatCents(followedPrice)} for "${followed.name}"` : 'Nothing priced yet'}
        >
          {editable ? (
            <div className="mb-4 rounded-xl bg-[var(--color-surface)] p-3">
              <h3 className="font-semibold">Looking things up</h3>
              <p className="mt-1 text-xs leading-snug text-[var(--color-ink-soft)]">
                The two money figures the app can fetch, from public services with no account: the drive, and this
                week&apos;s gas price. Nothing Disney sells can be looked up. A figure you type yourself is never overwritten.
              </p>
              <div className="mt-4 grid gap-4 sm:grid-cols-2">
                <div>
                  <p className="text-sm">
                    <strong>The drive.</strong>{' '}
                    {view.drive
                      ? `${view.drive.miles.toLocaleString('en-US')} miles, ${hoursAndMinutes(view.drive.minutes)} each way (looked up ${humanDate(view.drive.fetchedOn)}).`
                      : 'Not looked up yet.'}
                  </p>
                  <form action={checkDriveAction} className="mt-2">
                    <input type="hidden" name="trip_id" value={trip.id} />
                    <button type="submit" className={secondaryButton} disabled={!homeIsLocated(trip.home)}>
                      Check the drive
                    </button>
                  </form>
                </div>
                <div>
                  <p className="text-sm">
                    <strong>Gas.</strong>{' '}
                    {view.gasPrice ? (
                      <>
                        <Money cents={view.gasPrice.centsPerGallon} /> a gallon, week of {humanDate(view.gasPrice.observationDate)}.
                      </>
                    ) : (
                      'No price yet.'
                    )}
                  </p>
                  <form action={checkGasPriceAction} className="mt-2">
                    <input type="hidden" name="trip_id" value={trip.id} />
                    <button type="submit" className={secondaryButton}>
                      Check gas price
                    </button>
                  </form>
                  <form action={useGasPriceAction} className="mt-2 flex items-end gap-2">
                    <input type="hidden" name="trip_id" value={trip.id} />
                    <label className="min-w-0 flex-1 text-xs text-[var(--color-ink-soft)]">
                      Or type a price a gallon
                      <input name="dollars_per_gallon" inputMode="decimal" placeholder="3.05" className={input} />
                    </label>
                    <button type="submit" className={smallButton}>
                      Use it
                    </button>
                  </form>
                </div>
              </div>
            </div>
          ) : null}

          {view.variants.length === 0 ? (
            <p className="text-sm text-[var(--color-ink-soft)]">Price a way of doing it{going ? '' : ' under How'}, and its price tag appears here.</p>
          ) : null}
          <div className="grid gap-4 md:grid-cols-2">
            {view.variants.map((variant) => {
              const isChosen = variant.id === trip.chosenVariantId
              const grouped = TRIP_LINE_CATEGORIES.map((category) => ({
                category,
                lines: variant.lines.filter((l) => l.category === category),
              })).filter((g) => g.lines.length > 0)
              const unpriced = variant.lines.filter((l) => l.category !== 'promotion' && lineTotalCents(l) === 0).length
              return (
                <Card key={variant.id} className={isChosen ? 'border-[var(--color-ahead)]' : ''}>
                  <div className="flex items-start justify-between gap-4">
                    <h3 className="font-semibold">{variant.name}</h3>
                    {isChosen ? <Pill tone="ahead">This is the plan</Pill> : null}
                  </div>

                  <p className="mt-4 text-3xl font-semibold tracking-tight">
                    <Money cents={variant.price.totalCents} />
                  </p>
                  <p className="text-xs text-[var(--color-ink-soft)]">
                    <Money cents={variant.price.partsCents} /> of parts
                    {variant.price.promotionCents < 0 ? (
                      <>
                        , <Money cents={variant.price.promotionCents} /> off
                      </>
                    ) : null}
                    , plus a <Hint detail="A percent of everything else, rounded up to the dollar, for what the list forgot. Set under Our usual figures."><span>cushion</span></Hint> of{' '}
                    <Money cents={variant.price.cushionCents} />.
                    {unpriced > 0 ? ` ${unpriced} ${unpriced === 1 ? 'part still needs' : 'parts still need'} a figure.` : ''}
                  </p>
                  <p className="mt-2 text-sm">
                    <Hint detail="The earliest due date among parts worth more than the cushion you keep back before sharing anything out (under Settings). Small parts and deals do not set it.">
                      First money due
                    </Hint>
                    : <strong>{humanDate(variant.firstMoneyDue)}</strong>
                  </p>

                  {editable ? (
                    <form action={sendToPlansAction} className="mt-4 space-y-2">
                      <input type="hidden" name="trip_id" value={trip.id} />
                      <input type="hidden" name="variant_id" value={variant.id} />
                      <label className="block text-xs text-[var(--color-ink-soft)]">
                        Saves into
                        <select name="reserve_account" required className={input} defaultValue="">
                          <option value="" disabled>
                            Pick an account
                          </option>
                          {accounts
                            .filter((a) => a.writable && a.active)
                            .map((a) => (
                              <option key={a.id} value={a.id}>
                                {a.name}
                              </option>
                            ))}
                        </select>
                      </label>
                      <button type="submit" className={primaryButton}>
                        Add to Plans
                      </button>
                      <p className="text-xs text-[var(--color-ink-soft)]">
                        Makes a draft plan you can look over and start saving for. A part with its own account keeps it.
                      </p>
                    </form>
                  ) : null}

                  <details className="mt-4" open={view.variants.length === 1}>
                    <summary className="cursor-pointer text-sm font-medium">What&apos;s in it</summary>
                    <div className="mt-2 space-y-4">
                      {grouped.map((group) => (
                        <div key={group.category}>
                          <h4 className={subTitle}>{CATEGORY_LABELS[group.category]}</h4>
                          <ul className="mt-1 divide-y divide-[var(--color-line)]">
                            {group.lines.map((line) => (
                              <LineRow key={line.id} line={line} tripId={trip.id} today={today} editable={editable} accounts={accounts} />
                            ))}
                          </ul>
                          {group.category === 'lodging' && variant.choices.lodging === 'dvc_rental' && planning ? (
                            <div className="mt-2 rounded-xl bg-[var(--color-surface)] p-3">
                              <p className="text-xs leading-snug text-[var(--color-ink-soft)]">
                                What a DVC broker had for these dates, two days either side: a note beside the figure above, never
                                the figure itself. Read from the broker&apos;s public page when you press the button.
                              </p>
                              {plan.dvcListings.length > 0 ? (
                                <ul className="mt-2 divide-y divide-[var(--color-line)]">
                                  {plan.dvcListings.map((l) => (
                                    <ListingRow key={`${l.source}|${l.resort}|${l.room}|${l.checkIn}|${l.nights}`} listing={l} />
                                  ))}
                                </ul>
                              ) : (
                                <p className="mt-2 text-sm text-[var(--color-ink-soft)]">Nothing read yet.</p>
                              )}
                              <form action={checkDvcListingsAction} className="mt-2">
                                <input type="hidden" name="trip_id" value={trip.id} />
                                <button type="submit" className={secondaryButton}>
                                  Check what DVC brokers have
                                </button>
                              </form>
                            </div>
                          ) : null}
                        </div>
                      ))}
                      {editable ? (
                        <details>
                          <summary className="cursor-pointer text-sm font-medium">Add a part</summary>
                          <form action={addTripLineAction} className="mt-2 space-y-2">
                            <input type="hidden" name="trip_id" value={trip.id} />
                            <input type="hidden" name="variant_id" value={variant.id} />
                            <label className="block text-xs text-[var(--color-ink-soft)]">
                              What
                              <input name="label" required placeholder="Stroller rental" className={input} />
                            </label>
                            <div className="grid grid-cols-2 gap-2">
                              <label className="block text-xs text-[var(--color-ink-soft)]">
                                Part of
                                <select name="category" className={input} defaultValue="souvenirs">
                                  {TRIP_LINE_CATEGORIES.map((category) => (
                                    <option key={category} value={category}>
                                      {CATEGORY_LABELS[category]}
                                    </option>
                                  ))}
                                </select>
                              </label>
                              <label className="block text-xs text-[var(--color-ink-soft)]">
                                Due
                                <input name="due_date" type="date" required defaultValue={trip.startDate} className={input} />
                              </label>
                              <label className="block text-xs text-[var(--color-ink-soft)]">
                                Each
                                <input name="unit_amount" required inputMode="decimal" placeholder="60" className={input} />
                              </label>
                              <label className="block text-xs text-[var(--color-ink-soft)]">
                                How many
                                <input name="quantity" inputMode="numeric" defaultValue={1} className={input} />
                              </label>
                            </div>
                            <button type="submit" className={secondaryButton}>
                              Add it
                            </button>
                          </form>
                        </details>
                      ) : null}
                    </div>
                  </details>
                </Card>
              )
            })}
          </div>
          {going ? (
            <details className="mt-4">
              <summary className="cursor-pointer text-sm font-medium">What the price is based on</summary>
              <p className="mb-4 mt-1 text-xs leading-snug text-[var(--color-ink-soft)]">
                The choices you priced before you booked. They set the price and the to-dos; your hotels, parks and Lightning Lanes are at the top of the page.
              </p>
              {ways}
            </details>
          ) : null}
        </Section>
        ),
        })}
      </div>
    </>
  )
}

const inOrder = (order: readonly Part[], parts: Record<Part, ReactNode>) => order.map((part) => <Fragment key={part}>{parts[part]}</Fragment>)

const outLink = 'text-[var(--color-accent)] underline underline-offset-4'

function Directions({ to }: { to: string }) {
  return (
    <a href={mapHref(to)} target="_blank" rel="noreferrer" aria-label={`Directions to ${to}`} className={`${outLink} -my-2 inline-block whitespace-nowrap py-2 text-sm`}>
      Directions
    </a>
  )
}

/** What is next: today and tomorrow while they are away, the first days before that. */
function NextUp({ next, trip, openTasks }: { next: TripNext; trip: Trip; openTasks: TripTask[] }) {
  if (next.days.length === 0) return null
  const inPark = next.step === 'on' && next.days[0]!.places.some((p) => THEME_PARKS.includes(p.park))
  return (
    <section aria-label="What is next" className="mb-4">
      <div className="mb-2 flex flex-wrap items-baseline justify-between gap-x-4">
        <h2 className="text-lg font-semibold">
          {next.step === 'on' ? 'What’s next' : next.daysToGo === 1 ? 'You leave tomorrow' : `${next.daysToGo} days to go`}
        </h2>
        {openTasks.length > 0 ? (
          <Link href="#to-do" className={`${outLink} text-sm`}>
            {openTasks.length} {openTasks.length === 1 ? 'to-do' : 'to-dos'} not ticked off
          </Link>
        ) : null}
      </div>
      <div className="grid items-start gap-4 md:grid-cols-2">
        {next.days.map((d, i) => (
          <NextDayCard key={d.date} day={d} today={next.today} tripId={trip.id} first={i === 0} inPark={i === 0 && inPark} />
        ))}
      </div>
    </section>
  )
}

function NextDayCard({ day, today, tripId, first, inPark }: { day: NextDay; today: string; tripId: string; first: boolean; inPark: boolean }) {
  return (
    <Card className={first ? 'border-[var(--color-accent)]' : ''}>
      <p className={subTitle}>
        {day.when ? `${day.when} · ` : ''}
        {weekdayName(day.date)}, {shortDate(day.date)}
      </p>
      {day.places.length === 0 ? (
        <p className="mt-1 text-lg font-semibold">
          Nothing decided yet.{' '}
          <Link href={`/trips/${tripId}/parks${day.dayId ? `#day-${day.dayId}` : ''}`} className={`${outLink} text-sm font-normal`}>
            Choose what it&apos;s for
          </Link>
        </p>
      ) : (
        <ul className="mt-1 space-y-1">
          {day.places.map(({ park, hours }, i) => {
            const map = placeOnMap(park)
            return (
              <li key={park}>
                <span className="flex items-baseline justify-between gap-4">
                  <span className="text-lg font-semibold">
                    {i > 0 ? 'Then ' : ''}
                    {PARK_LABELS[park]}
                  </span>
                  {map ? <Directions to={map} /> : null}
                </span>
                {hours ? (
                  <span className="block text-sm">
                    Opens {clockWords(hours.opens)}, closes {clockWords(hours.closes)}
                    {hours.earlyEntry ? ` · early entry ${clockWords(hours.earlyEntry)}` : ''}
                    {i === 0 && day.ropeDrop ? ' · be at the gate before it opens' : ''}
                  </span>
                ) : null}
              </li>
            )
          })}
        </ul>
      )}
      {day.bookings.length > 0 ? (
        <ul className="mt-3 divide-y divide-[var(--color-line)] border-t border-[var(--color-line)]">
          {day.bookings.map(({ reservation: r, earlier }) => (
            <li key={r.id} className={`flex gap-4 py-2 text-sm ${earlier ? 'text-[var(--color-ink-soft)]' : ''}`}>
              <span className="w-20 shrink-0 font-semibold tabular-nums">{r.time ? clockWords(r.time) : 'All day'}</span>
              <span className="min-w-0">
                {r.name}
                {r.park ? ` · ${PARK_LABELS[r.park]}` : ''}
                {earlier ? ' · earlier today' : ''}
                {r.confirmation ? <span className="block select-all">Confirmation {r.confirmation}</span> : null}
              </span>
            </li>
          ))}
        </ul>
      ) : null}
      {day.checkOut || day.sleep ? (
        <div className="mt-3 space-y-1 border-t border-[var(--color-line)] pt-2 text-sm">
          {day.checkOut ? <p>Check out of {day.checkOut.name}</p> : null}
          {day.sleep ? (
            <p className="flex items-baseline justify-between gap-4">
              <span>
                {day.checkIn ? 'Check in to' : 'Sleep at'} <strong>{day.sleep.name}</strong>
              </span>
              <Directions to={day.sleep.name} />
            </p>
          ) : null}
        </div>
      ) : null}
      <p className="mt-3 text-sm">
        <WeatherWords weather={day.weather} today={today} />
      </p>
      {day.notes ? <p className="mt-2 whitespace-pre-line text-sm">{day.notes}</p> : null}
      {inPark ? (
        <Link href={`/trips/${tripId}/today`} className={`${primaryButton} mt-4 flex min-h-11 items-center justify-center`}>
          Ride waits right now
        </Link>
      ) : null}
    </Card>
  )
}

/** The one decision at the top: lock the trip in, or, once they are going, what was decided: getting there, hotels, and each day with its Lightning Lanes. */
function DecidedCard({
  trip,
  step,
  stays,
  days,
  itinerary,
  rooms,
  travel,
}: {
  trip: Trip
  step: TripStep
  stays: TripStay[]
  days: { settled: number; ahead: number }
  itinerary: ItineraryDay[]
  /** Rooms kept as reservations: what there is to show until the hotels are locked in. */
  rooms: TripReservation[]
  travel: string | null
}) {
  const locked = trip.lockedOn !== null
  if (step === 'choosing') {
    return (
      <Card className="mb-4 bg-[var(--color-accent-soft)]">
        <h2 className="text-lg font-semibold">Is this the trip you&apos;re taking?</h2>
        <p className="mt-1 text-sm">Lock in the dates and hotels, then choose what each day is for.</p>
        <Link href={`/trips/${trip.id}/lock`} className={`${primaryButton} mt-4 flex min-h-11 items-center justify-center`}>
          Yes, lock it in
        </Link>
      </Card>
    )
  }
  const open = nightsWithoutAStay(trip, stays)
  const allSet = days.settled === days.ahead
  return (
      <Card className="mb-4 bg-[var(--color-ahead-soft)]">
        <div className="flex items-start justify-between gap-4">
          <h2 className="text-lg font-semibold">{step === 'over' ? 'What we did' : "This is what we're doing"}</h2>
          <Pill tone="ahead">{locked ? 'Locked in' : 'Booked'}</Pill>
        </div>
        <ul className="mt-2 space-y-1 text-sm">
          {travel ? (
            <li>
              <span className="font-medium">{travel}</span> <span className="text-[var(--color-ink-soft)]">· getting there</span>
            </li>
          ) : null}
          {stays.map((s) => (
            <li key={s.id}>
              <span className="font-medium">{s.name}</span> <span className="text-[var(--color-ink-soft)]">· {tripStayWords(s)}</span>
            </li>
          ))}
          {locked
            ? null
            : rooms.map((r) => (
                <li key={r.id}>
                  <span className="font-medium">{r.name}</span> <span className="text-[var(--color-ink-soft)]">· from {shortDate(r.date)}</span>
                </li>
              ))}
        </ul>
        {locked && open.length > 0 ? (
          <p className="mt-1 text-sm text-[var(--color-ink-soft)]">
            No hotel yet for {open.length === 1 ? 'the night of' : 'the nights of'} {open.map(shortDate).join(', ')}.
          </p>
        ) : null}
        {itinerary.length > 0 ? (
          <ul className="mt-3 divide-y divide-[var(--color-line)] border-t border-[var(--color-line)] text-sm">
            {itinerary.map((d) => (
              <li key={d.date} className="flex gap-4 py-1.5">
                <span className="w-20 shrink-0 text-[var(--color-ink-soft)]">
                  {weekdayName(d.date).slice(0, 3)} {shortDate(d.date)}
                </span>
                <span className="min-w-0">
                  {d.places.length > 0 ? <span className="font-medium">{dayParksWords(d.places)}</span> : <span className="text-[var(--color-ink-soft)]">Not decided yet</span>}
                  {d.lanes.map((r) => (
                    <span key={r.id} className="block text-xs text-[var(--color-ink-soft)]">
                      Lightning Lane: {shortPassName(r.name)}
                      {r.park && d.places.length > 1 ? ` at ${PARK_LABELS[r.park]}` : ''}
                      {r.time ? `, ${clockWords(r.time)}` : ''}
                    </span>
                  ))}
                </span>
              </li>
            ))}
          </ul>
        ) : null}
        {step === 'over' ? null : (
          <Link href={`/trips/${trip.id}/parks`} className={`${allSet ? secondaryButton : primaryButton} mt-4 flex min-h-11 items-center justify-center`}>
            {allSet ? 'See or change each day' : `Plan each day (${days.settled} of ${days.ahead} decided)`}
          </Link>
        )}
        {locked ? (
          <div className="mt-2 flex flex-wrap items-center gap-x-4">
            <Link href={`/trips/${trip.id}/lock`} className="flex min-h-11 items-center text-sm text-[var(--color-accent)] underline underline-offset-4">
              Change what we decided
            </Link>
            <form action={unlockTripAction}>
              <input type="hidden" name="trip_id" value={trip.id} />
              <button type="submit" className="min-h-11 text-sm text-[var(--color-accent)] underline underline-offset-4">
                Open it up again
              </button>
            </form>
          </div>
        ) : (
          <Link href={`/trips/${trip.id}/lock`} className="mt-2 flex min-h-11 items-center text-sm text-[var(--color-accent)] underline underline-offset-4">
            Say which hotel is which night
          </Link>
        )}
      </Card>
  )
}

/** A section of the trip that folds up on a phone with its headline still showing. */
function Section({ id, title, headline, wide, folded, children }: { id: string; title: string; headline: string; wide?: boolean; folded?: boolean; children: ReactNode }) {
  return (
    <details id={id} open={!folded} className={`mb-4 rounded-2xl border border-[var(--color-line)] bg-[var(--color-card)] ${wide ? 'xl:col-span-2' : ''}`}>
      <summary className="cursor-pointer list-none p-4 [&::-webkit-details-marker]:hidden">
        <div className="flex items-baseline justify-between gap-4">
          <h2 className="text-lg font-semibold">{title}</h2>
          <span className="min-w-0 truncate text-right text-sm text-[var(--color-ink-soft)]">{headline}</span>
        </div>
      </summary>
      <div className="border-t border-[var(--color-line)] px-4 pb-4 pt-3">{children}</div>
    </details>
  )
}

function TaskRow({
  task,
  tripId,
  editable,
  lineName,
  lines,
  overdue,
}: {
  task: TripTask
  tripId: string
  editable: boolean
  lineName: string | null
  lines: TripLine[]
  overdue: boolean
}) {
  return (
    <li className="py-2 first:pt-0 last:pb-0">
      <div className="flex items-start gap-4">
        {editable ? (
          <form action={toggleTaskAction} className="shrink-0">
            <input type="hidden" name="trip_id" value={tripId} />
            <input type="hidden" name="task_id" value={task.id} />
            <input type="hidden" name="done" value={task.doneOn ? '1' : '0'} />
            <button
              type="submit"
              aria-label={task.doneOn ? `${task.label}: not done after all` : `${task.label}: done`}
              // A 44px target around the 24px box, so the box looks the same and a thumb can hit it.
              className="-m-2.5 flex h-11 w-11 items-center justify-center"
            >
              <span
                aria-hidden="true"
                className={`flex h-6 w-6 items-center justify-center rounded-md border text-xs ${task.doneOn ? 'border-[var(--color-ahead)] bg-[var(--color-ahead-soft)] text-[var(--color-ahead)]' : 'border-[var(--color-line)]'}`}
              >
                {task.doneOn ? '✓' : ''}
              </span>
            </button>
          </form>
        ) : null}
        <div className="min-w-0 flex-1">
          <p className={`text-sm ${task.doneOn ? 'text-[var(--color-ink-soft)] line-through' : ''}`}>
            <span className="mr-1.5 text-xs text-[var(--color-ink-soft)]">{TASK_KIND_LABELS[task.kind]}</span>
            {task.label}
          </p>
          <p className="text-xs text-[var(--color-ink-soft)]">
            {task.doneOn ? `Done ${humanDate(task.doneOn)} · was due ` : overdue ? 'Was due ' : 'By '}
            <span className={overdue && !task.doneOn ? 'text-[var(--color-behind)]' : ''}>{humanDate(task.dueOn)}</span>
            {lineName ? ` · ${lineName}` : ''}
            {task.key === SETTLE_PARKS_KEY && !task.doneOn ? (
              <>
                {' '}
                ·{' '}
                <Link href={taskHref(task)} className="text-[var(--color-accent)] underline underline-offset-4">
                  settle them
                </Link>
              </>
            ) : null}
            {task.link ? (
              <>
                {' '}
                ·{' '}
                <a href={task.link} target="_blank" rel="noreferrer" className="text-[var(--color-accent)] underline underline-offset-4">
                  open the link
                </a>
              </>
            ) : null}
            {!task.generated ? ' · yours' : ''}
          </p>
          {editable ? (
            <details className="mt-1">
              <summary className="cursor-pointer text-xs text-[var(--color-accent)]">Change</summary>
              <form action={updateTaskAction} className="mt-2 space-y-2">
                <input type="hidden" name="trip_id" value={tripId} />
                <input type="hidden" name="task_id" value={task.id} />
                <label className="block text-xs text-[var(--color-ink-soft)]">
                  What
                  <input name="label" required defaultValue={task.label} className={input} />
                </label>
                <div className="grid grid-cols-2 gap-2">
                  <label className="block text-xs text-[var(--color-ink-soft)]">
                    Kind
                    <select name="kind" defaultValue={task.kind} className={input}>
                      {TASK_KINDS.map((k) => (
                        <option key={k} value={k}>
                          {TASK_KIND_LABELS[k]}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="block text-xs text-[var(--color-ink-soft)]">
                    By
                    <input name="due_on" type="date" defaultValue={task.dueOn} className={input} />
                  </label>
                  <label className="block text-xs text-[var(--color-ink-soft)]">
                    Link
                    <input name="link" type="url" defaultValue={task.link ?? ''} className={input} />
                  </label>
                  <label className="block text-xs text-[var(--color-ink-soft)]">
                    Part of the trip
                    <select name="line_id" defaultValue={task.lineId ?? ''} className={input}>
                      <option value="">None</option>
                      {lines.map((l) => (
                        <option key={l.id} value={l.id}>
                          {l.label}
                        </option>
                      ))}
                    </select>
                  </label>
                </div>
                <div className="flex items-center gap-4">
                  <button type="submit" className={smallButton}>
                    Save
                  </button>
                </div>
              </form>
              <form action={removeTaskAction} className="mt-2">
                <input type="hidden" name="trip_id" value={tripId} />
                <input type="hidden" name="task_id" value={task.id} />
                <button type="submit" className="text-xs text-[var(--color-behind)] underline underline-offset-4">
                  Take this off
                </button>
              </form>
            </details>
          ) : null}
        </div>
      </div>
    </li>
  )
}

function CrowdMark({ level, today }: { level: Busyness; today: string }) {
  const fresh = level.fetchedOn ? crowdFreshness({ fetchedOn: level.fetchedOn }, today) : { stale: false }
  return (
    <span className="text-xs text-[var(--color-ink-soft)]">
      {level.source === 'crowd_level' ? crowdSourceName(level.detail) : BUSYNESS_SOURCE_WORDS[level.source]}
      {level.fetchedOn && level.source !== 'typed' ? `, ${humanDate(level.fetchedOn)}` : ''}
      {fresh.stale ? (
        <>
          {' '}
          <Pill tone="caution">over a month old</Pill>
        </>
      ) : null}
    </span>
  )
}

/** A small square in the day's busyness colour; the number is always printed beside it wherever it appears. */
function BusyChip({ level }: { level: number | null }) {
  if (level === null) return null
  return <span className="inline-block h-3 w-3 shrink-0 rounded-sm align-middle" style={{ background: `var(--color-busy-${busynessStep(level)})` }} aria-hidden />
}

/**
 * Which park, which day (D32): the proposal beside what each day is now.
 * Every figure is the derivation module's; "Use this plan" sends back what
 * was shown so the engine can refuse anything stale.
 */
function ParkDayPlanCard({ plan, tripId, editable }: { plan: ParkDayPlan; tripId: string; editable: boolean }) {
  const changes = plan.assignments.filter((a) => a.changes)
  const missing = [
    plan.missing.busyness.length > 0
      ? `How busy is unknown for ${plan.missing.busyness.length === plan.assignments.length ? 'these days' : `${plan.missing.busyness.length} of these days`}; the plan uses the middle of the scale there.`
      : null,
    plan.missing.weather.length > 0 ? 'No weather yet for some days, so rain and heat did not count there.' : null,
    plan.missing.hours.length > 0 ? 'No park hours yet for some days, so opening and closing times did not count there.' : null,
  ].filter((m): m is string => m !== null)
  return (
    <Card className="mb-4 bg-[var(--color-surface)]">
      <div className="flex items-baseline justify-between gap-4">
        <h3 className="font-semibold">Which park, which day</h3>
        <span className="text-xs text-[var(--color-ink-soft)]">{plan.summary}</span>
      </div>
      <p className="mt-1 text-xs leading-snug text-[var(--color-ink-soft)]">
        From how busy each park is, the weather and the park hours: the quietest park first, a wet day to the parks with the most under cover, a hot
        day to the one that opens earliest, a late close for the evening, and each park you want once before any repeats. A day you set yourself, or
        one with a Lightning Lane, is kept and planned around. Nothing changes until you press &ldquo;Use this plan&rdquo;.
      </p>
      {plan.assignments.length > 0 ? (
        <ul className="mt-2 divide-y divide-[var(--color-line)] text-sm">
          {plan.assignments.map((a) => (
            <li key={a.dayId} className="flex items-baseline gap-2 py-1.5">
              <span className="w-20 shrink-0 text-[var(--color-ink-soft)]">
                {weekdayName(a.date).slice(0, 3)} {shortDate(a.date)}
              </span>
              <span className="min-w-0 flex-1">
                <BusyChip level={a.busyness} /> {a.score === null ? PARK_LABELS[a.park] : <Hint detail={`Fit ${a.score}: lower is a better fit`}>{PARK_LABELS[a.park]}</Hint>}
                {a.current !== a.park ? <span className="text-xs text-[var(--color-ink-soft)]"> (now {PARK_LABELS[a.current].toLowerCase()})</span> : null}
                <span className="block text-xs text-[var(--color-ink-soft)]">{a.reasons.join(', ')}</span>
              </span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="mt-2 text-sm text-[var(--color-ink-soft)]">Every day is your pick, held by a Lightning Lane, a travel day, or already gone, so there is nothing for the plan to choose.</p>
      )}
      {plan.unchanged.length > 0 ? (
        <p className="mt-2 text-xs text-[var(--color-ink-soft)]">
          Your pick: {plan.unchanged.map((u) => `${weekdayName(u.date).slice(0, 3)} ${shortDate(u.date)} ${PARK_LABELS[u.park].toLowerCase()}`).join(', ')}.
        </p>
      ) : null}
      {plan.locked.length > 0 ? (
        <p className="mt-2 text-xs text-[var(--color-ink-soft)]">
          Held by a Lightning Lane: {plan.locked.map((l) => `${weekdayName(l.date).slice(0, 3)} ${shortDate(l.date)} ${PARK_LABELS[l.park]}`).join(', ')}.
        </p>
      ) : null}
      {plan.unplanned.length > 0 ? (
        <p className="mt-2 text-xs text-[var(--color-behind)]">{plan.unplanned.map((u) => `${weekdayName(u.date).slice(0, 3)} ${shortDate(u.date)}: ${u.reason}`).join('; ')}.</p>
      ) : null}
      {missing.map((m) => (
        <p key={m} className="mt-2 text-xs text-[var(--color-ink-soft)]">
          {m}
        </p>
      ))}
      {editable && changes.length > 0 ? (
        <form action={applyParkDayPlanAction} className="mt-4 flex flex-wrap items-center gap-2">
          <input type="hidden" name="trip_id" value={tripId} />
          {plan.assignments.map((a) => (
            <input key={a.dayId} type="hidden" name="assignment" value={`${a.dayId}:${a.park}`} />
          ))}
          <button type="submit" className={smallButton}>
            Use this plan
          </button>
          <span className="text-xs text-[var(--color-ink-soft)]">
            Sets {changes.length} {changes.length === 1 ? 'day' : 'days'}; the rest already match.
          </span>
        </form>
      ) : editable && plan.assignments.length > 0 ? (
        <p className="mt-2 text-xs text-[var(--color-ink-soft)]">The days already match this plan.</p>
      ) : null}
    </Card>
  )
}

function DayCard({ day, tripId, today, editable, proposal }: { day: DayView; tripId: string; today: string; editable: boolean; proposal: ParkDayAssignment | null }) {
  const inPark = THEME_PARKS.includes(day.park)
  const levelPark = inPark || isUniversalPark(day.park) ? day.park : 'other'
  const held = lockedPark(day, day.reservations) !== null
  const yourPick = !held && day.day !== null && day.day.plan.parkChosen
  const lockedIn = day.day !== null && day.day.plan.locked === true
  return (
    <Card>
      <div id={`day-${day.day?.id ?? day.date}`} className="flex items-baseline justify-between gap-4">
        <h3 className="font-semibold">
          {weekdayName(day.date)} <span className="font-normal text-[var(--color-ink-soft)]">{shortDate(day.date)}</span>
        </h3>
        <span className="text-sm">
          {dayParksWords(day.places)}
          {yourPick ? <span className="ml-1 text-xs text-[var(--color-ink-soft)]">{lockedIn ? '(locked in)' : '(your pick)'}</span> : null}
          {held ? <span className="ml-1 text-xs text-[var(--color-ink-soft)]">(Lightning Lane booked)</span> : null}
        </span>
      </div>
      {proposal ? (
        <details className="mt-1 text-xs text-[var(--color-ink-soft)]">
          <summary className="cursor-pointer">
            {proposal.park === day.park ? 'The plan agrees: ' : 'The plan would make this '}
            <BusyChip level={proposal.busyness} /> {PARK_LABELS[proposal.park]}
          </summary>
          <span className="block">{proposal.reasons.join(', ')}.</span>
        </details>
      ) : null}
      {editable && yourPick && day.day && !lockedIn ? (
        <form action={letPlanChooseDayAction} className="mt-1">
          <input type="hidden" name="trip_id" value={tripId} />
          <input type="hidden" name="day_id" value={day.day.id} />
          <button type="submit" className="text-xs text-[var(--color-accent)] underline underline-offset-4">
            Let the plan choose this day
          </button>
        </form>
      ) : null}

      <p className="mt-2 text-sm">
        {day.level ? (
          <>
            <strong>How busy: {day.level.level}</strong> <span className="text-[var(--color-ink-soft)]">({crowdWord(day.level.level)})</span>{' '}
            <CrowdMark level={day.level} today={today} />
          </>
        ) : day.resortLevel !== null ? (
          <>
            <strong>How busy: about {day.resortLevel}</strong>{' '}
            <span className="text-[var(--color-ink-soft)]">across the parks</span>
          </>
        ) : (
          <span className="text-[var(--color-ink-soft)]">How busy: not known yet.</span>
        )}
        {day.quietest && (!inPark || day.quietest.park !== day.park) ? (
          <span className="block text-xs text-[var(--color-ink-soft)]">
            Quietest that day: {PARK_LABELS[day.quietest.park]} ({day.quietest.level}).
          </span>
        ) : null}
      </p>
      <p className="mt-1 text-sm">
        <WeatherWords weather={day.weather} today={today} />
      </p>

      {day.reservations.length > 0 ? (
        <ul className="mt-2 text-sm">
          {day.reservations.map((r) => (
            <li key={r.id}>
              <span className="text-[var(--color-ink-soft)]">{r.time ?? 'any time'}</span> · {r.name}
              {r.confirmation ? <span className="text-xs text-[var(--color-ink-soft)]"> · #{r.confirmation}</span> : null}
            </li>
          ))}
        </ul>
      ) : null}

      {editable && day.day ? (
        <details className="mt-4">
          <summary className="cursor-pointer text-xs text-[var(--color-accent)]">Plan this day</summary>
          <form action={updateTripDayAction} className="mt-2 space-y-2">
            <input type="hidden" name="trip_id" value={tripId} />
            <input type="hidden" name="day_id" value={day.day.id} />
            <input type="hidden" name="park_was" value={day.day.park} />
            <label className="block text-xs text-[var(--color-ink-soft)]">
              {held ? 'Where (held by the Lightning Lane; change that reservation to move it)' : 'Where (a change here is your pick, and the plan keeps it)'}
              <select name="park" defaultValue={day.day.park} disabled={held} className={input}>
                {TRIP_PARKS.map((p) => (
                  <option key={p} value={p}>
                    {PARK_LABELS[p]}
                  </option>
                ))}
                {yourPick ? <option value="plan">Let the plan choose</option> : null}
              </select>
            </label>
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" name="rope_drop" defaultChecked={day.day.plan.ropeDrop} />
              Rope drop (be at the gate before it opens)
            </label>
            <label className="block text-xs text-[var(--color-ink-soft)]">
              Notes
              <textarea name="notes" rows={2} defaultValue={day.day.plan.notes} placeholder="Fireworks at 9. Nap after lunch." className={input} />
            </label>
            <button type="submit" className={smallButton}>
              Save the day
            </button>
          </form>
          <form action={typeCrowdLevelAction} className="mt-4 flex items-end gap-2">
            <input type="hidden" name="trip_id" value={tripId} />
            <input type="hidden" name="date" value={day.date} />
            <input type="hidden" name="park" value={levelPark} />
            <label className="min-w-0 flex-1 text-xs text-[var(--color-ink-soft)]">
              Or type how busy {inPark ? PARK_LABELS[day.park] : 'the parks are'} (1 quiet to 10 packed)
              <input name="level" inputMode="numeric" placeholder="6" className={input} />
            </label>
            <button type="submit" className={smallButton}>
              Use it
            </button>
          </form>
        </details>
      ) : null}
    </Card>
  )
}

function ReservationFields({ reservation, tripStart, lines }: { reservation?: TripReservation; tripStart: string; lines: TripLine[] }) {
  return (
    <>
      <label className="block text-xs text-[var(--color-ink-soft)]">
        What
        <input name="name" required defaultValue={reservation?.name ?? ''} placeholder="Chef Mickey's" className={input} />
      </label>
      <div className="grid grid-cols-2 gap-2">
        <label className="block text-xs text-[var(--color-ink-soft)]">
          Kind
          <select name="kind" defaultValue={reservation?.kind ?? 'dining'} className={input}>
            {RESERVATION_KINDS.map((k) => (
              <option key={k} value={k}>
                {RESERVATION_KIND_LABELS[k]}
              </option>
            ))}
          </select>
        </label>
        <label className="block text-xs text-[var(--color-ink-soft)]">
          Where
          <select name="park" defaultValue={reservation?.park ?? ''} className={input}>
            <option value="">Not in a park</option>
            {TRIP_PARKS.filter((p) => p !== 'rest' && p !== 'travel').map((p) => (
              <option key={p} value={p}>
                {PARK_LABELS[p]}
              </option>
            ))}
          </select>
        </label>
        <label className="block text-xs text-[var(--color-ink-soft)]">
          Date
          <input name="date" type="date" required defaultValue={reservation?.date ?? tripStart} className={input} />
        </label>
        <label className="block text-xs text-[var(--color-ink-soft)]">
          Time
          <input name="time" type="time" defaultValue={reservation?.time ?? ''} className={input} />
        </label>
        <label className="block text-xs text-[var(--color-ink-soft)]">
          Confirmation number
          <input name="confirmation" defaultValue={reservation?.confirmation ?? ''} className={input} />
        </label>
        <label className="block text-xs text-[var(--color-ink-soft)]">
          How many people
          <input name="party" inputMode="numeric" defaultValue={reservation?.party ?? 1} className={input} />
        </label>
        <label className="block text-xs text-[var(--color-ink-soft)]">
          Cost each (optional)
          <input name="per_person" inputMode="decimal" defaultValue={reservation?.perPersonCents != null ? dollarsForInput(reservation.perPersonCents) : ''} placeholder="65" className={input} />
        </label>
        <label className="block text-xs text-[var(--color-ink-soft)]">
          Counted in
          <select name="line_id" defaultValue={reservation?.lineId ?? ''} className={input}>
            <option value="">No part of the trip yet</option>
            {lines.map((l) => (
              <option key={l.id} value={l.id}>
                {l.label}
              </option>
            ))}
          </select>
        </label>
      </div>
      <label className="block text-xs text-[var(--color-ink-soft)]">
        Note
        <input name="note" defaultValue={reservation?.note ?? ''} placeholder="Ask for a window table" className={input} />
      </label>
    </>
  )
}

function ReservationRow({
  reservation: r,
  tripId,
  editable,
  lines,
  lineName,
}: {
  reservation: TripReservation
  tripId: string
  editable: boolean
  lines: TripLine[]
  lineName: string | null
}) {
  const cost = reservationCostCents(r)
  return (
    <li className="py-2 first:pt-0 last:pb-0">
      <div className="flex items-baseline justify-between gap-4 text-sm">
        <span className="min-w-0">
          <span className="text-[var(--color-ink-soft)]">
            {shortDate(r.date)}
            {r.time ? ` ${r.time}` : ''}
          </span>{' '}
          · {r.name}
        </span>
        {cost > 0 ? (
          <span className="shrink-0 text-right">
            <Money cents={cost} className="font-medium" />
            <span className="block text-xs text-[var(--color-ink-soft)]">{lineName ? `counted in ${lineName}` : 'not counted anywhere'}</span>
          </span>
        ) : null}
      </div>
      <p className="text-xs text-[var(--color-ink-soft)]">
        {RESERVATION_KIND_LABELS[r.kind]}
        {r.park ? ` · ${PARK_LABELS[r.park]}` : ''}
        {r.party !== 1 ? ` · ${r.party} people` : ''}
        {r.confirmation ? ` · #${r.confirmation}` : ' · no confirmation yet'}
        {r.note ? ` · ${r.note}` : ''}
      </p>
      {editable ? (
        <details className="mt-1">
          <summary className="cursor-pointer text-xs text-[var(--color-accent)]">Change</summary>
          <form action={updateReservationAction} className="mt-2 space-y-2">
            <input type="hidden" name="trip_id" value={tripId} />
            <input type="hidden" name="reservation_id" value={r.id} />
            <ReservationFields reservation={r} tripStart={r.date} lines={lines} />
            <div className="flex items-center gap-4">
              <button type="submit" className={smallButton}>
                Save
              </button>
            </div>
          </form>
          <form action={removeReservationAction} className="mt-2">
            <input type="hidden" name="trip_id" value={tripId} />
            <input type="hidden" name="reservation_id" value={r.id} />
            <button type="submit" className="text-xs text-[var(--color-behind)] underline underline-offset-4">
              Take this off
            </button>
          </form>
        </details>
      ) : null}
    </li>
  )
}

function LineRow({
  line,
  tripId,
  today,
  editable,
  accounts,
}: {
  line: TripLine
  tripId: string
  today: string
  editable: boolean
  accounts: (ReserveAccount & { writable: boolean })[]
}) {
  const total = lineTotalCents(line)
  const stale = line.source === 'quote' && referenceFreshness({ asOf: line.asOf }, today).stale
  const account = line.reserveAccountId ? accounts.find((a) => a.id === line.reserveAccountId) : null
  return (
    <li className="py-2 first:pt-0 last:pb-0">
      <div className="flex items-baseline justify-between gap-4 text-sm">
        <span className="min-w-0">
          {line.label}
          {line.quantity !== 1 ? (
            <span className="text-[var(--color-ink-soft)]">
              {' '}
              × {line.quantity}
            </span>
          ) : null}
        </span>
        <span className="shrink-0 font-medium">
          {total === 0 && line.category !== 'promotion' ? <span className="text-[var(--color-caution)]">needs a figure</span> : <Money cents={total} />}
        </span>
      </div>
      <p className="text-xs text-[var(--color-ink-soft)]">
        {line.quantity !== 1 ? (
          <>
            <Money cents={line.unitAmountCents} /> each,{' '}
          </>
        ) : null}
        {describeSource(line, today)} · due {humanDate(line.dueDate)}
        {account ? ` · from ${account.name}` : ''}
        {stale ? (
          <>
            {' '}
            <Pill tone="caution">over six months old</Pill>
          </>
        ) : null}
        {line.note && !line.note.startsWith('applies:') && !line.note.startsWith('http') ? ` · ${line.note}` : ''}
      </p>
      {editable ? (
        <details className="mt-1">
          <summary className="cursor-pointer text-xs text-[var(--color-accent)]">Change</summary>
          <form action={updateTripLineAction} className="mt-2 space-y-2">
            <input type="hidden" name="trip_id" value={tripId} />
            <input type="hidden" name="line_id" value={line.id} />
            <input type="hidden" name="category" value={line.category} />
            <div className="grid grid-cols-2 gap-2">
              <label className="block text-xs text-[var(--color-ink-soft)]">
                {line.category === 'promotion' ? 'Off' : 'Each'}
                <input name="unit_amount" inputMode="decimal" defaultValue={dollarsForInput(Math.abs(line.unitAmountCents))} className={input} />
              </label>
              <label className="block text-xs text-[var(--color-ink-soft)]">
                How many
                <input name="quantity" inputMode="numeric" defaultValue={line.quantity} className={input} />
              </label>
              <label className="block text-xs text-[var(--color-ink-soft)]">
                Due
                <input name="due_date" type="date" defaultValue={line.dueDate} className={input} />
              </label>
              <label className="block text-xs text-[var(--color-ink-soft)]">
                From
                <select name="reserve_account" defaultValue={line.reserveAccountId ?? ''} className={input}>
                  <option value="">The trip&apos;s account</option>
                  {accounts.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.name}
                    </option>
                  ))}
                </select>
              </label>
            </div>
            {line.category !== 'promotion' ? (
              <label className="block text-xs text-[var(--color-ink-soft)]">
                Note
                <input name="note" defaultValue={line.note ?? ''} placeholder="Where the figure came from" className={input} />
              </label>
            ) : null}
            <div className="flex items-center gap-4">
              <button type="submit" className={smallButton}>
                Save
              </button>
            </div>
          </form>
          <form action={removeTripLineAction} className="mt-2">
            <input type="hidden" name="trip_id" value={tripId} />
            <input type="hidden" name="line_id" value={line.id} />
            <button type="submit" className="text-xs text-[var(--color-behind)] underline underline-offset-4">
              Take this part off
            </button>
          </form>
        </details>
      ) : null}
    </li>
  )
}

/** The choices behind a way of doing it, for adding one or changing one. */
function ChoiceFields({
  choices,
  name,
  maxParkDays,
  daysParkDays,
}: {
  choices?: VariantChoices
  name?: string
  maxParkDays: number
  /** The park days the trip's days lay out (D70, proposed). */
  daysParkDays: number
}) {
  const promo = choices?.promotion
  const fromDays = Math.min(daysParkDays, maxParkDays)
  // A new way follows the days when they lay out any park days; a way already made keeps what it had.
  const follow = choices ? choices.parkDaysFollowDays === true : daysParkDays > 0
  return (
    <>
      <label className="block text-sm font-medium">
        What to call this way
        <input name="name" required defaultValue={name ?? ''} placeholder="Drive and stay at Pop" className={input} />
      </label>
      <div className="grid grid-cols-2 gap-2">
        <label className="block text-xs text-[var(--color-ink-soft)]">
          Getting there
          <select name="travel" defaultValue={choices?.travel ?? 'drive'} className={input}>
            <option value="drive">Drive</option>
            <option value="fly">Fly</option>
          </select>
        </label>
        <label className="block text-xs text-[var(--color-ink-soft)]">
          Where we stay
          <select name="lodging" defaultValue={choices?.lodging ?? 'disney_resort'} className={input}>
            <option value="disney_resort">Disney resort</option>
            <option value="dvc_rental">DVC rental</option>
            <option value="rental">House or condo rental</option>
          </select>
        </label>
        <label className="block text-xs text-[var(--color-ink-soft)]">
          Lightning Lane
          <select name="lightning_lane" defaultValue={choices?.lightningLane ?? 'none'} className={input}>
            <option value="none">None</option>
            <option value="multi_pass">Multi Pass</option>
            <option value="premier">Premier Pass</option>
          </select>
        </label>
        <label className="block text-xs text-[var(--color-ink-soft)]">
          Food
          <select name="dining" defaultValue={choices?.dining ?? 'out_of_pocket'} className={input}>
            <option value="out_of_pocket">Out of pocket</option>
            <option value="plan">Dining plan (Disney resort only)</option>
          </select>
        </label>
        <div className="block text-xs text-[var(--color-ink-soft)]">
          <label className="flex items-center gap-2">
            <input name="park_days_follow" type="checkbox" defaultChecked={follow} />
            Park days from our days: {fromDays}
          </label>
          <label className="mt-1 block">
            Or this many
            <input name="park_days" type="number" min={0} max={maxParkDays} defaultValue={choices?.parkDays ?? (daysParkDays > 0 ? fromDays : Math.min(4, maxParkDays))} className={input} />
          </label>
        </div>
      </div>
      <details open={Boolean(promo)}>
        <summary className="cursor-pointer text-xs text-[var(--color-ink-soft)]">A deal (optional)</summary>
        <div className="mt-2 grid grid-cols-2 gap-2">
          <label className="col-span-2 block text-xs text-[var(--color-ink-soft)]">
            Name
            <input name="promo_name" defaultValue={promo?.name ?? ''} placeholder="Summer room offer" className={input} />
          </label>
          <label className="block text-xs text-[var(--color-ink-soft)]">
            Percent off
            <input name="promo_percent" inputMode="decimal" defaultValue={promo?.percentOffBasisPoints !== undefined ? promo.percentOffBasisPoints / 100 : ''} placeholder="25" className={input} />
          </label>
          <label className="block text-xs text-[var(--color-ink-soft)]">
            Or amount off
            <input name="promo_amount" inputMode="decimal" defaultValue={promo?.amountOffCents !== undefined ? dollarsForInput(promo.amountOffCents) : ''} placeholder="500" className={input} />
          </label>
          <label className="block text-xs text-[var(--color-ink-soft)]">
            Applies to
            <select name="promo_category" defaultValue={promo?.appliesToCategory ?? 'lodging'} className={input}>
              {TRIP_LINE_CATEGORIES.filter((c) => c !== 'promotion' && c !== 'contingency').map((category: TripLineCategory) => (
                <option key={category} value={category}>
                  {CATEGORY_LABELS[category]}
                </option>
              ))}
            </select>
          </label>
          <label className="block text-xs text-[var(--color-ink-soft)]">
            Book by
            <input name="promo_book_by" type="date" defaultValue={promo?.bookBy ?? ''} className={input} />
          </label>
        </div>
      </details>
    </>
  )
}
