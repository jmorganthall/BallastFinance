/**
 * One day on the parks page. Three voices, never mixed: what the person
 * picked (solid), what Ballast would do here given the picks so far (dashed,
 * in the first person), and the facts about every park.
 */

import Link from 'next/link'
import type { ReactNode } from 'react'
import { StayForm } from '@/components/stay-put'
import { Card, Hint, Pill } from '@/components/ui'
import {
  busynessStep,
  crowdWord,
  dayParksWords,
  formatCents,
  hourWords,
  isDayOff,
  isThemePark,
  isUniversalPark,
  lanesOnDay,
  LIGHTNING_LANE_PURCHASES,
  mayAddParks,
  ownWeather,
  PARK_LABELS,
  shortDate,
  shortPassName,
  USUAL_CROWD_STEP,
  USUAL_PLACES,
  usualCrowd,
  WEATHER_HORIZON_WORDS,
  weekdayName,
  worseWords,
  type DayAdvice,
  type HopAdvice,
  type LightningLaneFigures,
  type LightningLanePurchase,
  type ParkDayComparison,
  type ParkOnDay,
  type ParkPick,
  type ParkPriorities,
  type TicketedPark,
  type TripHopper,
  type TripPark,
  type TripReservation,
  type TripStay,
  type UsualPlace,
  type VersusPlan,
} from '@/domain'
import { bookedLightningLaneAction, moveParkAction, pickParkAction, removeReservationHereAction } from '@/server/actions'
import { clockWords } from '../../park-calendar'
import { input, smallButton } from '../../shared'
import { DayControls, Icon, SwapLine } from './day-controls'
import { dayName } from './day-name'
import { LaneFigures } from './lane-figures'

const fine = 'text-xs text-[var(--color-ink-soft)]'
const quiet = 'min-h-11 text-sm text-[var(--color-accent)] underline underline-offset-4'

