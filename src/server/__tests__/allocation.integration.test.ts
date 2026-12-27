/**
 * Phase C acceptance (PRD §12): "an allocation run produces confirmable
 * instructions."
 */

import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { drizzle } from 'drizzle-orm/postgres-js'
import { eq } from 'drizzle-orm'
import postgres from 'postgres'
import * as schema from '@/db/schema'
import { Engine } from '@/server/engine'
import { INTAKE_CONTRACT_VERSION, instructionSentence } from '@/domain'

const url = process.env.DATABASE_URL
const describeDb = url ? describe : describe.skip

describeDb('allocation runs', () => {
  let client: ReturnType<typeof postgres>
  let db: ReturnType<typeof drizzle<typeof schema>>
  let householdId: string
  let engine: Engine
  const TODAY = '2026-09-19'

  beforeAll(async () => {
    client = postgres(url!, { max: 4, prepare: false })
    db = drizzle(client, { schema })
    const [household] = await db
      .insert(schema.households)
      .values({ name: `Alloc ${crypto.randomUUID()}` })
      .returning()
    householdId = household!.id
    engine = new Engine({ householdId, actorUserId: null, db, today: TODAY })

    await engine.createReserveAccount({
      name: 'Long Term Savings',
      institutionLabel: 'Capital One 360 — Long Term Savings',
    })
  })

  afterAll(async () => {
    if (householdId) {
      await db.delete(schema.lineItems).where(eq(schema.lineItems.householdId, householdId))
      await db.delete(schema.packages).where(eq(schema.packages.householdId, householdId))
      await db
        .delete(schema.reserveAccounts)
        .where(eq(schema.reserveAccounts.householdId, householdId))
    }
    await client?.end()
  })

  it('previews without recording anything', async () => {
    const plan = await engine.previewAllocation(250000)
    expect(plan.netCents).toBe(215000)
    expect(await engine.outstandingInstructions()).toHaveLength(0)
  })

  it('turns one number into separately confirmable instructions', async () => {
    const { plan, instructionIds } = await engine.runAllocation({ floorCents: 250000 })

    expect(plan.netCents).toBe(215000)
    // debt, two lifestyle halves, long-term savings, emergency
    expect(instructionIds).toHaveLength(5)

    const outstanding = await engine.outstandingInstructions()
    expect(outstanding).toHaveLength(5)
    expect(outstanding.some((i) => i.type === 'debt_payment' && i.amountCents === 107500)).toBe(true)
  })

  it('names the real reserve account when one matches the destination', async () => {
    const outstanding = await engine.outstandingInstructions()
    const longTerm = outstanding.find((i) => i.targetLabel === 'Long Term Savings')
    expect(longTerm).toBeDefined()
    expect(longTerm!.amountCents).toBe(32250)

    const accounts = await engine.listReserveAccounts()
    // It points at the account's id, not a placeholder string.
    expect(longTerm!.targetId).toBe(accounts[0]!.id)
  })

  it('splits the fun money into two dated halves', async () => {
    const halves = (await engine.outstandingInstructions()).filter(
      (i) => i.targetLabel === 'Fun money',
    )
    expect(halves).toHaveLength(2)
    expect(halves.reduce((s, h) => s + h.amountCents, 0)).toBe(53750)
    expect(halves.map((h) => h.availableOn).sort()).toEqual(['2026-09-19', '2026-10-03'])
    // The first is for now; the second is held back, says its day, and is
    // not counted as waiting until that day comes.
    const [first, second] = [...halves].sort((a, b) => a.availableOn!.localeCompare(b.availableOn!))
    expect(first).toMatchObject({ dueNow: true, purpose: 'share_out' })
    expect(second).toMatchObject({ dueNow: false, ageInDays: 0 })
    expect(instructionSentence(first!)).toBe('Move $268.75 into Fun money, its share of what was spare.')
    expect(instructionSentence(second!)).toBe('On 2026-10-03, move $268.75 into Fun money.')
    expect(second!.note).toContain('held back')
  })

  it('records the run as one event with the whole split', async () => {
    const rows = (
      await db.select().from(schema.events).where(eq(schema.events.kind, 'allocation_entered'))
    ).filter((r) => r.householdId === householdId)

    expect(rows).toHaveLength(1)
    const payload = rows[0]!.payload as {
      floor_cents: number
      buffer_cents: number
      net_cents: number
      splits: { destination: string; amount_cents: number }[]
      instruction_set: string[]
    }
    expect(payload.floor_cents).toBe(250000)
    expect(payload.buffer_cents).toBe(35000)
    expect(payload.net_cents).toBe(215000)
    expect(payload.splits.reduce((s, x) => s + x.amount_cents, 0)).toBe(215000)
    expect(payload.instruction_set).toHaveLength(5)
  })

  it('confirming one instruction leaves the others outstanding', async () => {
    const before = await engine.outstandingInstructions()
    await engine.confirmInstruction({ instructionId: before[0]!.instructionId })
    expect(await engine.outstandingInstructions()).toHaveLength(before.length - 1)
  })

  it('shares one run out by its own split and leaves the usual one alone', async () => {
    const usual = await engine.allocationRules()
    const percents: Record<string, number> = { debt: 0, lifestyle: 0, long_term_savings: 60, emergency: 40 }
    const rules = usual.map((r) => ({ ...r, percent: percents[r.destination]! }))
    const { plan, instructionIds } = await engine.runAllocation({ floorCents: 135000, rules })
    expect(plan.shares.map((s) => s.amountCents)).toEqual([0, 0, 60000, 40000])
    expect(instructionIds).toHaveLength(2)
    expect(await engine.allocationRules()).toEqual(usual)
    // Taken back, so the tests after this one start where they did.
    for (const instructionId of instructionIds) await engine.endInstruction({ instructionId })
  })

  it('lets the fun money go all at once when asked, as one move for now', async () => {
    const { instructionIds } = await engine.runAllocation({ floorCents: 250000, funMoney: 'once' })
    const fun = (await engine.outstandingInstructions()).filter(
      (i) => instructionIds.includes(i.instructionId) && i.targetLabel === 'Fun money',
    )
    expect(fun).toHaveLength(1)
    expect(fun[0]).toMatchObject({ amountCents: 53750, dueNow: true, note: 'All of the fun money, available now.' })
    for (const instructionId of instructionIds) await engine.endInstruction({ instructionId })
  })

  it('records nothing when the floor does not clear the buffer', async () => {
    const before = (await engine.outstandingInstructions()).length
    const { plan, instructionIds } = await engine.runAllocation({ floorCents: 30000 })
    expect(plan.netCents).toBe(0)
    expect(instructionIds).toHaveLength(0)
    expect(await engine.outstandingInstructions()).toHaveLength(before)
  })

  it('covers what is short first, off the top, and splits the rest', async () => {
    // Since D35 a plan is short when its account needs a one-time move: money
    // the weekly transfer cannot put there in time for something due soon (a
    // gap the transfer can close is a transfer change, and takes no spare
    // money). In Long Term Savings: $500 of gutters due Sat 3 Oct, two
    // transfers away, and a $2,500 roof due Sat 18 Sep 2027, 52 away. The
    // commit said $400 was set aside; a count today finds $100, and the count
    // is what the account holds. The weekly amount W and the move M solve
    //     W = (300000 − 10000 − M) / 52   and   50000 − 10000 − M − 2W = 0
    // so M = $300 and W = $50. On $50 a week, 3 Oct has $200 for the $500
    // due: $300 short, which the move exactly covers ($3,000 by 2027 too).
    // Cover it, then share the rest by the rules.
    const [account] = await engine.listReserveAccounts()
    const created = await engine.createPackageFromIntake({
      contract_version: INTAKE_CONTRACT_VERSION,
      package: { name: 'Roof fund' },
      line_items: [
        { label: 'Gutters', unit_amount: '500', due_date: '2026-10-03', reserve_account: account!.id },
        { label: 'Roof', unit_amount: '2500', due_date: '2027-09-18', reserve_account: account!.id },
      ],
    })
    if (!created.ok) throw new Error(JSON.stringify(created.problems))
    await engine.commitPackage(created.packageId, { openingCents: 40000 })
    await engine.confirmBalance({ reserveAccountId: account!.id, amountCents: 10000 })

    // The first share-out's moves into this account are still open: money on
    // its way (D56 (2)), so nothing here is short while they are...
    const openIn = (await engine.outstandingInstructions()).filter(
      (i) => i.type === 'one_time_move' && i.targetId === account!.id,
    )
    expect(openIn.reduce((t, i) => t + i.amountCents, 0)).toBeGreaterThanOrEqual(30000)
    expect(await engine.shortfalls()).toEqual([])
    // ... and once they are withdrawn ("Not doing this"), it is asked for again.
    for (const i of openIn) await engine.endInstruction({ instructionId: i.instructionId })

    // Until the bank's transfer is known the account is not judged, but the
    // move the suggested $50 depends on is asked for already, and it is what
    // a share-out can cover.
    expect(await engine.shortfalls()).toEqual([
      expect.objectContaining({ kind: 'plan', targetId: account!.id, shortCents: 30000 }),
    ])
    const asks = (await engine.position()).todos
    expect(asks).toEqual([
      expect.objectContaining({ kind: 'set_transfer', reason: 'confirm', toCents: 5000 }),
      expect.objectContaining({ kind: 'move_in', amountCents: 30000, byDate: '2026-10-03' }),
    ])
    await engine.confirmTransfer({ reserveAccountId: account!.id, perWeekCents: 5000 })

    const lts = (await engine.position()).accounts.find((a) => a.account.id === account!.id)!
    expect(lts.money.totalCents).toBe(10000)
    expect(lts.weeklyExactCents).toBe(5000)
    expect(lts.short).toEqual({ on: '2026-10-03', byCents: 30000 })
    expect(lts.oneTimeMove).toEqual({ amountCents: 30000, byDate: '2026-10-03' })

    const short = await engine.shortfalls()
    expect(short).toEqual([
      expect.objectContaining({ kind: 'plan', targetId: account!.id, shortCents: 30000 }),
    ])

    const cover = await engine.chosenShortfalls([`plan:${account!.id}`, 'plan:not-a-real-one'])
    expect(cover).toHaveLength(1)

    const before = (await engine.outstandingInstructions()).length
    const { plan, instructionIds } = await engine.runAllocation({ floorCents: 100000, cover })
    expect(plan.netCents).toBe(65000)
    expect(plan.topUpCents).toBe(30000)
    expect(plan.splitCents).toBe(35000)
    expect(plan.shares.reduce((sum, s) => sum + s.amountCents, 0)).toBe(35000)

    const outstanding = await engine.outstandingInstructions()
    expect(outstanding.length - before).toBe(instructionIds.length)
    const topUp = outstanding.find(
      (i) => i.type === 'one_time_move' && i.targetId === account!.id && i.amountCents === 30000,
    )
    expect(topUp).toBeDefined()
    expect(topUp!.note).toContain('short')

    // While the cover is open it stands in for the move the position would
    // ask for: the same $300 is never on the list twice, nor offered again.
    const whileOpen = await engine.position()
    expect(whileOpen.accounts.find((a) => a.account.id === account!.id)!.oneTimeMove).toBeNull()
    expect(whileOpen.todos.filter((t) => t.kind === 'move_in' && t.accountId === account!.id)).toEqual([])
    expect((await engine.shortfalls()).filter((s) => s.kind === 'plan')).toEqual([])

    // Not enough to cover it all: it takes what there is, and nothing is split.
    const partial = await engine.previewAllocation(50000, undefined, cover)
    expect(partial.topUps[0]!.amountCents).toBe(15000)
    expect(partial.splitCents).toBe(0)

    // Once the cover is marked done the account holds it until the next
    // count (D34): $400 plus two $50 transfers is the $500 due on 3 Oct, so
    // it is short no more and nothing is asked of spare money for it.
    await engine.confirmInstruction({ instructionId: topUp!.instructionId })
    expect((await engine.shortfalls()).filter((s) => s.kind === 'plan')).toEqual([])
    const covered = (await engine.position()).accounts.find((a) => a.account.id === account!.id)!
    expect(covered.money.totalCents).toBe(40000)
    expect(covered.status).toBe('on_track')
    expect(covered.oneTimeMove).toBeNull()
  })

  describe('the order of operations, end to end (PRD §6)', () => {
    it('covers a deal cliff once, then sends the debt share where it still costs something', async () => {
      // The user's card and the next one down: $5,775.42 at 0% until 31 Mar
      // 2028 at $303 a month leaves $321.42 for the full 30.49%; the other
      // card is a plain 20.49%.
      const shield = await engine.createDebt({
        name: 'US Bank Shield 9795 (Balance Transfer)',
        category: 'consumer',
        balanceCents: 577542,
        aprBasisPoints: 3049,
        minPaymentRule: { type: 'percent_with_floor', basisPoints: 100, floorCents: 30300 },
        promoRules: [{ rateBasisPoints: 0, appliesTo: 'full', untilDate: '2028-03-31' }],
      })
      const altitude = await engine.createDebt({
        name: 'Altitude Reserve',
        category: 'consumer',
        balanceCents: 719966,
        aprBasisPoints: 2049,
        minPaymentRule: { type: 'percent_with_floor', basisPoints: 100, floorCents: 3000 },
      })

      const short = await engine.shortfalls()
      const cliff = short.find((s) => s.kind === 'debt' && s.targetId === shield.id)
      expect(cliff?.shortCents).toBe(32142)

      const cover = await engine.chosenShortfalls([`debt:${shield.id}`])
      const { plan, instructionIds } = await engine.runAllocation({ floorCents: 430000, cover })
      expect(plan.topUpCents).toBe(32142)
      expect(plan.splitCents).toBe(430000 - 35000 - 32142)

      const mine = (await engine.outstandingInstructions()).filter((i) =>
        instructionIds.includes(i.instructionId),
      )
      expect(mine).toHaveLength(instructionIds.length)
      const toShield = mine.filter((i) => i.type === 'debt_payment' && i.targetId === shield.id)
      const toAltitude = mine.filter((i) => i.type === 'debt_payment' && i.targetId === altitude.id)
      // The cliff is covered exactly once, by the first step...
      expect(toShield.map((i) => i.amountCents)).toEqual([32142])
      // ...and the debt share, seeing the card as a deal again, goes to the
      // card that actually costs something.
      expect(toAltitude).toHaveLength(1)
      expect(toAltitude[0]!.amountCents).toBe(plan.shares.find((s) => s.destination === 'debt')!.amountCents)

      await engine.removeDebt(shield.id)
      await engine.removeDebt(altitude.id)
    })

    it('reports the debt share as left over when every debt is a deal it is on track to clear', async () => {
      const onTrack = await engine.createDebt({
        name: 'Furniture deal',
        category: 'consumer',
        balanceCents: 240000,
        aprBasisPoints: 2899,
        minPaymentRule: { type: 'fixed', amountCents: 6000 },
        plannedPaymentCents: 60000,
        promoRules: [{ rateBasisPoints: 0, appliesTo: 'full', untilDate: '2027-03-01' }],
      })
      expect((await engine.shortfalls()).some((s) => s.targetId === onTrack.id)).toBe(false)

      const { plan, instructionIds } = await engine.runAllocation({ floorCents: 100000, cover: [] })
      const mine = (await engine.outstandingInstructions()).filter((i) =>
        instructionIds.includes(i.instructionId),
      )
      expect(mine.some((i) => i.type === 'debt_payment')).toBe(false)
      const leftOver = mine.find((i) => i.type === 'one_time_move' && i.targetId === 'debt')
      expect(leftOver?.amountCents).toBe(plan.shares.find((s) => s.destination === 'debt')!.amountCents)
      expect(leftOver?.note).toContain('on track to clear')
      await engine.removeDebt(onTrack.id)
    })
  })
})
