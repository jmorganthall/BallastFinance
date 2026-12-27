/**
 * Locking a trip in against a real database: the dates hold, the hotels are
 * facts with an event, the plan for each day follows, and a trip already in
 * Plans can be locked in without its dates moving.
 */

import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { and, eq } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/postgres-js'
import postgres from 'postgres'
import * as schema from '@/db/schema'
import { Engine } from '@/server/engine'

const url = process.env.DATABASE_URL
const describeDb = url ? describe : describe.skip

describeDb('locking a trip in', () => {
  let client: ReturnType<typeof postgres>
  let db: ReturnType<typeof drizzle<typeof schema>>
  let householdId: string
  let engine: Engine
  let tripId: string
  const stays = [
    { name: 'Roadside Inn', checkIn: '2027-01-01', checkOut: '2027-01-02' },
    { name: 'Stella Nova', checkIn: '2027-01-02', checkOut: '2027-01-03' },
    { name: 'Animal Kingdom Lodge', checkIn: '2027-01-03', checkOut: '2027-01-09' },
  ]
  const events = async () => db.select().from(schema.events).where(and(eq(schema.events.householdId, householdId), eq(schema.events.kind, 'trip_changed')))

  beforeAll(async () => {
    client = postgres(url!, { max: 4, prepare: false })
    db = drizzle(client, { schema })
    const [household] = await db.insert(schema.households).values({ name: `Lock ${crypto.randomUUID()}` }).returning()
    householdId = household!.id
    engine = new Engine({ householdId, actorUserId: null, db, today: '2026-12-27' })
    tripId = (await engine.createTrip({ name: 'January', startDate: '2027-01-02', endDate: '2027-01-09', travelers: [{ name: 'Josh', band: 'adult', driver: false }], car: { pick: 'none' } })).id
    await engine.addVariant(tripId, { name: 'Lodge', choices: { travel: 'drive', lodging: 'disney_resort', lightningLane: 'multi_pass', dining: 'out_of_pocket', parkDays: 4 } })
  })

  afterAll(async () => {
    if (householdId) await db.delete(schema.trips).where(eq(schema.trips.householdId, householdId))
    await client?.end()
  })

  it('sets the dates and hotels in one go, knows whose hotels they are, and counts Lightning Lane from the Disney one', async () => {
    await engine.lockInTrip(tripId, { startDate: '2027-01-01', endDate: '2027-01-09', stays })
    const trip = (await engine.listTrips()).find((t) => t.id === tripId)!
    expect(trip).toMatchObject({ lockedOn: '2026-12-27', startDate: '2027-01-01' })
    expect((await engine.tripStays(tripId)).map((s) => [s.name, s.brand])).toEqual([['Roadside Inn', null], ['Stella Nova', 'universal'], ['Animal Kingdom Lodge', 'disney']])
    const view = (await engine.reading((e) => e.parkSettleView(tripId)))!
    expect(view.window).toMatchObject({ opensOn: '2026-12-27', countedFrom: 'disney_check_in' })
    expect((await engine.listTasks(tripId)).find((t) => t.key === 'lightning_lane')).toMatchObject({ dueOn: '2026-12-27' })
    const n = (await events()).length
    await engine.lockInTrip(tripId, { startDate: '2027-01-01', endDate: '2027-01-09', stays })
    expect((await events()).length).toBe(n)
  })

  it('holds the dates until it is opened up again', async () => {
    await expect(engine.shiftTrip(tripId, '2027-02-01')).rejects.toThrow(/locked in/)
    await expect(engine.updateTrip(tripId, { endDate: '2027-01-10' })).rejects.toThrow(/locked in/)
    await engine.updateTrip(tripId, { name: 'Our January' })
    await engine.unlockTrip(tripId)
    expect((await engine.parkSettleView(tripId))!.stays).toEqual([])
    await engine.updateTrip(tripId, { endDate: '2027-01-10' })
    await engine.lockInTrip(tripId, { startDate: '2027-01-01', endDate: '2027-01-09', stays })
    expect((await engine.parkSettleView(tripId))!.stays).toHaveLength(3)
  })

  it('uses the plan with its days off, which are then decided, and handing one back reopens it', async () => {
    await engine.setParkDaysWanted(tripId, 4)
    await expect(engine.setParkDaysWanted(tripId, 40)).rejects.toThrow(/0 to 9/)
    const plan = await engine.parkDayPlan(tripId)
    expect(plan.assignments.map((a) => a.date.slice(-1))).toEqual(['2', '3', '4', '5', '6', '7', '8'])
    expect(await engine.applyParkDayPlan(tripId, plan.assignments)).toBe(7)
    const after = (await engine.parkSettleView(tripId))!
    expect(after.plan.assignments.some((a) => a.changes)).toBe(false)
    expect(after.status).toMatchObject({ parkDays: 4, settled: true })
    expect(await engine.applyParkDayPlan(tripId)).toBe(0)
    const rest = (await engine.listTripDays(tripId)).find((d) => d.park === 'rest')!
    expect(rest.plan.restPlanned).toBe(true)
    await engine.updateTripDay(tripId, rest.id, { plan: { notes: 'Pool' } })
    expect((await engine.parkSettleView(tripId))!.status.settled).toBe(true)
    await engine.updateTripDay(tripId, rest.id, { plan: { parkChosen: false } })
    expect((await engine.parkSettleView(tripId))!.status.settled).toBe(false)
    await engine.updateTripDay(tripId, rest.id, { park: 'epic_universe', plan: { parkChosen: true } })
    expect((await engine.listTripDays(tripId)).find((d) => d.id === rest.id)!.park).toBe('epic_universe')
  })

  it('a trip in Plans is locked in with its dates as they are', async () => {
    const account = await engine.createReserveAccount({ name: `Trips ${crypto.randomUUID()}`, institutionLabel: '360' })
    const [variant] = (await engine.tripView(tripId))!.variants
    await engine.unlockTrip(tripId)
    expect((await engine.sendVariantToPlans(tripId, variant!.id, { defaultAccountId: account.id })).ok).toBe(true)
    await expect(engine.lockInTrip(tripId, { startDate: '2027-01-01', endDate: '2027-01-10', stays })).rejects.toThrow(/in Plans/)
    await engine.lockInTrip(tripId, { startDate: '2027-01-01', endDate: '2027-01-09', stays: stays.slice(1) })
    expect(await engine.tripStays(tripId)).toHaveLength(2)
  })

  it('another household can neither read nor lock it', async () => {
    const [other] = await db.insert(schema.households).values({ name: `Other ${crypto.randomUUID()}` }).returning()
    const theirs = new Engine({ householdId: other!.id, actorUserId: null, db, today: '2026-12-27' })
    await expect(theirs.lockInTrip(tripId, { startDate: '2027-01-01', endDate: '2027-01-09', stays: [] })).rejects.toThrow()
    await expect(theirs.tripStays(tripId)).rejects.toThrow()
  })
})
