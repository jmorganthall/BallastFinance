/**
 * Ballast's own park data against a real database (PRD §16 D28-D29): each
 * table is written through the engine and read back, a re-poll of the same
 * postings stores nothing, the wait history summed in SQL matches the
 * domain's sum of the same rows, "Refresh park data" stores what a fake
 * fetch answers and says what it could not, and a calendar month comes
 * back with mixed horizons and sources. No network: every fetch is a fake.
 */

import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { drizzle } from 'drizzle-orm/postgres-js'
import { and, eq, gte, lte, or, inArray } from 'drizzle-orm'
import postgres from 'postgres'
import * as schema from '@/db/schema'
import { Engine, EngineError } from '@/server/engine'
import { addDays, busynessFor, shiftMonth, summariseWaits, type CrowdSource, type ThemePark, type WaitObservation, weatherBetween } from '@/domain'

const url = process.env.DATABASE_URL
/** The parks Queue-Times lists at the two resorts, as its own list names them. */
const QUEUE_TIMES_LIST = [
  { id: 2, name: 'Walt Disney Attractions', parks: [{ id: 6, name: 'Disney Magic Kingdom' }, { id: 5, name: 'Epcot' }, { id: 7, name: 'Disney Hollywood Studios' }, { id: 8, name: 'Animal Kingdom' }] },
  { id: 9, name: 'Universal Parks & Resorts', parks: [{ id: 65, name: 'Universal Studios Florida' }, { id: 64, name: 'Islands Of Adventure At Universal Orlando' }, { id: 334, name: 'Epic Universe' }] },
]
const describeDb = url ? describe : describe.skip

