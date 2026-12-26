/**
 * Home / This Week (PRD §9, screen 1).
 *
 * The one question the product exists to answer, answered at the top of the
 * screen: is every account going to have the money when something is due,
 * on the transfers set up at the bank -- and if not, what to do this week.
 * Every figure is the one position's (D35); nothing here is computed in the
 * component (PRD §10), and the check-in draws the same account cards, so the
 * two screens can never disagree.
 */

import Link from 'next/link'
import { requireEngine } from '@/server/session'
import { Card, Empty, humanDate, Money, PageHeader, Pill, When, Zzz, Problem } from '@/components/ui'
import { AccountPositionCard } from '@/components/account-position'
import { CloseOutCard } from '@/components/close-out-card'
import { BillsAccountForm } from '@/components/bills-account-form'
import { SmartSavingCard } from '@/components/smart-saving'
import { MoneySince } from '@/components/money-since'
import { BalancesRecorded, CountField, ItsForms } from '@/components/count-field'
import {
  awakeCloseOuts,
  closeOutTitle,
  roundKey,
  debtTodoSentenceParts,
  creditTodoSentenceParts,
  type CreditTodo,
  derivedTodoSentenceParts,
  type DebtTodo,
  latestSnoozeDay,
  snoozeDays,
  formatCents,
  instructionSentenceParts,
  runningAdjustments,
  smartSaving,
  taskBucket,
  type CivilDate,
  type DerivedTodo,
  type IssuedInstruction,
  type OutstandingInstruction,
  type SentencePart,
  type Weekday,
  donePressSentence,
  DONE_ITS_FIELD,
  doneLatelyRows,
  doneOutcomeOf,
  seenPressId,
  type DoneLatelyRow,
  type DoneOutcome,
  type DoneParams,
  todoKey,
  type DonePress,
} from '@/domain'
import {
  confirmBalancesAction,
  confirmCreditMoveAction,
  confirmCreditPayoffAction,
  confirmInstructionAction,
  markTodoDoneAction,
  undoDoneAction,
  endInstructionAction,
  raiseDebtPaymentAction,
  setDealChargedBackAction,
  updateDebtBalanceAction,
  toggleTaskAction,
  wakeCloseOutAction,
} from '@/server/actions'

export const dynamic = 'force-dynamic'

/**
 * A to-do sentence, with the account the money goes to set apart (D34):
 * bold and a gentle accent, so it is the first thing the eye finds. A date
 * is said as a distance from today, with the date on hover (D38). The words
 * are the domain's; this only decides how one piece looks.
 */
function Parts({ parts, today }: { parts: SentencePart[]; today: CivilDate }) {
  return (
    <p className="text-sm">
      {parts.map((part, i) =>
        part.target ? (
          <strong key={i} className="font-semibold text-[var(--color-accent)]">
            {part.text}
          </strong>
        ) : part.date ? (
          <When key={i} date={part.date.on} today={today} as={part.date.as} />
        ) : (
          <span key={i}>{part.text}</span>
        ),
      )}
    </p>
  )
}

function Sentence({
  instruction,
  transferWeekday,
  today,
}: {
  instruction: IssuedInstruction
  transferWeekday: Weekday
  today: CivilDate
}) {
  return <Parts parts={instructionSentenceParts(instruction, transferWeekday)} today={today} />
}

/**
 * When an ask was made, in the card's top-right corner, so a stack of them
 * says which is oldest. Said as a distance ("Created 3 weeks ago") with the
 * date on hover or tap; amber once it has waited long enough to be stale.
 */
function CreatedOn({
  instruction,
  today,
  stale = false,
}: {
  instruction: IssuedInstruction
  today: CivilDate
  stale?: boolean
}) {
  return (
    <p className={`shrink-0 text-xs ${stale ? 'text-[var(--color-behind)]' : 'text-[var(--color-ink-soft)]'}`}>
      Created <When date={instruction.issuedOn} today={today} />
    </p>
  )
}

const plain = (cents: number) => formatCents(cents).replace('$', '').replace(/,/g, '')

