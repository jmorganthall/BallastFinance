/**
 * The ledger: the household's recorded events, put in order once, so every
 * figure is derived from the same facts read the same way.
 *
 * This is the middle layer between what is stored and what is shown. The
 * engine reads the events as they are (no arithmetic, no filtering beyond
 * the household) and hands them here; the position, the debt statuses, the
 * rounds and the histories all read what this returns, and nothing reads the
 * events another way. The questions of order and of what counts are
 * answered here and only here:
 *
 * - **Order** is the order recorded: `recorded_at`, then the event's id, the
 *   tie-break the database used before. Two events written in one
 *   transaction share a `recorded_at`, so an instruction's confirmation can
 *   sort before its issue; every lookup by instruction is made over the
 *   whole log, never "issued so far".
 * - **A count** of an account includes everything recorded before it: the
 *   moves and spends since a count are the ones recorded after the latest.
 * - **"Done" counts once.** An instruction's first confirmation is the one;
 *   a second (a double tap, or a press recorded before the engine refused
 *   them) is ignored everywhere -- account money, debt payments, history.
 * - **Taken back** (`event_undone`) means gone: a spend, a finish or a save
 *   back up that was undone is in no figure, only in the round log. A Done
 *   that was undone (D62: the undo names its `instruction_id`) is as if it
 *   had never been recorded: its issue, confirmations and end are dropped
 *   before anything else reads the log, so it is no figure and no open ask.
 * - **A spend belongs to the account it came out of**: the account recorded
 *   on the spend, never the one its part happens to be in now. A spend
 *   recorded before spends carried their account is in the account its
 *   part was in when it was recorded, read from the part's own moves
 *   (`partAccountHistory`).
 * - **A debt payment** counts toward the balance only when it was recorded
 *   after the balance was last stated, compared to the microsecond (the
 *   engine passes both as exact microsecond counts, so nothing is rounded).
 * - **Paid on credit** (`src/domain/credit.ts`): a spend that names a card
 *   is a charge. It comes off the account like any spend; a count of the
 *   account while the charge's money is still in it (not yet moved to the
 *   bills account, or moved there and not yet paid to the card) leaves it
 *   counted as spent, because the money is still in the count and is
 *   already promised to the card.
 *
 * Pure: no database, no clock. `today` is not needed; nothing here depends
 * on it.
 */

import type { CloseOutSnooze } from './closeout'
import { creditMovedPayload, creditPaidPayload, type CreditCharge } from './credit'
import type { CivilDate } from './dates'
import type { DebtHistoryEntry, DebtPaymentMade } from './debt'
import type { DebtBalanceStep } from './debt-over-time'
import { debtTermsChanged } from './debt'
import { compareDates } from './dates'
import {
  doneMoveOf,
  type ConfirmedInstruction,
  type EndedInstruction,
  type InstructionPurpose,
  type InstructionType,
  type IssuedInstruction,
} from './instructions'
import type { Cents } from './money'
import type { AccountMovement, ConfirmedTransfer } from './position'
import type { RoundEvent } from './rounds'
import type { Id, LineItemCycle } from './types'

/** One row of the event log, as stored. */
export interface RecordedEvent {
  id: Id
  kind: string
  /** The day it happened (`occurred_at`). */
  on: CivilDate
  /**
   * When it was recorded, as whole microseconds since the epoch in decimal:
   * exact, so two events a microsecond apart never compare equal.
   */
  recordedAtMicros: string
  payload: Record<string, unknown>
}

/** What the ledger needs besides the events: where each part is, and when each debt's balance was stated. */
export interface LedgerFacts {
  /** In any order: the ledger puts them in the order recorded. */
  events: readonly RecordedEvent[]
  lineItems: readonly { id: Id; reserveAccountId: Id }[]
  debts: readonly {
    id: Id
    balanceRecordedAtMicros: string
    /** The stated balance on the row, and the day it was true; for a debt's opening (see `debtPayments`). */
    statedBalanceCents?: Cents
    balanceAsOf?: CivilDate
    /** The day it was entered in Ballast. */
    enteredOn?: CivilDate
  }[]
}

/** A round event with whether it was taken back, for the plan's "What went out". */
export interface RoundLogEntry extends RoundEvent {
  undone: boolean
  /** The card a spend went on (paid on credit); absent for money paid straight from the account. */
  debtId?: Id
}

