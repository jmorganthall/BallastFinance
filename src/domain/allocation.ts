/**
 * The Allocation Engine (PRD §6).
 *
 * Drop in one number -- what Simplifi says is left over after everything that is
 * already spoken for -- and the household's standing rules turn it into a set of
 * concrete, separately confirmable instructions.
 *
 * Rounding here is deliberately the opposite of the accrual math. Accruals round
 * UP because being a few cents over on savings is safe. An allocation divides
 * money that actually exists, so rounding every share up would hand out more
 * than was put in. Shares are apportioned by largest remainder instead: they sum
 * to exactly the net, every time, and the odd cents go where they help most.
 */

import { addDays, type CivilDate } from './dates'
import type { Cents } from './money'
import { takeTopUps, type Shortfall, type TopUp } from './shortfall'

export type AllocationDestination = 'debt' | 'lifestyle' | 'long_term_savings' | 'emergency'

export interface AllocationRule {
  destination: AllocationDestination
  /** Percentage points. The set must sum to 100. */
  percent: number
  label: string
}

/** The family's standing rules (PRD §6). Configurable, not hard-coded. */
export const DEFAULT_ALLOCATION_RULES: AllocationRule[] = [
  { destination: 'debt', percent: 50, label: 'Paying off debt' },
  { destination: 'lifestyle', percent: 25, label: 'Fun money' },
  { destination: 'long_term_savings', percent: 15, label: 'Long Term Savings' },
  { destination: 'emergency', percent: 10, label: '911 Fund' },
]

/** How one share-out lets the fun money go: half now and half later, or all of it now. */
export type FunMoneyRelease = 'halves' | 'once'

/** The address and the form say it in this field. */
export const FUN_MONEY_FIELD = 'fun'

/** Two halves unless "once" was picked. */
export function funMoneyReleaseFrom(value: unknown): FunMoneyRelease {
  return value === 'once' ? 'once' : 'halves'
}

export const DEFAULT_BUFFER_CENTS = 35_000 // $350

export class AllocationError extends Error {}

export interface AllocationShare {
  destination: AllocationDestination
  label: string
  percent: number
  amountCents: Cents
}

export interface AllocationPlan {
  floorCents: Cents
  bufferCents: Cents
  /** Spare less the cushion: everything that leaves, top-ups and split alike. */
  netCents: Cents
  /**
   * The optional first step: shortfalls the person chose to cover, each with
   * what this run puts toward it. Taken off the top before the split.
   */
  topUps: TopUp[]
  topUpCents: Cents
  /** What the standing rules split: net less the top-ups. */
  splitCents: Cents
  shares: AllocationShare[]
  /** The fun money: two halves so it is not all spent at once, or one release when the person says so. */
  lifestyleReleases: { amountCents: Cents; releaseOn: CivilDate }[]
}

/**
 * Apportion `total` across weights so the parts sum to exactly `total`.
 *
 * Largest remainder: floor every share, then hand the leftover cents out one at
 * a time, biggest fractional part first. Ties go to the earlier rule, so the
 * result is stable rather than dependent on sort order.
 */
export function apportion(totalCents: Cents, weights: readonly number[]): Cents[] {
  const totalWeight = weights.reduce((s, w) => s + w, 0)
  if (totalWeight <= 0) throw new AllocationError('Allocation percentages must add up to more than zero')

  const exact = weights.map((w) => (totalCents * w) / totalWeight)
  const floors = exact.map((value) => Math.floor(value))
  let remainder = totalCents - floors.reduce((s, v) => s + v, 0)

  const order = exact
    .map((value, index) => ({ index, fraction: value - Math.floor(value) }))
    .sort((a, b) => b.fraction - a.fraction || a.index - b.index)

  const result = [...floors]
  for (const { index } of order) {
    if (remainder <= 0) break
    result[index] = (result[index] ?? 0) + 1
    remainder -= 1
  }
  return result
}

export function validateRules(rules: readonly AllocationRule[]): void {
  const sum = rules.reduce((s, r) => s + r.percent, 0)
  if (Math.abs(sum - 100) > 0.001) {
    throw new AllocationError(`Allocation percentages add up to ${sum}%, not 100%.`)
  }
  if (rules.some((r) => r.percent < 0)) {
    throw new AllocationError('An allocation percentage cannot be negative.')
  }
}

/** The address and the form say one share-out's own split a box at a time, like `percent_debt=60`. */
export function percentField(destination: AllocationDestination): string {
  return `percent_${destination}`
}

export interface SplitRow {
  destination: AllocationDestination
  label: string
  /** The percentage as typed. */
  typed: string
  /** Null means: what is typed is not a percentage. */
  percent: number | null
  amountCents: Cents
}

