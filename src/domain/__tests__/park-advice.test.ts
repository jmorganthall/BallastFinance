/** What Ballast would do on its own, its advice around the picks, and Park Hopper. */

import { describe, expect, it } from 'vitest'
import { inParkChoice } from '../in-park'
import { checkHops, dayWithBoth, dayWithPick, hopsWithoutHopper, parkAdvice, mayAddParks, recommendHops, tripHopper, type TripHopper } from '../park-advice'
import { compareParkDays, DEFAULT_PARK_PRIORITIES, planParkDays, type ParkDayPlanInput, type ThemePark } from '../park-day-plan'
import { dayParks, type CrowdLevel, type TripDay, type TripPark, type TripReservation } from '../trip-plan'

const TODAY = '2026-12-27'
const PARKS: ThemePark[] = ['magic_kingdom', 'epcot', 'hollywood_studios', 'animal_kingdom']
const day = (n: number, park: TripPark = 'rest', plan: Partial<TripDay['plan']> = {}): TripDay => ({ id: `d${n}`, tripId: 't', date: `2027-02-0${n}`, park, plan: { notes: '', ropeDrop: false, parkChosen: false, ...plan }, sort: n })
const mine = (n: number, park: TripPark, alsoParks: TripPark[] = []) => day(n, park, { parkChosen: true, ...(alsoParks.length ? { alsoParks } : {}) })
const DAYS = [day(1, 'travel'), day(2), day(3), day(4), day(5), day(6, 'travel')]
// Each day is quietest at one park: Magic Kingdom on the 2nd, EPCOT on the 3rd, and so on.
const crowdLevels = [2, 3, 4, 5].flatMap((n) => PARKS.map((park, i): CrowdLevel => ({ destination: 'wdw', date: `2027-02-0${n}`, park, level: i === n - 2 ? 2 : 6, source: 'typed', fetchedOn: TODAY })))
const input = (days: TripDay[], over: Partial<ParkDayPlanInput> = {}): ParkDayPlanInput => ({ days, busyness: { crowdLevels }, weather: [], hours: [], today: TODAY, ...over })
const EVERYONE: TripHopper = { who: 'everyone', names: [], said: false }
const NOBODY: TripHopper = { who: 'nobody', names: [], said: true }
const adviceFor = (over: ParkDayPlanInput, hopper = NOBODY) => parkAdvice(over, planParkDays(over), compareParkDays(over), hopper)
const swap = (...days: TripDay[]) => DAYS.map((d) => days.find((x) => x.id === d.id) ?? d)

describe('on my own', () => {
  const plain = adviceFor(input(DAYS)).onMyOwn.map((a) => a.park)

  it('is the plan with nothing picked, and stays put whatever is picked, booked or handed to a travel day', () => {
    expect(plain).toEqual(PARKS)
    const lane: TripReservation = { id: 'r', tripId: 't', date: '2027-02-03', time: null, kind: 'lightning_lane', name: 'Multi Pass', park: 'animal_kingdom', confirmation: null, party: 2, perPersonCents: null, lineId: null, note: null }
    for (const over of [input(swap(mine(2, 'epcot'), mine(4, 'disney_springs'))), input(swap(mine(1, 'magic_kingdom'))), input(swap(mine(2, 'epcot', ['magic_kingdom']))), input(DAYS, { reservations: [lane] })]) expect(adviceFor(over).onMyOwn.map((a) => a.park)).toEqual(plain)
    expect(adviceFor(input(swap(mine(2, 'epcot')), { today: '2027-02-04' })).onMyOwn.map((a) => a.park)).toEqual(plain)
  })

  it('says beside each day what the person picked', () => {
    const got = adviceFor(input(swap(mine(2, 'epcot'), mine(5, 'animal_kingdom'))))
    expect(got.onMyOwn.map((a) => [a.yours, a.sign])).toEqual([['EPCOT', 'consider'], [null, null], [null, null], ['Animal Kingdom', 'same']])
    expect(got.picked).toBe(2)
    // A hop besides still agrees; a locked day is never nudged, nor one already gone.
    const signs = (day: TripDay, today?: string) => adviceFor(input(swap(day), today ? { today } : {})).onMyOwn.map((a) => a.sign)
    expect(signs(mine(5, 'epcot', ['animal_kingdom']))[3]).toBe('same')
    const other = mine(2, 'epcot')
    expect(signs({ ...other, plan: { ...other.plan, locked: true } })[0]).toBeNull()
    expect(signs(other, '2027-02-04')[0]).toBeNull()
  })
})

