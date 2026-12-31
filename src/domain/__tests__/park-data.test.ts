import { readFileSync } from 'node:fs'
/**
 * Ballast's own park data (PRD §16, D28-D29): the parsers on fixtures
 * written from each service's documented shape (none is reachable from the
 * sandbox), the weather blend by horizon, the normals averaging, the wait
 * history ranked to 1-10 against a known distribution, busynessFor's tiers,
 * and a month laid out as cells with a day that has nothing at all.
 */

import { describe, expect, it } from 'vitest'
import {
  blendWeather,
  busynessFor,
  CROWD_PARKS,
  THEME_PARKS,
  type TripPark,
  measuredLevels,
  parseParkyCrowds,
  type BusynessSources,
  busynessStep,
  calendarMonth,
  yearStrip,
  yearStripBounds,
  clockOf,
  dataAge,
  earliestClose,
  indexWaitHistory,
  monthBounds,
  bestForecast,
  normalsForDates,
  normalsFromArchive,
  parseOpenMeteoDaily,
  parseOpenMeteoRainRuns,
  parseOpenMeteoRuns,
  parseOpenMeteoTempRuns,
  parseWeatherServiceHours,
  weatherServiceHoursUrl,
  rainChanceBetween,
  parseOpenMeteoSeasonal,
  parseQueueTimesParks,
  parseQueueTimesWaits,
  parseQueueTimesCalendar,
  parseThemeParksChildren,
  parseThemeParksSchedule,
  shiftMonth,
  summariseWaits,
  waitHistoryToBusyness,
  weatherBetween,
  type CrowdLevel,
  type ParkHours,
  type ParkWeather,
  type WaitDaySummary,
  type WaitObservation,
} from '@/domain'

const TODAY = '2026-09-26'

const weather = (date: string, horizon: ParkWeather['horizon'], highF: number, lowF: number, fetchedOn = TODAY, precipChance: number | null = null): ParkWeather => ({
  destination: 'wdw',
  date,
  highF,
  lowF,
  precipChance,
  horizon,
  source: 'open_meteo',
  fetchedOn,
})

const crowd = (date: string, park: CrowdLevel['park'], level: number, source = 'thrill_data', fetchedOn = TODAY): CrowdLevel => ({ destination: 'wdw', date, park, level, source, fetchedOn })

