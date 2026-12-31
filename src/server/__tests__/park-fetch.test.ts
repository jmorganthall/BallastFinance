/**
 * The park-data adapters (PRD §16, D28) against a fake fetch: each asks the
 * documented URL with the app's own User-Agent and no origin or referer,
 * hands the body to its parser, throws on an error status, and answers
 * nothing with a reason for a body that is not what was asked for. None of
 * these hosts is reachable from the sandbox; nothing here is a live call.
 */

import { describe, expect, it } from 'vitest'
import {
  archiveWindow,
  fetchArchive,
  fetchForecast,
  fetchQueueTimesParks,
  fetchQueueTimesWaits,
  fetchCrowdOutlook,
  fetchThemeParksHours,
  fetchSubseasonal,
  fetchThemeParksChildren,
  fetchThemeParksSchedule,
  openMeteoArchiveUrl,
  openMeteoRunsUrl,
  openMeteoSeasonalUrl,
  parkDataFetchEnabled,
  queueTimesWaitsUrl,
  supaParkKey,
  themeParksChildrenUrl,
  themeParksScheduleUrl,
  watchForTable,
} from '../park-fetch'

interface Seen {
  url: string
  headers: Record<string, string>
}

const answering = (body: unknown, status = 200, seen: Seen[] = []) =>
  (async (url: string, init: RequestInit) => {
    seen.push({ url, headers: (init.headers ?? {}) as Record<string, string> })
    return new Response(typeof body === 'string' ? body : JSON.stringify(body), { status })
  }) as unknown as typeof fetch

describe('the switch and the URLs', () => {
  it('is on unless PARK_DATA_FETCH=off', () => {
    expect(parkDataFetchEnabled({})).toBe(true)
    expect(parkDataFetchEnabled({ PARK_DATA_FETCH: 'OFF' })).toBe(false)
  })

  it('asks Open-Meteo for Fahrenheit at the park point on the park clock', () => {
    expect(openMeteoRunsUrl('wdw')).toBe(
      'https://ensemble-api.open-meteo.com/v1/ensemble?latitude=28.3852&longitude=-81.5639&hourly=temperature_2m%2Cprecipitation&temperature_unit=fahrenheit&precipitation_unit=inch&timezone=America%2FNew_York&forecast_days=16&models=gfs05%2Cecmwf_ifs025%2Cecmwf_aifs025%2Cgem_global',
    )
    expect(openMeteoSeasonalUrl('wdw')).toBe(
      'https://seasonal-api.open-meteo.com/v1/seasonal?latitude=28.3852&longitude=-81.5639&daily=temperature_2m_max%2Ctemperature_2m_min&temperature_unit=fahrenheit&timezone=America%2FNew_York',
    )
    expect(openMeteoArchiveUrl('wdw', '2016-09-19', '2026-09-19')).toBe(
      'https://archive-api.open-meteo.com/v1/archive?latitude=28.3852&longitude=-81.5639&start_date=2016-09-19&end_date=2026-09-19&daily=temperature_2m_max%2Ctemperature_2m_min&temperature_unit=fahrenheit&timezone=America%2FNew_York',
    )
    expect(archiveWindow('2026-09-26')).toEqual({ from: '2016-09-19', to: '2026-09-19' })
    expect(archiveWindow('2028-03-07')).toEqual({ from: '2018-02-28', to: '2028-02-29' })
    expect(themeParksChildrenUrl('wdw')).toBe('https://api.themeparks.wiki/v1/entity/e957da41-3552-4cf6-b636-5babc5cbc4e5/children')
    expect(themeParksScheduleUrl('75ea578a-adc8-4116-a54d-dccb60765ef9')).toBe('https://api.themeparks.wiki/v1/entity/75ea578a-adc8-4116-a54d-dccb60765ef9/schedule')
    expect(queueTimesWaitsUrl('6')).toBe('https://queue-times.com/parks/6/queue_times.json')
  })
})

