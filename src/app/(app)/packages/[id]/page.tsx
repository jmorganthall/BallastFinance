/**
 * Package detail (PRD §9, screen 2).
 *
 * Editing a part is an ordinary inline change, not a planning session -- that
 * is the whole point of the product. Every field of every part can be changed
 * here, parts can be added and taken out, the plan renamed or stopped. Each
 * save posts straight to the engine, which records the event and recomputes;
 * the new decomposed weekly number is on screen immediately.
 */

import Link from 'next/link'
import { notFound } from 'next/navigation'
import { requireEngine } from '@/server/session'
import type { Engine } from '@/server/engine'
import { Card, humanDate, Money, Pill, When, Problem } from '@/components/ui'
import { CloseOutCard } from '@/components/close-out-card'
import { EditableTitle } from '@/components/editable-title'
import { AccrualChart } from '@/components/accrual-chart'
import { PlanStory } from '@/components/plan-story'
import { ProgressBar } from '@/components/progress-bar'
import {
  addLineItemAction,
  commitPackageAction,
  deletePackageAction,
  finishRoundAction,
  recordAnnualFeeAction,
  recordSpendAction,
  renamePackageAction,
  saveRoundBackUpAction,
  undoRoundEventAction,
  retireLineItemAction,
  retirePackageAction,
  updateAnnualFeePartAction,
  updateLineItemAction,
} from '@/server/actions'
import {
  ANNUAL_FEES_MODULE,
  describeRecurrence,
  formatCents,
  latestSnoozeDay,
  previousOccurrence,
  roundKey,
  roundSuffix,
  snoozeDays,
  planCost,
  shortReasons,
  steadySinceWords,
  type ShortReason,
} from '@/domain'
import { RecurrenceFields } from '@/components/recurrence-fields'
import { SavingSinceFields } from '@/components/saving-since-fields'
import { DeletePlan } from './delete-plan'

export const dynamic = 'force-dynamic'

const field =
  'mt-1 w-full rounded-lg border border-[var(--color-line)] bg-[var(--color-surface)] px-3 py-2 text-base text-[var(--color-ink)]'

/** "600.00": what a person types back into an amount box. */
const plain = (cents: number) => formatCents(cents).replace('$', '').replace(/,/g, '')

/**
 * Every figure on the page is read in one snapshot (docs/data-flow.md): a
 * write landing while the page is read never shows half before it, half after.
 */
export default async function PackageDetailPage(props: Parameters<typeof PackageDetailPageRead>[0]) {
  const { engine } = await requireEngine()
  return engine.reading((e) => PackageDetailPageRead(props, e))
}

