/**
 * Find, Google Flights style (D68, proposed): one search bar, dropdown
 * chips, Best and Cheapest, and the dates first. Each set of dates shows
 * the cheapest resort that fits it; a tap opens the dates
 * (/trips/window) to pick the resort, Lightning Lane and the rest.
 * Server-rendered: the search, the chips and the add-ons live in the
 * address, never saved. Every figure is the domain's (exploreOptions,
 * windowChoices, narrowingChips); this file lays them out.
 */

import Link from 'next/link'
import {
  ADD_ON_PARKS,
  addOnsChanged,
  CERTAINTY_WORDS,
  changeAddOn,
  CHIP_ROW_WORDS,
  CHIP_ROWS,
  deltaWords,
  EXPLORER_SORT_WORDS,
  EXPLORER_SORTS,
  explorerExtraParams,
  explorerHref,
  explorerRowOffHref,
  explorerRowOn,
  formatCents,
  LIGHTNING_LANE_WORDS,
  NO_ADD_ON_CHANGE,
  PARK_HOPPER_WORDS,
  PARK_LABELS,
  shortDate,
  weekdayName,
  type CostPart,
  type ExplorerView,
  type LightningLaneChoice,
  type ParkHopperChoice,
} from '@/domain'

const chip = 'rounded-full border px-3 py-1 text-sm'
const chipOn = 'border-[var(--color-accent)] bg-[var(--color-accent-soft)] font-medium'
const chipOff = 'border-[var(--color-line)]'
const field = 'mt-1 w-full rounded-lg border border-[var(--color-line)] bg-[var(--color-surface)] px-3 py-2 text-base text-[var(--color-ink)]'
const menu = 'absolute left-0 z-20 mt-2 w-72 rounded-xl border border-[var(--color-line)] bg-[var(--color-surface)] p-2 shadow-lg'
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

/** The search bar: dates, park days and Search, with the ceiling and Definite tucked under More. */
export function FindSearch({ view }: { view: ExplorerView }) {
  const { search } = view
  const days = search.parkDays.min === search.parkDays.max ? `${search.parkDays.min}` : `${search.parkDays.min}-${search.parkDays.max}`
  const more = search.underCents !== null || search.definiteOnly
  return (
    <form action="/trips#explorer" method="get">
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-[1fr_1fr_8rem_auto]">
        <label className="block text-xs text-[var(--color-ink-soft)]">
          Leave on or after
          <input name="from" type="date" defaultValue={search.from} className={field} />
        </label>
        <label className="block text-xs text-[var(--color-ink-soft)]">
          Home by
          <input name="to" type="date" defaultValue={search.to} className={field} />
        </label>
        <label className="block text-xs text-[var(--color-ink-soft)]">
          Park days
          <input name="days" defaultValue={days} placeholder="3-4" inputMode="numeric" className={field} />
        </label>
        <div className="flex items-end">
          <button type="submit" className="w-full rounded-lg bg-[var(--color-accent)] px-4 py-2 text-sm font-medium text-[var(--color-on-fill)]">
            Search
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
      {explorerExtraParams(search).map(([name, value]) => (
        <input key={name} type="hidden" name={name} value={value} />
      ))}
    </form>
  )
}

