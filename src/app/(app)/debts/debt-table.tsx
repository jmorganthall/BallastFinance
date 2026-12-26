'use client'

/**
 * The payoff order as a table: one row per debt, and everything you can do to
 * a debt happens in place. "Edit" opens the row: record a payment, type in a
 * statement balance, change any term, or remove it (with a confirm step that
 * stays inside the table). The last row adds a new one.
 *
 * Nothing here is computed; every figure arrives from the page, which got it
 * from the ladder (PRD §10). On a phone the less important columns fold away
 * rather than the table scrolling sideways, so the row stays tappable.
 */

import Link from 'next/link'
import { useState, type ReactNode } from 'react'
import type { DebtFormValues } from '@/domain/debt-form'
import type { DebtStatus } from '@/domain/debt-status'
import type { CivilDate } from '@/domain/dates'
import type { SentencePart } from '@/domain/instructions'
import { formatCents } from '@/domain/money'
import { Hint, humanDate, Pill, When } from '@/components/ui'
import {
  confirmDebtPaymentAction,
  createDebtAction,
  removeDebtAction,
  updateDebtAction,
  updateDebtBalanceAction,
} from '@/server/actions'
import type { AnnualFeeSetup } from '@/domain/annual-fee'
import { DebtForm } from './debt-form'
import { DEFAULT_SORT, nextSort, sortDebtRows, type Sort, type SortKey } from './debt-sort'

export interface DebtRow {
  id: string
  rank: number
  name: string
  /** The lender's page and its site in words ("chase.com"), to open it in a new tab (D60). */
  link: { url: string; site: string } | null
  kind: string
  /** The likely balance today (D49 (2)-(3)), what the payoff order works on. */
  balanceCents: number
  /** What plans put on the card that is not paid off yet: on the card, left out of the payoff (paid on credit). */
  fromPlansCents: number
  /** The balance last stated, when payments made or assumed since make the likely one differ. */
  statedBalanceCents: number | null
  asOf: string
  ageDays: number
  stale: boolean
  /** The debt's status and its words (D49 (5)), from the one place they are worked out. */
  status: DebtStatus
  statusLabel: string
  statusLine: SentencePart[]
  /** It has a payment day, so payments are assumed between statements. */
  hasPaymentDay: boolean
  /** "20.49%", already formatted: what it really costs right now. */
  effectiveRate: string
  /** The same rate as a number, so the Rate column can be sorted. */
  effectiveAprBasisPoints: number
  /** The listed rate when a promo makes the effective one differ, else null. */
  listedRate: string | null
  minimumCents: number
  /** What goes at it each month: the planned payment, else the minimum. */
  paymentCents: number
  payoffDate: string | null
  /** Interest from today to payoff at the payment set up now (D49 (10)); null when never paid off. */
  interestLeftCents: number | null
  /** That figure as a share of the largest on the table, for its bar. */
  interestLeftShare: number | null
  cumulativeCostCents: number
  cumulativeFreedCents: number
  breakEvenMonths: number | null
  /** What it charges once a year, and when next; null for no annual fee. */
  annualFee: { amountCents: number; nextOn: CivilDate } | null
  initial: DebtFormValues
}

type Open = { kind: 'edit' | 'remove'; id: string } | { kind: 'add' } | null

const smallField =
  'mt-1 w-full rounded-lg border border-[var(--color-line)] bg-[var(--color-surface)] px-2 py-2 text-base text-[var(--color-ink)]'
const th = 'px-2 py-2 text-left text-xs font-semibold uppercase tracking-wide text-[var(--color-ink-soft)]'
const td = 'px-2 py-3 align-top'
const COLUMNS = 7