describe('the weather', () => {
  it('averages every forecast run, by the day and by the hour, and never reads one alone', () => {
    // Open-Meteo's real answer for two trip days, December 27, 2026: 31 American, 102 European and 21 Canadian runs.
    const json: unknown = JSON.parse(readFileSync(new URL('./fixtures/open-meteo-runs-2026-12-27.json', import.meta.url), 'utf8'))
    const read = parseOpenMeteoRuns(json)
    expect(read.days.reason).toBeNull()
    expect(read.rainReason).toBeNull()
    expect(read.hourly.map((r) => [r.date, r.rainRuns.length])).toEqual([['2027-01-07', 154], ['2027-01-08', 154]])
    // One run alone said a high of 81 on January 8; AccuWeather said 71.
    expect(read.days.rows).toEqual([{ date: '2027-01-07', highF: 70, lowF: 57, precipChance: 52 }, { date: '2027-01-08', highF: 66, lowF: 55, precipChance: 41 }])
    // Never warmer or wetter while a park is open than over the whole day.
    read.hourly.forEach((h, i) => {
      const open = weatherBetween(h, '09:00', '21:00')!
      expect(open.highF).toBeLessThanOrEqual(read.days.rows[i]!.highF)
      expect(open.precipChance!).toBeLessThanOrEqual(read.days.rows[i]!.precipChance!)
    })
  })

  it('goes by the National Weather Service for the days it covers, and by the runs after that', () => {
    const period = (date: string, h: number, temperature: number, value: number) => ({ startTime: `${date}T${String(h).padStart(2, '0')}:00:00-05:00`, temperature, temperatureUnit: 'F', probabilityOfPrecipitation: { value } })
    const hoursOf = (date: string, from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => period(date, from + i, from + i === 14 ? 70 : 60, from + i >= 15 ? 20 : 10))
    const service = parseWeatherServiceHours({ properties: { periods: [...hoursOf('2026-12-27', 9, 23), ...hoursOf('2026-12-28', 0, 23), ...hoursOf('2026-12-29', 0, 20), ...hoursOf('2026-12-30', 0, 12)] } })
    expect(service.reason).toBeNull()
    // The last date stops at noon, before the high: not read.
    expect(service.rows.map((r) => r.date)).toEqual(['2026-12-27', '2026-12-28', '2026-12-29'])
    const dates = ['2026-12-27', '2026-12-28', '2026-12-29', '2026-12-30']
    const runs = {
      days: dates.map((date) => ({ date, highF: 55, lowF: 50, precipChance: 90 })),
      hourly: dates.map((date) => ({ date, tempsF: Array.from({ length: 24 }, () => 50), rainRuns: [], chances: null })),
    }
    const best = bestForecast(runs, service.rows)
    expect(best.map((d) => [d.date, d.source, d.highF, d.lowF, d.precipChance])).toEqual([
      ['2026-12-27', 'weather_gov', 70, 50, 20],
      ['2026-12-28', 'weather_gov', 70, 60, 20],
      ['2026-12-29', 'weather_gov', 70, 50, 20],
      ['2026-12-30', 'open_meteo', 55, 50, 90],
    ])
    // A park open only in the morning has the morning's chance.
    expect(weatherBetween(best[1]!.hourly, '08:00', '14:00')).toEqual({ highF: 70, precipChance: 10 })
    // Hours gone by have no chance; the ones after its last hour keep the last it gave.
    expect(best[0]!.hourly.chances!.slice(7, 10)).toEqual([0, 0, 10])
    expect(best[2]!.hourly.chances!.slice(20)).toEqual([20, 20, 20, 20])
    // Without the runs, only a date it covers whole.
    expect(bestForecast({ days: [], hourly: [] }, service.rows).map((d) => d.date)).toEqual(['2026-12-28'])
    expect(parseWeatherServiceHours('<html>').rows).toEqual([])
    expect(weatherServiceHoursUrl({ properties: { forecastHourly: 'https://api.weather.gov/gridpoints/MLB/20,61/forecast/hourly' } })).toBe('https://api.weather.gov/gridpoints/MLB/20,61/forecast/hourly')
    expect(weatherServiceHoursUrl({ properties: { forecastHourly: 'https://example.com/x' } })).toBeNull()
  })

  it('counts a day as wet at 0.03 inch, the amount that matches a rain gauge', () => {
    const runs = (thousandths: number) => Array.from({ length: 10 }, () => Array.from({ length: 24 }, (_, h) => (h === 12 ? thousandths : 0)))
    expect(rainChanceBetween(runs(29), 0, 24)).toBe(0)
    expect(rainChanceBetween(runs(30), 0, 24)).toBe(100)
  })

  it('puts an hour of rain in the hour it fell, midnight in the day before, and leaves out a day with too few runs', () => {
    const time = [...Array.from({ length: 24 }, (_, h) => `2026-09-27T${String(h).padStart(2, '0')}:00`), '2026-09-28T00:00', '2026-09-28T01:00']
    // Stamped 10:00, so it fell from 9 to 10; stamped the next midnight, so from 11 at night.
    const run = (wet: boolean) => time.map((t) => (wet && (t === '2026-09-27T10:00' || t === '2026-09-28T00:00') ? 0.02 : 0))
    const series = Object.fromEntries(Array.from({ length: 10 }, (_, i) => [`precipitation_member${i}`, run(i < 3)]))
    const read = parseOpenMeteoRainRuns({ hourly: { time, ...series } })
    expect(read.rows.map((r) => r.date)).toEqual(['2026-09-27'])
    expect(read.rows[0]!.rainRuns[0]!.flatMap((r, h) => (r > 0 ? [h] : []))).toEqual([9, 23])
    expect(rainChanceBetween(read.rows[0]!.rainRuns, 0, 24)).toBe(30)
    expect(parseOpenMeteoRainRuns({ hourly: { time, precipitation: run(true) } }).rows).toEqual([])
    expect(parseOpenMeteoRainRuns({ error: true, reason: 'busy' }).reason).toBe('The rain service refused: busy.')
    expect(parseOpenMeteoRainRuns('<html>').rows).toEqual([])
  })

  it('averages the runs at each hour, fills the one hour the clocks skip, and keeps a day whose rain is missing', () => {
    const at = (date: string, skip?: number) => Array.from({ length: 24 }, (_, h) => h).filter((h) => h !== skip).map((h) => ({ t: `${date}T${String(h).padStart(2, '0')}:00`, f: 60 + h / 2 }))
    const hours = [...at('2027-03-14', 2), ...at('2027-03-15').slice(0, 5)]
    // Half the runs a degree under, half a degree over.
    const temps = Object.fromEntries(Array.from({ length: 10 }, (_, i) => [`temperature_2m_member${i}`, hours.map((h) => h.f + (i % 2 ? 1 : -1))]))
    const read = parseOpenMeteoRuns({ hourly: { time: hours.map((h) => h.t), ...temps } })
    expect(read.days.rows).toEqual([{ date: '2027-03-14', highF: 72, lowF: 60, precipChance: null }])
    expect(read.hourly[0]!.tempsF.slice(0, 5)).toEqual([60, 61, 61, 62, 62])
    expect(read.hourly[0]!.tempsF).toHaveLength(24)
    expect(read.rainReason).toMatch(/enough forecast runs/)
    // A single run is not an average.
    expect(parseOpenMeteoTempRuns({ hourly: { time: hours.map((h) => h.t), temperature_2m: hours.map((h) => h.f) } }).rows).toEqual([])
    expect(parseOpenMeteoTempRuns({ daily: {} }).reason).toBe('The answer had no hourly block.')
  })

  it('reads the Open-Meteo daily block to whole degrees, skipping a day with a null, and never its wettest-hour chance of rain', () => {
    const json = {
      latitude: 28.375,
      daily_units: { temperature_2m_max: '°F' },
      daily: {
        time: ['2026-09-27', '2026-09-28', '2026-09-29'],
        temperature_2m_max: [91.4, null, 88.6],
        temperature_2m_min: [74.5, 73, 90.2],
        precipitation_probability_max: [45, 60, null],
        weather_code: [80, 95, 3],
      },
    }
    expect(parseOpenMeteoDaily(json)).toEqual({
      rows: [
        { date: '2026-09-27', highF: 91, lowF: 75, precipChance: null },
        // A low above the high is clamped to the high, not refused.
        { date: '2026-09-29', highF: 89, lowF: 89, precipChance: null },
      ],
      reason: null,
    })
    expect(parseOpenMeteoDaily({ error: true, reason: 'Latitude must be in range' }).reason).toContain('refused')
    expect(parseOpenMeteoDaily('<html>captive portal</html>').rows).toEqual([])
    expect(parseOpenMeteoDaily({ daily: { time: ['2026-09-27'], temperature_2m_max: [999], temperature_2m_min: [70] } })).toEqual({ rows: [], reason: 'The daily block had no readable days.' })
  })

  it('reads the seasonal endpoint by averaging the ensemble members, and a plain series when that is what came', () => {
    const members = {
      daily: {
        time: ['2026-10-10', '2026-10-11'],
        temperature_2m_max_member01: [84, 86],
        temperature_2m_max_member02: [88, null],
        temperature_2m_max_member03: [86, 90],
        temperature_2m_min_member01: [66, 70],
        temperature_2m_min_member02: [70, 68],
        temperature_2m_min_member03: [68, 72],
      },
    }
    expect(parseOpenMeteoSeasonal(members)).toEqual({
      rows: [
        { date: '2026-10-10', highF: 86, lowF: 68, precipChance: null },
        { date: '2026-10-11', highF: 88, lowF: 70, precipChance: null },
      ],
      reason: null,
    })
    const plain = { daily: { time: ['2026-10-10'], temperature_2m_max: [84.4], temperature_2m_min: [66.6] } }
    expect(parseOpenMeteoSeasonal(plain).rows).toEqual([{ date: '2026-10-10', highF: 84, lowF: 67, precipChance: null }])
    expect(parseOpenMeteoSeasonal({ daily: { time: ['2026-10-10'], humidity: [1] } }).reason).toContain('no temperature series')
    expect(parseOpenMeteoSeasonal([]).rows).toEqual([])
  })

  it('averages the archive per month-day and lays the typical figures over a stretch of dates', () => {
    const rows = [
      { date: '2016-06-14', highF: 90, lowF: 72, precipChance: null },
      { date: '2017-06-14', highF: 92, lowF: 74, precipChance: null },
      { date: '2018-06-14', highF: 95, lowF: 75, precipChance: null },
      { date: '2016-02-29', highF: 70, lowF: 50, precipChance: null },
    ]
    const normals = normalsFromArchive(rows)
    expect(normals.get('06-14')).toEqual({ highF: 92, lowF: 74, years: 3 }) // 92.33 -> 92, 73.67 -> 74
    expect(normals.get('02-29')).toEqual({ highF: 70, lowF: 50, years: 1 })
    expect(normalsForDates(normals, '2027-06-13', '2027-06-15')).toEqual([{ date: '2027-06-14', highF: 92, lowF: 74, precipChance: null }])
    // A non-leap year has no February 29th to ask for; a leap year's is answered.
    expect(normalsForDates(normals, '2028-02-28', '2028-03-01').map((r) => r.date)).toEqual(['2028-02-29'])
  })

  it('blends by horizon: the forecast first, then the seasonal outlook, then typical, each marked', () => {
    const forecast = [weather('2026-10-01', 'forecast', 90, 74, TODAY, 40)]
    const subseasonal = [weather('2026-10-01', 'subseasonal', 87, 70), weather('2026-10-20', 'subseasonal', 84, 66, '2026-09-20'), weather('2026-10-20', 'subseasonal', 85, 67, '2026-09-25')]
    const normals = [weather('2026-10-01', 'normal', 88, 71), weather('2026-10-20', 'normal', 85, 68), weather('2026-12-01', 'normal', 74, 55)]
    expect(blendWeather({ forecast, subseasonal, normals, date: '2026-10-01' })).toMatchObject({ highF: 90, lowF: 74, precipChance: 40, horizon: 'forecast' })
    // The newer of two rows on the same horizon wins.
    expect(blendWeather({ forecast, subseasonal, normals, date: '2026-10-20' })).toMatchObject({ highF: 85, lowF: 67, horizon: 'subseasonal', fetchedOn: '2026-09-25' })
    expect(blendWeather({ forecast, subseasonal, normals, date: '2026-12-01' })).toMatchObject({ highF: 74, horizon: 'normal' })
    expect(blendWeather({ forecast, subseasonal, normals, date: '2027-03-01' })).toBeNull()
    // A row filed under the wrong horizon list is not believed.
    expect(blendWeather({ forecast: normals, subseasonal: [], normals: [], date: '2026-12-01' })).toBeNull()
  })
})

