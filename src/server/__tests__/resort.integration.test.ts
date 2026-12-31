/**
 * Resorts and the raw layer against a real database (D64, proposed): the
 * seeded resort list reads back whole and valid, a paste is kept raw and
 * append-only before anything read from it is kept, the rates name the
 * pull they came from, and Explore prices a stay a person spelled one way
 * from Disney's rate spelled another. No network.
 */

import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { drizzle } from 'drizzle-orm/postgres-js'
import { eq } from 'drizzle-orm'
import postgres from 'postgres'
import * as schema from '@/db/schema'
import { Engine } from '@/server/engine'
import { DEFAULT_TRIP_ADD_ONS, DEFAULT_TRIP_SHAPE } from '@/domain'

const url = process.env.DATABASE_URL
const describeDb = url ? describe : describe.skip

describeDb('resorts and raw pulls', () => {
  let client: ReturnType<typeof postgres>
  let db: ReturnType<typeof drizzle<typeof schema>>
  let engine: Engine
  const TODAY = '2026-10-31'
  // A page no other test pastes, so its fingerprint is this test's own.
  const PAGE = [
    `Resort test ${crypto.randomUUID()}`,
    'MONTH\tALL RESORTS\tVS YEAR\tVALUE\tMODERATE\tDELUXE',
    'January 2027 AMONG THE 3 CHEAPEST\t$494\t-10%\t$173\t$294\t$633',
    'February 2027\t$547\t+0%\t$211\t$328\t$696',
    'RESORT\tJAN\tFEB\tYEAR\tROOM ALERT',
    'Pop Century Resort\t$190\t$205\t$198\tWatch',
    'Every figure is Disney’s own average price per night for a four-night midweek stay, as published on Disney’s own site in September 2026.',
  ].join('\n')

  beforeAll(async () => {
    client = postgres(url!, { max: 4, prepare: false })
    db = drizzle(client, { schema })
    const [household] = await db.insert(schema.households).values({ name: `Resorts ${crypto.randomUUID()}` }).returning()
    engine = new Engine({ householdId: household!.id, actorUserId: null, db, today: TODAY })
    await db.delete(schema.lodgingRates)
  })

  afterAll(async () => {
    await db.delete(schema.lodgingRates)
    await client?.end()
  })

  it('reads the seeded resort list back whole, every row on its brand\'s ladder', async () => {
    const { resorts, aliases, perks } = await engine.resortCatalogue()
    expect(resorts.filter((r) => r.destination === 'wdw')).toHaveLength(32)
    expect(resorts.filter((r) => r.destination === 'uor')).toHaveLength(11)
    expect(aliases.length).toBeGreaterThan(0)
    expect(perks.map((p) => p.resortId).sort()).toEqual(['uor-hard-rock', 'uor-portofino-bay', 'uor-royal-pacific'])
  })

  it('reads every resort\'s area and ways back, placed on its own brand (D68, proposed)', async () => {
    const { areas, transport } = await engine.resortCatalogue()
    expect(areas).toHaveLength(32)
    expect(transport.length).toBeGreaterThan(50)
    const placed = await engine.placedResorts()
    expect(placed).toHaveLength(43)
    expect(placed.find((p) => p.resort.id === 'wdw-polynesian-village')).toMatchObject({ area: 'magic_kingdom' })
    expect(placed.find((p) => p.resort.id === 'wdw-polynesian-village')!.ways).toContainEqual({ mode: 'monorail', place: 'epcot', transfers: 1 })
    await expect(db.insert(schema.resortTransport).values({ resortId: 'wdw-pop-century', mode: 'bus', place: 'epcot', source: 'test', sourceUrl: 'https://example.com/', observedOn: TODAY })).rejects.toThrow()
    await expect(db.insert(schema.resortAreas).values({ resortId: 'uor-test-none', area: 'epcot', source: 'test', sourceUrl: 'https://example.com/', observedOn: TODAY })).rejects.toThrow()
  })

  it('refuses a resort off its brand\'s ladder at the database too', async () => {
    await expect(db.insert(schema.resorts).values({ id: 'uor-test', destination: 'uor', brand: 'universal', name: `Test ${crypto.randomUUID()}`, tier: 'moderate', dvc: false })).rejects.toThrow()
    await expect(db.insert(schema.resorts).values({ id: 'uor-test', destination: 'uor', brand: 'universal', name: `Test ${crypto.randomUUID()}`, tier: 'value', dvc: true })).rejects.toThrow()
  })

  it('keeps a paste raw before its rates, once however often it is pasted, and the rates name it', async () => {
    expect((await engine.readLodgingPaste(PAGE)).kept).toBeGreaterThan(0)
    await engine.readLodgingPaste(PAGE)
    const landed = await db.select({ id: schema.sourcePulls.id }).from(schema.sourcePulls).where(eq(schema.sourcePulls.body, PAGE))
    expect(landed).toHaveLength(1)
    const raw = await engine.sourcePull(landed[0]!.id)
    expect(raw).toMatchObject({ source: 'resortings', how: 'pasted', mediaType: 'text/plain', body: PAGE, pulledOn: TODAY })
    expect(raw!.sha256).toMatch(/^[0-9a-f]{64}$/)

    const rows = await db.select().from(schema.lodgingRates).where(eq(schema.lodgingRates.stay, 'Pop Century Resort'))
    expect(rows).toHaveLength(2)
    expect(rows.every((r) => r.pullId === landed[0]!.id)).toBe(true)
  })

  it('will not let a kept pull be changed or removed', async () => {
    const id = await engine.landPull({ source: 'test', url: 'https://example.com/', how: 'fetched', mediaType: 'text/plain', body: `raw ${crypto.randomUUID()}`, pulledOn: TODAY })
    // Drizzle wraps the database's refusal; the trigger's own words are its cause.
    const refusal = { cause: expect.objectContaining({ message: expect.stringMatching(/append-only/) }) }
    await expect(db.update(schema.sourcePulls).set({ body: 'edited' }).where(eq(schema.sourcePulls.id, id))).rejects.toMatchObject(refusal)
    await expect(db.delete(schema.sourcePulls).where(eq(schema.sourcePulls.id, id))).rejects.toMatchObject(refusal)
    expect((await engine.sourcePull(id))!.body).toMatch(/^raw /)
  })

  it('prices a stay spelled one way from Disney\'s rate spelled another', async () => {
    await engine.setTripShape({ ...DEFAULT_TRIP_SHAPE, parkDaysMin: 3, parkDaysMax: 3, stay: { kind: 'resort', name: "Disney's Pop Century" } })
    await engine.setBlackoutDates([
      { from: '2026-11-01', to: '2027-01-09', label: 'Not yet' },
      { from: '2027-01-20', to: '2027-12-31', label: 'Not then' },
    ])
    const r = await engine.explore()
    expect(r.stay).toBe("Disney's Pop Century")
    expect(r.top[0]!.price?.lodging).toMatchObject({ perNightCents: 190_00, weakest: 'rates_month' })
    await engine.setBlackoutDates([])
    await engine.setTripShape(DEFAULT_TRIP_SHAPE)
  })

  it('predicts a week Disney has not priced from its rate a year earlier, and says it is predicted (D64 (6))', async () => {
    // Pop Century's November a year back; Disney has published nothing for November 2026 in this database.
    await engine.recordLodgingRates([
      { source: 'resortings', stay: 'Pop Century Resort', period: 'month', periodStart: '2025-11-01', nightlyCents: 170_00, observedOn: '2025-09-01', fetchedOn: '2025-09-15', sourceUrl: 'https://resortings.com/' },
    ])
    await engine.setTripShape({ ...DEFAULT_TRIP_SHAPE, parkDaysMin: 3, parkDaysMax: 3, stay: { kind: 'resort', name: "Disney's Pop Century" } })
    await engine.setBlackoutDates([{ from: '2026-12-01', to: '2027-12-31', label: 'Not then' }])
    const r = await engine.explore()
    const lodging = r.top[0]!.price!.lodging
    expect(lodging).toMatchObject({ certainty: 'predicted', weakest: 'predicted', perNightCents: 170_00 })
    expect(lodging.bases[0]).toMatch(/Disney's rate for the month a year earlier, \$170\.00 a night/)
    await engine.setBlackoutDates([])
    await engine.setTripShape(DEFAULT_TRIP_SHAPE)
  })

  it('prices every kept resort for the searched dates, whole trip by car, cheapest sleep first (D68, proposed)', async () => {
    await engine.setBlackoutDates([])
    await engine.setUsualParty([
      { personId: null, name: 'Adult one', band: 'adult', parkHopper: false, driver: false, userId: null },
      { personId: null, name: 'Adult two', band: 'adult', parkHopper: false, driver: false, userId: null },
      { personId: null, name: 'Child', band: 'child', parkHopper: false, driver: false, userId: null },
    ])
    await engine.setTripAddOns({ memoryMaker: true, parkHopper: 'everyone', lightningLane: { magic_kingdom: 'multi_pass', epcot: 'none', hollywood_studios: 'none', animal_kingdom: 'none' } })
    await engine.recordLodgingRates([
      { source: 'resortings', stay: 'Pop Century Resort', period: 'month', periodStart: '2027-03-01', nightlyCents: 190_00, observedOn: '2026-10-01', fetchedOn: TODAY, sourceUrl: 'https://resortings.com/' },
      { source: 'resortings', stay: 'Art of Animation Resort', period: 'month', periodStart: '2027-03-01', nightlyCents: 300_00, observedOn: '2026-10-01', fetchedOn: TODAY, sourceUrl: 'https://resortings.com/' },
    ])
    const search = { from: '2027-03-01', to: '2027-03-31', days: '3', resort: 'wdw-pop-century,wdw-art-of-animation' }
    const r = await engine.exploreOptions(search)
    expect(r.resorts).toBe(2)
    expect(r.universalLeftOut).toBe(false)
    expect(r.search.parkDays).toEqual({ min: 3, max: 3 })
    const best = r.top[0]!
    expect(best.resort.resort.id).toBe('wdw-pop-century')
    expect(r.top.every((o) => o.window.startDate >= '2027-03-01' && o.window.endDate <= '2027-03-31')).toBe(true)
    const part = (key: string) => best.parts.find((p) => p.key === key)
    expect(part('tickets')!.cents).toBe((2 * 11_900 + 11_400) * 3)
    expect(part('park_hopper')!.cents).toBe(3 * 10_500)
    expect(part('lightning_lane')!.cents).toBe(3 * 3_000)
    expect(part('memory_maker')!.cents).toBe(18_500)
    expect(best.notIncluded).toContain('Tolls, each way')
    expect(best.totalCents).toBe(best.parts.reduce((s, p) => s + (p.cents ?? 0), 0))

    // Find lists the dates first, each with its cheapest resort; opening one lists every resort for it.
    const choice = r.choices[0]!
    expect(choice.cheapest.resort.resort.id).toBe('wdw-pop-century')
    expect(choice.resorts).toBe(2)
    const opened = await engine.exploreOptions({ ...search, park: choice.window.firstParkDate, pd: `${choice.window.parkDays}` })
    expect(opened.focused.map((o) => o.resort.resort.id)).toEqual(['wdw-pop-century', 'wdw-art-of-animation'])
    expect(opened.focused[0]!.totalCents).toBe(choice.cheapest.totalCents)
    // A search's own Lightning Lane prices the whole search with it, leaving the usual alone.
    const premier = await engine.exploreOptions({ ...search, park: choice.window.firstParkDate, pd: '3', ll: 'mk-premier' })
    expect(premier.addOns.lightningLane.magic_kingdom).toBe('premier')
    expect(premier.usualAddOns.lightningLane.magic_kingdom).toBe('multi_pass')
    expect(premier.focused[0]!.parts.find((p) => p.key === 'lightning_lane')!.cents).toBe(3 * premier.lightningLanePerDay.premier!)

    // Universal waits on its park data, so a search for it alone keeps nothing and says why.
    const universal = await engine.exploreOptions({ ...search, resort: undefined, brand: 'universal' })
    expect(universal.top).toEqual([])
    expect(universal.universalLeftOut).toBe(true)
    await expect(engine.exploreOptions({ area: 'downtown' })).rejects.toThrow(/not a resort area/)

    await engine.setUsualParty([])
    await engine.setTripAddOns(DEFAULT_TRIP_ADD_ONS)
  })

  it('keeps each text page a feed fetches raw under its host, once, and passes the answer on untouched', async () => {
    const tag = crypto.randomUUID()
    const json = JSON.stringify({ daily: { time: ['2026-11-28'], tag } })
    const answers: Record<string, () => Response> = {
      'https://feed.test/weather': () => new Response(json, { headers: { 'content-type': 'application/json' } }),
      'https://feed.test/calendar.pdf': () => new Response(`%PDF ${tag}`, { headers: { 'content-type': 'application/pdf' } }),
      'https://feed.test/missing': () => new Response(`gone ${tag}`, { status: 404, headers: { 'content-type': 'text/plain' } }),
      'https://feed.test/empty': () => new Response('', { headers: { 'content-type': 'text/plain' } }),
    }
    const fake = (async (input: string) => answers[input]!()) as unknown as typeof fetch
    const kept = engine.keepingRaw(fake)

    const before = await db.select().from(schema.sourcePulls).where(eq(schema.sourcePulls.source, 'feed.test'))
    const first = await kept('https://feed.test/weather')
    expect(await first.json()).toEqual(JSON.parse(json))
    await kept('https://feed.test/weather')
    expect((await kept('https://feed.test/calendar.pdf')).headers.get('content-type')).toBe('application/pdf')
    expect((await kept('https://feed.test/missing')).status).toBe(404)
    expect(await (await kept('https://feed.test/empty')).text()).toBe('')

    const after = await db.select().from(schema.sourcePulls).where(eq(schema.sourcePulls.source, 'feed.test'))
    const added = after.filter((row) => !before.some((b) => b.id === row.id))
    expect(added).toHaveLength(1)
    expect(added[0]).toMatchObject({ url: 'https://feed.test/weather', how: 'fetched', mediaType: 'application/json', body: json, pulledOn: TODAY })
  })

  it('pulls the resortings.com page only when switched on, holds it like a paste, and asks again only when a price moved (D64 (7))', async () => {
    const page = (popJan: string) => [
      `<html><body><h1>Prices by month ${crypto.randomUUID()}</h1><table>`,
      '<tr><th>MONTH</th><th>ALL RESORTS</th><th>VS YEAR</th><th>VALUE</th><th>MODERATE</th><th>DELUXE</th></tr>',
      '<tr><td>March 2027</td><td>$600</td><td>+2%</td><td>$220</td><td>$350</td><td>$720</td></tr>',
      '</table><table><tr><th>RESORT</th><th>MAR</th><th>YEAR</th><th>ROOM ALERT</th></tr>',
      `<tr><td>Art of Animation Resort</td><td>${popJan}</td><td>$250</td><td>Watch</td></tr></table>`,
      '<p>Every figure is Disney&rsquo;s own average price per night for a four-night midweek stay, as published on Disney&#8217;s own site in October 2026.</p></body></html>',
    ].join('')
    const asked: { url: string; headers: Record<string, string> }[] = []
    let body = page('$240')
    let status = 200
    const fake = (async (url: string, init?: RequestInit) => {
      asked.push({ url, headers: Object.fromEntries(Object.entries((init?.headers ?? {}) as Record<string, string>).map(([k, v]) => [k.toLowerCase(), v])) })
      return new Response(body, { status, headers: { 'content-type': 'text/html; charset=utf-8' } })
    }) as unknown as typeof fetch

    await expect(engine.pullLodgingPage({ fetchImpl: fake, enabled: false })).rejects.toThrow(/switched off/)
    expect(asked).toHaveLength(0)

    const first = await engine.pullLodgingPage({ fetchImpl: fake, enabled: true })
    expect(first.unchanged).toBe(false)
    expect(asked[0]!.url).toBe('https://resortings.com/disney-world-resort-prices-by-month')
    expect(asked[0]!.headers['user-agent']).toMatch(/^BallastFinance\//)
    expect(asked[0]!.headers).not.toHaveProperty('origin')
    expect(asked[0]!.headers).not.toHaveProperty('referer')
    expect(first).toMatchObject({ swings: [] })
    const saved = async (stay = 'Art of Animation Resort') => (await db.select().from(schema.lodgingRates).where(eq(schema.lodgingRates.stay, stay)))[0]!
    expect((await saved()).nightlyCents).toBe(240_00)
    expect(await engine.sourcePull((await saved()).pullId!)).toMatchObject({ source: 'resortings', how: 'fetched', mediaType: 'text/html' })
    expect(await engine.sourceTry('rates')).toEqual({ on: TODAY, problem: null, goodOn: TODAY })

    // The same prices on a fresh copy of the page: kept raw, nothing to save.
    body = page('$240')
    expect(await engine.pullLodgingPage({ fetchImpl: fake, enabled: true })).toEqual({ kept: 0, swings: [], unchanged: true })
    expect(await engine.pendingLodgingPull()).toBeNull()

    // A price moved a little: saved, no question.
    body = page('$255')
    const moved = await engine.pullLodgingPage({ fetchImpl: fake, enabled: true })
    expect(moved).toEqual({ kept: 1, swings: [], unchanged: false })
    expect((await saved()).nightlyCents).toBe(255_00)

    // It moved more than a fifth: one question about that price alone, and the saved one stands until it is answered.
    body = page('$400')
    expect(await engine.pullLodgingPage({ fetchImpl: fake, enabled: true })).toMatchObject({ kept: 0, swings: [{ stay: 'Art of Animation Resort', fromCents: 255_00, toCents: 400_00 }] })
    expect((await saved()).nightlyCents).toBe(255_00)
    expect(await engine.pendingLodgingSwings()).toHaveLength(1)
    // "Keep the old ones": gone, and the same price next week is not asked about again.
    await engine.declineMovedRates()
    expect(await engine.pullLodgingPage({ fetchImpl: fake, enabled: true })).toEqual({ kept: 0, swings: [], unchanged: true })
    expect((await saved()).nightlyCents).toBe(255_00)
    // Another figure is a new question; "Use the new prices" saves it.
    body = page('$410')
    await engine.pullLodgingPage({ fetchImpl: fake, enabled: true })
    expect(await engine.useMovedRates()).toBe(1)
    expect((await saved()).nightlyCents).toBe(410_00)
    await expect(engine.useMovedRates()).rejects.toThrow(/already answered/)

    // A whole page held before pages saved themselves: at start all of it is saved but the price that moved.
    const row = await saved()
    const rate = (stay: string, nightlyCents: number) => ({ source: row.source, stay, period: 'month' as const, periodStart: row.periodStart, nightlyCents, observedOn: row.observedOn, fetchedOn: TODAY, sourceUrl: row.sourceUrl })
    await engine.putSetting('trip_lodging_pull', { source: row.source, label: 'resortings.com', url: row.sourceUrl, basis: null, fetchedOn: TODAY, rates: [rate('Art of Animation Resort', 900_00), rate('Contemporary Resort', 700_00)] })
    expect(await engine.settleWaitingData()).toEqual({ crowds: 0, rates: 1, nights: 0, notes: [] })
    expect((await saved('Contemporary Resort')).nightlyCents).toBe(700_00)
    expect((await saved()).nightlyCents).toBe(410_00)
    expect(await engine.pendingLodgingSwings()).toMatchObject([{ fromCents: 410_00, toCents: 900_00 }])
    expect((await engine.settleWaitingData()).rates).toBe(0)
    await engine.declineMovedRates()

    // The site down, or a page the parser cannot date: a refusal, kept as the last try, and the saved prices stand.
    status = 503
    await expect(engine.pullLodgingPage({ fetchImpl: fake, enabled: true })).rejects.toThrow(/answered 503/)
    expect(await engine.sourceTry('rates')).toMatchObject({ problem: expect.stringMatching(/503/), goodOn: TODAY })
    expect((await saved()).nightlyCents).toBe(410_00)
    status = 200
    body = `<html><body>Under maintenance ${crypto.randomUUID()}</body></html>`
    await expect(engine.pullLodgingPage({ fetchImpl: fake, enabled: true })).rejects.toThrow(/was read, but the page does not say when/)
    expect(await engine.pendingLodgingPull()).toBeNull()
  })

  it('reads resortings.com only once the household switches the weekly read on, on the trip screen', async () => {
    expect(await engine.lodgingPullOn()).toBe(false)
    let asked = 0
    const fake = (async () => {
      asked += 1
      return new Response('<html>nothing dated</html>', { headers: { 'content-type': 'text/html' } })
    }) as unknown as typeof fetch
    await expect(engine.pullLodgingPage({ fetchImpl: fake })).rejects.toThrow(/switched off/)
    expect(asked).toBe(0)
    await engine.setLodgingPullOn(true)
    expect(await engine.lodgingPullOn()).toBe(true)
    await expect(engine.pullLodgingPage({ fetchImpl: fake })).rejects.toThrow(/was read, but/)
    expect(asked).toBe(1)
    await engine.setLodgingPullOn(false)
    expect(await engine.lodgingPullOn()).toBe(false)
  })
})

