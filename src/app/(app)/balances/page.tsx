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
import { balanceSeriesFor, formatCents } from '@/domain'

export const dynamic = 'force-dynamic'

const field =
  'mt-1 w-full rounded-lg border border-[var(--color-line)] bg-[var(--color-surface)] px-3 py-2 text-base text-[var(--color-ink)]'
const button = 'rounded-lg border border-[var(--color-line)] px-4 py-2 text-sm font-medium'

export default async function BalancesPage({
  searchParams,
}: {
  searchParams: Promise<{ show?: string }>
}) {
  const { show } = await searchParams
  const { engine } = await requireEngine()
  const [history, today] = await engine.reading((e) =>
    Promise.all([e.balanceHistory(), Promise.resolve(e.today())]),
  )
  const series = balanceSeriesFor(history, show)

  if (!series) {
    return (
      <>
        <PageHeader title="Balances over time" />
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