export function DebtTable({ rows, today, fees }: { rows: DebtRow[]; today: CivilDate; fees: AnnualFeeSetup }) {
  const [open, setOpen] = useState<Open>(null)
  const [sort, setSort] = useState<Sort>(DEFAULT_SORT)
  const isOpen = (id: string) => open !== null && open.kind !== 'add' && open.id === id
  const sorted = sortDebtRows(rows, sort)

  const heading = (key: SortKey, label: string, extra = '') => (
    <SortHeading
      label={label}
      className={`${th} ${extra}`}
      active={sort.key === key ? sort.direction : null}
      onClick={() => setSort(nextSort(sort, key))}
    />
  )

  return (
    // A container: each column appears when the table itself has room for it, wherever it sits (beside the
    // sidebar on a laptop, full width on a monitor), never by the window's width, so it does not scroll sideways.
    <div className="@container overflow-x-auto rounded-2xl border border-[var(--color-line)] bg-[var(--color-card)]">
      <table className="w-full text-sm">
        <thead>
          <tr className="border-b border-[var(--color-line)]">
            {heading('rank', '#', 'w-8')}
            {heading('name', 'Debt')}
            {heading('balance', 'Balance', 'text-right')}
            {heading('rate', 'Rate', 'hidden text-right @2xl:table-cell')}
            {heading('payment', 'Per month', 'text-right')}
            {heading('payoff', 'Paid off by', 'hidden @4xl:table-cell')}
            {heading('interest', 'Interest left to pay', 'hidden text-right @2xl:table-cell')}
            {/* In a narrow table the Edit link sits under the debt's name instead, so the table stays inside its card. */}
            <th className={`${th} hidden w-16 @2xl:table-cell`}>
              <span className="sr-only">Actions</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.length === 0 ? (
            <tr>
              <td colSpan={COLUMNS + 1} className="px-3 py-6 text-center text-[var(--color-ink-soft)]">
                No debts recorded yet. Add one below and Ballast works out the payoff order.
              </td>
            </tr>
          ) : null}
          {sorted.map((row) => (
            <Row key={row.id} row={row} today={today} fees={fees} open={isOpen(row.id) ? (open as { kind: 'edit' | 'remove' }).kind : null} setOpen={setOpen} />
          ))}
        </tbody>
        <tfoot>
          <tr className="border-t border-[var(--color-line)]">
            <td colSpan={COLUMNS + 1} className="p-2">
              {open?.kind === 'add' ? (
                <Panel title="Add a debt" onClose={() => setOpen(null)}>
                  <DebtForm action={createDebtAction} onSaved={() => setOpen(null)} fees={fees} />
                </Panel>
              ) : (
                <button
                  type="button"
                  onClick={() => setOpen({ kind: 'add' })}
                  className="min-h-11 w-full rounded-xl border border-dashed border-[var(--color-line)] px-4 text-sm font-medium"
                >
                  + Add a debt
                </button>
              )}
            </td>
          </tr>
        </tfoot>
      </table>
    </div>
  )
}