describe('park hours', () => {
  const children = {
    id: 'e957da41-3552-4cf6-b636-5babc5cbc4e5',
    children: [
      { id: '75ea578a-adc8-4116-a54d-dccb60765ef9', name: 'Magic Kingdom Park', entityType: 'PARK' },
      { id: '47f90d2c-e191-4239-a466-5892ef59a88b', name: 'EPCOT', entityType: 'PARK' },
      { id: '288747d1-8b4f-4a64-867e-ea7c9b27bad8', name: "Disney's Hollywood Studios", entityType: 'PARK' },
      { id: '1c84a229-8862-4648-9c71-378ddd2c7693', name: "Disney's Animal Kingdom Theme Park", entityType: 'PARK' },
      { id: 'b070cbc5-feaa-4b87-a8c1-f94cca037a18', name: "Disney's Typhoon Lagoon Water Park", entityType: 'PARK' },
      { id: 'ride-1', name: 'Space Mountain', entityType: 'ATTRACTION' },
      { id: 'hotel-1', name: "Disney's Contemporary Resort", entityType: 'HOTEL' },
    ],
  }

  it('finds the four parks among the destination children by name, and says which are missing', () => {
    const got = parseThemeParksChildren(children)
    expect(got.rows).toEqual([
      { park: 'magic_kingdom', id: '75ea578a-adc8-4116-a54d-dccb60765ef9', name: 'Magic Kingdom Park' },
      { park: 'epcot', id: '47f90d2c-e191-4239-a466-5892ef59a88b', name: 'EPCOT' },
      { park: 'hollywood_studios', id: '288747d1-8b4f-4a64-867e-ea7c9b27bad8', name: "Disney's Hollywood Studios" },
      { park: 'animal_kingdom', id: '1c84a229-8862-4648-9c71-378ddd2c7693', name: "Disney's Animal Kingdom Theme Park" },
    ])
    expect(got.missing).toEqual([])
    const partial = parseThemeParksChildren({ children: children.children.slice(0, 2) })
    expect(partial.rows).toHaveLength(2)
    expect(partial.missing).toEqual(['hollywood_studios', 'animal_kingdom'])
    expect(parseThemeParksChildren({ message: 'not found' })).toMatchObject({ rows: [], missing: ['magic_kingdom', 'epcot', 'hollywood_studios', 'animal_kingdom'] })
    expect(parseThemeParksChildren(null).reason).toBeTruthy()
  })

  it("reads a park's schedule on the park's own clock, with early entry and extended evening", () => {
    const json = {
      id: '75ea578a-adc8-4116-a54d-dccb60765ef9',
      schedule: [
        { date: '2026-10-01', type: 'OPERATING', openingTime: '2026-10-01T09:00:00-04:00', closingTime: '2026-10-01T22:00:00-04:00' },
        { date: '2026-10-01', type: 'TICKETED_EVENT', description: 'Early Entry', openingTime: '2026-10-01T08:30:00-04:00', closingTime: '2026-10-01T09:00:00-04:00' },
        { date: '2026-10-01', type: 'TICKETED_EVENT', description: 'Extended Evening', openingTime: '2026-10-01T22:00:00-04:00', closingTime: '2026-10-02T00:00:00-04:00' },
        { date: '2026-10-01', type: 'TICKETED_EVENT', description: "Mickey's Not-So-Scary Halloween Party", openingTime: '2026-10-01T19:00:00-04:00', closingTime: '2026-10-02T00:00:00-04:00' },
        { date: '2026-10-02', type: 'OPERATING', openingTime: '2026-10-02T09:00:00-04:00', closingTime: '2026-10-02T18:00:00-04:00' },
        { date: '2026-10-03', type: 'INFO', description: 'Fireworks at 9' },
      ],
    }
    expect(parseThemeParksSchedule(json)).toEqual({
      rows: [
        { date: '2026-10-01', opens: '09:00', closes: '22:00', earlyEntry: '08:30', extendedEvening: '00:00' },
        { date: '2026-10-02', opens: '09:00', closes: '18:00', earlyEntry: null, extendedEvening: null },
      ],
      reason: null,
    })
    expect(parseThemeParksSchedule({ schedule: [] }).reason).toContain('no operating days')
    expect(parseThemeParksSchedule('nope').rows).toEqual([])
    expect(clockOf('2026-10-01T09:05:00-04:00')).toBe('09:05')
    expect(clockOf('9am')).toBeNull()
  })

  it('finds the earliest close among the theme parks that day', () => {
    const hours: ParkHours[] = [
      { destination: 'wdw', park: 'magic_kingdom', date: '2026-10-01', opens: '09:00', closes: '22:00', earlyEntry: null, extendedEvening: '00:00', source: 't', fetchedOn: TODAY },
      { destination: 'wdw', park: 'animal_kingdom', date: '2026-10-01', opens: '08:00', closes: '19:00', earlyEntry: null, extendedEvening: null, source: 't', fetchedOn: TODAY },
      { destination: 'wdw', park: 'epcot', date: '2026-10-02', opens: '09:00', closes: '21:00', earlyEntry: null, extendedEvening: null, source: 't', fetchedOn: TODAY },
    ]
    expect(earliestClose(hours, '2026-10-01')).toEqual({ park: 'animal_kingdom', closes: '19:00' })
    expect(earliestClose(hours, '2026-10-03')).toBeNull()
  })
})