describeDb('park data', () => {
  let client: ReturnType<typeof postgres>
  let db: ReturnType<typeof drizzle<typeof schema>>
  let householdId: string
  let engine: Engine
  const TODAY = '2026-09-26'

  const observation = (date: string, minutes: number | null, ride: string, park = 'Magic Kingdom', hour = '15'): WaitObservation => ({
    source: 'queue_times',
    parkId: park === 'Magic Kingdom' ? '6' : '5',
    parkName: park,
    rideId: ride,
    rideName: `Ride ${ride}`,
    isOpen: minutes !== null,
    waitMinutes: minutes,
    observedAt: `${date}T${hour}:00:00.000Z`,
  })

  beforeAll(async () => {
    client = postgres(url!, { max: 4, prepare: false })
    db = drizzle(client, { schema })
    const [household] = await db.insert(schema.households).values({ name: `Parks ${crypto.randomUUID()}` }).returning()
    householdId = household!.id
    engine = new Engine({ householdId, actorUserId: null, db, today: TODAY })
    await db.delete(schema.parkWeather)
    await db.delete(schema.parkHours)
    await db.delete(schema.waitObservations)
    await clearOwnCrowdLevels()
  })

  /** Only this file's crowd levels: the other integration files share the table, and wiping it under them is a race. */
  const clearOwnCrowdLevels = () =>
    db.delete(schema.crowdLevels).where(or(eq(schema.crowdLevels.source, 'queue_times'), and(gte(schema.crowdLevels.date, '2026-10-01'), lte(schema.crowdLevels.date, '2026-10-31'))))

  afterAll(async () => {
    await db.delete(schema.parkWeather)
    await db.delete(schema.parkHours)
    await db.delete(schema.waitObservations)
    await clearOwnCrowdLevels()
    if (householdId) await db.delete(schema.trips).where(eq(schema.trips.householdId, householdId))
    await client?.end()
  })

  it('weather is kept one row per date and horizon, and a later pull on the same horizon replaces the day', async () => {
    expect(await engine.recordParkWeather([{ date: '2026-10-01', highF: 90, lowF: 74, precipChance: 40 }], { destination: 'wdw', horizon: 'forecast', source: 'open_meteo', fetchedOn: '2026-09-25' })).toBe(1)
    await engine.recordParkWeather([{ date: '2026-10-01', highF: 88, lowF: 72, precipChance: null }], { destination: 'wdw', horizon: 'subseasonal', source: 'open_meteo', fetchedOn: '2026-09-25' })
    await engine.recordParkWeather([{ date: '2026-10-01', highF: 91, lowF: 75, precipChance: 55 }], { destination: 'wdw', horizon: 'forecast', source: 'open_meteo', fetchedOn: TODAY })
    const rows = await engine.parkWeather({ from: '2026-10-01', to: '2026-10-31' })
    expect(rows).toHaveLength(2)
    expect(rows.find((r) => r.horizon === 'forecast')).toMatchObject({ highF: 91, lowF: 75, precipChance: 55, fetchedOn: TODAY, source: 'open_meteo' })
    await expect(engine.recordParkWeather([{ date: '2026-10-01', highF: 70, lowF: 80, precipChance: null }], { destination: 'wdw', horizon: 'normal', source: 'x', fetchedOn: TODAY })).rejects.toThrow(/low/)
    expect(await engine.recordParkWeather([], { destination: 'wdw', horizon: 'normal', source: 'x', fetchedOn: TODAY })).toBe(0)
  })

  it('reads back in date order even after an earlier day was rewritten', async () => {
    // Postgres writes an updated row's new version after the others, so a read with no order of its own
    // would hand the rewritten day back last.
    const days = ['2027-02-01', '2027-02-02', '2027-02-03']
    const meta = { destination: 'wdw' as const, horizon: 'normal' as const, source: 'order-check', fetchedOn: TODAY }
    await engine.recordParkWeather(days.map((date) => ({ date, highF: 75, lowF: 55, precipChance: null })), meta)
    await engine.recordParkWeather([{ date: days[0]!, highF: 76, lowF: 56, precipChance: null }], meta)
    await engine.recordParkHours(days.map((date) => ({ date, opens: '09:00', closes: '21:00', earlyEntry: null, extendedEvening: null })), { destination: 'wdw', park: 'epcot', source: 'order-check', fetchedOn: TODAY })
    await engine.recordParkHours([{ date: days[0]!, opens: '08:00', closes: '21:00', earlyEntry: null, extendedEvening: null }], { destination: 'wdw', park: 'epcot', source: 'order-check', fetchedOn: TODAY })
    expect((await engine.parkWeather({ from: days[0]!, to: days[2]! })).map((r) => r.date)).toEqual(days)
    expect((await engine.parkHours({ from: days[0]!, to: days[2]! })).map((r) => r.date)).toEqual(days)
    await db.delete(schema.parkWeather).where(eq(schema.parkWeather.source, 'order-check'))
    await db.delete(schema.parkHours).where(eq(schema.parkHours.source, 'order-check'))
  })

  it('park hours are kept one row per park and date, and read back by range', async () => {
    await engine.recordParkHours([{ date: '2026-10-01', opens: '09:00', closes: '22:00', earlyEntry: '08:30', extendedEvening: null }], { destination: 'wdw', park: 'magic_kingdom', source: 'themeparks_wiki', fetchedOn: TODAY })
    await engine.recordParkHours([{ date: '2026-10-01', opens: '09:00', closes: '21:00', earlyEntry: null, extendedEvening: null }], { destination: 'wdw', park: 'epcot', source: 'themeparks_wiki', fetchedOn: TODAY })
    await engine.recordParkHours([{ date: '2026-10-01', opens: '08:00', closes: '20:00', earlyEntry: null, extendedEvening: null }], { destination: 'wdw', park: 'epcot', source: 'themeparks_wiki', fetchedOn: TODAY })
    const rows = await engine.parkHours({ from: '2026-10-01', to: '2026-10-01' })
    expect(rows.map((r) => `${r.park} ${r.opens}-${r.closes}`).sort()).toEqual(['epcot 08:00-20:00', 'magic_kingdom 09:00-22:00'])
    await expect(engine.recordParkHours([{ date: '2026-10-01', opens: '9am', closes: '22:00', earlyEntry: null, extendedEvening: null }], { destination: 'wdw', park: 'epcot', source: 'x', fetchedOn: TODAY })).rejects.toThrow(/hours and minutes/)
    await expect(engine.recordParkHours([{ date: '2026-10-01', opens: '09:00', closes: '22:00', earlyEntry: null, extendedEvening: null }], { destination: 'wdw', park: 'rest', source: 'x', fetchedOn: TODAY })).rejects.toThrow(/theme parks/)
  })

  it('a poll stores each posting once: the same rows again are no rows, and the SQL day summary matches the domain', async () => {
    const batch = [
      observation('2026-06-14', 40, 'r1'),
      observation('2026-06-14', 20, 'r2'),
      observation('2026-06-14', null, 'r3'),
      observation('2026-06-15', 60, 'r1', 'Magic Kingdom', '02'), // 10 pm on the 14th at the park
      observation('2026-06-15', 10, 'r1', 'Epcot'),
    ]
    expect(await engine.recordWaitObservations(batch)).toBe(5)
    expect(await engine.recordWaitObservations(batch)).toBe(0)
    expect(await engine.recordWaitObservations([observation('2026-06-14', 45, 'r1', 'Magic Kingdom', '16')])).toBe(1)
    const summary = await engine.waitHistory()
    const expected = summariseWaits([...batch, observation('2026-06-14', 45, 'r1', 'Magic Kingdom', '16')])
    expect(summary).toEqual(expected)
    expect(summary).toEqual([
      { parkName: 'Epcot', date: '2026-06-15', meanWaitMinutes: 10, observations: 1 },
      { parkName: 'Magic Kingdom', date: '2026-06-14', meanWaitMinutes: 41.25, observations: 4 },
    ])
    expect(await engine.waitHistory({ park: 'Epcot' })).toHaveLength(1)
    expect(await engine.waitHistory({ window: { from: '06-15', to: '06-30' } })).toHaveLength(1)
    expect(await engine.waitHistory({ window: { from: '12-20', to: '06-14' } })).toHaveLength(1)
    await expect(engine.recordWaitObservations([{ ...observation('2026-06-14', 5, 'r9'), observedAt: 'yesterday' }])).rejects.toThrow(/time/)
  })

  it('"Refresh park data" stores what each fake source answered, finds the park ids once, and says what it could not read', async () => {
    const asked: string[] = []
    let serviceUp = false
    const hourStamps = [27, 28].flatMap((d) => Array.from({ length: 24 }, (_, h) => `2026-09-${d}T${String(h).padStart(2, '0')}:00`))
    const fake = (async (url: string) => {
      asked.push(url)
      const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status })
      if (url.startsWith('https://ensemble-api.open-meteo.com/')) return json({ hourly: { time: hourStamps, ...Object.fromEntries(Array.from({ length: 10 }, (_, i) => [[`precipitation_member${i}`, hourStamps.map((t) => ((t === '2026-09-27T04:00' && i < 3) || (t === '2026-09-28T13:00' && i < 6) ? 0.2 : 0))], [`temperature_2m_member${i}`, hourStamps.map((t) => (t.includes('T14') ? 90 : 75))]]).flat()) } })
      if (url.startsWith('https://api.weather.gov/points/')) return json({ properties: { forecastHourly: 'https://api.weather.gov/gridpoints/MLB/20,61/forecast/hourly' } })
      if (url.startsWith('https://api.weather.gov/gridpoints/')) return serviceUp ? json({ properties: { periods: hourStamps.slice(0, 24).map((t) => ({ startTime: `${t}:00-04:00`, temperature: 80, temperatureUnit: 'F', probabilityOfPrecipitation: { value: 5 } })) } }) : new Response('busy', { status: 500 })
      if (url.startsWith('https://seasonal-api.open-meteo.com/')) return json({ daily: { time: ['2026-09-28', '2026-10-20'], temperature_2m_max_member01: [86, 84], temperature_2m_max_member02: [88, 86], temperature_2m_min_member01: [70, 66], temperature_2m_min_member02: [72, 68] } })
      if (url.startsWith('https://archive-api.open-meteo.com/')) return json({ daily: { time: ['2016-10-25', '2017-10-25', '2016-11-30'], temperature_2m_max: [80, 84, 76], temperature_2m_min: [62, 66, 55] } })
      if (url.endsWith('/children')) return json({ children: [{ id: 'mk', name: 'Magic Kingdom Park', entityType: 'PARK' }, { id: 'ep', name: 'EPCOT', entityType: 'PARK' }] })
      if (url.endsWith('/mk/schedule')) return json({ schedule: [{ date: '2026-10-20', type: 'OPERATING', openingTime: '2026-10-20T09:00:00-04:00', closingTime: '2026-10-20T22:00:00-04:00' }, { date: '2025-01-01', type: 'OPERATING', openingTime: '2025-01-01T09:00:00-05:00', closingTime: '2025-01-01T22:00:00-05:00' }] })
      if (url.endsWith('/ep/schedule')) return new Response('down', { status: 503 })
      if (url === 'https://queue-times.com/parks.json') return json([{ id: 2, name: 'Walt Disney Attractions', parks: [{ id: 6, name: 'Disney Magic Kingdom' }, { id: 5, name: 'Epcot' }, { id: 7, name: 'Disney Hollywood Studios' }, { id: 8, name: 'Animal Kingdom' }] }])
      const parky = /^https:\/\/api\.parkypass\.com\/v1\/parks\/([a-z-]+)\/crowds\?days=30$/.exec(url)
      if (parky?.[1] === 'epcot') return json({ error: { code: 'rate_limited' } }, 429)
      if (parky) return json({ days: [{ date: '2026-09-28', crowd_level: 3 }, { date: '2026-09-29', crowd_level: 8 }] })
      if (url === 'https://queue-times.com/parks/8/calendar/2026/09') return new Response('busy', { status: 503 })
      const calendar = /queue-times\.com\/parks\/(\d)\/calendar\/(2026\/(?:09|10))$/.exec(url)
      if (calendar) return new Response(`<a class="calendar-day" href="/parks/${calendar[1]}/calendar/${calendar[2]}/20"><span class='calendar-day-percent'>${calendar[1]}0<small>%</small></span></a>`)
      if (url.includes('queue-times.com')) return new Response('<html></html>')
      return new Response('not found', { status: 404 })
    }) as unknown as typeof fetch

    // Nothing has arrived, and it says so.
    expect(await engine.parkDataArrived()).toMatchObject({ outlook: { reaches: null, fetchedOn: null } })

    const done = await engine.refreshParkData({ fetchImpl: fake })
    expect(done.weather).toBeGreaterThan(4) // 2 forecast + 2 subseasonal + the typical rows laid over 18 months
    expect(done.hours).toBe(1)
    expect(done.outlook).toBe(18) // Parky's two days for six parks, then Queue-Times' September and October for three
    expect([...done.notes].sort()).toEqual(['Forecast for the week ahead: The National Weather Service answered 500', 'Park hours: the park service did not list Hollywood Studios, Animal Kingdom under Walt Disney World.', 'EPCOT hours: The park service answered 503', 'Magic Kingdom hours: The park service answered 404 for 2026-10; the days before it are kept.', 'Crowd forecast, EPCOT: Parky answered 429', 'Crowd outlook, Animal Kingdom: Queue-Times answered 503', ...['Universal Studios', 'Islands of Adventure', 'Epic Universe'].map((name) => `${name} hours: The park service answered 404`)].sort())
    expect(await engine.themeParkIds()).toEqual([{ park: 'magic_kingdom', id: 'mk', name: 'Magic Kingdom Park' }, { park: 'epcot', id: 'ep', name: 'EPCOT' }])
    // The chance of rain is the day's, from its own read.
    expect((await engine.parkWeather({ from: '2026-09-27', to: '2026-09-28' })).filter((r) => r.horizon === 'forecast').map((r) => `${r.date} ${r.precipChance}%`)).toEqual(['2026-09-27 30%', '2026-09-28 60%'])
    expect((await engine.parkDataArrived()).rainOwed).toBe(false)
    // The hours are kept too: rain at 3 in the morning is not rain while a park is open.
    const hourly = await engine.hourlyWeather({ from: '2026-09-27', to: '2026-09-28' })
    expect(hourly.map((h) => [h.date, h.rainRuns.length, weatherBetween(h, '09:00', '21:00')])).toEqual([
      ['2026-09-27', 10, { highF: 90, precipChance: 0 }],
      ['2026-09-28', 10, { highF: 90, precipChance: 60 }],
    ])
    // A read that fails keeps the last good forecast, rain and all, and says why.
    const down = (async (url: string) => (url.startsWith('https://ensemble-api.') ? new Response('busy', { status: 503 }) : fake(url))) as unknown as typeof fetch
    const failed = await engine.refreshParkData({ fetchImpl: down, parts: ['weather'] })
    expect(failed.weatherByHorizon.forecast).toBe(0)
    expect(failed.notes).toEqual(['Forecast: The weather service answered 503', 'Forecast for the week ahead: The National Weather Service answered 500'])
    expect((await engine.parkWeather({ from: '2026-09-27', to: '2026-09-28' })).filter((r) => r.horizon === 'forecast').map((r) => `${r.highF} ${r.precipChance}`)).toEqual(['90 30', '90 60'])
    // Through the day only the forecast is read again.
    asked.length = 0
    expect((await engine.refreshParkData({ fetchImpl: fake, parts: ['weather'], duringDay: true })).weatherByHorizon).toEqual({ forecast: 2, subseasonal: 0, normal: 0 })
    expect([...new Set(asked.map((url) => new URL(url).host))].sort()).toEqual(['api.weather.gov', 'ensemble-api.open-meteo.com'])
    // The National Weather Service's day replaces the runs' for the date it covers, and the next date keeps the runs'.
    serviceUp = true
    expect((await engine.refreshParkData({ fetchImpl: fake, parts: ['weather'], duringDay: true })).notes).toEqual([])
    expect((await engine.parkWeather({ from: '2026-09-27', to: '2026-09-28' })).filter((r) => r.horizon === 'forecast').map((r) => `${r.source} ${r.highF} ${r.precipChance}`)).toEqual(['weather_gov 80 5', 'open_meteo 90 60'])
    expect((await engine.hourlyWeather({ from: '2026-09-27', to: '2026-09-28' })).map((h) => weatherBetween(h, '09:00', '21:00'))).toEqual([{ highF: 80, precipChance: 5 }, { highF: 90, precipChance: 60 }])
    serviceUp = false
    const normals = (await engine.parkWeather({ from: '2026-10-25', to: '2027-11-30' })).filter((r) => r.horizon === 'normal')
    expect(normals.map((r) => `${r.date} ${r.highF}/${r.lowF}`)).toEqual(['2026-10-25 82/64', '2026-11-30 76/55', '2027-10-25 82/64', '2027-11-30 76/55'])
    expect((await engine.crowdLevels('wdw', '2026-10-20', '2026-10-20')).map((l) => `${l.park} ${l.level} ${l.source}`)).toEqual(['magic_kingdom 6 queue_times', 'epcot 5 queue_times', 'hollywood_studios 7 queue_times'])
    expect(await engine.parkDataArrived()).toMatchObject({ weather: { reaches: '2026-10-01', fetchedOn: TODAY }, hours: { fetchedOn: TODAY }, outlook: { reaches: '2026-10-20', fetchedOn: TODAY }, forecast: { reaches: '2026-09-29', fetchedOn: TODAY } })
    // Each page the refresh read is kept raw under its host first (D64 (1)); a 503 is not.
    const raw = await db.select().from(schema.sourcePulls).where(or(eq(schema.sourcePulls.source, 'queue-times.com'), eq(schema.sourcePulls.source, 'ensemble-api.open-meteo.com')))
    expect(raw.some((r) => r.url === 'https://queue-times.com/parks/6/calendar/2026/10' && r.how === 'fetched')).toBe(true)
    expect(raw.some((r) => r.source === 'ensemble-api.open-meteo.com')).toBe(true)

    // A second refresh reads the park ids from the setting, and typical figures fetched today are not fetched again.
    asked.length = 0
    await engine.refreshParkData({ fetchImpl: fake })
    expect(asked.some((u) => u.endsWith('/children'))).toBe(false)
    expect(asked.some((u) => u.startsWith('https://archive-api.open-meteo.com/'))).toBe(false)
    // Only the parts asked for run.
    asked.length = 0
    await engine.refreshParkData({ fetchImpl: fake, parts: ['outlook'] })
    expect(asked.every((u) => /queue-times\.com\/parks\/\d\/calendar\/|api\.parkypass\.com/.test(u))).toBe(true)
  })

  it('how busy from the crowd calendars: the first source that reads every month is saved, and what a person typed is left alone', async () => {
    const source = (key: CrowdSource['key'], label: string, levels: number | null): CrowdSource => ({
      key,
      label,
      url: (_destination, month) => `https://${key}.test/${month}`,
      parse: (_text, month) =>
        levels === null ? { levels: [], reason: 'Nothing on the page read as a crowd calendar.' } : { levels: [{ date: `${month}-14`, park: 'epcot', level: levels }], reason: null },
    })
    const fake = (async () => new Response('<html></html>')) as unknown as typeof fetch
    const months = ['2026-10', '2026-11']

    // The first source reads nothing; the second reads both months and is saved beside what a person typed.
    await engine.recordCrowdLevels([{ date: '2026-10-14', park: 'epcot', level: 9 }], { destination: 'wdw', source: 'typed', fetchedOn: TODAY })
    const held = await engine.checkCrowds({ destination: 'wdw', months }, { fetchImpl: fake, sources: [source('thrill_data', 'Thrill Data', null), source('undercover_tourist', 'Undercover Tourist', 3)] })
    expect(held).toEqual({ ok: true, count: 2 })
    expect((await engine.crowdLevels('wdw', '2026-10-14', '2026-10-14')).map((l) => `${l.park} ${l.level} ${l.source}`).sort()).toEqual(['epcot 3 undercover_tourist', 'epcot 9 typed'])

    // Neither reads: each says why, and what is saved stays.
    const nothing = [source('thrill_data', 'Thrill Data', null), source('undercover_tourist', 'Undercover Tourist', null)]
    expect(await engine.checkCrowds({ destination: 'wdw', months }, { fetchImpl: fake, sources: nothing })).toEqual({
      ok: false,
      notes: ['Thrill Data: Nothing on the page read as a crowd calendar.', 'Undercover Tourist: Nothing on the page read as a crowd calendar.'],
    })
    expect(await engine.crowdLevels('wdw', '2026-10-14', '2026-10-14')).toHaveLength(2)
    await db.delete(schema.crowdLevels).where(or(eq(schema.crowdLevels.source, 'undercover_tourist'), eq(schema.crowdLevels.source, 'typed')))
  })

  it('a crowd read never replaces a newer one, and one that reads every day the same is refused', async () => {
    const days = Array.from({ length: 20 }, (_, i) => `2030-03-${String(i + 1).padStart(2, '0')}`)
    const as = (level: (i: number) => number) => days.map((date, i) => ({ date, park: 'epcot' as const, level: level(i) }))
    const meta = { destination: 'wdw' as const, source: 'thrill_data' }
    const saved = async () => (await engine.crowdLevels('wdw', days[0]!, days[19]!)).map((l) => l.level)
    await engine.recordCrowdLevels(as((i) => (i % 5) + 1), { ...meta, fetchedOn: TODAY })
    const good = await saved()
    await engine.recordCrowdLevels(as((i) => (i % 3) + 7), { ...meta, fetchedOn: '2026-01-01' })
    expect(await saved()).toEqual(good)
    await expect(engine.recordCrowdLevels(as(() => 1), { ...meta, fetchedOn: TODAY })).rejects.toThrow(/same level/)
    expect(await saved()).toEqual(good)
    await db.delete(schema.crowdLevels).where(eq(schema.crowdLevels.source, 'thrill_data'))
  })

  it('what was waiting to be kept is saved once at start, never over a newer read', async () => {
    await engine.recordCrowdLevels([{ date: '2030-01-02', park: 'epcot', level: 8 }], { destination: 'wdw', source: 'thrill_data', fetchedOn: TODAY })
    await engine.putSetting('trip_crowd_pull', {
      source: 'thrill_data', label: 'Thrill Data', destination: 'wdw', months: ['2030-01'], fetchedOn: '2026-01-31', notes: [],
      levels: [{ date: '2030-01-01', park: 'epcot', level: 4 }, { date: '2030-01-02', park: 'epcot', level: 2 }],
    })
    expect((await engine.settleWaitingData()).notes).toEqual([])
    expect((await engine.crowdLevels('wdw', '2030-01-01', '2030-01-02')).map((l) => l.level)).toEqual([4, 8])
    expect(await engine.settleWaitingData()).toEqual({ crowds: 0, rates: 0, nights: 0, notes: [] })
    await db.delete(schema.crowdLevels).where(eq(schema.crowdLevels.source, 'thrill_data'))
  })

  it('Data collection says a source is not answering, and since when, only while its newest try failed', async () => {
    const outlook = async () => (await engine.dataSources()).find((s) => s.key === 'outlook')!.health
    const page = (async (url: string) =>
      String(url).includes('/calendar/') ? new Response(`<a class="calendar-day" href="/parks/5/calendar/2026/10/21"><span class='calendar-day-percent'>40<small>%</small></span></a>`) : new Response('no', { status: 503 })) as unknown as typeof fetch
    await engine.refreshParkData({ fetchImpl: page, parts: ['outlook'] })
    expect(await outlook()).toMatchObject({ state: 'current', goodOn: TODAY })
    // Parky did not answer, and one crowd source answering never covers for another.
    expect((await engine.dataSources()).find((s) => s.key === 'forecast')!.health).toMatchObject({ problem: expect.stringMatching(/503/), triedOn: TODAY })
    const next = new Engine({ householdId, actorUserId: null, db, today: '2026-09-30' })
    await next.refreshParkData({ fetchImpl: (async () => new Response('no', { status: 503 })) as unknown as typeof fetch, parts: ['outlook'] })
    expect((await next.dataSources()).find((s) => s.key === 'outlook')!.health).toMatchObject({ state: 'failed', goodOn: TODAY, triedOn: '2026-09-30', problem: expect.stringMatching(/503/) })
    await db.delete(schema.settings).where(inArray(schema.settings.key, ['data_try_outlook', 'data_try_forecast']))
  })

  it('a crowd calendar that refuses is said on Data collection until it answers', async () => {
    const source: CrowdSource = { key: 'thrill_data', label: 'Thrill Data', url: () => 'https://refused.test/', parse: () => ({ levels: [], reason: 'nothing' }) }
    await engine.pullAndKeepCrowds({ fetchImpl: async () => new Response('no', { status: 403 }), sources: [source], months: 3, pauseMs: 0 })
    expect((await engine.parkDataArrived()).calendarProblem).toMatchObject({ on: TODAY, kept: 0, problem: 'Thrill Data answered 403' })
    await engine.pullAndKeepCrowds({ fetchImpl: async () => new Response('ok'), sources: [{ ...source, parse: (_t, month) => ({ levels: [{ date: `${month}-28`, park: 'other', level: 4 }], reason: null }) }], months: 1, pauseMs: 0 })
    expect((await engine.parkDataArrived()).calendarProblem).toBeNull()
    await db.delete(schema.crowdLevels).where(eq(schema.crowdLevels.source, 'thrill_data'))
  })

  it('the weekly crowd run keeps each month as it comes, stops at the first month no source has (D70 proposed)', async () => {
    const published = new Set([TODAY.slice(0, 7), shiftMonth(TODAY.slice(0, 7), 1)])
    const source: CrowdSource = {
      key: 'undercover_tourist',
      label: 'Undercover Tourist',
      url: (_destination, month) => `https://weekly.test/${month}`,
      parse: (_text, month) => (published.has(month) ? { levels: [{ date: `${month}-28`, park: 'hollywood_studios', level: 4 }], reason: null } : { levels: [], reason: 'Not published yet.' }),
    }
    const fake = (async () => new Response('<html></html>')) as unknown as typeof fetch

    const done = await engine.pullAndKeepCrowds({ fetchImpl: fake, sources: [source], months: 12, pauseMs: 0 })
    expect(done.months).toEqual([...published])
    expect(done.kept).toBe(2)
    expect([...done.notes].sort()).toEqual([`${shiftMonth(TODAY.slice(0, 7), 2)}: Undercover Tourist: Not published yet.`])
    const first = `${TODAY.slice(0, 7)}-28`
    expect((await engine.crowdLevels('wdw', first, first)).filter((l) => l.source === 'undercover_tourist').map((l) => `${l.park} ${l.level}`)).toEqual(['hollywood_studios 4'])
    await db.delete(schema.crowdLevels).where(eq(schema.crowdLevels.source, 'undercover_tourist'))
  })

  it("the in-park page gets each ride's newest posting at the park shown, inside a read-only page read", async () => {
    await db.delete(schema.waitObservations)
    const trip = await engine.createTrip({ name: 'In the park', startDate: '2026-09-26', endDate: '2026-09-28', travelers: [{ name: 'Ann', band: 'adult', driver: true }], car: { pick: 'none' } })
    await engine.recordWaitObservations([
      observation('2026-09-26', 20, 'a', 'Disney Magic Kingdom', '14'),
      observation('2026-09-26', 35, 'a', 'Disney Magic Kingdom', '15'),
      observation('2026-09-25', 60, 'b', 'Disney Magic Kingdom'),
      observation('2026-09-26', null, 'c', 'Disney Magic Kingdom'),
      observation('2026-09-10', 5, 'long-gone', 'Disney Magic Kingdom'),
      observation('2026-09-26', 90, 'd', 'Epcot'),
    ])
    const now = new Date('2026-09-26T15:05:00.000Z')
    const got = (await engine.reading((e) => e.inPark(trip.id, { park: 'magic_kingdom' }, now)))!
    expect(got.view).toMatchObject({ date: '2026-09-26', isToday: true, park: 'magic_kingdom' })
    expect(got.waits.map((w) => [w.rideId, w.waitMinutes, w.isOpen, w.postedAt])).toEqual([
      ['a', 35, true, '2026-09-26T15:00:00.000Z'],
      ['b', 60, true, '2026-09-25T15:00:00.000Z'],
      ['c', null, false, '2026-09-26T15:00:00.000Z'],
    ])
    expect(await engine.onTripNow(now)).toBe(true)
    expect(await engine.onTripNow(new Date('2026-10-26T15:05:00.000Z'))).toBe(false)

    const [neighbour] = await db.insert(schema.households).values({ name: `Other ${crypto.randomUUID()}` }).returning()
    expect(await new Engine({ householdId: neighbour!.id, actorUserId: null, db, today: TODAY }).inPark(trip.id)).toBeNull()
    await db.delete(schema.households).where(eq(schema.households.id, neighbour!.id))
    await db.delete(schema.trips).where(eq(schema.trips.id, trip.id))
    await db.delete(schema.waitObservations)
  })

  it("a poll of the live waits finds the parks by the feed's own names and says which it did not list", async () => {
    const fake = (async (url: string) => {
      const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200 })
      if (url === 'https://queue-times.com/parks.json') return json([{ id: 2, name: 'Walt Disney Attractions', parks: [{ id: 6, name: 'Disney Magic Kingdom' }, { id: 5, name: 'Epcot' }] }])
      if (url === 'https://queue-times.com/parks/6/queue_times.json') return json({ lands: [{ rides: [{ id: 1, name: 'Space Mountain', is_open: true, wait_time: 35, last_updated: '2026-09-26T14:05:00.000Z' }] }] })
      if (url === 'https://queue-times.com/parks/5/queue_times.json') return json({ lands: [] })
      return new Response('', { status: 404 })
    }) as unknown as typeof fetch
    // The refresh above found all four parks and kept their ids; forget them, as a new install has none.
    await db.delete(schema.settings).where(and(eq(schema.settings.householdId, householdId), eq(schema.settings.key, 'park_wait_ids')))
    const first = await engine.pollWaits({ fetchImpl: fake })
    expect(first.inserted).toBe(1)
    expect(first.notes).toEqual(['Posted waits: the wait service did not list Disney Hollywood Studios, Animal Kingdom.', 'Epcot: The answer had no rides with a posted time.'])
    expect((await engine.pollWaits({ fetchImpl: fake })).inserted).toBe(0)

    // With every park found, the list is kept and not asked for again on the next poll.
    const asked: string[] = []
    const whole = (async (url: string) => {
      asked.push(url)
      const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200 })
      if (url === 'https://queue-times.com/parks.json') return json([{ id: 2, name: 'Walt Disney Attractions', parks: [{ id: 6, name: 'Disney Magic Kingdom' }, { id: 5, name: 'Epcot' }, { id: 7, name: 'Disney Hollywood Studios' }, { id: 8, name: 'Animal Kingdom' }] }])
      return json({ lands: [] })
    }) as unknown as typeof fetch
    expect((await engine.pollWaits({ fetchImpl: whole })).notes).toHaveLength(4)
    asked.length = 0
    await engine.pollWaits({ fetchImpl: whole })
    expect(asked).toEqual(['6', '5', '7', '8'].map((id) => `https://queue-times.com/parks/${id}/queue_times.json`))
  })

  it('a calendar month comes back with mixed horizons and sources, the tapped day has its hours, and the freshness is the newest fetch', async () => {
    await engine.typeCrowdLevel((await engine.createTrip({ name: 'Disney', startDate: '2026-10-19', endDate: '2026-10-25', travelers: [{ name: 'Josh', band: 'adult', driver: false }], car: { pick: 'none' } })).id, { date: '2026-10-21', park: 'magic_kingdom', level: 2 })
    const month = await engine.calendarMonth('2026-10')
    expect(month.label).toBe('October 2026')
    const cell = (date: string) => month.weeks.flat().find((c) => c?.date === date)!
    expect(cell('2026-10-01')).toMatchObject({ weather: { horizon: 'forecast', highF: 91 }, earliestClose: { park: 'epcot', closes: '20:00' } })
    expect(cell('2026-10-20')).toMatchObject({ weather: { horizon: 'subseasonal', highF: 85, lowF: 67 }, busyness: { level: 6, source: 'outlook', detail: '3 of 4 parks' }, earliestClose: { park: 'magic_kingdom', closes: '22:00' } })
    expect(cell('2026-10-21')).toMatchObject({ busyness: { level: 2, source: 'typed', detail: '1 of 4 parks' } })
    expect(cell('2026-10-25')).toMatchObject({ weather: { horizon: 'normal', highF: 82 }, busyness: null })
    expect(cell('2026-10-12').holidays).toEqual(['Columbus Day'])
    expect(month.hours.map((h) => `${h.date} ${h.park}`)).toEqual(['2026-10-01 epcot', '2026-10-01 magic_kingdom', '2026-10-20 magic_kingdom'])
    expect(month.freshness).toEqual({ weather: TODAY, hours: TODAY, busyness: TODAY })
    expect(month.horizonsShown).toEqual(['forecast', 'subseasonal', 'normal'])
    await expect(engine.calendarMonth('2026-13')).rejects.toThrow(/month/)
  })

  it("the calendar carries the household's trips not put away, and each park's own figure on a day (D54)", async () => {
    const away = await engine.createTrip({ name: 'Put away', startDate: '2026-10-05', endDate: '2026-10-07', travelers: [{ name: 'Josh', band: 'adult', driver: false }], car: { pick: 'none' } })
    await engine.retireTrip(away.id)
    const month = await engine.calendarMonth('2026-10')
    const cell = (date: string) => month.weeks.flat().find((c) => c?.date === date)!
    expect(cell('2026-10-19').trips).toMatchObject([{ name: 'Disney', stage: 'working', starts: true, ends: false }])
    expect(cell('2026-10-25').trips).toMatchObject([{ name: 'Disney', stage: 'working', starts: false, ends: true }])
    expect(cell('2026-10-06').trips).toEqual([])
    expect(cell('2026-10-21').parks.find((p) => p.park === 'magic_kingdom')?.busyness).toMatchObject({ level: 2, source: 'typed' })
    expect(cell('2026-10-21').parks.find((p) => p.park === 'epcot')?.busyness).toBeNull()
    const strip = await engine.calendarYear()
    expect(strip.flatMap((m) => m.days).find((d) => d.date === '2026-10-22')?.trip).toBe('working')
    expect(strip.flatMap((m) => m.days).find((d) => d.date === '2026-10-06')?.trip).toBeNull()
  })

  /**
   * Which park, which day (D32): a trip with typed busyness, stored weather
   * and hours gets a proposal with reasons; "Use this plan" writes each
   * changed day and one event each; a hand pick survives a re-plan; another
   * household can neither see nor apply it.
   */
  describe('which park, which day', () => {
    const PARKS: ThemePark[] = ['magic_kingdom', 'epcot', 'hollywood_studios', 'animal_kingdom']
    const days = ['2026-10-27', '2026-10-28', '2026-10-29', '2026-10-30']
    let tripId: string
    const dayEvents = () =>
      db
        .select()
        .from(schema.events)
        .where(and(eq(schema.events.householdId, householdId), eq(schema.events.kind, 'trip_changed')))
        .orderBy(schema.events.recordedAt, schema.events.id)
        .then((rows) => rows.map((r) => r.payload as { day_id?: string; trip_id: string; before: { park: string; plan: { parkChosen: boolean } } | null; after: { park: string; plan: { parkChosen: boolean } } | null }).filter((e) => e.day_id && e.trip_id === tripId))

    beforeAll(async () => {
      tripId = (await engine.createTrip({ name: 'Which park', startDate: '2026-10-26', endDate: '2026-10-31', travelers: [{ name: 'Josh', band: 'adult', driver: false }], car: { pick: 'none' } })).id
      // Every park a 5, except: EPCOT 2 on the 27th and 28th, Animal Kingdom 3 on the 29th.
      const typed = days.flatMap((date) => PARKS.map((park) => ({ date, park, level: (date === '2026-10-27' || date === '2026-10-28') && park === 'epcot' ? 2 : date === '2026-10-29' && park === 'animal_kingdom' ? 3 : 5 })))
      await engine.recordCrowdLevels(typed, { destination: 'wdw', source: 'typed', fetchedOn: TODAY })
      // The 30th is a wet day; the rest are dry and mild.
      await engine.recordParkWeather(days.map((date) => ({ date, highF: 84, lowF: 68, precipChance: date === '2026-10-30' ? 70 : 10 })), { destination: 'wdw', horizon: 'forecast', source: 'open_meteo', fetchedOn: TODAY })
      for (const park of PARKS) {
        await engine.recordParkHours(days.map((date) => ({ date, opens: '09:00', closes: park === 'magic_kingdom' ? '22:00' : '20:00', earlyEntry: null, extendedEvening: null })), { destination: 'wdw', park, source: 'themeparks_wiki', fetchedOn: TODAY })
      }
    })

    it('proposes a park for each open day from busyness, weather and hours, with the reasons in words', async () => {
      const plan = await engine.parkDayPlan(tripId)
      expect(plan.assignments.map((a) => [a.date, a.current, a.park])).toEqual([
        ['2026-10-27', 'rest', 'epcot'],
        ['2026-10-28', 'rest', 'magic_kingdom'],
        ['2026-10-29', 'rest', 'animal_kingdom'],
        ['2026-10-30', 'rest', 'hollywood_studios'],
      ])
      expect(plan.assignments[0]!.reasons).toEqual(['quietest that day (2)'])
      expect(plan.assignments[1]!.reasons).toEqual(['how busy 5', 'open till 10 pm'])
      expect(plan.assignments[3]!.reasons).toEqual(['quietest that day (5)', '70% rain, mostly under cover'])
      expect(plan.unchanged).toEqual([])
      expect(plan.missing).toEqual({ busyness: [], weather: [], hours: [] })
      expect(plan.summary).toBe('4 days planned: EPCOT, Magic Kingdom, Animal Kingdom, Hollywood Studios')
      // The trip screen carries the same proposal.
      expect((await engine.tripPlanView(tripId))!.parkDayPlan.assignments.map((a) => a.park)).toEqual(['epcot', 'magic_kingdom', 'animal_kingdom', 'hollywood_studios'])
    })

    it("each day's card carries the weather the park plan read, and a day nothing covers carries none", async () => {
      const uncovered = (await engine.createTrip({ name: 'No weather yet', startDate: '2029-03-01', endDate: '2029-03-02', travelers: [{ name: 'Josh', band: 'adult', driver: false }], car: { pick: 'none' } })).id
      const byDate = new Map((await engine.tripPlanView(tripId))!.dayViews.map((d) => [d.date, d.weather]))
      expect(byDate.get('2026-10-29')).toEqual({ highF: 84, lowF: 68, precipChance: 10, horizon: 'forecast', fetchedOn: TODAY, source: 'open_meteo' })
      expect(byDate.get('2026-10-30')).toMatchObject({ precipChance: 70, horizon: 'forecast' })
      expect((await engine.tripPlanView(uncovered))!.dayViews.map((d) => d.weather)).toEqual([null, null])
    })

    it('"Use this plan" writes each changed day as the ordinary park fact, one event per day, refusing a stale page', async () => {
      const shown = (await engine.parkDayPlan(tripId)).assignments
      const before = (await dayEvents()).length
      await expect(engine.applyParkDayPlan(tripId, [{ dayId: shown[0]!.dayId, park: 'animal_kingdom' }])).rejects.toThrow(/changed since/)
      expect((await dayEvents()).length).toBe(before)
      expect(await engine.applyParkDayPlan(tripId, shown)).toBe(4)
      const rows = await engine.listTripDays(tripId)
      expect(rows.map((d) => d.park)).toEqual(['travel', 'epcot', 'magic_kingdom', 'animal_kingdom', 'hollywood_studios', 'travel'])
      expect(rows.every((d) => d.plan.parkChosen === false)).toBe(true)
      const written = (await dayEvents()).slice(before)
      expect(written).toHaveLength(4)
      expect(written.map((e) => [e.before?.park, e.after?.park, e.after?.plan.parkChosen])).toEqual([
        ['rest', 'epcot', false],
        ['rest', 'magic_kingdom', false],
        ['rest', 'animal_kingdom', false],
        ['rest', 'hollywood_studios', false],
      ])
      // Applied again, nothing changes and nothing is written.
      expect(await engine.applyParkDayPlan(tripId)).toBe(0)
      expect((await dayEvents()).length).toBe(before + 4)
    })

    it('a park picked by hand is your pick: kept, counted toward each-park-once, and planned around; "let the plan choose" releases it', async () => {
      const rows = await engine.listTripDays(tripId)
      const tuesday = rows.find((d) => d.date === '2026-10-27')!
      await engine.updateTripDay(tripId, tuesday.id, { park: 'magic_kingdom', plan: { parkChosen: true } })
      let plan = await engine.parkDayPlan(tripId)
      expect(plan.unchanged).toEqual([{ dayId: tuesday.id, date: '2026-10-27', park: 'magic_kingdom' }])
      expect(plan.assignments.map((a) => [a.date, a.park])).toEqual([
        ['2026-10-28', 'epcot'],
        ['2026-10-29', 'animal_kingdom'],
        ['2026-10-30', 'hollywood_studios'],
      ])
      expect(await engine.applyParkDayPlan(tripId, plan.assignments)).toBe(1)
      expect((await engine.listTripDays(tripId)).map((d) => [d.park, d.plan.parkChosen])).toEqual([
        ['travel', false],
        ['magic_kingdom', true],
        ['epcot', false],
        ['animal_kingdom', false],
        ['hollywood_studios', false],
        ['travel', false],
      ])
      // A rest day the person chose is kept as a rest day; a hand pick released goes back to the plan.
      const thursday = (await engine.listTripDays(tripId)).find((d) => d.date === '2026-10-29')!
      await engine.updateTripDay(tripId, thursday.id, { park: 'rest', plan: { parkChosen: true } })
      plan = await engine.parkDayPlan(tripId)
      expect(plan.assignments.map((a) => a.date)).toEqual(['2026-10-28', '2026-10-30'])
      expect(plan.unchanged.map((u) => [u.date, u.park])).toEqual([
        ['2026-10-27', 'magic_kingdom'],
        ['2026-10-29', 'rest'],
      ])
      await engine.updateTripDay(tripId, tuesday.id, { plan: { parkChosen: false } })
      plan = await engine.parkDayPlan(tripId)
      expect(plan.assignments.map((a) => [a.date, a.current, a.park])).toEqual([
        ['2026-10-27', 'magic_kingdom', 'epcot'],
        ['2026-10-28', 'epcot', 'magic_kingdom'],
        ['2026-10-30', 'hollywood_studios', 'hollywood_studios'],
      ])
    })

    it('another household sees no plan and cannot apply one', async () => {
      const [neighbour] = await db.insert(schema.households).values({ name: `Other ${crypto.randomUUID()}` }).returning()
      const other = new Engine({ householdId: neighbour!.id, actorUserId: null, db, today: TODAY })
      await expect(other.parkDayPlan(tripId)).rejects.toThrow(EngineError)
      await expect(other.applyParkDayPlan(tripId)).rejects.toThrow(EngineError)
      await db.delete(schema.households).where(eq(schema.households.id, neighbour!.id))
    })
  })

  it("the past year's measured days are read once a park and month, for both resorts, and a second run asks for nothing", async () => {
    await db.delete(schema.crowdLevels).where(eq(schema.crowdLevels.source, 'queue_times'))
    const asked: string[] = []
    const fake: typeof fetch = async (input) => {
      const url = String(input)
      if (url.endsWith('/parks.json')) return Response.json(QUEUE_TIMES_LIST)
      asked.push(url)
      const [, id, year, month] = /parks\/(\d+)\/calendar\/(\d{4})\/(\d{2})$/.exec(url)!
      return new Response(`<a class="calendar-day" href="/parks/${id}/calendar/${year}/${month}/01"><span class='calendar-day-percent'>47<small>%</small></span></a>`, { headers: { 'content-type': 'text/html' } })
    }
    const done = await engine.fillMeasuredCrowds({ fetchImpl: fake, pauseMs: 0 })
    expect(done.notes).toEqual([])
    expect(new Set(asked).size).toBe(asked.length)
    expect(asked.filter((u) => u.includes('/parks/334/'))).toHaveLength(13)
    expect(done.kept).toBe(asked.length)
    expect(await engine.fillMeasuredCrowds({ fetchImpl: fake, pauseMs: 0 })).toMatchObject({ pages: 0, kept: 0 })
    const month = shiftMonth(TODAY.slice(0, 7), -3)
    const date = addDays(`${month}-01`, 364)
    expect(busynessFor({ ...(await engine.busynessSources({ from: date, to: date })), date, park: 'islands_of_adventure' })).toMatchObject({ level: 5, source: 'last_year' })
    await db.delete(schema.crowdLevels).where(eq(schema.crowdLevels.source, 'queue_times'))
  })
})