function Row({
  row,
  today,
  fees,
  open,
  setOpen,
}: {
  row: DebtRow
  today: CivilDate
  fees: AnnualFeeSetup
  open: 'edit' | 'remove' | null
  setOpen: (open: Open) => void
}) {
  const editButton = (
    <button
      type="button"
      onClick={() => setOpen(open ? null : { kind: 'edit', id: row.id })}
      aria-expanded={open !== null}
      className="min-h-9 rounded-lg px-2 text-sm font-medium text-[var(--color-accent)] underline"
    >
      {open ? 'Close' : 'Edit'}
    </button>
  )

  return (
    <>
      <tr
        className={`border-t border-[var(--color-line)] ${open ? 'bg-[var(--color-surface)]' : row.stale ? 'bg-[var(--color-accent-soft)]' : ''}`}
      >
        <td className={`${td} text-[var(--color-ink-soft)]`}>{row.rank}</td>
        <td className={`${td} break-words`}>
          <Link href={`/debts/${row.id}`} className="font-medium underline-offset-4 hover:underline">
            {row.name}
          </Link>
          {row.link ? (
            <a
              href={row.link.url}
              target="_blank"
              rel="noopener noreferrer"
              // On its own line on a phone, so a long site name never widens the Debt column past the screen.
              className="block w-fit break-all text-xs text-[var(--color-accent)] underline underline-offset-4 @2xl:ml-2 @2xl:inline @2xl:break-normal @2xl:whitespace-nowrap"
              title={`Open ${row.link.site} in a new tab`}
            >
              {row.link.site} ↗
            </a>
          ) : null}
          <span className={`block text-xs ${row.stale ? 'text-[var(--color-accent)]' : 'text-[var(--color-ink-soft)]'}`}>
            {row.kind}
            {' · '}
            {row.ageDays === 0 ? 'checked today' : `as of ${humanDate(row.asOf)}`}
            {row.stale ? ` (${row.ageDays} days ago)` : ''}
          </span>
          {row.annualFee ? (
            <span className="block text-xs text-[var(--color-ink-soft)]">
              {formatCents(row.annualFee.amountCents)} annual fee, <When date={row.annualFee.nextOn} today={today} />
            </span>
          ) : null}
          {row.status !== 'on_track' ? (
            <span className="mt-2 block text-xs">
              <Pill tone={row.status === 'short' ? 'behind' : 'caution'}>{row.statusLabel}</Pill>
              <span className="mt-1 block text-[var(--color-ink-soft)]">
                {row.statusLine.map((part, i) =>
                  part.date ? (
                    <When key={i} date={part.date.on} today={today} />
                  ) : (
                    <span key={i}>{part.text}</span>
                  ),
                )}
              </span>
            </span>
          ) : null}
          <span className="-ml-2 mt-1 block @2xl:hidden">{editButton}</span>
        </td>
        <td className={`${td} whitespace-nowrap text-right font-medium tabular`}>
          {formatCents(row.balanceCents + row.fromPlansCents)}
          {row.fromPlansCents > 0 ? (
            <span className="block text-xs font-normal text-[var(--color-ink-soft)]">
              <Hint
                detail={`Plans put ${formatCents(row.fromPlansCents)} on it that is not paid off yet. Their money is already set aside, so the payoff order leaves it out.`}
              >
                {formatCents(row.fromPlansCents)} from plans
              </Hint>
            </span>
          ) : null}
          {row.statedBalanceCents !== null ? (
            <span className="block text-xs font-normal text-[var(--color-ink-soft)]">
              <Hint
                detail={`The statement said ${formatCents(row.statedBalanceCents)} on ${humanDate(row.asOf)}. This is that, less the payments made since${row.hasPaymentDay ? ' and the ones due on its payment day, with the interest in between' : ''}.`}
              >
                likely
              </Hint>
            </span>
          ) : null}
        </td>
        <td className={`${td} hidden text-right tabular @2xl:table-cell`}>
          {row.effectiveRate}
          {row.listedRate ? (
            <span className="block text-xs text-[var(--color-ink-soft)]">listed {row.listedRate}</span>
          ) : null}
        </td>
        <td className={`${td} whitespace-nowrap text-right tabular`}>
          {formatCents(row.paymentCents)}
          {row.paymentCents > row.minimumCents ? (
            <span className="block text-xs text-[var(--color-ink-soft)]">min {formatCents(row.minimumCents)}</span>
          ) : null}
        </td>
        <td className={`${td} hidden @4xl:table-cell`}>
          {row.payoffDate ? humanDate(row.payoffDate) : <span className="text-[var(--color-ink-soft)]">Never, at this rate</span>}
        </td>
        <td className={`${td} hidden text-right tabular @2xl:table-cell`}>
          {row.interestLeftCents === null ? (
            <span className="text-xs text-[var(--color-behind)]">Never paid off at this payment</span>
          ) : (
            <>
              {formatCents(row.interestLeftCents)}
              {/* How it compares with the costliest debt, read at a glance. */}
              <span aria-hidden="true" className="mt-1 ml-auto block h-1.5 w-20 rounded-full bg-[var(--color-surface)]">
                <span
                  className="block h-1.5 rounded-full bg-[var(--color-caution)]"
                  style={{ width: `${Math.round((row.interestLeftShare ?? 0) * 100)}%` }}
                />
              </span>
            </>
          )}
        </td>
        <td className={`${td} hidden text-right @2xl:table-cell`}>{editButton}</td>
      </tr>

      {open ? (
        <tr className="bg-[var(--color-surface)]">
          <td colSpan={COLUMNS + 1} className="p-2 pt-0">
            {open === 'remove' ? (
              <div className="rounded-xl bg-[var(--color-behind-soft)] p-3 text-sm">
                <p className="font-medium text-[var(--color-behind)]">Remove {row.name} from Ballast?</p>
                <p className="mt-1 text-xs text-[var(--color-ink-soft)]">
                  It comes off the payoff order. What it said stays in the log.
                  {row.annualFee && fees.plan ? ` Its annual fee comes out of ${fees.plan.name}.` : ''}
                </p>
                <div className="mt-4 grid grid-cols-2 gap-2">
                  <form action={removeDebtAction}>
                    <input type="hidden" name="debt_id" value={row.id} />
                    <button
                      type="submit"
                      className="min-h-11 w-full rounded-lg bg-[var(--color-behind)] px-3 text-sm font-medium text-[var(--color-on-fill)]"
                    >
                      Yes, remove it
                    </button>
                  </form>
                  <button
                    type="button"
                    onClick={() => setOpen({ kind: 'edit', id: row.id })}
                    className="min-h-11 rounded-lg border border-[var(--color-line)] px-3 text-sm font-medium"
                  >
                    Keep it
                  </button>
                </div>
              </div>
            ) : (
              <div className="space-y-4 rounded-xl border border-[var(--color-line)] bg-[var(--color-card)] p-3">
                <p className="text-xs text-[var(--color-ink-soft)]">
                  Clearing everything down to here costs {formatCents(row.cumulativeCostCents)} and frees{' '}
                  {formatCents(row.cumulativeFreedCents)} a month
                  {row.breakEvenMonths !== null ? ` — it pays for itself in ${row.breakEvenMonths} months.` : '.'}
                </p>

                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <form action={confirmDebtPaymentAction} className="flex items-end gap-2">
                    <input type="hidden" name="debt_id" value={row.id} />
                    <label className="flex-1 text-xs text-[var(--color-ink-soft)]">
                      I paid
                      <input
                        name="amount"
                        inputMode="decimal"
                        placeholder={formatCents(row.paymentCents).replace('$', '')}
                        className={smallField}
                      />
                    </label>
                    <button type="submit" className="min-h-11 rounded-lg border border-[var(--color-line)] px-3 text-sm">
                      Record
                    </button>
                  </form>
                  <form
                    action={updateDebtBalanceAction}
                    className={`flex items-end gap-2 ${row.stale ? 'rounded-lg bg-[var(--color-accent-soft)] p-2 sm:-m-2' : ''}`}
                  >
                    <input type="hidden" name="debt_id" value={row.id} />
                    <label className="flex-1 text-xs text-[var(--color-ink-soft)]">
                      The statement says it is
                      <input
                        name="balance"
                        inputMode="decimal"
                        placeholder={formatCents(row.balanceCents).replace('$', '')}
                        className={smallField}
                      />
                    </label>
                    <button type="submit" className="min-h-11 rounded-lg border border-[var(--color-line)] px-3 text-sm">
                      Update
                    </button>
                  </form>
                </div>

                <details className="border-t border-[var(--color-line)] pt-3">
                  <summary className="cursor-pointer text-sm font-medium text-[var(--color-accent)]">
                    Change its terms
                  </summary>
                  <div className="mt-4">
                    <DebtForm
                      action={updateDebtAction}
                      initial={row.initial}
                      debtId={row.id}
                      submitLabel="Save changes"
                      onSaved={() => setOpen(null)}
                      fees={fees}
                    />
                  </div>
                </details>

                <div className="flex items-center justify-between gap-4 border-t border-[var(--color-line)] pt-3">
                  <button
                    type="button"
                    onClick={() => setOpen(null)}
                    className="min-h-11 text-sm text-[var(--color-ink-soft)] underline"
                  >
                    Close
                  </button>
                  <button
                    type="button"
                    onClick={() => setOpen({ kind: 'remove', id: row.id })}
                    className="min-h-11 text-sm text-[var(--color-behind)] underline"
                  >
                    Remove this debt
                  </button>
                </div>
              </div>
            )}
          </td>
        </tr>
      ) : null}
    </>
  )
}

