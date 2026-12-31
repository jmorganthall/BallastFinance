/**
 * Settling the parks before Lightning Lane booking opens: how much each park
 * matters, a booked Lightning Lane holding its day, what every other park
 * would cost, when booking opens, and what the plan says it is missing.
 */

import { describe, expect, it } from 'vitest'
import { addDays } from '../dates'
import type { ParkHours, ParkWeather } from '../park-data'
import { compareParkDays, DEFAULT_PARK_PRIORITIES, lanedParks, lockedPark, parksWithLanes, parkPrioritiesFrom, parkPrioritiesFromFields, planParkDays, worseWords, type ParkDayPlanInput, type ThemePark } from '../park-day-plan'
import { dataAlarm, mustDoSentence, planGaps, settleStatus } from '../park-settle'
import type { VariantChoices } from '../trip'
import { bookingTimeline, lightningLaneWindow, SETTLE_PARKS_KEY, taskHref, type CrowdLevel, type TripDay, type TripPark, type TripReservation } from '../trip-plan'

const TODAY = '2027-05-01'
const PARKS: ThemePark[] = ['magic_kingdom', 'epcot', 'hollywood_studios', 'animal_kingdom']
const D = ['2027-06-14', '2027-06-15', '2027-06-16', '2027-06-17', '2027-06-18', '2027-06-19'] as const

const day = (date: string, park: TripPark = 'rest', parkChosen = false): TripDay => ({ id: `day-${date}`, tripId: 't', date, park, plan: { notes: '', ropeDrop: false, parkChosen }, sort: 0 })
const lane = (date: string, park: TripPark | null, over: Partial<TripReservation> = {}): TripReservation => ({
  id: `ll-${date}-${park}`, tripId: 't', date, time: null, kind: 'lightning_lane', name: 'Multi Pass', park, confirmation: null, party: 3, perPersonCents: null, lineId: null, note: null, ...over,
})
/** Every park a 5 but where `over` says otherwise, as [day index, park, level]. */
const levels = (over: [number, ThemePark, number][] = [], fetchedOn = TODAY): CrowdLevel[] =>
  D.flatMap((date, i) => PARKS.map((park) => ({ destination: 'wdw' as const, date, park, level: over.find(([d, p]) => d === i && p === park)?.[2] ?? 5, source: 'thrill_data', fetchedOn })))
const hours = (date: string, park: TripPark, opens = '09:00', closes = '20:00', fetchedOn = TODAY): ParkHours => ({ destination: 'wdw', park, date, opens, closes, earlyEntry: null, extendedEvening: null, source: 'themeparks_wiki', fetchedOn })
const plan = (n: number, over: Partial<ParkDayPlanInput> = {}): ParkDayPlanInput => ({ days: D.slice(0, n).map((d) => day(d)), busyness: { crowdLevels: levels() }, weather: [], hours: [], today: TODAY, ...over })
const parksOf = (input: ParkDayPlanInput) => planParkDays(input).assignments.map((a) => a.park)
const choices = (over: Partial<VariantChoices> = {}): VariantChoices => ({ travel: 'drive', lodging: 'disney_resort', lightningLane: 'multi_pass', dining: 'out_of_pocket', parkDays: 4, ...over })

