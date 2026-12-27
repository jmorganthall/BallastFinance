/**
 * Locking a trip in and planning around it, on the family's real January
 * trip: a hotel on the way, one night at Universal, then Animal Kingdom Lodge.
 */

import { describe, expect, it } from 'vitest'
import type { ParkHours, ParkWeather } from '../park-data'
import { planOnMyOwn } from '../park-advice'
import { compareParkDays, DEFAULT_PARK_PRIORITIES, planParkDays, ticketedPark, type ParkPriorities, type ThemePark } from '../park-day-plan'
import { goesToUniversal, parkDaysAsked, settledDays } from '../park-settle'
import type { VariantChoices } from '../trip'
import { laidOutParkDays, lightningLaneWindow, movedEnds, UNIVERSAL_PARKS, type CrowdLevel, type TripDay, type TripPark, type TripReservation } from '../trip-plan'
import { checkStays, nightsWithoutAStay, stayOnNight, type TripStay } from '../trip-stay'

const TODAY = '2026-12-27'
const PARKS: ThemePark[] = ['magic_kingdom', 'epcot', 'hollywood_studios', 'animal_kingdom']
const trip = { startDate: '2027-01-01', endDate: '2027-01-09' }
const stay = (name: string, checkIn: string, checkOut: string, brand: TripStay['brand']): TripStay => ({ id: name, tripId: 't', name, checkIn, checkOut, brand })
const STAYS = [stay('Roadside Inn', '2027-01-01', '2027-01-02', null), stay('Stella Nova', '2027-01-02', '2027-01-03', 'universal'), stay('Animal Kingdom Lodge', '2027-01-03', '2027-01-09', 'disney')]
const day = (n: number, park: TripPark = 'rest', plan: Partial<TripDay['plan']> = {}): TripDay => ({ id: `d${n}`, tripId: 't', date: `2027-01-0${n}`, park, plan: { notes: '', ropeDrop: false, parkChosen: false, ...plan }, sort: n })
const DAYS = [day(1, 'travel'), ...[2, 3, 4, 5, 6, 7, 8].map((n) => day(n)), day(9, 'travel')]
const level = (n: number, park: TripPark, value: number): CrowdLevel => ({ destination: 'wdw', date: `2027-01-0${n}`, park, level: value, source: 'typed', fetchedOn: TODAY })
// Quieter as the week goes on: Jan 3 at 9, down to Jan 8 at 4.
const crowdLevels = [3, 4, 5, 6, 7, 8].flatMap((n) => PARKS.map((p) => level(n, p, 12 - n)))
const rain = (n: number, precipChance: number): ParkWeather => ({ destination: 'wdw', date: `2027-01-0${n}`, highF: 72, lowF: 55, precipChance, horizon: 'forecast', source: 'open_meteo', fetchedOn: TODAY })
const base = { days: DAYS, busyness: { crowdLevels }, weather: [] as ParkWeather[], hours: [], today: TODAY, stays: STAYS }
const byDay = (plan: ReturnType<typeof planParkDays>) => Object.fromEntries(plan.assignments.map((a) => [Number(a.date.slice(-2)), a.park]))

describe('the hotels of a trip', () => {
  it('several in a row are fine, and a night belongs to the hotel checked into that day', () => {
    expect(checkStays(trip, [...STAYS].reverse()).map((s) => s.name)).toEqual(['Roadside Inn', 'Stella Nova', 'Animal Kingdom Lodge'])
    expect(stayOnNight(STAYS, '2027-01-03')?.name).toBe('Animal Kingdom Lodge')
    expect(stayOnNight(STAYS, '2027-01-09')).toBeNull()
    expect(nightsWithoutAStay(trip, STAYS)).toEqual([])
    expect(nightsWithoutAStay(trip, STAYS.slice(1))).toEqual(['2027-01-01'])
  })

  it('refuses a shared night, a stay outside the trip, and one with no night', () => {
    expect(() => checkStays(trip, [STAYS[1]!, { ...STAYS[2]!, checkIn: '2027-01-02' }])).toThrow(/share a night/)
    expect(() => checkStays(trip, [{ ...STAYS[2]!, checkOut: '2027-01-10' }])).toThrow(/outside the trip/)
    expect(() => checkStays(trip, [{ ...STAYS[1]!, checkOut: '2027-01-02' }])).toThrow(/after check-in/)
    expect(() => checkStays(trip, [{ ...STAYS[1]!, name: ' ' }])).toThrow(/name/)
  })
})

