/**
 * Allocate (PRD §9, screen 5).
 *
 * Drop in one number and get a recommended path. Ad hoc by decision D3: no
 * schedule, no nagging about a missed run -- you open this when you have just
 * looked at Simplifi.
 *
 * Preview is a GET, so the back button behaves: nothing is recorded until the
 * confirm button is pressed. The percentages can be changed for this one
 * share-out (`split-editor.tsx`); they live in the address like the amount,
 * and the usual ones stay in Settings. So does the choice of the fun money all
 * at once or in two halves.
 */

import { requireEngine } from '@/server/session'
import type { Engine } from '@/server/engine'
import { Card, humanDate, Money, PageHeader, Problem } from '@/components/ui'
import { DebtShare } from '@/components/debt-share'
import { runAllocationAction, updateDebtBalanceAction } from '@/server/actions'
import {
  checkSplit,
  debtTopUps,
  formatCents,
  FUN_MONEY_FIELD,
  funMoneyReleaseFrom,
  isUsualSplit,
  parseAmountToCents,
  percentField,
  typedSplit,
} from '@/domain'
import { SplitEditor } from './split-editor'

export const dynamic = 'force-dynamic'

/**
 * Every figure on the page is read in one snapshot (docs/data-flow.md): a
 * write landing while the page is read never shows half before it, half after.
 */
export default async function AllocatePage(props: Parameters<typeof AllocatePageRead>[0]) {
  const { engine } = await requireEngine()
  return engine.reading((e) => AllocatePageRead(props, e))
}

