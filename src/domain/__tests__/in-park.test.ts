/**
 * The in-park page's rules: a wait is current, old or missing and an old
 * one never reads as current; the day shown is today during the trip and a
 * preview outside it; hours and weather say when they are old. Every
 * instant is on the parks' clock (Eastern).
 */

import { describe, expect, it } from 'vitest'
import {
  inParkChoice,
  inParkView,
  parkClock,
  tripIsOn,
  waitAge,
  waitBoard,
  type LatestWait,
  type ParkHours,
  type ParkWeather,
  type Trip,
  type TripDay,
  type TripPark,
  type TripReservation,
} from '@/domain'

const TZ = 'America/New_York'
/** 1:30 PM at the parks on Jan 12, 2027. */
const NOW = new Date('2027-01-12T18:30:00.000Z')
const minutesAgo = (n: number) => new Date(NOW.getTime() - n * 60_000).toISOString()

const wait = (rideName: string, waitMinutes: number | null, postedAt: string, isOpen = true): LatestWait => ({ rideId: rideName, rideName, isOpen, waitMinutes, postedAt })

describe('how old a wait is', () => {
  it('is current up to fifteen minutes, then old, and missing once it is another day at the park', () => {
    expect(waitAge(minutesAgo(0), NOW, TZ)).toBe('current')
    expect(waitAge(minutesAgo(15), NOW, TZ)).toBe('current')
    expect(waitAge(minutesAgo(16), NOW, TZ)).toBe('old')
    expect(waitAge('2027-01-12T05:01:00.000Z', NOW, TZ)).toBe('old') // 12:01 AM today
    expect(waitAge('2027-01-12T04:59:00.000Z', NOW, TZ)).toBe('missing') // 11:59 PM yesterday, though the same day in UTC
  })

  it('stays current across midnight while it is recent', () => {
    const justAfterMidnight = new Date('2027-01-12T05:05:00.000Z')
    expect(waitAge('2027-01-12T04:55:00.000Z', justAfterMidnight, TZ)).toBe('current')
    expect(waitAge('2027-01-12T04:40:00.000Z', justAfterMidnight, TZ)).toBe('missing')
  })

  it('does not take a posting from the future as current, past a small clock error', () => {
    expect(waitAge(minutesAgo(-2), NOW, TZ)).toBe('current')
    expect(waitAge(minutesAgo(-3), NOW, TZ)).toBe('old')
  })
})

describe('the list of waits', () => {
  it('puts current waits shortest first, closed last, each with when it was posted', () => {
    const board = waitBoard([wait('Tron', 85, minutesAgo(4)), wait('Closed one', null, minutesAgo(4), false), wait('Dumbo', 10, minutesAgo(0)), wait('Parade spot', null, minutesAgo(3))], NOW, TZ)
    expect(board.current.map((r) => [r.rideName, r.words, r.posted])).toEqual([
      ['Dumbo', '10 min', 'just now, 1:30 PM'],
      ['Tron', '85 min', '4 min ago, 1:26 PM'],
      ['Parade spot', 'Open, no wait posted', '3 min ago, 1:27 PM'],
      ['Closed one', 'Closed', '4 min ago, 1:26 PM'],
    ])
    expect(board).toMatchObject({ old: [], missing: [], notice: '' })
  })

  it('puts what the feed lists at 0 minutes, shows and the castle, below the rides with a wait', () => {
    const board = waitBoard([wait('Cinderella Castle', 0, minutesAgo(4)), wait('Tron', 85, minutesAgo(4)), wait('Closed one', null, minutesAgo(4), false), wait('Pirates', 5, minutesAgo(4))], NOW, TZ)
    expect(board.current.map((r) => [r.rideName, r.words])).toEqual([
      ['Pirates', '5 min'],
      ['Tron', '85 min'],
      ['Cinderella Castle', '0 min'],
      ['Closed one', 'Closed'],
    ])
  })

  it('keeps an old wait apart and says what it was, never what it is', () => {
    const board = waitBoard([wait('Tron', 85, minutesAgo(90)), wait('Dumbo', 10, minutesAgo(2)), wait('Peter Pan', null, minutesAgo(60), false)], NOW, TZ)
    expect(board.current.map((r) => r.rideName)).toEqual(['Dumbo'])
    expect(board.old.map((r) => [r.rideName, r.words, r.posted])).toEqual([
      ['Peter Pan', 'Was closed', 'at 12:30 PM'],
      ['Tron', 'Was 85 min', 'at 12:00 PM'],
    ])
  })

  it("shows no figure for a ride with nothing today, so yesterday's wait cannot be read as today's", () => {
    const board = waitBoard([wait('Tron', 85, minutesAgo(60 * 24))], NOW, TZ)
    expect(board.missing).toEqual([{ rideId: 'Tron', rideName: 'Tron', age: 'missing', words: 'No wait today', posted: '' }])
    expect(JSON.stringify(board)).not.toContain('85')
    expect(board.notice).toContain('No waits posted today')
  })

  it('says so above the list when nothing is current, and when there is nothing at all', () => {
    expect(waitBoard([wait('Tron', 85, minutesAgo(90))], NOW, TZ).notice).toContain('No current waits')
    expect(waitBoard([], NOW, TZ).notice).toContain('no waits for this park yet')
  })

  it('a list left open goes from current to old to missing with the clock alone', () => {
    const waits = [wait('Tron', 85, minutesAgo(0))]
    const later = (minutes: number) => waitBoard(waits, new Date(NOW.getTime() + minutes * 60_000), TZ)
    expect(later(10).current).toHaveLength(1)
    expect(later(20)).toMatchObject({ current: [], old: [{ words: 'Was 85 min' }] })
    expect(later(60 * 12)).toMatchObject({ current: [], old: [], missing: [{ words: 'No wait today' }] })
  })

  it("reads the park's clock", () => {
    expect(parkClock(NOW, TZ)).toBe('1:30 PM')
  })
})

