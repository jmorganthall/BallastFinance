import { describe, expect, it } from 'vitest'
import { compareParkDays, hopLegs, parkAdvice, planParkDays, recommendHops, DEFAULT_PARK_PRIORITIES, type ParkDayPlanInput, type ParkHours, type ThemePark, type TripDay, type TripPark, rainChanceBetween, rainRunsFrom, weatherAtPark, weatherBetween, type BlendedWeather, type ParkHourlyWeather } from '@/domain'

const DATE = '2027-01-05'
const day: BlendedWeather = { highF: 78, lowF: 55, precipChance: 60, horizon: 'forecast', fetchedOn: '2026-12-27', source: 'open_meteo' }
const run = (...wet: [hour: number, amount: number][]) => Array.from({ length: 24 }, (_, h) => wet.find(([at]) => at === h)?.[1] ?? 0)
/** Ten runs: six wet at 3 AM, two of those and one more wet at 7 PM. */
const hourly: ParkHourlyWeather = {
  date: DATE,
  fetchedOn: '2026-12-27',
  tempsF: Array.from({ length: 24 }, (_, h) => (h === 21 ? 78 : h === 14 ? 74 : 60)),
  rainRuns: [run([3, 50], [19, 40]), run([3, 50], [19, 40]), run([3, 50]), run([3, 50]), run([3, 50]), run([3, 50]), run([19, 40]), run(), run(), run()],
  chances: null,
}

describe('the weather while a park is open', () => {
  it('leaves out rain before opening and heat after closing, so two parks on one day differ', () => {
    const early = weatherAtPark({ date: DATE, day, hourly: [hourly], hours: { opens: '08:00', closes: '18:00' } })
    const late = weatherAtPark({ date: DATE, day, hourly: [hourly], hours: { opens: '09:00', closes: '22:00' } })
    expect(early).toEqual({ over: 'park_hours', from: '08:00', to: '18:00', highF: 74, precipChance: 0 })
    expect(late).toEqual({ over: 'park_hours', from: '09:00', to: '22:00', highF: 78, precipChance: 30 })
  })

  it('judges a hop on the hours spent at each park', () => {
    const at = (from: string, to: string) => weatherAtPark({ date: DATE, day, hourly: [hourly], hours: { opens: '09:00', closes: '22:00' }, during: { from, to } })?.precipChance
    expect(at('09:00', '15:00')).toBe(0)
    expect(at('15:00', '22:00')).toBe(30)
  })

  it('falls back to the whole day, and says so, without hours, without an hourly row, or on another day’s read', () => {
    const whole = { over: 'day', highF: 78, precipChance: 60 }
    const hours = { opens: '09:00', closes: '18:00' }
    expect(weatherAtPark({ date: DATE, day, hourly: [hourly], hours: null })).toEqual(whole)
    expect(weatherAtPark({ date: DATE, day, hourly: [], hours })).toEqual(whole)
    expect(weatherAtPark({ date: DATE, day, hourly: [{ ...hourly, fetchedOn: '2026-12-26' }], hours })).toEqual(whole)
    expect(weatherAtPark({ date: DATE, day: { ...day, horizon: 'normal', precipChance: null }, hourly: [hourly], hours })).toEqual({ over: 'day', highF: 78, precipChance: null })
    expect(weatherAtPark({ date: DATE, day: null, hourly: [hourly], hours })).toBeNull()
  })

  it('adds up drizzle across the hours, says nothing on too few runs, and never tops the whole day', () => {
    const drizzle = Array.from({ length: 10 }, () => run([10, 12], [11, 12], [12, 12]))
    expect(rainChanceBetween(drizzle, 10, 12)).toBe(0)
    expect(rainChanceBetween(drizzle, 10, 13)).toBe(100)
    expect(rainChanceBetween(drizzle.slice(1), 0, 24)).toBeNull()
    const whole = rainChanceBetween(hourly.rainRuns, 0, 24)!
    for (let from = 0; from < 24; from++) for (let to = from + 1; to <= 24; to++) expect(rainChanceBetween(hourly.rainRuns, from, to)!).toBeLessThanOrEqual(whole)
  })

  it('reads a half-hour open or close as the whole hour, and a close past midnight to the end of the day', () => {
    expect(weatherBetween(hourly, '08:30', '18:30')).toEqual({ highF: 74, precipChance: 0 })
    expect(weatherBetween(hourly, '09:00', '19:30')!.precipChance).toBe(30)
    expect(weatherBetween(hourly, '09:00', '01:00')).toEqual({ highF: 78, precipChance: 30 })
  })

  it('cuts the kept runs back into a day each', () => {
    expect(rainRunsFrom(hourly.rainRuns.flat())).toEqual(hourly.rainRuns)
    expect(rainRunsFrom([])).toEqual([])
  })
})

describe('the hours spent at each park on a hop day', () => {
  it('shares the day out evenly, inside each park\u2019s own hours', () => {
    expect(hopLegs([{ opens: '08:00', closes: '18:00' }, { opens: '10:00', closes: '21:00' }])).toEqual([{ from: '08:00', to: '14:30' }, { from: '14:30', to: '21:00' }])
    expect(hopLegs([{ opens: '08:00', closes: '12:00' }, { opens: '10:00', closes: '22:00' }])[0]).toEqual({ from: '08:00', to: '12:00' })
    expect(hopLegs([{ opens: '08:00', closes: '18:00' }, null])).toEqual([undefined, undefined])
  })
})

