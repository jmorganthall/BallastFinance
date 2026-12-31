/**
 * Debts (PRD §9, screen 6).
 *
 * The payoff order, the slider that reorders it, and the optimizer that answers
 * "given this much, where does it go?".
 *
 * The slider is a GET form, so moving it needs no client JavaScript and the
 * result is a shareable URL. Changing the standing default is a separate,
 * deliberate action -- looking at a what-if should not silently change the rule.
 */

import Link from 'next/link'
import { requireEngine } from '@/server/session'
import { Card, Empty, humanDate, Money, PageHeader, Pill, When } from '@/components/ui'
import { setPriorityWeightAction, updateDebtBalanceAction } from '@/server/actions'
import {
  annualFeeFor,
  debtFormValuesOf,
  debtLinkSite,
  debtTotals,
  debtStatusLabel,
  debtStatusLine,
  isPaidOff,
  offerWords,
  formatCents,
  parseAmountToCents,
  shareOfLargest,
} from '@/domain'
import { PayoffImpact } from '@/components/payoff-impact'
import { DebtOverTimeCards } from '@/components/debt-over-time-cards'
import { DebtTable, type DebtRow } from './debt-table'

const KIND: Record<string, string> = {
  consumer: 'Credit card or loan',
  auto: 'Car',
  mortgage: 'Mortgage',
}

export const dynamic = 'force-dynamic'

