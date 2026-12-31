/**
 * Settling the parks against a real database: the priorities are facts with
 * an event each change, a Lightning Lane sets and holds its day, the to-do
 * is there exactly while a day needs a park, and another household sees
 * none of it.
 */

import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { and, eq } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/postgres-js'
import postgres from 'postgres'
import * as schema from '@/db/schema'
import { dayParks, DEFAULT_PARK_PRIORITIES, SETTLE_PARKS_KEY } from '@/domain'
import { Engine, EngineError } from '@/server/engine'

const url = process.env.DATABASE_URL
const describeDb = url ? describe : describe.skip

describeDb('settling the parks', () => {
  let client: ReturnType<typeof postgres>
  let db: ReturnType<typeof drizzle<typeof schema>>
  let householdId: string
  let engine: Engine
  let tripId: string
  const TODAY = '2027-01-05'

  const lane = (date: string, park: 'epcot' | 'magic_kingdom') => ({ date, time: null, kind: 'lightning_lane' as const, name: 'Multi Pass', park, confirmation: null, party: 1, perPersonCents: null, lineId: null, note: null })
  const parks = async () => (await engine.listTripDays(tripId)).map((d) => d.park)
  const settleTask = async () => (await engine.listTasks(tripId)).find((t) => t.key === SETTLE_PARKS_KEY)
  const dayOn = async (date: string) => (await engine.listTripDays(tripId)).find((d) => d.date === date)!

  beforeAll(async () => {
    client = postgres(url!, { max: 4, prepare: false })
    db = drizzle(client, { schema })
    const [household] = await db.insert(schema.households).values({ name: `Settle ${crypto.randomUUID()}` }).returning()
    householdId = household!.id
    engine = new Engine({ householdId, actorUserId: null, db, today: TODAY })
    tripId = (await engine.createTrip({ name: 'Disney', startDate: '2027-03-07', endDate: '2027-03-11', travelers: [{ name: 'Josh', band: 'adult', driver: false }], car: { pick: 'none' } })).id
    await engine.addVariant(tripId, { name: 'Pop', choices: { travel: 'drive', lodging: 'disney_resort', lightningLane: 'multi_pass', dining: 'out_of_pocket', parkDays: 3 } })
  })

  afterAll(async () => {
    if (householdId) await db.delete(schema.trips).where(eq(schema.trips.householdId, householdId))
    await client?.end()
  })

  it('asks for the parks before booking opens, and reads inside one moment', async () => {
    expect(await settleTask()).toMatchObject({ dueOn: '2027-02-25' })
    const view = (await engine.reading((e) => e.parkSettleView(tripId)))!
    expect(view.window).toMatchObject({ opensOn: '2027-02-28' })
    expect(view.status).toMatchObject({ parkDays: 3, settled: false })
    expect(view.comparison).toHaveLength(5)
    expect(view.priorities).toEqual(DEFAULT_PARK_PRIORITIES)
  })

  it('keeps the priorities, one event a change, and the plan follows', async () => {
    const priorities = { ...DEFAULT_PARK_PRIORITIES, magic_kingdom: 'must_do' as const, animal_kingdom: 'skip' as const }
    await engine.setParkPriorities(tripId, priorities)
    await engine.setParkPriorities(tripId, priorities)
    expect(await engine.parkPriorities(tripId)).toEqual(priorities)
    const log = await db.select().from(schema.events).where(and(eq(schema.events.householdId, householdId), eq(schema.events.kind, 'trip_changed')))
    expect(log.filter((e) => JSON.stringify(e.payload).includes('park_priorities'))).toHaveLength(1)
    const planned = (await engine.parkDayPlan(tripId)).assignments.map((a) => a.park)
    expect(new Set(planned)).toEqual(new Set(['magic_kingdom', 'epcot', 'hollywood_studios']))
  })

  it("a Lightning Lane sets its day's park and holds it until the reservation goes", async () => {
    const booked = await engine.addReservation(tripId, lane('2027-03-09', 'epcot'))
    const tuesday = await dayOn('2027-03-09')
    expect(tuesday.park).toBe('epcot')
    await expect(engine.updateTripDay(tripId, tuesday.id, { park: 'magic_kingdom' })).rejects.toThrow('A Lightning Lane is booked at EPCOT on Mar 9')
    await engine.updateTripDay(tripId, tuesday.id, { plan: { notes: 'Early start' } })
    await engine.updateReservation(tripId, booked.id, { park: 'magic_kingdom' })
    expect((await dayOn('2027-03-09')).park).toBe('magic_kingdom')
    expect((await engine.parkDayPlan(tripId)).locked).toMatchObject([{ date: '2027-03-09', park: 'magic_kingdom' }])
    await engine.removeReservation(tripId, booked.id)
    await engine.updateTripDay(tripId, tuesday.id, { park: 'epcot' })
    expect((await dayOn('2027-03-09')).park).toBe('epcot')
  })

  it('holds several Lightning Lanes on one day, each at its own park, until each goes', async () => {
    const at = '2027-03-10'
    const multi = await engine.addReservation(tripId, { ...lane(at, 'epcot'), name: 'Lightning Lane Multi Pass', perPersonCents: 3_000 })
    const premier = await engine.addReservation(tripId, { ...lane(at, 'magic_kingdom'), name: 'Lightning Lane Premier Pass', perPersonCents: 40_000 })
    await engine.addReservation(tripId, { ...lane(at, 'magic_kingdom'), name: 'Lightning Lane Single Pass: TRON' })
    const day = await dayOn(at)
    expect(dayParks(day)).toEqual(['epcot', 'magic_kingdom'])
    // Two parks in a day say the trip has Park Hopper.
    expect(await engine.tripHopper(tripId)).toMatchObject({ who: 'everyone', said: true })
    await expect(engine.pickDayPark(tripId, day.id, 'magic_kingdom', 'drop')).rejects.toThrow('booked at Magic Kingdom')
    await expect(engine.clearTripDay(tripId, day.id)).rejects.toThrow('A Lightning Lane is booked')
    // Changing one leaves the other, and the park it left goes once nothing holds it.
    await engine.updateReservation(tripId, multi.id, { park: 'animal_kingdom' })
    expect(dayParks(await dayOn(at))).toEqual(['magic_kingdom', 'animal_kingdom'])
    await engine.removeReservation(tripId, multi.id)
    expect((await engine.parkSettleView(tripId))!.comparison.find((d) => d.date === at)).toMatchObject({ held: 'lightning_lane' })
    expect((await engine.listReservations(tripId)).map((r) => [r.name, r.perPersonCents])).toEqual([['Lightning Lane Premier Pass', 40_000], ['Lightning Lane Single Pass: TRON', null]])
    for (const r of await engine.listReservations(tripId)) await engine.removeReservation(tripId, r.id)
    expect((await engine.parkSettleView(tripId))!.comparison.find((d) => d.date === at)!.held).toBeNull()
    await engine.clearTripDay(tripId, day.id)
    // A pick of the person's own stays beside what they bought, unless they said no Park Hopper.
    await engine.pickDayPark(tripId, day.id, 'hollywood_studios', 'only')
    const beside = await engine.addReservation(tripId, lane(at, 'epcot'))
    expect(dayParks(await dayOn(at))).toEqual(['hollywood_studios', 'epcot'])
    await engine.removeReservation(tripId, beside.id)
    await engine.pickDayPark(tripId, day.id, 'epcot', 'drop')
    await engine.setTripParkHopper(tripId, false)
    const instead = await engine.addReservation(tripId, lane(at, 'epcot'))
    expect(dayParks(await dayOn(at))).toEqual(['epcot'])
    await engine.removeReservation(tripId, instead.id)
    await engine.clearTripDay(tripId, day.id)
    expect(premier.park).toBe('magic_kingdom')
  })

  it('"Use this plan" settles the days and the to-do goes', async () => {
    await engine.applyParkDayPlan(tripId, (await engine.parkDayPlan(tripId)).assignments)
    expect((await parks()).filter((p) => p === 'rest')).toEqual([])
    expect(await settleTask()).toBeUndefined()
    expect((await engine.parkSettleView(tripId))!.status).toMatchObject({ settled: true, mustDoWithoutADay: [] })
  })

  it('a trip from before the to-do existed is asked once; taken off, it stays off', async () => {
    const old = await engine.createTrip({ name: 'Older', startDate: '2027-04-04', endDate: '2027-04-07', travelers: [{ name: 'Josh', band: 'adult', driver: false }], car: { pick: 'none' } })
    // A way added behind the engine's back stands for a trip whose to-dos were made by an older version.
    await db.insert(schema.tripVariants).values({ tripId: old.id, name: 'Pop', createdAt: TODAY, choices: { travel: 'drive', lodging: 'disney_resort', lightningLane: 'multi_pass', dining: 'out_of_pocket', parkDays: 2 } })
    const asked = async () => (await engine.tripPlanView(old.id))!.tasks.find((t) => t.key === SETTLE_PARKS_KEY)
    const task = await asked()
    expect(task).toMatchObject({ dueOn: '2027-03-25' })
    await engine.removeTask(old.id, task!.id)
    expect(await asked()).toBeUndefined()
    const day = (await engine.listTripDays(old.id)).find((d) => d.park === 'rest')!
    await engine.updateTripDay(old.id, day.id, { park: 'epcot', plan: { parkChosen: true } })
    expect(await asked()).toBeUndefined()
  })

  it('another household cannot see or set any of it', async () => {
    const [neighbour] = await db.insert(schema.households).values({ name: `Other ${crypto.randomUUID()}` }).returning()
    const other = new Engine({ householdId: neighbour!.id, actorUserId: null, db, today: TODAY })
    expect(await other.parkSettleView(tripId)).toBeNull()
    await expect(other.parkPriorities(tripId)).rejects.toThrow(EngineError)
    await expect(other.setParkPriorities(tripId, DEFAULT_PARK_PRIORITIES)).rejects.toThrow(EngineError)
    await db.delete(schema.households).where(eq(schema.households.id, neighbour!.id))
  })

  it('moves a park to another day, leaving the first open again, or with its other park', async () => {
    const trip = await engine.createTrip({ name: 'Moving', startDate: '2027-04-07', endDate: '2027-04-11', travelers: [{ name: 'Josh', band: 'adult', driver: false }], car: { pick: 'none' } })
    const on = async (date: string) => (await engine.listTripDays(trip.id)).find((d) => d.date === date)!
    const [a, b] = [(await on('2027-04-08')).id, (await on('2027-04-09')).id]
    await engine.pickDayPark(trip.id, a, 'epcot', 'only', 'magic_kingdom')
    await engine.moveDayPark(trip.id, 'epcot', a, b)
    expect([dayParks(await on('2027-04-08')), dayParks(await on('2027-04-09'))]).toEqual([['magic_kingdom'], ['epcot']])
    await engine.moveDayPark(trip.id, 'magic_kingdom', a, b)
    expect((await on('2027-04-08')).plan.parkChosen).toBe(false)
    expect(dayParks(await on('2027-04-09'))).toEqual(['magic_kingdom'])
    await expect(engine.moveDayPark(trip.id, 'epcot', a, b)).rejects.toThrow(/not on Apr 8 any more/)
  })

  it('swaps two days, locks one so it stays, and clears a day back to unselected', async () => {
    const trip = await engine.createTrip({ name: 'Swapping', startDate: '2027-04-07', endDate: '2027-04-11', travelers: [{ name: 'Josh', band: 'adult', driver: false }], car: { pick: 'none' } })
    const on = async (date: string) => (await engine.listTripDays(trip.id)).find((d) => d.date === date)!
    const [a, b] = [(await on('2027-04-08')).id, (await on('2027-04-09')).id]
    const parks = async () => [dayParks(await on('2027-04-08')), dayParks(await on('2027-04-09'))]
    await expect(engine.lockTripDay(trip.id, a, true)).rejects.toThrow(/Pick something/)
    await engine.pickDayPark(trip.id, a, 'animal_kingdom', 'only', 'hollywood_studios')
    await engine.pickDayPark(trip.id, b, 'rest', 'only')
    const swap = () => engine.swapDayParks(trip.id, [{ dayId: a, now: ['animal_kingdom', 'hollywood_studios'] }, { dayId: b, now: ['rest'] }])
    await swap()
    expect(await parks()).toEqual([['rest'], ['animal_kingdom', 'hollywood_studios']])
    await expect(swap()).rejects.toThrow(/changed since/)
    // Locked: no other park, no undo, no swap, and the other day of a refused swap is untouched.
    await engine.lockTripDay(trip.id, b, true)
    expect((await engine.parkSettleView(trip.id))!.comparison.find((d) => d.dayId === b)!.held).toBe('locked')
    for (const change of [() => engine.pickDayPark(trip.id, b, 'epcot', 'only'), () => engine.clearTripDay(trip.id, b), () => engine.swapDayParks(trip.id, [{ dayId: a, now: ['rest'] }, { dayId: b, now: ['animal_kingdom', 'hollywood_studios'] }])]) await expect(change()).rejects.toThrow(/Fri Apr 9 is locked in|Friday Apr 9 is locked in/)
    expect(await parks()).toEqual([['rest'], ['animal_kingdom', 'hollywood_studios']])
    await engine.lockTripDay(trip.id, b, false)
    await engine.clearTripDay(trip.id, b)
    expect(await on('2027-04-09')).toMatchObject({ park: 'rest', plan: { parkChosen: false } })
    expect((await engine.parkSettleView(trip.id))!.comparison.find((d) => d.dayId === b)).toMatchObject({ undecided: true, held: null, places: ['rest'] })
  })

  it('adding a second park says the trip has Park Hopper; a no refuses it, and handing the day back clears it', async () => {
    const trip = await engine.createTrip({ name: 'Hopping', startDate: '2027-04-07', endDate: '2027-04-11', travelers: [{ name: 'Josh', band: 'adult', driver: false }], car: { pick: 'none' } })
    const day = async () => (await engine.listTripDays(trip.id)).find((d) => d.date === '2027-04-08')!
    const { id } = await day()
    await engine.pickDayPark(trip.id, id, 'epcot', 'only')
    // A no is a no.
    await engine.setTripParkHopper(trip.id, false)
    await expect(engine.pickDayPark(trip.id, id, 'magic_kingdom', 'then')).rejects.toThrow(/needs Park Hopper/)
    await engine.setTripParkHopper(trip.id, true)
    expect(await engine.tripHopper(trip.id)).toEqual({ who: 'everyone', names: [], said: true })
    // Where nobody has said, adding the park says it.
    const unsaid = await engine.createTrip({ name: 'Not said', startDate: '2027-04-07', endDate: '2027-04-11', travelers: [{ name: 'Josh', band: 'adult', driver: false }], car: { pick: 'none' } })
    const other = (await engine.listTripDays(unsaid.id)).find((d) => d.date === '2027-04-08')!.id
    await engine.pickDayPark(unsaid.id, other, 'epcot', 'only')
    await expect(engine.pickDayPark(unsaid.id, other, 'epic_universe', 'then')).rejects.toThrow(/Disney's four parks/)
    expect(await engine.tripHopper(unsaid.id)).toEqual({ who: 'nobody', names: [], said: false })
    await engine.pickDayPark(unsaid.id, other, 'magic_kingdom', 'then')
    expect(await engine.tripHopper(unsaid.id)).toEqual({ who: 'everyone', names: [], said: true })
    await engine.pickDayPark(trip.id, id, 'magic_kingdom', 'then')
    expect(dayParks(await day())).toEqual(['epcot', 'magic_kingdom'])
    // Notes keep both parks; a Lightning Lane at the second is happy where it is.
    await engine.updateTripDay(trip.id, id, { plan: { notes: 'Fireworks' } })
    const booked = await engine.addReservation(trip.id, lane('2027-04-08', 'magic_kingdom'))
    expect(dayParks(await day())).toEqual(['epcot', 'magic_kingdom'])
    await expect(engine.pickDayPark(trip.id, id, 'magic_kingdom', 'drop')).rejects.toThrow(/Lightning Lane is booked at Magic Kingdom/)
    const view = (await engine.parkSettleView(trip.id))!
    expect(view.advice).toMatchObject({ picked: 1, hopper: { who: 'everyone' } })
    expect(view.advice.onMyOwn.find((a) => a.dayId === id)?.yours).toBe('EPCOT, then Magic Kingdom')
    await engine.setTripParkHopper(trip.id, false)
    expect((await engine.parkSettleView(trip.id))!.gaps[0]).toMatch(/doesn't have Park Hopper/)
    // A booking holds the day; once it is gone the day can be handed back.
    await expect(engine.updateTripDay(trip.id, id, { plan: { parkChosen: false } })).rejects.toThrow(/Lightning Lane is booked/)
    await engine.removeReservation(trip.id, booked.id)
    await engine.updateTripDay(trip.id, id, { plan: { parkChosen: false } })
    expect((await day()).plan.alsoParks).toBeUndefined()
  })
})
