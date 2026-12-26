/**
 * A card's annual fee (asked for by the household on Dec 26, 2026), against a
 * live database: the first fee starts one plan and later ones join it, the
 * card is where it is changed, and "It was charged" goes on the card and asks
 * for the usual move and payment.
 */

import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { and, eq } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/postgres-js'
import postgres from 'postgres'
import * as schema from '@/db/schema'
import { Engine } from '@/server/engine'
import { buildDueDatePrompts, buildWeeklyDigest } from '@/server/digest'

const url = process.env.DATABASE_URL
const describeDb = url ? describe : describe.skip

describeDb('annual fees', () => {
  let client: ReturnType<typeof postgres>
  let db: ReturnType<typeof drizzle<typeof schema>>
  let householdId: string
  let savingsId: string
  let sapphireId: string
  const on = (today: string) => new Engine({ householdId, actorUserId: null, db, today })
  const engine = () => on('2026-12-26')
  const card = (name: string) => ({
    name,
    category: 'consumer' as const,
    balanceCents: 0,
    aprBasisPoints: 2499,
    minPaymentRule: { type: 'fixed' as const, amountCents: 2500 },
  })
  const fee = (amountCents: number, nextOn: string, accountId: string | null = null) => ({ amountCents, nextOn, accountId })
  const parts = async () => (await engine().listLineItems()).filter((i) => i.state !== 'retired')
  const plans = async () => (await engine().listPackages()).filter((p) => p.state !== 'retired')

  beforeAll(() => {
    client = postgres(url!, { max: 4, prepare: false })
    db = drizzle(client, { schema })
  })
  afterAll(() => client.end())
  beforeEach(async () => {
    const [household] = await db.insert(schema.households).values({ name: `Fees ${crypto.randomUUID()}` }).returning()
    householdId = household!.id
    savingsId = (await engine().createReserveAccount({ name: 'Yearly bills', institutionLabel: 'Cap One' })).id
    sapphireId = (await engine().createDebt({ ...card('Sapphire'), annualFee: fee(9500, '2027-03-10', savingsId) })).id
  })

  it('starts one live plan with the first fee, and later ones join it in the same account', async () => {
    await engine().createDebt({ ...card('Gold'), annualFee: fee(32500, '2027-08-01') })
    expect(await plans()).toMatchObject([{ name: 'Credit Card Annual Fees', state: 'active', module: 'annual_fees' }])
    expect((await parts()).map((p) => [p.label, p.unitAmountCents, p.dueDate, p.reserveAccountId, p.state]).sort()).toEqual([
      ['Gold', 32500, '2027-08-01', savingsId, 'accruing'],
      ['Sapphire', 9500, '2027-03-10', savingsId, 'accruing'],
    ])
    const position = await engine().position()
    expect(position.plans[0]!.totalCents).toBe(42000)
    expect(position.accounts[0]!.neededPerWeekCents).toBeGreaterThan(0)
  })

  it('makes neither the card nor the plan when the first fee has nowhere to be kept', async () => {
    await engine().updateDebt(sapphireId, { annualFee: null })
    await engine().retirePackage((await plans())[0]!.id)
    await expect(engine().createDebt({ ...card('Gold'), annualFee: fee(32500, '2027-08-01') })).rejects.toThrow('Pick the account')
    expect((await engine().listDebts()).map((d) => d.name)).toEqual(['Sapphire'])
    expect(await plans()).toEqual([])
  })

  it('follows the card: amount, date, name; a term changed on its own leaves it be', async () => {
    await engine().updateDebt(sapphireId, { annualFee: fee(12500, '2026-04-10') })
    await engine().updateDebt(sapphireId, { name: 'Sapphire Preferred' })
    expect(await parts()).toMatchObject([{ label: 'Sapphire Preferred', unitAmountCents: 12500, dueDate: '2027-04-10' }])
    expect((await engine().debtHistory(sapphireId)).flatMap((h) => (h.kind === 'terms' ? h.changed : [])).sort()).toEqual([
      'annual fee',
      'name',
    ])
  })

  it('is changed only on the card; the plan still says where and since when it is saved', async () => {
    const [part] = await parts()
    await expect(engine().updateLineItem(part!.id, { unitAmountCents: 1 })).rejects.toThrow('on the card')
    await expect(engine().retireLineItem(part!.id)).rejects.toThrow('on the card')
    const other = (await engine().createReserveAccount({ name: 'Other', institutionLabel: 'Cap One' })).id
    await engine().updateLineItem(part!.id, { reserveAccountId: other, timelineStart: 'commit', timelineStartDate: null })
    expect(await parts()).toMatchObject([{ reserveAccountId: other, timelineStart: 'commit' }])
    // A later fee follows the plan to where it is kept now.
    expect(await engine().annualFeePlan()).toMatchObject({ accountId: other })
  })

  it('comes out of the plan when taken off, when the card is removed, and when it is no longer a card', async () => {
    await engine().updateDebt(sapphireId, { annualFee: null })
    expect(await parts()).toEqual([])
    // Put back, it joins the same plan.
    await engine().updateDebt(sapphireId, { annualFee: fee(9500, '2027-03-10') })
    expect(await plans()).toHaveLength(1)
    await engine().updateDebt(sapphireId, { category: 'auto' })
    expect(await parts()).toEqual([])
    await expect(engine().updateDebt(sapphireId, { annualFee: fee(9500, '2027-03-10') })).rejects.toThrow('Only a credit card')
    const gold = await engine().createDebt({ ...card('Gold'), annualFee: fee(32500, '2027-08-01') })
    await engine().removeDebt(gold.id)
    expect(await parts()).toEqual([])
  })

  it('asks "was it charged?" on its date; yes goes on the card and asks for the move and the payment', async () => {
    const due = on('2027-03-12')
    const [prompt] = await due.closeOutPrompts()
    expect(prompt).toMatchObject({ dueDate: '2027-03-10', needsCents: 9500, annualFee: { debtId: sapphireId, cardName: 'Sapphire' } })
    const input = { householdId, today: '2027-03-12', baseUrl: 'http://x', db }
    expect((await buildDueDatePrompts(input as never))[0]!.summary).toContain('Sapphire annual fee (2027) charged?')
    expect((await buildWeeklyDigest(input as never))!.body).toContain('Sapphire annual fee (2027)')

    // The date cannot be moved out from under the question.
    await expect(due.updateDebt(sapphireId, { annualFee: fee(9500, '2027-05-01') })).rejects.toThrow('first')

    await due.recordAnnualFeeCharged({ lineItemId: prompt!.lineItemId, roundDue: '2027-03-10' })
    expect(await due.closeOutPrompts()).toEqual([])
    const credit = (await due.view()).household.todos.filter((t) => t.from === 'credit').map((t) => t.todo)
    expect(credit).toMatchObject([
      { kind: 'move_to_bills', amountCents: 9500, fromAccountId: savingsId },
      { kind: 'pay_card', amountCents: 9500, debtId: sapphireId },
    ])
    expect((await due.listDebts())[0]).toMatchObject({ balanceCents: 0, onCardFromPlansCents: 9500 })
    expect((await due.annualFees()).get(sapphireId)!.nextOn).toBe('2028-03-10')
  })

  it('is finished by one charge whatever it came to, and by being waived', async () => {
    const due = on('2027-03-12')
    const [part] = await parts()
    await due.recordAnnualFeeCharged({ lineItemId: part!.id, roundDue: '2027-03-10', amountCents: 4500 })
    expect(await due.closeOutPrompts()).toEqual([])
    expect((await due.listDebts())[0]!.onCardFromPlansCents).toBe(4500)

    const next = on('2028-03-12')
    await next.finishRound({ lineItemId: part!.id, roundDue: '2028-03-10' })
    expect(await next.closeOutPrompts()).toEqual([])
    expect((await next.listDebts())[0]!.onCardFromPlansCents).toBe(4500)
  })

  it('can be charged before its date', async () => {
    const early = on('2027-03-06')
    const [part] = await parts()
    await early.recordAnnualFeeCharged({ lineItemId: part!.id, roundDue: '2027-03-10' })
    expect(await early.closeOutPrompts()).toEqual([])
    expect((await early.listLineItems())[0]!.dueDate).toBe('2028-03-10')
  })

  it('explains every part of it in the log', async () => {
    const kinds = await db
      .select({ kind: schema.events.kind, payload: schema.events.payload })
      .from(schema.events)
      .where(and(eq(schema.events.householdId, householdId), eq(schema.events.kind, 'debt_added')))
    expect(kinds[0]!.payload).toMatchObject({ terms: { annual_fee: { amount_cents: 9500, next_on: '2027-03-10' } } })
  })
})