describe('when Lightning Lane opens on a trip with several hotels', () => {
  const choices: VariantChoices = { travel: 'drive', lodging: 'disney_resort', lightningLane: 'multi_pass', dining: 'out_of_pocket', parkDays: 6 }
  it('counts from the Disney check-in, not the first day of the trip', () => {
    expect(lightningLaneWindow(trip, choices, DAYS, STAYS)).toMatchObject({ opensOn: '2026-12-27', countedFrom: 'disney_check_in' })
    expect(lightningLaneWindow(trip, choices, DAYS)).toMatchObject({ opensOn: '2026-12-25', countedFrom: 'check_in' })
  })
  it('with no Disney hotel booked it is three days ahead, whatever the way of doing it says', () => {
    expect(lightningLaneWindow(trip, choices, DAYS, STAYS.slice(0, 2))).toMatchObject({ daysBefore: 3, countedFrom: 'first_park_day' })
  })
})

describe('planning the days around the stays and the park days wanted', () => {
  it('a night at Universal with no crowd level is CityWalk, and the busiest days are the ones off', () => {
    const got = byDay(planParkDays({ ...base, parkDays: 4 }))
    expect(got[2]).toBe('citywalk')
    expect([got[3], got[4]]).toEqual(['rest', 'disney_springs'])
    expect([5, 6, 7, 8].map((n) => got[n]).sort()).toEqual([...PARKS].sort())
  })

  it('a night at Universal is its quietest park, CityWalk when that is packed, and a must do either way', () => {
    const there = (levels: number[], priorities: Partial<ParkPriorities> = {}, hours: ParkHours[] = []) =>
      planParkDays({ ...base, parkDays: 4, hours, priorities: { ...DEFAULT_PARK_PRIORITIES, ...priorities }, busyness: { crowdLevels: [...crowdLevels, ...UNIVERSAL_PARKS.map((p, i) => level(2, p, levels[i]!))] } }).assignments.find((a) => a.dayId === 'd2')!
    expect(there([7, 4, 8])).toMatchObject({ park: 'islands_of_adventure', busyness: 4 })
    expect(there([7, 4, 8]).reasons).toContain('needs a Universal ticket')
    expect(there([7, 4, 8], { epic_universe: 'must_do' }).park).toBe('epic_universe')
    expect(there([7, 4, 8], { islands_of_adventure: 'skip' }).park).toBe('universal_studios')
    expect(there([9, 10, 9]).park).toBe('citywalk')
    expect(there([9, 10, 10], { epic_universe: 'must_do' }).park).toBe('epic_universe')
    const shut: ParkHours = { destination: 'wdw', park: 'islands_of_adventure', date: '2027-01-02', opens: '09:00', closes: '09:00', earlyEntry: null, extendedEvening: null, source: 'themeparks_wiki', fetchedOn: TODAY }
    expect(there([7, 4, 8], {}, [shut]).park).toBe('universal_studios')
  })

  it("a Universal day never uses up a Disney park day, and is still the plan's to move", () => {
    const set = DAYS.map((d) => (d.id === 'd2' ? day(2, 'epic_universe') : d))
    const plan = planParkDays({ ...base, days: set, parkDays: 4 })
    expect(plan.assignments.filter((a) => PARKS.some((p) => p === a.park))).toHaveLength(4)
    expect(plan.assignments.find((a) => a.dayId === 'd2')).toMatchObject({ park: 'citywalk', changes: true })
  })

  it('a wet day goes before a slightly busier dry one, and is a rest day', () => {
    const got = byDay(planParkDays({ ...base, parkDays: 5, weather: [3, 4, 5, 6, 7, 8].map((n) => rain(n, n === 6 ? 90 : 10)), busyness: { crowdLevels: [3, 4, 5, 6, 7, 8].flatMap((n) => PARKS.map((p) => level(n, p, n === 3 ? 6 : 5))) } }))
    expect(got[6]).toBe('rest')
    expect(Object.values(got).filter((p) => p === 'rest' || p === 'disney_springs')).toHaveLength(1)
  })

  it('days picked by hand count toward the park days, and nothing asked fills every day', () => {
    const days = DAYS.map((d) => (d.id === 'd3' ? day(3, 'epcot', { parkChosen: true }) : d))
    const plan = planParkDays({ ...base, days, parkDays: 2 })
    expect(plan.assignments.filter((a) => PARKS.includes(a.park as ThemePark))).toHaveLength(1)
    expect(planParkDays({ ...base, days, parkDays: 1 }).assignments.every((a) => a.score === null)).toBe(true)
    expect(planParkDays({ ...base, parkDays: null }).assignments.filter((a) => a.score !== null)).toHaveLength(6)
  })

  it('a park on a day off says what it moves, and is refused once every park day is picked', () => {
    const third = compareParkDays({ ...base, parkDays: 4 }).find((d) => d.date === '2027-01-03')!
    expect(third.proposed?.park).toBe('rest')
    const versus = third.parks[0]!.versus!
    expect(versus.kind).toBe('other')
    if (versus.kind === 'other') expect(versus.moves.some((m) => m.to === 'day_off')).toBe(true)
    const none = compareParkDays({ ...base, parkDays: 0 }).find((d) => d.date === '2027-01-03')!
    expect(none.parks[0]!.versus).toEqual({ kind: 'enough' })
  })

  it("a rest day the plan set is decided and still the plan's to move", () => {
    const planned = DAYS.map((d) => (d.id === 'd3' ? day(3, 'rest', { restPlanned: true }) : d))
    expect(settledDays(DAYS, TODAY)).toEqual({ settled: 2, ahead: 9 })
    expect(settledDays(planned, TODAY)).toEqual({ settled: 3, ahead: 9 })
    expect(laidOutParkDays(planned)).toBe(laidOutParkDays(DAYS) - 1)
    const again = planParkDays({ ...base, days: planned, parkDays: 4 }).assignments.find((a) => a.dayId === 'd3')!
    expect(again).toMatchObject({ park: 'rest', changes: false })
  })

  it('locking in on other dates opens an old travel day now inside the trip, and closes a new end nobody settled', () => {
    const before = { startDate: '2027-01-01', endDate: '2027-01-08' }
    const days = DAYS.map((d) => (d.id === 'd8' ? day(8, 'travel') : d.id === 'd9' ? day(9) : d))
    expect(movedEnds(before, trip, days).map((m) => [m.day.id, m.park])).toEqual([['d8', 'rest'], ['d9', 'travel']])
    const picked = days.map((d) => (d.id === 'd8' ? day(8, 'travel', { parkChosen: true }) : d.id === 'd9' ? day(9, 'epcot') : d))
    expect(movedEnds(before, trip, picked)).toEqual([])
  })

  it('the usual number of park days stands in only once the trip is locked in', () => {
    expect(parkDaysAsked({ lockedOn: null, parkDaysWanted: null }, { parkDaysMax: 4 })).toBeNull()
    expect(parkDaysAsked({ lockedOn: TODAY, parkDaysWanted: null }, { parkDaysMax: 4 })).toBe(4)
    expect(parkDaysAsked({ lockedOn: null, parkDaysWanted: 6 }, { parkDaysMax: 4 })).toBe(6)
  })

  it("every day has Universal's parks beside Disney's, never with a Disney crowd level", () => {
    const got = compareParkDays({ ...base, busyness: { crowdLevels: [...crowdLevels, level(3, 'other', 9), level(3, 'epic_universe', 7)] } })
    expect(got.every((d) => d.parks.length === 4 && d.universal.length === 3)).toBe(true)
    expect(got[2]!.universal.map((p) => p.busyness)).toEqual([null, null, 7])
    expect(goesToUniversal(DAYS, STAYS, [])).toBe(true)
    expect(goesToUniversal(DAYS, STAYS.slice(2), [])).toBe(false)
  })
})

