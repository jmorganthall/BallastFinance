'use client'

/**
 * A row of Debts, opened: the figures the row shows, as boxes, in the same
 * order and place. Everything else about the debt is edited on its own page.
 *
 * The browser and the server run the same check (`parseDebtRow`), which is
 * the full form's, so a slip is said beside its box in the same words.
 */

import Link from 'next/link'
import { useActionState, useEffect, useState, type FormEvent } from 'react'
import { problemMessage } from '@/domain/annual-fee'
import { parseDebtRow, type DebtFormValues, type DebtRowField } from '@/domain/debt-form'
import { updateDebtRowAction, type DebtFormState } from '@/server/actions'
import { BalanceChecked, Field } from './field'

const INITIAL: DebtFormState = { problems: [], saved: 0 }

export function DebtRowForm({
  debtId,
  name,
  initial,
  rateHint,
  minimum,
  lastChecked,
  onClose,
}: {
  debtId: string
  name: string
  initial: DebtFormValues
  /** Said under the rate while a deal makes the one in the table differ. */
  rateHint?: string
  /** The minimum in words, what a blank payment means. */
  minimum: string
  /** How long ago the balance was checked; absent when it was today. */
  lastChecked?: string
  onClose: () => void
}) {
  const [state, formAction, pending] = useActionState(updateDebtRowAction, INITIAL)
  const [values, setValues] = useState(initial)
  const [problems, setProblems] = useState<DebtFormState['problems']>([])

  useEffect(() => setProblems(state.problems), [state.problems])
  useEffect(() => {
    if (state.saved > 0) onClose()
    // onClose is a callback prop; re-running on its identity would re-fire the effect.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state.saved])

  const problemFor = (field: DebtRowField | 'form') => problemMessage(problems, field)

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    const result = parseDebtRow(initial, values)
    if (result.ok) return
    event.preventDefault()
    setProblems(result.problems)
    const box = event.currentTarget.elements.namedItem(result.problems[0]!.field)
    if (box instanceof HTMLElement) box.focus()
  }

  const box = (field: DebtRowField, label: string, more: { hint?: string; placeholder?: string; type?: string; mode?: 'decimal' | 'url' } = {}) => (
    <Field label={label} problem={problemFor(field)} hint={more.hint}>
      {(a) => (
        <input
          {...a}
          name={field}
          type={more.type}
          inputMode={more.mode}
          autoComplete="off"
          placeholder={more.placeholder}
          value={values[field]}
          onChange={(e) => {
            const value = e.target.value
            setValues((current) => ({ ...current, [field]: value }))
            setProblems((current) => current.filter((p) => p.field !== field && p.field !== 'form'))
          }}
        />
      )}
    </Field>
  )

  return (
    <form action={formAction} onSubmit={onSubmit} noValidate aria-label={`Edit ${name}`} className="space-y-4">
      <input type="hidden" name="debt_id" value={debtId} />
      {problemFor('form') ? (
        <p role="alert" className="rounded-xl bg-[var(--color-behind-soft)] p-3 text-sm text-[var(--color-behind)]">
          {problemFor('form')}
        </p>
      ) : null}

      <div className="grid grid-cols-2 gap-4 @2xl:grid-cols-[2fr_1fr_1fr_1fr]">
        <div className="col-span-2 @2xl:col-span-1">{box('name', 'Debt')}</div>
        <div className="col-span-2 @2xl:col-span-1">
          {box('balance', 'Balance', { mode: 'decimal' })}
          {lastChecked ? <BalanceChecked lastChecked={lastChecked} className="mt-1" /> : null}
        </div>
        {box('apr', 'Rate (%)', { mode: 'decimal', hint: rateHint })}
        {box('monthly_payment', 'Per month', { mode: 'decimal', placeholder: minimum, hint: `Blank pays the minimum, ${minimum}.` })}
      </div>

      <div className="grid grid-cols-2 gap-4 @2xl:grid-cols-[2fr_1fr_1fr_1fr]">
        <div className="col-span-2 @2xl:col-span-1">
          {box('link', "Link to the lender's site", { mode: 'url', placeholder: 'https://www.chase.com' })}
        </div>
        {initial.has_fee ? (
          <>
            {box('fee_amount', 'Annual fee', { mode: 'decimal' })}
            {box('fee_date', 'Next charged on', { type: 'date' })}
          </>
        ) : null}
      </div>

      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <button
          type="submit"
          disabled={pending}
          className="min-h-11 rounded-xl bg-[var(--color-accent)] px-4 text-sm font-medium text-[var(--color-on-fill)] disabled:opacity-60"
        >
          {pending ? 'Saving…' : 'Save'}
        </button>
        <button type="button" onClick={onClose} className="min-h-11 rounded-xl border border-[var(--color-line)] px-4 text-sm font-medium">
          Cancel
        </button>
        <Link
          href={`/debts/${debtId}?edit=1`}
          className="inline-flex min-h-11 items-center text-sm text-[var(--color-accent)] underline underline-offset-4"
        >
          Edit everything about it
        </Link>
      </div>
    </form>
  )
}