async function PackageDetailPageRead({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>
  searchParams: Promise<{
    error?: string
    saved?: string
    confirm?: string
    snooze_error?: string
    item?: string
  }>
}, engine: Engine) {
  const { id } = await params
  const { error, saved, confirm, snooze_error: snoozeError, item: errorItem } = await searchParams

  const view = (await engine.packageViews()).find((v) => v.package.id === id)
  if (!view) notFound()

  const isDraft = view.package.state === 'simulated'
  // The annual fees plan: its parts are its cards' fees, added and changed on the cards.
  const isFeePlan = view.package.module === ANNUAL_FEES_MODULE
  const today = engine.today()
  // What a repeating part would already hold, had saving started the last
  // time it came round. With the timeline starting there (D30, the default)
  // that is what the part should hold today; with it starting at the commit
  // it is offered as an opening instead, never assumed (D8). One figure, one
  // arithmetic, read here as if every part started at the commit so the
  // screen can show it either way.
  const repeating = view.items.filter((i) => i.lineItem.state !== 'retired' && i.lineItem.recurrence !== null)
  const elapsed = isDraft
    ? await engine.suggestedOpenings(view.package.id, {
        timelineStartByLineItem: Object.fromEntries(repeating.map((i) => [i.lineItem.id, 'commit'])),
      })
    : []
  const isDone = view.package.state === 'retired'
  const planStarted = view.package.committedAt ?? today
  // Every money figure for a live plan is the one position's (D35): the same
  // numbers the plans list, This week and the check-in read.
  const position = isDraft || isDone ? null : await engine.position()
  const plan = position?.plans.find((p) => p.package.id === id) ?? null
  const partOf = new Map((plan?.parts ?? []).map((p) => [p.lineItem.id, p]))
  const cost = planCost(view, plan)
  const reasons = position ? shortReasons(position) : new Map<string, ShortReason>()
  // The day a plan started saving is the earliest day any of its parts'
  // steady lines runs from (D33, D35). A part whose own day differs says so.
  const savingSinceDate = plan?.savingSince ?? view.package.committedAt
  const whatIf = isDraft ? await engine.whatIfCommit(id) : []
  const curve = plan && plan.parts.length > 0 ? await engine.planChart(id) : null
  const accounts = await engine.reserveAccountsForViewer()
  // "Did this get spent?" for this plan's parts, snoozed ones too, so one
  // can be answered early or woken up here (D38).
  const planItemIds = new Set(view.items.map((i) => i.lineItem.id))
  const closeOuts = isDraft || isDone
    ? []
    : (await engine.closeOutPrompts()).filter((c) => planItemIds.has(c.lineItemId))
  const snoozeOn = snoozeDays(today, await engine.transferWeekday())
  // Every spend, finish and save back up on this plan, newest first, each
  // with an Undo while it stands (D53 (6)).
  const history = isDraft ? [] : await engine.roundHistory(id)
  // Cards and lines of credit, for "It went on a card" (paid on credit).
  const debts = isDraft || isDone ? [] : await engine.listDebts()
  const cards = debts.filter((d) => d.category === 'consumer')
  const debtName = new Map(debts.map((d) => [d.id, d.name]))
  // A part's open rounds, oldest first (D53): the round still open past its
  // date beside the one saving now, for the spend form's choice.
  const roundsOfPart = (lineItemId: string) =>
    (plan?.parts ?? [])
      .filter((p) => p.round.lineItemId === lineItemId)
      .sort((a, b) => a.round.dueDate.localeCompare(b.round.dueDate))
  const accountName = (accountId: string) =>
    accounts.find((a) => a.id === accountId)?.name ?? 'Unknown account'
  const defaultAccount = accounts.find((a) => a.writable)?.id ?? accounts[0]?.id ?? ''

  const live = view.items.filter((i) => i.lineItem.state !== 'retired')
  const retired = view.items.filter((i) => i.lineItem.state === 'retired')

  const accountOptions = accounts.map((a) => (
    <option key={a.id} value={a.id} disabled={!a.writable}>
      {a.name}
      {a.scope === 'individual' ? (a.writable ? ' (yours)' : ' — theirs') : ''}
    </option>
  ))

  return (
    <div data-wide="">
      <EditableTitle
        name={view.package.name}
        packageId={view.package.id}
        action={renamePackageAction}
        canEdit={!isDone}
        subtitle={
          isDraft
            ? 'A draft. Nothing is being set aside yet.'
            : isDone
              ? 'Finished. Nothing more is being set aside for this.'
              : `Saving since ${humanDate(savingSinceDate!)}.`
        }
      />

      {error ? (
        <Problem className="mb-4">{error}</Problem>
      ) : null}
      {saved ? (
        <p className="mb-4 rounded-xl bg-[var(--color-ahead-soft)] p-3 text-sm font-medium text-[var(--color-ahead)]">
          Saved. The weekly amount has been worked out again.
        </p>
      ) : null}

      <Card className="mb-4">
        {/* What it costs in all and, once spends have lowered it, what is
            still to have ready: the bar's figure (D57 (2)). */}
        <p className="text-sm text-[var(--color-ink-soft)]">Costs in all</p>
        <p className="mt-1 text-2xl font-semibold">
          <Money cents={cost.allCents} />
          {cost.stillCents !== null ? (
            <span className="text-base font-normal text-[var(--color-ink-soft)]">
              {' '}
              · <Money cents={cost.stillCents} /> still to have ready
            </span>
          ) : null}
        </p>

        {isDraft ? (
          <>
            <div className="mt-4 rounded-xl bg-[var(--color-surface)] p-3">
              <p className="text-sm font-medium">If you commit this today</p>
              {whatIf.length === 0 ? (
                <p className="mt-1 text-sm text-[var(--color-ink-soft)]">
                  Nothing to set aside — check the dates and amounts below.
                </p>
              ) : (
                <ul className="mt-2 space-y-1 text-sm">
                  {whatIf.map((line) => (
                    <li key={line.accountId}>
                      <div className="flex justify-between gap-4">
                        <span>{line.accountName}</span>
                        <span className="tabular">
                          <Money cents={line.weeklyNowCents} /> →{' '}
                          <strong>
                            <Money cents={line.weeklyAfterCents} />
                          </strong>
                          /wk
                        </span>
                      </div>
                      {line.moveAfterCents > 0 && line.moveBy ? (
                        <p className="text-xs text-[var(--color-ink-soft)]">
                          And a one-time move of <Money cents={line.moveAfterCents} /> by{' '}
                          {humanDate(line.moveBy)}: too soon for the weekly transfer to cover.
                        </p>
                      ) : null}
                    </li>
                  ))}
                </ul>
              )}
            </div>

            {/*
              One form. Each repeating part is asked "Saving since" once (D30,
              D33): the last time it came round, the day the plan starts
              (today), or another day. A part starting today is offered what
              it would have set aside by now. The reveals are CSS on the
              radio state, so the page stays server-rendered: nothing here is
              worked out in the browser.
            */}
            <form action={commitPackageAction} className="group mt-4 space-y-4">
              <input type="hidden" name="package_id" value={view.package.id} />

              {repeating.length > 0 ? (
                <div className="space-y-2 rounded-xl border-2 border-[var(--color-accent)] bg-[var(--color-accent-soft)] p-3">
                  <p className="text-sm font-medium">Parts that come round again</p>
                  {repeating.map((item) => {
                    const offer = elapsed.find((s) => s.lineItemId === item.lineItem.id) ?? null
                    const last = previousOccurrence(item.lineItem.dueDate, item.lineItem.recurrence)!
                    return (
                      <div key={item.lineItem.id} className="group/part rounded-lg bg-[var(--color-card)] p-2">
                        <p className="mb-2 text-sm font-medium">{item.lineItem.label}</p>
                        <SavingSinceFields
                          lineItemId={item.lineItem.id}
                          lastOccurrence={last}
                          planStarted={today}
                          today={today}
                          current={item.lineItem.timelineStart}
                          currentDate={item.lineItem.timelineStartDate}
                          planStartedLabel="Today, when the plan starts"
                        />
                        {offer ? (
                          <>
                            <p className="mt-2 hidden text-xs text-[var(--color-ink-soft)] group-has-[.tl-last:checked]/part:block">
                              Saving steadily since then, <Money cents={offer.cents} /> would be here
                              today. If the account does not have it, the weekly transfer is set so it
                              is all there by the due date.
                            </p>
                            <p className="mt-2 hidden text-xs text-[var(--color-ink-soft)] group-has-[.tl-commit:checked]/part:block">
                              You would have <Money cents={offer.cents} /> set aside by now if you
                              had been saving since {humanDate(offer.lastOccurrence)} — is that about
                              what you have?
                            </p>
                          </>
                        ) : null}
                      </div>
                    )
                  })}
                  {elapsed.length > 0 ? (
                    <button
                      type="submit"
                      name="use_suggested"
                      value="1"
                      className="hidden w-full rounded-xl bg-[var(--color-accent)] px-4 py-3 font-medium text-[var(--color-on-fill)] group-has-[.tl-commit:checked]:block"
                    >
                      Yes, start with what I would have set aside by now
                    </button>
                  ) : null}
                </div>
              ) : null}

              <label
                className={`block text-sm font-medium ${
                  live.some((i) => i.lineItem.recurrence === null) || repeating.length === 0
                    ? ''
                    : 'hidden group-has-[.tl-commit:checked]:block'
                }`}
              >
                Already set aside for this (optional)
                <input name="opening" inputMode="decimal" placeholder="0" className={field} />
                <span className="mt-1 block text-xs font-normal text-[var(--color-ink-soft)]">
                  Money you already have toward it. Shared by cost across the parts that start
                  today, so the weekly amount is right from the first week.
                </span>
              </label>
              <button
                type="submit"
                className={`w-full rounded-xl px-4 py-3 font-medium ${
                  elapsed.length > 0
                    ? 'border border-[var(--color-line)] group-has-[.tl-commit:checked]:bg-transparent group-has-[.tl-commit:checked]:text-[var(--color-ink)] bg-[var(--color-accent)] text-[var(--color-on-fill)]'
                    : 'bg-[var(--color-accent)] text-[var(--color-on-fill)]'
                }`}
              >
                Start saving for this
              </button>
            </form>
          </>
        ) : plan && plan.parts.length > 0 ? (
          <div className="mt-4">
            <ProgressBar
              className="mt-4"
              totalCents={plan.totalCents}
              countedCents={plan.countedCents}
              tickCents={plan.tickCents}
              status={plan.status}
              shortByCents={plan.shortByCents}
              today={today}
              shortReasons={[...new Set(plan.parts.map((p) => p.accountId))].flatMap((id) => reasons.get(id) ?? [])}
            />
          </div>
        ) : null}
      </Card>

      {curve ? (
        <Card className="mb-4">
          <h2 className="mb-4 text-sm font-semibold">How the money builds up</h2>
          {/* The chart and the story that reads it, side by side on a wide screen. */}
          <div className="xl:grid xl:grid-cols-[minmax(0,3fr)_minmax(0,2fr)] xl:items-start xl:gap-x-8">
            <AccrualChart chart={curve} today={today} />
            {plan ? <PlanStory story={curve.story} today={today} /> : null}
          </div>
        </Card>
      ) : null}

      {closeOuts.length > 0 ? (
        <section className="mt-6">
          <h2 className="mb-4 text-sm font-semibold uppercase tracking-wide text-[var(--color-ink-soft)]">
            Did this get spent?
          </h2>
          {/* Two to a row on a wide screen, like the parts: one card never stretches its box across the page. */}
          <ul className="grid items-start gap-4 lg:grid-cols-2">
            {closeOuts.map((prompt) => (
              <li key={prompt.roundId}>
                <CloseOutCard
                  prompt={prompt}
                  today={today}
                  snoozeOn={snoozeOn}
                  latestSnooze={latestSnoozeDay(today)}
                  packageId={id}
                  cards={cards}
                  error={errorItem === roundKey(prompt.lineItemId, prompt.dueDate) ? snoozeError : null}
                />
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      <h2 className="mb-4 mt-6 text-sm font-semibold uppercase tracking-wide text-[var(--color-ink-soft)]">
        What it is made of
      </h2>

      {/* Two parts or more sit two to a row on a wide screen. */}
      <ul className={`grid items-start gap-4 ${live.length > 1 ? 'lg:grid-cols-2' : ''}`}>
        {live.map((item) => {
          // The part's own id is the round saving now (D53); its date is
          // that round's, past an older round still open.
          const part = partOf.get(item.lineItem.id) ?? null
          const dueDate = part?.lineItem.dueDate ?? item.lineItem.dueDate
          const open = roundsOfPart(item.lineItem.id)
          return (
          <li key={item.lineItem.id}>
            <Card>
              <div className="flex items-start justify-between gap-4">
                <div>
                  <h3 className="font-medium">{item.lineItem.label}</h3>
                  <p className="mt-0.5 text-xs text-[var(--color-ink-soft)]">
                    {accountName(item.lineItem.reserveAccountId)}
                    {' · '}
                    {item.lineItem.recurrence === null ? (
                      <When date={dueDate} today={today} as="due" />
                    ) : (
                      <>
                        {describeRecurrence(item.lineItem.recurrence).toLowerCase()}, next{' '}
                        <When date={dueDate} today={today} as="due" />
                      </>
                    )}
                  </p>
                </div>
                {/* All of it there and waiting is not a warning (D38): the bar says Ready to spend. */}
                {(part ? part.datePassed : item.isOverdue) ? (
                  <Pill tone="behind">Date has passed</Pill>
                ) : null}
              </div>

              <p className="mt-2 text-sm">
                {item.lineItem.quantity} × <Money cents={item.lineItem.unitAmountCents} /> ={' '}
                <strong>
                  <Money cents={item.totalCents} />
                </strong>
              </p>

              {part ? (
                <>
                  {/*
                    Where this part's steady line runs from (D33, D35), when
                    that is not the day the heading shows. The date and the
                    reason are the domain's.
                  */}
                  {part.savingSince.date !== savingSinceDate ? (
                    <p className="mt-1 text-xs text-[var(--color-ink-soft)]">
                      Saving since {humanDate(part.savingSince.date)} —{' '}
                      {steadySinceWords(part.savingSince.reason)}.
                    </p>
                  ) : null}
                  <ProgressBar
                    className="mt-4"
                    totalCents={part.totalCents}
                    countedCents={part.countedCents}
                    tickCents={part.tickCents}
                    status={part.status}
                    shortByCents={part.shortByCents}
                    today={today}
                    dueDate={part.lineItem.dueDate}
                    shortReasons={reasons.get(part.accountId) ? [reasons.get(part.accountId)!] : []}
                  />
                  {part.round.spentCents > 0 ? (
                    <p className="mt-2 text-xs text-[var(--color-ink-soft)]">
                      <Money cents={part.round.spentCents} /> of <Money cents={part.round.fullCents} /> already
                      spent, so <Money cents={part.totalCents} /> is still needed.
                    </p>
                  ) : null}
                  {part.round.countedSpentCents > 0 ? (
                    <form action={saveRoundBackUpAction} className="mt-2">
                      <input type="hidden" name="line_item_id" value={item.lineItem.id} />
                      <input type="hidden" name="round_due" value={part.round.dueDate} />
                      <input type="hidden" name="package_id" value={view.package.id} />
                      <button
                        type="submit"
                        title="What was spent stays spent; the account saves it again."
                        className="rounded-lg border border-[var(--color-line)] px-3 py-1.5 text-xs font-medium"
                      >
                        Save back up to <Money cents={part.round.fullCents} />
                      </button>
                    </form>
                  ) : null}
                </>
              ) : null}

              {/*
                Money can go out against a round any time, a bit at a time
                (D53 (2)). With more than one round of the part open, the
                form asks which, the oldest first; "Finish" closes the chosen
                round now, and what it still held stays in the account.
              */}
              {open.length > 0 && item.lineItem.feeDebtId ? (
                <details className="mt-4 border-t border-[var(--color-line)] pt-3">
                  <summary className="cursor-pointer text-sm font-medium text-[var(--color-accent)]">
                    It has been charged
                  </summary>
                  <form action={recordAnnualFeeAction} className="mt-4 space-y-2">
                    <input type="hidden" name="line_item_id" value={item.lineItem.id} />
                    <input type="hidden" name="package_id" value={view.package.id} />
                    <input type="hidden" name="round_due" value={open[0]!.round.dueDate} />
                    <label className="block text-sm font-medium">
                      How much was charged
                      <input
                        name="actual_amount"
                        inputMode="decimal"
                        defaultValue={plain(open[0]!.totalCents)}
                        className={field}
                      />
                    </label>
                    <p className="text-xs text-[var(--color-ink-soft)]">
                      For the fee due {humanDate(open[0]!.round.dueDate)}. It goes on {item.lineItem.label}, and This
                      week asks you to move the money and pay the card. Saving for the next one starts at once.
                    </p>
                    <button
                      type="submit"
                      className="min-h-11 rounded-xl bg-[var(--color-accent)] px-4 text-sm font-medium text-[var(--color-on-fill)]"
                    >
                      It was charged
                    </button>
                  </form>
                </details>
              ) : open.length > 0 ? (
                <details className="mt-4 border-t border-[var(--color-line)] pt-3">
                  <summary className="cursor-pointer text-sm font-medium text-[var(--color-accent)]">
                    Money went out for this
                  </summary>
                  <form action={recordSpendAction} className="mt-4 space-y-2">
                    <input type="hidden" name="line_item_id" value={item.lineItem.id} />
                    <input type="hidden" name="package_id" value={view.package.id} />
                    {open.length > 1 ? (
                      <label className="block text-sm font-medium">
                        Which one
                        <select name="round_due" defaultValue={open[0]!.round.dueDate} className={field}>
                          {open.map((r) => (
                            <option key={r.round.dueDate} value={r.round.dueDate}>
                              {r.lineItem.label}, {formatCents(r.totalCents)} still held
                            </option>
                          ))}
                        </select>
                      </label>
                    ) : (
                      <input type="hidden" name="round_due" value={open[0]!.round.dueDate} />
                    )}
                    <label className="block text-sm font-medium">
                      How much went out
                      <input name="actual_amount" inputMode="decimal" placeholder="0.00" required className={field} />
                    </label>
                    {cards.length > 0 ? (
                      <div className="text-sm">
                        <input
                          id={`on-card-${item.lineItem.id}`}
                          type="checkbox"
                          name="on_card"
                          value="yes"
                          className="peer mr-2 align-middle"
                        />
                        <label htmlFor={`on-card-${item.lineItem.id}`} className="align-middle font-medium">
                          It went on a card
                        </label>
                        <label className="mt-2 hidden font-medium peer-checked:block">
                          Which one
                          <select name="debt_id" defaultValue="" className={field}>
                            <option value="">Pick the card</option>
                            {cards.map((d) => (
                              <option key={d.id} value={d.id}>
                                {d.name}
                              </option>
                            ))}
                          </select>
                          <span className="mt-1 block text-xs font-normal text-[var(--color-ink-soft)]">
                            This week will ask you to move it into the account you pay bills from and to make an ad hoc
                            payment to the card: two to-dos, one move per account and one payment per card however
                            many charges.
                          </span>
                        </label>
                      </div>
                    ) : null}
                    <p className="text-xs text-[var(--color-ink-soft)]">
                      It comes off what this account holds and off what is still needed. Once what went out
                      reaches the total it is finished; more than that comes out of what the account holds for
                      other plans.
                    </p>
                    <div className="flex flex-wrap gap-2">
                      <button
                        type="submit"
                        className="rounded-xl bg-[var(--color-accent)] px-4 py-2 text-sm font-medium text-[var(--color-on-fill)]"
                      >
                        Record spend
                      </button>
                      <button
                        type="submit"
                        formAction={finishRoundAction}
                        formNoValidate
                        title="Nothing more is going out for it; what it still holds stays in the account for your other plans."
                        className="rounded-xl border border-[var(--color-line)] px-4 py-2 text-sm font-medium"
                      >
                        Finish it
                      </button>
                    </div>
                  </form>
                </details>
              ) : null}

              {!isDone && item.lineItem.feeDebtId ? (
                <details className="mt-4 border-t border-[var(--color-line)] pt-3">
                  <summary className="cursor-pointer text-sm font-medium text-[var(--color-accent)]">
                    Change this part
                  </summary>
                  <p className="mt-4 text-sm">
                    The amount and date are the card&apos;s.{' '}
                    <Link
                      href={`/debts/${item.lineItem.feeDebtId}?edit=1#annual-fee`}
                      className="text-[var(--color-accent)] underline underline-offset-4"
                    >
                      Change the fee on {item.lineItem.label}
                    </Link>
                  </p>
                  <form action={updateAnnualFeePartAction} className="mt-4 space-y-4">
                    <input type="hidden" name="line_item_id" value={item.lineItem.id} />
                    <input type="hidden" name="package_id" value={view.package.id} />
                    <div className="rounded-lg bg-[var(--color-surface)] p-2">
                      <SavingSinceFields
                        lineItemId={item.lineItem.id}
                        lastOccurrence={previousOccurrence(item.lineItem.dueDate, item.lineItem.recurrence)!}
                        planStarted={planStarted}
                        today={today}
                        current={item.lineItem.timelineStart}
                        currentDate={item.lineItem.timelineStartDate}
                        planStartedLabel="The day the plan started"
                      />
                    </div>
                    <label className="block text-sm font-medium">
                      Save it in
                      <select name="reserve_account" defaultValue={item.lineItem.reserveAccountId} className={field}>
                        {accountOptions}
                      </select>
                    </label>
                    <button
                      type="submit"
                      className="w-full rounded-xl bg-[var(--color-accent)] px-4 py-2 text-sm font-medium text-[var(--color-on-fill)]"
                    >
                      Save this part
                    </button>
                  </form>
                </details>
              ) : !isDone ? (
                <details className="mt-4 border-t border-[var(--color-line)] pt-3">
                  <summary className="cursor-pointer text-sm font-medium text-[var(--color-accent)]">
                    Change this part
                  </summary>
                  <form action={updateLineItemAction} className="mt-4 space-y-4">
                    <input type="hidden" name="line_item_id" value={item.lineItem.id} />
                    <input type="hidden" name="package_id" value={view.package.id} />
                    <label className="block text-sm font-medium">
                      What is it?
                      <input name="label" defaultValue={item.lineItem.label} required className={field} />
                    </label>
                    <div className="grid grid-cols-2 gap-4">
                      <label className="block text-sm font-medium">
                        Cost of one
                        <input
                          name="unit_amount"
                          inputMode="decimal"
                          defaultValue={plain(item.lineItem.unitAmountCents)}
                          className={field}
                        />
                      </label>
                      <label className="block text-sm font-medium">
                        How many
                        <input
                          name="quantity"
                          type="number"
                          min={1}
                          defaultValue={item.lineItem.quantity}
                          className={field}
                        />
                      </label>
                    </div>
                    <div className="grid grid-cols-2 gap-4">
                      <label className="block text-sm font-medium">
                        Needed by
                        <input
                          name="due_date"
                          type="date"
                          defaultValue={item.lineItem.dueDate}
                          className={field}
                        />
                      </label>
                      <RecurrenceFields defaultValue={item.lineItem.recurrence} />
                    </div>
                    {item.lineItem.recurrence !== null ? (
                      <div className="rounded-lg bg-[var(--color-surface)] p-2">
                        <input type="hidden" name="timeline_shown" value="1" />
                        <SavingSinceFields
                          lineItemId={item.lineItem.id}
                          lastOccurrence={previousOccurrence(item.lineItem.dueDate, item.lineItem.recurrence)!}
                          planStarted={planStarted}
                          today={today}
                          current={item.lineItem.timelineStart}
                          currentDate={item.lineItem.timelineStartDate}
                          planStartedLabel={isDraft ? 'Today, when the plan starts' : 'The day the plan started'}
                        />
                      </div>
                    ) : null}
                    <label className="block text-sm font-medium">
                      Save it in
                      <select
                        name="reserve_account"
                        defaultValue={item.lineItem.reserveAccountId}
                        className={field}
                      >
                        {accountOptions}
                      </select>
                    </label>
                    <button
                      type="submit"
                      className="w-full rounded-xl bg-[var(--color-accent)] px-4 py-2 text-sm font-medium text-[var(--color-on-fill)]"
                    >
                      Save this part
                    </button>
                  </form>
                  <form action={retireLineItemAction} className="mt-2">
                    <input type="hidden" name="line_item_id" value={item.lineItem.id} />
                    <input type="hidden" name="package_id" value={view.package.id} />
                    <button
                      type="submit"
                      className="w-full rounded-xl border border-[var(--color-line)] px-4 py-2 text-sm text-[var(--color-ink-soft)]"
                    >
                      Take this part out of the plan
                    </button>
                  </form>
                </details>
              ) : null}

            </Card>
          </li>
          )
        })}
      </ul>

      {history.length > 0 ? (
        <section className="mt-6">
          <h2 className="mb-4 text-sm font-semibold uppercase tracking-wide text-[var(--color-ink-soft)]">
            What went out
          </h2>
          <Card>
            <ul className="divide-y divide-[var(--color-line)] text-sm">
              {history.map((entry) => (
                <li key={entry.eventId} className="flex items-center justify-between gap-4 py-2">
                  <div className={entry.undone ? 'text-[var(--color-ink-soft)] line-through' : ''}>
                    <p>
                      {entry.kind === 'spend' ? (
                        <>
                          <Money cents={entry.amountCents} /> spent
                        </>
                      ) : entry.kind === 'finish' ? (
                        'Finished'
                      ) : (
                        'Saved back up'
                      )}{' '}
                      · {entry.label}
                      {entry.recurrence ? ` (${roundSuffix(entry.roundDue, entry.recurrence, today)})` : ''}
                      {entry.debtId ? ` · on ${debtName.get(entry.debtId) ?? 'a card since removed'}` : ''}
                    </p>
                    <p className="text-xs text-[var(--color-ink-soft)]">{humanDate(entry.on)}</p>
                  </div>
                  {entry.undone ? (
                    <span className="shrink-0 text-xs text-[var(--color-ink-soft)]">Taken back</span>
                  ) : entry.settled ? (
                    <span className="shrink-0 text-xs text-[var(--color-ink-soft)]">Moved to pay the card</span>
                  ) : !isDone ? (
                    <form action={undoRoundEventAction}>
                      <input type="hidden" name="event_id" value={entry.eventId} />
                      <input type="hidden" name="package_id" value={view.package.id} />
                      <button
                        type="submit"
                        className="shrink-0 rounded-lg px-3 py-1.5 text-sm text-[var(--color-ink-soft)] underline"
                      >
                        Undo
                      </button>
                    </form>
                  ) : null}
                </li>
              ))}
            </ul>
          </Card>
        </section>
      ) : null}

      {!isDone && isFeePlan ? (
        <p className="mt-4 text-sm text-[var(--color-ink-soft)]">
          Another card with a fee?{' '}
          <Link href="/debts" className="text-[var(--color-accent)] underline underline-offset-4">
            Add it on the card, under Debts
          </Link>
          , and it joins this plan.
        </p>
      ) : !isDone ? (
        <Card className="mt-4 xl:max-w-3xl">
          <details>
            <summary className="cursor-pointer text-sm font-medium text-[var(--color-accent)]">
              Add another part
            </summary>
            <form action={addLineItemAction} className="mt-4 space-y-4">
              <input type="hidden" name="package_id" value={view.package.id} />
              <label className="block text-sm font-medium">
                What is it?
                <input name="label" required placeholder="Hotel" className={field} />
              </label>
              <div className="grid grid-cols-2 gap-4">
                <label className="block text-sm font-medium">
                  Cost of one
                  <input name="unit_amount" inputMode="decimal" placeholder="600" className={field} />
                </label>
                <label className="block text-sm font-medium">
                  How many
                  <input name="quantity" type="number" min={1} defaultValue={1} className={field} />
                </label>
              </div>
              <div className="grid grid-cols-2 gap-4">
                <label className="block text-sm font-medium">
                  Needed by
                  <input name="due_date" type="date" className={field} />
                </label>
                <RecurrenceFields />
              </div>
              <label className="block text-sm font-medium">
                Save it in
                <select name="reserve_account" defaultValue={defaultAccount} className={field}>
                  {accountOptions}
                </select>
              </label>
              {!isDraft ? (
                <p className="text-xs text-[var(--color-ink-soft)]">
                  A one-off starts being set aside from today. A part that comes round again
                  counts from the last time it did, and should already hold its share.
                </p>
              ) : null}
              <button
                type="submit"
                className="w-full rounded-xl border border-[var(--color-line)] px-4 py-2 text-sm font-medium"
              >
                Add it
              </button>
            </form>
          </details>
        </Card>
      ) : null}

      {retired.length > 0 ? (
        <p className="mt-4 text-xs text-[var(--color-ink-soft)]">
          No longer part of this plan: {retired.map((i) => i.lineItem.label).join(', ')}.
        </p>
      ) : null}

      {isDone ? (
        <>
          <h2 className="mb-4 mt-8 text-sm font-semibold uppercase tracking-wide text-[var(--color-ink-soft)]">
            The plan itself
          </h2>
          <Card>
            <DeletePlan packageId={view.package.id} name={view.package.name} action={deletePackageAction} />
          </Card>
        </>
      ) : (
        <>
          <h2 className="mb-4 mt-8 text-sm font-semibold uppercase tracking-wide text-[var(--color-ink-soft)]">
            The plan itself
          </h2>
          <Card>
            {/* Renaming lives beside the name at the top, where the name is. */}
            <div>
              {confirm === 'stop' ? (
                <div className="rounded-xl bg-[var(--color-behind-soft)] p-3">
                  <p className="text-sm font-medium text-[var(--color-behind)]">
                    Stop saving for {view.package.name}?
                  </p>
                  <p className="mt-1 text-xs text-[var(--color-ink-soft)]">
                    Nothing is deleted and no money moves. Whatever is already in the account
                    shows up as extra at your next check-in, where you can decide what to do
                    with it.
                    {isFeePlan ? ' Your cards stop showing an annual fee until you add one again.' : ''}
                  </p>
                  <div className="mt-4 grid grid-cols-2 gap-2">
                    <form action={retirePackageAction}>
                      <input type="hidden" name="package_id" value={view.package.id} />
                      <button
                        type="submit"
                        className="w-full rounded-lg bg-[var(--color-behind)] px-3 py-2 text-sm font-medium text-[var(--color-on-fill)]"
                      >
                        Yes, stop it
                      </button>
                    </form>
                    <Link
                      href={`/packages/${view.package.id}`}
                      className="flex items-center justify-center rounded-lg border border-[var(--color-line)] px-3 py-2 text-sm font-medium"
                    >
                      Keep it
                    </Link>
                  </div>
                </div>
              ) : (
                <Link
                  href={`/packages/${view.package.id}?confirm=stop`}
                  className="block text-center text-sm text-[var(--color-ink-soft)] underline"
                >
                  {isDraft ? 'Throw this draft away' : 'Stop saving for this'}
                </Link>
              )}
            </div>
          </Card>
        </>
      )}

      <p className="mt-6 text-center text-sm">
        <Link href="/packages" className="text-[var(--color-accent)] underline">
          Back to plans
        </Link>
      </p>
    </div>
  )
}
