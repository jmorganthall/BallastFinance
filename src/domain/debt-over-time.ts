/**
 * What is owed over time, three ways: every debt, every debt but the
 * mortgage, and consumer debt (every debt whose kind is "Credit card or
 * loan", `category: 'consumer'`: no mortgage, no car loan). Paying a card
 * off and charging it back up looks like progress on the day it is paid and
 * is none over a few months; these lines show which it was.
 *
 * Nothing new is stored. A debt's figure on a day is worked out from the log
 * the way its balance today is (D49 (2), paid on credit): the last balance a
 * person stated, less every payment recorded after it, plus what plans put
 * on the card after it, less what was paid for those. It reads only what was
 * recorded: a payment day's assumed payment (D49 (3)) is not taken off, so a
 * line moves once a payment or a new balance is in Ballast.
 *
 * - **A point** on every day any counted debt has something recorded, and
 *   today: each counted debt's figure that day, added up. A paid-off debt is
 *   its zero.
 * - **Only whole totals.** A line starts on the first day every debt it
 *   counts has a balance in Ballast (`completeFrom`), never guessed
 *   backwards: before that, debts were still being entered and the total
 *   would rise only because they joined it.
 * - **A range** (3, 6 or 12 months, or all) starts with the total as it stood
 *   on its first day, so the change over it is last less first.
 *
 * Pure: no clock, no database.
 */

import { addMonths, compareDates, type CivilDate } from './dates'
import type { DebtCategory } from './debt'
import type { Cents } from './money'
import type { Id } from './types'

/**
 * One recorded thing that moves a debt's balance, with when it was recorded
 * (`Ledger.debtBalanceSteps`). `stated` is a balance a person gave (or the
 * zero a clearing payment writes); `paid` a payment of either kind;
 * `charged` and `paid_charges` what plans put on the card and paid for it.
 */
export interface DebtBalanceStep {
  /** The day it was true or happened. */
  on: CivilDate
  /** When it was recorded, in exact microseconds (see `RecordedEvent`). */
  at: string
  kind: 'stated' | 'paid' | 'charged' | 'paid_charges'
  amountCents: Cents
}

const later = (a: string, b: string) => BigInt(a) > BigInt(b)

/**
 * A debt's balance on a day, from its steps: the last balance stated by then
 * (the latest recorded among those true on or before the day), less the
 * payments recorded after it, plus the charges from plans recorded after it,
 * less their payments. Null when no balance had been stated by then.
 */
export function debtBalanceOn(steps: readonly DebtBalanceStep[], day: CivilDate): Cents | null {
  const known = steps.filter((s) => compareDates(s.on, day) <= 0)
  let base: DebtBalanceStep | null = null
  for (const s of known) {
    if (s.kind === 'stated' && (base === null || !later(base.at, s.at))) base = s
  }
  if (base === null) return null
  let paid = 0
  let charged = 0
  let paidCharges = 0
  for (const s of known) {
    if (!later(s.at, base.at)) continue
    if (s.kind === 'paid') paid += s.amountCents
    else if (s.kind === 'charged') charged += s.amountCents
    else if (s.kind === 'paid_charges') paidCharges += s.amountCents
  }
  // As the balance today does: payments first, never below zero, then the card's plan charges.
  const likely = Math.max(0, base.amountCents - paid)
  return Math.max(0, likely + charged - paidCharges)
}

export type DebtOverTimeKey = 'all' | 'no_mortgage' | 'consumer'

const LINES: readonly { key: DebtOverTimeKey; name: string; kinds: readonly DebtCategory[] }[] = [
  { key: 'all', name: 'Total Debt', kinds: ['consumer', 'auto', 'mortgage'] },
  { key: 'no_mortgage', name: 'Total Debt Without Mortgage', kinds: ['consumer', 'auto'] },
  { key: 'consumer', name: 'Consumer Debt', kinds: ['consumer'] },
]

export interface DebtOverTimePoint {
  on: CivilDate
  cents: Cents
}