/** What picking this park would mean, in a few words, with the rest on a tap. */
function Verdict({ versus, crowdsKnown }: { versus: VersusPlan; crowdsKnown: boolean }) {
  switch (versus.kind) {
    case 'plan':
      return <span className="font-medium text-[var(--color-ahead)]">What I&apos;d do</span>
    case 'closed':
      return <>closed that day</>
    case 'skipped':
      return <>you said skip</>
    case 'enough':
      return null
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

const ORDER = ['First', 'Then', 'Then', 'Then']

/** One button that changes the day's parks. */
function PickButton({ tripId, day, park, how, label, children, then, accent = false }: { tripId: string; day: ParkDayComparison; park: TripPark; how: ParkPick; label: string; children: ReactNode; then?: TripPark; accent?: boolean }) {
  return (
    <StayForm action={pickParkAction} className="shrink-0">
      <input type="hidden" name="trip_id" value={tripId} />
      <input type="hidden" name="day_id" value={day.dayId} />
      <input type="hidden" name="park" value={park} />
      <input type="hidden" name="how" value={how} />
      {then ? <input type="hidden" name="then" value={then} /> : null}
      <button type="submit" aria-label={label} className={`${smallButton} min-h-11 ${accent ? 'border-[var(--color-accent)] text-[var(--color-accent)]' : ''}`}>
        {children}
      </button>
    </StayForm>
  )
}

/** "Park hop?" answered, wherever Ballast says what it would do. */
export function HopLine({ hop }: { hop: HopAdvice }) {
  return (
    <span className="block">
      Park hop? <span className="font-medium">{hop.answer}</span>: {hop.why}.
    </span>
  )
}

/** The weather while this park is open, or for the part of the day spent there on a day with several. Nothing where only the whole day is known: the top of the card has that. */
function OpenWeather({ on }: { on: ParkOnDay<TicketedPark> }) {
  const weather = ownWeather(on)
  if (!weather) return null
  return (
    <>
      {' · '}
      {weather.highF}°{weather.precipChance === null ? '' : `, ${weather.precipChance}% rain`} {weather.part ? `from about ${hourWords(weather.from)} to ${hourWords(weather.to)}` : 'while open'}
    </>
  )
}

const rowLook = (chosen: boolean) => `flex flex-wrap items-center gap-x-3 gap-y-2 rounded-lg px-2 py-2 ${chosen ? 'bg-[var(--color-accent-soft)]' : ''}`

function BusySquare({ step }: { step: number }) {
  return <span className="inline-block h-3 w-3 rounded-sm align-middle" style={{ background: `var(--color-busy-${step})` }} aria-hidden />
}

/** One park on one day: the same row for every park, whoever runs it. */
function ParkRow({ on, lanes, day, tripId, priorities, editable, canHop }: { on: ParkOnDay<TicketedPark>; lanes: TripReservation[]; day: ParkDayComparison; tripId: string; priorities: ParkPriorities; editable: boolean; canHop: boolean }) {
  const mine = day.state === 'yours' || day.state === 'locked'
  const place = day.places.indexOf(on.park)
  const chosen = mine && place >= 0
  const several = day.places.length > 1
  const pickable = editable && day.held === null && !chosen && on.open
  const hoppable = editable && canHop && day.held !== 'locked' && place < 0 && on.open && isThemePark(on.park)
  const name = PARK_LABELS[on.park]
  return (
    <li className={rowLook(chosen)}>
      <div className="min-w-0 grow basis-44">
        <p className={`text-sm ${chosen ? 'font-semibold' : ''}`}>
          {chosen && several ? <span className="mr-1.5 text-xs font-normal text-[var(--color-ink-soft)]">{ORDER[place]}</span> : null}
          {name}
          {priorities[on.park] === 'must_do' ? <span className="ml-1.5 text-xs font-normal text-[var(--color-ink-soft)]">must do</span> : null}
        </p>
        <p className={fine}>
          {on.busyness === null ? (
            'how busy: not known'
          ) : (
            <>
              <BusySquare step={busynessStep(on.busyness)} /> busy {on.busyness} ({crowdWord(on.busyness)}
              {on.source === 'last_year' ? ', from last year' : ''})
            </>
          )}
          {!on.hours ? ' · hours not known' : on.open ? ` · ${hourWords(on.hours.opens)} to ${hourWords(on.hours.closes)}` : ' · closed'}
          <OpenWeather on={on} />
        </p>
        {lanes.length > 0 ? <p className="text-xs font-medium text-[var(--color-accent)]">Lightning Lane: {lanes.map((r) => shortPassName(r.name)).join(' and ')}</p> : null}
        {on.versus && on.versus.kind !== 'closed' && on.versus.kind !== 'enough' ? (
          <p className={fine}>
            <Verdict versus={on.versus} crowdsKnown={on.busyness !== null} />
          </p>
        ) : null}
      </div>
      <div className="ml-auto flex flex-wrap justify-end gap-2">
        {editable && chosen && several && lanes.length === 0 && day.held !== 'locked' ? (
          <PickButton tripId={tripId} day={day} park={on.park} how="drop" label={`Take ${name} off ${dayName(day.date)}`}>
            <Icon name="remove" />
          </PickButton>
        ) : null}
        {hoppable ? (
          <PickButton tripId={tripId} day={day} park={on.park} how="then" label={`Add ${name} to ${dayName(day.date)}`} accent>
            + Add
          </PickButton>
        ) : null}
        {pickable ? (
          <PickButton tripId={tripId} day={day} park={on.park} how="only" label={`Pick ${name} for ${dayName(day.date)}`}>
            {hoppable ? 'Instead' : 'Pick'}
          </PickButton>
        ) : null}
      </div>
    </li>
  )
}

/** How a day gets a second park, said on every day whatever it has so far. */
function HopHint({ day, hopper }: { day: ParkDayComparison; hopper: TripHopper }) {
  const first = day.places[0]
  const several = day.places.length > 1
  if (!mayAddParks(hopper))
    return (
      <>
        One park a day, because you said no to Park Hopper.{' '}
        <a href="#park-hopper" className="text-[var(--color-accent)] underline underline-offset-4">
          Change that
        </a>
      </>
    )
  if (first !== undefined && isUniversalPark(first)) return <>Park Hopper goes between Disney&apos;s four parks, so there is nothing to add to a Universal day.</>
  if (first === undefined || !isThemePark(first)) return <>Going to more than one Disney park? Pick the first, then add the next.</>
  return (
    <>
      Going to {several ? 'another' : 'a second'} park too? Tap <span className="font-medium text-[var(--color-accent)]">+ Add</span> beside it.
      {hopper.who === 'nobody' ? ' That says this trip has Park Hopper.' : ''}
    </>
  )
}

const groupTitle = 'mt-3 px-2 text-xs font-semibold uppercase tracking-wide text-[var(--color-ink-soft)]'

/** Disney Springs and CityWalk, in the same row as a park. Nobody publishes a level for them, so it is the usual pattern in a word, with no number. */
function PlaceRow({ place, day, tripId, editable }: { place: UsualPlace; day: ParkDayComparison; tripId: string; editable: boolean }) {
  const chosen = day.state === 'yours' && day.current === place
  const usual = usualCrowd(place, day.date)
  return (
    <li className={rowLook(chosen)}>
      <div className="min-w-0 grow basis-44">
        <p className={`text-sm ${chosen ? 'font-semibold' : ''}`}>{PARK_LABELS[place]}</p>
        <p className={fine}>
          <BusySquare step={USUAL_CROWD_STEP[usual]} /> usually {usual}
        </p>
      </div>
      {editable && day.held === null && !chosen ? (
        <div className="ml-auto">
          <PickButton tripId={tripId} day={day} park={place} how="only" label={`Pick ${PARK_LABELS[place]} for ${dayName(day.date)}`}>
            Pick
          </PickButton>
        </div>
      ) : null}
    </li>
  )
}

/** A day with no park: a tap each, the one picked marked. */
function NoPark({ day, tripId }: { day: ParkDayComparison; tripId: string }) {
  return (
    <StayForm action={pickParkAction}>
      <input type="hidden" name="trip_id" value={tripId} />
      <input type="hidden" name="day_id" value={day.dayId} />
      <div className="mt-2 flex flex-wrap gap-2 px-2">
        {(['water_park', 'rest', 'travel'] as const).map((park) => {
          const chosen = day.state === 'yours' && day.current === park
          return (
            <button key={park} type="submit" name="park" value={park} aria-pressed={chosen} aria-label={`${PARK_LABELS[park]} on ${dayName(day.date)}`} className={`${smallButton} min-h-11 ${chosen ? 'border-[var(--color-accent)] bg-[var(--color-accent-soft)] font-semibold' : ''}`}>
              {PARK_LABELS[park]}
            </button>
          )
        })}
      </div>
    </StayForm>
  )
}

export function DayCard({
  day,
  tripId,
  priorities,
  reservations,
  pass,
  party,
  editable,
  stay,
  toUniversal,
  advice,
  hopper,
  picked,
  laneFigures,
}: {
  day: ParkDayComparison
  /** What Ballast says about this day, given the picks so far. */
  advice: DayAdvice
  hopper: TripHopper
  picked: number
  laneFigures: LightningLaneFigures
  tripId: string
  priorities: ParkPriorities
  stay: TripStay | null
  /** The trip goes to Universal; otherwise its parks are folded away. */
  toUniversal: boolean
  reservations: TripReservation[]
  /** The pass the trip is priced with, offered first. */
  pass: LightningLanePurchase
  party: number
  editable: boolean
}) {
  const lanes = reservations.filter((r) => r.kind === 'lightning_lane')
  const others = reservations.filter((r) => r.kind !== 'lightning_lane')
  // Offered first: the day's park that has none yet.
  const laneNext = [...[...day.places, day.park].filter((p) => p !== null && isThemePark(p) && !lanes.some((r) => r.park === p)), ''][0]
  const first = day.places[0]
  // Somewhere to go on from: a Disney park the day already has.
  const canHop = mayAddParks(hopper) && day.state !== 'off' && first !== undefined && isThemePark(first)
  const mine = day.state === 'yours' || day.state === 'locked'
  const settled = day.proposed !== null && !day.undecided && day.proposed.park === day.current
  // The Disney parks the day has, else the one Ballast would pick.
  const laneParks = (mine || settled ? day.places : day.proposed ? [day.proposed.park] : []).filter(isThemePark)
  const row = (on: ParkOnDay<TicketedPark>) => <ParkRow key={on.park} on={on} lanes={lanes.filter((r) => r.park === on.park)} day={day} tripId={tripId} priorities={priorities} editable={editable} canHop={canHop} />
  return (
    <Card>
      <div id={`day-${day.dayId}`} className="flex items-start justify-between gap-4">
        <div>
          <h3 className="font-semibold">
            {weekdayName(day.date)} <span className="font-normal text-[var(--color-ink-soft)]">{shortDate(day.date)}</span>
          </h3>
          <p className={fine}>
            {day.weather
              ? `${day.weather.highF}° / ${day.weather.lowF}°${day.weather.precipChance === null ? '' : `, ${day.weather.precipChance}% rain`} (${WEATHER_HORIZON_WORDS[day.weather.horizon]}, whole day)`
              : 'No weather yet'}
          </p>
          {stay ? <p className={fine}>Sleeping at {stay.name}</p> : null}
        </div>
        {mine || (settled && editable) ? (
          <DayControls tripId={tripId} day={day} held={day.held} editable={editable} />
        ) : day.state === 'off' ? (
          <Pill tone="neutral">{PARK_LABELS[day.current]}</Pill>
        ) : settled ? (
          <Pill tone="ahead">Going with my plan</Pill>
        ) : (
          <Pill tone="caution">Not picked yet</Pill>
        )}
      </div>

      {mine ? (
        <p className="mt-2 rounded-lg bg-[var(--color-accent)] px-3 py-2 font-semibold text-[var(--color-card)]">{dayParksWords(day.places)}</p>
      ) : null}
      {advice.swap ? (
        <div className="mt-2 rounded-lg border border-dashed border-[var(--color-ahead)] px-3 py-2">
          <SwapLine tripId={tripId} swap={advice.swap} editable={editable} />
        </div>
      ) : null}
      {day.proposed ? (
        <div className="mt-2 rounded-lg border border-dashed border-[var(--color-ahead)] px-3 py-2 text-sm">
          <p className={fine}>{picked > 0 ? "Going by what you've picked so far, here's what I'd do here" : "Here's what I'd do here"}</p>
          {advice.better ? (
            <>
              <div className="flex items-center gap-3">
                <p className="min-w-0 flex-1 font-medium">
                  Move {PARK_LABELS[advice.better.park]} here from {dayName(advice.better.from)}
                </p>
                {editable ? (
                  <StayForm action={moveParkAction} className="shrink-0">
                    <input type="hidden" name="trip_id" value={tripId} />
                    <input type="hidden" name="day_id" value={day.dayId} />
                    <input type="hidden" name="from_day_id" value={advice.better.fromDayId} />
                    <input type="hidden" name="park" value={advice.better.park} />
                    <button type="submit" className={`${smallButton} min-h-11`}>
                      Yes, move it
                    </button>
                  </StayForm>
                ) : null}
              </div>
              <p className={fine}>{advice.better.why}</p>
              <p className={`mt-2 border-t border-dashed border-[var(--color-line)] pt-2 ${fine}`}>If you keep your picks as they are</p>
            </>
          ) : null}
          <div className="flex items-center gap-3">
            <p className="min-w-0 flex-1 font-medium">{PARK_LABELS[day.proposed.park]}</p>
            {editable && !settled ? (
              <PickButton tripId={tripId} day={day} park={day.proposed.park} how="only" label={`Yes, ${PARK_LABELS[day.proposed.park]} on ${dayName(day.date)}`}>
                Yes, do that
              </PickButton>
            ) : null}
          </div>
          <p className={fine}>{day.proposed.reasons.join(', ')}</p>
          {editable && isDayOff(day.proposed.park) && day.parks.some((p) => p.versus) ? (
            <p className="mt-1 text-xs">
              Going to a park anyway? Pick it below, or{' '}
              <a href="#park-days" className="text-[var(--color-accent)] underline underline-offset-4">
                change how many Disney days
              </a>
              .
            </p>
          ) : null}
          {!settled && !day.undecided ? <p className="mt-1 text-xs">The day is set to {PARK_LABELS[day.current]} from an earlier plan. You haven&apos;t picked it yourself.</p> : null}
          {advice.differs && !advice.better ? <p className="mt-1 text-xs">{advice.differs}</p> : null}
          {advice.hop ? (
            <div className="mt-2 border-t border-dashed border-[var(--color-line)] pt-2">
              <HopLine hop={advice.hop} />
              {editable && advice.hop.park ? (
                <div className="mt-2">
                  <PickButton tripId={tripId} day={day} park={advice.hop.when === 'first' ? advice.hop.park : day.proposed.park} then={advice.hop.when === 'first' ? day.proposed.park : advice.hop.park} how="only" label={`Yes to both, ${PARK_LABELS[day.proposed.park]} and ${PARK_LABELS[advice.hop.park]} on ${dayName(day.date)}`}>
                    Yes, do both
                  </PickButton>
                </div>
              ) : null}
            </div>
          ) : null}
        </div>
      ) : null}
      {advice.hop && !day.proposed ? (
        <div className="mt-2 rounded-lg border border-dashed border-[var(--color-ahead)] px-3 py-2 text-sm">
          <HopLine hop={advice.hop} />
          {editable && advice.hop.park ? (
            <div className="mt-2">
              <PickButton tripId={tripId} day={day} park={advice.hop.park} how={advice.hop.when} label={`Add ${PARK_LABELS[advice.hop.park]} to ${dayName(day.date)}, as suggested`}>
                Add it
              </PickButton>
            </div>
          ) : null}
        </div>
      ) : null}

      {editable && day.held !== 'locked' ? (
        <p className="mt-3 px-2 text-sm">
          <HopHint day={day} hopper={hopper} />
        </p>
      ) : null}

      <h4 className={groupTitle}>Disney</h4>
      <ul className="mt-1 space-y-1">{day.parks.map(row)}</ul>
      {toUniversal ? (
        <>
          <h4 className={groupTitle}>Universal</h4>
          <ul className="mt-1 space-y-1">{day.universal.map(row)}</ul>
        </>
      ) : (
        <details className="mt-2 px-2">
          <summary className="flex min-h-11 cursor-pointer items-center text-sm text-[var(--color-accent)]">Universal&apos;s parks</summary>
          <ul className="space-y-1">{day.universal.map(row)}</ul>
        </details>
      )}
      <h4 className={groupTitle}>No park</h4>
      <ul className="mt-1 space-y-1">
        {USUAL_PLACES.map((place) => (
          <PlaceRow key={place} place={place} day={day} tripId={tripId} editable={editable} />
        ))}
      </ul>
      {editable && day.held === null ? <NoPark day={day} tripId={tripId} /> : null}

      {laneParks.map((park) => {
        const known = lanesOnDay(laneFigures, park, day.date)
        return known ? <LaneFigures key={park} lanes={known} readOn={laneFigures.readOn} /> : null
      })}

      {others.length > 0 ? (
        <p className={`mt-2 ${fine}`}>
          Also booked: {others.map((r) => `${r.name}${r.park ? ` (${PARK_LABELS[r.park]})` : ''}${r.time ? ` at ${clockWords(r.time)}` : ''}`).join(', ')}.
        </p>
      ) : null}

      {(day.state === 'yours' || day.state === 'locked' || settled) && day.places.some(isThemePark) ? (
        <Link href={`/trips/${tripId}/dining#day-${day.dayId}`} aria-label={`Where to eat on ${dayName(day.date)}`} className={`flex items-center ${quiet}`}>
          Where to eat this day
        </Link>
      ) : null}

      {lanes.map((r) => (
        <div key={r.id} className="mt-1 flex items-center justify-between gap-x-4">
          <p className={`min-w-0 ${fine}`}>
            {shortPassName(r.name)}
            {r.park ? `, ${PARK_LABELS[r.park]}` : ', no park named, so it holds nothing'}
            {r.perPersonCents === null ? '' : ` · ${formatCents(r.perPersonCents)} a person`}
            {r.confirmation ? ` · #${r.confirmation}` : ''}
          </p>
          {editable ? (
            <StayForm action={removeReservationHereAction} className="shrink-0">
              <input type="hidden" name="trip_id" value={tripId} />
              <input type="hidden" name="reservation_id" value={r.id} />
              <button type="submit" aria-label={`Remove ${r.name}`} className={quiet}>
                Remove
              </button>
            </StayForm>
          ) : null}
        </div>
      ))}

      {editable && day.state !== 'off' ? (
        <details className="mt-2">
          <summary className="flex min-h-11 cursor-pointer items-center text-sm text-[var(--color-accent)]">{lanes.length > 0 ? 'Add another Lightning Lane' : 'I booked Lightning Lane for this day'}</summary>
          <StayForm key={lanes.length} action={bookedLightningLaneAction} className="group mt-2 space-y-2">
            <input type="hidden" name="trip_id" value={tripId} />
            <input type="hidden" name="day_id" value={day.dayId} />
            <input type="hidden" name="date" value={day.date} />
            <input type="hidden" name="party" value={party} />
            <div className="grid grid-cols-2 gap-2">
              <label className={`block ${fine}`}>
                Which pass
                <select name="pass" defaultValue={pass} className={input}>
                  {(['multi_pass', 'single_pass', 'premier'] as const).map((p) => (
                    <option key={p} value={p}>
                      {shortPassName(LIGHTNING_LANE_PURCHASES[p])}
                    </option>
                  ))}
                </select>
              </label>
              <label className={`block ${fine}`}>
                Which park
                <select name="park" defaultValue={laneNext || ''} required className={input}>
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
              <label className={`col-span-2 hidden group-has-[option[value^=single]:checked]:block ${fine}`}>
                Which ride (optional)
                <input name="ride" className={input} />
              </label>
              <label className={`block ${fine}`}>
                Cost per person (optional)
                <input name="per_person" inputMode="decimal" className={input} />
              </label>
              <label className={`block ${fine}`}>
                Confirmation (optional)
                <input name="confirmation" className={input} />
              </label>
            </div>
            <button type="submit" className={`${smallButton} min-h-11`}>
              Add it
            </button>
          </StayForm>
        </details>
      ) : null}
    </Card>
  )
}
