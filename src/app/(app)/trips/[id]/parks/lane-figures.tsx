/**
 * What Lightning Lane costs at one park and when each ride's runs out, folded
 * under the day. A price for the day itself looks different from what things
 * usually cost, and the sellout times say which days they come from: they are
 * history, never a forecast. The figures are lanesOnDay's.
 */

import { formatCents, goneWords, LIGHTNING_LANE_CREDIT, PARK_LABELS, shortDate, type CivilDate, type LanesOnDay, type UsualPrice } from '@/domain'
import { dayName } from './day-name'

const fine = 'text-xs text-[var(--color-ink-soft)]'
const outside = 'underline underline-offset-4'

/** "$37", or "$37.50" when there are cents. */
const price = (cents: number) => formatCents(cents).replace(/\.00$/, '')

function PriceRow({ name, onDate, usual, date }: { name: string; onDate: number | null; usual: UsualPrice | null; date: CivilDate }) {
  if (onDate === null && !usual) return null
  return (
    <li className="flex items-baseline justify-between gap-3 py-1">
      <span className="min-w-0 text-sm">{name}</span>
      <span className="shrink-0 text-right">
        {onDate !== null ? (
          <span className="block text-sm font-semibold">
            {price(onDate)} on {shortDate(date)}
          </span>
        ) : null}
        {usual ? (
          <span className={`block ${fine}`}>
            usually {price(usual.medianCents)}
            {usual.lowCents === usual.highCents ? '' : ` (${price(usual.lowCents)} to ${price(usual.highCents)})`}
          </span>
        ) : null}
      </span>
    </li>
  )
}

export function LaneFigures({ lanes, readOn }: { lanes: LanesOnDay; readOn: CivilDate | null }) {
  const { multi, singles, runOut, lasting, soldOutOver, date } = lanes
  const first = runOut.slice(0, 2).map((r) => r.name)
  const hasPrices = multi.usual !== null || multi.onDateCents !== null || singles.length > 0
  return (
    <details className="mt-2 px-2">
      <summary className="min-h-11 cursor-pointer py-2 text-sm">
        <span className="text-[var(--color-accent)]">Lightning Lane at {PARK_LABELS[lanes.park]}</span>
        <span className={`block ${fine}`}>
          {[
            multi.onDateCents !== null ? `Multi Pass ${price(multi.onDateCents)}` : multi.usual ? `Multi Pass usually ${price(multi.usual.medianCents)}` : null,
            first.length > 0 ? `first to run out: ${first.join(', ')}` : null,
          ]
            .filter((w) => w !== null)
            .join(' · ')}
        </span>
      </summary>
      {hasPrices ? (
        <>
          <h5 className="mt-1 text-sm font-medium">What it costs a person</h5>
          <ul className="divide-y divide-[var(--color-line)]">
            <PriceRow name="Multi Pass" onDate={multi.onDateCents} usual={multi.usual} date={date} />
            {singles.map((s) => (
              <PriceRow key={s.ride.slug} name={`Single Pass, ${s.ride.name}`} onDate={s.onDateCents} usual={s.ride} date={date} />
            ))}
          </ul>
          <p className={fine}>“Usually” is the prices seen in the last 30 days.{multi.onDateCents === null ? ` SupaPark has no Multi Pass price for ${dayName(date)}.` : ''}</p>
        </>
      ) : null}
      {soldOutOver ? (
        <>
          <h5 className="mt-3 text-sm font-medium">When they ran out</h5>
          <p className={fine}>
            On a typical day, {shortDate(soldOutOver.from)} to {shortDate(soldOutOver.to)}. This is not a forecast for {dayName(date)}.
          </p>
          {runOut.length > 0 ? (
            <ul className="divide-y divide-[var(--color-line)]">
              {runOut.map((r) => (
                <li key={r.slug} className="flex items-baseline justify-between gap-3 py-1 text-sm">
                  <span className="min-w-0">
                    {r.name}
                    {r.single ? <span className={`ml-1.5 ${fine}`}>Single Pass</span> : null}
                  </span>
                  <span className="shrink-0 text-right">
                    {goneWords(r.goneAt!)}
                    <span className={`block ${fine}`}>
                      {r.soldOutDays} of {r.measuredDays} days
                    </span>
                  </span>
                </li>
              ))}
            </ul>
          ) : null}
          {lasting.length > 0 ? <p className={`mt-1 ${fine}`}>Usually lasted all day: {lasting.map((r) => r.name).join(', ')}</p> : null}
        </>
      ) : null}
      <p className={`mt-2 ${fine}`}>
        {LIGHTNING_LANE_CREDIT.text} (
        <a href={LIGHTNING_LANE_CREDIT.selloutsUrl} target="_blank" rel="noreferrer" className={outside}>
          sellout times
        </a>
        ,{' '}
        <a href={LIGHTNING_LANE_CREDIT.pricesUrl} target="_blank" rel="noreferrer" className={outside}>
          prices
        </a>
        ){readOn ? `, read ${shortDate(readOn)}` : ''}. Disney&apos;s own app has the final price.
      </p>
    </details>
  )
}
