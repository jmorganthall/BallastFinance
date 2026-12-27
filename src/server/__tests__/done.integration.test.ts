/**
 * Done, Done lately and Undo on This week (PRD D62), against a live database.
 *
 * A Done records the to-do it was shown, once: a second press on a page
 * opened before the first records nothing and names who got there first.
 * Undo puts every figure back exactly as it was, either spouse may press it
 * on a shared account, only the owner on an individual one, and never once
 * the account has been counted since. Each test gets its own household.
 */

import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { drizzle } from 'drizzle-orm/postgres-js'
import { and, eq } from 'drizzle-orm'
import postgres from 'postgres'
import * as schema from '@/db/schema'
import { Engine } from '@/server/engine'
import { INTAKE_CONTRACT_VERSION, newestPressOn, todoKey } from '@/domain'

const url = process.env.DATABASE_URL
const describeDb = url ? describe : describe.skip

describeDb('Done and Undo on This week (D62)', () => {
  let client: ReturnType<typeof postgres>
  let db: ReturnType<typeof drizzle<typeof schema>>
  // Saturday, a transfer day.
  const TODAY = '2026-11-14'

  beforeAll(() => {
    client = postgres(url!, { max: 4, prepare: false })
    db = drizzle(client, { schema })
  })
  afterAll(async () => {
    await client?.end()
  })

  /** A household with a shared account and Josh's own, each with a plan and no transfer told to Ballast yet. */
  async function household() {
    const [h] = await db.insert(schema.households).values({ name: `Done ${crypto.randomUUID()}` }).returning()
    const householdId = h!.id
    const member = async (email: string) => {
      const [u] = await db
        .insert(schema.users)
        .values({ issuer: 'https://accounts.google.com', subject: crypto.randomUUID(), email })
        .returning()
      await db.insert(schema.householdMembers).values({ userId: u!.id, householdId })
      return u!.id
    }
    const joshId = await member(`josh-${crypto.randomUUID()}@example.com`)
    const shelbyId = await member(`shelby-${crypto.randomUUID()}@example.com`)
    const josh = new Engine({ householdId, actorUserId: joshId, db, today: TODAY })
    const shelby = new Engine({ householdId, actorUserId: shelbyId, db, today: TODAY })
    const sharedId = (await josh.createReserveAccount({ name: 'Shared', institutionLabel: 'Cap One' })).id
    const mineId = (await josh.createReserveAccount({ name: 'Mine', institutionLabel: 'Cap One', scope: 'individual' })).id
    for (const [name, accountId, due] of [
      ['Trip', sharedId, '2027-01-16'],
      ['Gift', mineId, '2027-03-06'],
    ] as const) {
      const created = await josh.createPackageFromIntake({
        contract_version: INTAKE_CONTRACT_VERSION,
        package: { name },
        line_items: [{ label: name, unit_amount: '1200', due_date: due, reserve_account: accountId }],
      })
      if (!created.ok) throw new Error(JSON.stringify(created.problems))
      await josh.commitPackage(created.packageId)
    }
    await josh.confirmBalance({ reserveAccountId: sharedId, amountCents: 0 })
    await josh.confirmBalance({ reserveAccountId: mineId, amountCents: 0 })
    const eventCount = async () =>
      (await db.select().from(schema.events).where(eq(schema.events.householdId, householdId))).length
    const transferTodo = async (accountId: string) => {
      const todo = (await josh.position()).todos.find((t) => t.kind === 'set_transfer' && t.accountId === accountId)
      if (!todo || todo.kind !== 'set_transfer') throw new Error('expected a transfer to-do')
      return todo
    }
    return { householdId, joshId, shelbyId, josh, shelby, sharedId, mineId, eventCount, transferTodo }
  }

  it('records the to-do it was shown, and Undo puts every figure back exactly', async () => {
    const { josh, shelby, sharedId, joshId, transferTodo } = await household()
    const before = await josh.position()
    const todo = await transferTodo(sharedId)

    const done = await josh.markTodoDone({ key: todoKey(todo), amountCents: todo.toCents, seenPressId: null })
    expect(done.status).toBe('recorded')
    if (done.status !== 'recorded') return
    expect(done.newTodoKeys).not.toContain(todoKey(todo))
    const moved = await josh.position()
    expect(moved.todos.map(todoKey)).not.toContain(todoKey(todo))

    // Shelby sees it under Done lately, with who pressed it, and may undo it.
    const [press] = await shelby.donePresses()
    expect(press).toMatchObject({ groupId: done.groupId, actorUserId: joshId, accountIds: [sharedId], undoable: true })
    await shelby.undoDone(done.groupId)

    expect(await josh.position()).toEqual(before)
    expect(await josh.donePresses()).toEqual([])
    // Nothing is left waiting as an open ask either.
    expect((await josh.view()).household.todos.filter((t) => t.from === 'ask')).toEqual([])
  })

  it('records nothing for a second press on a page opened before the first, and names who did it', async () => {
    const { josh, shelby, sharedId, joshId, eventCount, transferTodo } = await household()
    const todo = await transferTodo(sharedId)
    await josh.markTodoDone({ key: todoKey(todo), amountCents: todo.toCents, seenPressId: null })
    const events = await eventCount()

    const second = await shelby.markTodoDone({ key: todoKey(todo), amountCents: todo.toCents, seenPressId: null })
    expect(second.status).toBe('already')
    if (second.status !== 'already') return
    expect(second.press?.actorUserId).toBe(joshId)
    expect(await eventCount()).toBe(events)
  })

  it('lets only the owner undo on an individual account', async () => {
    const { josh, shelby, mineId, transferTodo } = await household()
    const todo = await transferTodo(mineId)
    const done = await josh.markTodoDone({ key: todoKey(todo), amountCents: todo.toCents, seenPressId: null })
    if (done.status !== 'recorded') throw new Error('expected it recorded')
    await expect(shelby.undoDone(done.groupId)).rejects.toThrow(/belongs to someone else/)
    await josh.undoDone(done.groupId)
    expect(await josh.donePresses()).toEqual([])
  })

  it('offers no Undo once the account has been counted since', async () => {
    const { josh, sharedId, transferTodo } = await household()
    const todo = await transferTodo(sharedId)
    const done = await josh.markTodoDone({ key: todoKey(todo), amountCents: todo.toCents, seenPressId: null })
    if (done.status !== 'recorded') throw new Error('expected it recorded')
    await josh.confirmBalance({ reserveAccountId: sharedId, amountCents: 5000 })
    const [press] = await josh.donePresses()
    expect(press!.undoable).toBe(false)
    await expect(josh.undoDone(done.groupId)).rejects.toThrow(/can no longer be undone/)
  })

  it('records an undo as an event, never an edit', async () => {
    const { householdId, josh, sharedId, transferTodo } = await household()
    const todo = await transferTodo(sharedId)
    const done = await josh.markTodoDone({ key: todoKey(todo), amountCents: todo.toCents, seenPressId: null })
    if (done.status !== 'recorded') throw new Error('expected it recorded')
    await josh.undoDone(done.groupId)
    const undos = await db
      .select()
      .from(schema.events)
      .where(and(eq(schema.events.householdId, householdId), eq(schema.events.kind, 'event_undone')))
    expect(undos).toHaveLength(1)
    expect(undos[0]!.payload).toMatchObject({ group_id: done.groupId, kind: 'instruction_issued' })
  })

  /** Soon is Short by $500 and Later has $500 to spare, with a plan's charge waiting on a card (paid on credit). */
  async function shortHousehold() {
    const h = await household()
    const { josh } = h
    const soonId = (await josh.createReserveAccount({ name: 'Soon', institutionLabel: 'Cap One' })).id
    const laterId = (await josh.createReserveAccount({ name: 'Later', institutionLabel: 'Cap One' })).id
    for (const [name, accountId, due] of [
      ['Due soon', soonId, '2026-11-26'],
      ['Due later', laterId, '2028-11-11'],
    ] as const) {
      const created = await josh.createPackageFromIntake({
        contract_version: INTAKE_CONTRACT_VERSION,
        package: { name },
        line_items: [{ label: name, unit_amount: '500', due_date: due, reserve_account: accountId }],
      })
      if (!created.ok) throw new Error(JSON.stringify(created.problems))
      await josh.commitPackage(created.packageId)
    }
    await josh.confirmBalance({ reserveAccountId: soonId, amountCents: 0 })
    await josh.confirmBalance({ reserveAccountId: laterId, amountCents: 100000 })
    await josh.confirmTransfer({ reserveAccountId: soonId, perWeekCents: 0 })
    await josh.confirmTransfer({ reserveAccountId: laterId, perWeekCents: 0 })
    const cardId = (
      await josh.createDebt({
        name: 'Card',
        category: 'consumer',
        balanceCents: 100000,
        balanceAsOf: TODAY,
        aprBasisPoints: 2499,
        minPaymentRule: { type: 'fixed', amountCents: 4000 },
      })
    ).id
    const gift = (await josh.listLineItems()).find((li) => li.reserveAccountId === h.mineId)!
    await josh.recordSpend({ lineItemId: gift.id, amountCents: 1000, debtId: cardId })
    const move = async () => {
      const todo = (await josh.position()).todos.find((t) => t.kind === 'move_between' && t.accountId === soonId)
      if (!todo || todo.kind !== 'move_between') throw new Error('expected a move between accounts')
      return todo
    }
    const seen = async () => newestPressOn(await josh.donePresses(), [laterId, soonId])?.groupId ?? null
    const held = async (id: string) =>
      (await josh.position()).accounts.find((a) => a.account.id === id)!.money.totalCents
    return { ...h, soonId, laterId, move, seen, held }
  }

  it('undoes a move between accounts whole, with every account, debt and to-do as it was', async () => {
    const { josh, move, seen, held, soonId, laterId } = await shortHousehold()
    const before = await josh.view()
    expect(before.household.todos.filter((t) => t.from === 'credit').length).toBeGreaterThan(0)
    const todo = await move()

    const done = await josh.markTodoDone({ key: todoKey(todo), amountCents: todo.amountCents, seenPressId: await seen() })
    if (done.status !== 'recorded') throw new Error('expected it recorded')
    expect([await held(soonId), await held(laterId)]).toEqual([50000, 50000])

    await josh.undoDone(done.groupId)
    expect(await josh.view()).toEqual(before)
  })

  it('counts a move once when Done is pressed twice at the same moment', async () => {
    const { josh, shelby, move, seen, held, soonId, laterId, eventCount } = await shortHousehold()
    const todo = await move()
    // Only part of what was asked, so the to-do is still in the list after the first press.
    const press = { key: todoKey(todo), amountCents: 20000, seenPressId: await seen() }
    const events = await eventCount()
    const results = await Promise.all([josh.markTodoDone(press), josh.markTodoDone(press), shelby.markTodoDone(press)])

    expect(results.map((r) => r.status).sort()).toEqual(['already', 'already', 'recorded'])
    const recorded = results.find((r) => r.status === 'recorded')!
    for (const r of results) {
      if (r.status !== 'already' || recorded.status !== 'recorded') continue
      expect(r.press?.groupId).toBe(recorded.groupId)
      expect(r.stillToDo).toBe(true)
    }
    // One move: out and in, each asked and confirmed.
    expect(await eventCount()).toBe(events + 4)
    expect([await held(soonId), await held(laterId)]).toEqual([20000, 80000])

    // The page read again knows of that press, and the rest can be done.
    const rest = await move()
    expect(rest.amountCents).toBe(30000)
    const second = await josh.markTodoDone({ key: todoKey(rest), amountCents: 30000, seenPressId: await seen() })
    expect(second.status).toBe('recorded')
    expect([await held(soonId), await held(laterId)]).toEqual([50000, 50000])
  })

  it('takes a press back once when Undo is pressed twice at the same moment', async () => {
    const { josh, shelby, sharedId, eventCount, transferTodo } = await household()
    const todo = await transferTodo(sharedId)
    const done = await josh.markTodoDone({ key: todoKey(todo), amountCents: todo.toCents, seenPressId: null })
    if (done.status !== 'recorded') throw new Error('expected it recorded')
    const events = await eventCount()
    const results = await Promise.allSettled([josh.undoDone(done.groupId), shelby.undoDone(done.groupId)])
    expect(results.map((r) => r.status).sort()).toEqual(['fulfilled', 'rejected'])
    expect(await eventCount()).toBe(events + 1)
  })
})
