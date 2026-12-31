/**
 * Disney's points charts end to end against a real database (D66,
 * proposed): read only when switched on, each PDF landed raw (base64,
 * append-only) before it is read, held with its checks and resort match,
 * kept as points per resort and night naming the pull, and then a night's
 * price shaped by them. The same file again is not held again. No network:
 * the fetch is a fake that answers with a PDF built in the test.
 */

import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { drizzle } from 'drizzle-orm/postgres-js'
import { eq } from 'drizzle-orm'
import postgres from 'postgres'
import * as schema from '@/db/schema'
import { Engine } from '@/server/engine'
import { nightCosts, priceFactsFor, windowLodging, type PointChartAddress } from '@/domain'
import { pdfOf, polyItems } from '@/domain/__tests__/fixtures/point-charts'

const url = process.env.DATABASE_URL
const describeDb = url ? describe : describe.skip

describeDb("Disney's points charts", () => {
  let client: ReturnType<typeof postgres>
  let db: ReturnType<typeof drizzle<typeof schema>>
  let engine: Engine
  const TODAY = '2026-11-28'
  const ADDRESS: PointChartAddress = { url: 'https://documents.disneyvacationclub.com/vision-dam/digital/parks-platform/parks-standard-assets/disney-vacation-club/points/2027_POLYV.pdf', kind: 'dvc', year: 2027 }
  // A file no other run has pulled: the raw layer is append-only and one body is one pull.
  const PDF = pdfOf(polyItems({ dash: '-' }), `run ${crypto.randomUUID()}`)

  beforeAll(async () => {
    client = postgres(url!, { max: 4, prepare: false })
    db = drizzle(client, { schema })
    const [household] = await db.insert(schema.households).values({ name: `Points ${crypto.randomUUID()}` }).returning()
    engine = new Engine({ householdId: household!.id, actorUserId: null, db, today: TODAY })
    await db.delete(schema.resortNightPoints)
  })

  afterAll(async () => {
    await db.delete(schema.resortNightPoints)
    await db.delete(schema.lodgingRates).where(eq(schema.lodgingRates.source, 'points-test'))
    await client?.end()
  })

  it('reads, lands raw, saves and shapes a night', async () => {
    const asked: { url: string; headers: Record<string, string> }[] = []
    const fake = (async (input: string | URL | Request, init?: RequestInit) => {
      asked.push({ url: String(input), headers: Object.fromEntries(Object.entries(init?.headers ?? {}).map(([k, v]) => [k.toLowerCase(), String(v)])) })
      return new Response(new Uint8Array(PDF).buffer, { status: 200, headers: { 'content-type': 'application/pdf' } })
    }) as unknown as typeof fetch

    // Off until the household switches it on.
    expect(await engine.pointsPullOn()).toBe(false)
    await expect(engine.pullPointCharts({ fetchImpl: fake, addresses: [ADDRESS] })).rejects.toThrow(/switched off/)
    expect(asked).toHaveLength(0)
    await engine.setPointsPullOn(true)

    const first = await engine.pullPointCharts({ fetchImpl: fake, addresses: [ADDRESS] })
    expect(asked[0]!.url).toBe(ADDRESS.url)
    expect(asked[0]!.headers['user-agent']).toMatch(/^BallastFinance\//)
    expect(asked[0]!.headers).not.toHaveProperty('origin')
    expect(asked[0]!.headers).not.toHaveProperty('referer')
    // Saved at once: one row per night, naming the pull and the chart's own name for the resort.
    expect(first).toEqual({ read: 1, reread: 0, unchanged: 0, failed: [], nights: 365, resorts: 1, leftOut: 0 })
    expect(await engine.pendingPointsPull()).toBeNull()
    const [row] = await db.select().from(schema.resortNightPoints).where(eq(schema.resortNightPoints.night, '2027-09-04'))
    expect(row).toMatchObject({ sourceName: expect.stringMatching(/^Disney['’]s Polynesian Villas & Bungalows/), chartKind: 'dvc' })
    const raw = await engine.sourcePull(row!.pullId)
    expect(raw).toMatchObject({ source: 'dvc_points', how: 'fetched', mediaType: 'application/pdf' })
    expect(Buffer.from(raw!.body, 'base64').subarray(0, 5).toString()).toBe('%PDF-')
    await expect(db.update(schema.sourcePulls).set({ body: 'JVBERi0x' }).where(eq(schema.sourcePulls.id, row!.pullId))).rejects.toThrow()

    const points = await engine.resortNightPoints({ from: '2027-09-01', to: '2027-09-30' })
    expect(points).toHaveLength(30)
    expect(points.find((p) => p.night === '2027-09-04')).toMatchObject({ resortId: 'wdw-polynesian-villas', points: [18, 24, 29], chartYear: 2027 })
    // The same file again: kept raw already, nothing to save.
    expect(await engine.pullPointCharts({ fetchImpl: fake, addresses: [ADDRESS] })).toEqual({ read: 0, reread: 0, unchanged: 1, failed: [], nights: 0, resorts: 0, leftOut: 0 })
    expect(await engine.pendingPointsPull()).toBeNull()

    // A chart that failed its checks waits, and is read again from the same bytes; what is saved stands until it passes.
    await db.delete(schema.resortNightPoints)
    await engine.putSetting('points_chart_pull', { heldOn: TODAY, charts: [{ pullId: row!.pullId, url: ADDRESS.url, kind: ADDRESS.kind, resorts: [], failures: ['A check failed.'] }] })
    expect((await engine.settleWaitingData()).nights).toBe(0)
    expect((await engine.pendingPointsPull())!.charts).toHaveLength(1)
    expect(await engine.pullPointCharts({ fetchImpl: fake, addresses: [ADDRESS] })).toMatchObject({ reread: 1, nights: 365 })
    expect(await engine.pendingPointsPull()).toBeNull()

    // Disney's month figure for the resort, then a Saturday and a Monday shaped by the kept chart.
    await engine.recordLodgingRates([
      { source: 'points-test', stay: "Disney's Polynesian Villas & Bungalows", period: 'month', periodStart: '2027-09-01', nightlyCents: 300_00, observedOn: '2026-11-01', fetchedOn: TODAY, sourceUrl: 'https://resortings.com/' },
    ])
    const catalogue = await engine.resortCatalogue()
    const facts = priceFactsFor('Polynesian Villas', { rates: await engine.lodgingRates({ from: '2027-09-01', to: '2027-09-30' }), quotes: [] }, catalogue)
    const costs = nightCosts({ nights: ['2027-09-04', '2027-09-06'], stay: facts.stay, rates: facts.rates, quotes: [], today: TODAY, points: await engine.pointsShaping({ from: '2027-08-01', to: '2027-10-31' }) })
    expect(costs.map((c) => c.winner!.cents)).toEqual([360_00, 300_00])
    expect(windowLodging(costs).certainty).toBe('predicted')
    await engine.setPointsPullOn(false)
  })

  it('says which charts could not be read, and holds nothing for them', async () => {
    const down = (async () => new Response('Service Unavailable', { status: 503 })) as unknown as typeof fetch
    const done = await engine.pullPointCharts({ fetchImpl: down, enabled: true, addresses: [ADDRESS] })
    expect(done).toMatchObject({ read: 0, failed: ['2027_POLYV.pdf answered 503'], nights: 0 })
    expect(await engine.sourceTry('points')).toMatchObject({ problem: expect.stringMatching(/503/) })
    const html = (async () => new Response('<html>moved</html>', { status: 200 })) as unknown as typeof fetch
    expect((await engine.pullPointCharts({ fetchImpl: html, enabled: true, addresses: [ADDRESS] })).failed).toEqual(['2027_POLYV.pdf did not answer with a PDF'])
  })
})
