/**
 * A card's annual fee, asked for by the household on Dec 26, 2026.
 *
 * The fee is a part of one plan, "Credit Card Annual Fees": a part that comes
 * round every year, linked to its card (`LineItem.feeDebtId`). That part is the
 * only stored copy, so there is nothing to keep in step: the card's form and
 * page read it from here and write it through the engine, and the plan's page
 * shows it with its amount and date locked. Saving for it, its status and its
 * bar are the position's, like any part.
 *
 * On its date the question is "was it charged?". Yes is a spend that went on
 * the card (paid on credit, `credit.ts`), so This week asks for the usual move
 * and payment; a waived fee finishes the round and its money stays put.
 *
 * Pure.
 */

import { assertCivilDate, type CivilDate } from './dates'
import { parseAmountOrNull, type Cents } from './money'
import { rollToFuture, type Recurrence } from './recurrence'
import { lineItemTotalCents, type Id, type LineItem, type Package } from './types'

/** The `module` on the plan, which is how it is found whatever it is renamed to. */
export const ANNUAL_FEES_MODULE = 'annual_fees'
export const ANNUAL_FEES_PLAN_NAME = 'Credit Card Annual Fees'
export const YEARLY: Recurrence = { every: 1, unit: 'year' }

/** A card's annual fee as it stands, read from its part. */
export interface AnnualFee {
  debtId: Id
  lineItemId: Id
  packageId: Id
  planName: string
  amountCents: Cents
  /** The next time it is charged: after today, past a round still being asked about. */
  nextOn: CivilDate
}

/** The fee as a person states it. */
export interface AnnualFeeInput {
  amountCents: Cents
  nextOn: CivilDate
  /** Where its money is kept; only the first fee says, and later ones join it. */
  accountId: Id | null
}

/** The plan a fee joins, and where that plan's money is kept. */
export interface AnnualFeePlan {
  packageId: Id
  name: string
  accountId: Id
  accountName: string
}

/** What a form offering a fee needs: the plan it joins or, before the first, the accounts that can start it. */
export interface AnnualFeeSetup {
  plan: AnnualFeePlan | null
  accounts: { id: Id; name: string }[]
}

/** Every card's annual fee, by the card's id. A fee taken off is a retired part, and not here. */
export function annualFeesOf(
  packages: readonly Package[],
  lineItems: readonly LineItem[],
  today: CivilDate,
): Map<Id, AnnualFee> {
  const planNames = new Map(packages.map((p) => [p.id, p.name]))
  return new Map(
    lineItems.flatMap((item): [Id, AnnualFee][] =>
      item.feeDebtId && item.state !== 'retired'
        ? [
            [
              item.feeDebtId,
              {
                debtId: item.feeDebtId,
                lineItemId: item.id,
                packageId: item.packageId,
                planName: planNames.get(item.packageId) ?? ANNUAL_FEES_PLAN_NAME,
                amountCents: lineItemTotalCents(item),
                nextOn: rollToFuture(item.dueDate, item.recurrence, today),
              },
            ],
          ]
        : [],
    ),
  )
}

/** One card's fee, or null when it has none. */
export function annualFeeFor(fees: ReadonlyMap<Id, AnnualFee>, debtId: Id): AnnualFee | null {
  return fees.get(debtId) ?? null
}

/** The live annual fees plan and the account its newest fee is kept in, or null when there is none. */
export function annualFeePlanOf(
  packages: readonly Package[],
  lineItems: readonly LineItem[],
  accountNames: ReadonlyMap<Id, string>,
): AnnualFeePlan | null {
  const plan = packages.find((p) => p.module === ANNUAL_FEES_MODULE && p.state === 'active')
  if (!plan) return null
  const parts = lineItems.filter((item) => item.packageId === plan.id)
  // A plan whose every fee was taken off still knows where they were kept.
  const kept = parts.find((item) => item.state !== 'retired') ?? parts[0]
  if (!kept) return null
  return {
    packageId: plan.id,
    name: plan.name,
    accountId: kept.reserveAccountId,
    accountName: accountNames.get(kept.reserveAccountId) ?? 'An account since removed',
  }
}

/** The fee as the card's debt_added / debt_updated event records it. */
export function annualFeeRecord(fee: { amountCents: Cents; nextOn: CivilDate } | null) {
  return fee ? { amount_cents: fee.amountCents, next_on: fee.nextOn } : null
}
export type AnnualFeeRecord = ReturnType<typeof annualFeeRecord>

// ---------------------------------------------------------------- the form

/** Exactly what the fee's boxes hold, as typed: the same on the debt's form and on its page. */
export interface AnnualFeeValues {
  has_fee: boolean
  fee_amount: string
  fee_date: string
  fee_account: string
}

export type AnnualFeeField = keyof AnnualFeeValues

export function parseAnnualFee(
  values: AnnualFeeValues,
  options: { needsAccount: boolean },
  problem: (field: AnnualFeeField, message: string) => void,
): AnnualFeeInput | null {
  const amountCents = parseAmountOrNull(values.fee_amount)
  const amountOk = amountCents !== null && amountCents > 0
  if (!amountOk) problem('fee_amount', 'Enter the fee as an amount, like 95.')

  let nextOn: CivilDate | null = null
  try {
    assertCivilDate(values.fee_date.trim())
    nextOn = values.fee_date.trim() as CivilDate
  } catch {
    problem('fee_date', 'Pick the date it is charged.')
  }

  const accountId = values.fee_account.trim() || null
  const accountOk = !options.needsAccount || accountId !== null
  if (!accountOk) problem('fee_account', 'Pick the account its money is kept in.')

  if (!amountOk || !nextOn || !accountOk) return null
  return { amountCents, nextOn, accountId }
}

/** The message under one of a form's boxes, if it has a problem. */
export function problemMessage(
  problems: readonly { field: string; message: string }[],
  field: string,
): string | undefined {
  return problems.find((p) => p.field === field)?.message
}

/** A stored fee, as the boxes would show it. */
export function annualFeeValuesOf(fee: AnnualFee | null): AnnualFeeValues {
  return fee
    ? { has_fee: true, fee_amount: (fee.amountCents / 100).toFixed(2), fee_date: fee.nextOn, fee_account: '' }
    : { has_fee: false, fee_amount: '', fee_date: '', fee_account: '' }
}