describe('how much each park matters', () => {
  const said = (over: Partial<typeof DEFAULT_PARK_PRIORITIES>) => ({ ...DEFAULT_PARK_PRIORITIES, ...over })

  it('a must do gets a day when there are too few, however busy it is', () => {
    const crowds = { crowdLevels: levels([[0, 'magic_kingdom', 10], [1, 'magic_kingdom', 9]]) }
    expect(parksOf(plan(2, { busyness: crowds }))).not.toContain('magic_kingdom')
    // Must do says whether; the crowds still say which day.
    expect(parksOf(plan(2, { busyness: crowds, priorities: said({ magic_kingdom: 'must_do' }) }))[1]).toBe('magic_kingdom')
  })

  it('the second day goes to a must do, after every park has had one', () => {
    const crowds = { crowdLevels: levels([[4, 'hollywood_studios', 10], [4, 'epcot', 1]]) }
    const parks = parksOf(plan(5, { busyness: crowds, priorities: said({ hollywood_studios: 'must_do' }) }))
    expect(new Set(parks.slice(0, 4)).size).toBe(4)
    expect(parks[4]).toBe('hollywood_studios')
  })

  it('a skipped park is never planned, and a day with only it open says so', () => {
    const priorities = said({ animal_kingdom: 'skip' })
    expect(parksOf(plan(6, { priorities, busyness: { crowdLevels: levels(D.map((_, i) => [i, 'animal_kingdom', 1])) } }))).not.toContain('animal_kingdom')
    const only = PARKS.filter((p) => p !== 'animal_kingdom').map((p) => hours(D[0], p, '00:00', '00:00'))
    expect(planParkDays(plan(1, { priorities, hours: only })).unplanned).toMatchObject([{ date: D[0], reason: 'every park you want is closed that day' }])
  })

  it('reads a form and stored rows, and wants at least one park left', () => {
    expect(parkPrioritiesFromFields((p) => (p === 'epcot' ? 'must_do' : 'would_like'))).toEqual(said({ epcot: 'must_do' }))
    expect(() => parkPrioritiesFromFields(() => 'skip')).toThrow('at least one park')
    expect(() => parkPrioritiesFromFields(() => '')).toThrow('must do')
    expect(parkPrioritiesFrom([{ park: 'epcot', priority: 'skip' }])).toEqual(said({ epcot: 'skip' }))
  })
})

describe('a booked Lightning Lane holds its day', () => {
  it('at its park, whoever set the day, and is planned around', () => {
    const reservations = [lane(D[1], 'epcot')]
    const p = planParkDays(plan(4, { reservations, busyness: { crowdLevels: levels([[0, 'epcot', 1]]) } }))
    expect(p.locked).toEqual([{ dayId: `day-${D[1]}`, date: D[1], park: 'epcot' }])
    expect(p.assignments.map((a) => a.date)).toEqual([D[0], D[2], D[3]])
    expect(p.assignments.map((a) => a.park)).not.toContain('epcot')
    expect(p.summary).toContain('1 day is held by a Lightning Lane')
  })

  it("two parks in a day keep the day's own; no park named, another kind or another day holds nothing", () => {
    const hop = [lane(D[0], 'epcot', { time: '10:00' }), lane(D[0], 'magic_kingdom', { time: '18:00' })]
    expect(lockedPark(day(D[0], 'magic_kingdom'), hop)).toBe('magic_kingdom')
    expect(lockedPark(day(D[0]), [...hop].reverse())).toBe('epcot')
    expect(lockedPark(day(D[0]), [lane(D[0], null), lane(D[1], 'epcot'), lane(D[0], 'epcot', { kind: 'dining' })])).toBeNull()
    // Every park with one is on the day; a pick stays only when kept, and a park the booking left goes.
    expect(lanedParks(D[0], [...hop, lane(D[0], 'epcot')]).sort()).toEqual(['epcot', 'magic_kingdom'])
    const studios = day(D[0], 'hollywood_studios')
    expect(parksWithLanes(studios, ['hollywood_studios'], false)).toBeNull()
    expect(parksWithLanes(studios, ['epcot', 'magic_kingdom'], false)).toEqual(['epcot', 'magic_kingdom'])
    expect(parksWithLanes(studios, ['epcot'], true)).toEqual(['hollywood_studios', 'epcot'])
    expect(parksWithLanes(studios, ['epcot'], true, 'hollywood_studios')).toEqual(['epcot'])
    expect(parksWithLanes(day(D[0]), ['epcot'], true)).toEqual(['epcot'])
  })
})