/**
 * A to-do the position derived (D35). Done records what the person says
 * they did (D62): the box starts empty with no hint, a figure typed there is
 * recorded with Record (or Enter), and "Done: it's $X", in a small form of
 * its own so Enter in the box never sends it, records exactly the figure it
 * shows. The form names the to-do it was shown, so a press on a page opened
 * before someone else's records nothing.
 */
function DerivedTodoCard({
  todo,
  today,
  isNew,
  seenPress,
}: {
  todo: DerivedTodo
  today: CivilDate
  isNew: boolean
  /** The newest press on its accounts when this page was read: one newer than it makes the page out of date. */
  seenPress: string
}) {
  const amount = todo.kind === 'set_transfer' ? todo.toCents : todo.amountCents
  const key = todoKey(todo)
  const transfer = todo.kind === 'set_transfer'
  return (
    <Card className={todo.blocking ? '' : 'border-dashed'}>
      {isNew ? (
        <p className="mb-2 flex flex-wrap items-center gap-2 text-xs text-[var(--color-ink-soft)]">
          <Pill tone="accent">New</Pill>
          Because of what was just recorded.
        </p>
      ) : null}
      <Parts parts={derivedTodoSentenceParts(todo, humanDate)} today={today} />
      <form action={markTodoDoneAction} className="mt-4">
        <input type="hidden" name="todo" value={key} />
        <input type="hidden" name="seen" value={seenPress} />
        <label htmlFor={`amount-${key}`} className="block text-xs text-[var(--color-ink-soft)]">
          {transfer ? 'What the transfer is now, per week' : 'How much you moved'}
        </label>
        <div className="mt-1 flex items-stretch gap-2">
          <input
            id={`amount-${key}`}
            name="amount"
            inputMode="decimal"
            className="min-w-0 flex-1 rounded-lg border border-[var(--color-line)] bg-[var(--color-surface)] px-3 py-2 text-base text-[var(--color-ink)]"
          />
          <button type="submit" className="shrink-0 rounded-lg border border-[var(--color-line)] px-4 py-2 text-sm font-medium">
            Record
          </button>
        </div>
      </form>
      <form action={markTodoDoneAction} className="mt-2">
        <input type="hidden" name="todo" value={key} />
        <input type="hidden" name="seen" value={seenPress} />
        <button
          type="submit"
          name={DONE_ITS_FIELD}
          value={String(amount)}
          className="w-full rounded-lg border border-[var(--color-line)] px-4 py-2 text-sm font-medium"
        >
          {transfer ? `Done: it's ${formatCents(amount)}` : `Done: moved ${formatCents(amount)}`}
        </button>
      </form>
      {!todo.blocking ? (
        <p className="mt-2 text-xs text-[var(--color-ink-soft)]">
          Optional: leaving it as it is only saves a little more.
        </p>
      ) : null}
    </Card>
  )
}

/** An Undo button for one press (D62). */
function UndoPress({ press }: { press: DonePress }) {
  return (
    <form action={undoDoneAction}>
      <input type="hidden" name="group" value={press.groupId} />
      <button type="submit" className="shrink-0 rounded-lg px-3 py-2 text-sm text-[var(--color-ink-soft)] underline">
        Undo
      </button>
    </form>
  )
}

/**
 * What the last press did (D62): recorded, with Undo, and how many new
 * to-dos it brought; or that someone had already done it; or that nothing
 * was recorded. Read from the address the action landed on and from Done
 * lately, never stored.
 */
