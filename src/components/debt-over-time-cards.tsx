/**
 * What is owed over time, three ways (`Engine.debtOverTime`): one card a
 * line, across the top of Debts. Each card picks its own range by a link, so
 * the address can be shared, and the page stays where it was scrolled to.
 *
 * The row fills the width it is given, by its own width and never the
 * window's: three across when each has room to be read, else the first card
 * over the other two, else one under another.
 */

import Link from 'next/link'
import { BalanceHistoryChart } from '@/components/balance-history-chart'
import { Card, Money } from '@/components/ui'
import { DEBT_RANGES, debtRangeFrom, formatCents, type DebtOverTimeLine, type DebtRange } from '@/domain'

const RANGE_WORDS: Record<DebtRange, string> = { '3': '3mo', '6': '6mo', '12': '12mo', all: 'All' }
const SINCE_WORDS: Record<DebtRange, string> = { '3': 'in 3 months', '6': 'in 6 months', '12': 'in 12 months', all: 'since the start' }

/** The row's columns, by how many cards there are to show. */
function columns(cards: number): string {
  if (cards === 1) return ''
  if (cards === 2) return '@2xl:grid-cols-2'
  return '@2xl:grid-cols-2 @2xl:[&>:first-child]:col-span-2 @4xl:grid-cols-3 @4xl:[&>:first-child]:col-span-1'
}

export function DebtOverTimeCards({
  lines,
  params,
  today,
}: {
  lines: DebtOverTimeLine[]
  /** What the page's address already says, kept when a range is picked. */
  params: Record<string, string | undefined>
  today: string
}) {
  const shown = lines.filter((line) => line.points.length > 0)
  if (shown.length === 0) return null
  const hrefWith = (key: string, range: DebtRange) => {
    const query = new URLSearchParams()
    for (const [k, v] of Object.entries(params)) if (v) query.set(k, v)
    query.set(key, range)
    return `/debts?${query.toString()}`
  }
  return (
    <section aria-label="Debt over time" className="@container mb-4">
      <div className={`grid gap-4 ${columns(shown.length)}`}>
        {shown.map((line) => {
          const range = debtRangeFrom(params[line.key])
          const within = line.ranges[range]
          const latest = line.points.at(-1)!
          return (
            <Card key={line.key}>
              {/* A card with the width for it puts its chart beside its figures, so the chart never swells. */}
              <div className="@container">
                <div className="@lg:grid @lg:grid-cols-[auto_minmax(0,24rem)] @lg:justify-between @lg:gap-x-6">
                  <div>
                    <h2 className="font-medium">{line.name}</h2>
                    <p className="mt-1 text-2xl font-semibold">
                      <Money cents={latest.cents} />
                    </p>
                    <p className="mb-2 text-sm text-[var(--color-ink-soft)]">
                      {within.points.length < 2
                        ? 'Not enough history in this range yet'
                        : `${within.changeCents === 0 ? 'No change' : `${within.changeCents < 0 ? 'Down' : 'Up'} ${formatCents(Math.abs(within.changeCents))}`} ${SINCE_WORDS[range]}`}
                    </p>
                  </div>
                  <div className="@lg:col-start-2 @lg:row-span-2 @lg:row-start-1">
                    <BalanceHistoryChart name={line.name} points={within.points} today={today} />
                  </div>
                  <nav className="mt-2 flex gap-1 self-end text-sm" aria-label={`${line.name} range`}>
                    {DEBT_RANGES.map((r) => (
                      <Link
                        key={r}
                        href={hrefWith(line.key, r)}
                        scroll={false}
                        aria-current={r === range ? 'true' : undefined}
                        className={`rounded-lg border px-3 py-1 ${
                          r === range
                            ? 'border-[var(--color-ink)] font-medium'
                            : 'border-[var(--color-line)] text-[var(--color-ink-soft)]'
                        }`}
                      >
                        {RANGE_WORDS[r]}
                      </Link>
                    ))}
                  </nav>
                </div>
              </div>
            </Card>
          )
        })}
      </div>
      <p className="mt-2 text-xs text-[var(--color-ink-soft)]">
        These move when a payment or a new balance is recorded.
      </p>
    </section>
  )
}