const trip: Trip = {
  id: 'trip',
  householdId: 'home',
  name: 'Disney 2027',
  destination: 'wdw',
  startDate: '2027-01-11',
  endDate: '2027-01-14',
  travelers: [],
  home: null,
  car: null,
  chosenVariantId: null,
  packageId: null,
  sentOn: null,
  createdAt: '2026-10-01',
  retiredAt: null,
  lockedOn: null,
  parkDaysWanted: null,
  parkHopper: null,
}

const day = (date: string, park: TripPark): TripDay => ({ id: date, tripId: 'trip', date, park, plan: { notes: '', ropeDrop: false, parkChosen: true }, sort: 0 })
const days = [day('2027-01-11', 'travel'), day('2027-01-12', 'epcot'), day('2027-01-13', 'magic_kingdom'), day('2027-01-14', 'travel')]

describe('which day and park', () => {
  it("is today and its park while the trip is on, and outside it a preview of the first park day", () => {
    expect(inParkChoice({ trip, days, today: '2027-01-13' })).toEqual({ date: '2027-01-13', planned: ['magic_kingdom'], park: 'magic_kingdom' })
    for (const today of ['2026-12-26', '2027-02-01']) expect(inParkChoice({ trip, days, today }).date).toBe('2027-01-12')
  })

  it('takes a day of the trip and a theme park that were asked for, and nothing else', () => {
    expect(inParkChoice({ trip, days, today: '2027-01-12', askedDate: '2027-01-13', askedPark: 'animal_kingdom' })).toEqual({ date: '2027-01-13', planned: ['magic_kingdom'], park: 'animal_kingdom' })
    expect(inParkChoice({ trip, days, today: '2027-01-12', askedDate: '2027-03-01', askedPark: 'travel' })).toEqual({ date: '2027-01-12', planned: ['epcot'], park: 'epcot' })
  })

  it('has no park on a travel day until one is picked', () => {
    expect(inParkChoice({ trip, days, today: '2027-01-11' })).toEqual({ date: '2027-01-11', planned: ['travel'], park: null })
  })

  it("the trip is on by the parks' clock, not the household's, and never once put away", () => {
    expect(tripIsOn(trip, new Date('2027-01-11T04:59:00.000Z'))).toBe(false)
    expect(tripIsOn(trip, new Date('2027-01-11T05:00:00.000Z'))).toBe(true) // midnight Eastern, 11 PM the day before Central
    expect(tripIsOn(trip, new Date('2027-01-15T05:00:00.000Z'))).toBe(false)
    expect(tripIsOn({ ...trip, retiredAt: '2027-01-01' }, NOW)).toBe(false)
  })
})

describe('the rest of the day', () => {
  const hours = (fetchedOn: string): ParkHours => ({ destination: 'wdw', park: 'epcot', date: '2027-01-12', opens: '09:00', closes: '21:00', earlyEntry: null, extendedEvening: null, source: 'themeparks_wiki', fetchedOn })
  const weather = (horizon: ParkWeather['horizon'], fetchedOn: string): ParkWeather => ({ destination: 'wdw', date: '2027-01-12', highF: 72, lowF: 51, precipChance: 20, horizon, source: 'open_meteo', fetchedOn })
  const booked = (date: string, time: string | null, name: string): TripReservation => ({ id: name, tripId: 'trip', date, time, kind: 'dining', name, park: null, confirmation: null, party: 4, perPersonCents: null, lineId: null, note: null })
  const view = (given: Partial<Parameters<typeof inParkView>[0]> = {}) => inParkView({ trip, days, hours: [], weather: [], reservations: [], now: NOW, ...given })

  it('marks hours and a forecast fetched before yesterday as old', () => {
    expect(view({ hours: [hours('2027-01-11')], weather: [weather('forecast', '2027-01-11')] })).toMatchObject({ isToday: true, hoursOld: false, weatherOld: false })
    expect(view({ hours: [hours('2027-01-10')], weather: [weather('forecast', '2027-01-10')] })).toMatchObject({ hoursOld: true, weatherOld: true })
  })

  it('has nothing where nothing is stored, and keeps what is typical labelled as that', () => {
    expect(view()).toMatchObject({ hours: null, hoursOld: false, weather: null, weatherOld: false })
    expect(view({ weather: [weather('normal', '2026-12-20')] })).toMatchObject({ weather: { horizon: 'normal' }, weatherOld: false })
  })

  it("lists only that day's bookings, in order of time", () => {
    const reservations = [booked('2027-01-12', '18:00', 'Dinner'), booked('2027-01-13', '08:00', 'Tomorrow'), booked('2027-01-12', '08:30', 'Breakfast')]
    expect(view({ reservations }).reservations.map((r) => r.name)).toEqual(['Breakfast', 'Dinner'])
    expect(view({ reservations, askedDate: '2027-01-13' })).toMatchObject({ isToday: false, reservations: [{ name: 'Tomorrow' }] })
  })
})