describe('the crowd outlook', () => {
  // The day cells of queue-times.com/parks/6/calendar/2027/02 as the live page drew them on 2026-12-27, two days kept, and the month before's last day.
  const day = (href: string, crowd: string) => `<div class='cell is-background is-marginless is-paddingless is-flex'>
<a class="box is-fullheight calendar-day" style="background: rgb(187, 212, 67); color: #000000;" href="${href}"><div class='calendar-day-date'>
<span class='calendar-day-weekday'>Mon</span>
<span class='calendar-day-number'>1</span>
</div>
${crowd}
<span class='calendar-day-chevron'>›</span>
</a></div>`
  const crowd = (percent: number) => `<div class='calendar-day-crowd'>
<span class='calendar-day-percent'>${percent}<small>%</small></span>
<span class='calendar-day-level'>
Quiet
<span class='calendar-day-forecast-inline'>· Forecast</span>
</span>
</div>`
  const picker = '<a class="calendar-picker-month" href="/parks/6/calendar/2027/03">Mar</a>'

  it("reads Queue-Times' crowd calendar: each day's percent in tens, only the month asked for", () => {
    const page = [picker, day('/parks/6/calendar/2027/01/31', crowd(90)), day('/parks/6/calendar/2027/02/01', crowd(31)), day('/parks/6/calendar/2027/02/02', crowd(0)), day('/parks/6/calendar/2027/02/03', crowd(100)), day('/parks/6/calendar/2027/02/04', '')].join('\n')
    expect(parseQueueTimesCalendar(page, '2027-02', 'magic_kingdom')).toEqual({
      rows: [
        { date: '2027-02-01', park: 'magic_kingdom', level: 4 },
        { date: '2027-02-02', park: 'magic_kingdom', level: 1 },
        { date: '2027-02-03', park: 'magic_kingdom', level: 10 },
      ],
      reason: null,
    })
  })

  it('a month with no forecast yet is nothing, with a reason', () => {
    expect(parseQueueTimesCalendar(picker, '2027-06', 'epcot')).toEqual({ rows: [], reason: 'The crowd calendar had no days for June 2027.' })
  })
})