function DoneResult({ outcome, today }: { outcome: DoneOutcome; today: CivilDate }) {
  switch (outcome.kind) {
    case 'none':
      return null
    case 'refused':
      return <Problem className="mb-6">{outcome.message}</Problem>
    case 'recorded': {
      const added = outcome.newTodoKeys.length
      return (
        <Card className="mb-6 flex items-start justify-between gap-4 bg-[var(--color-ahead-soft)]!">
          <div>
            <p className="font-medium text-[var(--color-ahead)]">Recorded: {donePressSentence(outcome.press)}.</p>
            {added > 0 ? (
              <p className="mt-1 text-sm">
                {added === 1 ? 'It brought one new to-do, marked New below.' : `It brought ${added} new to-dos, marked New below.`}
              </p>
            ) : null}
          </div>
          {outcome.press.canUndo ? <UndoPress press={outcome.press} /> : null}
        </Card>
      )
    }
    case 'already':
      return (
        <Card className="mb-6 bg-[var(--color-caution-soft)]">
          <p className="font-medium">
            {outcome.press ? (
              <>
                Nothing was recorded this time: {outcome.press.by === 'You' ? 'you' : outcome.press.by} already recorded
                &ldquo;{donePressSentence(outcome.press)}&rdquo; <When date={outcome.press.on} today={today} />.
              </>
            ) : (
              'Nothing was recorded: the page you pressed was out of date.'
            )}
          </p>
          <p className="mt-1 text-sm">
            {outcome.stillToDo
              ? 'What is still to do is below, up to date.'
              : 'That to-do is no longer on the list, so there is nothing more to change at the bank for it.'}
          </p>
        </Card>
      )
    case 'nothing':
      return (
        <Card className="mb-6 bg-[var(--color-caution-soft)]">
          <p className="font-medium">Nothing was recorded.</p>
          <p className="mt-1 text-sm">
            The box was empty or not an amount. Type what it is, or tap Done when the figure on it is right.
          </p>
        </Card>
      )
    case 'undone':
      return (
        <Card className="mb-6 border-dashed">
          <p className="text-sm">Undone. It counts as if it had never been pressed, and the to-do is back if it is still needed.</p>
        </Card>
      )
  }
}

/** What was marked done in the last week, by whom and when, with Undo while it can still be taken back (D62). */
function DoneLately({ rows, today }: { rows: DoneLatelyRow[]; today: CivilDate }) {
  return (
    <section className="mb-6">
      <h2 className="mb-2 text-sm font-semibold uppercase tracking-wide text-[var(--color-ink-soft)]">Done lately</h2>
      <Card className="py-1">
        <ul className="divide-y divide-[var(--color-line)]">
          {rows.map((row) => (
            <li key={row.groupId} className="flex items-center justify-between gap-4 py-3">
              <div className="min-w-0">
                <p>{donePressSentence(row)}</p>
                <p className="text-xs text-[var(--color-ink-soft)]">
                  {row.by} · <When date={row.on} today={today} />
                </p>
              </div>
              {row.canUndo ? <UndoPress press={row} /> : null}
            </li>
          ))}
        </ul>
      </Card>
    </section>
  )
}

/**
 * What plans put on a card still calls for (paid on credit): move the money
 * to the bills account, and make an ad hoc payment to the card, two to-dos
 * shown side by side, each once for every charge it covers. The amount is the to-do's, so there is no box: "Done" says it was
 * done as written, for the charges listed.
 */
function CreditTodoCard({ todo, today }: { todo: CreditTodo; today: CivilDate }) {
  const move = todo.kind === 'move_to_bills'
  return (
    <Card>
      <Parts parts={creditTodoSentenceParts(todo)} today={today} />
      <ul className="mt-2 space-y-1 text-xs text-[var(--color-ink-soft)]">
        {todo.charges.map((c) => (
          <li key={c.chargeId}>
            {c.partLabel}: {formatCents(c.amountCents)}
            {move ? ` on ${c.debtName}` : ''}, <When date={c.on} today={today} />
          </li>
        ))}
      </ul>
      <form action={move ? confirmCreditMoveAction : confirmCreditPayoffAction} className="mt-4 flex justify-end">
        {move ? (
          <input type="hidden" name="from_account_id" value={todo.fromAccountId} />
        ) : (
          <input type="hidden" name="debt_id" value={todo.debtId} />
        )}
        {todo.charges.map((c) => (
          <input key={c.chargeId} type="hidden" name="charge_id" value={c.chargeId} />
        ))}
        <button type="submit" className="rounded-lg border border-[var(--color-line)] px-4 py-2 text-sm font-medium">
          Done
        </button>
      </form>
    </Card>
  )
}

/**
 * A to-do a debt's status derived (D49 (5)-(6)): raise its monthly payment
 * so its deal is cleared in time, or check its balance against a statement.
 * Marking it done records the figure in the box.
 */