export interface Ledger {
  /** Every instruction issued, oldest first. */
  issued: IssuedInstruction[]
  /** One confirmation per instruction, the first, oldest first. */
  confirmed: ConfirmedInstruction[]
  ended: EndedInstruction[]
  /** Commit openings, adds, rolls and counted openings, oldest first. */
  cycleStarts: LineItemCycle[]
  /** Spends, finishes and saves back up still standing, oldest first. */
  roundEvents: RoundEvent[]
  /** The ids of every event taken back. */
  undone: ReadonlySet<Id>
  /** Every round event, undone ones included, oldest first. */
  roundLog: RoundLogEntry[]
  /** Snoozes of "did this get spent?", oldest first. */
  snoozes: CloseOutSnooze[]
  /** Each account's latest count. */
  counts: { accountId: Id; amountCents: Cents; on: CivilDate }[]
  /** Per account, every count, in the order recorded (the balance history reads it). */
  countHistory: Map<Id, { amountCents: Cents; on: CivilDate }[]>
  /** Every confirmed "set the transfer", oldest first. */
  transfers: ConfirmedTransfer[]
  /** Moves marked done since each account's latest count, one entry per move, signed. */
  movesSinceCount: AccountMovement[]
  /** Spends since each account's latest count, summed per account, positive. */
  spendsSinceCount: AccountMovement[]
  /** Per debt, the payments recorded after its balance was last stated. */
  debtPaymentsSinceStated: Map<Id, DebtPaymentMade[]>
  /** Per debt, what its page lists: balances stated, payments, changes of terms. */
  debtHistory: Map<Id, DebtHistoryEntry[]>
  /** Every charge from a plan onto a card still standing (not taken back), oldest first. */
  creditCharges: CreditCharge[]
  /**
   * Per debt, its charges from plans and the payments for them recorded
   * after its balance was last stated (those before are in the statement).
   */
  creditSinceStated: Map<Id, { chargedCents: Cents; paidCents: Cents }>
  /**
   * Per debt, everything recorded that moves its balance, in the order
   * recorded, with when (`debtOverTime` reads a balance on any day from it).
   */
  debtBalanceSteps: Map<Id, DebtBalanceStep[]>
}

const ROUND_KINDS = { spend_recorded: 'spend', round_finished: 'finish', round_saved_back_up: 'save_back_up' } as const

const INSTRUCTION_KINDS = new Set(['instruction_issued', 'instruction_confirmed', 'instruction_ended'])

/** The log with every event of an instruction whose Done was undone left out (D62). */
function withoutTakenBackInstructions(log: RecordedEvent[]): RecordedEvent[] {
  const takenBack = new Set<Id>()
  for (const row of log) {
    if (row.kind === 'event_undone' && typeof row.payload.instruction_id === 'string') {
      takenBack.add(row.payload.instruction_id as Id)
    }
  }
  if (takenBack.size === 0) return log
  return log.filter((row) => !(INSTRUCTION_KINDS.has(row.kind) && takenBack.has(row.payload.instruction_id as Id)))
}

/** Recorded order: when recorded, then the id. */
function byRecorded(a: RecordedEvent, b: RecordedEvent): number {
  const at = BigInt(a.recordedAtMicros) - BigInt(b.recordedAtMicros)
  if (at !== 0n) return at < 0n ? -1 : 1
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0
}