describe('every park, every day', () => {
  it("prices each other park as the whole trip's best around it, never below the plan", () => {
    const input = plan(4, { busyness: { crowdLevels: levels([[0, 'epcot', 1], [1, 'epcot', 2], [2, 'animal_kingdom', 3]]) } })
    const rows = compareParkDays(input)
    expect(rows.map((r) => r.park)).toEqual(parksOf(input))
    const verdicts = rows.flatMap((r) => r.parks.map((p) => p.versus))
    expect(verdicts.filter((v) => v?.kind === 'plan')).toHaveLength(4)
    for (const v of verdicts) if (v?.kind === 'other') expect(v.worseBy).toBeGreaterThanOrEqual(0)
    // EPCOT on the 15th (2) instead of the 14th (1): one level worse, and the 14th moves.
    expect(rows[1]!.parks.find((p) => p.park === 'epcot')!.versus).toMatchObject({ kind: 'other', worseBy: 1, losesMustDo: [], moves: [{ date: D[0] }] })
  })

  it('says when a park would push a must do out, come round again too soon, is skipped or is closed', () => {
    const lost = compareParkDays(plan(1, { priorities: { ...DEFAULT_PARK_PRIORITIES, magic_kingdom: 'must_do', animal_kingdom: 'skip' }, hours: [hours(D[0], 'epcot', '00:00', '00:00')] }))[0]!
    const of = (park: ThemePark) => lost.parks.find((p) => p.park === park)!
    expect(of('hollywood_studios').versus).toMatchObject({ kind: 'other', losesMustDo: ['magic_kingdom'] })
    expect(of('animal_kingdom').versus).toEqual({ kind: 'skipped' })
    expect(of('epcot')).toMatchObject({ open: false, versus: { kind: 'closed' } })
    const again = compareParkDays(plan(2, { days: [day(D[0], 'epcot', true), day(D[1])] }))
    expect(again[0]).toMatchObject({ state: 'yours', park: 'epcot' })
    expect(again[0]!.parks.every((p) => p.versus === null)).toBe(true)
    expect(again[1]!.parks.find((p) => p.park === 'epcot')!.versus).toEqual({ kind: 'repeat' })
  })

  it('a fortnight compares quickly', () => {
    const dates = Array.from({ length: 14 }, (_, i) => addDays('2027-06-14', i))
    const crowdLevels = dates.flatMap((date, i) => PARKS.map((park, k) => ({ destination: 'wdw' as const, date, park, level: 1 + ((i * 3 + k * 2) % 9), source: 'typed', fetchedOn: TODAY })))
    const started = Date.now()
    expect(compareParkDays({ days: dates.map((d) => day(d)), busyness: { crowdLevels }, weather: [], hours: [], today: TODAY })).toHaveLength(14)
    expect(Date.now() - started).toBeLessThan(2000)
  })

  it('says how much worse in words', () => {
    expect([0, 1, 2, 4].map(worseWords)).toEqual(['just as good', 'a little worse', 'worse', 'much worse'])
  })
})

describe('when booking opens', () => {
  const trip = { startDate: '2027-06-12', endDate: '2027-06-18' }
  const days = [day('2027-06-12', 'travel'), day('2027-06-13', 'rest', true), day('2027-06-14'), day('2027-06-15', 'epcot')]

  it('7 days before check-in at a Disney resort or on rented DVC points; 3 before the first park day otherwise', () => {
    expect(lightningLaneWindow(trip, choices(), days)).toMatchObject({ opensOn: '2027-06-05', countedFrom: 'check_in' })
    expect(lightningLaneWindow(trip, choices({ lodging: 'dvc_rental' }), days)).toMatchObject({ opensOn: '2027-06-05', daysBefore: 7 })
    expect(lightningLaneWindow(trip, choices({ lodging: 'rental' }), days)).toMatchObject({ opensOn: '2027-06-11', daysBefore: 3, countedFrom: 'first_park_day' })
    expect(lightningLaneWindow(trip, choices({ lightningLane: 'none' }), days)).toBeNull()
    expect(lightningLaneWindow(trip, null, days)).toBeNull()
  })

  it('asks for the parks three days before, only while a day needs one and a pass is planned', () => {
    const ask = (d: TripDay[], over: Partial<VariantChoices> = {}, today = TODAY) => bookingTimeline(trip, { choices: choices(over) }, today, d).find((t) => t.key === SETTLE_PARKS_KEY)
    expect(ask(days)).toMatchObject({ dueOn: '2027-06-02', kind: 'do' })
    expect(ask(days.filter((d) => d.date !== '2027-06-14'))).toBeUndefined()
    expect(ask(days, { lightningLane: 'none' })).toBeUndefined()
    expect(ask(days, {}, '2027-07-01')).toBeUndefined()
    expect(taskHref({ key: SETTLE_PARKS_KEY, tripId: 't' })).toBe('/trips/t/parks')
    expect(taskHref({ key: 'dining', tripId: 't' })).toBe('/trips/t/dining')
    expect(taskHref({ key: 'tickets', tripId: 't' })).toBe('/trips/t#to-do')
  })
})

