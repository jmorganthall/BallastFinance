/** What Ballast would do on its own, its advice around the picks, and Park Hopper. */

import { describe, expect, it } from 'vitest'
import { inParkChoice } from '../in-park'
import { checkHops, dayWithPick, hopsWithoutHopper, parkAdvice, mayAddParks, tripHopper, type TripHopper } from '../park-advice'
import { compareParkDays, planParkDays, type ParkDayPlanInput, type ThemePark } from '../park-day-plan'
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
    expect(got.onMyOwn.map((a) => [a.yours, a.agrees])).toEqual([['EPCOT', false], [null, false], [null, false], ['Animal Kingdom', true]])
    expect(got.picked).toBe(2)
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

  it('with Park Hopper, a picked day goes on to a park with no day, a must do first, and never without it', () => {
    const picked = input([day(1, 'travel'), mine(2, 'magic_kingdom'), mine(3, 'epcot'), day(4, 'travel')])
    expect(adviceFor(picked).days.d2!.hop).toBeNull()
    expect(adviceFor(picked, EVERYONE).days.d2!.hop).toMatchObject({ park: 'hollywood_studios' })
    const must = { ...picked, priorities: { magic_kingdom: 'would_like', epcot: 'would_like', hollywood_studios: 'would_like', animal_kingdom: 'must_do', universal_studios: 'would_like', islands_of_adventure: 'would_like', epic_universe: 'would_like' } as const }
    expect(adviceFor(must, EVERYONE).days.d2!.hop?.park).toBe('animal_kingdom')
    // Every park has a day already: nothing to add.
    expect(adviceFor(input(swap(mine(2, 'magic_kingdom'))), EVERYONE).days.d2!.hop).toBeNull()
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
