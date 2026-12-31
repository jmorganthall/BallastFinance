/**
 * The DVC rental calendar on Data collection (D72, D74 and D75, proposed):
 * its switch and last run, then, folded away, the tests with their last
 * answer and the room map.
 */
import Link from 'next/link'
import { Money } from '@/components/ui'
import { pullDvcNowAction, setDvcAvailabilityPullAction, testDvcApiAction, testDvcApiMonthAction } from '@/server/actions'
import type { Engine } from '@/server/engine'
import { dvcPullFailure, dvcPullRunningSince } from '@/server/dvc-pull-runner'
import { addDays, dvcMonthTestQuery, dvcNightDetailWords, dvcOpennessByResort, dvcPerPointSpread, dvcPointCostRows, dvcPullPlanWords, dvcRatePerPointCents, DVC_QUERY_MAX_NIGHTS, DVC_ROOM_TYPES_READ, shortDate } from '@/domain'
import { input, smallButton } from '../shared'
import { at, Fold } from './fold'

export async function DvcDetail({ engine, householdId }: { engine: Engine; householdId: string }) {
  const today = engine.today()
  const [prices, dvcLatest, dvcPullOn, dvcLastRun, dvcPlan, dvcMonthWide, dvcRooms] = await Promise.all([
    engine.referencePrices(),
    engine.latestDvcAvailability(),
    engine.dvcAvailabilityPullOn(),
    engine.lastDvcPullRun(),
    engine.dvcPullPlanNow(),
    engine.dvcMonthWideNightDetail(),
    engine.dvcRoomMapRows(),
  ])
  const dvcRunningSince = dvcPullRunningSince(householdId)
  const dvcFailure = dvcPullFailure(householdId)
  const dvcMonthTest = dvcMonthTestQuery(today)
  const dvcUnit = dvcPlan.shape
  const dvcRate = dvcRatePerPointCents(prices)
  const dvcRows = dvcLatest && dvcLatest.read ? dvcPointCostRows(dvcLatest.read, dvcRate) : []
  const dvcOpenness = dvcLatest && dvcLatest.read ? dvcOpennessByResort(dvcLatest.read) : []
  const dvcSpread = dvcPerPointSpread(dvcRows)

  return (
    <>
      <div>
        <p className="text-xs leading-snug text-[var(--color-ink-soft)]">
          Find shows how open a DVC resort&apos;s rooms looked for a trip&apos;s nights, from the answers kept here (Predicted).
          {dvcPullOn
            ? ` Ballast asks every Monday morning for ${dvcPullPlanWords(dvcPlan)}, and skips a ${dvcUnit} it asked for in the last six days. The first refusal stops it.`
            : ` Switch on the pull to have Ballast ask for ${dvcPullPlanWords(dvcPlan)} every Monday morning; until then only the tests below ask.`}
        </p>
        <p className="mt-1 text-xs leading-snug text-[var(--color-ink-soft)]">
          {dvcPlan.shape === 'month'
            ? `It asks a month at a time because the month-wide answer kept ${dvcMonthWide ? shortDate(dvcMonthWide.pulledOn) : ''} lists each night.`
            : dvcMonthWide
              ? `It asks a week at a time because the month-wide answer kept ${shortDate(dvcMonthWide.pulledOn)} gives one level per room for the whole month, which cannot say which week is open.`
              : 'It asks a week at a time until a month-wide answer shows it lists each night: press Test a month below to find out.'}
        </p>
        <div className="mt-2 flex flex-wrap items-center gap-2">
          <form action={setDvcAvailabilityPullAction}>
            <input type="hidden" name="on" value={dvcPullOn ? 'off' : 'on'} />
            <button type="submit" className={smallButton}>
              {dvcPullOn ? 'Stop asking the DVC API' : 'Ask the DVC API every Monday'}
            </button>
          </form>
          {dvcPullOn && dvcRunningSince === null ? (
            <form action={pullDvcNowAction}>
              <button type="submit" className={smallButton}>
                Pull now
              </button>
            </form>
          ) : null}
        </div>
        {dvcRunningSince !== null ? (
          <p className="mt-2 text-xs leading-snug">
            A pull is running. It started {at(dvcRunningSince)} and asks one {dvcUnit} at a time, so it takes a few minutes. Reload this page to see
            what it did.
          </p>
        ) : null}
        {dvcFailure !== null && dvcRunningSince === null ? (
          <p className="mt-2 text-xs leading-snug text-[var(--color-caution)]">The last pull could not finish: {dvcFailure}</p>
        ) : null}
        {dvcLastRun ? (
          <p className="mt-2 text-xs leading-snug">
            Last run {dvcLastRun.finishedAt === null ? shortDate(dvcLastRun.ranOn) : `finished ${at(new Date(dvcLastRun.finishedAt))}`}, a{' '}
            {dvcLastRun.shape} at a time: asked {dvcLastRun.asked} of {dvcLastRun.blocks} {dvcLastRun.shape === 'month' ? 'months' : 'weeks'},{' '}
            {dvcLastRun.kept} kept, {dvcLastRun.unchanged} unchanged, {dvcLastRun.skipped} already fresh.
            {dvcLastRun.stoppedBecause ? <span className="block text-[var(--color-caution)]">{dvcLastRun.stoppedBecause}</span> : null}
          </p>
        ) : null}
      </div>
      <Fold title="Test it, and its last answer">
        <p className="mb-3 text-xs leading-snug text-[var(--color-ink-soft)]">
          One request to the DVC availability calendar your PowerShell script uses, sent plainly: Ballast&apos;s own name, no borrowed headers.
          If it is refused, that shows here and nothing more is tried. A JSON answer is kept exactly as it arrived. Up to {DVC_QUERY_MAX_NIGHTS}{' '}
          nights at a time.
        </p>
        <form action={testDvcApiAction} className="flex flex-wrap items-end gap-2">
          <label className="text-xs text-[var(--color-ink-soft)]">
            First night
            <input type="date" name="first_night" defaultValue={addDays(today, 90)} className={input} required />
          </label>
          <label className="text-xs text-[var(--color-ink-soft)]">
            Last night
            <input type="date" name="last_night" defaultValue={addDays(today, 96)} className={input} required />
          </label>
          <label className="text-xs text-[var(--color-ink-soft)]">
            Guests (optional)
            <input type="number" name="occupancy" min={1} max={12} className={input} />
          </label>
          <button type="submit" className={smallButton}>
            Test the DVC API
          </button>
        </form>
        <form action={testDvcApiMonthAction} className="mt-2 flex flex-wrap items-center gap-2">
          <button type="submit" className={smallButton}>
            Test a month
          </button>
          <span className="text-xs leading-snug text-[var(--color-ink-soft)]">
            Asks the {DVC_QUERY_MAX_NIGHTS} nights from {shortDate(dvcMonthTest.firstNight)} to {shortDate(dvcMonthTest.lastNight)} in one request, kept like
            the test, to see whether a month-wide answer lists each night.
          </span>
        </form>
        {dvcLatest ? (
          <div className="mt-4 text-sm">
            <p className="font-semibold">Last answer, kept {shortDate(dvcLatest.pulledOn)}</p>
            {dvcLatest.stay ? (
              <p className="mt-1 text-xs">
                {dvcLatest.stay.nights === 0
                  ? 'It asked for no nights, so it lists no rooms.'
                  : `For ${dvcLatest.stay.nights} ${dvcLatest.stay.nights === 1 ? 'night' : 'nights'}, ${shortDate(dvcLatest.stay.firstNight)} to ${shortDate(dvcLatest.stay.lastNight)}, checking out ${shortDate(dvcLatest.stay.checkOut)}. Points and prices below are for the whole stay.`}
              </p>
            ) : null}
            {dvcLatest.nightDetail ? <p className="mt-1 text-xs">{dvcNightDetailWords(dvcLatest.nightDetail)}.</p> : null}
            {dvcLatest.summary ? (
              <>
                <p className="mt-1 text-xs">
                  {dvcLatest.summary.skus} rooms listed, {dvcLatest.summary.available} available. Availability levels used:{' '}
                  {dvcLatest.summary.levels.join(', ') || 'none'}.
                </p>
                <ul className="mt-2 divide-y divide-[var(--color-line)] text-xs">
                  {dvcLatest.summary.roomTypes.map((t) => (
                    <li key={t.roomType} className="py-1">
                      <span className="font-medium">{t.words}</span> ({t.roomType}
                      {DVC_ROOM_TYPES_READ.includes(t.roomType) ? ', read from the code' : ''}): {t.skus} listed, {t.available} available
                    </li>
                  ))}
                </ul>
                <p className="mt-2 text-xs">
                  Resorts: {dvcLatest.summary.resorts.map((r) => `${r.name} (${r.codes.join(', ')}, ${r.skus})${r.orlando ? '' : ', not Orlando'}`).join('; ') || 'none'}.
                </p>
                {dvcOpenness.length > 0 ? (
                  <div id="dvc-open" className="mt-3">
                    <p className="font-semibold">How open each resort is</p>
                    <p className="mt-1 text-xs text-[var(--color-ink-soft)]">
                      The share of each resort&apos;s rooms not fully booked for these nights. Predicted: a sign of how busy the resort is, not a room held
                      for you.
                    </p>
                    <ul className="mt-1 divide-y divide-[var(--color-line)] text-xs">
                      {dvcOpenness.map((o) => (
                        <li key={o.name} className="py-1">
                          <span className="font-medium">{o.name}</span>: {o.open} of {o.rooms} rooms open ({Math.round(o.share * 100)}%)
                          {o.partial > 0 ? `, ${o.partial} only some nights` : ''}
                          {o.orlando ? '' : ', not Orlando'}
                        </li>
                      ))}
                    </ul>
                  </div>
                ) : null}
                {dvcLatest.summary.unknown.length > 0 ? (
                  <div className="mt-2 text-xs text-[var(--color-caution)]">
                    <p className="font-medium">
                      {dvcLatest.summary.unknown.length} {dvcLatest.summary.unknown.length === 1 ? 'room Ballast could not read' : 'rooms Ballast could not read'}:
                    </p>
                    <ul>
                      {dvcLatest.summary.unknown.map((u) => (
                        <li key={u.sku}>
                          {u.sku}: {u.why}
                        </li>
                      ))}
                    </ul>
                  </div>
                ) : null}
                <div id="dvc-points" className="mt-3">
                  <p className="font-semibold">Points against price</p>
                  <p className="mt-1 text-xs text-[var(--color-ink-soft)]">
                    Each room&apos;s rental price divided by its points, beside its points at your rate of <Money cents={dvcRate} /> a point
                    (DVC rental, per point, on <Link href="/trips/settings#figures" className="underline">Settings</Link>).
                    {dvcSpread ? (
                      <>
                        {' '}
                        Across {dvcSpread.rooms} rooms a point costs <Money cents={dvcSpread.lowCents} /> to <Money cents={dvcSpread.highCents} />, typically{' '}
                        <Money cents={dvcSpread.medianCents} />.
                      </>
                    ) : null}
                  </p>
                  <div className="mt-2 overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <thead>
                        <tr className="text-[var(--color-ink-soft)]">
                          <th className="py-1 pr-2 font-medium">Resort</th>
                          <th className="py-1 pr-2 font-medium">Room</th>
                          <th className="py-1 pr-2 font-medium">Code</th>
                          <th className="py-1 pr-2 text-right font-medium">Points</th>
                          <th className="py-1 pr-2 text-right font-medium">Rental</th>
                          <th className="py-1 pr-2 text-right font-medium">A point</th>
                          <th className="py-1 text-right font-medium">At your rate</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[var(--color-line)]">
                        {dvcRows.map((r) => (
                          <tr key={r.sku} className={r.available ? '' : 'text-[var(--color-ink-soft)]'}>
                            <td className="py-1 pr-2">{r.resortName}</td>
                            <td className="py-1 pr-2">
                              {r.roomWords}
                              {r.available ? '' : ' (none free)'}
                            </td>
                            <td className="py-1 pr-2">{r.sku}</td>
                            <td className="py-1 pr-2 text-right">{r.points === null ? '' : r.points}</td>
                            <td className="py-1 pr-2 text-right">{r.rentalCents === null ? '' : <Money cents={r.rentalCents} />}</td>
                            <td className="py-1 pr-2 text-right">{r.perPointCents === null ? '' : <Money cents={r.perPointCents} />}</td>
                            <td className="py-1 text-right">{r.atRateCents === null ? '' : <Money cents={r.atRateCents} />}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              </>
            ) : (
              <p className="mt-1 text-xs text-[var(--color-caution)]">The kept answer could not be read: {dvcLatest.problem}</p>
            )}
          </div>
        ) : null}
      </Fold>
      <Fold title="Room map">
        <div id="room-map" className="text-sm">
          <p className="mt-1 text-xs text-[var(--color-ink-soft)]">
            Which column of Disney&apos;s points chart each DVC room is, for Find&apos;s Room picker. Matched, never read from the chart&apos;s
            column labels: a column whose nights add up to the points the DVC API asked for that room, in most of the kept answers that
            could check it. Sleeps is Ballast&apos;s reading of the room type, the fewest it sleeps anywhere.
          </p>
          {dvcRooms.length === 0 ? (
            <p className="mt-2 text-xs text-[var(--color-ink-soft)]">No kept DVC answers yet: press Pull now.</p>
          ) : (
            <div className="mt-2 overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="text-[var(--color-ink-soft)]">
                    <th className="py-1 pr-2 font-medium">Resort</th>
                    <th className="py-1 pr-2 font-medium">Room</th>
                    <th className="py-1 pr-2 font-medium">Code</th>
                    <th className="py-1 pr-2 font-medium">Picker</th>
                    <th className="py-1 pr-2 text-right font-medium">Sleeps</th>
                    <th className="py-1 pr-2 text-right font-medium">Column</th>
                    <th className="py-1 font-medium">Match</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--color-line)]">
                  {dvcRooms.map((r) => (
                    <tr key={r.key} className={r.matched ? '' : 'text-[var(--color-ink-soft)]'}>
                      <td className="py-1 pr-2">{r.resort}</td>
                      <td className="py-1 pr-2">{r.room}</td>
                      <td className="py-1 pr-2">{r.code}</td>
                      <td className="py-1 pr-2">{r.picker}</td>
                      <td className="py-1 pr-2 text-right">{r.sleeps}</td>
                      <td className="py-1 pr-2 text-right">{r.column}</td>
                      <td className="py-1">{r.match}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </Fold>
    </>
  )
}
