/** A card's annual fee: read from its part, and stated through its boxes. */

import { describe, expect, it } from 'vitest'
import { closeOutTitle } from '../closeout'
import { annualFeesOf, annualFeeValuesOf, parseAnnualFee, YEARLY, type AnnualFeeValues } from '../annual-fee'
import { EMPTY_DEBT_FORM, parseDebtForm } from '../debt-form'
import type { LineItem } from '../types'

const part: LineItem = {
  id: 'part',
  packageId: 'plan',
  label: 'Sapphire',
  unitAmountCents: 9500,
  quantity: 1,
  dueDate: '2027-03-10',
  reserveAccountId: 'savings',
  state: 'accruing',
  recurrence: YEARLY,
  timelineStart: 'last_occurrence',
  timelineStartDate: null,
  feeDebtId: 'card',
}
const typed: AnnualFeeValues = { has_fee: true, fee_amount: '95', fee_date: '2027-03-10', fee_account: 'savings' }

describe('the fee as it stands', () => {
  it('is its live part, and a part taken off is no fee', () => {
    expect(annualFeesOf([], [part], '2026-12-26').get('card')).toMatchObject({ amountCents: 9500, nextOn: '2027-03-10' })
    expect(annualFeesOf([], [{ ...part, state: 'retired' }], '2026-12-26').size).toBe(0)
  })

  it('says next year once its date has come, though the last one is still being asked about', () => {
    expect(annualFeesOf([], [part], '2027-03-10').get('card')!.nextOn).toBe('2028-03-10')
    expect(annualFeesOf([], [part], '2027-04-01').get('card')!.nextOn).toBe('2028-03-10')
  })
})

describe('the boxes', () => {
  const problems = (values: AnnualFeeValues, needsAccount: boolean) => {
    const found: string[] = []
    const fee = parseAnnualFee(values, { needsAccount }, (field) => found.push(field))
    return { fee, found }
  }

  it('reads a fee, and says each box that is wrong', () => {
    expect(problems(typed, true).fee).toEqual({ amountCents: 9500, nextOn: '2027-03-10', accountId: 'savings' })
    expect(problems({ ...typed, fee_amount: '0', fee_date: '2027-02-30', fee_account: '' }, true)).toEqual({
      fee: null,
      found: ['fee_amount', 'fee_date', 'fee_account'],
    })
    // Once there is a plan, the fee joins it and needs no account.
    expect(problems({ ...typed, fee_account: '' }, false).fee).toMatchObject({ accountId: null })
  })

  it('goes round: what is stored fills the boxes that state it', () => {
    const fee = annualFeesOf([], [part], '2026-12-26').get('card')!
    expect(problems(annualFeeValuesOf(fee), false).fee).toEqual({ amountCents: 9500, nextOn: '2027-03-10', accountId: null })
  })

  it('is on the debt form for a card, and ignored on any other kind', () => {
    const form = { ...EMPTY_DEBT_FORM, ...typed, name: 'X', balance: '0', apr: '24.99', min_amount: '25' }
    const card = parseDebtForm(form)
    expect(card.ok && card.input.annualFee).toMatchObject({ amountCents: 9500 })
    const car = parseDebtForm({ ...form, category: 'auto', fee_amount: '' })
    expect(car.ok && car.input.annualFee).toBeNull()
  })
})

it('names the fee after the card, with the round last', () => {
  const annualFee = { debtId: 'card', cardName: 'Sapphire' }
  expect(closeOutTitle({ label: 'Sapphire', annualFee })).toBe('Sapphire annual fee')
  expect(closeOutTitle({ label: 'Sapphire (2026)', annualFee })).toBe('Sapphire annual fee (2026)')
  expect(closeOutTitle({ label: 'Gas (2026)', annualFee: null })).toBe('Gas (2026)')
})