describe('Universal tickets already booked', () => {
  const booked = (n: number, over: Partial<TripReservation> = {}): TripReservation => ({ id: 'r', tripId: 't', date: `2027-01-0${n}`, time: null, kind: 'experience', name: 'Epic Universe tickets + Express Pass', park: 'other', confirmation: null, party: 2, perPersonCents: null, lineId: null, note: null, ...over })
  const levels = { crowdLevels: [...crowdLevels, level(2, 'epic_universe', 3), level(3, 'epic_universe', 8)] }
  const only: ParkPriorities = { ...DEFAULT_PARK_PRIORITIES, universal_studios: 'skip', islands_of_adventure: 'skip' }

  it('names the park by where it is or by its name, and a table is not a ticket', () => {
    expect(ticketedPark('2027-01-03', [booked(3)])).toBe('epic_universe')
    expect(ticketedPark('2027-01-03', [booked(3, { name: 'Two-day ticket', park: 'universal_studios' })])).toBe('universal_studios')
    expect(ticketedPark('2027-01-03', [booked(3, { kind: 'dining' })])).toBeNull()
    expect(ticketedPark('2027-01-02', [booked(3)])).toBeNull()
  })

  it('that day goes there, and no other day is offered the same park, picked or not', () => {
    for (const third of [day(3), day(3, 'epic_universe', { parkChosen: true })]) {
      const input = { ...base, days: DAYS.map((d) => (d.id === 'd3' ? third : d)), busyness: levels, priorities: only, reservations: [booked(3)] }
      const plan = planParkDays(input)
      expect(plan.assignments.find((a) => a.dayId === 'd2')).toMatchObject({ park: 'citywalk', reasons: ['you have Epic Universe on Jan 3', 'you sleep at Stella Nova', 'no ticket needed'] })
      if (!third.plan.parkChosen) expect(plan.assignments.find((a) => a.dayId === 'd3')).toMatchObject({ park: 'epic_universe' })
      // Bought tickets are not a pick, so the plan on its own keeps them.
      expect(byDay(planOnMyOwn(input))).toMatchObject({ 2: 'citywalk', 3: 'epic_universe' })
    }
  })
})