async function AllocatePageRead({
  searchParams,
}: {
  searchParams: Promise<{ [field: string]: string | string[] | undefined; floor?: string; error?: string; from?: string }>
}, engine: Engine) {
  const params = await searchParams
  const { floor, error, from, fill } = params
  const bufferCents = await engine.bufferCents()

  // The optional first step: what is short right now. Before a split has
  // been asked for, everything short is ticked -- covering a hole before
  // sharing out is the sensible default -- and after that the ticks are
  // whatever the person left.
  const [shortfalls, debtState] = await Promise.all([engine.shortfalls(), engine.debtStatuses()])
  // A share-out splits real money by every debt's balance (D49 (7)): an old
  // one is said plainly, and going on uses it as it is.
  const staleDebts = debtState.debts.filter((view) => view.balanceStale)
  const keyOf = (s: { kind: string; targetId: string }) => `${s.kind}:${s.targetId}`
  const ticked = new Set(
    floor === undefined
      ? shortfalls.map(keyOf)
      : fill === undefined
        ? []
        : Array.isArray(fill)
          ? fill
          : [fill],
  )
  const cover = shortfalls.filter((s) => ticked.has(keyOf(s)))

  // The check-in sends an account's extra here to be shared out; the run
  // then also asks for that money to be moved out of the account.
  const source = from
    ? ((await engine.listReserveAccounts()).find((a) => a.id === from) ?? null)
    : null

  let floorCents: number | null = null
  if (floor) {
    try {
      floorCents = parseAmountToCents(floor)
    } catch {
      floorCents = null
    }
  }

  // The split typed for this share-out, else the usual one. An address that
  // does not add up falls back to the usual one too.
  const standing = await engine.allocationRules()
  const rules = checkSplit(standing, typedSplit(standing, (field) => params[field]), 0).rules ?? standing
  const changed = !isUsualSplit(standing, rules)

  const funMoney = funMoneyReleaseFrom(params[FUN_MONEY_FIELD])

  const plan = floorCents !== null ? await engine.previewAllocation(floorCents, rules, cover, funMoney) : null

  // The debt share is not "some money at debt": the optimizer names which debts,
  // in the same order the Debts screen shows, and it is the same call the
  // confirm button makes -- so what is previewed here is what gets issued.
  const debtShare = plan?.shares.find((share) => share.destination === 'debt')
  // After the first step: a cliff the top-ups covered is a deal again here.
  const optimised =
    plan && debtShare && debtShare.amountCents > 0
      ? await engine.optimiseLumpSum(debtShare.amountCents, undefined, { lessPaid: debtTopUps(plan) })
      : null

  return (
    <>
      <PageHeader
        title="Share out spare money"
        subtitle="When you have checked Simplifi and know what is genuinely spare, put the number in here."
      />

      {source ? (
        <Card className="mb-4 bg-[var(--color-accent-soft)]">
          <p className="text-sm">
            This is the extra sitting in <strong>{source.name}</strong>. Whatever is shared out
            below will also go on your to-do list as a move out of that account.
          </p>
        </Card>
      ) : null}

      {staleDebts.length > 0 ? (
        <Card className="mb-4 bg-[var(--color-caution-soft)]">
          <p className="text-sm font-medium">
            {staleDebts.length === 1 ? 'One debt balance has' : `${staleDebts.length} debt balances have`} not
            been checked for over a month.
          </p>
          <p className="mt-1 text-sm">
            The share-out decides which debts get money from these balances. Update them from a
            statement if you can; if you go on, Ballast uses them as they are.
          </p>
          <ul className="mt-4 space-y-2">
            {staleDebts.map((view) => (
              <li key={view.debt.id}>
                <form action={updateDebtBalanceAction} className="flex items-end gap-2">
                  <input type="hidden" name="debt_id" value={view.debt.id} />
                  <input type="hidden" name="back" value="allocate" />
                  <label className="flex-1 text-xs text-[var(--color-ink-soft)]">
                    {view.debt.name}, last checked {view.balanceAgeDays} days ago
                    {view.link ? (
                      <>
                        {' · '}
                        <a
                          href={view.link.url}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="text-[var(--color-accent)] underline underline-offset-4"
                        >
                          Open {view.link.site} ↗
                        </a>
                      </>
                    ) : null}
                    <input
                      name="balance"
                      inputMode="decimal"
                      defaultValue={formatCents(view.debt.balanceCents).replace('$', '').replace(/,/g, '')}
                      className="mt-1 w-full rounded-lg border border-[var(--color-line)] bg-[var(--color-surface)] px-3 py-2 text-base text-[var(--color-ink)]"
                    />
                  </label>
                  <button
                    type="submit"
                    className="min-h-11 rounded-lg border border-[var(--color-line)] bg-[var(--color-card)] px-3 text-sm"
                  >
                    Update
                  </button>
                </form>
              </li>
            ))}
          </ul>
        </Card>
      ) : null}

      <Card className="mb-4">
        <form method="GET" className="space-y-4">
          {source ? <input type="hidden" name="from" value={source.id} /> : null}
          {changed
            ? rules.map((rule) => (
                <input key={rule.destination} type="hidden" name={percentField(rule.destination)} value={rule.percent} />
              ))
            : null}
          {funMoney === 'once' ? <input type="hidden" name={FUN_MONEY_FIELD} value={funMoney} /> : null}
          <label className="block text-sm font-medium">
            {source
              ? `How much of the extra in ${source.name} to share out?`
              : 'What is left over after everything that is already spoken for?'}
            <input
              name="floor"
              inputMode="decimal"
              required
              defaultValue={floor ?? ''}
              placeholder="2500"
              className="mt-1 w-full rounded-lg border border-[var(--color-line)] bg-[var(--color-surface)] px-3 py-2 text-base text-[var(--color-ink)]"
            />
          </label>
          <p className="text-xs text-[var(--color-ink-soft)]">
            {source
              ? 'The cushion you keep back stays in the account.'
              : 'The lowest your unclaimed cash gets over the coming weeks — not today’s balance.'}
          </p>

          {shortfalls.length > 0 ? (
            <fieldset className="rounded-xl border border-[var(--color-line)] p-3">
              <legend className="px-1 text-sm font-medium">First, cover what is short?</legend>
              <p className="mb-2 text-xs text-[var(--color-ink-soft)]">
                Optional. Anything ticked is covered off the top, and the rest is shared out by
                your rules.
              </p>
              <ul className="space-y-2">
                {shortfalls.map((s) => (
                  <li key={keyOf(s)}>
                    <label className="flex items-start gap-4 text-sm">
                      <input
                        type="checkbox"
                        name="fill"
                        value={keyOf(s)}
                        defaultChecked={ticked.has(keyOf(s))}
                        className="mt-1 h-5 w-5 shrink-0"
                      />
                      <span className="min-w-0 flex-1">
                        <span className="flex items-baseline justify-between gap-4">
                          <span className="font-medium">{s.label}</span>
                          <span className="shrink-0 tabular">
                            <Money cents={s.shortCents} /> short
                          </span>
                        </span>
                        <span className="block text-xs text-[var(--color-ink-soft)]">{s.reason}</span>
                      </span>
                    </label>
                  </li>
                ))}
              </ul>
            </fieldset>
          ) : null}

          <button
            type="submit"
            className="w-full rounded-xl border border-[var(--color-line)] px-4 py-3 font-medium"
          >
            Work out the split
          </button>
        </form>

        {error === 'amount' ? (
          <Problem className="mt-4">That did not look like an amount. Try something like 2500 or 2,500.00.</Problem>
        ) : null}
        {error === 'split' ? (
          <Problem className="mt-4">The split has to add up to 100%. Nothing was added to your to-do list.</Problem>
        ) : null}
      </Card>

      {plan ? (
        plan.netCents <= 0 ? (
          <Card>
            <p className="font-medium">Nothing to share out.</p>
            <p className="mt-2 text-sm text-[var(--color-ink-soft)]">
              <Money cents={plan.floorCents} /> does not clear the{' '}
              <Money cents={bufferCents} /> cushion you keep back, so this round leaves
              everything where it is.
            </p>
          </Card>
        ) : (
          <>
            <Card className="mb-4 bg-[var(--color-accent-soft)]">
              <dl className="space-y-1 text-sm">
                <div className="flex justify-between">
                  <dt>Spare</dt>
                  <dd className="tabular">
                    <Money cents={plan.floorCents} />
                  </dd>
                </div>
                <div className="flex justify-between">
                  <dt>Cushion you keep back</dt>
                  <dd className="tabular">
                    −<Money cents={plan.bufferCents} />
                  </dd>
                </div>
                {plan.topUpCents > 0 ? (
                  <div className="flex justify-between">
                    <dt>Covering what is short</dt>
                    <dd className="tabular">
                      −<Money cents={plan.topUpCents} />
                    </dd>
                  </div>
                ) : null}
                <div className="flex justify-between border-t border-[var(--color-line)] pt-1 font-semibold">
                  <dt>To share out</dt>
                  <dd className="tabular">
                    <Money cents={plan.splitCents} />
                  </dd>
                </div>
              </dl>
            </Card>

            {plan.topUps.length > 0 ? (
              <Card className="mb-4">
                <h2 className="font-semibold">First, what is short</h2>
                <ul className="mt-2 divide-y divide-[var(--color-line)]">
                  {plan.topUps.map((t) => (
                    <li key={`${t.kind}:${t.targetId}`} className="flex items-baseline justify-between gap-4 py-2 text-sm first:pt-0 last:pb-0">
                      <span>
                        {t.label}
                        <span className="block text-xs text-[var(--color-ink-soft)]">
                          {t.amountCents < t.shortCents
                            ? `Part of the ${formatCents(t.shortCents)} it is short; the rest another time.`
                            : t.kind === 'plan'
                              ? 'Back on pace.'
                              : 'Cleared before the deal ends.'}
                        </span>
                      </span>
                      <span className="shrink-0 font-semibold tabular">
                        <Money cents={t.amountCents} />
                      </span>
                    </li>
                  ))}
                </ul>
                {plan.splitCents === 0 ? (
                  <p className="mt-2 text-xs text-[var(--color-ink-soft)]">
                    That takes all of it, so there is nothing left to share out this time.
                  </p>
                ) : null}
              </Card>
            ) : null}

            <SplitEditor
              standing={standing}
              rules={rules}
              splitCents={plan.splitCents}
              funMoney={funMoney}
              funMoneyNote={
                plan.lifestyleReleases.length === 2
                  ? `${formatCents(plan.lifestyleReleases[0]!.amountCents)} now, then ${formatCents(plan.lifestyleReleases[1]!.amountCents)} on ${humanDate(plan.lifestyleReleases[1]!.releaseOn)}.`
                  : ''
              }
              debt={optimised ? <DebtShare optimised={optimised} /> : null}
              action={runAllocationAction}
            >
              <input type="hidden" name="floor" value={floor} />
              {source ? <input type="hidden" name="from" value={source.id} /> : null}
              {cover.map((s) => (
                <input key={keyOf(s)} type="hidden" name="fill" value={keyOf(s)} />
              ))}
            </SplitEditor>
          </>
        )
      ) : null}
    </>
  )
}