export interface DebtOverTimeLine {
  key: DebtOverTimeKey
  name: string
  /** Oldest first, one a day, from the first day every counted debt has a balance to today. Empty with none. */
  points: DebtOverTimePoint[]
  /** The line cut to each range (`debtLineWithin`), for the screen to pick from. */
  ranges: Record<DebtRange, DebtLineWithin>
}

export interface DebtOverTimeInput {
  debts: readonly { id: Id; category: DebtCategory }[]
  /** Per debt, its steps (`Ledger.debtBalanceSteps`). */
  steps: ReadonlyMap<Id, readonly DebtBalanceStep[]>
  today: CivilDate
}

function totalOn(ids: readonly Id[], steps: DebtOverTimeInput['steps'], day: CivilDate): Cents | null {
  let cents = 0
  let any = false
  for (const id of ids) {
    const figure = debtBalanceOn(steps.get(id) ?? [], day)
    if (figure === null) continue
    cents += figure
    any = true
  }
  return any ? cents : null
}

/** The three lines: total debt, total debt without the mortgage, and consumer debt. */
export function debtOverTime(input: DebtOverTimeInput): DebtOverTimeLine[] {
  return LINES.map(({ key, name, kinds }) => {
    const ids = input.debts.filter((d) => kinds.includes(d.category)).map((d) => d.id)
    // The first day every counted debt with a balance by today has one.
    const firsts = ids
      .map((id) =>
        (input.steps.get(id) ?? [])
          .filter((s) => s.kind === 'stated' && compareDates(s.on, input.today) <= 0)
          .map((s) => s.on)
          .sort(compareDates)[0],
      )
      .filter((on): on is CivilDate => on !== undefined)
      .sort(compareDates)
    const completeFrom = firsts.at(-1)
    const days = [...new Set([...ids.flatMap((id) => (input.steps.get(id) ?? []).map((s) => s.on)), input.today])]
      .filter((on) => compareDates(on, input.today) <= 0)
      .filter((on) => completeFrom !== undefined && compareDates(on, completeFrom) >= 0)
      .sort(compareDates)
    const points: DebtOverTimePoint[] = []
    for (const on of days) {
      const cents = totalOn(ids, input.steps, on)
      if (cents !== null) points.push({ on, cents })
    }
    const ranges = {} as Record<DebtRange, DebtLineWithin>
    for (const range of DEBT_RANGES) ranges[range] = debtLineWithin(points, range, input.today)
    return { key, name, points, ranges }
  })
}

export const DEBT_RANGES = ['3', '6', '12', 'all'] as const
export type DebtRange = (typeof DEBT_RANGES)[number]
export const DEFAULT_DEBT_RANGE: DebtRange = '6'

/** A range from the address, or the default for anything else. */
export function debtRangeFrom(value: string | undefined): DebtRange {
  return DEBT_RANGES.find((r) => r === value) ?? DEFAULT_DEBT_RANGE
}

export interface DebtLineWithin {
  /** The line's points in the range, starting with where it stood on the range's first day. */
  points: DebtOverTimePoint[]
  /** The last figure less the first; 0 with fewer than two points. */
  changeCents: Cents
}

/**
 * A line cut to the last 3, 6 or 12 months, or all of it. The range opens
 * with the total as it stood on its first day (the last point before it),
 * so the line starts at the left edge and the change covers the whole range.
 */
export function debtLineWithin(
  points: readonly DebtOverTimePoint[],
  range: DebtRange,
  today: CivilDate,
): DebtLineWithin {
  let within: DebtOverTimePoint[] = [...points]
  if (range !== 'all') {
    const start = addMonths(today, -Number(range))
    const before = points.filter((p) => compareDates(p.on, start) <= 0).at(-1)
    within = [
      ...(before ? [{ on: start, cents: before.cents }] : []),
      ...points.filter((p) => compareDates(p.on, start) > 0),
    ]
  }
  const changeCents = within.length < 2 ? 0 : within.at(-1)!.cents - within[0]!.cents
  return { points: within, changeCents }
}
