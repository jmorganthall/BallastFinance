/**
 * The DVC API test on Data collection (D72, proposed) against a real
 * database and a fake fetch: a JSON answer is kept raw, then summed up, and
 * the newest kept answer reads back the same; a refusal or a page that is
 * not JSON keeps nothing and says why.
 */

import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { drizzle } from 'drizzle-orm/postgres-js'
import postgres from 'postgres'
import * as schema from '@/db/schema'
import { Engine } from '@/server/engine'

const url = process.env.DATABASE_URL
const describeDb = url ? describe : describe.skip

const answering = (body: string, status: number, contentType = 'application/json') =>
  (async () => new Response(body, { status, headers: { 'content-type': contentType } })) as unknown as typeof fetch

describeDb('the DVC API test', () => {
  let client: ReturnType<typeof postgres>
  let engine: Engine
  const TODAY = '2026-11-29'
  const QUERY = { firstNight: '2027-06-01', lastNight: '2027-06-07' } as const

  beforeAll(async () => {
    client = postgres(url!, { max: 4, prepare: false })
    const db = drizzle(client, { schema })
    const [household] = await db.insert(schema.households).values({ name: `DVC ${crypto.randomUUID()}` }).returning()
    engine = new Engine({ householdId: household!.id, actorUserId: null, db, today: TODAY })
  })

  afterAll(async () => {
    await client?.end()
  })

  it('keeps a JSON answer raw and sums it up, and reads the newest back', async () => {
    // A body no other run has kept: the raw layer is append-only and one body is one pull.
    const body = JSON.stringify({
      run: crypto.randomUUID(),
      data: {
        'BLT-STU-SV': { availabilityLevel: 'high', pointCost: 22, rentalCost: { standard: 484, resortCode: 'BLT' } },
        'POLYV-BUNG-LV': { availabilityLevel: 'high', pointCost: 200, rentalCost: { standard: 4400, resortCode: 'POLYV' } },
      },
    })
    const done = await engine.testDvcApi(QUERY, { fetchImpl: answering(body, 200), enabled: true })
    expect(done.summary.skus).toBe(2)
    expect(done.summary.roomTypes.map((t) => t.roomType)).toEqual(['STU'])
    expect(done.summary.unknown.map((u) => u.sku)).toEqual(['POLYV-BUNG-LV'])

    const raw = await engine.sourcePull(done.pullId)
    expect(raw).toMatchObject({ source: 'dvc_availability', mediaType: 'application/json', body })
    expect(raw!.url).toContain('startDate=2027-06-01&endDate=2027-06-08')

    const latest = await engine.latestDvcAvailability()
    expect(latest!.summary!.skus).toBe(2)
    expect(latest!.stay).toEqual({ firstNight: '2027-06-01', lastNight: '2027-06-07', checkOut: '2027-06-08', nights: 7 })
  })

  it('keeps nothing and says so when the API refuses or answers with a page', async () => {
    await expect(engine.testDvcApi(QUERY, { fetchImpl: answering('{"error":"forbidden"}', 403), enabled: true })).rejects.toThrow(/HTTP 403/)
    await expect(engine.testDvcApi(QUERY, { fetchImpl: answering('<html>blocked</html>', 200, 'text/html'), enabled: true })).rejects.toThrow(/not JSON/)
  })

  it('is refused when looking things up is switched off', async () => {
    await expect(engine.testDvcApi(QUERY, { fetchImpl: answering('{}', 200), enabled: false })).rejects.toThrow(/switched off/)
  })
})