describe('live waits', () => {
  const parks = [
    { id: 1, name: 'Six Flags Group', parks: [{ id: 5, name: 'Six Flags Magic Mountain' }] },
    {
      id: 2,
      name: 'Walt Disney Attractions',
      parks: [
        { id: 16, name: 'Disneyland' },
        { id: 6, name: 'Disney Magic Kingdom', country: 'United States', latitude: '28.417663' },
        { id: 5, name: 'Epcot' },
        { id: 7, name: 'Disney Hollywood Studios' },
        { id: 8, name: 'Animal Kingdom' },
      ],
    },
  ]

  it('finds the four parks by the names the live list gives them, and names what is missing', () => {
    const got = parseQueueTimesParks(parks)
    expect(got.rows).toEqual([
      { park: 'magic_kingdom', id: '6', name: 'Disney Magic Kingdom' },
      { park: 'epcot', id: '5', name: 'Epcot' },
      { park: 'hollywood_studios', id: '7', name: 'Disney Hollywood Studios' },
      { park: 'animal_kingdom', id: '8', name: 'Animal Kingdom' },
    ])
    expect(got.missing).toEqual([])
    const renamed = parseQueueTimesParks(parks, { magic_kingdom: 'Disney Magic Kingdom', epcot: 'EPCOT Center' })
    expect(renamed.rows.map((r) => r.park)).toEqual(['magic_kingdom'])
    expect(renamed.missing).toEqual(['EPCOT Center'])
    expect(parseQueueTimesParks({ error: 'down' }).reason).toBeTruthy()
    expect(parseQueueTimesParks(parks, undefined, 'Universal').rows).toEqual([])
  })

  it("reads a park's rides at the top level and under lands, with the feed's own timestamp", () => {
    const json = {
      lands: [
        {
          id: 1,
          name: 'Tomorrowland',
          rides: [
            { id: 101, name: 'Space Mountain', is_open: true, wait_time: 45, last_updated: '2026-09-26T14:05:12.000Z' },
            { id: 102, name: 'Tomorrowland Speedway', is_open: false, wait_time: 0, last_updated: '2026-09-26T14:05:12.000Z' },
          ],
        },
      ],
      rides: [{ id: 201, name: 'Main Street Vehicles', is_open: true, wait_time: '5', last_updated: '2026-09-26T14:00:00.000Z' }, { id: 202, name: 'No time' }],
    }
    const got = parseQueueTimesWaits(json, { parkId: '6', parkName: 'Magic Kingdom' })
    expect(got.reason).toBeNull()
    expect(got.rows).toEqual([
      { source: 'queue_times', parkId: '6', parkName: 'Magic Kingdom', rideId: '201', rideName: 'Main Street Vehicles', isOpen: true, waitMinutes: 5, observedAt: '2026-09-26T14:00:00.000Z' },
      { source: 'queue_times', parkId: '6', parkName: 'Magic Kingdom', rideId: '101', rideName: 'Space Mountain', isOpen: true, waitMinutes: 45, observedAt: '2026-09-26T14:05:12.000Z' },
      { source: 'queue_times', parkId: '6', parkName: 'Magic Kingdom', rideId: '102', rideName: 'Tomorrowland Speedway', isOpen: false, waitMinutes: null, observedAt: '2026-09-26T14:05:12.000Z' },
    ])
    expect(parseQueueTimesWaits({ lands: [] }, { parkId: '6', parkName: 'Magic Kingdom' }).reason).toContain('no rides')
    expect(parseQueueTimesWaits(null, { parkId: '6', parkName: 'Magic Kingdom' }).rows).toEqual([])
  })

  const observation = (date: string, minutes: number | null, ride = 'r1', park = 'Disney Magic Kingdom', isOpen = minutes !== null): WaitObservation => ({
    source: 'queue_times',
    parkId: '6',
    parkName: park,
    rideId: ride,
    rideName: ride,
    isOpen,
    waitMinutes: minutes,
    observedAt: `${date}T15:00:00.000Z`,
  })

  it('sums a day up as the mean posted wait across open rides, on the park clock', () => {
    const obs = [
      observation('2026-06-14', 40, 'r1'),
      observation('2026-06-14', 20, 'r2'),
      observation('2026-06-14', null, 'r3'),
      { ...observation('2026-06-14', 60, 'r1'), observedAt: '2026-06-15T02:30:00.000Z' }, // 10:30 pm on the 14th at the park
      observation('2026-06-15', 10, 'r1', 'Epcot'),
    ]
    expect(summariseWaits(obs)).toEqual([
      { parkName: 'Disney Magic Kingdom', date: '2026-06-14', meanWaitMinutes: 40, observations: 3 },
      { parkName: 'Epcot', date: '2026-06-15', meanWaitMinutes: 10, observations: 1 },
    ])
  })

  it('ranks month-days across the year into tens, averaging the same date across years, and needs enough history', () => {
    // 20 month-days, means 10, 20, ..., 200: percentile rank in tens.
    const summaries: WaitDaySummary[] = []
    for (let i = 1; i <= 20; i += 1) summaries.push({ parkName: 'Magic Kingdom', date: `2025-03-${String(i).padStart(2, '0')}`, meanWaitMinutes: 10 * i, observations: 100 })
    // The same date a year on, twice as busy: the month-day's mean is the average of the two years.
    summaries.push({ parkName: 'Magic Kingdom', date: '2026-03-01', meanWaitMinutes: 30, observations: 100 })
    const index = indexWaitHistory(summaries)
    const mk = index.get('Magic Kingdom')!
    expect(mk.get('03-01')).toEqual({ level: 1, meanWaitMinutes: 20 }) // (10 + 30) / 2 = 20, the second lowest: 2 of 20 -> ceil(1) = 1
    expect(mk.get('03-02')).toEqual({ level: 1, meanWaitMinutes: 20 }) // tied with 03-01 at 20: same rank
    expect(mk.get('03-03')).toEqual({ level: 2, meanWaitMinutes: 30 }) // 3 of 20 -> ceil(1.5) = 2
    expect(mk.get('03-10')).toEqual({ level: 5, meanWaitMinutes: 100 })
    expect(mk.get('03-20')).toEqual({ level: 10, meanWaitMinutes: 200 })
    expect(mk.get('03-11')?.level).toBe(6)
    // A park with fewer month-days than the floor answers nothing.
    expect(indexWaitHistory(summaries.slice(0, 5)).has('Magic Kingdom')).toBe(false)
    expect(indexWaitHistory(summaries.slice(0, 5), 3).get('Magic Kingdom')?.get('03-05')?.level).toBe(10)
  })

  it('answers a date and a park from raw observations, whatever the year asked about', () => {
    const obs: WaitObservation[] = []
    for (let i = 1; i <= 20; i += 1) obs.push(observation(`2025-03-${String(i).padStart(2, '0')}`, 10 * i))
    expect(waitHistoryToBusyness(obs, { date: '2027-03-20', park: 'magic_kingdom' })).toEqual({ level: 10, source: 'wait_history', detail: 'Disney Magic Kingdom: 200 min average wait on this date', fetchedOn: null })
    expect(waitHistoryToBusyness(obs, { date: '2027-03-20', park: 'epcot' })).toBeNull()
    expect(waitHistoryToBusyness(obs, { date: '2027-04-01', park: 'magic_kingdom' })).toBeNull()
    expect(waitHistoryToBusyness(obs, { date: '2027-03-20', park: 'magic_kingdom', parkNames: { magic_kingdom: 'Kingdom of Magic' } })).toBeNull()
  })
})