export function ledgerOf(facts: LedgerFacts): Ledger {
  const log = withoutTakenBackInstructions([...facts.events].sort(byRecorded))
  const accountOfItem = new Map(facts.lineItems.map((li) => [li.id, li.reserveAccountId]))

  // ---- instructions, over the whole log first (see "Order" above)
  const issued: IssuedInstruction[] = []
  const confirmedById = new Map<Id, ConfirmedInstruction>()
  const confirmedOnce: ConfirmedInstruction[] = []
  const ended: EndedInstruction[] = []
  const undone = new Set<Id>()
  for (const row of log) {
    const p = row.payload
    if (row.kind === 'instruction_issued') issued.push(issuedOf(row))
    else if (row.kind === 'instruction_confirmed') {
      const id = p.instruction_id as Id
      if (confirmedById.has(id)) continue
      const confirmation: ConfirmedInstruction = {
        instructionId: id,
        confirmedOn: row.on,
        actualAmountCents: (p.actual_amount_cents as Cents | null) ?? undefined,
      }
      confirmedById.set(id, confirmation)
      confirmedOnce.push(confirmation)
    } else if (row.kind === 'instruction_ended') {
      ended.push({ instructionId: p.instruction_id as Id, endedOn: row.on })
    } else if (row.kind === 'event_undone') undone.add(p.event_id as Id)
  }
  const issuedById = new Map(issued.map((i) => [i.instructionId, i]))
  /** The event that first confirmed each instruction: only that one counts. */
  const firstConfirmation = new Map<Id, Id>()
  for (const row of log) {
    if (row.kind !== 'instruction_confirmed') continue
    const id = row.payload.instruction_id as Id
    if (!firstConfirmation.has(id)) firstConfirmation.set(id, row.id)
  }

  // ---- one pass in recorded order for everything else
  const cycleStarts: LineItemCycle[] = []
  const roundEvents: RoundEvent[] = []
  const roundLog: RoundLogEntry[] = []
  const snoozes: CloseOutSnooze[] = []
  const counts = new Map<Id, { amountCents: Cents; on: CivilDate }>()
  const countHistory = new Map<Id, { amountCents: Cents; on: CivilDate }[]>()
  const moves = new Map<Id, Cents[]>()
  const spends = new Map<Id, Cents>()
  const transfers: ConfirmedTransfer[] = []
  const addSpend = (accountId: Id | undefined, cents: Cents) => {
    if (accountId) spends.set(accountId, (spends.get(accountId) ?? 0) + cents)
  }
  const charges = new Map<Id, CreditCharge>()
  // Each credit payment, for its card's history.
  const creditPaidHistory = new Map<Id, DebtHistoryEntry[]>()
  const accountAt = partAccountHistory(log, accountOfItem)
  // The account the spend came out of: recorded on it, or -- for one recorded
  // before spends carried it -- the account its part was in when it was
  // recorded, read from the part's own moves.
  const spendAccount = (p: Record<string, unknown>, row: RecordedEvent) =>
    (p.reserve_account_id as Id | undefined) ?? accountAt(p.line_item_id as Id, row)

  for (const row of log) {
    const p = row.payload
    switch (row.kind) {
      case 'package_committed':
        for (const o of (p.openings as { line_item_id: Id; amount_cents: Cents }[] | undefined) ?? []) {
          if (o.amount_cents > 0) {
            cycleStarts.push({
              lineItemId: o.line_item_id,
              startDate: row.on,
              openingCents: o.amount_cents,
              recordedOrder: cycleStarts.length,
              origin: 'commit',
            })
          }
        }
        break
      case 'line_item_added':
        cycleStarts.push({
          lineItemId: p.line_item_id as Id,
          startDate: row.on,
          openingCents: 0,
          recordedOrder: cycleStarts.length,
          origin: 'added',
        })
        break
      case 'opening_recorded':
        cycleStarts.push({
          lineItemId: p.line_item_id as Id,
          startDate: row.on,
          openingCents: p.opening_cents as Cents,
          recordedOrder: cycleStarts.length,
          origin: 'counted',
        })
        break
      case 'balance_confirmed': {
        const accountId = p.reserve_account_id as Id
        counts.set(accountId, { amountCents: p.amount_cents as Cents, on: row.on })
        countHistory.set(accountId, [
          ...(countHistory.get(accountId) ?? []),
          { amountCents: p.amount_cents as Cents, on: row.on },
        ])
        // A count includes everything recorded before it.
        moves.delete(accountId)
        spends.delete(accountId)
        // ... except money in it already promised to a card (see "Paid on credit").
        const stillIn = creditStillIn(charges, accountId)
        if (stillIn > 0) addSpend(accountId, stillIn)
        break
      }
      // A spend from before D53, rolling a repeating part on.
      case 'spend_confirmed':
        addSpend(spendAccount(p, row), p.actual_amount_cents as Cents)
        if (p.rolled_to) {
          cycleStarts.push({
            lineItemId: p.line_item_id as Id,
            startDate: row.on,
            openingCents: 0,
            recordedOrder: cycleStarts.length,
            origin: 'rolled',
          })
        }
        break
      case 'spend_recorded':
      case 'round_finished':
      case 'round_saved_back_up': {
        const entry: RoundLogEntry = {
          eventId: row.id,
          kind: ROUND_KINDS[row.kind],
          lineItemId: p.line_item_id as Id,
          roundDue: p.round_due as CivilDate,
          amountCents: (p.amount_cents as Cents | undefined) ?? 0,
          on: row.on,
          undone: undone.has(row.id),
        }
        const debtId = row.kind === 'spend_recorded' && typeof p.debt_id === 'string' ? p.debt_id : undefined
        if (debtId) entry.debtId = debtId
        roundLog.push(entry)
        if (entry.undone) break
        const { undone: _undone, debtId: _debtId, ...event } = entry
        roundEvents.push(event)
        if (row.kind === 'spend_recorded') {
          const accountId = spendAccount(p, row)
          addSpend(accountId, entry.amountCents)
          if (debtId && entry.amountCents > 0) {
            charges.set(row.id, {
              chargeId: row.id,
              lineItemId: entry.lineItemId,
              roundDue: entry.roundDue,
              accountId,
              debtId,
              amountCents: entry.amountCents,
              on: row.on,
              recordedAtMicros: row.recordedAtMicros,
              moved: null,
              paidOn: null,
              paidAtMicros: null,
            })
          }
        }
        break
      }
      case 'credit_moved': {
        if (undone.has(row.id)) break
        const parsed = creditMovedPayload.safeParse(p)
        if (!parsed.success) break
        for (const chargeId of parsed.data.charge_ids) {
          const charge = charges.get(chargeId)
          // A move done after the card was paid still counts: the two are
          // separate to-dos and either can be done first.
          if (charge && charge.moved === null) {
            charge.moved = { on: row.on, toAccountId: parsed.data.to_reserve_account_id }
          }
        }
        break
      }
      case 'credit_paid': {
        if (undone.has(row.id)) break
        const parsed = creditPaidPayload.safeParse(p)
        if (!parsed.success) break
        let paidCents = 0
        for (const chargeId of parsed.data.charge_ids) {
          const charge = charges.get(chargeId)
          if (charge && charge.paidOn === null) {
            charge.paidOn = row.on
            charge.paidAtMicros = row.recordedAtMicros
            paidCents += charge.amountCents
          }
        }
        if (paidCents > 0) {
          creditPaidHistory.set(parsed.data.debt_id, [
            ...(creditPaidHistory.get(parsed.data.debt_id) ?? []),
            { on: row.on, kind: 'paid_from_plans', amountCents: paidCents },
          ])
        }
        break
      }
      case 'close_out_snoozed':
        snoozes.push({
          lineItemId: p.line_item_id as Id,
          dueDate: p.due_date as CivilDate,
          until: p.until as CivilDate,
        })
        break
      case 'instruction_confirmed': {
        if (firstConfirmation.get(p.instruction_id as Id) !== row.id) break
        const instruction = issuedById.get(p.instruction_id as Id)
        const confirmation = confirmedById.get(p.instruction_id as Id)
        if (!instruction || !confirmation) break
        if (instruction.type === 'set_weekly_transfer') {
          transfers.push({
            accountId: instruction.targetId,
            perWeekCents: confirmation.actualAmountCents ?? instruction.amountCents,
            confirmedOn: row.on,
          })
          break
        }
        // One entry per move, so the position can say what went in and what
        // went out, not only the net.
        const move = doneMoveOf(instruction, confirmation)
        if (move) moves.set(instruction.targetId, [...(moves.get(instruction.targetId) ?? []), move.amountCents])
        break
      }
      default:
        break
    }
  }

  const creditCharges = [...charges.values()]
  // Each charge, then each payment for them; merged with the rest by day.
  const creditHistory = new Map<Id, DebtHistoryEntry[]>()
  for (const c of creditCharges) {
    creditHistory.set(c.debtId, [
      ...(creditHistory.get(c.debtId) ?? []),
      { on: c.on, kind: 'charged_from_plan', amountCents: c.amountCents },
    ])
  }
  for (const [debtId, paid] of creditPaidHistory) {
    creditHistory.set(debtId, [...(creditHistory.get(debtId) ?? []), ...paid])
  }
  const { sinceStated, history } = debtPayments(log, facts.debts, issuedById, firstConfirmation, creditHistory)

  return {
    issued,
    confirmed: confirmedOnce,
    ended,
    cycleStarts,
    roundEvents,
    undone,
    roundLog,
    snoozes,
    counts: [...counts].map(([accountId, c]) => ({ accountId, ...c })),
    countHistory,
    transfers,
    movesSinceCount: [...moves].flatMap(([accountId, list]) => list.map((amountCents) => ({ accountId, amountCents }))),
    spendsSinceCount: [...spends].map(([accountId, amountCents]) => ({ accountId, amountCents })),
    debtPaymentsSinceStated: sinceStated,
    debtHistory: history,
    creditCharges,
    creditSinceStated: creditSinceStatedOf(creditCharges, facts.debts),
    debtBalanceSteps: debtBalanceStepsOf(log, facts.debts, issuedById, firstConfirmation, creditCharges),
  }
}

