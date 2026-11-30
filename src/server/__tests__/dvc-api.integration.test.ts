/**
 * The DVC API test on Data collection (D72, proposed) against a real
 * database and a fake fetch: a JSON answer is kept raw, then summed up, and
 * the newest kept answer reads back the same; a refusal or a page that is
 * not JSON keeps nothing and says why. The weekly pull asks plainly, a week
 * at a time, skips a week kept in the last six days, stops at the first
 * refusal and keeps why; Find reads the kept answers back.
 */

import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { drizzle } from 'drizzle-orm/postgres-js'
import postgres from 'postgres'
import * as schema from '@/db/schema'
import { addDays, dvcPullBlocks, DVC_PULL_MONTH_GAP_MS, DVC_PULL_WEEK_GAP_MS } from '@/domain'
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

  describe('the weekly pull', () => {
    // A Monday far ahead, different each run: the raw layer is shared and append-only, so another run's weeks must not count as fresh here.
    const MONDAY = addDays('2100-01-04', 7 * Math.floor(Math.random() * 20_000))
    let weekly: Engine
    let householdId: string
    const asked: { url: string; headers: Record<string, string> }[] = []
    const fakeApi = (refuseAt: number | null = null) =>
      (async (input: string | URL | Request, init?: RequestInit) => {
        const url = String(input)
        asked.push({ url, headers: Object.fromEntries(new Headers(init?.headers).entries()) })
        if (refuseAt !== null && asked.length === refuseAt) return new Response('{"error":"slow down"}', { status: 429, headers: { 'content-type': 'application/json' } })
        const body = JSON.stringify({
          run: crypto.randomUUID(),
          data: {
            'BLT-STU-SV': { availabilityLevel: 'high', pointCost: 140, rentalCost: { standard: 3360, resortCode: 'BLT' } },
            'BLT-1BR-SV': { availabilityLevel: 'none', pointCost: 260, rentalCost: { standard: 6240, resortCode: 'BLT' } },
            'AULV-STU-SV': { availabilityLevel: 'high', pointCost: 150, rentalCost: { standard: 3600, resortCode: 'AULV' } },
          },
        })
        return new Response(body, { status: 200, headers: { 'content-type': 'application/json' } })
      }) as unknown as typeof fetch

    beforeAll(async () => {
      const db = drizzle(client, { schema })
      const [household] = await db.insert(schema.households).values({ name: `DVC weekly ${crypto.randomUUID()}` }).returning()
      householdId = household!.id
      weekly = new Engine({ householdId, actorUserId: null, db, today: MONDAY })
    })

    it('is off until the household switches it on', async () => {
      expect(await weekly.dvcAvailabilityPullOn()).toBe(false)
      await expect(weekly.pullDvcAvailability({ fetchImpl: fakeApi() })).rejects.toThrow(/switched off/)
      await weekly.setDvcAvailabilityPullOn(true)
      expect(await weekly.dvcAvailabilityPullOn()).toBe(true)
      await expect(weekly.pullDvcAvailability({ fetchImpl: fakeApi(), enabled: false })).rejects.toThrow(/switched off/)
      expect(asked).toHaveLength(0)
    })

    it('asks a week at a time, plainly and seconds apart, and stops at the first refusal, keeping why', async () => {
      asked.length = 0
      const waits: number[] = []
      const run = await weekly.pullDvcAvailability({ fetchImpl: fakeApi(3), enabled: true, blocks: 5, wait: async (ms) => void waits.push(ms) })
      expect(run).toMatchObject({ ranOn: MONDAY, shape: 'week', blocks: 5, asked: 3, kept: 2, unchanged: 0, skipped: 0 })
      expect(run.finishedAt).not.toBeNull()
      expect(run.stoppedBecause).toMatch(/HTTP 429/)
      expect(waits).toEqual([DVC_PULL_WEEK_GAP_MS, DVC_PULL_WEEK_GAP_MS])
      const blocks = dvcPullBlocks(MONDAY, 5)
      expect(asked[0]!.url).toContain(`startDate=${blocks[0]!.firstNight}&endDate=${addDays(blocks[0]!.lastNight, 1)}`)
      for (const a of asked) {
        expect(Object.keys(a.headers).sort()).toEqual(['accept', 'user-agent'])
        expect(a.headers.accept).toBe('application/json')
      }
      expect(await weekly.lastDvcPullRun()).toEqual(run)
    })

    it('skips a week kept in the last six days and asks the rest', async () => {
      asked.length = 0
      const run = await weekly.pullDvcAvailability({ fetchImpl: fakeApi(), enabled: true, blocks: 5, wait: async () => {} })
      expect(run).toMatchObject({ asked: 3, kept: 3, skipped: 2, stoppedBecause: null })
      const later = new Engine({ householdId, actorUserId: null, db: drizzle(client, { schema }), today: addDays(MONDAY, 7) })
      asked.length = 0
      const nextWeek = await later.pullDvcAvailability({ fetchImpl: fakeApi(), enabled: true, blocks: 1, wait: async () => {} })
      expect(nextWeek).toMatchObject({ asked: 1, skipped: 0 })
    })

    it('reads the kept answers back for Find, one per week asked, newest first', async () => {
      const blocks = dvcPullBlocks(MONDAY, 5)
      const kept = await weekly.dvcKeptAnswers({ from: blocks[0]!.firstNight, to: blocks[4]!.lastNight })
      expect(kept.map((k) => k.stay.firstNight).sort()).toEqual(blocks.map((b) => b.firstNight))
      expect(kept[0]!.read.rows.filter((r) => r.resortCode === 'BLT')).toHaveLength(2)
      expect(await weekly.dvcKeptAnswers({ from: addDays(MONDAY, -400), to: addDays(MONDAY, -300) })).toEqual([])
    })

    it('asks a week at a time across the horizon until a month-wide answer lists each night', async () => {
      // Over twelve months when the household has set no horizon.
      const plan = await weekly.dvcPullPlanNow({ listsNights: false })
      expect(plan.shape).toBe('week')
      expect(plan.blocks).toHaveLength(53)
      expect(plan.months).toBe(12)
    })

    it('asks a month at a time, 5 seconds apart, once a month-wide answer listed each night', async () => {
      const monthly = new Engine({ householdId, actorUserId: null, db: drizzle(client, { schema }), today: addDays(MONDAY, 28) })
      const nightly = (async () =>
        new Response(
          JSON.stringify({
            run: crypto.randomUUID(),
            data: { 'BLT-STU-SV': { availabilityLevel: 'partial', pointCost: 600, rentalCost: { standard: 14400, resortCode: 'BLT' }, calendar: [{ date: '2100-01-01', availabilityLevel: 'high' }] } },
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        )) as unknown as typeof fetch
      // A 30-night answer well past the three blocks asked below, so none of them is skipped as already kept, whatever the date.
      const wide = { firstNight: addDays(MONDAY, 400), lastNight: addDays(MONDAY, 429) }
      await monthly.testDvcApi(wide, { fetchImpl: nightly, enabled: true })
      const detail = await monthly.dvcMonthWideNightDetail()
      expect(detail!.detail).toMatchObject({ listsNights: true, where: 'data.<SKU>.calendar[].date' })
      const latest = await monthly.latestDvcAvailability()
      expect(latest!.nightDetail!.listsNights).toBe(true)
      asked.length = 0
      const waits: number[] = []
      const run = await monthly.pullDvcAvailability({ fetchImpl: fakeApi(), enabled: true, blocks: 3, wait: async (ms) => void waits.push(ms) })
      expect(run).toMatchObject({ shape: 'month', blocks: 3, asked: 3, skipped: 0 })
      expect(waits).toEqual([DVC_PULL_MONTH_GAP_MS, DVC_PULL_MONTH_GAP_MS])
      // Consecutive months: the second block starts the first of a month.
      expect(asked[1]!.url).toMatch(/startDate=\d{4}-\d{2}-01&/)
    })
  })
})
