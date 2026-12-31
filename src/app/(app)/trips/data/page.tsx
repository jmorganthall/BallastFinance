/**
 * Trips, Data collection: where Ballast's trip figures come from and what
 * is waiting to be kept. Park data (weather, hours, crowds, D28-D29, D42),
 * what a night costs (D55 (5)) and the park data sources. Most of it runs on
 * its own (D70 proposed); only a big move in a price waits here.
 */
import Link from 'next/link'
import { requireEngine } from '@/server/session'
import { Card, humanDate, Money } from '@/components/ui'
import {
  discardCrowdPullAction,
  keepCrowdPullAction,
  refreshParkDataAction,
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
  testDvcApiAction,
  testDvcApiMonthAction,
  pullDvcNowAction,
  setDvcAvailabilityPullAction,
} from '@/server/actions'
import type { SourceArrived } from '@/server/engine'
import { crowdRun } from '@/server/crowd-run'
import { dvcPullFailure, dvcPullRunningSince } from '@/server/dvc-pull-runner'
import { addDays, dvcMonthTestQuery, dvcNightDetailWords, dvcPullPlanWords, DVC_QUERY_MAX_NIGHTS, DVC_ROOM_TYPES_READ, dvcOpennessByResort, dvcPerPointSpread, dvcPointCostRows, dvcRatePerPointCents, crowdPullSummary, ratesPullSummary, POINTS_CREDIT, QUEUE_TIMES_ATTRIBUTION, RESORTINGS_CREDIT, stayKey, stayWords, shortDate } from '@/domain'
import { input, secondaryButton, sectionTitle, smallButton, TripsHeader } from '../shared'
import { CrowdRunStatus } from './crowd-run-status'

export const dynamic = 'force-dynamic'

/** A moment as the household reads it: "Nov 30, 2026, 5:03 AM". */
const at = (when: Date) =>
  new Intl.DateTimeFormat('en-US', {
    dateStyle: 'medium',
    timeStyle: 'short',
    timeZone: process.env.HOUSEHOLD_TIMEZONE || 'America/Chicago',
  }).format(when)

/** One source: how far its days reach and when they last came, or that nothing has. */
function Arrived({ what, from, got }: { what: string; from: string; got: SourceArrived }) {
  return (
    <li>
      <span className="font-medium">{what}</span> from {from}:{' '}
      {got.reaches && got.fetchedOn ? (
        <>
          through {humanDate(got.reaches)}, fetched {humanDate(got.fetchedOn)}
        </>
      ) : (
        <span className="text-[var(--color-caution)]">nothing has arrived yet</span>
      )}
    </li>
  )
}