/**
 * Per debt, each recorded thing that moves its balance, in the order recorded
 * (the same facts its balance today is worked from): each balance stated,
 * the zero a clearing payment writes included; each payment, on the form or
 * a to-do's first "Done"; each charge from a plan still standing and its
 * payment. The row's own stated balance is added when no event records it
 * (a debt entered or changed before every fact was logged), so the latest
 * statement is always there.
 */
function debtBalanceStepsOf(
  log: readonly RecordedEvent[],
  debts: LedgerFacts['debts'],
  issuedById: ReadonlyMap<Id, IssuedInstruction>,
  firstConfirmation: ReadonlyMap<Id, Id>,
  charges: readonly CreditCharge[],
): Map<Id, DebtBalanceStep[]> {
  const steps = new Map<Id, DebtBalanceStep[]>()
  const push = (id: Id, step: DebtBalanceStep) => steps.set(id, [...(steps.get(id) ?? []), step])
  for (const row of log) {
    const p = row.payload
    const at = row.recordedAtMicros
    if (row.kind === 'debt_added') {
      push(p.debt_id as Id, {
        on: (p.as_of as CivilDate | undefined) ?? row.on,
        at,
        kind: 'stated',
        amountCents: p.balance_cents as Cents,
      })
    } else if (row.kind === 'debt_balance_updated') {
      push(p.debt_id as Id, { on: row.on, at, kind: 'stated', amountCents: p.balance_cents as Cents })
    } else if (row.kind === 'payment_confirmed') {
      push(p.debt_id as Id, { on: row.on, at, kind: 'paid', amountCents: p.amount_cents as Cents })
    } else if (row.kind === 'instruction_confirmed') {
      const instructionId = p.instruction_id as Id
      if (firstConfirmation.get(instructionId) !== row.id) continue
      const instruction = issuedById.get(instructionId)
      if (instruction?.type !== 'debt_payment') continue
      push(instruction.targetId, {
        on: row.on,
        at,
        kind: 'paid',
        amountCents: (p.actual_amount_cents as Cents | null) ?? instruction.amountCents,
      })
    }
  }
  for (const c of charges) {
    push(c.debtId, { on: c.on, at: c.recordedAtMicros, kind: 'charged', amountCents: c.amountCents })
    if (c.paidOn !== null && c.paidAtMicros !== null) {
      push(c.debtId, { on: c.paidOn, at: c.paidAtMicros, kind: 'paid_charges', amountCents: c.amountCents })
    }
  }
  for (const d of debts) {
    if (d.statedBalanceCents === undefined || !d.balanceAsOf) continue
    const recorded = (steps.get(d.id) ?? []).some(
      (s) => s.kind === 'stated' && BigInt(s.at) >= BigInt(d.balanceRecordedAtMicros),
    )
    if (!recorded) {
      push(d.id, { on: d.balanceAsOf, at: d.balanceRecordedAtMicros, kind: 'stated', amountCents: d.statedBalanceCents })
    }
  }
  for (const [id, list] of steps) {
    steps.set(
      id,
      [...list].sort((a, b) => {
        const diff = BigInt(a.at) - BigInt(b.at)
        return diff === 0n ? 0 : diff < 0n ? -1 : 1
      }),
    )
  }
  return steps
}

