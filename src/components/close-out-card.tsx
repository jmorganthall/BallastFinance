/**
 * "Did this get spent?" (PRD §5, capability 4) for one round (D53), with its
 * snooze (D38). Money goes out a bit at a time: "Record spend" takes what
 * went out off what the round still holds, and finishes it once the spends
 * reach its total; "Finish" closes it now, and what it still held stays in
 * the account. One tap more puts the question off until a day, while the
 * money stays held -- nothing about a snooze reaches a figure. The same card
 * is on This week and, snoozed or not, on the plan's own page, where a
 * snoozed one can be answered early or woken up.
 *
 * "Paid from debt" records the same spend as "It went on a card" on the
 * plan's page (paid on credit, `src/domain/credit.ts`): it comes off the
 * round the same way, and This week then asks for the move into the bills
 * account and the ad hoc payment to the card, as two to-dos.
 *
 * A card's annual fee (`src/domain/annual-fee.ts`) asks "was it charged?"
 * instead: its card is known, so one tap puts it there.
 */

import Link from 'next/link'
import { Card, humanDate, Money, Pill, When, Zzz, Problem } from '@/components/ui'
import {
  addDays,
  closeOutTitle,
  formatCents,
  SNOOZE_CHOICE_WORDS,
  type CivilDate,
  type CloseOutPrompt,
  type SnoozeChoice,
} from '@/domain'
import {
  finishRoundAction,
  recordAnnualFeeAction,
  recordSpendAction,
  snoozeCloseOutAction,
  wakeCloseOutAction,
} from '@/server/actions'

const QUICK: Exclude<SnoozeChoice, 'date'>[] = ['tomorrow', 'transfer_day', 'week', 'month']