describe('the park advice, by each park\u2019s hours', () => {
  const PARKS: ThemePark[] = ['magic_kingdom', 'epcot', 'hollywood_studios', 'animal_kingdom']
  const tripDay = (n: number, park: TripPark, plan: Partial<TripDay['plan']> = {}): TripDay => ({ id: `d${n}`, tripId: 't', date: `2027-01-0${n}`, park, plan: { notes: '', ropeDrop: false, parkChosen: false, ...plan }, sort: n })
  const open = (date: string, park: ThemePark, opens: string, closes: string): ParkHours => ({ destination: 'wdw', park, date, opens, closes, earlyEntry: null, extendedEvening: null, source: 'typed', fetchedOn: '2026-12-27' })
  /** Every run is wet at 7 PM only; Animal Kingdom has closed by then, the rest have not. */
  const evening = { ...hourly, rainRuns: Array.from({ length: 10 }, () => run([19, 50])) }
  const facts = (days: TripDay[], over: Partial<ParkDayPlanInput> = {}): ParkDayPlanInput => ({
    days,
    today: '2026-12-27',
    busyness: { crowdLevels: PARKS.map((park) => ({ destination: 'wdw', date: DATE, park, level: 4, source: 'typed', fetchedOn: '2026-12-27' })) },
    weather: [{ destination: 'wdw', date: DATE, ...day, precipChance: 100 }],
    hourly: [evening],
    hours: PARKS.map((park) => (park === 'animal_kingdom' ? open(DATE, park, '08:00', '18:00') : open(DATE, park, '09:00', '20:00'))),
    ...over,
  })

  it('sends an evening storm\u2019s day to the park that closes first, where the whole day would have sent it indoors', () => {
    const days = [tripDay(5, 'rest')]
    expect(planParkDays(facts(days)).assignments[0]).toMatchObject({ park: 'animal_kingdom', reasons: ['quietest that day (4)'] })
    const whole = planParkDays(facts(days, { hourly: [] })).assignments[0]!
    expect(['epcot', 'hollywood_studios']).toContain(whole.park)
    expect(whole.reasons.join()).toContain('100% rain, mostly under cover')
  })

  it('says which hours each park\u2019s weather covers, a hop day\u2019s share included', () => {
    const [plain] = compareParkDays(facts([tripDay(5, 'rest')]))
    expect(plain!.parks.map((p) => p.weather?.precipChance)).toEqual([100, 100, 100, 0])
    const [hop] = compareParkDays(facts([tripDay(5, 'epcot', { parkChosen: true, alsoParks: ['magic_kingdom'] })]))
    expect(hop!.parks.find((p) => p.park === 'epcot')!.weather).toMatchObject({ from: '09:00', to: '14:30', precipChance: 0 })
    expect(hop!.parks.find((p) => p.park === 'magic_kingdom')!.weather).toMatchObject({ from: '14:30', to: '20:00', precipChance: 100 })
    expect(compareParkDays(facts([tripDay(5, 'rest')], { hourly: [] }))[0]!.parks[0]!.weather).toEqual({ over: 'day', highF: 78, precipChance: 100 })
  })

  it('counts rain at the second park of a hop over the hours there, and says so', () => {
    const late = facts([tripDay(5, 'animal_kingdom', { parkChosen: true })], { hours: PARKS.map((park) => open(DATE, park, park === 'animal_kingdom' ? '08:00' : '09:00', park === 'animal_kingdom' ? '18:00' : '21:00')) })
    const hop = parkAdvice(late, planParkDays(late), compareParkDays(late), { who: 'everyone', names: [], said: true }).days.d5!.hop!
    expect(hop.why).toMatch(/rain is 100% from 2:30 pm to 9 pm and it has more under cover/)
    expect(['epcot', 'hollywood_studios']).toContain(hop.park)
    expect(recommendHops({ days: [], visited: new Set(), priorities: DEFAULT_PARK_PRIORITIES }).size).toBe(0)
  })

  it('moves a picked park to a day only when it is dry while that park is open', () => {
    const other = '2027-01-06'
    const levels = [...PARKS.map((park) => ({ destination: 'wdw' as const, date: DATE, park, level: 2, source: 'typed', fetchedOn: '2026-12-27' })), ...PARKS.map((park) => ({ destination: 'wdw' as const, date: other, park, level: 8, source: 'typed', fetchedOn: '2026-12-27' }))]
    const better = (picked: ThemePark) => {
      const base = facts([tripDay(5, 'rest'), tripDay(6, picked, { parkChosen: true })], { parkDays: 1, busyness: { crowdLevels: levels } })
      return parkAdvice(base, planParkDays(base), compareParkDays(base), { who: 'nobody', names: [], said: true }).days.d5!.better?.park ?? null
    }
    expect(better('animal_kingdom')).toBe('animal_kingdom')
    expect(better('magic_kingdom')).toBeNull()
  })
})
