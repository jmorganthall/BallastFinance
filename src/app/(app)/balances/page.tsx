/**
 * Balances over time.
 *
 * How each account and each debt has moved, and what is held and owed in
 * all, from every balance a person updated (`Engine.balanceHistory`, read
 * from the event log; nothing is stored for it). The line is picked with a
 * GET form, so it needs no client JavaScript and the address can be shared.
 */

import { requireEngine } from '@/server/session'
import { Card, Empty, humanDate, Money, PageHeader } from '@/components/ui'
import { BalanceHistoryChart } from '@/components/balance-history-chart'
import { balanceSeriesFor, formatCents, type DebtByMonth } from '@/domain'

export const dynamic = 'force-dynamic'

const field =
  'mt-1 w-full rounded-lg border border-[var(--color-line)] bg-[var(--color-surface)] px-3 py-2 text-base text-[var(--color-ink)]'
const button = 'rounded-lg border border-[var(--color-line)] px-4 py-2 text-sm font-medium'

export default async function BalancesPage({ searchParams }: { searchParams: Promise<{ show?: string }> }) {
  const { show } = await searchParams
  const { engine } = await requireEngine()
  const [history, byMonth, today] = await engine.reading((e) =>
    Promise.all([e.balanceHistory(), e.debtByMonth(), Promise.resolve(e.today())]),
  )
  const series = balanceSeriesFor(history, show)

  if (!series) {
    return (
      <>
        <PageHeader title="Balances over time" />
        <DebtByMonthCard byMonth={byMonth} today={today} />
        <Empty title="No balances yet">Update what an account holds or what a debt owes, and it starts here.</Empty>
      </>
    )
  }

  const first = series.points[0]!
  const last = series.points.at(-1)!
  const lineCount = series.kind === 'held' ? history.accounts.length : history.debts.length

  return (
    <>
      <PageHeader title="Balances over time" subtitle="Every balance you have updated, kept as you typed it." />

      <DebtByMonthCard byMonth={byMonth} today={today} />

      <form method="get" className="mb-4 flex items-end gap-2">
        <label className="flex-1 text-sm">
          Show
          <select name="show" defaultValue={series.key} className={field}>
            <optgroup label="Totals">
              {history.owed ? <option value="owed">All debts (total owed)</option> : null}
              {history.held ? <option value="held">All accounts (total held)</option> : null}
            </optgroup>
            {history.accounts.length > 0 ? (
              <optgroup label="Accounts">
                {history.accounts.map((s) => (
                  <option key={s.key} value={s.key}>
                    {s.name}
                  </option>
                ))}
              </optgroup>
            ) : null}
            {history.debts.length > 0 ? (
              <optgroup label="Debts">
                {history.debts.map((s) => (
                  <option key={s.key} value={s.key}>
                    {s.name}
                  </option>
                ))}
              </optgroup>
            ) : null}
          </select>
        </label>
        <button type="submit" className={button}>
          Show
        </button>
      </form>

      <Card>
        <h2 className="font-medium">{series.name}</h2>
        <p className="mt-1 text-2xl font-semibold">
          <Money cents={last.cents} />
        </p>
        <p className="mb-3 text-sm text-[var(--color-ink-soft)]">
          {series.points.length === 1
            ? `Updated once, on ${humanDate(last.on)}.`
            : `${series.changeCents === 0 ? 'No change' : `${series.changeCents < 0 ? 'Down' : 'Up'} ${formatCents(Math.abs(series.changeCents))}`} since ${humanDate(first.on)}. Last updated ${humanDate(last.on)}.`}
        </p>
        <BalanceHistoryChart name={series.name} points={series.points} today={today} />
        {series.allCountedFrom ? (
          <p className="mt-2 text-sm text-[var(--color-ink-soft)]">
            Each of the {lineCount} {series.kind === 'held' ? 'accounts' : 'debts'} joins this total from its first
            update, so it counts all of them from {humanDate(series.allCountedFrom)}.
          </p>
        ) : null}

        <details className="mt-4 text-sm">
          <summary className="cursor-pointer">Every update ({series.points.length})</summary>
          <table className="mt-2 w-full">
            <tbody>
              {[...series.points].reverse().map((p) => (
                <tr key={p.on} className="border-t border-[var(--color-line)]">
                  <td className="py-1">{humanDate(p.on)}</td>
                  <td className="py-1 text-right">
                    <Money cents={p.cents} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </details>
      </Card>
    </>
  )
}

function monthName(month: string): string {
  const [y, m] = month.split('-').map(Number) as [number, number]
  return new Date(Date.UTC(y, m - 1, 1)).toLocaleString('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' })
}

function changeWords(cents: number): string {
  return cents === 0 ? 'No change' : `${cents < 0 ? 'Down' : 'Up'} ${formatCents(Math.abs(cents))}`
}

/**
 * Debt besides the home and the cars, month by month (`Engine.debtByMonth`):
 * what was owed at each month's end and how it moved, so a payoff that is
 * charged back up shows as no progress.
 */
function DebtByMonthCard({ byMonth, today }: { byMonth: DebtByMonth; today: string }) {
  if (byMonth.counted.length === 0 || byMonth.months.length === 0) return null
  const latest = byMonth.months.at(-1)!
  const previous = byMonth.months.at(-2)
  return (
    <Card className="mb-4">
      <h2 className="font-medium" id="debt-by-month">
        Debt besides the home and cars
      </h2>
      <p className="mt-1 text-2xl font-semibold">
        <Money cents={latest.cents} />
      </p>
      <p className="mb-3 text-sm text-[var(--color-ink-soft)]">
        {latest.endsOn === today ? 'Today' : humanDate(latest.endsOn)}
        {latest.changeCents !== null && previous
          ? `. ${changeWords(latest.changeCents)} since the end of ${monthName(previous.month)}.`
          : '.'}
      </p>
      <BalanceHistoryChart
        name="Debt besides the home and cars"
        points={byMonth.months.map((m) => ({ on: m.endsOn, cents: m.cents }))}
        today={today}
      />
      <table className="mt-3 w-full text-sm">
        <thead>
          <tr className="text-left text-[var(--color-ink-soft)]">
            <th className="py-1 font-normal">Month</th>
            <th className="py-1 text-right font-normal">Owed at its end</th>
            <th className="py-1 text-right font-normal">Change</th>
          </tr>
        </thead>
        <tbody>
          {[...byMonth.months].reverse().map((m) => (
            <tr key={m.month} className="border-t border-[var(--color-line)] align-top">
              <td className="py-1">
                {monthName(m.month)}
                {m.endsOn === today ? ' (so far)' : ''}
                {m.missing.length > 0 ? (
                  <span className="block text-xs text-[var(--color-ink-soft)]">
                    No balance yet for {m.missing.join(', ')}
                  </span>
                ) : null}
                {m.joined.length > 0 ? (
                  <span className="block text-xs text-[var(--color-ink-soft)]">
                    {m.joined.join(', ')} joined this month, so {m.joined.length === 1 ? 'it is' : 'they are'} not in the change
                  </span>
                ) : null}
              </td>
              <td className="py-1 text-right">
                <Money cents={m.cents} />
              </td>
              <td className="py-1 text-right">{m.changeCents === null ? '' : changeWords(m.changeCents)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="mt-3 text-sm text-[var(--color-ink-soft)]">
        Counts every debt whose kind is Credit card or loan: {byMonth.counted.join(', ')}. Mortgages and car loans are
        left out; a debt&apos;s kind is on its page. Worked out from the balances you updated and the payments you
        recorded, so a month moves once a payment or a new balance is in Ballast.
      </p>
    </Card>
  )
}