/**
 * A column heading you can click to sort by. The whole cell is the button so
 * it is easy to hit on a phone, and `aria-sort` tells a screen reader which
 * way the table is ordered.
 */
function SortHeading({
  label,
  className,
  active,
  onClick,
}: {
  label: string
  className: string
  active: 'asc' | 'desc' | null
  onClick: () => void
}) {
  const alignRight = className.includes('text-right')
  return (
    <th
      className={className}
      aria-sort={active === 'asc' ? 'ascending' : active === 'desc' ? 'descending' : 'none'}
    >
      <button
        type="button"
        onClick={onClick}
        className={`inline-flex min-h-9 items-center gap-1 uppercase ${alignRight ? 'w-full justify-end' : ''} ${
          active ? 'text-[var(--color-ink)]' : ''
        }`}
      >
        {label}
        <span aria-hidden="true" className={`text-[10px] ${active ? '' : 'opacity-30'}`}>
          {active === 'desc' ? '▼' : '▲'}
        </span>
      </button>
    </th>
  )
}

function Panel({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  return (
    <div className="rounded-xl bg-[var(--color-surface)] p-3">
      <div className="mb-2 flex items-center justify-between">
        <p className="text-sm font-semibold">{title}</p>
        <button type="button" onClick={onClose} className="min-h-9 text-sm text-[var(--color-ink-soft)] underline">
          Cancel
        </button>
      </div>
      {children}
    </div>
  )
}
