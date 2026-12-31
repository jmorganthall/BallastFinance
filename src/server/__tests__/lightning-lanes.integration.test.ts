/**
 * Lightning Lane figures against a real database: asked for once a day and
 * only while a Disney World trip is coming, kept raw, and read back onto the
 * parks page, where an answer in another shape is said and gives no figure.
 */

import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { drizzle } from 'drizzle-orm/postgres-js'
import postgres from 'postgres'
import * as schema from '@/db/schema'
import { lanesOnDay } from '@/domain'
import { Engine } from '@/server/engine'

class RolledBack extends Error {}

const url = process.env.DATABASE_URL
const describeDb = url ? describe : describe.skip

describeDb('Lightning Lane figures', () => {
  let client: ReturnType<typeof postgres>

  beforeAll(() => {
    client = postgres(url!, { max: 2, prepare: false })
  })
  afterAll(async () => {
    await client?.end()
  })

  it("reads them while a trip is coming, and shows them on the trip's days", async () => {
    const db = drizzle(client, { schema })
    // The raw layer is shared and append-only, so everything here is rolled back.
    const done = db.transaction(async (inside) => {
      const tx = Object.assign(inside, { $client: client })
      const [household] = await tx.insert(schema.households).values({ name: `Lanes ${crypto.randomUUID()}` }).returning()
      const at = (today: string) => new Engine({ householdId: household!.id, actorUserId: null, db: tx, today })
      // Another household's trip would be asked for too, so any already here is put away for this test.
      await tx.update(schema.trips).set({ retiredAt: '2026-12-31' })
      let asked: string[] = []
      const supaPark: typeof fetch = async (input) => {
        const address = String(input)
        asked.push(address)
        if (address.endsWith('.csv')) return new Response(`date,attraction_slug,ride,park,price_usd,note\n2027-03-07,cosmic-rewind,Cosmic Rewind,EPCOT,22,${crypto.randomUUID()}`, { headers: { 'content-type': 'text/csv' } })
        const body = address.endsWith('data.json') ? { on_sale: [{ park: 'epcot', dates: [{ date: '2027-03-07', price: 26 }] }] } : { changed: true }
        return new Response(JSON.stringify({ as_of: crypto.randomUUID(), ...body }), { headers: { 'content-type': 'application/json' } })
      }
      const read = (today: string) => {
        asked = []
        return at(today).refreshLightningLanes({ fetchImpl: supaPark, pauseMs: 0 })
      }
      expect(await read('2027-01-01')).toEqual({ asked: 0, problem: null })
      const tripId = (await at('2027-01-01').createTrip({ name: 'Disney', startDate: '2027-03-07', endDate: '2027-03-09', travelers: [{ name: 'Josh', band: 'adult', driver: false }], car: { pick: 'none' } })).id

      expect((await read('2027-02-26')).asked).toBe(14)
      expect((await read('2027-02-26')).asked).toBe(0)

      const { lightningLanes } = (await at('2027-02-26').parkSettleView(tripId))!
      expect(lightningLanes).toMatchObject({ readOn: '2027-02-26', multi: [], sellouts: [] })
      expect(lightningLanes.onDates).toEqual([
        { park: 'epcot', date: '2027-03-07', ride: null, cents: 2600 },
        { park: 'epcot', date: '2027-03-07', ride: 'cosmic-rewind', cents: 2200 },
      ])
      expect(lightningLanes.problems).toHaveLength(3)
      expect(lanesOnDay(lightningLanes, 'epcot', '2027-03-07')!.multi.onDateCents).toBe(2600)

      const refused: typeof fetch = async () => new Response('', { status: 429 })
      expect(await at('2027-02-27').refreshLightningLanes({ fetchImpl: refused, pauseMs: 0 })).toEqual({ asked: 0, problem: 'SupaPark answered 429' })
      throw new RolledBack()
    })
    await expect(done).rejects.toBeInstanceOf(RolledBack)
  })
})