export default async function TripsDataPage({
  searchParams,
}: {
  searchParams: Promise<{
    error?: string
    saved?: string
    month?: string
    refreshed?: string
  }>
}) {
  const { error, saved, month: monthParam, refreshed } = await searchParams
  const { engine, viewer } = await requireEngine()
  const today = engine.today()
  const month = monthParam && /^\d{4}-(0[1-9]|1[0-2])$/.test(monthParam) ? monthParam : today.slice(0, 7)
  const [pendingCrowds, shape, stays, lodgingPull, quotes, lodgingPullOn, pointsPull, pointsPullOn, prices, arrived, swings, dvcLatest, dvcPullOn, dvcLastRun, dvcPlan, dvcMonthWide, dvcRooms] = await Promise.all([
    engine.pendingCrowdPull(),
    engine.tripShape(),
    engine.lodgingStays(),
    engine.pendingLodgingPull(),
    engine.lodgingQuotes(),
    engine.lodgingPullOn(),
    engine.pendingPointsPull(),
    engine.pointsPullOn(),
    engine.referencePrices(),
    engine.parkDataArrived(),
    engine.pendingLodgingSwings(),
    engine.latestDvcAvailability(),
    engine.dvcAvailabilityPullOn(),
    engine.lastDvcPullRun(),
    engine.dvcPullPlanNow(),
    engine.dvcMonthWideNightDetail(),
    engine.dvcRoomMapRows(),
  ])
  const dvcRunningSince = dvcPullRunningSince(viewer.householdId)
  const dvcFailure = dvcPullFailure(viewer.householdId)
  const dvcMonthTest = dvcMonthTestQuery(today)
  const dvcUnit = dvcPlan.shape
  const dvcRate = dvcRatePerPointCents(prices)
  const dvcRows = dvcLatest && dvcLatest.read ? dvcPointCostRows(dvcLatest.read, dvcRate) : []
  const dvcOpenness = dvcLatest && dvcLatest.read ? dvcOpennessByResort(dvcLatest.read) : []
  const dvcSpread = dvcPerPointSpread(dvcRows)
  const stayChoices = stays.includes(stayKey(shape.stay)) ? stays : [...stays, stayKey(shape.stay)]

  return (
    <>
      <TripsHeader current="data" error={error} saved={saved} />
      <h2 id="on-its-own" className={sectionTitle + ' mt-0'}>
        What Ballast collects on its own
      </h2>
      <Card>
        <ul className="space-y-1 text-sm">
          <li>
            <span className="font-medium">Every night:</span> the weather and its outlook, how busy every Disney and Universal park will be for the next 30 days, how busy each turned out to be, and their hours as far ahead as they are posted.
          </li>
          <li>
            <span className="font-medium">Every Sunday:</span> Thrill Data&apos;s crowd calendar for the next twelve months, kept as it arrives.
          </li>
          <li>
            <span className="font-medium">Every Monday:</span> Disney&apos;s rates from resortings.com, while that read is on below. A rate that moved
            more than a fifth waits here for you. Then the DVC rental calendar, while that pull is on below.
          </li>
          <li>
            <span className="font-medium">The first of each month:</span> Disney&apos;s points charts, while that read is on below.
          </li>
          <li>
            <span className="font-medium">Every half hour while parks are open:</span> posted waits, to learn how busy a day usually is. While a trip is on,
            every five minutes, for its In the park page.
          </li>
        </ul>
        <p className="mt-3 text-xs text-[var(--color-ink-soft)]">
          None of this needs a key or any setting up. Everything read is stored as it arrived, so a figure kept by mistake can be read again. A level you typed yourself always wins.
        </p>
      </Card>

      <h2 id="arrived" className={sectionTitle}>
        What has arrived
      </h2>
      <Card>
        <ul className="space-y-1 text-sm">
          <Arrived what="Forecast" from="National Weather Service, then Open-Meteo" got={arrived.weather} />
          <Arrived what="Park hours" from="ThemeParks.wiki" got={arrived.hours} />
          <Arrived what="How busy each park will be, Disney and Universal" from="Parky" got={arrived.forecast} />
          <Arrived what="How busy Disney's parks will be, kept in reserve" from="Queue-Times" got={arrived.outlook} />
          <li>
            <span className="font-medium">How busy each park turned out to be</span> from Queue-Times, for last year&apos;s levels:{' '}
            {arrived.past.from && arrived.past.to ? (
              <>
                {humanDate(arrived.past.from)} to {humanDate(arrived.past.to)}, at {arrived.past.parks} of 7 parks
              </>
            ) : (
              <span className="text-[var(--color-caution)]">nothing has arrived yet</span>
            )}
          </li>
          <Arrived what="How busy, the months after that" from="Thrill Data" got={arrived.calendar} />
          {arrived.calendarProblem ? (
            <li className="text-[var(--color-caution)]">
              Thrill Data was last asked {humanDate(arrived.calendarProblem.on)} and brought nothing. {arrived.calendarProblem.problem}
            </li>
          ) : null}
          <li>
            <span className="font-medium">Posted waits</span> from Queue-Times:{' '}
            {arrived.waits.latest ? (
              <>
                {arrived.waits.postings.toLocaleString('en-US')} kept, the newest posted {at(arrived.waits.latest)}
              </>
            ) : (
              <span className="text-[var(--color-caution)]">nothing has arrived yet</span>
            )}
          </li>
        </ul>
        <CrowdRunStatus run={crowdRun()} at={at} />
        <p className="mt-3 text-xs text-[var(--color-ink-soft)]">
          <a href={QUEUE_TIMES_ATTRIBUTION.url} target="_blank" rel="noopener noreferrer" className="underline underline-offset-4">
            {QUEUE_TIMES_ATTRIBUTION.text}
          </a>
          . On any one day every park&apos;s number comes from the same place, so the parks can be compared: Parky&apos;s forecast for the next 30 days, then how busy each park was on the same weekday last year (around Easter, the same day around last Easter). Past the posted days the calendar also shows typical weather and no park hours.
        </p>
      </Card>

      <h2 id="park-data" className={sectionTitle}>
        Park data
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
        <form action={refreshParkDataAction} className="flex flex-wrap items-end gap-3">
          <label className="block text-xs text-[var(--color-ink-soft)]">
            Month, and the one after
            <input name="month" type="month" defaultValue={month} className={input} />
          </label>
          <button type="submit" className={smallButton}>
            Refresh park data
          </button>
          <Link href={`/trips/calendar?month=${month}#calendar`} className="text-sm underline underline-offset-4">
            See it on the calendar
          </Link>
        </form>
        <p className="mt-2 text-xs text-[var(--color-ink-soft)]">
          Now, rather than overnight: the weather, the parks&apos; hours and the crowd outlook, and Thrill Data&apos;s crowd calendar for the month and the next, held above until you keep it.
        </p>
      </Card>

      <div data-wide="" className="lg:columns-2 lg:gap-6 2xl:columns-3">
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
                <>: Ballast reads its prices-by-month page every Monday and keeps it, unless a rate moved more than a fifth; then it waits here for you.</>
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
                {swings.length > 0 ? (
                  <div className="mt-2">
                    <p>These moved more than a fifth from what is kept:</p>
                    <ul className="mt-1 text-xs">
                      {swings.slice(0, 8).map((w) => (
                        <li key={`${w.stay}|${w.period}|${w.periodStart}`}>
                          {stayWords(w.stay)}, {w.period === 'week' ? 'week of' : 'month of'} {shortDate(w.periodStart)} {w.periodStart.slice(0, 4)}:{' '}
                          <Money cents={w.fromCents} /> to <Money cents={w.toCents} /> a night
                        </li>
                      ))}
                      {swings.length > 8 ? <li>and {swings.length - 8} more</li> : null}
                    </ul>
                  </div>
                ) : null}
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
                {pointsPullOn ? ' Ballast reads them on the first of each month and keeps any new chart.' : ' Switch on the monthly read to fetch them.'}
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
                <select name="stay" defaultValue={stayKey(shape.stay)} className={input}>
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
          <h2 id="dvc-api" className={sectionTitle}>
            DVC rental availability
          </h2>
          <Card>
            <div className="mb-4 rounded-xl border border-[var(--color-line)] p-3">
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
                  <button type="submit" className={secondaryButton}>
                    {dvcPullOn ? 'Stop asking the DVC API' : 'Ask the DVC API every Monday'}
                  </button>
                </form>
                {dvcPullOn && dvcRunningSince === null ? (
                  <form action={pullDvcNowAction}>
                    <button type="submit" className={secondaryButton}>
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
              <button type="submit" className={secondaryButton}>
                Test the DVC API
              </button>
            </form>
            <form action={testDvcApiMonthAction} className="mt-2 flex flex-wrap items-center gap-2">
              <button type="submit" className={secondaryButton}>
                Test a month
              </button>
              <span className="text-xs leading-snug text-[var(--color-ink-soft)]">
                Asks the {DVC_QUERY_MAX_NIGHTS} nights from {shortDate(dvcMonthTest.firstNight)} to {shortDate(dvcMonthTest.lastNight)} in one request, kept like
                the test, to see whether a month-wide answer lists each night.
              </span>
            </form>
            {dvcLatest ? (
              <div className="mt-3 rounded-xl bg-[var(--color-accent-soft)] p-3 text-sm">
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
            <div id="room-map" className="mt-4 text-sm">
              <p className="font-semibold">Room map</p>
              <p className="mt-1 text-xs text-[var(--color-ink-soft)]">
                Which column of Disney&apos;s points chart each DVC room is, for Find&apos;s Room picker. Matched, never read from the chart&apos;s
                column labels: a column whose nights add up to the points the DVC API asked for that room, in most of the kept answers that
                could check it. Sleeps is Ballast&apos;s reading of the room type, the fewest it sleeps anywhere.
              </p>
              {dvcRooms.length === 0 ? (
                <p className="mt-2 text-xs text-[var(--color-ink-soft)]">No kept DVC answers yet: press Pull now above.</p>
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
          </Card>
        </section>
      </div>
    </>
  )
}