export default async function DebtsPage({
  searchParams,
}: {
  searchParams: Promise<{
    w?: string
    amount?: string
    error?: string
    all?: string
    no_mortgage?: string
    consumer?: string
  }>
}) {
  const { w, amount, error, ...ranges } = await searchParams
  const { engine } = await requireEngine()

  const standingWeight = await engine.priorityWeight()
  const weight = w !== undefined && Number.isFinite(Number(w)) ? Number(w) : standingWeight
  const isPreview = Math.abs(weight - standingWeight) > 0.001

  const [ladder, debtState, debts, today, annualFees, fees, debtLines] = await engine.reading((e) =>
    Promise.all([
      e.debtLadder(weight),
      e.debtStatuses(),
      e.listDebts(),
      Promise.resolve(e.today()),
      e.annualFees(),
      e.annualFeeSetup(),
      e.debtOverTime(),
    ]),
  )
  // The debts the payoff order leaves out, so one can be brought back.
  const paidOff = debts.filter(isPaidOff).sort((a, b) => a.name.localeCompare(b.name))
  // The debts with a standing transfer offer (D61), asked about only from here.
  const offers = debts
    .filter((d) => d.transferOffer && d.state === 'open')
    .sort((a, b) => a.name.localeCompare(b.name))
  // Every debt's status, words and staleness come from the one place (D49 (4)-(5)).
  const viewOf = new Map(debtState.debts.map((view) => [view.debt.id, view]))

  let optimisation = null
  let amountCents: number | null = null
  if (amount) {
    try {
      amountCents = parseAmountToCents(amount)
      optimisation = await engine.optimiseLumpSum(amountCents, weight)
    } catch {
      amountCents = null
    }
  }

  // A balance older than a statement cycle is a guess, and every number on this
  // screen is built on it. Said gently: the debt is still here, it just needs
  // a fresh look.
  const stale = debtState.debts.filter((view) => view.balanceStale)

  // Everything the table shows, worked out here: the table only renders.
  const rate = (basisPoints: number) => `${(basisPoints / 100).toFixed(2)}%`
  const rows: DebtRow[] = ladder.map((rung) => {
    const view = viewOf.get(rung.debt.id)
    // The payoff is the debt's one status's, as on its own page (D56 (6)).
    const projection = view?.payoff ?? { months: 0, payoffDate: today, totalInterestCents: 0 }
    return {
      id: rung.debt.id,
      rank: rung.rank,
      name: rung.debt.name,
      link: rung.debt.linkUrl ? { url: rung.debt.linkUrl, site: debtLinkSite(rung.debt.linkUrl) } : null,
      kind: KIND[rung.debt.category] ?? rung.debt.category,
      balanceCents: rung.debt.balanceCents,
      fromPlansCents: rung.debt.onCardFromPlansCents ?? 0,
      statedBalanceCents:
        rung.debt.statedBalanceCents !== undefined && rung.debt.statedBalanceCents !== rung.debt.balanceCents
          ? rung.debt.statedBalanceCents
          : null,
      hasPaymentDay: rung.debt.paymentDay != null,
      asOf: rung.debt.balanceAsOf,
      ageDays: view?.balanceAgeDays ?? 0,
      stale: view?.balanceStale ?? false,
      status: view?.status ?? 'on_track',
      statusLabel: view ? debtStatusLabel(view) : 'On track',
      statusLine: view ? debtStatusLine(view) : [],
      effectiveRate: rate(rung.effectiveAprBasisPoints),
      effectiveAprBasisPoints: rung.effectiveAprBasisPoints,
      listedRate:
        rung.effectiveAprBasisPoints !== rung.debt.aprBasisPoints ? rate(rung.debt.aprBasisPoints) : null,
      minimumCents: rung.minimumPaymentCents,
      paymentCents: rung.paymentPerMonthCents,
      payoffDate: projection.payoffDate,
      interestLeftCents: projection.payoffDate === null ? null : projection.totalInterestCents,
      interestLeftShare: null,
      annualFee: annualFeeFor(annualFees, rung.debt.id),
      initial: debtFormValuesOf(rung.debt, annualFeeFor(annualFees, rung.debt.id)),
    }
  })

  // The one figure first (UI rule DB1): what is owed in all, as of today.
  const totals = debtTotals(rows)

  // Each debt's interest left as a share of the costliest, for its bar.
  const shares = shareOfLargest(rows.map((row) => row.interestLeftCents))
  rows.forEach((row, i) => {
    row.interestLeftShare = shares[i] ?? null
  })

  // Each card's range, kept when either form below reloads the page.
  const rangePicks = (['all', 'no_mortgage', 'consumer'] as const).map((key) =>
    ranges[key] ? <input key={key} type="hidden" name={key} value={ranges[key]} /> : null,
  )

  return (
    // A page of figures (data-wide): the table takes the screen beside the sidebar, never scrolling sideways in a box.
    <div data-wide="">
      <PageHeader
        title="Payoff order"
        subtitle="Which debt to clear next, and where a lump sum should go."
      />

      <p className="-mt-4 mb-4 text-sm">
        <Link href="/debts/equity" className="text-[var(--color-accent)] underline underline-offset-4">
          What could we buy with our equity?
        </Link>
        {' · '}
        <Link href="/debts/transfer" className="text-[var(--color-accent)] underline underline-offset-4">
          Is a transfer worth it? Try a card
        </Link>
      </p>

      {error ? (
        <p className="mb-4 rounded-xl bg-[var(--color-behind-soft)] p-3 text-sm text-[var(--color-behind)]">
          {error}
        </p>
      ) : null}

      {stale.length > 0 ? (
        <Card className="mb-4 bg-[var(--color-accent-soft)]">
          <h2 className="font-semibold">
            {stale.length === 1 ? 'One balance' : `${stale.length} balances`} could do with a fresh
            look
          </h2>
          <p className="mt-1 text-sm text-[var(--color-ink-soft)]">
            The payoff order is only as good as the balances it starts from. When you have a
            statement handy, press Edit on its row below and put the current balance in. Ballast
            notes today as the date it was last checked.
          </p>
          <ul className="mt-2 space-y-1 text-sm">
            {stale.map((view) => (
              <li key={view.debt.id}>
                <strong>{view.debt.name}</strong> — last checked {humanDate(view.debt.balanceAsOf)},{' '}
                {view.balanceAgeDays} days ago.
              </li>
            ))}
          </ul>
        </Card>
      ) : null}


      {totals.count > 0 ? (
        <Card className="mb-4">
          <p className="text-sm text-[var(--color-ink-soft)]">You owe, as of {humanDate(today)}</p>
          <p className="mt-1">
            <Money cents={totals.balanceCents} className="text-4xl font-bold tracking-tight" />{' '}
            <span className="text-[var(--color-ink-soft)]">
              across {totals.count === 1 ? 'one debt' : `${totals.count} debts`}
            </span>
          </p>
          <p className="mt-1 text-sm text-[var(--color-ink-soft)]">
            <Money cents={totals.perMonthCents} /> a month goes to them.{' '}
            {totals.lastPayoffDate
              ? `On these payments the last one is paid off by ${humanDate(totals.lastPayoffDate)}.`
              : 'At least one is never paid off on the payment set up now.'}
          </p>
          <p className="mt-2 text-sm">
            <Link href="/balances?show=owed" className="underline">
              See how it has changed
            </Link>
          </p>
        </Card>
      ) : null}

      <DebtOverTimeCards
        lines={debtLines}
        params={{ w, amount, all: ranges.all, no_mortgage: ranges.no_mortgage, consumer: ranges.consumer }}
        today={today}
      />

      {ladder.length === 0 ? (
        <>
          <Empty title={paidOff.length > 0 ? 'Nothing owed right now.' : 'No debts recorded.'}>
            <p>Add one below and Ballast will work out the payoff order.</p>
          </Empty>
          <div className="mt-4">
            <DebtTable rows={rows} today={today} fees={fees} />
          </div>
        </>
      ) : (
        // On a wide screen the two questions sit side by side above the table, which takes the whole width.
        <div className="xl:grid xl:grid-cols-2 xl:items-start xl:gap-x-4">
          <Card className="mb-4 xl:col-start-1 xl:row-start-1">
            <form method="GET" className="space-y-2">
              <label className="block text-sm font-medium">
                What matters more right now?
                <input
                  type="range"
                  name="w"
                  min="0"
                  max="1"
                  step="0.05"
                  defaultValue={String(weight)}
                  className="mt-2 w-full"
                />
              </label>
              <div className="flex justify-between text-xs text-[var(--color-ink-soft)]">
                <span>Free up cash now</span>
                <span>Pay the least interest</span>
              </div>
              {amount ? <input type="hidden" name="amount" value={amount} /> : null}
              {rangePicks}
              <button
                type="submit"
                className="w-full rounded-lg border border-[var(--color-line)] px-4 py-2 text-sm font-medium"
              >
                Re-sort ({Math.round(weight * 100)}% interest / {Math.round((1 - weight) * 100)}% cash flow)
              </button>
            </form>

            {isPreview ? (
              <form action={setPriorityWeightAction} className="mt-4">
                <input type="hidden" name="weight" value={weight} />
                <button
                  type="submit"
                  className="w-full rounded-lg bg-[var(--color-accent)] px-4 py-2 text-sm font-medium text-[var(--color-on-fill)]"
                >
                  Make this the normal setting
                </button>
              </form>
            ) : null}
          </Card>

          <div className="xl:col-span-2 xl:row-start-2">
            <DebtTable rows={rows} today={today} fees={fees} />
          </div>

          <Card className="mt-8 xl:col-start-2 xl:row-start-1 xl:mt-0 xl:mb-4">
            <h2 className="mb-4 text-sm font-medium">Where should a lump sum go?</h2>
            <form method="GET" className="space-y-4">
              <input type="hidden" name="w" value={weight} />
              {rangePicks}
              <label className="block text-sm font-medium">
                If you had this much to put at debt
                <input
                  name="amount"
                  inputMode="decimal"
                  defaultValue={amount ?? ''}
                  placeholder="1075"
                  className="mt-1 w-full rounded-lg border border-[var(--color-line)] bg-[var(--color-surface)] px-3 py-2 text-base text-[var(--color-ink)]"
                />
              </label>
              <button
                type="submit"
                className="w-full rounded-lg border border-[var(--color-line)] px-4 py-2 text-sm font-medium"
              >
                Work out where it goes
              </button>
            </form>

            {optimisation ? (
              <div className="mt-4 border-t border-[var(--color-line)] pt-4">
                <p className="text-sm">{optimisation.why}</p>
                <div className="mt-4">
                  <PayoffImpact result={optimisation} />
                </div>

                <ul className="mt-4 divide-y divide-[var(--color-line)]">
                  {optimisation.allocations.map((allocation) => (
                    <li key={allocation.debtId} className="py-3 text-sm last:pb-0">
                      <div className="flex items-baseline justify-between gap-4">
                        <span className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
                          <span className="font-medium">{allocation.debtName}</span>
                          {allocation.clearsIt ? <Pill tone="ahead">Paid off</Pill> : null}
                        </span>
                        <span className="shrink-0 font-semibold tabular">
                          <Money cents={allocation.amountCents} />
                        </span>
                      </div>
                      <p className="mt-1 text-xs leading-snug text-[var(--color-ink-soft)]">
                        {allocation.reason}
                      </p>
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}
          </Card>
        </div>
      )}

      {/* Debts with a standing offer (D61), whatever their balance: an empty 0% card is "paid off" above. */}
      {offers.length > 0 ? (
        <Card className="mt-8">
          <h2 className="font-semibold">Transfer offers</h2>
          <ul className="mt-2 divide-y divide-[var(--color-line)]">
            {offers.map((debt) => (
              <li key={debt.id} className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 py-3 text-sm last:pb-0">
                <span>
                  <Link href={`/debts/${debt.id}`} className="font-medium underline-offset-4 hover:underline">
                    {debt.name}
                  </Link>{' '}
                  <span className="text-[var(--color-ink-soft)]">· {offerWords(debt.transferOffer!, debt.aprBasisPoints, formatCents, humanDate)}</span>
                </span>
                <Link href={`/debts/transfer?debt=${debt.id}`} className="text-[var(--color-accent)] underline underline-offset-4">
                  Is a transfer worth it?
                </Link>
              </li>
            ))}
          </ul>
        </Card>
      ) : null}

      {paidOff.length > 0 ? (
        <Card className="mt-8">
          <details>
            <summary className="cursor-pointer font-semibold">
              Paid off ({paidOff.length})
            </summary>
            <p className="mt-2 text-sm text-[var(--color-ink-soft)]">
              These are off the payoff order. If one has a balance again, type it in and it goes back
              on. Edit changes anything else, like its annual fee.
            </p>
            <ul className="mt-4 divide-y divide-[var(--color-line)]">
              {paidOff.map((debt) => (
                <li
                  key={debt.id}
                  className="flex flex-wrap items-end justify-between gap-x-8 gap-y-2 py-3 text-sm last:pb-0"
                >
                  <div className="self-center">
                    <Link href={`/debts/${debt.id}`} className="font-medium underline-offset-4 hover:underline">
                      {debt.name}
                    </Link>
                    <span className="block text-xs text-[var(--color-ink-soft)]">
                      {KIND[debt.category] ?? debt.category} ·{' '}
                      {debt.state === 'paid_off'
                        ? `paid off ${humanDate(debt.balanceAsOf)}`
                        : `nothing left after the payments since ${humanDate(debt.balanceAsOf)}`}
                      {annualFees.has(debt.id) ? (
                        <>
                          {' · '}
                          <Money cents={annualFees.get(debt.id)!.amountCents} /> annual fee,{' '}
                          <When date={annualFees.get(debt.id)!.nextOn} today={today} />
                        </>
                      ) : null}
                    </span>
                  </div>
                  <form action={updateDebtBalanceAction} className="flex w-full items-end gap-2 sm:w-auto">
                    <input type="hidden" name="debt_id" value={debt.id} />
                    <label className="min-w-0 flex-1 text-xs text-[var(--color-ink-soft)]">
                      The statement says it is
                      <input
                        name="balance"
                        inputMode="decimal"
                        placeholder="0.00"
                        className="mt-1 w-full min-w-0 rounded-lg border border-[var(--color-line)] bg-[var(--color-surface)] px-2 py-2 text-base text-[var(--color-ink)]"
                      />
                    </label>
                    <button
                      type="submit"
                      className="min-h-11 rounded-lg border border-[var(--color-line)] px-3 text-sm"
                    >
                      Bring it back
                    </button>
                    {/* Its whole form: an empty card still has a rate, a link and an annual fee to keep. */}
                    <Link
                      href={`/debts/${debt.id}?edit=1`}
                      aria-label={`Edit ${debt.name}`}
                      className="inline-flex min-h-11 items-center rounded-lg border border-[var(--color-line)] px-3 text-sm"
                    >
                      Edit
                    </Link>
                  </form>
                </li>
              ))}
            </ul>
          </details>
        </Card>
      ) : null}
    </div>
  )
}
