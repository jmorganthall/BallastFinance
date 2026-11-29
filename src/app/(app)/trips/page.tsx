/**
 * Trips (PRD §16): every trip being priced, a new one, and the household's
 * usual figures and home. A trip is a price tag and a due date on its way to
 * becoming a plan; this screen only renders what the engine reads.
 */

import Link from 'next/link'
import { requireEngine } from '@/server/session'
import { Card, Empty, humanDate, Money, PageHeader, Pill, Problem } from '@/components/ui'
import {
  addSchoolDayOffAction,
  createTripAction,
  discardCrowdPullAction,
  discardSchoolCalendarAction,
  keepCrowdPullAction,
  refreshParkDataAction,
  keepSchoolCalendarAction,
  readSchoolCalendarSourceAction,
  removeSchoolDayOffAction,
  saveSchoolYearDaysAction,
  saveBlackoutDatesAction,
  saveHomeAddressAction,
  saveParkDataSourcesAction,
  saveReferencePricesAction,
  saveSchoolCalendarSourcesAction,
  saveWeekSettingsAction,
  saveUsualPartyAction,
  discardLodgingPullAction,
  keepLodgingPullAction,
  readLodgingPasteAction,
  pullLodgingPageAction,
  setLodgingPullAction,
  setPointsPullAction,
  pullPointChartsAction,
  keepPointsPullAction,
  discardPointsPullAction,
  removeLodgingQuoteAction,
  typeLodgingQuoteAction,
} from '@/server/actions'
import { readerEnabled } from '@/server/reader'
import {
  addDays,
  TripDataError,
  crowdPullSummary,
  dollarsForInput,
  easyStretchField,
  importanceOf,
  IMPORTANCES,
  IMPORTANCE_WORDS,
  weightsSentence,
  headCount,
  homeIsLocated,
  layoutFromCode,
  PARK_LABELS,
  ADD_ON_PARKS,
  LIGHTNING_LANE_CHOICES,
  LIGHTNING_LANE_WORDS,
  travelersFromParty,
  parseParkDays,
  ratesPullSummary,
  POINTS_CREDIT,
  RESORTINGS_CREDIT,
  stayKey,
  stayWords,
  percentForInput,
  referenceFreshness,
  shortDate,
  sourceName,
  tripStage,
  weekdayName,
  type SchoolCalendarSourceKind,
  type SchoolDayOff,
  type Trip,
  type TripStage,
} from '@/domain'
import { TravelerFields } from './traveler-fields'
import { PartyFields } from './party-fields'
import { CarFields } from './car-fields'
import { ParkCalendar } from './park-calendar'
import { ExploreSection } from './explore'
import { ExplorerSection } from './explorer'

export const dynamic = 'force-dynamic'

const input =
  'mt-1 w-full rounded-lg border border-[var(--color-line)] bg-[var(--color-surface)] px-3 py-2 text-base text-[var(--color-ink)]'
const primaryButton = 'w-full rounded-lg bg-[var(--color-accent)] px-4 py-2 text-sm font-medium text-[var(--color-on-fill)]'
const secondaryButton = 'w-full rounded-lg border border-[var(--color-line)] px-4 py-2 text-sm font-medium'
const sectionTitle = 'mb-4 mt-8 text-sm font-semibold uppercase tracking-wide text-[var(--color-ink-soft)]'
const smallButton = 'rounded-lg border border-[var(--color-line)] px-3 py-2 text-sm font-medium'

/** The three questions behind the score (D25), each answered A lot / Some / A little / Not at all. */
const WEIGHT_QUESTIONS: readonly { key: 'busy' | 'price' | 'school'; field: string; label: string }[] = [
  { key: 'busy', field: 'weight_busy', label: 'Quiet parks' },
  { key: 'price', field: 'weight_price', label: 'A cheap stay' },
  { key: 'school', field: 'weight_school', label: 'Missing no school' },
]

const SOURCE_KIND_WORDS: Record<SchoolCalendarSourceKind, string> = { ical: 'Calendar feed (.ics)', pdf: 'PDF', page: 'Web page' }

/** Where a day off came from, in a word or two. */
function dayOffSourceName(source: string): string {
  if (source === 'typed') return 'typed'
  if (source === 'ical') return 'from the feed'
  if (source.startsWith('read:')) return 'read from the document'
  return source
}

/** Under a first or last day of school: where it came from, or, while nobody has said, what it is counted from (D59); asked for when the other end alone counts nothing. */
function schoolYearEndWords(stated: { date: string; source: string } | null, guess: string | null, which: 'first' | 'last', askForIt: boolean): string {
  if (!stated && askForIt) return `Add the ${which} day too: until both are set, this year is not counted`
  if (stated) {
    const words = dayOffSourceName(stated.source)
    return words.charAt(0).toUpperCase() + words.slice(1)
  }
  if (guess) return `Not set: counted from the ${which} day off, ${weekdayName(guess).slice(0, 3)} ${shortDate(guess)}`
  return 'Not set'
}

function bySchoolYear(days: readonly SchoolDayOff[]): { schoolYear: string; days: SchoolDayOff[] }[] {
  const groups = new Map<string, SchoolDayOff[]>()
  for (const d of days) groups.set(d.schoolYear, [...(groups.get(d.schoolYear) ?? []), d])
  return [...groups].map(([schoolYear, list]) => ({ schoolYear, days: list })).sort((a, b) => a.schoolYear.localeCompare(b.schoolYear))
}

const STAGE_BADGES: Record<TripStage, { tone: 'neutral' | 'accent' | 'ahead'; label: string }> = {
  put_away: { tone: 'neutral', label: 'Put away' },
  plan: { tone: 'ahead', label: 'A plan now' },
  working: { tone: 'accent', label: 'Working it out' },
}

function tripStatus(trip: Trip): { tone: 'neutral' | 'accent' | 'ahead'; label: string } {
  return STAGE_BADGES[tripStage(trip)]
}