function DebtTodoCard({ todo, today }: { todo: DebtTodo; today: CivilDate }) {
  if (todo.kind === 'check_deal_terms') {
    return (
      <Card className="border-dashed">
        <Parts parts={debtTodoSentenceParts(todo)} today={today} />
        <p className="mt-1 text-xs text-[var(--color-ink-soft)]">
          Most store cards and some balance transfers do this. Until you say, Ballast assumes it is.
        </p>
        <form action={setDealChargedBackAction} className="mt-4 flex gap-2">
          <input type="hidden" name="debt_id" value={todo.debtId} />
          <button
            type="submit"
            name="charged_back"
            value="yes"
            className="flex-1 rounded-lg border border-[var(--color-line)] px-4 py-2 text-sm font-medium"
          >
            Yes, it is charged back
          </button>
          <button
            type="submit"
            name="charged_back"
            value="no"
            className="flex-1 rounded-lg border border-[var(--color-line)] px-4 py-2 text-sm font-medium"
          >
            No, only what is left
          </button>
        </form>
      </Card>
    )
  }
  const raise = todo.kind === 'raise_debt_payment'
  return (
    <Card className={todo.blocking ? '' : 'border-dashed'}>
      <Parts parts={debtTodoSentenceParts(todo)} today={today} />
      {todo.kind === 'update_debt_balance' && todo.link ? (
        <p className="mt-1 text-sm">
          <a
            href={todo.link.url}
            target="_blank"
            rel="noopener noreferrer"
            className="text-[var(--color-accent)] underline underline-offset-4"
          >
            Open {todo.link.site} ↗
          </a>
        </p>
      ) : null}
      <form action={raise ? raiseDebtPaymentAction : updateDebtBalanceAction} className="mt-4 flex items-end gap-2">
        <input type="hidden" name="debt_id" value={todo.debtId} />
        {raise ? null : <input type="hidden" name="back" value="home" />}
        <label className="flex-1 text-xs text-[var(--color-ink-soft)]">
          {raise ? 'What you pay each month now' : 'What the statement says it is'}
          <input
            name={raise ? 'amount' : 'balance'}
            inputMode="decimal"
            defaultValue={plain(raise ? todo.toCents : todo.likelyCents)}
            className="mt-1 w-full rounded-lg border border-[var(--color-line)] bg-[var(--color-surface)] px-3 py-2 text-base text-[var(--color-ink)]"
          />
        </label>
        <button
          type="submit"
          className="rounded-lg border border-[var(--color-line)] px-4 py-2 text-sm font-medium"
        >
          Done
        </button>
      </form>
      {!todo.blocking ? (
        <p className="mt-2 text-xs text-[var(--color-ink-soft)]">
          Housekeeping: the payoff order is only as good as the balances it starts from.
        </p>
      ) : null}
    </Card>
  )
}

/**
 * An ask still open (D56): a share-out's, or one from before D35. Done
 * records it; "Not doing this" withdraws it, and whatever it lowered asks
 * again. Whether it blocks "All caught up" is the view's.
 */
function AskCard({
  instruction,
  stale,
  transferWeekday,
  today,
}: {
  instruction: OutstandingInstruction
  stale: boolean
  transferWeekday: Weekday
  today: CivilDate
}) {
  return (
    <Card>
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0 flex-1">
          <Sentence instruction={instruction} transferWeekday={transferWeekday} today={today} />
        </div>
        <CreatedOn instruction={instruction} today={today} stale={stale} />
      </div>
      {instruction.note ? <p className="mt-1 text-xs text-[var(--color-ink-soft)]">{instruction.note}</p> : null}
      <div className="mt-4 flex items-end gap-2">
        <form action={confirmInstructionAction} className="flex flex-1 items-end gap-2">
          <input type="hidden" name="instruction_id" value={instruction.instructionId} />
          {/* A payment toward a debt comes off its balance at what
              was actually paid (D49 (1)). */}
          {instruction.type === 'debt_payment' && instruction.targetId !== 'debt' ? (
            <label className="flex-1 text-xs text-[var(--color-ink-soft)]">
              How much you paid
              <input
                name="amount"
                inputMode="decimal"
                defaultValue={plain(instruction.amountCents)}
                className="mt-1 w-full rounded-lg border border-[var(--color-line)] bg-[var(--color-surface)] px-3 py-2 text-base text-[var(--color-ink)]"
              />
            </label>
          ) : null}
          <button
            type="submit"
            className="w-full flex-1 rounded-lg border border-[var(--color-line)] px-4 py-2 text-sm font-medium"
          >
            Done
          </button>
        </form>
        {/* Withdraws the ask (PRD D18): it leaves the list and stops
            counting as on the way. Nothing in the bank changes. */}
        <form action={endInstructionAction}>
          <input type="hidden" name="instruction_id" value={instruction.instructionId} />
          <button type="submit" className="rounded-lg px-3 py-2 text-sm text-[var(--color-ink-soft)] underline">
            Not doing this
          </button>
        </form>
      </div>
    </Card>
  )
}

