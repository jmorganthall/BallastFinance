'use client'

/** A card's annual fee: its boxes on the debt's form. */

import {
  ANNUAL_FEES_PLAN_NAME,
  type AnnualFeeField,
  type AnnualFeeSetup,
  type AnnualFeeValues,
} from '@/domain/annual-fee'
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
