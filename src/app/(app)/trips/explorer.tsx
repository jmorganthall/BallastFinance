/**
 * The trip explorer (D68, proposed): pick the dates a trip must fit inside
 * and see the best whole trips by car, every Disney resort at once, then
 * narrow by area, tier or way to the parks. Each chip says what it costs
 * you against the cheapest trip now. Server-rendered: the search and the
 * chips live in the address, never saved. Every figure is the domain's
 * (exploreOptions, narrowingChips); this file lays them out.
 */

import Link from 'next/link'
import {
  AREA_WORDS,
  CERTAINTY_WORDS,
  CHIP_ROW_WORDS,
  CHIP_ROWS,
  deltaWords,
  explorerRowOffHref,
  explorerRowOn,
  formatCents,
  optionTripHref,
  shortDate,
  weekdayName,
  type ExplorerView,
} from '@/domain'

const smallButton = 'rounded-lg border border-[var(--color-line)] px-3 py-2 text-sm font-medium'
const chip = 'rounded-full border px-3 py-1 text-sm'
const chipOn = 'border-[var(--color-accent)] bg-[var(--color-accent-soft)] font-medium'
const chipOff = 'border-[var(--color-line)]'
const input = 'mt-1 w-full rounded-lg border border-[var(--color-line)] bg-[var(--color-surface)] px-3 py-2 text-base text-[var(--color-ink)]'

function dayWord(date: string): string {
  return weekdayName(date).slice(0, 3)
}

