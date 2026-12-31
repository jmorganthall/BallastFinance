/**
 * Trips, Data collection: is what Ballast collects fresh, and is anything
 * broken? One line a source, folded; what Ballast reads saves itself, and the
 * only question here is about hotel prices that moved more than a fifth, once
 * for all of them (D70). The states come from `Engine.dataSources`.
 */
import type { ReactNode } from 'react'
import { requireEngine } from '@/server/session'
import { Card, humanDate, Money } from '@/components/ui'
import {
  declineMovedRatesAction,
  pullLodgingPageAction,
  pullPointChartsAction,
  readLodgingPasteAction,
  refreshParkDataAction,
  removeLodgingQuoteAction,
  setLodgingPullAction,
  setPointsPullAction,
  typeLodgingQuoteAction,
  useMovedRatesAction,
} from '@/server/actions'
import {
  crowdRunWords,
  DATA_SOURCES,
  dataHeadline,
  inTrouble,
  POINTS_CREDIT,
  QUEUE_TIMES_ATTRIBUTION,
  refusedChartLine,
  RESORTINGS_CREDIT,
  shortDate,
  SOURCE_STATE_WORDS,
  stayKey,
  stayWords,
  swingSummary,
  type DataSourceKey,
  type DataSourceRow,
  type SourceState,
} from '@/domain'
import { input, primaryButton, secondaryButton, sectionTitle, smallButton, TripsHeader } from '../shared'
import { crowdRun } from '@/server/crowd-run'
import { CheckButton } from './check-button'
import { DvcDetail } from './dvc-detail'
import { RefreshWhile } from './refresh-while'
import { at as moment, Chevron, Fold } from './fold'

export const dynamic = 'force-dynamic'

/** The anchor each source's row answers to; the actions land back on these. */
const ANCHOR: Partial<Record<DataSourceKey, string>> = { rates: 'night-cost', points: 'points', dvc: 'dvc-api' }

function StateMark({ state }: { state: SourceState }) {
  const colour = state === 'current' ? 'text-[var(--color-ahead)]' : state === 'off' ? 'text-[var(--color-ink-soft)]' : 'text-[var(--color-caution)]'
  return (
    <svg aria-hidden="true" viewBox="0 0 20 20" className={`h-5 w-5 shrink-0 ${colour}`} fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round">
      <circle cx="10" cy="10" r="7.75" />
      {state === 'current' ? <path d="m6.75 10.25 2.25 2.25 4.25-4.75" /> : state === 'off' ? <path d="M7 10h6" /> : <path d="M10 6.25v4.5M10 13.5v.01" />}
    </svg>
  )
}

/** One source: its name, how far it reaches and how it is doing, with everything else behind a tap. */
function Source({ row, reach, open, children }: { row: DataSourceRow; reach: string | null; open: boolean; children?: ReactNode }) {
  const { health } = row
  const about = DATA_SOURCES[row.key]
  const trouble = inTrouble(health.state)
  const says = [
    trouble && health.goodOn ? `Last answered ${humanDate(health.goodOn)}` : null,
    reach,
  ].filter(Boolean)
  return (
    <li id={ANCHOR[row.key]} className="scroll-mt-4">
      <details open={open} className="group">
        <summary className="flex min-h-14 cursor-pointer list-none items-center gap-3 px-4 py-2 [&::-webkit-details-marker]:hidden">
          <StateMark state={health.state} />
          <span className="min-w-0 flex-1">
            <span className="block text-sm font-medium">{about.name}</span>
            {says.length > 0 ? <span className="block text-xs text-[var(--color-ink-soft)]">{says.join('. ')}</span> : null}
          </span>
          <span className={`shrink-0 text-xs ${trouble ? 'font-medium text-[var(--color-caution)]' : 'text-[var(--color-ink-soft)]'}`}>{SOURCE_STATE_WORDS[health.state]}</span>
          <Chevron />
        </summary>
        <div className="space-y-3 px-4 pb-4 text-sm sm:pl-12">
          <p>
            From {about.from}, {health.state === 'off' ? 'switched off. When on, it is read' : 'read'} {about.when}.
          </p>
          {trouble ? <p>{about.meanwhile}</p> : null}
          {health.problem && health.triedOn ? (
            <p className={trouble ? 'text-[var(--color-caution)]' : 'text-[var(--color-ink-soft)]'}>
              On {humanDate(health.triedOn)}: {health.problem}
            </p>
          ) : null}
          {children}
        </div>
      </details>
    </li>
  )
}

