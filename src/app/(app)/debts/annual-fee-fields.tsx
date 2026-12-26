'use client'

/**
 * A card's annual fee: the same boxes on the debt's form and on its own page,
 * where a card at $0 (off the payoff order, so with no form there) has its.
 */

import { useActionState, useEffect, useState, type FormEvent } from 'react'
import {
  ANNUAL_FEES_PLAN_NAME,
  parseAnnualFee,
  problemMessage,
  type AnnualFeeField,
  type AnnualFeeSetup,
  type AnnualFeeValues,
} from '@/domain/annual-fee'
import { setAnnualFeeAction, type DebtFormState } from '@/server/actions'
import { Field } from './field'

export function AnnualFeeFields({
  values,
  set,
  problemFor,
  fees,
}: {
  values: AnnualFeeValues
  set: (field: Exclude<AnnualFeeField, 'has_fee'>, value: string) => void
  problemFor: (field: AnnualFeeField) => string | undefined
  fees: AnnualFeeSetup
}) {
  return (
    <>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <Field label="Annual fee" problem={problemFor('fee_amount')}>
          {(a) => (
            <input
              {...a}
              name="fee_amount"
              inputMode="decimal"
              autoComplete="off"
              value={values.fee_amount}
              onChange={(e) => set('fee_amount', e.target.value)}
              placeholder="95"
            />
          )}
        </Field>
        <Field
          label="Next charged on"
          problem={problemFor('fee_date')}
          hint="Only know when it was last charged? Pick that date, and the next is a year on."
        >
          {(a) => (
            <input
              {...a}
              name="fee_date"
              type="date"
              value={values.fee_date}
              onChange={(e) => set('fee_date', e.target.value)}
            />
          )}
        </Field>
      </div>
      {fees.plan === null ? (
        <Field
          label="Keep its money in"
          problem={problemFor('fee_account')}
          hint={
            fees.accounts.length === 0
              ? 'There is no savings account to keep it in yet. Add one under Settings first.'
              : `This starts a plan called ${ANNUAL_FEES_PLAN_NAME}. Every card's fee you add later joins it.`
          }
        >
          {(a) => (
            <select {...a} name="fee_account" value={values.fee_account} onChange={(e) => set('fee_account', e.target.value)}>
              <option value="">Pick the account</option>
              {fees.accounts.map((account) => (
                <option key={account.id} value={account.id}>
                  {account.name}
                </option>
              ))}
            </select>
          )}
        </Field>
      ) : (
        <p className="text-xs text-[var(--color-ink-soft)]">
          Saved a little each week in {fees.plan.accountName}, as part of {fees.plan.name}.
        </p>
      )}
    </>
  )
}

const INITIAL: DebtFormState = { problems: [], saved: 0 }

/** The fee on its own, on the debt's page. */
export function AnnualFeeForm({ debtId, initial, fees }: { debtId: string; initial: AnnualFeeValues; fees: AnnualFeeSetup }) {
  const [state, formAction, pending] = useActionState(setAnnualFeeAction, INITIAL)
  const [values, setValues] = useState({ ...initial, has_fee: true })
  const [problems, setProblems] = useState<DebtFormState['problems']>([])

  useEffect(() => setProblems(state.problems), [state.problems])
  // Once saved, the boxes are what is stored: empty again when the fee was taken off.
  useEffect(() => {
    if (state.saved > 0) setValues({ ...initial, has_fee: true })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state.saved, initial.fee_amount, initial.fee_date])

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    const pressed = event.nativeEvent instanceof SubmitEvent ? event.nativeEvent.submitter : null
    if (pressed instanceof HTMLButtonElement && pressed.name === 'take_off') return
    const found: DebtFormState['problems'] = []
    parseAnnualFee(values, { needsAccount: fees.plan === null }, (field, message) => found.push({ field, message }))
    if (found.length === 0) return
    event.preventDefault()
    setProblems(found)
    const box = event.currentTarget.elements.namedItem(found[0]!.field)
    if (box instanceof HTMLElement) box.focus()
  }

  const formProblem = problemMessage(problems, 'form')
  return (
    <form action={formAction} onSubmit={onSubmit} noValidate className="mt-4 space-y-4">
      <input type="hidden" name="debt_id" value={debtId} />
      {formProblem ? (
        <p role="alert" className="rounded-xl bg-[var(--color-behind-soft)] p-3 text-sm text-[var(--color-behind)]">
          {formProblem}
        </p>
      ) : null}
      {state.saved > 0 && problems.length === 0 ? (
        <p role="status" className="rounded-xl bg-[var(--color-ahead-soft)] p-3 text-sm text-[var(--color-ahead)]">
          {initial.has_fee ? 'Saved. The weekly amount has been worked out again.' : 'Taken off, and out of the plan.'}
        </p>
      ) : null}
      <AnnualFeeFields
        values={values}
        set={(field, value) => {
          setValues((current) => ({ ...current, [field]: value }))
          setProblems((current) => current.filter((p) => p.field !== field && p.field !== 'form'))
        }}
        problemFor={(field) => problemMessage(problems, field)}
        fees={fees}
      />
      <div className="flex flex-wrap gap-2">
        <button
          type="submit"
          disabled={pending}
          className="min-h-11 rounded-xl bg-[var(--color-accent)] px-4 text-sm font-medium text-[var(--color-on-fill)] disabled:opacity-60"
        >
          {pending ? 'Saving…' : initial.has_fee ? 'Save the fee' : 'Add the fee'}
        </button>
        {initial.has_fee ? (
          <button
            type="submit"
            name="take_off"
            value="1"
            disabled={pending}
            title="Its part comes out of the plan. What is already saved stays in the account."
            className="min-h-11 rounded-xl border border-[var(--color-line)] px-4 text-sm font-medium disabled:opacity-60"
          >
            It has no annual fee now
          </button>
        ) : null}
      </div>
    </form>
  )
}
