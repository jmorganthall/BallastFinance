/**
 * A person is first-class (D73, proposed), against a real database.
 *
 * Migration 0037 moves what was there without destroying it: each person in
 * the 'trip_party' setting becomes a usual person, linked to a signed-in
 * member only when exactly one member's first name matches; each trip's
 * travellers are matched to people by name, a name with no person becomes
 * one who is not usual, and the second "Gran" on one trip is a second
 * person. The file's own function runs here for this test's household only,
 * twice, to show it moves a household once. That the whole file applies to a
 * new database is checked by running the bootstrap against an empty one.
 *
 * Then the engine: who usually goes is saved as people (taking someone off
 * keeps them), an account links to one person only, and a name typed on a
 * trip reuses one of our people.
 */

import { readFileSync } from 'node:fs'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { drizzle } from 'drizzle-orm/postgres-js'
import { and, asc, eq } from 'drizzle-orm'
import postgres from 'postgres'
import * as schema from '@/db/schema'
import { Engine } from '@/server/engine'

const url = process.env.DATABASE_URL
const describeDb = url ? describe : describe.skip

describeDb('people (D73)', () => {
  let client: ReturnType<typeof postgres>
  let db: ReturnType<typeof drizzle<typeof schema>>
  let householdId: string
  let engine: Engine
  const users: Record<string, string> = {}
  const trips: Record<string, string> = {}

  const party = [
    { name: 'josh', band: 'adult', driver: true, parkHopper: false },
    { name: 'Shelby', band: 'adult', driver: false, parkHopper: false },
    { name: 'Sam', band: 'adult', driver: false, parkHopper: false },
    { name: 'Ian', band: 'child', driver: false, parkHopper: true },
  ]
  const older = [
    { name: 'Josh', band: 'adult', driver: true },
    { name: 'Ian', band: 'child' },
    { name: 'Gran', band: 'adult' },
  ]
  const newer = [
    { name: ' JOSH ', band: 'adult', driver: false },
    { name: 'Gran', band: 'adult', driver: true },
    { name: 'gran', band: 'adult' },
  ]

  beforeAll(async () => {
    client = postgres(url!, { max: 2, prepare: false })
    db = drizzle(client, { schema })
    const [household] = await db.insert(schema.households).values({ name: `People ${crypto.randomUUID()}` }).returning()
    householdId = household!.id
    engine = new Engine({ householdId, actorUserId: null, db, today: '2026-11-29' })

    const member = async (key: string, displayName: string | null, email: string) => {
      const [u] = await db.insert(schema.users).values({ issuer: 'test', subject: crypto.randomUUID(), email, displayName }).returning()
      await db.insert(schema.householdMembers).values({ householdId, userId: u!.id })
      users[key] = u!.id
    }
    await member('josh', 'Josh Tester', `jt-${crypto.randomUUID()}@example.com`)
    // No display name: the first name is the email before the @, as Income reads it.
    await member('shelby', null, 'shelby@example.com')
    // Two members called Sam: the usual Sam is linked to neither.
    await member('sam1', 'Sam One', `s1-${crypto.randomUUID()}@example.com`)
    await member('sam2', 'Sam Two', `s2-${crypto.randomUUID()}@example.com`)

    // The raw facts as the app wrote them before people: an older party first, then the one in force.
    await db.insert(schema.settings).values({ householdId, key: 'trip_party', value: [{ name: 'Nobody', band: 'adult' }], effectiveFrom: '2026-01-01' })
    await db.insert(schema.settings).values({ householdId, key: 'trip_party', value: party, effectiveFrom: '2026-11-28' })
    const trip = async (key: string, startDate: string, travelers: unknown[]) => {
      const [t] = await db
        .insert(schema.trips)
        .values({ householdId, name: key, startDate, endDate: startDate, travelers, createdAt: '2026-11-01' })
        .returning()
      trips[key] = t!.id
    }
    await trip('older', '2026-03-01', older)
    await trip('newer', '2027-03-01', newer)

    // Migration 0037's own function, for this household only, twice.
    const file = readFileSync('drizzle/0037_people.sql', 'utf8')
    const create = file.split('--> statement-breakpoint').find((s) => s.includes('CREATE FUNCTION pg_temp.move_people_0037'))!
    await client.begin(async (tx) => {
      await tx.unsafe(create)
      await tx.unsafe(`SELECT pg_temp.move_people_0037('${householdId}')`)
      await tx.unsafe(`SELECT pg_temp.move_people_0037('${householdId}')`)
    })
  })

  afterAll(async () => {
    await client?.end()
  })

  const rowsOf = () => db.select().from(schema.people).where(eq(schema.people.householdId, householdId)).orderBy(asc(schema.people.createdAt))
  const tripPeopleOf = (tripId: string) =>
    db.select().from(schema.tripPeople).where(eq(schema.tripPeople.tripId, tripId)).orderBy(asc(schema.tripPeople.position))

  it('makes each usual person one of our people, in order, with their band and boxes', async () => {
    const people = await engine.people()
    const usual = people.filter((p) => p.usualPosition !== null).sort((a, b) => a.usualPosition! - b.usualPosition!)
    expect(usual.map((p) => [p.typedName, p.band, p.driver, p.parkHopper])).toEqual([
      ['josh', 'adult', true, false],
      ['Shelby', 'adult', false, false],
      ['Sam', 'adult', false, false],
      ['Ian', 'child', false, true],
    ])
  })

  it('links a usual person only when exactly one member has that first name', async () => {
    const byTyped = new Map((await engine.people()).map((p) => [p.typedName, p]))
    expect(byTyped.get('josh')!.userId).toBe(users.josh)
    // Shown by the account's first name; the typed name is kept as it was.
    expect(byTyped.get('josh')!.name).toBe('Josh')
    expect(byTyped.get('Shelby')!.userId).toBe(users.shelby)
    expect(byTyped.get('Sam')!.userId).toBeNull()
    expect(byTyped.get('Ian')!.userId).toBeNull()
    expect(await engine.usualParty()).toEqual([
      { name: 'Josh', band: 'adult', driver: true, parkHopper: false },
      { name: 'shelby', band: 'adult', driver: false, parkHopper: false },
      { name: 'Sam', band: 'adult', driver: false, parkHopper: false },
      { name: 'Ian', band: 'child', driver: false, parkHopper: true },
    ])
  })

  it("reuses people for each trip's names, and makes a person of each name nobody had", async () => {
    const people = await rowsOf()
    expect(people).toHaveLength(6)
    const josh = people.find((p) => p.name === 'josh')!
    const ian = people.find((p) => p.name === 'Ian')!
    const grans = people.filter((p) => p.name === 'Gran' || p.name === 'gran')
    // Two people called Gran, because the newer trip lists Gran twice; neither usual nor linked.
    expect(grans).toHaveLength(2)
    expect(grans.every((g) => g.usualPosition === null && g.userId === null)).toBe(true)
    // The first Gran takes the band and Driver box of the newest trip they were on.
    const [gran, secondGran] = [grans.find((g) => g.name === 'Gran')!, grans.find((g) => g.name === 'gran')!]
    expect([gran.band, gran.driver, secondGran.driver]).toEqual(['adult', true, false])

    expect((await tripPeopleOf(trips.older!)).map((t) => [t.personId, t.band, t.driver, t.position])).toEqual([
      [josh.id, 'adult', true, 0],
      [ian.id, 'child', false, 1],
      [gran.id, 'adult', false, 2],
    ])
    expect((await tripPeopleOf(trips.newer!)).map((t) => [t.personId, t.driver])).toEqual([
      [josh.id, false],
      [gran.id, true],
      [secondGran.id, false],
    ])
    const [trip] = (await engine.listTrips()).filter((t) => t.id === trips.older)
    expect(trip!.travelers.map((t) => t.name)).toEqual(['Josh', 'Ian', 'Gran'])
  })

  it('keeps the raw copies exactly as they were, and logs every row it made', async () => {
    const [olderRow] = await db.select().from(schema.trips).where(eq(schema.trips.id, trips.older!))
    expect(olderRow!.travelers).toEqual(older)
    const settings = await db
      .select()
      .from(schema.settings)
      .where(and(eq(schema.settings.householdId, householdId), eq(schema.settings.key, 'trip_party')))
    expect(settings.map((s) => s.value)).toContainEqual(party)
    const moved = (await db.select().from(schema.events).where(and(eq(schema.events.householdId, householdId), eq(schema.events.kind, 'trip_changed')))).map(
      (e) => (e.payload as { moved_from?: string }).moved_from,
    )
    expect(moved.filter((m) => m === 'trip_party')).toHaveLength(4)
    expect(moved.filter((m) => m === 'trips')).toHaveLength(2)
    expect(moved.filter((m) => m === 'travelers')).toHaveLength(2)
  })

  it('takes someone off who usually goes without deleting them, and keeps their trips', async () => {
    const before = await engine.people()
    const josh = before.find((p) => p.typedName === 'josh')!
    const ian = before.find((p) => p.typedName === 'Ian')!
    await engine.setUsualParty([
      { personId: ian.id, name: 'Ian', band: 'adult', driver: false, parkHopper: false, userId: null },
      { personId: josh.id, name: 'josh', band: 'adult', driver: true, parkHopper: false, userId: users.josh! },
    ])
    expect((await engine.usualParty()).map((t) => t.name)).toEqual(['Ian', 'Josh'])
    expect(await rowsOf()).toHaveLength(6)
    // Ian moved to an adult ticket; the older trip still has him on a child's.
    expect((await tripPeopleOf(trips.older!)).find((t) => t.personId === ian.id)!.band).toBe('child')
  })

  it('links an account to one person only', async () => {
    await expect(
      engine.setUsualParty([
        { personId: null, name: 'A', band: 'adult', driver: false, parkHopper: false, userId: users.sam1! },
        { personId: null, name: 'B', band: 'adult', driver: false, parkHopper: false, userId: users.sam1! },
      ]),
    ).rejects.toThrow(/one person only/)
    // Picking an account someone already has is that person: Shelby comes back, nobody new is made.
    const count = (await rowsOf()).length
    await engine.setUsualParty([{ personId: null, name: '', band: 'adult', driver: false, parkHopper: false, userId: users.shelby! }])
    expect((await engine.usualParty()).map((t) => t.name)).toEqual(['shelby'])
    expect(await rowsOf()).toHaveLength(count)
    // The table holds the same line.
    await expect(db.insert(schema.people).values({ householdId, name: 'Copy', band: 'adult', userId: users.shelby! })).rejects.toThrow()
    // And a child's ticket never drives, there too.
    await expect(db.insert(schema.people).values({ householdId, name: 'Kid', band: 'child', driver: true })).rejects.toThrow()
  })

  it('reuses one of our people for a name typed on a trip, and makes someone new otherwise', async () => {
    const count = (await rowsOf()).length
    const trip = await engine.createTrip({
      name: 'Next year',
      startDate: '2027-10-01',
      endDate: '2027-10-04',
      travelers: [
        { name: 'ian', band: 'adult', driver: false },
        { name: 'Aunt May', band: 'adult', driver: true },
      ],
      car: { pick: 'none' },
    })
    expect(trip.travelers.map((t) => t.name)).toEqual(['Ian', 'Aunt May'])
    expect(await rowsOf()).toHaveLength(count + 1)
    // Two people called Gran: the name alone is refused, and the list says which.
    await expect(
      engine.createTrip({ name: 'Gran', startDate: '2027-11-01', endDate: '2027-11-02', travelers: [{ name: 'Gran', band: 'adult', driver: false }], car: { pick: 'none' } }),
    ).rejects.toThrow(/Pick the one you mean/)
    await expect(
      engine.updateTrip(trip.id, { travelers: [...trip.travelers, trip.travelers[0]!] }),
    ).rejects.toThrow(/twice/)
  })
})