export function ExplorerSection({ view }: { view: ExplorerView }) {
  const { search } = view
  const n = search.narrowing
  const days = search.parkDays.min === search.parkDays.max ? `${search.parkDays.min}` : `${search.parkDays.min}-${search.parkDays.max}`
  return (
    <div>
      <form action="/trips#explorer" method="get" className="grid grid-cols-2 gap-3 sm:grid-cols-5">
        <label className="block text-xs text-[var(--color-ink-soft)]">
          Leave on or after
          <input name="from" type="date" defaultValue={search.from} className={input} />
        </label>
        <label className="block text-xs text-[var(--color-ink-soft)]">
          Home by
          <input name="to" type="date" defaultValue={search.to} className={input} />
        </label>
        <label className="block text-xs text-[var(--color-ink-soft)]">
          Park days
          <input name="days" defaultValue={days} placeholder="3-4" inputMode="numeric" className={input} />
        </label>
        <label className="block text-xs text-[var(--color-ink-soft)]">
          Under, dollars
          <input name="under" defaultValue={search.underCents === null ? '' : `${search.underCents / 100}`} placeholder="Any" inputMode="numeric" className={input} />
        </label>
        <div className="flex flex-col justify-end gap-2">
          <label className="flex items-center gap-2 text-xs">
            <input type="checkbox" name="definite" value="1" defaultChecked={search.definiteOnly} />
            Definite prices only
          </label>
          {n.areas ? <input type="hidden" name="area" value={n.areas.join(',')} /> : null}
          {n.tiers ? <input type="hidden" name="tier" value={n.tiers.join(',')} /> : null}
          {n.modes ? <input type="hidden" name="way" value={n.modes.join(',')} /> : null}
          {n.resortIds ? <input type="hidden" name="resort" value={n.resortIds.join(',')} /> : null}
          <button type="submit" className={smallButton}>
            Search
          </button>
        </div>
      </form>

      <div className="mt-4 space-y-2">
        {CHIP_ROWS.map((row) => {
          const chips = view.chips.filter((c) => c.dimension === row)
          if (chips.length === 0) return null
          const narrowed = explorerRowOn(search, row)
          return (
            <nav key={row} aria-label={CHIP_ROW_WORDS[row]} className="flex flex-wrap items-center gap-2">
              <span className="w-28 shrink-0 text-xs text-[var(--color-ink-soft)]">{CHIP_ROW_WORDS[row]}</span>
              <Link href={explorerRowOffHref(search, row)} aria-current={narrowed ? undefined : 'true'} className={`${chip} ${narrowed ? chipOff : chipOn}`}>
                Any
              </Link>
              {chips.map((c) => (
                <Link key={c.value} href={c.href} aria-current={c.on ? 'true' : undefined} className={`${chip} ${c.on ? chipOn : chipOff}`}>
                  {c.words}
                  {c.deltaCents === null ? null : <span className="ml-1 text-xs text-[var(--color-ink-soft)]">{deltaWords(c.deltaCents)}</span>}
                </Link>
              ))}
            </nav>
          )
        })}
      </div>

      {view.top.length === 0 ? (
        <p className="mt-4 text-sm text-[var(--color-ink-soft)]">
          {view.resorts === 0
            ? view.universalLeftOut
              ? 'No Disney resort fits these chips, and Universal has no park data or prices in Ballast yet.'
              : 'No resort fits these chips.'
            : 'No trip fits: try wider dates, fewer park days, or a higher ceiling.'}
        </p>
      ) : (
        <ol className="mt-4 divide-y divide-[var(--color-line)]">
          {view.top.map((o, i) => (
            <li key={`${o.window.startDate}|${o.window.parkDays}|${o.resort.resort.id}`} className="py-3">
              <div className="flex items-start justify-between gap-4">
                <div className="min-w-0 text-sm">
                  <span className="font-medium">
                    {i + 1}. {dayWord(o.window.startDate)} {shortDate(o.window.startDate)} – {dayWord(o.window.endDate)} {shortDate(o.window.endDate)},{' '}
                    {o.window.endDate.slice(0, 4)}
                  </span>
                  <span className="block">
                    {o.resort.resort.name}
                    {o.resort.area ? <span className="text-[var(--color-ink-soft)]"> · {AREA_WORDS[o.resort.area]}</span> : null}
                  </span>
                  <span className="block text-[var(--color-ink-soft)]">{o.words}</span>
                </div>
                <div className="shrink-0 text-right">
                  <span className="block text-lg font-semibold">{o.totalCents === null ? 'No price yet' : formatCents(o.totalCents)}</span>
                  <span className="block text-xs text-[var(--color-ink-soft)]">{CERTAINTY_WORDS[o.certainty]}</span>
                </div>
              </div>
              <p className="mt-1 text-xs text-[var(--color-ink-soft)]">{o.reasons.join(' · ')}</p>
              <details className="mt-2 text-xs">
                <summary className="cursor-pointer">What&apos;s in it</summary>
                <ul className="mt-2 space-y-1">
                  {o.parts.map((p) => (
                    <li key={p.key} className="flex justify-between gap-4">
                      <span>
                        <span className="font-medium">{p.label}</span>
                        <span className="block text-[var(--color-ink-soft)]">
                          {p.detail}
                          {p.asOf ? `, as of ${shortDate(p.asOf)}` : ''}
                        </span>
                      </span>
                      <span className="shrink-0 text-right">
                        {p.cents === null ? 'Not in the total' : formatCents(p.cents)}
                        <span className="block text-[var(--color-ink-soft)]">{CERTAINTY_WORDS[p.certainty]}</span>
                      </span>
                    </li>
                  ))}
                </ul>
              </details>
              <Link href={optionTripHref(o)} className={smallButton + ' mt-2 inline-block'}>
                Make this a trip
              </Link>
            </li>
          ))}
        </ol>
      )}

      <p className="mt-2 text-xs leading-snug text-[var(--color-ink-soft)]">
        Every trip fits between {shortDate(search.from)} and {shortDate(search.to)}, {search.to.slice(0, 4)}, travel days included: {view.considered} trips priced across{' '}
        {view.resorts} {view.resorts === 1 ? 'resort' : 'resorts'}. Ranked on what sleeping costs, against trips with the same park days, with how busy and school as on
        the best times above; tickets, food and the drive cost the same whatever the week. Usual figures are predicted.
        {view.vehicle ? ` Fuel is priced for the ${view.vehicle.name}.` : ' No car with miles per gallon yet, so fuel is left out.'}
        {view.excludedByBlackout > 0 ? ` ${view.excludedByBlackout} left out for days we cannot go.` : ''}
        {view.excludedByPrice > 0 ? ` ${view.excludedByPrice} over the ceiling.` : ''}
        {view.excludedByCertainty > 0 ? ` ${view.excludedByCertainty} without definite prices.` : ''}
        {view.universalLeftOut ? ' Universal resorts are left out until Ballast has their park data and prices.' : ''}
      </p>
    </div>
  )
}
