/**
 * Balances over time: how each account and each debt has moved, and the two
 * totals, read only from figures a person checked.
 *
 * Nothing new is stored. Every count of an account (`balance_confirmed`) and
 * every balance stated for a debt (`debt_added`, `debt_balance_updated`) is
 * already in the append-only log; the ledger hands them here in order and
 * this lays them out as lines. A debt's payments between statements are not
 * points: the line joins the figures someone read off the bank, so it never
 * shows a guess.
 *
 * - **One point a day.** Two updates on one day keep the later recorded.
 * - **A balance holds until the next update**, so a line is stepped and
 *   runs flat to today from its last point.
 * - **A total** is, on each day any line has a point, the sum of each line's
 *   latest figure on or before that day. A line joins the total from its own
 *   first point and is never guessed backwards, so a total's first stretch
 *   can count fewer accounts than its last; `includes` on each point says how
 *   many it counts.
 *
 * Pure: no clock, no database.
 */

import { compareDates, type CivilDate } from './dates'
import type { DebtHistoryEntry } from './debt'
import type { Cents } from './money'
import type { Id } from './types'

export interface BalancePoint {
  on: CivilDate
  cents: Cents
  /** On a total only: how many lines it adds up that day. */
  includes?: number
}

export type BalanceSeriesKind = 'held' | 'owed' | 'account' | 'debt'

export interface BalanceSeries {
  /** `held`, `owed`, `account:<id>` or `debt:<id>`: what the screen's `show` names. */
  key: string
  kind: BalanceSeriesKind
  name: string
  /** Oldest first, one a day. Never empty. */
  points: BalancePoint[]
  /** The latest figure less the first. */
  changeCents: Cents
  /** On a total only: the first day it counts every line, when that is after its first point. */
  allCountedFrom?: CivilDate
}

export interface BalanceHistory {
  /** Every account added up, or null with no account ever counted. */
  held: BalanceSeries | null
  /** Every debt added up, or null with no balance ever stated. */
  owed: BalanceSeries | null
  accounts: BalanceSeries[]
  debts: BalanceSeries[]
}

export interface BalanceHistoryInput {
  accounts: readonly { id: Id; name: string }[]
  /** Per account, its counts in the order recorded (`Ledger.countHistory`). */
  counts: ReadonlyMap<Id, readonly { on: CivilDate; amountCents: Cents }[]>
  debts: readonly { id: Id; name: string }[]
  /** Per debt, its history (`Ledger.debtHistory`); only the stated balances are read. */
  debtHistory: ReadonlyMap<Id, readonly DebtHistoryEntry[]>
}

/** One point a day, the last given for it, oldest first. */
export function onePointADay(figures: readonly { on: CivilDate; cents: Cents }[]): BalancePoint[] {
  const byDay = new Map<CivilDate, Cents>()
  for (const f of figures) byDay.set(f.on, f.cents)
  return [...byDay]
    .map(([on, cents]) => ({ on, cents }))
    .sort((a, b) => compareDates(a.on, b.on))
}

function seriesOf(key: string, kind: BalanceSeriesKind, name: string, points: BalancePoint[]): BalanceSeries | null {
  if (points.length === 0) return null
  return { key, kind, name, points, changeCents: points.at(-1)!.cents - points[0]!.cents }
}

/** Each line's latest figure on or before each day any of them has a point, added up. */
export function totalOf(lines: readonly BalanceSeries[]): BalancePoint[] {
  const days = [...new Set(lines.flatMap((l) => l.points.map((p) => p.on)))].sort(compareDates)
  return days.map((on) => {
    let cents = 0
    let includes = 0
    for (const line of lines) {
      let latest: BalancePoint | undefined
      for (const p of line.points) {
        if (compareDates(p.on, on) > 0) break
        latest = p
      }
      if (latest) {
        cents += latest.cents
        includes += 1
      }
    }
    return { on, cents, includes }
  })
}

export function balanceHistory(input: BalanceHistoryInput): BalanceHistory {
  const accounts = input.accounts
    .map((a) =>
      seriesOf(
        `account:${a.id}`,
        'account',
        a.name,
        onePointADay((input.counts.get(a.id) ?? []).map((c) => ({ on: c.on, cents: c.amountCents }))),
      ),
    )
    .filter((s): s is BalanceSeries => s !== null)
    .sort((a, b) => a.name.localeCompare(b.name))

  const debts = input.debts
    .map((d) =>
      seriesOf(
        `debt:${d.id}`,
        'debt',
        d.name,
        onePointADay(
          (input.debtHistory.get(d.id) ?? []).flatMap((e) =>
            e.kind === 'stated' ? [{ on: e.on, cents: e.amountCents }] : [],
          ),
        ),
      ),
    )
    .filter((s): s is BalanceSeries => s !== null)
    .sort((a, b) => a.name.localeCompare(b.name))

  return {
    held: totalSeries('held', 'All accounts', accounts),
    owed: totalSeries('owed', 'All debts', debts),
    accounts,
    debts,
  }
}

function totalSeries(kind: 'held' | 'owed', name: string, lines: readonly BalanceSeries[]): BalanceSeries | null {
  const series = seriesOf(kind, kind, name, totalOf(lines))
  if (!series) return null
  const all = series.points.find((p) => p.includes === lines.length)
  return all && all.on !== series.points[0]!.on ? { ...series, allCountedFrom: all.on } : series
}

/** The line a `show` names, else what is owed, else what is held, else null. */
export function balanceSeriesFor(history: BalanceHistory, show: string | undefined): BalanceSeries | null {
  const all = [history.owed, history.held, ...history.accounts, ...history.debts].filter(
    (s): s is BalanceSeries => s !== null,
  )
  return all.find((s) => s.key === show) ?? all[0] ?? null
}
