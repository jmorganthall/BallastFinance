/**
 * Debt besides the home and the cars, month by month.
 *
 * Paying a card off and then charging it back up looks like progress on any
 * one day and is none over a month. This answers the plain question: at the
 * end of each month, what did the household owe on every debt whose kind is
 * "Credit card or loan" (`category: 'consumer'`), and how did that move from
 * the month before? Mortgages and car loans are left out: they fall on a
 * schedule and would drown out the cards. A debt's kind is the person's own
 * pick on its form, so moving a debt in or out is a change to that one field.
 *
 * Nothing new is stored. The figure for a debt on a day is worked out from the
 * log the way its balance today is (D49 (2), paid on credit): the last balance
 * a person stated, less every payment recorded after it, plus what plans put
 * on the card after it, less what was paid for those. It reads only what was
 * recorded: a payment day's assumed payment (D49 (3)) is not taken off, so a
 * month shows progress only once a payment or a new balance is in Ballast.
 *
 * - **A month's figure** is each counted debt's balance on its last day (today,
 *   in the month we are in), added up. A paid-off debt counts as its zero.
 * - **Never guessed backwards.** A debt with no balance in Ballast yet on that
 *   day is left out of that month and named in `missing`.
 * - **The change is like for like**: only debts with a figure at both month
 *   ends, so a debt joining the list never reads as new borrowing.
 *
 * Pure: no clock, no database.
 */

import { compareDates, type CivilDate } from './dates'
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

export interface DebtMonth {
  /** `YYYY-MM`. */
  month: string
  /** The day the figure is for: the month's last day, or today in the month we are in. */
  endsOn: CivilDate
  /** Every counted debt with a figure that day, added up. */
  cents: Cents
  /** How many of the counted debts it adds up. */
  includes: number
  /** Counted debts with no balance in Ballast yet that day, by name. */
  missing: string[]
  /**
   * The change from the month before, over the debts with a figure at both
   * month ends; null for the first month.
   */
  changeCents: Cents | null
  /** Debts in this month's figure that were not in last month's (so not in the change). */
  joined: string[]
}

export interface DebtByMonth {
  /** The debts it counts, by name, in name order: every debt whose kind is "Credit card or loan". */
  counted: string[]
  /** Oldest first, from the first month any counted debt has a balance to the month we are in. */
  months: DebtMonth[]
}

export interface DebtByMonthInput {
  debts: readonly { id: Id; name: string; category: DebtCategory }[]
  /** Per debt, its steps (`Ledger.debtBalanceSteps`). */
  steps: ReadonlyMap<Id, readonly DebtBalanceStep[]>
  today: CivilDate
}

function lastDayOf(month: string): CivilDate {
  const [y, m] = month.split('-').map(Number) as [number, number]
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate()
  return `${month}-${String(last).padStart(2, '0')}`
}

function nextMonth(month: string): string {
  const [y, m] = month.split('-').map(Number) as [number, number]
  return m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, '0')}`
}

export function debtByMonth(input: DebtByMonthInput): DebtByMonth {
  const counted = input.debts
    .filter((d) => d.category === 'consumer')
    .sort((a, b) => a.name.localeCompare(b.name))
  const firstStated = counted
    .flatMap((d) => (input.steps.get(d.id) ?? []).filter((s) => s.kind === 'stated').map((s) => s.on))
    .filter((on) => compareDates(on, input.today) <= 0)
    .sort(compareDates)[0]
  if (firstStated === undefined) return { counted: counted.map((d) => d.name), months: [] }

  const months: DebtMonth[] = []
  let before: Map<Id, Cents> | null = null
  const thisMonth = input.today.slice(0, 7)
  for (let month = firstStated.slice(0, 7); month <= thisMonth; month = nextMonth(month)) {
    const endsOn = month === thisMonth ? input.today : lastDayOf(month)
    const figures = new Map<Id, Cents>()
    const missing: string[] = []
    for (const d of counted) {
      const cents = debtBalanceOn(input.steps.get(d.id) ?? [], endsOn)
      if (cents === null) missing.push(d.name)
      else figures.set(d.id, cents)
    }
    let changeCents: Cents | null = null
    const joined: string[] = []
    if (before !== null) {
      changeCents = 0
      for (const d of counted) {
        const now = figures.get(d.id)
        if (now === undefined) continue
        const then = before.get(d.id)
        if (then === undefined) joined.push(d.name)
        else changeCents += now - then
      }
    }
    months.push({
      month,
      endsOn,
      cents: [...figures.values()].reduce((sum, c) => sum + c, 0),
      includes: figures.size,
      missing,
      changeCents,
      joined,
    })
    before = figures
  }
  return { counted: counted.map((d) => d.name), months }
}