describe('around the picks', () => {
  it('says nothing more while it agrees, and why once a pick changes it', () => {
    const none = adviceFor(input(DAYS))
    expect(none.picked).toBe(0)
    expect(Object.values(none.days).every((d) => d.differs === null)).toBe(true)
    // EPCOT on the 2nd takes it off the 3rd, and leaves Magic Kingdom to go somewhere.
    const got = adviceFor(input(swap(mine(2, 'epcot'))))
    expect(got.days.d3!.differs).toBe("On my own I'd have said EPCOT, but you have that on Tue Feb 2.")
    expect(got.days.d5!.differs).toBeNull()
  })

  it('with Park Hopper, a day goes on to a park with no day of its own, a must do first, and never without it', () => {
    const picked = input([day(1, 'travel'), mine(2, 'magic_kingdom'), mine(3, 'epcot'), day(4, 'travel')])
    expect(adviceFor(picked).days.d2!.hop).toBeNull()
    expect(adviceFor(picked, EVERYONE).days.d2!.hop).toMatchObject({ park: 'hollywood_studios' })
    const must = { ...picked, priorities: { magic_kingdom: 'would_like', epcot: 'would_like', hollywood_studios: 'would_like', animal_kingdom: 'must_do', universal_studios: 'would_like', islands_of_adventure: 'would_like', epic_universe: 'would_like' } as const }
    expect(adviceFor(must, EVERYONE).days.d2!.hop?.park).toBe('animal_kingdom')
    // Every park has a day already, and nothing is quieter: stay put, and say so.
    expect(adviceFor(input(swap(mine(2, 'magic_kingdom'))), EVERYONE).days.d2!.hop).toMatchObject({ park: null })
    // A second park already there: nothing to add.
    expect(adviceFor(input(swap(mine(2, 'magic_kingdom', ['epcot']))), EVERYONE).days.d2!.hop).toBeNull()
  })

  it('with too few days, must dos keep the days and the parks they would like come by a hop, each once, in both kinds of advice', () => {
    const like = { magic_kingdom: 'must_do', epcot: 'would_like', hollywood_studios: 'must_do', animal_kingdom: 'would_like', universal_studios: 'would_like', islands_of_adventure: 'would_like', epic_universe: 'would_like' } as const
    const short = input([day(1, 'travel'), day(2), day(3), day(4, 'travel')], { priorities: like })
    const got = adviceFor(short, EVERYONE)
    expect(got.onMyOwn.map((a) => a.park).sort()).toEqual(['hollywood_studios', 'magic_kingdom'])
    expect(got.onMyOwn.map((a) => a.hop?.park).sort()).toEqual(['animal_kingdom', 'epcot'])
    // EPCOT is quietest on the 3rd, so that is the day it is hopped to.
    expect(got.days.d3!.hop).toMatchObject({ park: 'epcot', why: expect.stringContaining("you'd like it and it has no day of its own") })
    expect(got.days.d2!.hop?.park).toBe('animal_kingdom')
    // Skipped, it is never said; without Park Hopper nothing is.
    expect(adviceFor({ ...short, priorities: { ...like, epcot: 'skip', animal_kingdom: 'skip' } }, EVERYONE).onMyOwn.every((a) => a.hop?.park !== 'epcot' && a.hop?.park !== 'animal_kingdom')).toBe(true)
    expect(adviceFor(short).onMyOwn.every((a) => a.hop === null)).toBe(true)
  })

  it('hops for the evening, saying when it is busier, or for quiet, and starts elsewhere when that is what the hours say', () => {
    const at = (park: ThemePark, busyness: number | null, closes: string | null, opens = '09:00') => ({ park, busyness, source: null, hours: closes ? { destination: 'wdw' as const, date: '2027-02-02', park, opens, closes, earlyEntry: null, extendedEvening: null, source: 'typed', fetchedOn: TODAY } : null, open: true, weather: null, versus: null })
    const ask = (...parks: ReturnType<typeof at>[]) => recommendHops({ days: [{ dayId: 'x', date: '2027-02-02', from: 'animal_kingdom', parks }], visited: new Set(PARKS), priorities: DEFAULT_PARK_PRIORITIES }).get('x')
    expect(ask(at('animal_kingdom', 5, '18:00'), at('magic_kingdom', 5, '22:00'))).toEqual({ park: 'magic_kingdom', when: 'then', answer: "I'd go on to Magic Kingdom", why: "it's open till 10 pm, after Animal Kingdom closes at 6 pm" })
    expect(ask(at('animal_kingdom', 7, '18:00'), at('epcot', 3, '18:00'))?.why).toBe("it's quieter, at 3 against 7")
    expect(ask(at('animal_kingdom', 4, '19:00'), at('magic_kingdom', 8, '23:00'))).toMatchObject({ park: 'magic_kingdom', why: "it's open till 11 pm, after Animal Kingdom closes at 7 pm, though it's busier that day, at 8 against 4" })
    expect(ask(at('animal_kingdom', 5, '20:00'), at('magic_kingdom', 4, '20:30'))).toMatchObject({ park: null, answer: "I'd stay put" })
    // Quieter but closes first: start there.
    expect(ask(at('animal_kingdom', 6, '22:00'), at('epcot', 4, '19:00'))).toEqual({ park: 'epcot', when: 'first', answer: "I'd start at EPCOT, then go on to Animal Kingdom", why: "it's quieter, at 4 against 6, and Animal Kingdom stays open till 10 pm" })
    expect(ask(at('animal_kingdom', null, null), at('magic_kingdom', null, null))).toMatchObject({ park: null, answer: "It's too soon to say" })
    // Josh's Jan 7, 2027: EPCOT picked, Animal Kingdom quieter and open two hours before it.
    const jan7 = [at('magic_kingdom', 5, '22:00'), at('epcot', 4, '21:00', '10:00'), at('hollywood_studios', 4, '21:00'), at('animal_kingdom', 2, '18:00', '08:00')]
    const hop = (held: boolean) => recommendHops({ days: [{ dayId: 'x', date: '2027-02-02', from: 'epcot', parks: jan7, held }], visited: new Set(PARKS), priorities: DEFAULT_PARK_PRIORITIES }).get('x')
    expect(hop(false)).toEqual({ park: 'animal_kingdom', when: 'first', answer: "I'd start at Animal Kingdom, then go on to EPCOT", why: "it opens at 8 am, before EPCOT does at 10 am, it's quieter, at 2 against 4, and EPCOT stays open till 9 pm" })
    expect(hop(true)?.why).toMatch(/if your Lightning Lane times leave the morning free$/)
    // A rest day or a Universal day has nowhere to hop from.
    expect(recommendHops({ days: [{ dayId: 'x', date: '2027-02-02', from: 'rest', parks: [at('epcot', 1, null)] }], visited: new Set(), priorities: DEFAULT_PARK_PRIORITIES }).size).toBe(0)
  })
})