describe('where the trip stands', () => {
  const window = { opensOn: '2027-06-05', daysBefore: 7, countedFrom: 'check_in' as const, pass: 'multi_pass' as const }
  const status = (days: TripDay[], over: Partial<Parameters<typeof settleStatus>[0]> = {}) => settleStatus({ days, reservations: [], priorities: DEFAULT_PARK_PRIORITIES, window, today: TODAY, ...over })

  it('counts the days still needing a park; a Lightning Lane settles its day', () => {
    const days = [day(D[0]), day(D[1], 'epcot'), day(D[2]), day(D[3], 'rest', true), day(D[4], 'travel')]
    expect(status(days)).toMatchObject({ parkDays: 3, needPark: [D[0], D[2]], settled: false, bookingOpen: false, headline: '2 of 3 park days still need a park' })
    expect(status(days, { reservations: [lane(D[0], 'magic_kingdom')] })).toMatchObject({ needPark: [D[2]], booked: 1, headline: '1 of 3 park days still needs a park' })
    expect(status([day(D[0]), day(D[1])]).headline).toBe('All 2 park days need a park')
    expect(status([day(D[0], 'epcot')])).toMatchObject({ settled: true, headline: 'Every park day has a park' })
    expect(status([day(D[0], 'travel')])).toMatchObject({ settled: false, headline: 'No park days still to come' })
  })

  it('says when booking opens, that it has, or that there is none', () => {
    const days = [day(D[0], 'epcot')]
    expect(status(days).bookingLine).toBe('Lightning Lane Multi Pass booking opens in 5 weeks, on Jun 5 at 7 AM Eastern.')
    expect(status(days, { today: '2027-06-05' })).toMatchObject({ bookingOpen: true, bookingLine: 'Lightning Lane Multi Pass booking opens today at 7 AM Eastern.' })
    expect(status(days, { today: '2027-06-07', reservations: [lane(D[0], 'epcot')] }).bookingLine).toBe('Lightning Lane Multi Pass booking has been open since Jun 5. 1 of 1 park day booked.')
    expect(status(days, { window: null })).toMatchObject({ bookingOpen: null })
  })

  it('names a must do with no day once every day has a park', () => {
    const priorities = { ...DEFAULT_PARK_PRIORITIES, magic_kingdom: 'must_do' as const, epcot: 'must_do' as const }
    expect(status([day(D[0], 'epcot')], { priorities }).mustDoWithoutADay).toEqual(['magic_kingdom'])
    expect(status([day(D[0], 'epcot'), day(D[1])], { priorities }).mustDoWithoutADay).toEqual([])
    expect(mustDoSentence(['magic_kingdom', 'epcot'])).toBe('Magic Kingdom and EPCOT are must dos with no day yet.')
  })
})