/** Charges whose money is in an account now: not yet paid, and in it (never moved out, or moved into it). */
function creditStillIn(charges: ReadonlyMap<Id, CreditCharge>, accountId: Id): Cents {
  let total = 0
  for (const c of charges.values()) {
    if (c.paidOn !== null) continue
    const where = c.moved ? c.moved.toAccountId : c.accountId
    if (where === accountId) total += c.amountCents
  }
  return total
}

/** Per debt, the charges and their payments recorded after the balance was stated, compared to the microsecond. */
function creditSinceStatedOf(
  charges: readonly CreditCharge[],
  debts: LedgerFacts['debts'],
): Map<Id, { chargedCents: Cents; paidCents: Cents }> {
  const statedAt = new Map(debts.map((d) => [d.id, BigInt(d.balanceRecordedAtMicros)]))
  const out = new Map<Id, { chargedCents: Cents; paidCents: Cents }>()
  for (const c of charges) {
    const at = statedAt.get(c.debtId)
    if (at === undefined) continue
    const sums = out.get(c.debtId) ?? { chargedCents: 0, paidCents: 0 }
    if (BigInt(c.recordedAtMicros) > at) sums.chargedCents += c.amountCents
    if (c.paidAtMicros !== null && BigInt(c.paidAtMicros) > at) sums.paidCents += c.amountCents
    out.set(c.debtId, sums)
  }
  return out
}