describe('the weather adapters', () => {
  const time = Array.from({ length: 24 }, (_, h) => `2026-09-27T${String(h).padStart(2, '0')}:00`)
  const runs = { hourly: { time, ...Object.fromEntries(Array.from({ length: 10 }, (_, i) => [`temperature_2m_member${i}`, time.map((t) => (t.endsWith('T14:00') ? 91.4 : 74.5))])) } }

  it('fetches the forecast with the app User-Agent and no origin or referer, and reads it', async () => {
    const seen: Seen[] = []
    expect((await fetchForecast('wdw', answering(runs, 200, seen))).days).toEqual({ rows: [{ date: '2026-09-27', highF: 91, lowF: 75, precipChance: null }], reason: null })
    expect(seen[0]!.url).toBe(openMeteoRunsUrl('wdw'))
    expect(seen[0]!.headers['user-agent']).toMatch(/^BallastFinance\//)
    expect(seen[0]!.headers.accept).toBe('application/json')
    expect(Object.keys(seen[0]!.headers).map((k) => k.toLowerCase())).not.toContain('origin')
    expect(Object.keys(seen[0]!.headers).map((k) => k.toLowerCase())).not.toContain('referer')
  })

  it('throws on an error status so the last good rows stay, and answers nothing for a body that is not JSON', async () => {
    await expect(fetchForecast('wdw', answering('busy', 503))).rejects.toThrow('503')
    expect(await fetchForecast('wdw', answering('<html>captive portal</html>'))).toMatchObject({ days: { rows: [], reason: 'The weather service did not answer with JSON.' } })
  })

  it('fetches the seasonal outlook and averages its members', async () => {
    const seasonal = { daily: { time: ['2026-10-10'], temperature_2m_max_member01: [84], temperature_2m_max_member02: [88], temperature_2m_min_member01: [66], temperature_2m_min_member02: [70] } }
    expect(await fetchSubseasonal('wdw', answering(seasonal))).toEqual({ rows: [{ date: '2026-10-10', highF: 86, lowF: 68, precipChance: null }], reason: null })
    await expect(fetchSubseasonal('wdw', answering('', 500))).rejects.toThrow('500')
  })

  it('fetches ten years of archive ending a week ago', async () => {
    const seen: Seen[] = []
    expect((await fetchArchive('wdw', '2026-09-26', answering({ daily: { time: ['2026-09-27'], temperature_2m_max: [91.4], temperature_2m_min: [74.5] } }, 200, seen))).rows).toHaveLength(1)
    expect(seen[0]!.url).toContain('start_date=2016-09-19&end_date=2026-09-19')
  })
})

describe('the park hours adapters', () => {
  it('finds the park ids among the destination children and reads a schedule', async () => {
    const children = { children: [{ id: 'mk', name: 'Magic Kingdom Park', entityType: 'PARK' }] }
    const got = await fetchThemeParksChildren('wdw', answering(children))
    expect(got.rows).toEqual([{ park: 'magic_kingdom', id: 'mk', name: 'Magic Kingdom Park' }])
    expect(got.missing).toEqual(['epcot', 'hollywood_studios', 'animal_kingdom'])
    const schedule = { schedule: [{ date: '2026-10-01', type: 'OPERATING', openingTime: '2026-10-01T09:00:00-04:00', closingTime: '2026-10-01T22:00:00-04:00' }] }
    const seen: Seen[] = []
    expect(await fetchThemeParksSchedule('mk', answering(schedule, 200, seen))).toEqual({ rows: [{ date: '2026-10-01', opens: '09:00', closes: '22:00', earlyEntry: null, extendedEvening: null }], reason: null })
    expect(seen[0]!.url).toBe('https://api.themeparks.wiki/v1/entity/mk/schedule')
    await expect(fetchThemeParksSchedule('mk', answering('', 404))).rejects.toThrow('404')
    expect((await fetchThemeParksSchedule('mk', answering({ nope: 1 }))).reason).toBeTruthy()
  })
})

/** Answers by address, so a test can say which months a service has. */
const byUrl = (pages: Record<string, string>, asked: string[], status = 404) =>
  (async (url: string) => {
    asked.push(url)
    return pages[url] === undefined ? new Response('nothing', { status }) : new Response(pages[url])
  }) as unknown as typeof fetch

describe('park hours past the first month', () => {
  const day = (date: string, closes = '21') => ({ date, type: 'OPERATING', openingTime: `${date}T09:00:00-05:00`, closingTime: `${date}T${closes}:00:00-05:00` })
  const base = 'https://api.themeparks.wiki/v1/entity/mk/schedule'
  const near = JSON.stringify({ schedule: [day('2026-12-27'), day('2027-01-25')] })

  it('asks month by month from where the plain schedule stops, until a month is empty', async () => {
    const asked: string[] = []
    const pages = {
      [base]: near,
      [`${base}/2027/01`]: JSON.stringify({ schedule: [day('2027-01-25', '22'), day('2027-01-31')] }),
      [`${base}/2027/02`]: JSON.stringify({ schedule: [day('2027-02-28')] }),
      [`${base}/2027/03`]: JSON.stringify({ schedule: [] }),
    }
    const got = await fetchThemeParksHours('mk', '2026-12-27', byUrl(pages, asked))
    expect(got.rows.map((r) => `${r.date} ${r.closes}`)).toEqual(['2026-12-27 21:00', '2027-01-25 22:00', '2027-01-31 21:00', '2027-02-28 21:00'])
    expect(got.stopped).toBeNull()
    expect(asked).toEqual([base, `${base}/2027/01`, `${base}/2027/02`, `${base}/2027/03`])
  })

  it('keeps the days it has when a later month fails, and says so', async () => {
    const got = await fetchThemeParksHours('mk', '2026-12-27', byUrl({ [base]: near }, [], 503))
    expect(got.rows).toHaveLength(2)
    expect(got.stopped).toBe('The park service answered 503 for 2027-01; the days before it are kept.')
  })
})

describe('the crowd outlook adapter', () => {
  const mk = { park: 'magic_kingdom' as const, id: '6', name: 'Disney Magic Kingdom' }
  const month = (path: string, percent: number) => `<a class="calendar-day" href="/parks/6/calendar/${path}"><span class='calendar-day-percent'>${percent}<small>%</small></span></a>`
  const at = (path: string) => `https://queue-times.com/parks/6/calendar/${path}`

  it('reads a page a month from this one, and stops at the first with no days', async () => {
    const asked: string[] = []
    const pages = { [at('2026/12')]: month('2026/12/28', 88), [at('2027/01')]: month('2027/01/02', 45), [at('2027/02')]: '<html></html>' }
    expect(await fetchCrowdOutlook(mk, '2026-12-27', byUrl(pages, asked))).toEqual({
      rows: [
        { date: '2026-12-28', park: 'magic_kingdom', level: 9 },
        { date: '2027-01-02', park: 'magic_kingdom', level: 5 },
      ],
      reason: null,
    })
    expect(asked).toEqual([at('2026/12'), at('2027/01'), at('2027/02')])
  })

  it('throws when the first page is refused', async () => {
    await expect(fetchCrowdOutlook(mk, '2026-12-27', byUrl({}, [], 403))).rejects.toThrow('403')
  })
})

describe('the live waits adapters', () => {
  it('finds the parks by name under the group and reads a park', async () => {
    const parks = [{ id: 16, name: 'Walt Disney Attractions', parks: [{ id: 6, name: 'Magic Kingdom' }, { id: 5, name: 'Epcot' }] }]
    const got = await fetchQueueTimesParks({ magic_kingdom: 'Magic Kingdom', epcot: 'Epcot', hollywood_studios: "Disney's Hollywood Studios" }, answering(parks))
    expect(got.rows.map((r) => r.id)).toEqual(['6', '5'])
    expect(got.missing).toEqual(["Disney's Hollywood Studios"])
    const waits = { lands: [{ id: 1, name: 'Tomorrowland', rides: [{ id: 101, name: 'Space Mountain', is_open: true, wait_time: 45, last_updated: '2026-09-26T14:05:12.000Z' }] }] }
    const seen: Seen[] = []
    const read = await fetchQueueTimesWaits({ park: 'magic_kingdom', id: '6', name: 'Magic Kingdom' }, answering(waits, 200, seen))
    expect(read.rows).toEqual([{ source: 'queue_times', parkId: '6', parkName: 'Magic Kingdom', rideId: '101', rideName: 'Space Mountain', isOpen: true, waitMinutes: 45, observedAt: '2026-09-26T14:05:12.000Z' }])
    expect(seen[0]!.url).toBe('https://queue-times.com/parks/6/queue_times.json')
    expect(seen[0]!.headers['user-agent']).toMatch(/^BallastFinance\//)
    await expect(fetchQueueTimesWaits({ park: 'magic_kingdom', id: '6', name: 'Magic Kingdom' }, answering('', 502))).rejects.toThrow('502')
  })
})

describe('a table alert from SupaPark', () => {
  const ask = { restaurant: 'nomad-lounge', date: '2027-03-08', partySize: 4 }

  it('takes only a free account key, and none is the ordinary case', () => {
    expect(supaParkKey({})).toBeNull()
    expect(supaParkKey({ SUPAPARK_KEY: ' ' })).toBeNull()
    expect(supaParkKey({ SUPAPARK_KEY: 'spk_live_abc' })).toBeNull()
    expect(supaParkKey({ SUPAPARK_KEY: ' sp_abc ' })).toBe('sp_abc')
  })

  it('sends the documented call, and a refusal comes back in words without the key', async () => {
    const sent: { url: string; init: RequestInit | undefined }[] = []
    const answering = (status: number, body: unknown): typeof fetch => async (url, init) => {
      sent.push({ url: String(url), init })
      return new Response(JSON.stringify(body), { status })
    }
    expect(await watchForTable(ask, 'sp_secret', answering(200, {}))).toBeNull()
    expect(sent[0]!.url).toBe('https://supapark.com/api/agent/tools/watch_dining')
    expect(new Headers(sent[0]!.init?.headers).get('authorization')).toBe('Bearer sp_secret')
    expect(new Headers(sent[0]!.init?.headers).get('origin')).toBeNull()
    expect(JSON.parse(String(sent[0]!.init?.body))).toEqual({ restaurant: 'nomad-lounge', date: '2027-03-08', party_size: 4 })
    const answers = [
      await watchForTable(ask, 'sp_secret', answering(422, { error: 'Your plan allows one watch.' })),
      await watchForTable(ask, 'sp_secret', answering(500, 'x')),
      await watchForTable(ask, 'sp_secret', answering(401, {})),
      await watchForTable(ask, 'sp_secret', async () => Promise.reject(new Error('sp_secret'))),
    ]
    expect(answers.slice(0, 2)).toEqual(['SupaPark said: Your plan allows one watch.', 'SupaPark answered 500.'])
    expect(answers.join(' ')).not.toContain('sp_secret')
  })
})
