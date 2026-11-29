/**
 * The usual party and its extras against a real database (D68, proposed):
 * nothing until the household says, kept as typed, refused when it is not
 * a party.
 */

import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { drizzle } from 'drizzle-orm/postgres-js'
import postgres from 'postgres'
import * as schema from '@/db/schema'
import { Engine } from '@/server/engine'
import { DEFAULT_TRIP_ADD_ONS, TripDataError } from '@/domain'

const url = process.env.DATABASE_URL
const describeDb = url ? describe : describe.skip

describeDb('the usual party', () => {
  let client: ReturnType<typeof postgres>
  let engine: Engine

  beforeAll(async () => {
    client = postgres(url!, { max: 2, prepare: false })
    const db = drizzle(client, { schema })
    const [household] = await db.insert(schema.households).values({ name: `Party ${crypto.randomUUID()}` }).returning()
    engine = new Engine({ householdId: household!.id, actorUserId: null, db, today: '2026-11-28' })
  })

  afterAll(async () => {
    await client?.end()
  })

  it('starts with nobody and the trip builder\'s usual extras', async () => {
    expect(await engine.usualParty()).toEqual([])
    expect(await engine.tripAddOns()).toEqual(DEFAULT_TRIP_ADD_ONS)
  })

  it('keeps the party and the extras as saved', async () => {
    const party = [
      { name: 'Josh', band: 'adult' as const, parkHopper: true, driver: false },
      { name: 'Ian', band: 'child' as const, parkHopper: false, driver: false },
    ]
    await engine.setUsualParty(party.map((t) => ({ ...t, personId: null, userId: null })))
    const addOns = { memoryMaker: false, parkHopper: 'everyone' as const, lightningLane: { magic_kingdom: 'premier' as const, epcot: 'multi_pass' as const, hollywood_studios: 'none' as const, animal_kingdom: 'none' as const } }
    await engine.setTripAddOns(addOns)
    expect(await engine.usualParty()).toEqual(party)
    expect(await engine.tripAddOns()).toEqual(addOns)
  })

  it('refuses Park Hopper for someone under 3 and keeps what was there', async () => {
    await expect(engine.setUsualParty([{ personId: null, name: 'Baby', band: 'infant', parkHopper: true, driver: false, userId: null }])).rejects.toThrow(TripDataError)
    expect((await engine.usualParty()).map((t) => t.name)).toEqual(['Josh', 'Ian'])
  })
})