describe('a day left without a park', () => {
  const at = (n: number, levels: number[], source = 'parky') => PARKS.map((park, i): CrowdLevel => ({ destination: 'wdw', date: `2027-02-0${n}`, park, level: levels[i]!, source, fetchedOn: TODAY }))
  // Josh's own days: Jan 2, 3 and 5, 2027, with the quiet one left over.
  const levels = [...at(2, [9, 9, 8, 9]), ...at(3, [9, 8, 5, 9]), ...at(4, [5, 4, 2, 3])]
  const days = [day(1, 'travel'), mine(2, 'hollywood_studios'), mine(3, 'magic_kingdom'), day(4), day(5, 'travel')]
  const over = (more: Partial<ParkDayPlanInput> = {}) => input(days, { parkDays: 2, busyness: { crowdLevels: levels }, ...more })

  it('says the park days ran out, never that it is a worse day, and names the picked day it beats', () => {
    const left = planParkDays(over()).assignments.find((a) => a.dayId === 'd4')!
    expect(left.reasons).toEqual(['this trip has 2 Disney park days, all on other days', 'the quietest park is at 2 that day'])
    expect(adviceFor(over()).days.d4!.better).toEqual({ park: 'hollywood_studios', fromDayId: 'd2', from: '2027-02-02', why: "it's at 2 for how busy here, against 8 on Tue Feb 2" })
    // Two leftover days never both take the same pick.
    const two = [day(1, 'travel'), mine(2, 'hollywood_studios'), day(4), day(5), day(6, 'travel')]
    const got = adviceFor(input(two, { parkDays: 1, busyness: { crowdLevels: [...levels, ...at(5, [5, 4, 3, 3])] } })).days
    expect([got.d4!.better?.park, got.d5!.better]).toEqual(['hollywood_studios', null])
  })

  it('claims no better day where there is none, where it is wet, or where the other is locked in or has a Lightning Lane', () => {
    expect(adviceFor(over({ busyness: { crowdLevels: [...levels.slice(0, 8), ...at(4, [9, 9, 7, 9])] } })).days.d4!.better).toBeNull()
    expect(adviceFor(over({ weather: [{ destination: 'wdw', date: '2027-02-04', horizon: 'forecast', highF: 70, lowF: 50, precipChance: 90, source: 'open_meteo', fetchedOn: TODAY }] })).days.d4!.better).toBeNull()
    const lane = (n: number, park: TripPark): TripReservation => ({ id: `r${n}`, tripId: 't', date: `2027-02-0${n}`, time: null, kind: 'lightning_lane', name: 'Multi Pass', park, confirmation: null, party: 2, perPersonCents: null, lineId: null, note: null })
    expect(adviceFor(over({ reservations: [lane(2, 'hollywood_studios'), lane(3, 'magic_kingdom')] })).days.d4!.better).toBeNull()
    expect(adviceFor({ ...over(), days: days.map((d) => (d.plan.parkChosen ? { ...d, plan: { ...d.plan, locked: true } } : d)) }).days.d4!.better).toBeNull()
    // A day that has a park of its own is not a leftover.
    expect(adviceFor(over({ parkDays: 3 })).days.d4!.better).toBeNull()
  })
})

