/**
 * Find, Google Flights style (D68, proposed): one search bar, dropdown
 * chips, Best and Cheapest, and the dates first. Each set of dates shows
 * the cheapest resort that fits it; a tap opens the dates
 * (/trips/window) to pick the resort, Lightning Lane and the rest.
 * Server-rendered: the search, the chips and the add-ons live in the
 * address, never saved. Every figure is the domain's (exploreOptions,
 * windowChoices, narrowingChips); this file lays them out.
 */

import Form from 'next/form'
import Link from 'next/link'
import {
  ADD_ON_PARKS,
  addOnsChanged,
  CERTAINTY_WORDS,
  changeAddOn,
  CHIP_ROW_PARAM,
  CHIP_ROW_WORDS,
  CHIP_ROWS,
  DRIVE_CHOICE_WORDS,
  DRIVE_CHOICES,
  dvcOpenWords,
  dvcRentalWords,
  EXPLORER_SORT_WORDS,
  EXPLORER_SORTS,
  explorerHref,
  explorerParamsWithout,
  explorerRowOffHref,
  explorerRowOn,
  formatCents,
  gridCents,
  LIGHTNING_LANE_WORDS,
  NO_ADD_ON_CHANGE,
  PARK_CODES,
  PARK_HOPPER_WORDS,
  PARK_LABELS,
  parksWords,
  PARTY_BAND_MAX,
  ROOM_KIND_WORDS,
  ROOM_KINDS,
  partyCountWords,
  findGrid,
  findMonths,
  findMonthsWords,
  shortDate,
  weekdayName,
  TRIP_MARK_WORDS,
  TRIP_MARKS,
  TRIP_MARK_HALVES,
  tripMarksAttr,
  type CalendarMonth,
  type CostPart,
  type DriveChoice,
  type ExplorerView,
  type FindDay,
  type LightningLaneChoice,
  type ParkHopperChoice,
  type StartLevel,
  type TripMark,
} from '@/domain'
import { BusyBar, CANT_GO, NO_SCHOOL } from './park-calendar'
import { TripHover } from './trip-hover'

/** A pill about 30px tall, with a 44px tap area around it (the one-handed rule, PRD §9) that does not change its look. */
const chip = 'relative rounded-full border px-3 py-1 text-sm before:absolute before:inset-x-0 before:-inset-y-[7px]'
const chipOn = 'border-[var(--color-accent)] bg-[var(--color-accent-soft)] font-medium'
const chipOff = 'border-[var(--color-line)]'
const field = 'mt-1 w-full rounded-lg border border-[var(--color-line)] bg-[var(--color-surface)] px-3 py-2 text-base text-[var(--color-ink)]'
const menu = 'absolute left-0 z-20 mt-2 w-72 max-w-[calc(100vw-1rem)] rounded-xl border border-[var(--color-line)] bg-[var(--color-surface)] p-2 shadow-lg'
/** Dims the results while a new search loads (see chip-menus.tsx). */
const loading = 'transition-opacity duration-150 [[data-find-busy]_&]:opacity-50'
const menuItem = 'flex justify-between gap-3 rounded-lg px-3 py-2 text-sm hover:bg-[var(--color-accent-soft)]'

const LL_CHOICES: readonly LightningLaneChoice[] = ['none', 'multi_pass', 'premier']
const HOPPER_CHOICES: readonly ParkHopperChoice[] = ['nobody', 'everyone', 'per_person']

/** "Fri Mar 5 – Thu Mar 11, 2027" */
export function datesWords(startDate: string, endDate: string): string {
  return `${weekdayName(startDate).slice(0, 3)} ${shortDate(startDate)} – ${weekdayName(endDate).slice(0, 3)} ${shortDate(endDate)}, ${endDate.slice(0, 4)}`
}