/** Area, Tier and Way to the parks as dropdowns, each choice with what it costs against the cheapest now. */
export function NarrowingMenus({ view }: { view: ExplorerView }) {
  return (
    <>
      {CHIP_ROWS.map((row) => {
        const chips = view.chips.filter((c) => c.dimension === row)
        if (chips.length === 0) return null
        const narrowed = explorerRowOn(view.search, row)
        const current = chips.find((c) => c.on)
        return (
          <details key={row} className="relative">
            <summary className={`${chip} ${narrowed ? chipOn : chipOff} cursor-pointer list-none`}>
              {CHIP_ROW_WORDS[row]}: {current ? current.words : 'Any'} ▾
            </summary>
            <div className={menu}>
              <Link href={explorerRowOffHref(view.search, row)} aria-current={narrowed ? undefined : 'true'} className={menuItem}>
                <span className={narrowed ? '' : 'font-medium'}>Any</span>
              </Link>
              {chips.map((c) => (
                <Link key={c.value} href={c.href} aria-current={c.on ? 'true' : undefined} className={menuItem}>
                  <span className={c.on ? 'font-medium' : ''}>{c.words}</span>
                  <span className="text-xs text-[var(--color-ink-soft)]">{c.deltaCents === null ? (c.on ? 'on' : '') : deltaWords(c.deltaCents)}</span>
                </Link>
              ))}
            </div>
          </details>
        )
      })}
    </>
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
                  <Link key={c} href={href({ park, lightningLane: c })} aria-current={on ? 'true' : undefined} className={`${chip} ${on ? chipOn : chipOff}`}>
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
            <Link key={c} href={href({ parkHopper: c })} aria-current={on ? 'true' : undefined} className={`${chip} ${on ? chipOn : chipOff}`}>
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
            <Link key={`${v}`} href={href({ memoryMaker: v })} aria-current={on ? 'true' : undefined} className={`${chip} ${on ? chipOn : chipOff}`}>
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
            <Link href={explorerHref(search, { addOns: NO_ADD_ON_CHANGE })} className="underline">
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
            aria-current={search.sort === s ? 'true' : undefined}
            className={`rounded-full px-3 py-1 text-sm ${search.sort === s ? 'bg-[var(--color-accent)] font-medium text-[var(--color-on-fill)]' : ''}`}
          >
            {EXPLORER_SORT_WORDS[s]}
          </Link>
        ))}
      </nav>
      <NarrowingMenus view={view} />
      <details className="relative">
        <summary className={`${chip} ${addOnsChanged(search.addOns) ? chipOn : chipOff} cursor-pointer list-none`}>
          Lightning Lane and extras: {addOnsChanged(search.addOns) ? 'changed' : 'usual'} ▾
        </summary>
        <div className={menu + ' w-[min(36rem,90vw)] p-4'}>
          <AddOnPicker view={view} />
        </div>
      </details>
    </div>
  )
}

/** The dates, best or cheapest first, each with the cheapest resort that fits; a tap opens them. */
export function WindowList({ view }: { view: ExplorerView }) {
  const { search } = view
  if (view.choices.length === 0) {
    return (
      <p className="mt-4 text-sm text-[var(--color-ink-soft)]">
        {view.resorts === 0
          ? view.universalLeftOut
            ? 'No Disney resort fits these chips, and Universal has no park data or prices in Ballast yet.'
            : 'No resort fits these chips.'
          : 'No trip fits: try wider dates, fewer park days, or a higher ceiling.'}
      </p>
    )
  }
  return (
    <ol className="mt-4 divide-y divide-[var(--color-line)] rounded-xl border border-[var(--color-line)]">
      {view.choices.map((c) => {
        const o = c.cheapest
        return (
          <li key={`${c.window.firstParkDate}|${c.window.parkDays}`}>
            <Link
              href={explorerHref(search, { focus: { firstParkDate: c.window.firstParkDate, parkDays: c.window.parkDays } })}
              className="flex items-start justify-between gap-4 px-4 py-3 hover:bg-[var(--color-accent-soft)]"
            >
              <span className="min-w-0 text-sm">
                <span className="block font-medium">{datesWords(c.window.startDate, c.window.endDate)}</span>
                <span className="block text-xs text-[var(--color-ink-soft)]">{c.words}</span>
                <span className="block text-xs text-[var(--color-ink-soft)]">{c.reasons.join(' · ')}</span>
              </span>
              <span className="shrink-0 text-right">
                <span className="block text-lg font-semibold">{o.totalCents === null ? 'No price yet' : `from ${formatCents(o.totalCents)}`}</span>
                <span className="block text-xs text-[var(--color-ink-soft)]">
                  {resortWords(o.resort.resort.name)}, {CERTAINTY_WORDS[o.certainty].toLowerCase()}
                </span>
                <span className="block text-xs text-[var(--color-ink-soft)]">
                  {c.resorts} {c.resorts === 1 ? 'resort fits' : 'resorts fit'} ›
                </span>
              </span>
            </Link>
          </li>
        )
      })}
    </ol>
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