export default async function TripsPage({
  searchParams,
}: {
  searchParams: Promise<{
    error?: string
    saved?: string
    month?: string
    day?: string
    refreshed?: string
    start?: string
    end?: string
    name?: string
    layout?: string
    parks?: string
    stay?: string
    drive?: string
    from?: string
    to?: string
    days?: string
    brand?: string
    area?: string
    tier?: string
    way?: string
    resort?: string
    under?: string
    definite?: string
  }>
}) {
  const {
    error,
    saved,
    month: monthParam,
    day: dayParam,
    refreshed,
    start: startParam,
    end: endParam,
    name: nameParam,
    layout: layoutParam,
    parks: parksParam,
    stay: stayParam,
    drive: driveParam,
    ...explorerParams
  } = await searchParams
  const { engine } = await requireEngine()
  const [trips, prices, home, blackouts, today, daysOff, schoolYears, calendarSources, pendingCalendar, horizonMonths, weekWeights, outlookUrl, waitParkNames, pendingCrowds, carOptions] =
    await Promise.all([
      engine.listTrips(),
      engine.referencePrices(),
      engine.homeLocation(),
      engine.blackoutDates(),
      Promise.resolve(engine.today()),
      engine.schoolDaysOff(),
      engine.schoolYearsAhead(),
      engine.schoolCalendarSources(),
      engine.pendingSchoolCalendar(),
      engine.horizonMonths(),
      engine.weekWeights(),
      engine.outlookUrl(),
      engine.waitParkNames(),
      engine.pendingCrowdPull(),
      engine.newTripCarOptions(),
    ])
  const readerOn = readerEnabled()
  const open = trips.filter((t) => !t.retiredAt)
  const putAway = trips.filter((t) => t.retiredAt)
  const stale = prices.filter((p) => referenceFreshness(p, today).stale)

  // The calendar (D29): this month unless the URL says another; a tapped day offers to start a trip there.
  const month = monthParam && /^\d{4}-(0[1-9]|1[0-2])$/.test(monthParam) ? monthParam : today.slice(0, 7)
  // Explore (D55): the park days asked for in the address, else the family's usual; its ranking shades the strip and numbers the month.
  const parkDays = parseParkDays(parksParam)
  // The trip explorer (D68): whole trips by car, every Disney resort, narrowed by the chips in the address. A search it can't read says why in its own section.
  const [explored, explorer, homeDrive, lodgingPull, quotes, stays, lodgingPullOn, pointsPull, pointsPullOn, usualParty, addOns] = await Promise.all([
    engine.explore({ parkDays, stay: stayParam ?? null }),
    engine.exploreOptions(explorerParams).catch((e: unknown) => (e instanceof TripDataError ? e.message : Promise.reject(e))),
    engine.homeDrive(),
    engine.pendingLodgingPull(),
    engine.lodgingQuotes(),
    engine.lodgingStays(),
    engine.lodgingPullOn(),
    engine.pendingPointsPull(),
    engine.pointsPullOn(),
    engine.usualParty(),
    engine.tripAddOns(),
  ])
  const stayChoices = stays.includes(stayKey(explored.shape.stay)) ? stays : [...stays, stayKey(explored.shape.stay)]
  const ranks: Record<string, number> = {}
  explored.top.forEach((w, i) => {
    ranks[w.startDate] ??= i + 1
  })
  const lookedUp = /^\d+:\d+$/.test(driveParam ?? '') ? { miles: Number(driveParam!.split(':')[0]), minutes: Number(driveParam!.split(':')[1]) } : null
  const [calendar, year] = await Promise.all([engine.calendarMonth(month), engine.calendarYear('wdw', explored.startSteps)])
  const isDate = (d: string | undefined): d is string => !!d && /^\d{4}-\d{2}-\d{2}$/.test(d)
  const tappedDay = isDate(dayParam) ? dayParam : null
  const calendarHref = (m: string, d?: string) => `/trips?month=${m}${d ? `&day=${d}` : ''}#calendar`
  const newTripStart = isDate(startParam) ? startParam : ''
  const newTripEnd = isDate(endParam) ? endParam : ''
  const newTripLayout = newTripStart && newTripEnd ? layoutFromCode(newTripStart, newTripEnd, layoutParam) : null

  return (
    <>
      <PageHeader title="Trips" subtitle="Price a trip, pick a way to do it, and add it to Plans in one tap." />

      {error ? (
        <Problem className="mb-4">{error}</Problem>
      ) : saved === 'home' ? (
        <p className="mb-4 rounded-xl bg-[var(--color-ahead-soft)] p-3 text-sm text-[var(--color-ahead)]">
          Home saved{home?.resolvedName ? ` and found on the map: ${home.resolvedName}` : ''}.
        </p>
      ) : saved ? (
        <p className="mb-4 rounded-xl bg-[var(--color-ahead-soft)] p-3 text-sm text-[var(--color-ahead)]">Saved.</p>
      ) : null}

      {open.length === 0 ? (
        <Empty title="No trips yet.">
          <p>Start one below: dates and who is going. Then try a few ways to do it, side by side.</p>
        </Empty>
      ) : (
        <ul className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {open.map((trip) => {
            const status = tripStatus(trip)
            const heads = headCount(trip.travelers)
            return (
              <li key={trip.id}>
                <Link href={`/trips/${trip.id}`}>
                  <Card>
                    <div className="flex items-start justify-between gap-4">
                      <h2 className="font-semibold">{trip.name}</h2>
                      <Pill tone={status.tone}>{status.label}</Pill>
                    </div>
                    <p className="mt-2 text-sm text-[var(--color-ink-soft)]">
                      {humanDate(trip.startDate)} to {humanDate(trip.endDate)} · {heads.everyone} going
                      {heads.infants > 0 ? ` (${heads.infants} under 3)` : ''}
                    </p>
                  </Card>
                </Link>
              </li>
            )
          })}
        </ul>
      )}

      <h2 id="calendar" className={sectionTitle}>
        Look at the year
      </h2>
      <Card>
        {refreshed ? <p className="mb-4 rounded-xl bg-[var(--color-ahead-soft)] p-3 text-sm text-[var(--color-ahead)]">{refreshed}</p> : null}
        {pendingCrowds ? (
          <div className="mb-4 rounded-xl bg-[var(--color-accent-soft)] p-3 text-sm">
            <p className="font-semibold">How busy, as {pendingCrowds.label} sees it</p>
            <p className="mt-1">
              {pendingCrowds.levels.length} park-days read for {pendingCrowds.months.join(', ')}, fetched {humanDate(pendingCrowds.fetchedOn)}. Keep them? A level
              you typed yourself is always shown over these.
            </p>
            <ul className="mt-2 text-xs text-[var(--color-ink-soft)]">
              {crowdPullSummary(pendingCrowds.levels).map((s) => (
                <li key={s.park}>
                  {s.label}: {s.days} days, {shortDate(s.from)} to {shortDate(s.to)}, how busy {s.lowest} to {s.highest}
                </li>
              ))}
              {pendingCrowds.notes.map((n) => (
                <li key={n}>{n}</li>
              ))}
            </ul>
            <div className="mt-4 flex gap-2">
              <form action={keepCrowdPullAction} className="flex-1">
                <input type="hidden" name="month" value={month} />
                <button type="submit" className={secondaryButton}>
                  Keep these
                </button>
              </form>
              <form action={discardCrowdPullAction} className="flex-1">
                <input type="hidden" name="month" value={month} />
                <button type="submit" className={secondaryButton}>
                  Not now
                </button>
              </form>
            </div>
          </div>
        ) : null}
        <ParkCalendar
          calendar={calendar}
          year={year}
          today={today}
          selected={tappedDay}
          monthHref={(m) => calendarHref(m)}
          dayHref={(d) => calendarHref(month, d)}
          ranks={ranks}
          refresh={
            <form action={refreshParkDataAction}>
              <input type="hidden" name="month" value={month} />
              <button type="submit" className={smallButton}>
                Refresh park data
              </button>
            </form>
          }
        >
          {tappedDay ? (
            <Link href={`/trips?start=${tappedDay}&end=${addDays(tappedDay, 6)}#new-trip`} className={smallButton + ' inline-block'}>
              Start a trip on {shortDate(tappedDay)}
            </Link>
          ) : null}
        </ParkCalendar>
      </Card>

      <h2 id="explore" className={sectionTitle}>
        Best times to go
      </h2>
      <Card>
        <ExploreSection result={explored} parks={parkDays ? parksParam!.trim() : null} drive={homeDrive} lookedUp={lookedUp} judged={weightsSentence(weekWeights)} />
      </Card>

      <h2 id="explorer" className={sectionTitle}>
        Trip explorer
      </h2>
      <Card>
        {typeof explorer === 'string' ? (
          <div>
            <Problem>{explorer}</Problem>
            <Link href="/trips#explorer" className={smallButton + ' mt-3 inline-block'}>
              Start the search over
            </Link>
          </div>
        ) : (
          <ExplorerSection view={explorer} />
        )}
      </Card>

      {/* Wide screens: the calendar across the page, the rest in columns (D48). */}
      <div data-wide="" className="lg:columns-2 lg:gap-6 2xl:columns-3">
        <section className="break-inside-avoid pt-8 empty:hidden [&>h2:first-child]:mt-0">
          <h2 id="new-trip" className={sectionTitle}>
            New trip
          </h2>
          <Card>
            <form action={createTripAction} className="space-y-4">
              <label className="block text-sm font-medium">
                What to call it
                <input name="name" required placeholder="Disney, June 2027" defaultValue={newTripLayout ? (nameParam ?? '') : ''} className={input} />
              </label>
              <div className="grid grid-cols-2 gap-4">
                <label className="block text-sm font-medium">
                  First day
                  <input name="start_date" type="date" required defaultValue={newTripStart} className={input} />
                </label>
                <label className="block text-sm font-medium">
                  Last day
                  <input name="end_date" type="date" required defaultValue={newTripEnd} className={input} />
                </label>
              </div>
              {newTripLayout ? (
                <p className="rounded-lg bg-[var(--color-accent-soft)] p-2 text-xs">
                  <input type="hidden" name="layout" value={layoutParam} />
                  From the best times to go: the days come laid out, travel days and park days, and the trip&apos;s page can choose the parks. Change the dates and
                  the usual days are used instead.
                </p>
              ) : null}
              <TravelerFields initial={travelersFromParty(usualParty)} />
              <CarFields options={carOptions} car="" seats="" />
              <p className="text-xs text-[var(--color-ink-soft)]">
                The car is only for pricing the drive. Pick no car if you would fly.
                {home
                  ? homeIsLocated(home)
                    ? ` Home is ${home.label}, from the settings below.`
                    : ` Home is ${home.label}, but it has not been found on the map yet, so the drive will wait.`
                  : ' Set where home is below so the drive can be looked up.'}
              </p>
              <button type="submit" className={primaryButton}>
                Start the trip
              </button>
            </form>
          </Card>
        </section>

        <section className="break-inside-avoid pt-8 empty:hidden [&>h2:first-child]:mt-0">
          {putAway.length > 0 ? (
            <>
              <h2 className={sectionTitle}>Put away</h2>
              <ul className="space-y-2">
                {putAway.map((trip) => (
                  <li key={trip.id} className="text-sm text-[var(--color-ink-soft)]">
                    <Link href={`/trips/${trip.id}`} className="underline underline-offset-4">
                      {trip.name}
                    </Link>{' '}
                    · {humanDate(trip.startDate)}
                  </li>
                ))}
              </ul>
            </>
          ) : null}
        </section>

        <section className="break-inside-avoid pt-8 empty:hidden [&>h2:first-child]:mt-0">
          <h2 className={sectionTitle}>Where home is</h2>
          <Card>
            <p className="mb-4 text-xs leading-snug text-[var(--color-ink-soft)]">
              For looking up the drive to Orlando. Type the address; saving finds it on the map once, through the public
              OpenStreetMap service, and keeps the spot. Nothing is sent anywhere except when you press save.
            </p>
            {home ? (
              <p className="mb-4 text-sm">
                {homeIsLocated(home) ? (
                  <>
                    <strong>{home.address ?? home.label}</strong>
                    {home.resolvedName ? (
                      <span className="block text-xs text-[var(--color-ink-soft)]">
                        Found on the map as {home.resolvedName}
                        {home.geocodedOn ? `, ${humanDate(home.geocodedOn)}` : ''}.
                      </span>
                    ) : (
                      <span className="block text-xs text-[var(--color-ink-soft)]">Saved as a spot on the map, before addresses were typed here.</span>
                    )}
                  </>
                ) : (
                  <>
                    <strong>{home.address ?? home.label}</strong>
                    <span className="block text-xs text-[var(--color-behind)]">
                      Not found on the map yet, so the drive cannot be looked up. Check the address and save it again.
                    </span>
                  </>
                )}
              </p>
            ) : null}
            <form action={saveHomeAddressAction} className="space-y-4">
              <label className="block text-sm font-medium">
                Address
                <input
                  name="address"
                  required
                  defaultValue={home?.address ?? ''}
                  placeholder="123 Main St, Springfield, IL 62701"
                  autoComplete="street-address"
                  className={input}
                />
              </label>
              <button type="submit" className={secondaryButton}>
                Save and find it on the map
              </button>
            </form>
          </Card>
        </section>

        <section className="break-inside-avoid pt-8 empty:hidden [&>h2:first-child]:mt-0">
          <h2 className={sectionTitle}>Weeks we cannot go</h2>
          <Card>
            <p className="mb-4 text-xs leading-snug text-[var(--color-ink-soft)]">
              School terms, work trips, the recital. A trip&apos;s &ldquo;When&rdquo; section flags any week that runs into
              one of these. Leave a row blank to drop it.
            </p>
            <form action={saveBlackoutDatesAction} className="space-y-2">
              {[...blackouts, { from: '', to: '', label: '' }, { from: '', to: '', label: '' }].map((b, i) => (
                <div key={i} className="grid grid-cols-[1fr_1fr_1.4fr] gap-2">
                  <label className="block text-xs text-[var(--color-ink-soft)]">
                    From
                    <input name="blackout_from" type="date" defaultValue={b.from} className={input} />
                  </label>
                  <label className="block text-xs text-[var(--color-ink-soft)]">
                    To
                    <input name="blackout_to" type="date" defaultValue={b.to} className={input} />
                  </label>
                  <label className="block text-xs text-[var(--color-ink-soft)]">
                    What
                    <input name="blackout_label" defaultValue={b.label} placeholder="School term" className={input} />
                  </label>
                </div>
              ))}
              <button type="submit" className={secondaryButton}>
                Save these weeks
              </button>
            </form>
          </Card>
        </section>

        <section className="break-inside-avoid pt-8 empty:hidden [&>h2:first-child]:mt-0">
          <h2 id="school" className={sectionTitle}>
            School calendar
          </h2>
          {pendingCalendar ? (
            <Card className="mb-4 bg-[var(--color-accent-soft)]">
              <h3 className="font-semibold">Days off school, as {pendingCalendar.label} lists them</h3>
              <p className="mt-1 text-sm">
                {pendingCalendar.items.length} {pendingCalendar.items.length === 1 ? 'day' : 'days'}
                {pendingCalendar.schoolYear ? ` for ${pendingCalendar.schoolYear}` : ''}, {dayOffSourceName(pendingCalendar.source)} on{' '}
                {humanDate(pendingCalendar.readOn)}. Look them over; nothing is a day off until you keep
                them.
                {pendingCalendar.source.startsWith('read:') ? ' The reader can misread a table, so check the dates against the document.' : ''}
              </p>
              {(pendingCalendar.yearDays ?? []).length > 0 ? (
                <ul className="mt-2 text-sm">
                  {(pendingCalendar.yearDays ?? []).map((d) => (
                    <li key={`${d.schoolYear}|${d.which}`}>
                      {d.which === 'first' ? 'First' : 'Last'} day of school for {d.schoolYear}: {weekdayName(d.date).slice(0, 3)} {shortDate(d.date)},{' '}
                      {d.date.slice(0, 4)} <span className="text-xs text-[var(--color-ink-soft)]">· {d.label}</span>
                    </li>
                  ))}
                </ul>
              ) : null}
              <ul className="mt-2 max-h-64 overflow-y-auto text-xs text-[var(--color-ink-soft)]">
                {pendingCalendar.items.map((d) => (
                  <li key={`${d.date}|${d.label}`}>
                    {weekdayName(d.date).slice(0, 3)} {shortDate(d.date)}, {d.date.slice(0, 4)} · {d.label}
                  </li>
                ))}
                {pendingCalendar.notes.map((n) => (
                  <li key={n} className="mt-1 italic">
                    {n}
                  </li>
                ))}
              </ul>
              <div className="mt-4 flex gap-2">
                <form action={keepSchoolCalendarAction} className="flex-1">
                  <button type="submit" className={secondaryButton}>
                    Keep these
                  </button>
                </form>
                <form action={discardSchoolCalendarAction} className="flex-1">
                  <button type="submit" className={secondaryButton}>
                    Not now
                  </button>
                </form>
              </div>
            </Card>
          ) : null}
          <Card>
            <h3 className="text-sm font-semibold">When school starts and ends</h3>
            <p className="mb-2 text-xs leading-snug text-[var(--color-ink-soft)]">
              Every day before the first day of school and after the last is summer: no school missed, and the calendar
              shades it. A district&apos;s calendar feed fills these in when it names them; what you type here stays.
            </p>
            <ul className="mb-4 divide-y divide-[var(--color-line)]">
              {schoolYears.map((y) => (
                <li key={y.schoolYear} className="py-2">
                  <form action={saveSchoolYearDaysAction} className="grid grid-cols-[1fr_1fr_auto] items-end gap-2">
                    <input type="hidden" name="school_year" value={y.schoolYear} />
                    <input type="hidden" name="first_day_was" value={y.first?.date ?? ''} />
                    <input type="hidden" name="last_day_was" value={y.last?.date ?? ''} />
                    <p className="col-span-3 text-xs font-semibold uppercase tracking-wide text-[var(--color-ink-soft)]">{y.schoolYear}</p>
                    <label className="block text-xs text-[var(--color-ink-soft)]">
                      First day of school
                      <input name="first_day" type="date" defaultValue={y.first?.date ?? ''} className={input} />
                      <span className="mt-0.5 block">{schoolYearEndWords(y.first, y.guessFirst, 'first', !y.counted && y.last !== null)}</span>
                    </label>
                    <label className="block text-xs text-[var(--color-ink-soft)]">
                      Last day of school
                      <input name="last_day" type="date" defaultValue={y.last?.date ?? ''} className={input} />
                      <span className="mt-0.5 block">{schoolYearEndWords(y.last, y.guessLast, 'last', !y.counted && y.first !== null)}</span>
                    </label>
                    <button type="submit" className={`${smallButton} self-start mt-4`}>
                      Save
                    </button>
                  </form>
                </li>
              ))}
            </ul>
            <h3 className="text-sm font-semibold">Days off school</h3>
            <p className="mb-4 text-xs leading-snug text-[var(--color-ink-soft)]">
              Days off school make long weekends, and a trip on a school day is a day missed. The best-weeks list on each trip
              uses both. Type the days, or point at the district&apos;s calendar below and read it in.
            </p>
            {daysOff.length === 0 ? (
              <p className="mb-4 text-sm text-[var(--color-ink-soft)]">
                No days off yet, so every weekday counts as school. Federal holidays are already known.
              </p>
            ) : (
              bySchoolYear(daysOff).map((group) => (
                <div key={group.schoolYear} className="mb-4">
                  <h3 className="text-xs font-semibold uppercase tracking-wide text-[var(--color-ink-soft)]">{group.schoolYear}</h3>
                  <ul className="mt-1 divide-y divide-[var(--color-line)]">
                    {group.days.map((d) => (
                      <li key={d.id} className="flex items-center justify-between gap-4 py-1.5 text-sm">
                        <span className="min-w-0">
                          {weekdayName(d.date).slice(0, 3)} {shortDate(d.date)}, {d.date.slice(0, 4)} · {d.label}
                          <span className="block text-xs text-[var(--color-ink-soft)]">{dayOffSourceName(d.source)}</span>
                        </span>
                        <form action={removeSchoolDayOffAction}>
                          <input type="hidden" name="day_off_id" value={d.id} />
                          <button type="submit" className="text-xs text-[var(--color-behind)] underline underline-offset-4">
                            Remove
                          </button>
                        </form>
                      </li>
                    ))}
                  </ul>
                </div>
              ))
            )}
            <form action={addSchoolDayOffAction} className="grid grid-cols-[1fr_1.4fr_0.8fr_auto] items-end gap-2">
              <label className="block text-xs text-[var(--color-ink-soft)]">
                Date
                <input name="date" type="date" required className={input} />
              </label>
              <label className="block text-xs text-[var(--color-ink-soft)]">
                What
                <input name="label" required placeholder="Teacher work day" className={input} />
              </label>
              <label className="block text-xs text-[var(--color-ink-soft)]">
                School year
                <input name="school_year" placeholder="2026-27" className={input} />
              </label>
              <button type="submit" className={smallButton}>
                Add
              </button>
            </form>

            <h3 className="mt-6 text-sm font-semibold">Where the calendar is</h3>
            <p className="mb-2 text-xs leading-snug text-[var(--color-ink-soft)]">
              A district&apos;s calendar feed is read straight in. A PDF or a web page has no fixed shape, so those go to the
              reader, which shows you what it found before anything is kept.
              {readerOn
                ? ''
                : ' The reader is off on this machine: add a reader key in the environment to read PDFs and pages.'}
            </p>
            {calendarSources.length > 0 ? (
              <ul className="mb-4 divide-y divide-[var(--color-line)]">
                {calendarSources.map((s, i) => (
                  <li key={`${s.url}|${i}`} className="flex items-center justify-between gap-4 py-2 text-sm">
                    <span className="min-w-0">
                      {s.label}
                      <span className="block truncate text-xs text-[var(--color-ink-soft)]">
                        {SOURCE_KIND_WORDS[s.kind]} · {s.url}
                      </span>
                    </span>
                    <form action={readSchoolCalendarSourceAction}>
                      <input type="hidden" name="source_index" value={i} />
                      <button type="submit" className={smallButton} disabled={s.kind !== 'ical' && !readerOn}>
                        Read it
                      </button>
                    </form>
                  </li>
                ))}
              </ul>
            ) : null}
            <form action={saveSchoolCalendarSourcesAction} className="space-y-2">
              {[...calendarSources, { label: '', url: '', kind: 'ical' as SchoolCalendarSourceKind }].map((s, i) => (
                <div key={i} className="grid grid-cols-[1fr_1.6fr_1fr] gap-2">
                  <label className="block text-xs text-[var(--color-ink-soft)]">
                    Name
                    <input name="source_label" defaultValue={s.label} placeholder="District calendar" className={input} />
                  </label>
                  <label className="block text-xs text-[var(--color-ink-soft)]">
                    Link
                    <input name="source_url" type="url" defaultValue={s.url} placeholder="https://" className={input} />
                  </label>
                  <label className="block text-xs text-[var(--color-ink-soft)]">
                    Kind
                    <select name="source_kind" defaultValue={s.kind} className={input}>
                      {(Object.keys(SOURCE_KIND_WORDS) as SchoolCalendarSourceKind[]).map((kind) => (
                        <option key={kind} value={kind}>
                          {SOURCE_KIND_WORDS[kind]}
                        </option>
                      ))}
                    </select>
                  </label>
                </div>
              ))}
              <button type="submit" className={secondaryButton}>
                Save the calendar links
              </button>
            </form>
          </Card>
        </section>

        <section className="break-inside-avoid pt-8 empty:hidden [&>h2:first-child]:mt-0">
          <h2 id="best-weeks" className={sectionTitle}>
            How we like to go
          </h2>
          <Card>
            <p className="mb-4 text-xs leading-snug text-[var(--color-ink-soft)]">
              The best times to go above are trips of this shape: park days with a travel day each side. A drive longer than an easy stretch
              can leave the evening before and finish in the morning; when a travel day would cost school, that makes the first day a quick park
              day. Each trip also lists its ten best weeks of its own length. A week you cannot go is left out.
            </p>
            <form action={saveWeekSettingsAction} className="grid grid-cols-2 gap-2 sm:grid-cols-4">
              <label className="block text-xs text-[var(--color-ink-soft)]">
                Fewest park days
                <input name="park_days_min" inputMode="numeric" defaultValue={explored.shape.parkDaysMin} className={input} />
              </label>
              <label className="block text-xs text-[var(--color-ink-soft)]">
                Most park days
                <input name="park_days_max" inputMode="numeric" defaultValue={explored.shape.parkDaysMax} className={input} />
              </label>
              <label className="block text-xs text-[var(--color-ink-soft)]">
                Adult drivers
                <input name="adult_drivers" inputMode="numeric" defaultValue={explored.shape.adultDrivers} className={input} />
              </label>
              <label className="block text-xs text-[var(--color-ink-soft)]">
                Easy stretch, hours
                <input
                  name="easy_stretch_hours"
                  inputMode="decimal"
                  defaultValue={easyStretchField(explored.shape).typed}
                  placeholder={easyStretchField(explored.shape).usual}
                  className={input}
                />
              </label>
              <label className="col-span-2 flex items-center gap-2 text-sm sm:col-span-4">
                <input type="checkbox" name="split_when_free" defaultChecked={explored.shape.splitWhenFree} />
                Split a long drive whenever it costs nothing
              </label>
              <label className="col-span-2 block text-xs text-[var(--color-ink-soft)] sm:col-span-4">
                Where we usually stay, for what a night costs
                <select name="stay" defaultValue={stayKey(explored.shape.stay)} className={input}>
                  {(stayChoices.length > 0 ? stayChoices : ['all']).map((k) => (
                    <option key={k} value={k}>
                      {stayWords(k)}
                    </option>
                  ))}
                </select>
              </label>
              <label className="block text-xs text-[var(--color-ink-soft)]">
                Months ahead
                <input name="horizon_months" inputMode="numeric" defaultValue={horizonMonths} className={input} />
              </label>
              <div className="col-span-2 space-y-2 sm:col-span-4">
                <p className="text-sm font-medium">How much does each matter?</p>
                {WEIGHT_QUESTIONS.map((q) => (
                  <fieldset key={q.field} className="flex flex-wrap items-center gap-x-4 gap-y-1">
                    <legend className="float-left w-40 text-sm">{q.label}</legend>
                    <div className="flex flex-wrap gap-1">
                      {IMPORTANCES.map((level) => (
                        <label key={level} className="cursor-pointer">
                          <input
                            type="radio"
                            name={q.field}
                            value={level}
                            defaultChecked={importanceOf(weekWeights[q.key]) === level}
                            className="peer sr-only"
                          />
                          <span className="inline-block rounded-full border border-[var(--color-line)] px-3 py-1 text-sm peer-checked:border-[var(--color-accent)] peer-checked:bg-[var(--color-accent-soft)] peer-checked:font-medium peer-focus-visible:ring-2 peer-focus-visible:ring-[var(--color-accent)]">
                            {IMPORTANCE_WORDS[level]}
                          </span>
                        </label>
                      ))}
                    </div>
                  </fieldset>
                ))}
                <p className="rounded-lg bg-[var(--color-accent-soft)] p-2 text-xs">{weightsSentence(weekWeights)}</p>
              </div>
              <button type="submit" className={secondaryButton + ' col-span-2 sm:col-span-4'}>
                Save how we like to go
              </button>
            </form>
          </Card>
        </section>

        <section className="break-inside-avoid pt-8 empty:hidden [&>h2:first-child]:mt-0">
          <h2 id="usual-party" className={sectionTitle}>
            Who usually goes
          </h2>
          <Card>
            <p className="mb-4 text-xs leading-snug text-[var(--color-ink-soft)]">
              A new trip starts with these people, and the trip explorer prices every option for them: each ticket, with Park Hopper for everyone
              or nobody (or person by person), and the extras below. A trip can still change any of it.
            </p>
            <form action={saveUsualPartyAction} className="space-y-4">
              <PartyFields initial={usualParty} initialHopper={addOns.parkHopper} />
              <fieldset className="space-y-2">
                <legend className="text-sm font-medium">What we usually add</legend>
                <label className="flex items-center gap-2 text-sm">
                  <input type="checkbox" name="memory_maker" defaultChecked={addOns.memoryMaker} />
                  Memory Maker
                </label>
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                  {ADD_ON_PARKS.map((park) => (
                    <label key={park} className="block text-xs text-[var(--color-ink-soft)]">
                      Lightning Lane, {PARK_LABELS[park]}
                      <select name={`lightning_lane_${park}`} defaultValue={addOns.lightningLane[park]} className={input}>
                        {LIGHTNING_LANE_CHOICES.map((c) => (
                          <option key={c} value={c}>
                            {LIGHTNING_LANE_WORDS[c]}
                          </option>
                        ))}
                      </select>
                    </label>
                  ))}
                </div>
              </fieldset>
              <button type="submit" className={secondaryButton}>
                Save who usually goes
              </button>
            </form>
          </Card>
        </section>

        <section className="break-inside-avoid pt-8 empty:hidden [&>h2:first-child]:mt-0">
          <h2 id="night-cost" className={sectionTitle}>
            What a night costs
          </h2>
          <Card>
            <p className="mb-4 text-xs leading-snug text-[var(--color-ink-soft)]">
              The best times to go are priced night by night from the surest figure there is: a price we were quoted for those nights, then
              Disney&apos;s rate for the week, then for the month. Disney&apos;s rates come from{' '}
              <a href={RESORTINGS_CREDIT.url} className="underline">
                resortings.com
              </a>
              {lodgingPullOn ? (
                <>: Ballast reads its prices-by-month page every Monday, and holds it here when the prices moved. It is shown before it is kept.</>
              ) : (
                <>: open its prices-by-month page, copy the whole page and paste it here, or switch on the weekly read below. It is shown before it is kept.</>
              )}
            </p>
            <div className="mb-4 flex flex-wrap items-center gap-2">
              <form action={setLodgingPullAction} className="flex items-center gap-2">
                <input type="hidden" name="on" value={lodgingPullOn ? 'off' : 'on'} />
                <button type="submit" className={secondaryButton}>
                  {lodgingPullOn ? 'Stop reading resortings.com weekly' : 'Read resortings.com every Monday'}
                </button>
              </form>
              {lodgingPullOn ? (
                <form action={pullLodgingPageAction}>
                  <button type="submit" className={secondaryButton}>
                    Read it now
                  </button>
                </form>
              ) : null}
            </div>
            {lodgingPull ? (
              <div className="mb-4 rounded-xl bg-[var(--color-accent-soft)] p-3 text-sm">
                <p className="font-semibold">Disney&apos;s rates, as {lodgingPull.label} lists them</p>
                {(() => {
                  const sum = ratesPullSummary(lodgingPull.rates)
                  return (
                    <p className="mt-1">
                      {sum.rates} rates: all resorts, the three tiers and {sum.resorts} resorts by month
                      {sum.weeks > 0 ? `, and ${sum.weeks} weeks by check-in day` : ''}
                      {sum.from && sum.to ? `, ${shortDate(sum.from)} ${sum.from.slice(0, 4)} to ${shortDate(sum.to)} ${sum.to.slice(0, 4)}` : ''}. Keep them?
                    </p>
                  )
                })()}
                {lodgingPull.basis ? <p className="mt-1 text-xs text-[var(--color-ink-soft)]">{lodgingPull.basis}.</p> : null}
                <div className="mt-4 flex gap-2">
                  <form action={keepLodgingPullAction} className="flex-1">
                    <button type="submit" className={secondaryButton}>
                      Keep these
                    </button>
                  </form>
                  <form action={discardLodgingPullAction} className="flex-1">
                    <button type="submit" className={secondaryButton}>
                      Not now
                    </button>
                  </form>
                </div>
              </div>
            ) : null}
            <div className="mb-4 rounded-xl border border-[var(--color-line)] p-3">
              <p className="text-xs leading-snug text-[var(--color-ink-soft)]">
                Disney&apos;s rates are an average a night for a midweek stay. Disney&apos;s free{' '}
                <a href={POINTS_CREDIT.url} className="underline" target="_blank" rel="noopener noreferrer">
                  Vacation Club points charts
                </a>{' '}
                say which nights cost more (Fridays, Saturdays, holiday weeks), and Ballast uses them to price each night; a night priced this way is
                Predicted.
                {pointsPullOn ? ' Ballast reads them on the first of each month and holds any new chart here before it is kept.' : ' Switch on the monthly read to fetch them.'}
              </p>
              <div className="mt-2 flex flex-wrap items-center gap-2">
                <form action={setPointsPullAction} className="flex items-center gap-2">
                  <input type="hidden" name="on" value={pointsPullOn ? 'off' : 'on'} />
                  <button type="submit" className={secondaryButton}>
                    {pointsPullOn ? "Stop reading Disney's points charts" : "Read Disney's points charts monthly"}
                  </button>
                </form>
                {pointsPullOn ? (
                  <form action={pullPointChartsAction}>
                    <button type="submit" className={secondaryButton}>
                      Read it now
                    </button>
                  </form>
                ) : null}
              </div>
              {pointsPull ? (
                <div className="mt-3 rounded-xl bg-[var(--color-accent-soft)] p-3 text-sm">
                  <p className="font-semibold">Disney&apos;s points charts, read {shortDate(pointsPull.heldOn)}</p>
                  <ul className="mt-1 divide-y divide-[var(--color-line)]">
                    {pointsPull.charts.flatMap((chart) =>
                      (chart.resorts.length > 0 ? chart.resorts : [null]).map((r, i) => (
                        <li key={`${chart.pullId}-${i}`} className="py-1 text-xs">
                          <span className="font-medium">{r ? r.sourceName : chart.url.slice(chart.url.lastIndexOf('/') + 1)}</span>
                          {r ? (
                            <>
                              {' '}
                              · {r.resortName === null ? 'not matched' : r.resortName} · {r.year} · {r.nights} nights
                            </>
                          ) : null}{' '}
                          ·{' '}
                          {chart.failures.length === 0 ? (
                            'checks passed'
                          ) : (
                            <span className="text-[var(--color-caution)]">
                              {chart.failures.length} {chart.failures.length === 1 ? 'check' : 'checks'} failed: {chart.failures.slice(0, 2).join(' ')}
                            </span>
                          )}
                        </li>
                      )),
                    )}
                  </ul>
                  <p className="mt-1 text-xs text-[var(--color-ink-soft)]">Keeping keeps only charts whose checks passed and resorts Ballast knows.</p>
                  <div className="mt-3 flex gap-2">
                    <form action={keepPointsPullAction} className="flex-1">
                      <button type="submit" className={secondaryButton}>
                        Keep these
                      </button>
                    </form>
                    <form action={discardPointsPullAction} className="flex-1">
                      <button type="submit" className={secondaryButton}>
                        Not now
                      </button>
                    </form>
                  </div>
                </div>
              ) : null}
            </div>
            <form action={readLodgingPasteAction} className="space-y-2">
              <label className="block text-xs text-[var(--color-ink-soft)]">
                The resortings.com page, pasted
                <textarea name="text" rows={3} className={input} placeholder="What a night costs, month by month…" />
              </label>
              <button type="submit" className={secondaryButton}>
                Read the page
              </button>
            </form>
            <h3 className="mt-6 text-sm font-semibold">Prices we were quoted</h3>
            {quotes.length === 0 ? (
              <p className="mt-1 text-xs text-[var(--color-ink-soft)]">None yet. A quote beats Disney&apos;s published rate for its nights.</p>
            ) : (
              <ul className="mt-1 divide-y divide-[var(--color-line)] text-sm">
                {quotes.map((q) => (
                  <li key={q.id} className="flex items-center justify-between gap-2 py-1.5">
                    <span>
                      {stayWords(q.stay)}, nights of {shortDate(q.fromDate)} to {shortDate(q.toDate)} {q.toDate.slice(0, 4)}: <Money cents={q.nightlyCents} /> a night
                      {q.note ? <span className="text-[var(--color-ink-soft)]"> · {q.note}</span> : null}
                    </span>
                    <form action={removeLodgingQuoteAction}>
                      <input type="hidden" name="quote_id" value={q.id} />
                      <button type="submit" className={smallButton}>
                        Remove
                      </button>
                    </form>
                  </li>
                ))}
              </ul>
            )}
            <form action={typeLodgingQuoteAction} className="mt-2 grid grid-cols-2 gap-2">
              <label className="col-span-2 block text-xs text-[var(--color-ink-soft)]">
                Where
                <select name="stay" defaultValue={stayKey(explored.shape.stay)} className={input}>
                  {(stayChoices.length > 0 ? stayChoices : ['all']).map((k) => (
                    <option key={k} value={k}>
                      {stayWords(k)}
                    </option>
                  ))}
                </select>
              </label>
              <label className="block text-xs text-[var(--color-ink-soft)]">
                First night
                <input name="from_date" type="date" required className={input} />
              </label>
              <label className="block text-xs text-[var(--color-ink-soft)]">
                Last night
                <input name="to_date" type="date" required className={input} />
              </label>
              <label className="block text-xs text-[var(--color-ink-soft)]">
                A night, $
                <input name="nightly" inputMode="decimal" required placeholder="310" className={input} />
              </label>
              <label className="block text-xs text-[var(--color-ink-soft)]">
                From
                <input name="note" placeholder="Disney's site, phone quote…" className={input} />
              </label>
              <button type="submit" className={secondaryButton + ' col-span-2'}>
                Keep this quote
              </button>
            </form>
          </Card>
        </section>

        <section className="break-inside-avoid pt-8 empty:hidden [&>h2:first-child]:mt-0">
          <h2 id="sources" className={sectionTitle}>
            Where the park data comes from
          </h2>
          <Card>
            <p className="mb-4 text-xs leading-snug text-[var(--color-ink-soft)]">
              Weather comes from Open-Meteo and park hours from ThemeParks.wiki; neither needs setting. How busy comes from
              Thrill Data&rsquo;s crowd calendar, checked by &ldquo;Refresh park data&rdquo; and
              shown to you before it is kept. A crowd outlook is read only from an address you give below: there is no
              usual one, because none could be confirmed to work. Live waits come from Queue-Times, which files each park
              under the name shown. Change a name only if &ldquo;Refresh park data&rdquo; says a park was not found.
            </p>
            <form action={saveParkDataSourcesAction} className="space-y-2">
              <label className="block text-xs text-[var(--color-ink-soft)]">
                Crowd outlook address
                <input name="outlook_url" type="url" defaultValue={outlookUrl} placeholder="https://" className={input} />
              </label>
              <div className="grid grid-cols-2 gap-2">
                {(
                  [
                    ['magic_kingdom', 'Magic Kingdom'],
                    ['epcot', 'EPCOT'],
                    ['hollywood_studios', 'Hollywood Studios'],
                    ['animal_kingdom', 'Animal Kingdom'],
                  ] as const
                ).map(([park, label]) => (
                  <label key={park} className="block text-xs text-[var(--color-ink-soft)]">
                    {label}, as the wait feed names it
                    <input name={`wait_name_${park}`} defaultValue={waitParkNames[park] ?? ''} className={input} />
                  </label>
                ))}
              </div>
              <button type="submit" className={secondaryButton}>
                Save these sources
              </button>
            </form>
          </Card>
        </section>

        <section className="break-inside-avoid pt-8 empty:hidden [&>h2:first-child]:mt-0">
          <h2 className={sectionTitle}>Our usual figures</h2>
          <Card>
            <p className="mb-4 text-xs leading-snug text-[var(--color-ink-soft)]">
              Where every new trip&apos;s figures start. Each one has the date it was checked and where; nothing Disney
              sells can be looked up by the app, so these are yours to keep current. Changing a figure marks it checked
              today unless you type a date.
              {stale.length > 0 ? ` ${stale.length} ${stale.length === 1 ? 'is' : 'are'} over six months old.` : ''}
            </p>
            <form action={saveReferencePricesAction} className="space-y-4">
              <ul className="divide-y divide-[var(--color-line)]">
                {prices.map((price) => {
                  const fresh = referenceFreshness(price, today)
                  return (
                    <li key={price.key} className="py-3 first:pt-0 last:pb-0">
                      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
                        <span className="text-sm font-medium">{price.label}</span>
                        <span className="text-xs text-[var(--color-ink-soft)]">
                          {sourceName(price.sourceUrl)}, {humanDate(price.asOf)}
                          {fresh.stale ? (
                            <>
                              {' '}
                              <Pill tone="caution">over six months old</Pill>
                            </>
                          ) : null}
                        </span>
                      </div>
                      <div className="mt-1 grid grid-cols-2 gap-2 sm:grid-cols-3">
                        <label className="block text-xs text-[var(--color-ink-soft)]">
                          {price.unit === 'percent' ? 'Percent' : 'Amount'}
                          <input
                            name={`amount_${price.key}`}
                            inputMode="decimal"
                            defaultValue={price.unit === 'percent' ? percentForInput(price.amountCents) : dollarsForInput(price.amountCents)}
                            className={input}
                          />
                        </label>
                        <label className="block text-xs text-[var(--color-ink-soft)]">
                          Checked on
                          <input name={`as_of_${price.key}`} type="date" defaultValue={price.asOf} className={input} />
                        </label>
                        <label className="col-span-2 block text-xs text-[var(--color-ink-soft)] sm:col-span-1">
                          Where (link)
                          <input name={`source_${price.key}`} type="url" defaultValue={price.sourceUrl ?? ''} placeholder="Blank if it is our own guess" className={input} />
                        </label>
                      </div>
                    </li>
                  )
                })}
              </ul>
              <button type="submit" className={secondaryButton}>
                Save the usual figures
              </button>
            </form>
          </Card>
        </section>
      </div>
    </>
  )
}