export interface SplitCheck {
  rows: SplitRow[]
  /** What the readable percentages add up to. */
  totalPercent: number
  /** The rules to share out by. Null means: they do not add up to 100% yet. */
  rules: AllocationRule[] | null
  /** What is in the way of using it, in words; empty when nothing is. */
  problem: string
}

/** "33.5" and "33.5%" are percentages; "-5", "101" and "lots" are not. A blank box is none. */
function parsePercent(typed: string): number | null {
  const text = typed.trim().replace(/\s*%$/, '')
  if (text === '') return 0
  if (!/^(\d{1,3}(\.\d{0,2})?|\.\d{1,2})$/.test(text)) return null
  const percent = Number(text)
  return percent <= 100 ? percent : null
}

/**
 * One share-out's split as it is being typed. The amounts are the plan's own
 * (`apportion`) once it adds up to 100%, and each row's plain share until
 * then, so a person sees what a percentage is worth while still balancing it.
 */
export function checkSplit(
  standing: readonly AllocationRule[],
  typed: Readonly<Partial<Record<AllocationDestination, string>>>,
  splitCents: Cents,
): SplitCheck {
  const read = standing.map((rule) => {
    const text = typed[rule.destination] ?? String(rule.percent)
    return { rule, typed: text, percent: parsePercent(text) }
  })
  // Added in hundredths of a point, so 33.3 + 33.3 + 33.4 is exactly 100.
  const hundredths = read.reduce((sum, r) => sum + Math.round((r.percent ?? 0) * 100), 0)
  const unreadable = read.find((r) => r.percent === null)
  const whole = !unreadable && hundredths === 10_000
  const exact = whole ? apportion(splitCents, read.map((r) => r.percent ?? 0)) : null
  const off = Math.abs(10_000 - hundredths) / 100

  return {
    rows: read.map((r, index) => ({
      destination: r.rule.destination,
      label: r.rule.label,
      typed: r.typed,
      percent: r.percent,
      amountCents: exact?.[index] ?? Math.round((splitCents * (r.percent ?? 0)) / 100),
    })),
    totalPercent: hundredths / 100,
    rules: whole ? read.map((r) => ({ ...r.rule, percent: r.percent ?? 0 })) : null,
    problem: unreadable
      ? `${unreadable.rule.label} needs a percentage from 0 to 100.`
      : whole
        ? ''
        : hundredths < 10_000
          ? `${off}% still to place.`
          : `${off}% too much.`,
  }
}

/** Percentages as typed, in hundredths of a point. Null means: one cannot be read. */
function hundredthsOf(rows: readonly SplitRow[]): number[] | null {
  const read = rows.map((r) => (r.percent === null ? null : Math.round(r.percent * 100)))
  return read.every((h) => h !== null) ? read : null
}

/**
 * The boxes with one part set to `hundredths` and the rest of the 100% spread
 * over the others in the proportions they have now. Null means: a box cannot
 * be read, or no other part has a percentage to spread it by.
 */
function withPartAt(
  rows: readonly SplitRow[],
  destination: AllocationDestination,
  hundredths: number,
): Partial<Record<AllocationDestination, string>> | null {
  const now = hundredthsOf(rows)
  if (!now) return null
  const weights = rows.map((r, i) => (r.destination === destination ? 0 : now[i]!))
  if (weights.every((w) => w === 0)) return null
  const spread = apportion(10_000 - hundredths, weights)
  return Object.fromEntries(
    rows.map((r, i) => [r.destination, String((r.destination === destination ? hundredths : spread[i]!) / 100)]),
  )
}

/**
 * "Remove this": the part gets nothing this time and the others share the
 * whole amount, so 50/25/15/10 without the 50 is 50/30/20. Null means: it
 * cannot be removed, because nothing else would take the money.
 */
export function removeFromSplit(
  rows: readonly SplitRow[],
  destination: AllocationDestination,
): Partial<Record<AllocationDestination, string>> | null {
  return withPartAt(rows, destination, 0)
}

/** "Put it back": the part at its usual percentage, the others sharing the rest as they stand. */
export function putBackInSplit(
  standing: readonly AllocationRule[],
  rows: readonly SplitRow[],
  destination: AllocationDestination,
): Partial<Record<AllocationDestination, string>> | null {
  const usual = standing.find((r) => r.destination === destination)?.percent ?? 0
  return usual > 0 ? withPartAt(rows, destination, Math.round(usual * 100)) : null
}

/** Whether a split is the household's usual one. */
export function isUsualSplit(standing: readonly AllocationRule[], rules: readonly AllocationRule[]): boolean {
  return standing.every((s) => rules.some((r) => r.destination === s.destination && r.percent === s.percent))
}