/** A source a person switches on: its switch, and a read now while it is on. */
function Switch({ on, toggle, read, onWords, offWords }: { on: boolean; toggle: (f: FormData) => Promise<void>; read: () => Promise<void>; onWords: string; offWords: string }) {
  return (
    <div className="flex flex-wrap gap-2">
      <form action={toggle}>
        <input type="hidden" name="on" value={on ? 'off' : 'on'} />
        <button type="submit" className={smallButton}>
          {on ? offWords : onWords}
        </button>
      </form>
      {on ? (
        <form action={read}>
          <CheckButton className={smallButton} busy="Reading…">Read it now</CheckButton>
        </form>
      ) : null}
    </div>
  )
}

export default async function TripsDataPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string; saved?: string; refreshed?: string; at?: string }>
}) {
  const { error, saved, refreshed, at } = await searchParams
  const { engine, viewer } = await requireEngine()
  const [sources, swings, shape, stays, quotes, lodgingPullOn, pointsPullOn, pointsWaiting, arrived] = await Promise.all([
    engine.dataSources(),
    engine.pendingLodgingSwings(),
    engine.tripShape(),
    engine.lodgingStays(),
    engine.lodgingQuotes(),
    engine.lodgingPullOn(),
    engine.pointsPullOn(),
    engine.pendingPointsPull(),
    engine.parkDataArrived(),
  ])
  const run = crowdRun()
  const running = run !== null && run.finishedAt === null
  const headline = dataHeadline(sources)
  const moved = swingSummary(swings)
  const stayChoices = stays.includes(stayKey(shape.stay)) ? stays : [...stays, stayKey(shape.stay)]
  const row = (key: DataSourceKey) => {
    const found = sources.find((s) => s.key === key)!
    return { row: found, reach: found.reaches ? `Through ${humanDate(found.reaches)}` : null, open: at !== undefined && at === ANCHOR[key] }
  }
  const queueTimes = (
    <a href={QUEUE_TIMES_ATTRIBUTION.url} target="_blank" rel="noopener noreferrer" className="underline underline-offset-4">
      {QUEUE_TIMES_ATTRIBUTION.text}
    </a>
  )

  return (
    <>
      <TripsHeader current="data" error={error} saved={saved} />

      {moved ? (
        <Card className="mb-4 border-[var(--color-accent)]">
          <h2 className="font-semibold">Use the new hotel prices?</h2>
          <p className="mt-1 text-sm">
            {moved.count} {moved.count === 1 ? 'price' : 'prices'} on resortings.com moved more than a fifth: {moved.way}, by {moved.largestPercent}% at most. Ballast is
            using the old {moved.count === 1 ? 'one' : 'ones'} until you say. Everything else it read is saved.
          </p>
          <div className="mt-4 flex gap-2">
            <form action={useMovedRatesAction} className="flex-1">
              <button type="submit" className={primaryButton}>
                Use the new {moved.count === 1 ? 'one' : 'ones'}
              </button>
            </form>
            <form action={declineMovedRatesAction} className="flex-1">
              <button type="submit" className={secondaryButton}>
                Keep the old {moved.count === 1 ? 'one' : 'ones'}
              </button>
            </form>
          </div>
          <Fold title="See which moved">
            <ul className="divide-y divide-[var(--color-line)] text-sm">
              {swings.map((w) => (
                <li key={`${w.stay}|${w.period}|${w.periodStart}`} className="flex justify-between gap-4 py-2">
                  <span>
                    {stayWords(w.stay)}, {w.period === 'week' ? 'week of' : 'month of'} {shortDate(w.periodStart)} {w.periodStart.slice(0, 4)}
                  </span>
                  <span className="shrink-0 tabular-nums">
                    <Money cents={w.fromCents} /> to <Money cents={w.toCents} />
                  </span>
                </li>
              ))}
            </ul>
          </Fold>
        </Card>
      ) : null}

      <Card className="mb-4">
        <div id="data" className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
          <div className="flex items-start gap-3">
            <StateMark state={headline.ok ? 'current' : 'late'} />
            <div>
              <h2 className="font-semibold leading-5">{headline.title}</h2>
              <p className="mt-1 text-sm text-[var(--color-ink-soft)]">{headline.detail}</p>
              <div role="status" className="text-sm">
                {running ? (
                  <>
                    <RefreshWhile />
                    {crowdRunWords(run).map((line) => (
                      <p key={line} className="mt-2">
                        {line} It carries on if you leave this page.
                      </p>
                    ))}
                  </>
                ) : refreshed ? (
                  <p className="mt-2 text-[var(--color-ahead)]">Checked just now. What answered is saved.</p>
                ) : null}
              </div>
            </div>
          </div>
          <form action={refreshParkDataAction} className="shrink-0">
            <CheckButton className={smallButton} busy="Checking, up to a minute…">Check now</CheckButton>
          </form>
        </div>
      </Card>

      <h2 id="park-data" className={sectionTitle}>
        Where it comes from
      </h2>
      <Card className="overflow-hidden !p-0">
        <ul className="divide-y divide-[var(--color-line)]">
          <Source {...row('weather')} />
          <Source {...row('hours')} />
          <Source {...row('forecast')}>
            <p>Every Disney and Universal park. On any one day every park&apos;s number comes from the same place, so the parks can be compared.</p>
          </Source>
          <Source {...row('past')} reach={arrived.past.from && arrived.past.to ? `Days kept ${humanDate(arrived.past.from)} to ${humanDate(arrived.past.to)}` : null}>
            <p>
              How busy each park turned out to be, at {arrived.past.parks} of 7 parks. Past the 30 days, a day goes by the same weekday here (around Easter, the same day around last Easter). {queueTimes}.
            </p>
            {run !== null && !running ? (
              <ul className="text-[var(--color-ink-soft)]">
                {crowdRunWords(run).map((line) => (
                  <li key={line}>{line}</li>
                ))}
              </ul>
            ) : null}
          </Source>
          <Source {...row('waits')} reach={arrived.waits.latest ? `Newest ${moment(arrived.waits.latest)}` : null}>
            <p>
              {arrived.waits.postings.toLocaleString('en-US')} kept, to learn how busy a day usually is. {queueTimes}.
            </p>
          </Source>
          <Source {...row('rates')}>
            <p>
              Disney&apos;s own average a night, from{' '}
              <a href={RESORTINGS_CREDIT.url} className="underline underline-offset-4">
                resortings.com
              </a>
              . A price that moves more than a fifth is asked about first.
            </p>
            <Switch on={lodgingPullOn} toggle={setLodgingPullAction} read={pullLodgingPageAction} onWords="Read it every Monday" offWords="Stop reading it" />
            <Fold title="Paste the page instead">
              <form action={readLodgingPasteAction} className="space-y-2">
                <label className="block text-xs text-[var(--color-ink-soft)]">
                  The whole prices-by-month page
                  <textarea name="text" rows={3} className={input} placeholder="What a night costs, month by month…" />
                </label>
                <button type="submit" className={smallButton}>
                  Save its prices
                </button>
              </form>
            </Fold>
          </Source>
          <Source {...row('points')}>
            <p>
              Disney&apos;s free{' '}
              <a href={POINTS_CREDIT.url} className="underline underline-offset-4" target="_blank" rel="noopener noreferrer">
                Vacation Club points charts
              </a>{' '}
              say which nights cost more, so Ballast can price each night. Those prices are marked Predicted.
            </p>
            {pointsWaiting ? (
              <div className="text-[var(--color-caution)]">
                <p>
                  {pointsWaiting.charts.length} {pointsWaiting.charts.length === 1 ? 'chart was' : 'charts were'} not saved, because a check on {pointsWaiting.charts.length === 1 ? 'it' : 'them'} failed. Ballast tries again
                  each month.
                </p>
                <ul className="mt-1 text-xs">
                  {pointsWaiting.charts.map((c) => (
                    <li key={c.pullId}>
                      {refusedChartLine(c)}
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}
            <Switch on={pointsPullOn} toggle={setPointsPullAction} read={pullPointChartsAction} onWords="Read them every month" offWords="Stop reading them" />
          </Source>
          <Source {...row('dvc')}>
            <DvcDetail engine={engine} householdId={viewer.householdId} />
          </Source>
        </ul>
      </Card>

      <h2 id="backups" className={sectionTitle}>
        Backups
      </h2>
      <p className="mb-2 text-sm text-[var(--color-ink-soft)]">Used for a day only when neither crowd source above has it, so one of these not answering changes nothing you see.</p>
      <Card className="overflow-hidden !p-0">
        <ul className="divide-y divide-[var(--color-line)]">
          <Source {...row('outlook')}>
            <p>{queueTimes}.</p>
          </Source>
          <Source {...row('calendar')} />
        </ul>
      </Card>
      <p className="mt-3 text-xs text-[var(--color-ink-soft)]">
        What you typed yourself always wins, and a read that comes back empty or broken never replaces what is saved.
      </p>

      <h2 id="quotes" className={sectionTitle}>
        Prices we were quoted
      </h2>
      <Card>
        {quotes.length === 0 ? (
          <p className="mb-4 text-sm text-[var(--color-ink-soft)]">None yet. A quote beats Disney&apos;s published price for its nights.</p>
        ) : (
          <ul className="mb-4 divide-y divide-[var(--color-line)] text-sm">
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
        <Fold title="Add a quote">
        <form action={typeLodgingQuoteAction} className="grid grid-cols-2 gap-2">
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
        </Fold>
      </Card>
    </>
  )
}