/** A resort's name as people say it. */
export function resortWords(name: string): string {
  return name.replace(/^Disney's\s+/, '')
}

/** Where a chip's form goes: the opened dates stay opened, Find stays on Find. */
function formAction(view: ExplorerView): string {
  return view.search.focus ? '/trips/window' : '/trips'
}

/** The rest of the search as hidden fields, for a form that sets `drop` itself. */
function Kept({ view, drop }: { view: ExplorerView; drop: readonly string[] }) {
  return (
    <>
      {explorerParamsWithout(view.search, drop).map(([name, value]) => (
        <input key={name} type="hidden" name={name} value={value} />
      ))}
    </>
  )
}

/** Who goes, Google Flights' passenger count: adults, children 3 to 9 and under 3, starting from who usually goes. */
function PeoplePicker({ view }: { view: ExplorerView }) {
  const bands: [string, string, number][] = [
    ['adults', 'Adults', view.people.adults],
    ['kids', 'Children, 3 to 9', view.people.children],
    ['under3', 'Under 3', view.people.infants],
  ]
  return (
    <details data-chip-menu="" className="relative">
      <summary className={field + ' cursor-pointer list-none truncate'}>
        {partyCountWords(view.people)}
        <span aria-hidden="true"> ▾</span>
      </summary>
      <div className={menu + ' p-4'}>
        {bands.map(([name, words, n]) => (
          <label key={name} className="flex items-center justify-between gap-3 py-1 text-sm">
            {words}
            <input name={name} type="number" min={name === 'adults' ? 1 : 0} max={PARTY_BAND_MAX} defaultValue={n} className={field + ' mt-0 w-20'} />
          </label>
        ))}
        <p className="mt-2 text-xs text-[var(--color-ink-soft)]">
          Who usually goes: {partyCountWords(view.usualPeople)}, under{' '}
          <Link href="/trips/preferences#usual-party" className="underline">
            Preferences
          </Link>
          . Press Search to price these people.
        </p>
      </div>
    </details>
  )
}

/** The search bar: dates, park days, people and Search, with the ceiling and Definite tucked under More. */
export function FindSearch({ view }: { view: ExplorerView }) {
  const { search } = view
  const days = search.parkDays.min === search.parkDays.max ? `${search.parkDays.min}` : `${search.parkDays.min}-${search.parkDays.max}`
  const more = search.underCents !== null || search.definiteOnly
  return (
    <Form key={explorerHref(search)} action="/trips" scroll={false}>
      {/* Two to a row on a phone and a tablet, one row from xl; capped so the fields never stretch across a wide screen. */}
      <div className="grid max-w-6xl grid-cols-2 gap-3 xl:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_minmax(0,7rem)_minmax(0,13rem)_minmax(0,13rem)_auto]">
        <label className="block min-w-0 text-xs text-[var(--color-ink-soft)]">
          Leave on or after
          <input name="from" type="date" defaultValue={search.from} className={field} />
        </label>
        <label className="block min-w-0 text-xs text-[var(--color-ink-soft)]">
          Home by
          <input name="to" type="date" defaultValue={search.to} className={field} />
        </label>
        <label className="block min-w-0 text-xs text-[var(--color-ink-soft)]">
          Park days
          <input name="days" defaultValue={days} placeholder="3-4" inputMode="numeric" className={field} />
        </label>
        <div className="block min-w-0 text-xs text-[var(--color-ink-soft)]">
          People
          <PeoplePicker view={view} />
        </div>
        <label className="block min-w-0 text-xs text-[var(--color-ink-soft)]">
          Room
          {/* Google Flights' cabin class (D75): no pick is each resort's cheapest room that sleeps everyone. */}
          <select name="room" defaultValue={search.room === null ? '' : search.room} className={field}>
            <option value="">Cheapest that fits</option>
            {ROOM_KINDS.map((k) => (
              <option key={k} value={k}>
                {ROOM_KIND_WORDS[k]}
              </option>
            ))}
          </select>
        </label>
        <div className="col-span-2 flex items-end xl:col-span-1">
          {/*
            "Searching…" while a search loads. next/form sends a search as a navigation, not a form action, so
            useFormStatus never reports it pending; chip-menus.tsx marks the page data-find-busy instead, for
            this button and the dimmed results alike.
          */}
          <button type="submit" className="w-full rounded-lg bg-[var(--color-accent)] px-4 py-2 text-sm font-medium text-[var(--color-on-fill)]">
            <span aria-live="polite">
              <span className="[[data-find-busy]_&]:hidden">Search</span>
              <span className="hidden [[data-find-busy]_&]:inline">Searching…</span>
            </span>
          </button>
        </div>
      </div>
      <details className="mt-2 text-sm" open={more}>
        <summary className="cursor-pointer text-xs text-[var(--color-ink-soft)]">More: a ceiling, Definite prices only</summary>
        <div className="mt-2 flex flex-wrap items-end gap-3">
          <label className="block text-xs text-[var(--color-ink-soft)]">
            Whole trip under, dollars
            <input name="under" defaultValue={search.underCents === null ? '' : `${search.underCents / 100}`} placeholder="Any" inputMode="numeric" className={field + ' w-32'} />
          </label>
          <label className="flex items-center gap-2 pb-2 text-xs">
            <input type="checkbox" name="definite" value="1" defaultChecked={search.definiteOnly} />
            Definite prices only
          </label>
        </div>
      </details>
      <Kept view={view} drop={SEARCH_BAR_FIELDS} />
    </Form>
  )
}

/** The keys the search bar sets itself; a new search also starts its date grid at its own first month. */
const SEARCH_BAR_FIELDS: readonly string[] = ['from', 'to', 'days', 'under', 'definite', 'adults', 'kids', 'under3', 'room', 'month']

const applyButton = 'mt-2 w-full rounded-lg bg-[var(--color-accent)] px-3 py-2 text-sm font-medium text-[var(--color-on-fill)]'

/**
 * Area, Tier and Way to the parks as dropdowns of ticks, Google Flights'
 * airlines: tick Deluxe and Moderate, press Apply, and every price follows.
 * Each choice shows the cheapest trip with it alone in its row.
 */
export function NarrowingMenus({ view }: { view: ExplorerView }) {
  return (
    <>
      {CHIP_ROWS.map((row) => {
        const chips = view.chips.filter((c) => c.dimension === row)
        if (chips.length === 0) return null
        const narrowed = explorerRowOn(view.search, row)
        const picked = chips.filter((c) => c.on).map((c) => c.words)
        return (
          <details key={row} data-chip-menu="" className="relative">
            <summary className={`${chip} ${narrowed ? chipOn : chipOff} cursor-pointer list-none`}>
              {CHIP_ROW_WORDS[row]}: {picked.length > 0 ? picked.join(', ') : 'Any'}
              <span aria-hidden="true"> ▾</span>
            </summary>
            <Form key={explorerHref(view.search)} action={formAction(view)} scroll={false} className={menu}>
              {chips.map((c) => (
                <label key={c.value} className={menuItem + ' cursor-pointer'}>
                  <span className="flex items-center gap-2">
                    <input type="checkbox" name={CHIP_ROW_PARAM[row]} value={c.value} defaultChecked={c.on} />
                    {c.words}
                  </span>
                  <span className="text-xs text-[var(--color-ink-soft)]">{c.fromCents === null ? 'no price yet' : `from ${gridCents(c.fromCents)}`}</span>
                </label>
              ))}
              <Kept view={view} drop={[CHIP_ROW_PARAM[row]]} />
              <button type="submit" className={applyButton}>
                Apply
              </button>
              {narrowed ? (
                <Link href={explorerRowOffHref(view.search, row)} scroll={false} className="mt-2 block text-center text-xs underline">
                  Clear {CHIP_ROW_WORDS[row].toLowerCase()}
                </Link>
              ) : null}
            </Form>
          </details>
        )
      })}
    </>
  )
}

/** Only these parks, Google Flights' "only these airports": park days, Lightning Lane and how busy follow. */
export function ParksMenu({ view }: { view: ExplorerView }) {
  const { search } = view
  const on = search.parks !== null && search.parks.length < ADD_ON_PARKS.length
  return (
    <details data-chip-menu="" className="relative">
      <summary className={`${chip} ${on ? chipOn : chipOff} cursor-pointer list-none`}>
        Parks: {parksWords(search.parks)}
        <span aria-hidden="true"> ▾</span>
      </summary>
      <Form key={explorerHref(search)} action={formAction(view)} scroll={false} className={menu}>
        {ADD_ON_PARKS.map((p) => (
          <label key={p} className={menuItem + ' cursor-pointer'}>
            <span className="flex items-center gap-2">
              <input type="checkbox" name="parks" value={PARK_CODES[p]} defaultChecked={search.parks === null || search.parks.includes(p)} />
              {PARK_LABELS[p]}
            </span>
          </label>
        ))}
        <Kept view={view} drop={['parks']} />
        <button type="submit" className={applyButton}>
          Apply
        </button>
        <p className="mt-2 text-xs text-[var(--color-ink-soft)]">Lightning Lane is priced at these parks only, and Best reads how busy they alone are.</p>
      </Form>
    </details>
  )
}

/**
 * How to drive: straight through, a night on the way down, or one each way.
 * The household's usual is shown as the choice it comes to, marked usual,
 * so the chip says what the dates are priced with; picking it goes back to
 * the rules themselves (a school day can still change the way down).
 * When no choice names the usual, "Our usual" stays as its own line.
 */
export function DriveMenu({ view }: { view: ExplorerView }) {
  const { search, usualDrive, driveShown: shown } = view
  const options: [DriveChoice | null, string][] = [
    ...(usualDrive === null ? [[null, 'Our usual'] as [null, string]] : []),
    ...DRIVE_CHOICES.map((d): [DriveChoice, string] => [d, DRIVE_CHOICE_WORDS[d]]),
  ]
  const isShown = (d: DriveChoice | null) => (d === null ? search.drive === null : d === shown)
  return (
    <details data-chip-menu="" className="relative">
      <summary className={`${chip} ${search.drive !== null && search.drive !== usualDrive ? chipOn : chipOff} cursor-pointer list-none`}>
        Drive: {shown === null ? 'our usual' : DRIVE_CHOICE_WORDS[shown]}
        <span aria-hidden="true"> ▾</span>
      </summary>
      <div className={menu}>
        {options.map(([d, words]) => (
          <Link
            key={words}
            href={explorerHref(search, { drive: d !== null && d === usualDrive ? null : d })}
            scroll={false}
            aria-current={isShown(d) ? 'true' : undefined}
            className={menuItem}
          >
            <span className={isShown(d) ? 'font-medium' : ''}>
              {words}
              {d !== null && d === usualDrive ? <span className="ml-1 text-xs font-normal text-[var(--color-ink-soft)]">usual</span> : null}
            </span>
          </Link>
        ))}
        <p className="px-3 pt-1 text-xs text-[var(--color-ink-soft)]">A night on the road adds a hotel night and a travel day; the date grid moves with it.</p>
      </div>
    </details>
  )
}

/** Lightning Lane park by park, Park Hopper and Memory Maker for this search, with the household's usual marked. */
export function AddOnPicker({ view }: { view: ExplorerView }) {
  const { search, usualAddOns: usual, addOns } = view
  const href = (set: Parameters<typeof changeAddOn>[2]) => explorerHref(search, { addOns: changeAddOn(search.addOns, usual, set) })
  const llPrice = (c: LightningLaneChoice): string => {
    const cents = view.lightningLanePerDay[c]
    return cents === null ? 'has no usual figure' : `${formatCents(cents)} a guest a day`
  }
  return (
    <div className="space-y-3 text-sm">
      <div>
        <p className="font-medium">Lightning Lane</p>
        <ul className="mt-1 space-y-2">
          {ADD_ON_PARKS.map((park) => (
            <li key={park} className="flex flex-wrap items-center gap-2">
              <span className="w-36 shrink-0 text-xs text-[var(--color-ink-soft)]">{PARK_LABELS[park]}</span>
              {LL_CHOICES.map((c) => {
                const on = addOns.lightningLane[park] === c
                return (
                  <Link key={c} href={href({ park, lightningLane: c })} scroll={false} aria-current={on ? 'true' : undefined} className={`${chip} ${on ? chipOn : chipOff}`}>
                    {LIGHTNING_LANE_WORDS[c]}
                    {usual.lightningLane[park] === c ? <span className="ml-1 text-xs text-[var(--color-ink-soft)]">usual</span> : null}
                  </Link>
                )
              })}
            </li>
          ))}
        </ul>
        <p className="mt-1 text-xs text-[var(--color-ink-soft)]">
          Multi Pass {llPrice('multi_pass')}, Premier Pass {llPrice('premier')}, from the usual figures.
        </p>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <span className="w-36 shrink-0 text-xs text-[var(--color-ink-soft)]">Park Hopper</span>
        {HOPPER_CHOICES.map((c) => {
          const on = addOns.parkHopper === c
          return (
            <Link key={c} href={href({ parkHopper: c })} scroll={false} aria-current={on ? 'true' : undefined} className={`${chip} ${on ? chipOn : chipOff}`}>
              {PARK_HOPPER_WORDS[c]}
              {usual.parkHopper === c ? <span className="ml-1 text-xs text-[var(--color-ink-soft)]">usual</span> : null}
            </Link>
          )
        })}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <span className="w-36 shrink-0 text-xs text-[var(--color-ink-soft)]">Memory Maker</span>
        {[true, false].map((v) => {
          const on = addOns.memoryMaker === v
          return (
            <Link key={`${v}`} href={href({ memoryMaker: v })} scroll={false} aria-current={on ? 'true' : undefined} className={`${chip} ${on ? chipOn : chipOff}`}>
              {v ? 'On' : 'Off'}
              {usual.memoryMaker === v ? <span className="ml-1 text-xs text-[var(--color-ink-soft)]">usual</span> : null}
            </Link>
          )
        })}
      </div>
      <p className="text-xs text-[var(--color-ink-soft)]">
        {addOnsChanged(search.addOns) ? (
          <>
            Changed for this search only.{' '}
            <Link href={explorerHref(search, { addOns: NO_ADD_ON_CHANGE })} scroll={false} className="underline">
              Back to our usual
            </Link>
            .{' '}
          </>
        ) : null}
        The usual is under{' '}
        <Link href="/trips/preferences#usual-party" className="underline">
          Preferences
        </Link>
        .
      </p>
    </div>
  )
}

/** The chips under the search bar: Best or Cheapest, then the dropdowns. */
export function FindChips({ view }: { view: ExplorerView }) {
  const { search } = view
  return (
    <div className="mt-4 flex flex-wrap items-center gap-2">
      <nav aria-label="Order" className="flex rounded-full border border-[var(--color-line)] p-0.5">
        {EXPLORER_SORTS.map((s) => (
          <Link
            key={s}
            href={explorerHref(search, { sort: s })}
            scroll={false}
            aria-current={search.sort === s ? 'true' : undefined}
            className={`relative rounded-full px-3 py-1 text-sm before:absolute before:inset-x-0 before:-inset-y-2 ${search.sort === s ? 'bg-[var(--color-accent)] font-medium text-[var(--color-on-fill)]' : ''}`}
          >
            {EXPLORER_SORT_WORDS[s]}
          </Link>
        ))}
      </nav>
      <ParksMenu view={view} />
      <NarrowingMenus view={view} />
      <DriveMenu view={view} />
      <details data-chip-menu="" className="relative">
        <summary className={`${chip} ${addOnsChanged(search.addOns) ? chipOn : chipOff} cursor-pointer list-none`}>
          Lightning Lane and extras: {addOnsChanged(search.addOns) ? 'changed' : 'usual'}
          <span aria-hidden="true"> ▾</span>
        </summary>
        <div data-keep-open="" className={menu + ' w-[min(36rem,calc(100vw-1rem))] p-4'}>
          <AddOnPicker view={view} />
        </div>
      </details>
    </div>
  )
}

/** The cheapest third in bold and the on-track green, since a day's background now says whether there is school. */
const LEVEL_CLASS: Record<StartLevel, string> = {
  low: 'font-bold text-[var(--color-ahead)]',
  typical: 'font-medium',
  high: 'text-[var(--color-ink-soft)]',
}

/**
 * A day of the trip a start's price is for, while the start is pointed at
 * (trip-hover.tsx sets data-trip-mark on the day), drawn as two halves:
 * the top is the morning and the bottom the afternoon and evening. Travel
 * is the caution amber and the parks the accent blue, each a tint with an
 * inner border so the school shading and the busy bar still show. A half
 * at home is left clear, and the half after it gets a border all round.
 */
const AMBER = 'bg-[color-mix(in_oklch,var(--color-caution)_30%,transparent)]'
const BLUE = 'bg-[color-mix(in_oklch,var(--color-accent)_30%,transparent)]'
const MORNING_HALF =
  'pointer-events-none absolute inset-x-0 top-0 hidden h-1/2 ' +
  'group-data-[trip-mark=travel]:block group-data-[trip-mark=travel]:bg-[color-mix(in_oklch,var(--color-caution)_30%,transparent)] group-data-[trip-mark=travel]:shadow-[inset_3px_0_0_var(--color-caution),inset_-3px_0_0_var(--color-caution),inset_0_3px_0_var(--color-caution)] ' +
  'group-data-[trip-mark=arrive]:block group-data-[trip-mark=arrive]:bg-[color-mix(in_oklch,var(--color-caution)_30%,transparent)] group-data-[trip-mark=arrive]:shadow-[inset_3px_0_0_var(--color-caution),inset_-3px_0_0_var(--color-caution),inset_0_3px_0_var(--color-caution)] ' +
  'group-data-[trip-mark=park]:block group-data-[trip-mark=park]:bg-[color-mix(in_oklch,var(--color-accent)_30%,transparent)] group-data-[trip-mark=park]:shadow-[inset_3px_0_0_var(--color-accent),inset_-3px_0_0_var(--color-accent),inset_0_3px_0_var(--color-accent)] ' +
  'group-data-[trip-mark=depart]:block group-data-[trip-mark=depart]:bg-[color-mix(in_oklch,var(--color-accent)_30%,transparent)] group-data-[trip-mark=depart]:shadow-[inset_3px_0_0_var(--color-accent),inset_-3px_0_0_var(--color-accent),inset_0_3px_0_var(--color-accent)]'
const EVENING_HALF =
  'pointer-events-none absolute inset-x-0 bottom-0 hidden h-1/2 ' +
  'group-data-[trip-mark=travel]:block group-data-[trip-mark=travel]:bg-[color-mix(in_oklch,var(--color-caution)_30%,transparent)] group-data-[trip-mark=travel]:shadow-[inset_3px_0_0_var(--color-caution),inset_-3px_0_0_var(--color-caution),inset_0_-3px_0_var(--color-caution)] ' +
  'group-data-[trip-mark=depart]:block group-data-[trip-mark=depart]:bg-[color-mix(in_oklch,var(--color-caution)_30%,transparent)] group-data-[trip-mark=depart]:shadow-[inset_3px_0_0_var(--color-caution),inset_-3px_0_0_var(--color-caution),inset_0_-3px_0_var(--color-caution)] ' +
  'group-data-[trip-mark=evening]:block group-data-[trip-mark=evening]:bg-[color-mix(in_oklch,var(--color-caution)_30%,transparent)] group-data-[trip-mark=evening]:shadow-[inset_0_0_0_3px_var(--color-caution)] ' +
  'group-data-[trip-mark=park]:block group-data-[trip-mark=park]:bg-[color-mix(in_oklch,var(--color-accent)_30%,transparent)] group-data-[trip-mark=park]:shadow-[inset_3px_0_0_var(--color-accent),inset_-3px_0_0_var(--color-accent),inset_0_-3px_0_var(--color-accent)] ' +
  'group-data-[trip-mark=arrive]:block group-data-[trip-mark=arrive]:bg-[color-mix(in_oklch,var(--color-accent)_30%,transparent)] group-data-[trip-mark=arrive]:shadow-[inset_3px_0_0_var(--color-accent),inset_-3px_0_0_var(--color-accent),inset_0_-3px_0_var(--color-accent)]'

/** The legend's halves, drawn as the day's are. */
const SWATCH_MORNING: Record<'travel' | 'park', string> = {
  travel: `${AMBER} shadow-[inset_2px_0_0_var(--color-caution),inset_-2px_0_0_var(--color-caution),inset_0_2px_0_var(--color-caution)]`,
  park: `${BLUE} shadow-[inset_2px_0_0_var(--color-accent),inset_-2px_0_0_var(--color-accent),inset_0_2px_0_var(--color-accent)]`,
}
const SWATCH_EVENING: Record<'travel' | 'park', string> = {
  travel: `${AMBER} shadow-[inset_2px_0_0_var(--color-caution),inset_-2px_0_0_var(--color-caution),inset_0_-2px_0_var(--color-caution)]`,
  park: `${BLUE} shadow-[inset_2px_0_0_var(--color-accent),inset_-2px_0_0_var(--color-accent),inset_0_-2px_0_var(--color-accent)]`,
}
const SWATCH_EVENING_ALONE = `${AMBER} shadow-[inset_0_0_0_2px_var(--color-caution)]`

function TripMarkSwatch({ mark }: { mark: TripMark }) {
  const { morning, evening } = TRIP_MARK_HALVES[mark]
  const top = morning === null ? '' : SWATCH_MORNING[morning]
  const bottom = evening === null ? '' : morning === null ? SWATCH_EVENING_ALONE : SWATCH_EVENING[evening]
  return (
    <span aria-hidden="true" className="inline-flex h-4 w-5 flex-col overflow-hidden rounded-sm border border-[var(--color-line)]">
      <span className={`h-1/2 ${top}`} />
      <span className={`h-1/2 ${bottom}`} />
    </span>
  )
}

const pager = 'inline-flex min-h-11 items-center rounded-lg border border-[var(--color-line)] px-3 text-sm hover:bg-[var(--color-accent-soft)]'

/**
 * One day on the grid, drawn the park calendar's way (D48): no school is
 * the background, black stripes are days we cannot go, and the bar is how
 * busy with its number beside it. A day with a price adds the cheapest
 * trip leaving it, and a tap opens those dates.
 */
function FindDayCell({ day, href }: { day: FindDay; href: string | null }) {
  const { cell, price, level } = day
  const body = (
    <>
      <span className={`inline-block min-w-[1.5em] rounded-full text-center text-xs font-semibold sm:text-sm ${cell.today ? 'ring-2 ring-[var(--color-accent)]' : ''}`}>{cell.day}</span>
      {price ? (
        <span className={`block whitespace-nowrap text-[11px] leading-tight tracking-tight tabular-nums sm:text-sm ${level === null ? '' : LEVEL_CLASS[level]}`}>{gridCents(price.cents)}</span>
      ) : null}
      {cell.busyness ? (
        <span className="absolute inset-x-0.5 bottom-1 sm:inset-x-1.5 sm:bottom-1.5">
          <BusyBar level={cell.busyness.level} />
        </span>
      ) : null}
      {cell.blackouts.length > 0 ? <span className="pointer-events-none absolute inset-0" style={CANT_GO} /> : null}
    </>
  )
  const box = 'absolute inset-0 block px-0.5 pt-0.5 text-left sm:px-1.5 sm:pt-1'
  if (href !== null) {
    // A start with a trip shows the trip's own mark when pointed at, so it
    // gets no ring of its own around that mark.
    const pointed = day.price === null ? 'hover:ring-2 hover:ring-inset hover:ring-[var(--color-accent)]' : ''
    return (
      <Link
        href={href}
        prefetch={false}
        aria-label={day.words}
        title={day.words}
        data-trip={day.price === null ? undefined : tripMarksAttr(day.price.trip)}
        className={`${box} ${pointed}`}
      >
        {body}
      </Link>
    )
  }
  return (
    <div title={day.words} className={`${box} ${day.inSearch ? '' : 'opacity-50'}`}>
      <span className="sr-only">{day.words}</span>
      <span aria-hidden="true">{body}</span>
    </div>
  )
}

/**
 * Google Flights' date grid on the park calendar (D48): three months at a
 * time, each day with the cheapest trip leaving it, how busy and whether
 * there is school. Earlier and Later page the months; the search stays.
 */
export function StartGrid({ view, calendars }: { view: ExplorerView; calendars: readonly CalendarMonth[] }) {
  const { search } = view
  if (Object.keys(view.byStart).length === 0 || calendars.length === 0) return null
  const shown = findMonths(search)
  const months = findGrid(view.byStart, search, calendars)
  return (
    <details className={`mt-4 ${loading}`} open>
      <summary className="cursor-pointer text-sm font-medium">Prices by the day you leave</summary>
      <p className="mt-1 max-w-[70ch] text-xs text-[var(--color-ink-soft)]">
        Each day shows the cheapest whole trip leaving it for {partyCountWords(view.people)} with these chips, and how busy the parks are, from 1 quiet to 10 packed. Shaded days
        have no school, striped days we cannot go, and the cheapest third of the prices are in bold green.
      </p>
      <p className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-[var(--color-ink-soft)]">
        <span>Point at a day to see the trip its price is for, the top of each day the morning and the bottom the evening:</span>
        {TRIP_MARKS.map((m) => (
          <span key={m} className="inline-flex items-center gap-1.5">
            <TripMarkSwatch mark={m} />
            {TRIP_MARK_WORDS[m]}
          </span>
        ))}
      </p>
      <nav aria-label="Months shown" className="mt-3 flex items-center justify-between gap-2">
        {shown.earlier ? (
          <Link href={explorerHref(search, { month: shown.earlier })} scroll={false} prefetch={false} className={pager}>
            ‹ Earlier
          </Link>
        ) : (
          <span />
        )}
        <p className="text-center text-sm font-medium">{findMonthsWords(shown.months)}</p>
        {shown.later ? (
          <Link href={explorerHref(search, { month: shown.later })} scroll={false} prefetch={false} className={pager}>
            Later ›
          </Link>
        ) : (
          <span />
        )}
      </nav>
      {/* One month to a row on a phone and a tablet, two on a small laptop, three from a laptop's width on. */}
      <TripHover>
        <div className="mt-3 grid gap-x-6 gap-y-5 lg:grid-cols-2 xl:grid-cols-3">
          {months.map((m) => (
            <div key={m.month} className="min-w-0">
              <p className="text-sm font-medium sm:text-base">{m.words}</p>
              <div className="mt-1 grid grid-cols-7 text-center text-xs text-[var(--color-ink-soft)]" aria-hidden="true">
                {['S', 'M', 'T', 'W', 'T', 'F', 'S'].map((d, i) => (
                  <span key={i}>{d}</span>
                ))}
              </div>
              {/* The 1px gap over the line colour draws the borders between days. */}
              <div className="mt-0.5 grid grid-cols-7 gap-px overflow-hidden rounded-lg border border-[var(--color-line)] bg-[var(--color-line)]">
                {m.weeks.flat().map((d, i) =>
                  d === null ? (
                    <span key={i} className="bg-[var(--color-card)]" />
                  ) : (
                    <div
                      key={d.cell.date}
                      data-date={d.cell.date}
                      className="group relative h-16 overflow-hidden bg-[var(--color-card)] tabular-nums sm:h-20 2xl:h-24"
                      style={d.cell.noSchool ? NO_SCHOOL : undefined}
                    >
                      <span aria-hidden="true" className={MORNING_HALF} />
                      <span aria-hidden="true" className={EVENING_HALF} />
                      <FindDayCell day={d} href={d.price === null ? null : explorerHref(search, { focus: d.price.window })} />
                    </div>
                  ),
                )}
              </div>
            </div>
          ))}
        </div>
      </TripHover>
    </details>
  )
}

/** "2 resorts left out: none has a 1 bedroom that sleeps 5." (D75) */
export function roomlessWords(view: Pick<ExplorerView, 'roomless' | 'guests' | 'search'>): string | null {
  if (view.roomless === 0) return null
  const room = view.search.room ? `a ${ROOM_KIND_WORDS[view.search.room].toLowerCase()}` : 'a room'
  return `${view.roomless} ${view.roomless === 1 ? 'resort' : 'resorts'} left out: none has ${room} that sleeps ${view.guests}.`
}

/** The dates, best or cheapest first, each with the cheapest resort that fits; a tap opens them. */
export function WindowList({ view }: { view: ExplorerView }) {
  const { search } = view
  const roomless = roomlessWords(view)
  if (view.choices.length === 0) {
    return (
      <p className="mt-4 text-sm text-[var(--color-ink-soft)]">
        {view.resorts === 0
          ? roomless !== null
            ? `No resort fits these chips and this room. ${roomless}`
            : view.universalLeftOut
              ? 'No Disney resort fits these chips, and Universal has no park data or prices in Ballast yet.'
              : 'No resort fits these chips.'
          : 'No trip fits: try wider dates, fewer park days, or a higher ceiling.'}
      </p>
    )
  }
  return (
    <>
    {roomless !== null ? <p className="mt-4 text-xs text-[var(--color-ink-soft)]">{roomless}</p> : null}
    {/* One column, two side by side on a wide screen (read across, best first); the 1px gap over the line colour draws the dividers, and an odd last one spans both. */}
    <ol className={`${loading} mt-4 grid gap-px overflow-hidden rounded-xl border border-[var(--color-line)] bg-[var(--color-line)] 2xl:grid-cols-2 2xl:[&>li:last-child:nth-child(odd)]:col-span-2`}>
      {view.choices.map((c) => {
        const o = c.cheapest
        return (
          <li key={`${c.window.firstParkDate}|${c.window.parkDays}`} className="bg-[var(--color-card)]">
            <Link
              href={explorerHref(search, { focus: { firstParkDate: c.window.firstParkDate, parkDays: c.window.parkDays } })}
              prefetch={false}
              className="flex flex-col gap-1 px-4 py-3 hover:bg-[var(--color-accent-soft)] sm:flex-row sm:items-start sm:justify-between sm:gap-4"
            >
              <span className="min-w-0 text-sm">
                <span className="block font-medium">{datesWords(c.window.startDate, c.window.endDate)}</span>
                <span className="block text-xs text-[var(--color-ink-soft)]">{c.words}</span>
                <span className="block text-xs text-[var(--color-ink-soft)]">{c.reasons.join(' · ')}</span>
              </span>
              <span className="sm:shrink-0 sm:text-right">
                <span className="block text-lg font-semibold">{o.totalCents === null ? 'No price yet' : `from ${formatCents(o.totalCents)}`}</span>
                <span className="block text-xs text-[var(--color-ink-soft)]">
                  {resortWords(o.resort.resort.name)} · {o.room.words} · {o.totalCents === null && o.room.kind !== 'standard' ? 'no cash rate for this room yet' : CERTAINTY_WORDS[o.certainty]}
                </span>
                {o.dvc && o.dvc.rental ? <span className="block text-xs text-[var(--color-ink-soft)]">{dvcRentalWords(o.dvc.rental)}</span> : null}
                {o.dvc && o.dvc.availability ? <span className="block text-xs text-[var(--color-ink-soft)]">{dvcOpenWords(o.dvc.availability)}</span> : null}
                <span className="block text-xs text-[var(--color-ink-soft)]">
                  {c.resorts} {c.resorts === 1 ? 'resort fits' : 'resorts fit'} ›
                </span>
              </span>
            </Link>
          </li>
        )
      })}
    </ol>
    </>
  )
}

/** Cost parts, one a line, with how each was worked out and how sure it is. */
export function PartRows({ parts }: { parts: readonly CostPart[] }) {
  return (
    <ul className="space-y-2 text-sm">
      {parts.map((p) => (
        <li key={p.key} className="flex justify-between gap-4">
          <span>
            <span className="font-medium">{p.label}</span>
            <span className="block text-xs text-[var(--color-ink-soft)]">
              {p.detail}
              {p.asOf ? `, as of ${shortDate(p.asOf)}` : ''}
            </span>
          </span>
          <span className="shrink-0 text-right">
            {p.cents === null ? <span className="text-xs">Not in the total</span> : formatCents(p.cents)}
            <span className="block text-xs text-[var(--color-ink-soft)]">{CERTAINTY_WORDS[p.certainty]}</span>
          </span>
        </li>
      ))}
    </ul>
  )
}