describe('two picked days the other way round', () => {
  const at = (n: number, levels: number[]) => PARKS.map((park, i): CrowdLevel => ({ destination: 'wdw', date: `2027-02-0${n}`, park, level: levels[i]!, source: 'parky', fetchedOn: TODAY }))
  const levels = [...at(2, [8, 4, 6, 5]), ...at(3, [4, 5, 3, 3])]
  const trip = (a: TripDay, b: TripDay, more: Partial<ParkDayPlanInput> = {}) => adviceFor(input([day(1, 'travel'), a, b, day(4, 'travel')], { busyness: { crowdLevels: levels }, ...more }))
  const rain = [{ destination: 'wdw' as const, date: '2027-02-03', horizon: 'forecast' as const, highF: 70, lowF: 50, precipChance: 63, source: 'open_meteo', fetchedOn: TODAY }]

  it('is said on both days, with what each park goes to', () => {
    const got = trip(mine(2, 'magic_kingdom'), mine(3, 'epcot'))
    expect(got.swaps).toEqual([{
      worth: true,
      why: 'for how busy, Magic Kingdom goes from 8 to 4 and EPCOT goes from 5 to 4',
      days: [{ dayId: 'd2', date: '2027-02-02', now: ['magic_kingdom'], then: ['epcot'] }, { dayId: 'd3', date: '2027-02-03', now: ['epcot'], then: ['magic_kingdom'] }],
    }])
    expect([got.days.d2!.swap, got.days.d3!.swap]).toEqual([got.swaps![0], got.swaps![0]])
    // Already the better way round, and nothing to compare.
    expect(trip(mine(2, 'epcot'), mine(3, 'magic_kingdom')).swaps).toEqual([])
    expect(trip(mine(2, 'rest'), mine(3, 'disney_springs')).swapsCompared).toBe(false)
  })

  it("trades a park day with a rest day, hops and all, and says when rain is the catch", () => {
    const [a, b] = [mine(2, 'animal_kingdom', ['hollywood_studios']), mine(3, 'rest')]
    expect(trip(a, b).swaps![0]).toMatchObject({ worth: true, why: 'for how busy, Animal Kingdom goes from 5 to 3 and Hollywood Studios goes from 6 to 3' })
    expect(trip(a, b, { weather: rain }).swaps![0]).toMatchObject({ worth: false, why: expect.stringContaining('though Wed Feb 3 has a 63% chance of rain') })
  })

  it('leaves a locked day and a Lightning Lane alone', () => {
    const locked = mine(3, 'epcot')
    expect(trip(mine(2, 'magic_kingdom'), { ...locked, plan: { ...locked.plan, locked: true } })).toMatchObject({ swaps: [], swapsCompared: false })
    const lane: TripReservation = { id: 'r', tripId: 't', date: '2027-02-03', time: null, kind: 'lightning_lane', name: 'Multi Pass', park: 'epcot', confirmation: null, party: 2, perPersonCents: null, lineId: null, note: null }
    expect(trip(mine(2, 'magic_kingdom'), mine(3, 'epcot'), { reservations: [lane] })).toMatchObject({ swaps: [], swapsCompared: false })
  })

  it('moves a Universal day too, saying what its ticket and the hotels have against it, and never compares a crowd nobody knows', () => {
    const epic = (n: number, level: number): CrowdLevel => ({ destination: 'wdw', date: `2027-02-0${n}`, park: 'epic_universe', level, source: 'parky', fetchedOn: TODAY })
    const ticket: TripReservation = { id: 'r', tripId: 't', date: '2027-02-02', time: null, kind: 'experience', name: 'Epic Universe tickets', park: null, confirmation: null, party: 2, perPersonCents: null, lineId: null, note: null }
    const crowds = { busyness: { crowdLevels: [...levels, epic(2, 10), epic(3, 5)] } }
    expect(trip(mine(2, 'epic_universe'), mine(3, 'rest'), crowds).swaps![0]).toMatchObject({ worth: true })
    expect(trip(mine(2, 'epic_universe'), mine(3, 'rest'), { ...crowds, reservations: [ticket] }).swaps![0]).toMatchObject({ worth: false, why: expect.stringContaining('though Epic Universe tickets is booked for Tue Feb 2') })
    expect(trip(mine(2, 'magic_kingdom'), mine(3, 'epcot'), { busyness: { crowdLevels: levels.slice(0, 4) } })).toMatchObject({ swaps: [], swapsCompared: false })
  })
})