/**
 * Which account a part was in at the moment an event was recorded. Every
 * move of a part between accounts is a `line_item_changed` with the account
 * before and after (since migration 0004), so: the account after its last
 * move recorded before the event; else the account before its first move
 * after it; else, never moved, the account it is in now -- or, for a part
 * since deleted with its plan, the one `package_deleted` recorded, or the
 * one `package_created` recorded.
 */
function partAccountHistory(
  log: readonly RecordedEvent[],
  accountOfItem: ReadonlyMap<Id, Id>,
): (lineItemId: Id, at: RecordedEvent) => Id | undefined {
  const moves = new Map<Id, { row: RecordedEvent; before: Id; after: Id }[]>()
  const lastKnown = new Map<Id, Id>()
  for (const row of log) {
    const p = row.payload
    if (row.kind === 'line_item_changed') {
      const before = (p.before as { reserveAccountId?: Id } | undefined)?.reserveAccountId
      const after = (p.after as { reserveAccountId?: Id } | undefined)?.reserveAccountId
      if (before && after) {
        const id = p.line_item_id as Id
        moves.set(id, [...(moves.get(id) ?? []), { row, before, after }])
      }
    } else if (row.kind === 'package_created' || row.kind === 'package_deleted') {
      for (const item of (p.line_items as { line_item_id: Id; reserve_account_id?: Id }[] | undefined) ?? []) {
        // A deletion says where it ended; a creation only where it began.
        if (item.reserve_account_id && (row.kind === 'package_deleted' || !lastKnown.has(item.line_item_id))) {
          lastKnown.set(item.line_item_id, item.reserve_account_id)
        }
      }
    }
  }
  return (lineItemId, at) => {
    const mine = moves.get(lineItemId) ?? []
    const before = mine.filter((m) => byRecorded(m.row, at) < 0)
    if (before.length > 0) return before[before.length - 1]!.after
    if (mine.length > 0) return mine[0]!.before
    return accountOfItem.get(lineItemId) ?? lastKnown.get(lineItemId)
  }
}

function issuedOf(row: RecordedEvent): IssuedInstruction {
  const p = row.payload as {
    instruction_id: Id
    type: InstructionType
    amount_cents: Cents
    target_id: Id
    target_label: string
    note?: string | null
    ends_on?: CivilDate | null
    purpose?: InstructionPurpose | null
    available_on?: CivilDate | null
  }
  return {
    instructionId: p.instruction_id,
    type: p.type,
    issuedOn: row.on,
    amountCents: p.amount_cents,
    targetId: p.target_id,
    targetLabel: p.target_label,
    note: p.note ?? undefined,
    endsOn: p.ends_on ?? undefined,
    purpose: p.purpose ?? undefined,
    availableOn: p.available_on ?? undefined,
  }
}

/**
 * Debt payments (D49 (1)-(3)): one from the payment form (the regular
 * payment) or "Done" on a "Pay $X toward" to-do (money on top), at the
 * amount the person said. The balance reads those recorded after it was
 * stated; the history reads all of them.
 */
