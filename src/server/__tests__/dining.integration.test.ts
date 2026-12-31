/**
 * Dining against a real database: SupaPark's answers are kept raw and read
 * back, asked for only when due and only for a trip coming up, a refusal
 * stops the read, and a table booked shows on its day.
 */

import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { drizzle } from 'drizzle-orm/postgres-js'
import postgres from 'postgres'
import * as schema from '@/db/schema'
import { Engine } from '@/server/engine'

class RolledBack extends Error {}

const url = process.env.DATABASE_URL
const describeDb = url ? describe : describe.skip

describeDb('dining', () => {
  let client: ReturnType<typeof postgres>
  const run = crypto.randomUUID()

  beforeAll(() => {
    client = postgres(url!, { max: 2, prepare: false })
  })
  afterAll(async () => {
    await client?.end()
  })

  it('reads what is due, keeps it raw, and shows it on the day with the table booked', async () => {
    const db = drizzle(client, { schema })
    // The raw layer is shared and append-only, so everything here is rolled back.
    const done = db.transaction(async (inside) => {
      const tx = Object.assign(inside, { $client: client })
      const [household] = await tx.insert(schema.households).values({ name: `Dining ${run}` }).returning()
      const at = (today: string) => new Engine({ householdId: household!.id, actorUserId: null, db: tx, today })
      let asked: string[] = []
      const supaPark: typeof fetch = async (input) => {
        const address = String(input)
        asked.push(address)
        const items = [{ restaurant: `Nomad Lounge ${run}`, slug: 'nomad-lounge', park: 'ak', tier: 'Moderate', open_rate: '43%' }]
        const data = [{ restaurant_slug: 'nomad-lounge', name: 'Nomad Lounge', park: 'ak', openings_first_seen_by_hour: { weekday: { top_hours: [{ hour_24: 9, share_pct: 12 }] } } }]
        return new Response(JSON.stringify({ as_of: crypto.randomUUID(), ...(address.includes('hardest') ? { items } : { data }) }), { headers: { 'content-type': 'application/json' } })
      }
      const read = (today: string, options: { now?: boolean; fetchImpl?: typeof fetch } = {}) => {
        asked = []
        return at(today).refreshDining({ fetchImpl: supaPark, pauseMs: 0, ...options })
      }
      const tripId = (await at('2027-01-01').createTrip({ name: 'Disney', startDate: '2027-03-07', endDate: '2027-03-09', travelers: [{ name: 'Josh', band: 'adult', driver: false }], car: { pick: 'none' } })).id
      expect((await at('2027-01-10').diningView(tripId))!).toMatchObject({ readOn: null, problems: [] })

      // A refusal stops it, and the next read asks only for what is still missing.
      const refused: typeof fetch = async (input) => (asked.length >= 3 ? new Response('', { status: 429 }) : supaPark(input))
      expect(await read('2027-01-10', { fetchImpl: refused })).toEqual({ asked: 3, problem: 'SupaPark answered 429' })
      expect(await read('2027-01-10')).toEqual({ asked: 7, problem: null })
      expect(asked.every((a) => a.startsWith('https://supapark.com/api/agent/tools/get_'))).toBe(true)

      // Read again once it is three days old, or once a day when a person asks.
      expect((await read('2027-01-12')).asked).toBe(0)
      expect((await read('2027-01-12', { now: true })).asked).toBe(10)
      expect((await read('2027-01-12', { now: true })).asked).toBe(0)
      expect((await read('2027-01-15')).asked).toBe(10)

      const engine = at('2027-01-15')
      const day = (await engine.listTripDays(tripId)).find((d) => d.date === '2027-03-08')!
      await engine.updateTripDay(tripId, day.id, { park: 'animal_kingdom', plan: { parkChosen: true } })
      await engine.addReservation(tripId, { date: day.date, time: '17:30', kind: 'dining', name: `Nomad Lounge ${run}`, park: 'animal_kingdom', confirmation: null, party: 1, perPersonCents: null, lineId: null, note: null })
      const view = (await engine.diningView(tripId))!
      expect(view).toMatchObject({ readOn: '2027-01-15', problems: [] })
      const shown = view.days.find((d) => d.dayId === day.id)!
      expect(shown.inParks[0]!.tables).toMatchObject([{ name: `Nomad Lounge ${run}`, tier: 'moderate', openings: { weekday: { hours: [9] } } }])
      expect(shown.booked).toHaveLength(1)
      expect(await new Engine({ householdId: crypto.randomUUID(), actorUserId: null, db: tx }).diningView(tripId)).toBeNull()

      throw new RolledBack()
    })
    await expect(done).rejects.toBeInstanceOf(RolledBack)
  })
})