describe('more than one park in a day', () => {
  it('counts as one park day, and both parks as visited', () => {
    const plan = planParkDays(input(swap(mine(2, 'magic_kingdom', ['epcot'])), { parkDays: 3 }))
    expect(plan.assignments.filter((a) => PARKS.some((p) => p === a.park)).map((a) => a.park).sort()).toEqual(['animal_kingdom', 'hollywood_studios'])
  })

  it('is added after, taken off, or replaced', () => {
    const then = dayWithPick(mine(2, 'magic_kingdom'), 'epcot', 'then')
    expect(then).toEqual({ park: 'magic_kingdom', plan: { parkChosen: true, alsoParks: ['epcot'] } })
    const both = mine(2, 'magic_kingdom', ['epcot'])
    expect(dayParks(both)).toEqual(['magic_kingdom', 'epcot'])
    expect(dayWithPick(both, 'magic_kingdom', 'drop')).toEqual({ park: 'epcot', plan: { parkChosen: true, alsoParks: [] } })
    expect(dayWithPick(both, 'animal_kingdom', 'only')).toEqual({ park: 'animal_kingdom', plan: { parkChosen: true, alsoParks: [] } })
    expect(dayWithBoth(both, 'animal_kingdom', 'epcot')).toEqual({ park: 'animal_kingdom', plan: { parkChosen: true, alsoParks: ['epcot'] } })
    expect(dayWithPick(mine(2, 'epcot'), 'animal_kingdom', 'first')).toEqual({ park: 'animal_kingdom', plan: { parkChosen: true, alsoParks: ['epcot'] } })
    expect(() => dayWithPick(both, 'epcot', 'then')).toThrow(/already/)
    expect(() => dayWithPick(mine(2, 'epcot'), 'epcot', 'drop')).toThrow(/only thing/)
  })

  it("needs Park Hopper, and never reaches Universal", () => {
    const both = mine(2, 'magic_kingdom', ['epcot'])
    expect(() => checkHops(both, EVERYONE)).not.toThrow()
    expect(() => checkHops(both, NOBODY)).toThrow(/needs Park Hopper/)
    expect(() => checkHops(mine(2, 'magic_kingdom', ['epic_universe']), EVERYONE)).toThrow(/four parks only/)
    expect(hopsWithoutHopper([both], NOBODY)).toHaveLength(1)
    expect(hopsWithoutHopper([both], EVERYONE)).toEqual([])
  })

  it('the in-park page knows both, and opens on the first', () => {
    const trip = { startDate: '2027-02-01', endDate: '2027-02-06' }
    expect(inParkChoice({ trip, days: [mine(2, 'magic_kingdom', ['epcot'])], today: '2027-02-02' })).toEqual({ date: '2027-02-02', planned: ['magic_kingdom', 'epcot'], park: 'magic_kingdom' })
  })
})