export default async function ThisWeekPage({
  searchParams,
}: {
  searchParams: Promise<{
    balances?: string
    snoozed?: string
    until?: string
    snooze_error?: string
    item?: string
    error?: string
  } & DoneParams>
}) {
  const params = await searchParams
  const { balances, snoozed, until, snooze_error: snoozeError, item: errorItem, error } = params
  const { engine, viewer } = await requireEngine()
  const [
    { position, debts: debtState, household },
    allCloseOuts,
    commitments,
    tripToDos,
    transferWeekday,
    bills,
    reserveAccounts,
    presses,
    members,
  ] = await engine.reading((e) =>
    Promise.all([
      e.view(),
      e.closeOutPrompts(),
      e.openCommitmentsByAccount(),
      e.comingUpTripTasks(3),
      e.transferWeekday(),
      e.billsAccount(),
      e.listReserveAccounts(),
      e.donePresses(),
      e.householdMembers(),
    ]),
  )
  // What was marked done lately, by whom, and what the last press did (D62).
  const doneLately = doneLatelyRows({ presses, members, accounts: reserveAccounts, viewerId: viewer.userId })
  const outcome = doneOutcomeOf(params, doneLately)
  const newKeys = new Set(outcome.kind === 'recorded' ? outcome.newTodoKeys : [])
  const today = engine.today()
  // A snoozed "did this get spent?" is off this screen until it wakes (D38);
  // the one just snoozed stays as a line with an undo, so a slip is cheap.
  const closeOuts = awakeCloseOuts(allCloseOuts)
  const justSnoozed = snoozed
    ? allCloseOuts.find((p) => roundKey(p.lineItemId, p.dueDate) === snoozed && p.snoozedUntil)
    : undefined
  const snoozeOn = snoozeDays(today, transferWeekday)
  // Cards and lines of credit, for "Paid from debt" on "Did this get spent?".
  const cards = debtState.debts
    .map((v) => v.debt)
    .filter((d) => d.category === 'consumer')
    .map((d) => ({ id: d.id, name: d.name }))

  // Accounts a move or a spend marked done has changed since they were last
  // counted (D34): the position already carries the money and says so
  // (`money.countOwed`); what is missing is the count.
  const toCount = position.accounts.filter((a) => a.money.countOwed)

  // The one list (D56): what to do now, in the view's order, and what is
  // held back until a later day (the second half of the fun money). Whether
  // anything blocks, the headline and what counts as optional are the
  // view's, never this screen's.
  const { todos, comingUp, caughtUp, moneyToDo } = household
  const anythingToDo = todos.length > 0

  // Every account with a plan or a transfer, and every bump or cut from
  // before D35 still changing a transfer, so it can be stopped (D18).
  const shown = position.accounts.filter((a) => a.parts.length > 0 || a.bank !== null)
  const running = new Map(
    shown.map((a) => [
      a.account.id,
      runningAdjustments({
        running: commitments.get(a.account.id)?.running ?? [],
        today,
        transferWeekday,
      }),
    ]),
  )

  const firstName = viewer.name?.split(' ')[0] ?? 'there'
  const saving = smartSaving(position)

  return (
    <>
      <PageHeader
        title="This week"
        subtitle={`Hi ${firstName} — here is where everything stands, as of ${humanDate(today)}.`}
      />

      {/*
        * Smart saving (D50 (1)): what Ballast needs a week for every plan,
        * against every plan saving on its own. The first thing on the page,
        * because the lower weekly amount is what Ballast is for.
        */}
      {saving ? <SmartSavingCard saving={saving} /> : null}

      {/*
        * The headline (D35). "All caught up" means every account, run forward
        * on the transfer the bank actually has, has the money on every date
        * something is due, with no to-do it depends on. It is the position's
        * verdict, never this screen's.
        */}
      {error ? (
        <Problem className="mb-4">{error}</Problem>
      ) : null}

      {shown.some((a) => a.parts.length > 0) || debtState.debts.length > 0 ? (
        caughtUp ? (
          <Card className="mb-6 bg-[var(--color-ahead-soft)]">
            <p className="font-semibold text-[var(--color-ahead)]">All caught up.</p>
            <p className="mt-1 text-sm">
              On autopilot, every account covers everything due
              {position.coveredThrough ? (
                <>
                  {' '}
                  <When date={position.coveredThrough} today={today} as="until" />.
                </>
              ) : (
                '.'
              )}{' '}
              The
              bank moves <Money cents={position.bankPerWeekCents} /> a week in all.
            </p>
            {household.optionalCount > 0 ? (
              <p className="mt-1 text-xs text-[var(--color-ink-soft)]">
                {household.optionalCount === 1
                  ? 'There is an optional to-do below; nothing depends on it.'
                  : 'There are optional to-dos below; nothing depends on them.'}
              </p>
            ) : null}
          </Card>
        ) : (
          <Card className="mb-6 bg-[var(--color-caution-soft)]">
            <p className="font-semibold">{household.headline} this week.</p>
            <p className="mt-1 text-sm">
              The to-dos below are what it takes. Once they are done, every account has the money
              for everything on its date, and every deal is cleared before it ends, without anyone
              lifting a finger.
            </p>
          </Card>
        )
      ) : null}

      {/*
        * Confirmations are the product's heartbeat (PRD §9): always one tap plus
        * an optional amount edit, never a form. They come first because an
        * unconfirmed ask is the only thing that can silently rot.
        */}
      {justSnoozed?.snoozedUntil ? (
        <Card className="mb-6 flex items-center justify-between gap-4 border-dashed">
          <p className="text-sm">
            <Zzz className="mr-1 text-[var(--color-accent)]" />
            {closeOutTitle(justSnoozed)} is snoozed: it asks again{' '}
            <When date={justSnoozed.snoozedUntil} today={today} />. The money stays held.
          </p>
          <form action={wakeCloseOutAction}>
            <input type="hidden" name="line_item_id" value={justSnoozed.lineItemId} />
            <input type="hidden" name="round_due" value={justSnoozed.dueDate} />
            <button type="submit" className="shrink-0 rounded-lg px-3 py-2 text-sm text-[var(--color-ink-soft)] underline">
              Undo
            </button>
          </form>
        </Card>
      ) : null}

      {closeOuts.length > 0 ? (
        <section className="mb-6">
          <h2 className="mb-2 text-sm font-semibold uppercase tracking-wide text-[var(--color-ink-soft)]">
            Did this get spent?
          </h2>
          <ul className="space-y-4">
            {closeOuts.map((prompt) => (
              <li key={prompt.roundId}>
                <CloseOutCard
                  prompt={prompt}
                  today={today}
                  snoozeOn={snoozeOn}
                  latestSnooze={latestSnoozeDay(today)}
                  cards={cards}
                  error={errorItem === roundKey(prompt.lineItemId, prompt.dueDate) ? snoozeError : null}
                />
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      <div id="todo" className="scroll-mt-20">
        <DoneResult outcome={outcome} today={today} />
      </div>

      {anythingToDo ? (
        <section className="mb-6">
          <h2 className="mb-2 text-sm font-semibold uppercase tracking-wide text-[var(--color-ink-soft)]">
            To do
          </h2>
          {bills === null && todos.some((item) => item.from === 'credit') ? (
            <Card className="mb-4 border-[var(--color-behind)]">
              <p className="font-medium">Which account do you pay bills from?</p>
              <p className="mt-1 mb-4 text-sm text-[var(--color-ink-soft)]">
                The card to-dos below move money there and pay the card from there. Tell Ballast once and they
                name it.
              </p>
              <BillsAccountForm
                accounts={reserveAccounts.map((a) => ({ id: a.id, name: a.name }))}
                bills={null}
                back="/"
              />
            </Card>
          ) : null}
          <ul className="space-y-4">
            {todos.map((item) => (
              <li key={item.key}>
                {item.from === 'position' ? (
                  <DerivedTodoCard
                    todo={item.todo}
                    today={today}
                    isNew={newKeys.has(todoKey(item.todo))}
                    seenPress={seenPressId(presses, item.todo)}
                  />
                ) : item.from === 'debt' ? (
                  <DebtTodoCard todo={item.todo} today={today} />
                ) : item.from === 'credit' ? (
                  <CreditTodoCard todo={item.todo} today={today} />
                ) : (
                  <AskCard instruction={item.ask} stale={item.stale} transferWeekday={transferWeekday} today={today} />
                )}
              </li>
            ))}
          </ul>
          {toCount.length > 0 ? (
            <p className="mt-2 text-xs text-[var(--color-ink-soft)]">
              When these are done, update what{' '}
              {toCount.map((a) => a.account.name).join(' and ')} {toCount.length === 1 ? 'holds' : 'hold'}.
            </p>
          ) : null}
        </section>
      ) : null}

      {doneLately.length > 0 ? <DoneLately rows={doneLately} today={today} /> : null}

      {balances !== undefined ? <BalancesRecorded count={Number(balances) || 0} /> : null}

      {/*
        * A move or a spend marked done is money the account holds or no longer
        * holds (D34). The figures already carry it; once nothing is left to
        * do, ask for the count that makes it a fact. The likely balance is the position's, never stored.
        */}
      {!moneyToDo && toCount.length > 0 ? (
        <section className="mb-6">
          <h2 className="mb-2 text-sm font-semibold uppercase tracking-wide text-[var(--color-ink-soft)]">
            Update what these accounts hold
          </h2>
          <form action={confirmBalancesAction} className="space-y-4">
            <input type="hidden" name="back" value="home" />
            {toCount.map((a) => (
              <Card key={a.account.id}>
                <p className="font-medium">{a.account.name}</p>
                <MoneySince money={a.money} today={today} />
                <CountField accountId={a.account.id} likelyCents={a.money.totalCents} />
              </Card>
            ))}
            <button
              type="submit"
              className="w-full rounded-xl bg-[var(--color-accent)] px-4 py-3 font-medium text-[var(--color-on-fill)]"
            >
              Record these balances
            </button>
            <p className="text-center text-xs text-[var(--color-ink-soft)]">
              Check each figure in Capital One first. Type what it holds, or tap It&apos;s $X when the figure is right; an empty box records nothing.
            </p>
          </form>
          <ItsForms accountIds={toCount.map((a) => a.account.id)} action={confirmBalancesAction} back="home" />
        </section>
      ) : null}

      {comingUp.length > 0 ? (
        <section className="mb-6">
          <h2 className="mb-2 text-sm font-semibold uppercase tracking-wide text-[var(--color-ink-soft)]">
            Coming up
          </h2>
          <ul className="space-y-4">
            {comingUp.map((instruction) => (
              <li key={instruction.instructionId}>
                <Card className="border-dashed">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0 flex-1">
                      <Sentence instruction={instruction} transferWeekday={transferWeekday} today={today} />
                    </div>
                    <CreatedOn instruction={instruction} today={today} />
                  </div>
                  {instruction.note ? (
                    <p className="mt-1 text-xs text-[var(--color-ink-soft)]">{instruction.note}</p>
                  ) : null}
                  <div className="mt-4 flex gap-2">
                    <form action={confirmInstructionAction} className="flex-1">
                      <input
                        type="hidden"
                        name="instruction_id"
                        value={instruction.instructionId}
                      />
                      <button
                        type="submit"
                        className="w-full rounded-lg border border-[var(--color-line)] px-4 py-2 text-sm font-medium text-[var(--color-ink-soft)]"
                      >
                        Done early
                      </button>
                    </form>
                    <form action={endInstructionAction}>
                      <input
                        type="hidden"
                        name="instruction_id"
                        value={instruction.instructionId}
                      />
                      <button
                        type="submit"
                        className="rounded-lg px-3 py-2 text-sm text-[var(--color-ink-soft)] underline"
                      >
                        Not doing this
                      </button>
                    </form>
                  </div>
                </Card>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {/*
        * Trip to-dos are not money to-dos (PRD §16 D22): booking a table moves
        * nothing in the bank. They get a small card of their own, only when
        * there are any, so the weekly number is never crowded by them.
        */}
      {tripToDos.length > 0 ? (
        <section className="mb-6">
          <h2 className="mb-2 text-sm font-semibold uppercase tracking-wide text-[var(--color-ink-soft)]">
            Coming up for trips
          </h2>
          <Card>
            <ul className="divide-y divide-[var(--color-line)]">
              {tripToDos.map((task) => (
                <li key={task.id} className="flex items-center justify-between gap-4 py-2 first:pt-0 last:pb-0">
                  <div className="min-w-0">
                    <p className="text-sm">{task.label}</p>
                    <p className="text-xs text-[var(--color-ink-soft)]">
                      {taskBucket(task, today) === 'overdue' ? 'Was due ' : 'By '}
                      {humanDate(task.dueOn)} ·{' '}
                      <Link href={`/trips/${task.tripId}#to-do`} className="text-[var(--color-accent)] underline underline-offset-4">
                        {task.tripName}
                      </Link>
                    </p>
                  </div>
                  <form action={toggleTaskAction}>
                    <input type="hidden" name="trip_id" value={task.tripId} />
                    <input type="hidden" name="task_id" value={task.id} />
                    <input type="hidden" name="done" value="0" />
                    <input type="hidden" name="back" value="home" />
                    <button type="submit" className="shrink-0 rounded-lg border border-[var(--color-line)] px-3 py-2 text-sm font-medium">
                      Done
                    </button>
                  </form>
                </li>
              ))}
            </ul>
          </Card>
        </section>
      ) : null}

      {shown.length === 0 ? (
        <Empty title="Nothing to move this week.">
          <p>
            When you commit a plan, the weekly amounts show up here.{' '}
            <Link href="/packages/new" className="text-[var(--color-accent)] underline">
              Start a plan
            </Link>
          </p>
        </Empty>
      ) : (
        <section>
          <h2 className="mb-2 text-sm font-semibold uppercase tracking-wide text-[var(--color-ink-soft)]">
            Your accounts
          </h2>
          <ul className="space-y-4">
            {shown.map((a) => (
              <li key={a.account.id}>
                <AccountPositionCard account={a} today={today} />
                {(running.get(a.account.id) ?? []).length > 0 ? (
                  <Card className="mt-2">
                    <ul className="space-y-2 text-sm">
                      {(running.get(a.account.id) ?? []).map((r) => (
                        <li key={r.instructionId} className="flex items-center justify-between gap-4">
                          <span>
                            {r.perWeekCents > 0
                              ? `A catch-up from before: ${formatCents(r.perWeekCents)} a week extra`
                              : `An ease-off from before: ${formatCents(-r.perWeekCents)} a week less`}
                            <span className="block text-xs text-[var(--color-ink-soft)]">
                              It runs <When date={r.endDate} today={today} as="until" />. Setting the transfer to what Ballast
                              asks replaces it; so does stopping it here.
                            </span>
                          </span>
                          <form action={endInstructionAction}>
                            <input type="hidden" name="instruction_id" value={r.instructionId} />
                            <button
                              type="submit"
                              className="shrink-0 rounded-lg border border-[var(--color-line)] px-3 py-2 text-sm font-medium"
                            >
                              Stop this
                            </button>
                          </form>
                        </li>
                      ))}
                    </ul>
                  </Card>
                ) : null}
              </li>
            ))}
          </ul>
        </section>
      )}
    </>
  )
}