/** The split typed for this share-out, read by box name from an address or a form. */
export function typedSplit(
  standing: readonly AllocationRule[],
  get: (field: string) => unknown,
): Partial<Record<AllocationDestination, string>> {
  const typed: Partial<Record<AllocationDestination, string>> = {}
  for (const { destination } of standing) {
    const value = get(percentField(destination))
    if (typeof value === 'string') typed[destination] = value
  }
  return typed
}

export function planAllocation(args: {
  floorCents: Cents
  bufferCents?: Cents
  rules?: readonly AllocationRule[]
  today: CivilDate
  /** Days until the second half of the fun money is released (~one pay period). */
  secondHalfAfterDays?: number
  /** Two halves unless the person asked for it all at once. */
  funMoney?: FunMoneyRelease
  /** Shortfalls the person ticked to cover first, in the order to cover them. */
  cover?: readonly Shortfall[]
}): AllocationPlan {
  const rules = args.rules ?? DEFAULT_ALLOCATION_RULES
  validateRules(rules)

  const bufferCents = args.bufferCents ?? DEFAULT_BUFFER_CENTS
  const netCents = args.floorCents - bufferCents

  if (netCents <= 0) {
    return {
      floorCents: args.floorCents,
      bufferCents,
      netCents: 0,
      topUps: [],
      topUpCents: 0,
      splitCents: 0,
      shares: rules.map((rule) => ({ ...rule, amountCents: 0 })),
      lifestyleReleases: [],
    }
  }

  // The optional first step comes off the top: cover what is short, split
  // the rest. With nothing ticked, the split is the whole net, as before.
  const { topUps, remainingCents: splitCents } = takeTopUps(args.cover ?? [], netCents)
  const topUpCents = netCents - splitCents

  const amounts = apportion(
    splitCents,
    rules.map((r) => r.percent),
  )
  const shares: AllocationShare[] = rules.map((rule, index) => ({
    destination: rule.destination,
    label: rule.label,
    percent: rule.percent,
    amountCents: amounts[index] ?? 0,
  }))

  const lifestyle = shares.find((s) => s.destination === 'lifestyle')?.amountCents ?? 0
  const [firstHalf, secondHalf] = args.funMoney === 'once' ? [lifestyle, 0] : apportion(lifestyle, [1, 1])

  return {
    floorCents: args.floorCents,
    bufferCents,
    netCents,
    topUps,
    topUpCents,
    splitCents,
    shares,
    lifestyleReleases:
      lifestyle > 0
        ? [
            { amountCents: firstHalf ?? 0, releaseOn: args.today },
            {
              amountCents: secondHalf ?? 0,
              releaseOn: addDays(args.today, args.secondHalfAfterDays ?? 14),
            },
          ].filter((release) => release.amountCents > 0)
        : [],
  }
}

/**
 * What each part of a plan already holds as it is committed (PRD §5, D30,
 * D33): either what was said per part, each capped at the part's cost and
 * never below zero, or one figure shared by cost -- largest remainder, so
 * the parts add up to exactly what was said -- across the parts whose
 * timeline starts at the commit, and across all of them only when none
 * does. `openingCents` is the total the commit event records.
 */
export function commitOpenings(args: {
  items: readonly { id: string; unitAmountCents: Cents; quantity: number; timelineStart: string }[]
  openingCents?: Cents
  perItem?: Readonly<Record<string, Cents>>
}): { openingCents: Cents; shares: Cents[] } {
  const cost = (i: (typeof args.items)[number]) => i.unitAmountCents * i.quantity
  if (args.perItem) {
    const perItem = args.perItem
    return {
      openingCents: Object.values(perItem).reduce((sum, cents) => sum + Math.max(0, cents), 0),
      shares: args.items.map((item) => Math.max(0, Math.min(perItem[item.id] ?? 0, cost(item)))),
    }
  }
  const openingCents = Math.max(0, args.openingCents ?? 0)
  const fromCommit = args.items.filter((i) => i.timelineStart === 'commit')
  const sharedAmong = fromCommit.length > 0 ? fromCommit : args.items
  const shared =
    openingCents > 0 && sharedAmong.length > 0 ? apportion(openingCents, sharedAmong.map(cost)) : null
  return {
    openingCents,
    shares: args.items.map((item) => {
      const at = sharedAmong.indexOf(item)
      return shared && at >= 0 ? (shared[at] ?? 0) : 0
    }),
  }
}

/** What a share-out puts toward each debt off the top ("cover what is short"), by debt. */
export function debtTopUps(plan: Pick<AllocationPlan, 'topUps'>): Record<string, Cents> {
  const paid: Record<string, Cents> = {}
  for (const t of plan.topUps) {
    if (t.kind !== 'debt') continue
    paid[t.targetId] = (paid[t.targetId] ?? 0) + t.amountCents
  }
  return paid
}
