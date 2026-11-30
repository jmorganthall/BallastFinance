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

  it('reads, lands raw, holds, keeps and shapes a night', async () => {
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
    expect(first).toMatchObject({ read: 1, reread: 0, unchanged: 0, failed: [] })
    const chart = first.pull!.charts[0]!
    expect(chart.failures).toEqual([])
    expect(chart.resorts).toEqual([
      expect.objectContaining({ resortId: 'wdw-polynesian-villas', year: 2027, nights: 365, from: '2027-01-01', to: '2027-12-31' }),
    ])
    const raw = await engine.sourcePull(chart.pullId)
    expect(raw).toMatchObject({ source: 'dvc_points', how: 'fetched', mediaType: 'application/pdf' })
    expect(Buffer.from(raw!.body, 'base64').subarray(0, 5).toString()).toBe('%PDF-')
    expect((await engine.pendingPointsPull())!.charts).toHaveLength(1)
    await expect(db.update(schema.sourcePulls).set({ body: 'JVBERi0x' }).where(eq(schema.sourcePulls.id, chart.pullId))).rejects.toThrow()

    // The same file while its chart still waits: read again from the raw pull, held once, nothing new landed.
    const again = await engine.pullPointCharts({ fetchImpl: fake, addresses: [ADDRESS] })
    expect(again).toMatchObject({ read: 0, reread: 1, unchanged: 0, failed: [] })
    expect(again.pull!.charts).toHaveLength(1)
    expect(again.pull!.charts[0]).toMatchObject({ pullId: chart.pullId, failures: [] })
    expect((await engine.pendingPointsPull())!.charts).toHaveLength(1)

    // Kept: one row per night, naming the pull and the chart's own name for the resort.
    expect(await engine.keepPointsPull()).toEqual({ nights: 365, resorts: 1, leftOut: 0 })
    expect(await engine.pendingPointsPull()).toBeNull()
    const points = await engine.resortNightPoints({ from: '2027-09-01', to: '2027-09-30' })
    expect(points).toHaveLength(30)
    expect(points.find((p) => p.night === '2027-09-04')).toMatchObject({ resortId: 'wdw-polynesian-villas', points: [18, 24, 29], chartYear: 2027 })
    const [row] = await db.select().from(schema.resortNightPoints).where(eq(schema.resortNightPoints.night, '2027-09-04'))
    expect(row).toMatchObject({ pullId: chart.pullId, sourceName: expect.stringMatching(/^Disney['’]s Polynesian Villas & Bungalows/), chartKind: 'dvc' })

    // The same file again: kept raw already, nothing held.
    expect(await engine.pullPointCharts({ fetchImpl: fake, addresses: [ADDRESS] })).toEqual({ pull: null, read: 0, reread: 0, unchanged: 1, failed: [] })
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
    expect(done).toEqual({ pull: null, read: 0, reread: 0, unchanged: 0, failed: ['2027_POLYV.pdf answered 503'] })
    const html = (async () => new Response('<html>moved</html>', { status: 200 })) as unknown as typeof fetch
    expect((await engine.pullPointCharts({ fetchImpl: html, enabled: true, addresses: [ADDRESS] })).failed).toEqual(['2027_POLYV.pdf did not answer with a PDF'])
  })
})