function debtPayments(
  log: readonly RecordedEvent[],
  debts: LedgerFacts['debts'],
  issuedById: ReadonlyMap<Id, IssuedInstruction>,
  firstConfirmation: ReadonlyMap<Id, Id>,
  credit: ReadonlyMap<Id, DebtHistoryEntry[]>,
): { sinceStated: Map<Id, DebtPaymentMade[]>; history: Map<Id, DebtHistoryEntry[]> } {
  const statedAt = new Map(debts.map((d) => [d.id, BigInt(d.balanceRecordedAtMicros)]))
  // Debts whose entry is in the log, and those whose stated balance anything
  // has changed since they were entered (a statement, a payment of either kind).
  const added = new Set<Id>()
  const touched = new Set<Id>()
  const sinceStated = new Map<Id, DebtPaymentMade[]>()
  const own = new Map<Id, DebtHistoryEntry[]>()
  const todo = new Map<Id, DebtHistoryEntry[]>()
  const push = <T>(map: Map<Id, T[]>, id: Id, value: T) => map.set(id, [...(map.get(id) ?? []), value])
  const afterStated = (debtId: Id, row: RecordedEvent) => {
    const at = statedAt.get(debtId)
    return at !== undefined && BigInt(row.recordedAtMicros) > at
  }

  for (const row of log) {
    const p = row.payload
    // The balance stated when the debt was entered, and each one stated since.
    // The zero a clearing payment records is the payment's, already listed.
    if (row.kind === 'debt_added') added.add(p.debt_id as Id)
    if (row.kind === 'debt_balance_updated' || row.kind === 'payment_confirmed') touched.add(p.debt_id as Id)
    if (row.kind === 'instruction_confirmed') {
      const instruction = issuedById.get(p.instruction_id as Id)
      if (instruction?.type === 'debt_payment') touched.add(instruction.targetId)
    }
    if (row.kind === 'debt_added') {
      // Dated by the day the balance was true, which may be before it was typed.
      push(own, p.debt_id as Id, {
        on: (p.as_of as CivilDate | undefined) ?? row.on,
        kind: 'stated',
        amountCents: p.balance_cents as Cents,
      })
    } else if (row.kind === 'debt_balance_updated' && !p.cleared_by_payment) {
      push(own, p.debt_id as Id, { on: row.on, kind: 'stated', amountCents: p.balance_cents as Cents })
    } else if (row.kind === 'payment_confirmed') {
      const debtId = p.debt_id as Id
      push(own, debtId, { on: row.on, kind: 'paid', amountCents: p.amount_cents as Cents })
      if (afterStated(debtId, row)) {
        push(sinceStated, debtId, { on: row.on, amountCents: p.amount_cents as Cents, regular: true })
      }
    } else if (row.kind === 'debt_updated') {
      const changed = debtTermsChanged(
        (p.before as Record<string, unknown>) ?? {},
        (p.after as Record<string, unknown>) ?? {},
      )
      if (changed.length > 0) push(own, p.debt_id as Id, { on: row.on, kind: 'terms', changed })
    } else if (row.kind === 'instruction_confirmed') {
      const instructionId = p.instruction_id as Id
      if (firstConfirmation.get(instructionId) !== row.id) continue
      const instruction = issuedById.get(instructionId)
      if (instruction?.type !== 'debt_payment') continue
      const amountCents = (p.actual_amount_cents as Cents | null) ?? instruction.amountCents
      push(todo, instruction.targetId, { on: row.on, kind: 'paid_todo', amountCents })
      if (afterStated(instruction.targetId, row)) {
        push(sinceStated, instruction.targetId, { on: row.on, amountCents, regular: false })
      }
    }
  }

  // A debt entered before its creation was recorded opens with what can still
  // be known of it: untouched since, its row holds exactly the balance it was
  // entered with; changed since (restated, paid, or rewritten by migration
  // 0018 or a pre-Phase-4 payoff), that balance is gone, and it opens with
  // the day it was entered, never a guessed figure.
  const opening = new Map<Id, DebtHistoryEntry>()
  for (const d of debts) {
    if (added.has(d.id)) continue
    if (!touched.has(d.id) && d.statedBalanceCents !== undefined && d.balanceAsOf) {
      opening.set(d.id, { on: d.balanceAsOf, kind: 'stated', amountCents: d.statedBalanceCents })
    } else if (d.enteredOn) {
      opening.set(d.id, { on: d.enteredOn, kind: 'entered' })
    }
  }

  // A debt's own events, then its to-do payments, then its charges from
  // plans and their payments, merged by day; within a day, each list in the
  // order recorded.
  const history = new Map<Id, DebtHistoryEntry[]>()
  for (const id of new Set([...opening.keys(), ...own.keys(), ...todo.keys(), ...credit.keys()])) {
    const first = opening.get(id)
    const entries = [
      ...(first ? [first] : []),
      ...(own.get(id) ?? []),
      ...(todo.get(id) ?? []),
      ...(credit.get(id) ?? []),
    ]
    history.set(
      id,
      entries.sort((a, b) => compareDates(a.on, b.on)),
    )
  }
  return { sinceStated, history }
}