export function CloseOutCard({
  prompt,
  today,
  snoozeOn,
  latestSnooze,
  packageId,
  cards = [],
  error,
}: {
  prompt: CloseOutPrompt
  today: CivilDate
  /** The day each quick choice wakes, from the domain's `snoozeDays`. */
  snoozeOn: Record<Exclude<SnoozeChoice, 'date'>, CivilDate>
  /** The furthest day a snooze may reach (`latestSnoozeDay`). */
  latestSnooze: CivilDate
  /** Set on a plan's page, so the forms come back to it. */
  packageId?: string
  /** Cards and lines of credit the spend can go on, for "Paid from debt". None hides it. */
  cards?: readonly { id: string; name: string }[]
  error?: string | null
}) {
  const snoozed = prompt.snoozedUntil
  const fee = prompt.annualFee
  // Every form names the round: the part and the round's due date (D53).
  const back = (
    <>
      <input type="hidden" name="line_item_id" value={prompt.lineItemId} />
      <input type="hidden" name="round_due" value={prompt.dueDate} />
      {packageId ? <input type="hidden" name="package_id" value={packageId} /> : null}
    </>
  )
  return (
    <Card className={snoozed ? 'border-dashed' : 'border-[var(--color-behind)]'}>
      <div className="flex items-start justify-between gap-4">
        <div>
          <p className="font-medium">{closeOutTitle(prompt)}</p>
          <p className="mt-0.5 text-sm text-[var(--color-ink-soft)]">
            <When date={prompt.dueDate} today={today} as="due" />
          </p>
        </div>
        {snoozed ? (
          <Pill tone="accent">
            <Zzz className="mr-1" />
            Snoozed
          </Pill>
        ) : (
          <Pill tone="behind">Needs an answer</Pill>
        )}
      </div>

      <p className="mt-2 text-sm">
        {prompt.spentCents > 0 ? (
          <>
            <Money cents={prompt.spentCents} /> of <Money cents={prompt.plannedCents} /> spent ·{' '}
            <strong>
              <Money cents={prompt.needsCents} />
            </strong>{' '}
            still held
          </>
        ) : (
          <>
            <Money cents={prompt.needsCents} /> held for it
          </>
        )}
      </p>

      {fee ? (
        <>
          <form action={recordAnnualFeeAction} className="mt-4 flex items-end gap-2">
            {back}
            <label className="flex-1 text-xs text-[var(--color-ink-soft)]">
              How much was charged
              <input
                name="actual_amount"
                inputMode="decimal"
                defaultValue={formatCents(prompt.needsCents).replace('$', '').replace(/,/g, '')}
                className="mt-1 w-full rounded-lg border border-[var(--color-line)] bg-[var(--color-surface)] px-3 py-2 text-base text-[var(--color-ink)]"
              />
            </label>
            <button
              type="submit"
              className="min-h-11 rounded-lg bg-[var(--color-accent)] px-4 text-sm font-medium text-[var(--color-on-fill)]"
            >
              It was charged
            </button>
          </form>
          <p className="mt-1 text-xs text-[var(--color-ink-soft)]">
            It goes on {fee.cardName}. This week then asks for two things: move the money into the account you pay
            bills from, and pay the card. A new amount from now on?{' '}
            <Link href={`/debts/${fee.debtId}?edit=1#annual-fee`} className="text-[var(--color-accent)] underline underline-offset-4">
              Change it on the card
            </Link>
            .
          </p>
        </>
      ) : (
        <>
          <form action={recordSpendAction} className="mt-4 flex items-end gap-2">
            {back}
            <label className="flex-1 text-xs text-[var(--color-ink-soft)]">
              How much went out
              <input
                name="actual_amount"
                inputMode="decimal"
                defaultValue={formatCents(prompt.needsCents).replace('$', '').replace(/,/g, '')}
                className="mt-1 w-full rounded-lg border border-[var(--color-line)] bg-[var(--color-surface)] px-3 py-2 text-base text-[var(--color-ink)]"
              />
            </label>
            <button
              type="submit"
              className="rounded-lg border border-[var(--color-line)] px-4 py-2 text-sm font-medium"
            >
              Record spend
            </button>
          </form>
          <p className="mt-1 text-xs text-[var(--color-ink-soft)]">
            Less than <Money cents={prompt.needsCents} /> keeps the rest held for more spending. More than that
            finishes it, and the extra comes out of what this account holds for other plans.
          </p>
        </>
      )}

      {cards.length > 0 && !fee ? (
        <details className="mt-4">
          <summary className="cursor-pointer text-sm font-medium text-[var(--color-accent)]">
            Paid from debt
          </summary>
          <form action={recordSpendAction} className="mt-2 space-y-2">
            {back}
            <input type="hidden" name="on_card" value="yes" />
            <label className="block text-xs text-[var(--color-ink-soft)]">
              Which card or line of credit
              <select
                name="debt_id"
                defaultValue=""
                required
                className="mt-1 w-full rounded-lg border border-[var(--color-line)] bg-[var(--color-surface)] px-3 py-2 text-base text-[var(--color-ink)]"
              >
                <option value="" disabled>
                  Pick the card
                </option>
                {cards.map((card) => (
                  <option key={card.id} value={card.id}>
                    {card.name}
                  </option>
                ))}
              </select>
            </label>
            <div className="flex items-end gap-2">
              <label className="flex-1 text-xs text-[var(--color-ink-soft)]">
                How much went on it
                <input
                  name="actual_amount"
                  inputMode="decimal"
                  defaultValue={formatCents(prompt.needsCents).replace('$', '').replace(/,/g, '')}
                  className="mt-1 w-full rounded-lg border border-[var(--color-line)] bg-[var(--color-surface)] px-3 py-2 text-base text-[var(--color-ink)]"
                />
              </label>
              <button
                type="submit"
                className="rounded-lg border border-[var(--color-line)] px-4 py-2 text-sm font-medium"
              >
                Record it
              </button>
            </div>
          </form>
          <p className="mt-1 text-xs text-[var(--color-ink-soft)]">
            It counts as spent like any spend. This week then asks for two things: move the money into the account
            you pay bills from, and make an ad hoc payment to the card for the same amount.
          </p>
        </details>
      ) : null}

      <div className="mt-4">
        <form action={finishRoundAction}>
          {back}
          <button
            type="submit"
            title={
              prompt.needsCents > 0
                ? `The ${formatCents(prompt.needsCents)} still held stays in the account for your other plans.`
                : undefined
            }
            className="rounded-lg border border-[var(--color-line)] px-3 py-2 text-sm font-medium"
          >
            {fee ? 'It was waived' : 'Finish it'}
            {prompt.needsCents > 0 ? `; ${formatCents(prompt.needsCents)} stays in the account` : ''}
          </button>
        </form>
      </div>

      {snoozed ? (
        <div className="mt-4 flex items-center justify-between gap-4">
          <p className="text-xs text-[var(--color-ink-soft)]">
            Asks again <When date={snoozed} today={today} />. The money stays held until then.
          </p>
          <form action={wakeCloseOutAction}>
            {back}
            <button
              type="submit"
              className="shrink-0 rounded-lg border border-[var(--color-line)] px-3 py-2 text-sm font-medium"
            >
              Wake it up
            </button>
          </form>
        </div>
      ) : (
        <details className="mt-4">
          <summary className="cursor-pointer text-sm text-[var(--color-ink-soft)] underline underline-offset-4">
            {fee ? 'Not charged yet?' : 'Not spent yet?'} Snooze it
          </summary>
          <form action={snoozeCloseOutAction} className="mt-2 space-y-2">
            {back}
            <div className="flex flex-wrap gap-2">
              {QUICK.map((choice) => (
                <button
                  key={choice}
                  type="submit"
                  name="choice"
                  value={choice}
                  title={`Ask again on ${humanDate(snoozeOn[choice])}`}
                  className="rounded-lg border border-[var(--color-line)] px-3 py-2 text-sm font-medium"
                >
                  {SNOOZE_CHOICE_WORDS[choice]}
                </button>
              ))}
            </div>
            <div className="flex items-end gap-2">
              <label className="flex-1 text-xs text-[var(--color-ink-soft)]">
                Or ask again on
                <input
                  type="date"
                  name="snooze_date"
                  min={addDays(today, 1)}
                  max={latestSnooze}
                  className="mt-1 w-full rounded-lg border border-[var(--color-line)] bg-[var(--color-surface)] px-3 py-2 text-base text-[var(--color-ink)]"
                />
              </label>
              <button
                type="submit"
                name="choice"
                value="date"
                className="rounded-lg border border-[var(--color-line)] px-3 py-2 text-sm font-medium"
              >
                Snooze
              </button>
            </div>
          </form>
          <p className="mt-2 text-xs text-[var(--color-ink-soft)]">
            The money stays held while it sleeps; only the asking stops.
          </p>
        </details>
      )}
      {error ? <Problem className="mt-2">{error}</Problem> : null}
      {!snoozed ? (
        <p className="mt-2 text-xs text-[var(--color-ink-soft)]">
          {fee
            ? 'Until you say, its money stays held.'
            : 'Until it is finished, what it still holds stays counted in your totals.'}
        </p>
      ) : null}
    </Card>
  )
}