describe('whether the trip has Park Hopper', () => {
  const travelers = [
    { personId: 'a', name: 'Ann', band: 'adult', driver: true },
    { personId: 'b', name: 'Ben', band: 'child', driver: false },
    { personId: 'c', name: 'Cy', band: 'infant', driver: false },
  ] as const
  const people = [{ id: 'a', parkHopper: true }, { id: 'b', parkHopper: false }]
  const ask = (parkHopper: 'everyone' | 'nobody' | 'per_person', unitAmountCents = 0, said: boolean | null = null) =>
    tripHopper({ said, travelers, people, addOns: { parkHopper }, lines: [{ label: 'Park Hopper add-on, each person', quantity: 2, unitAmountCents }] })

  it("is the usual choice for the people going, or everyone's once its price is typed on the trip", () => {
    expect(ask('nobody')).toEqual({ who: 'nobody', names: [], said: false })
    expect(ask('everyone')).toEqual({ who: 'everyone', names: [], said: false })
    expect(ask('per_person')).toEqual({ who: 'some', names: ['Ann'], said: false })
    expect(ask('nobody', 10_500)).toEqual({ who: 'everyone', names: [], said: false })
  })

  it('goes by what was said for this trip over the usual choice and the price', () => {
    expect(ask('nobody', 0, true)).toEqual({ who: 'everyone', names: [], said: true })
    expect(ask('per_person', 0, true)).toEqual({ who: 'some', names: ['Ann'], said: true })
    expect(ask('everyone', 10_500, false)).toEqual({ who: 'nobody', names: [], said: true })
  })

  it('lets a day take another park unless somebody said no', () => {
    expect(mayAddParks(ask('nobody'))).toBe(true)
    expect(mayAddParks(ask('everyone'))).toBe(true)
    expect(mayAddParks(ask('everyone', 0, false))).toBe(false)
  })
})