describe('how busy, in order', () => {
  const summaries: WaitDaySummary[] = []
  for (let i = 1; i <= 20; i += 1) summaries.push({ parkName: 'Disney Magic Kingdom', date: `2025-06-${String(i).padStart(2, '0')}`, meanWaitMinutes: 10 * i, observations: 50 })
  const waitHistory = indexWaitHistory(summaries)
  const date = '2027-06-20'

  it('a typed level first, then the outlook, then the wait history, then a crowd calendar, then nothing', () => {
    const typed = crowd(date, 'magic_kingdom', 2, 'typed')
    const outlook = crowd(date, 'magic_kingdom', 8, 'queue_times')
    const calendar = crowd(date, 'magic_kingdom', 5, 'thrill_data', '2026-09-01')
    expect(busynessFor({ date, park: 'magic_kingdom', crowdLevels: [typed, outlook, calendar], waitHistory })).toMatchObject({ level: 2, source: 'typed', detail: 'typed' })
    expect(busynessFor({ date, park: 'magic_kingdom', crowdLevels: [outlook, calendar], waitHistory })).toMatchObject({ level: 8, source: 'outlook', detail: 'queue_times', fetchedOn: TODAY })
    expect(busynessFor({ date, park: 'magic_kingdom', crowdLevels: [calendar], waitHistory, waitHistoryAsOf: '2026-09-20' })).toMatchObject({ level: 10, source: 'wait_history', fetchedOn: '2026-09-20' })
    expect(busynessFor({ date, park: 'magic_kingdom', crowdLevels: [calendar] })).toMatchObject({ level: 5, source: 'crowd_level', detail: 'thrill_data', fetchedOn: '2026-09-01' })
    expect(busynessFor({ date, park: 'magic_kingdom' })).toBeNull()
    // The outlook can be handed apart from the crowd levels.
    expect(busynessFor({ date, park: 'magic_kingdom', outlook: [outlook] })?.source).toBe('outlook')
  })

  it('the resort as a whole: a resort-wide figure a tier has, else the mean of the parks that tier has', () => {
    const levels = [crowd(date, 'magic_kingdom', 8, 'queue_times'), crowd(date, 'epcot', 4, 'queue_times'), crowd(date, 'other', 3, 'thrill_data')]
    // The outlook has two parks and no resort-wide figure: their mean, before the calendar's resort figure is asked.
    expect(busynessFor({ date, park: 'other', crowdLevels: levels })).toMatchObject({ level: 6, source: 'outlook', detail: '2 of 4 parks' })
    expect(busynessFor({ date, park: 'rest', crowdLevels: [crowd(date, 'other', 3, 'thrill_data')] })).toMatchObject({ level: 3, source: 'crowd_level' })
    expect(busynessFor({ date, park: 'other', crowdLevels: [], waitHistory })).toMatchObject({ level: 10, source: 'wait_history', detail: '1 of 4 parks' })
  })

  describe('every park on a day is read from one source', () => {
    const all = (source: string, level: number, parks: readonly TripPark[] = CROWD_PARKS, on = date) => parks.map((p) => crowd(on, p, level, source))
    const lastYear = measuredLevels(CROWD_PARKS.map((p) => crowd('2026-06-21', p, 6, 'queue_times', '2026-07-01')))
    const said = (sources: BusynessSources, on = date) => CROWD_PARKS.map((park) => busynessFor({ ...sources, date: on, park })).map((b) => b && `${b.detail} ${b.source} ${b.level}`)

    it('Parky for all seven, whatever else knows some of them', () => {
      const sources = { crowdLevels: [...all('queue_times', 9, THEME_PARKS), ...all('parky', 4), ...all('thrill_data', 2)], waitHistory, measured: lastYear }
      expect(said(sources)).toEqual(CROWD_PARKS.map(() => 'parky outlook 4'))
      expect(busynessFor({ ...sources, date, park: 'other' })).toMatchObject({ level: 4, source: 'outlook' })
    })

    it("past Parky's days, last year for all seven and never a forecast for Disney's beside last year for Universal's", () => {
      expect(said({ crowdLevels: all('queue_times', 9, THEME_PARKS), measured: lastYear })).toEqual(CROWD_PARKS.map(() => 'queue_times last_year 6'))
      // Parky without one of the parks gives the day up rather than have that park filled from elsewhere.
      expect(said({ crowdLevels: all('parky', 4, CROWD_PARKS.slice(1)), measured: lastYear })).toEqual(CROWD_PARKS.map(() => 'queue_times last_year 6'))
    })

    it('with nothing that knows them all, the source that knows most, and the rest stay blank', () => {
      expect(said({ crowdLevels: [...all('queue_times', 9, THEME_PARKS), ...all('thrill_data', 2, ['epic_universe'])] })).toEqual([...THEME_PARKS.map(() => 'queue_times outlook 9'), null, null, null])
    })

    it('a level a person typed wins for its own park, and changes nothing at the others', () => {
      expect(said({ crowdLevels: [...all('parky', 4), crowd(date, 'epcot', 1, 'typed')] })).toEqual(CROWD_PARKS.map((p) => (p === 'epcot' ? 'typed typed 1' : 'parky outlook 4')))
    })
  })

  it("reads Parky's forecast as its API answered on 2026-12-27, and leaves out a day without a level", () => {
    const day = (date: string, crowd_level: unknown) => ({ date, crowd_level, level_low: 2, level_high: 8, drivers: [{ label: 'Longer park hours', effect: 0.212 }], notes: [], generated_at: '2026-12-26T09:58:23.242Z' })
    const answer = { schema_version: 1, park_id: 'universal-orlando-resort-epic-universe', days: [day('2027-01-04', 8), day('2027-01-05', 6), day('2027-01-06', null), day('2027-01-07', 11), day('2027-01-08', 6.5)], missing_dates: [], data_status: 'available' }
    expect(parseParkyCrowds(answer, 'epic_universe')).toEqual({ rows: [{ date: '2027-01-04', park: 'epic_universe', level: 8 }, { date: '2027-01-05', park: 'epic_universe', level: 6 }], reason: null })
    expect(parseParkyCrowds({ days: [] }, 'epcot')).toEqual({ rows: [], reason: 'Parky had no days for this park.' })
    expect(parseParkyCrowds({ error: 'rate_limited' }, 'epcot').reason).toMatch(/list of days/)
  })

  it('maps a level to one of five colour steps', () => {
    expect([1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map(busynessStep)).toEqual([1, 1, 2, 2, 3, 3, 4, 4, 5, 5])
    expect(busynessStep(6.4)).toBe(3)
    expect(busynessStep(0)).toBe(1)
  })
})

describe('the calendar', () => {
  it('lays a month out Sunday first with padding, and each cell carries its weather, busyness, close, and marks', () => {
    const hours: ParkHours[] = [
      { destination: 'wdw', park: 'magic_kingdom', date: '2026-10-12', opens: '09:00', closes: '22:00', earlyEntry: '08:30', extendedEvening: null, source: 'themeparks_wiki', fetchedOn: '2026-09-25' },
      { destination: 'wdw', park: 'epcot', date: '2026-10-12', opens: '09:00', closes: '21:00', earlyEntry: null, extendedEvening: null, source: 'themeparks_wiki', fetchedOn: '2026-09-25' },
      { destination: 'wdw', park: 'epcot', date: '2026-11-01', opens: '09:00', closes: '21:00', earlyEntry: null, extendedEvening: null, source: 'themeparks_wiki', fetchedOn: '2026-09-26' },
    ]
    const month = calendarMonth({
      month: '2026-10',
      weather: [weather('2026-10-01', 'forecast', 90, 74, '2026-09-26', 30), weather('2026-10-12', 'subseasonal', 86, 70, '2026-09-24'), weather('2026-10-25', 'normal', 82, 65, '2026-09-01')],
      hours,
      busyness: { crowdLevels: [crowd('2026-10-12', 'other', 7, 'queue_times', '2026-09-20'), crowd('2026-10-25', 'magic_kingdom', 3, 'typed', '2026-09-10')] },
      daysOff: [{ date: '2026-10-12', label: 'Fall break' }],
      schoolYearDays: [
        { schoolYear: '2026-27', which: 'first', date: '2026-08-12' },
        { schoolYear: '2026-27', which: 'last', date: '2027-05-28' },
      ],
      holidays: [{ date: '2026-10-12', name: 'Columbus Day' }],
      blackouts: [{ from: '2026-10-05', to: '2026-10-09', label: 'Work trip' }],
      today: '2026-10-03',
    })
    expect(month.label).toBe('October 2026')
    expect(month.previous).toBe('2026-09')
    expect(month.next).toBe('2026-11')
    expect(month.weeks).toHaveLength(5)
    // October 1st, 2026 is a Thursday: four empty cells first.
    expect(month.weeks[0]!.slice(0, 4)).toEqual([null, null, null, null])
    expect(month.weeks[0]![4]!.day).toBe(1)
    expect(month.weeks[4]!.filter((c) => c !== null)).toHaveLength(7)
    const oct1 = month.weeks[0]![4]!
    expect(oct1).toMatchObject({ past: true, today: false, weekend: false, weather: { highF: 90, lowF: 74, precipChance: 30, horizon: 'forecast' }, busyness: null, earliestClose: null })
    const oct3 = month.weeks[0]![6]!
    expect(oct3).toMatchObject({ today: true, weekend: true, weather: null })
    const oct7 = month.weeks[1]![3]!
    expect(oct7.blackouts).toEqual(['Work trip'])
    const oct12 = month.weeks[2]![1]!
    expect(oct12).toMatchObject({
      weather: { horizon: 'subseasonal', highF: 86 },
      busyness: { level: 7, source: 'outlook' },
      earliestClose: { park: 'epcot', closes: '21:00' },
      daysOff: ['Fall break'],
      holidays: ['Columbus Day'],
      blackouts: [],
    })
    const oct25 = month.weeks[4]![0]!
    expect(oct25).toMatchObject({ weather: { horizon: 'normal' }, busyness: { level: 3, source: 'typed', detail: '1 of 4 parks' } })
    // A day with nothing at all is still a cell.
    const oct20 = month.weeks[3]![2]!
    expect(oct20).toEqual({
      date: '2026-10-20',
      day: 20,
      weekend: false,
      past: false,
      today: false,
      weather: null,
      busyness: null,
      parks: [
        { park: 'magic_kingdom', busyness: null },
        { park: 'epcot', busyness: null },
        { park: 'hollywood_studios', busyness: null },
        { park: 'animal_kingdom', busyness: null },
      ],
      earliestClose: null,
      daysOff: [],
      holidays: [],
      blackouts: [],
      noSchool: false,
      trips: [],
      price: null,
    })
    expect(month.prices).toBeNull()
    // No school on a weekend or a day off school (D48); the day off makes Columbus Day count, not the holiday itself.
    expect(oct3.noSchool).toBe(true)
    expect(oct12.noSchool).toBe(true)
    expect(oct7.noSchool).toBe(false)
    expect(month.hours).toHaveLength(2)
    expect(month.freshness).toEqual({ weather: '2026-09-26', hours: '2026-09-25', busyness: '2026-09-20' })
    expect(month.horizonsShown).toEqual(['forecast', 'subseasonal', 'normal'])
    expect(month.busynessSourcesShown).toEqual(['typed', 'outlook'])
  })

  it('a federal holiday alone is a school day (D48)', () => {
    const month = calendarMonth({
      month: '2026-10',
      weather: [],
      hours: [],
      busyness: { crowdLevels: [] },
      daysOff: [],
      holidays: [{ date: '2026-10-12', name: 'Columbus Day' }],
      blackouts: [],
      today: '2026-10-03',
    })
    const oct12 = month.weeks.flat().find((c) => c?.date === '2026-10-12')!
    expect(oct12).toMatchObject({ holidays: ['Columbus Day'], noSchool: false })
  })

  it('the year strip: twelve months from the month given, a sliver a day', () => {
    const strip = yearStrip({
      fromMonth: '2026-10',
      busyness: { crowdLevels: [crowd('2026-10-12', 'other', 7, 'queue_times', '2026-09-20'), crowd('2027-02-15', 'other', 9, 'typed', '2026-10-01')] },
      blackouts: [{ from: '2027-02-14', to: '2027-02-16', label: 'Work trip' }],
      today: '2026-10-05',
    })
    expect(strip.map((m) => m.label)).toEqual(['Oct', 'Nov', 'Dec', 'Jan 27', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep'])
    expect(strip.map((m) => m.days.length)).toEqual([31, 30, 31, 31, 28, 31, 30, 31, 30, 31, 31, 30])
    expect(strip[0]!.days[3]).toEqual({ date: '2026-10-04', level: null, cantGo: false, past: true, trip: null, start: null })
    expect(strip[0]!.days[11]).toEqual({ date: '2026-10-12', level: 7, cantGo: false, past: false, trip: null, start: null })
    expect(strip[4]!.days[14]).toEqual({ date: '2027-02-15', level: 9, cantGo: true, past: false, trip: null, start: null })
    expect(yearStripBounds('2026-10')).toEqual({ from: '2026-10-01', to: '2027-09-30' })
  })

  it("carries Explore's step for a trip leaving each day, and none where no trip leaves (D55)", () => {
    const strip = yearStrip({ fromMonth: '2026-10', busyness: {}, blackouts: [], today: '2026-10-05', startSteps: { '2026-10-15': 1, '2026-10-16': 5 } })
    expect(strip[0]!.days.slice(13, 17).map((d) => d.start)).toEqual([null, 1, 5, null])
  })

  it("a tapped day carries each park's own figure, a typed level over the day's one source, beside the resort's one figure (D54)", () => {
    const date = '2026-11-26'
    const month = calendarMonth({
      month: '2026-11',
      weather: [],
      hours: [],
      busyness: {
        crowdLevels: [
          crowd(date, 'other', 9, 'thrill_data'),
          crowd(date, 'magic_kingdom', 9, 'thrill_data'),
          crowd(date, 'epcot', 5, 'thrill_data'),
          crowd(date, 'epcot', 3, 'typed'),
          crowd(date, 'animal_kingdom', 7, 'thrill_data'),
        ],
      },
      daysOff: [],
      holidays: [],
      blackouts: [],
      today: '2026-10-28',
    })
    const cell = month.weeks.flat().find((c) => c?.date === date)!
    expect(cell.parks).toEqual([
      { park: 'magic_kingdom', busyness: { level: 9, source: 'crowd_level', detail: 'thrill_data', fetchedOn: TODAY } },
      { park: 'epcot', busyness: { level: 3, source: 'typed', detail: 'typed', fetchedOn: TODAY } },
      { park: 'hollywood_studios', busyness: null },
      { park: 'animal_kingdom', busyness: { level: 7, source: 'crowd_level', detail: 'thrill_data', fetchedOn: TODAY } },
    ])
    // The cell's one figure is still busynessFor for the resort: here the mean of the three parks known.
    expect(cell.busyness).toMatchObject({ level: 6.3, detail: '3 of 4 parks' })
  })

  it('trips lie across their days: a plan before one being worked out, the first and last day marked, across a month edge (D54)', () => {
    const trips = [
      { id: 't1', name: 'Thanksgiving', startDate: '2026-11-25', endDate: '2026-11-29', stage: 'working' as const },
      { id: 't2', name: 'Fall weekend', startDate: '2026-10-30', endDate: '2026-11-01', stage: 'plan' as const },
      { id: 't3', name: 'Long weekend', startDate: '2026-11-27', endDate: '2026-12-02', stage: 'plan' as const },
    ]
    const month = calendarMonth({ month: '2026-11', weather: [], hours: [], busyness: {}, daysOff: [], holidays: [], blackouts: [], today: '2026-10-28', trips })
    const on = (date: string) => month.weeks.flat().find((c) => c?.date === date)!.trips
    // Starts in October: November 1st is its last day, not its first.
    expect(on('2026-11-01')).toEqual([{ id: 't2', name: 'Fall weekend', stage: 'plan', starts: false, ends: true }])
    expect(on('2026-11-02')).toEqual([])
    expect(on('2026-11-25')).toEqual([{ id: 't1', name: 'Thanksgiving', stage: 'working', starts: true, ends: false }])
    expect(on('2026-11-28')).toEqual([
      { id: 't3', name: 'Long weekend', stage: 'plan', starts: false, ends: false },
      { id: 't1', name: 'Thanksgiving', stage: 'working', starts: false, ends: false },
    ])
    expect(on('2026-11-30')).toEqual([{ id: 't3', name: 'Long weekend', stage: 'plan', starts: false, ends: false }])

    const strip = yearStrip({ fromMonth: '2026-11', busyness: {}, blackouts: [], today: '2026-10-28', trips })
    const stripDay = (date: string) => strip.flatMap((m) => m.days).find((d) => d.date === date)!.trip
    expect(stripDay('2026-11-25')).toBe('working')
    // A plan wins the sliver where the two overlap.
    expect(stripDay('2026-11-28')).toBe('plan')
    expect(stripDay('2026-12-02')).toBe('plan')
    expect(stripDay('2026-12-03')).toBeNull()
  })

  it('month arithmetic and the age in words', () => {
    expect(shiftMonth('2026-12', 1)).toBe('2027-01')
    expect(shiftMonth('2026-01', -1)).toBe('2025-12')
    expect(monthBounds('2028-02')).toEqual({ from: '2028-02-01', to: '2028-02-29' })
    expect(dataAge(null, TODAY)).toBe('never fetched')
    expect(dataAge(TODAY, TODAY)).toBe('fetched today')
    expect(dataAge('2026-09-25', TODAY)).toBe('fetched yesterday')
    expect(dataAge('2026-09-01', TODAY)).toBe('fetched 25 days ago')
  })
})

describe("the calendar's prices (D65, proposed)", () => {
  it("puts each day's price on its cell, none on a past day, and names the stay", () => {
    const price = (date: string, cents: number, step: 1 | 2 | 3 | 4 | 5 | null) =>
      ({ date, cents, step, level: 'rates_month', certainty: 'list', asOf: '2026-09-01', stale: false, basis: null }) as const
    const month = calendarMonth({
      month: '2026-10',
      weather: [],
      hours: [],
      busyness: { crowdLevels: [] },
      daysOff: [],
      holidays: [],
      blackouts: [],
      today: '2026-10-03',
      prices: { stay: 'tier:moderate', days: [price('2026-10-02', 335_00, 3), price('2026-10-20', 335_00, 3)], scaleNights: 300 },
    })
    const cell = (date: string) => month.weeks.flat().find((c) => c?.date === date)!
    expect(cell('2026-10-02').price).toBeNull()
    expect(cell('2026-10-20').price).toMatchObject({ cents: 335_00, step: 3 })
    expect(cell('2026-10-21').price).toBeNull()
    expect(month.prices).toEqual({ stay: 'a moderate resort', scaleNights: 300 })
  })
})