describe('what the plan is missing', () => {
  const sky = (date: string, horizon: ParkWeather['horizon'], fetchedOn: string): ParkWeather => ({ destination: 'wdw', date, highF: 88, lowF: 72, precipChance: 20, horizon, source: 'open_meteo', fetchedOn })
  const allHours = (fetchedOn = TODAY) => D.slice(0, 2).flatMap((d) => PARKS.map((p) => hours(d, p, '09:00', '20:00', fetchedOn)))

  it('nothing when all is there and fresh; typical weather for a far-off date is no gap', () => {
    expect(planGaps(plan(2, { weather: D.slice(0, 2).map((d) => sky(d, 'normal', '2027-01-01')), hours: allHours() }))).toEqual([])
  })

  it('says each thing that is not there', () => {
    const gaps = planGaps(plan(2, { busyness: { crowdLevels: levels().filter((l) => l.date === D[0] && l.park === 'epcot') } }))
    expect(gaps).toEqual([
      'No crowd levels park by park for 1 of your 2 park days, so the plan cannot tell a quiet park from a busy one there.',
      'Some parks have no crowd level on 1 of your 2 park days; the plan takes those as middling.',
      'No weather for any of your park days, so rain and heat do not count there.',
      'No park hours yet for any of your park days, so opening and closing times do not count there.',
    ])
  })

  it('says a nightly feed has stopped, until it is old enough for the warning at the top', () => {
    const at = (read: string) => planGaps(plan(2, { today: '2027-06-10', weather: D.slice(0, 2).map((d) => sky(d, 'forecast', read)), hours: allHours(read) }))
    expect(at('2027-06-05')).toEqual(['The forecast is old (fetched 5 days ago).', 'Some park hours are old (fetched 5 days ago).'])
    expect(at('2027-06-02')).toEqual([])
    expect(planGaps(plan(2, { today: '2027-06-10', weather: [sky(D[0], 'forecast', '2027-06-10'), sky(D[1], 'normal', '2027-06-10')], hours: allHours('2027-06-10') }))).toEqual(['No forecast has arrived for 1 of your 2 park days, though one should reach that far by now.'])
  })

  describe('the warning at the top', () => {
    const today = '2027-06-10'
    const alarm = (read: string, over: Partial<ParkDayPlanInput> = {}, toUniversal = false) =>
      dataAlarm(plan(2, { today, weather: D.slice(0, 2).map((d) => sky(d, 'forecast', read)), hours: allHours(read), busyness: { crowdLevels: levels([], read) }, ...over }), toUniversal)

    it('is large past 7 days and loud past 30, and not on the day itself', () => {
      expect(alarm('2027-06-03')).toBeNull()
      expect(alarm('2027-06-02')).toMatchObject({ level: 'large', headline: 'Some of the data on this page is over a week old' })
      expect(alarm('2027-06-02')!.lines[0]).toEqual({ feed: 'Weather', loud: false, words: '8 days old, last read Jun 2' })
      expect(alarm('2027-05-11')!.level).toBe('large')
      expect(alarm('2027-05-10')!.level).toBe('loud')
    })

    it('one very old feed is loud and comes first', () => {
      const got = alarm('2027-06-02', { busyness: { crowdLevels: levels([], '2027-05-01') } })!
      expect(got.level).toBe('loud')
      expect(got.lines.map((l) => [l.feed, l.loud])).toEqual([['Crowd forecast', true], ['Weather', false], ['Park hours', false]])
    })

    it('data that should be here and never came is loud, typical weather and last year standing in or not', () => {
      expect(alarm(today, { hours: [] })).toMatchObject({ level: 'loud', lines: [{ feed: 'Park hours', words: 'never arrived for any day still to come' }] })
      expect(alarm(today, { weather: [sky(D[0], 'forecast', today), sky(D[1], 'normal', today)] })!.lines).toEqual([{ feed: 'Weather', loud: true, words: 'never arrived for 1 of 2 days still to come' }])
      expect(alarm(today, { busyness: { crowdLevels: [] } })!.lines[0]!.feed).toBe('Crowd forecast')
    })

    it('says nothing about a trip further off than the feeds reach, or what a person typed', () => {
      const edge = '2027-05-31'
      expect(alarm(edge, { today: edge, weather: D.slice(0, 2).map((d) => sky(d, 'subseasonal', edge)) })).toBeNull()
      expect(alarm(TODAY, { today: TODAY, weather: [], hours: [], busyness: { crowdLevels: [] } })).toBeNull()
      expect(alarm(today, { busyness: { crowdLevels: levels([], '2027-01-01').map((l) => ({ ...l, source: 'typed' })) } })).toBeNull()
    })

    it("counts Universal's parks only on a trip that goes there", () => {
      const old = [...allHours(today), hours(D[0], 'epic_universe', '09:00', '20:00', '2027-05-01')]
      expect(alarm(today, { hours: old })).toBeNull()
      expect(alarm(today, { hours: old }, true)!.level).toBe('loud')
    })
  })
})
