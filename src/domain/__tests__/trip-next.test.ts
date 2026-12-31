import { describe, expect, it } from 'vitest'
import type { ParkHours } from '../park-data'
import { itinerary, mapHref, placeOnMap, tasksStillMeant, tripIsGoing, tripNext } from '../trip-next'
import type { DayView, TripDay, TripPark, TripReservation, TripTask } from '../trip-plan'
import type { TripStay } from '../trip-stay'

const trip = { startDate: '2027-01-01', endDate: '2027-01-04', lockedOn: '2026-12-27', packageId: null, destination: 'wdw' as const }
const booking = (over: Partial<TripReservation>): TripReservation => ({ id: 'r', tripId: 't', date: '2027-01-03', time: null, kind: 'dining', name: 'Sanaa', park: null, confirmation: null, party: 2, perPersonCents: null, lineId: null, note: null, ...over })
const dayView = (date: string, park: TripPark, plan: Partial<TripDay['plan']> = {}, reservations: TripReservation[] = []): DayView => {
  const day: TripDay = { id: date, tripId: 't', date, park, sort: 0, plan: { notes: '', ropeDrop: false, parkChosen: true, ...plan } }
  return { date, day, park, places: [park, ...(plan.alsoParks ?? [])], level: null, resortLevel: null, quietest: null, weather: null, reservations }
}
const days = [dayView('2027-01-01', 'travel'), dayView('2027-01-02', 'epic_universe'), dayView('2027-01-03', 'animal_kingdom', { alsoParks: ['epcot'], ropeDrop: true }), dayView('2027-01-04', 'travel')]
const stays: TripStay[] = [
  { id: 'a', tripId: 't', name: 'Stella Nova', checkIn: '2027-01-01', checkOut: '2027-01-03', brand: 'universal' },
  { id: 'b', tripId: 't', name: 'Animal Kingdom Lodge', checkIn: '2027-01-03', checkOut: '2027-01-04', brand: 'disney' },
]
const hours: ParkHours[] = [{ destination: 'wdw', park: 'animal_kingdom', date: '2027-01-03', opens: '08:00', closes: '18:00', earlyEntry: '07:30', extendedEvening: null, source: 's', fetchedOn: '2026-12-31' }]
// Noon in Orlando.
const noon = (date: string) => new Date(`${date}T17:00:00Z`)
const at = (now: Date, over: Partial<Parameters<typeof tripNext>[0]> = {}) => tripNext({ trip, dayViews: days, reservations: [], stays, hours, now, ...over })

describe('which question is the live one', () => {
  it('is still choosing until something says they are going, even inside the dates', () => {
    const open = { ...trip, lockedOn: null }
    expect(at(noon('2026-12-20'), { trip: open }).step).toBe('choosing')
    expect(at(noon('2027-01-02'), { trip: open })).toMatchObject({ step: 'choosing', days: [] })
    expect(tripIsGoing(open, [booking({})])).toBe(false)
  })

  it('counts a booked Lightning Lane, flight or room, or a plan, as going', () => {
    for (const kind of ['lightning_lane', 'flight', 'lodging'] as const) expect(tripIsGoing({ lockedOn: null, packageId: null }, [booking({ kind })])).toBe(true)
    expect(tripIsGoing({ lockedOn: null, packageId: 'p' }, [])).toBe(true)
  })

  it('plans until every day is decided, then is ready, on and over by the parks’ date', () => {
    const undecided = [dayView('2027-01-01', 'travel'), dayView('2027-01-02', 'rest', { parkChosen: false })]
    expect(at(noon('2026-12-31'), { dayViews: undecided }).step).toBe('planning')
    expect(at(noon('2026-12-31'))).toMatchObject({ step: 'ready', daysToGo: 1 })
    expect(at(noon('2027-01-01'))).toMatchObject({ step: 'on', daysToGo: 0 })
    // 11:30 PM on the 4th in Orlando is already the 5th in London.
    expect(at(new Date('2027-01-05T04:30:00Z')).step).toBe('on')
    expect(at(noon('2027-01-05'))).toMatchObject({ step: 'over', days: [] })
  })

  it('shows the first days of an unfinished plan only once it is close', () => {
    const undecided = [dayView('2027-01-01', 'rest', { parkChosen: false }), ...days.slice(1)]
    expect(at(noon('2026-12-24'), { dayViews: undecided }).days).toEqual([])
    const near = at(noon('2026-12-25'), { dayViews: undecided })
    expect(near.days.map((d) => [d.date, d.places.length])).toEqual([['2027-01-01', 0], ['2027-01-02', 1]])
  })
})

describe('what is next', () => {
  it('says tomorrow, where the night is, and where they go', () => {
    const [first, second] = at(noon('2026-12-31')).days
    expect(first).toMatchObject({ when: 'Tomorrow', checkIn: true, checkOut: null, sleep: { name: 'Stella Nova' } })
    expect(second).toMatchObject({ when: null, checkIn: false, places: [{ park: 'epic_universe', hours: null }] })
  })

  it('on the day has both parks in order, the hotel change, and marks what has passed', () => {
    const table = booking({ id: 'x', time: '11:30' })
    const lane = booking({ id: 'y', time: '12:00', kind: 'lightning_lane' })
    const views = days.map((d) => (d.date === '2027-01-03' ? { ...d, reservations: [lane, table] } : d))
    const [today, tomorrow] = at(noon('2027-01-03'), { dayViews: views }).days
    expect(today).toMatchObject({ when: 'Today', ropeDrop: true, checkOut: { name: 'Stella Nova' }, sleep: { name: 'Animal Kingdom Lodge' }, checkIn: true })
    expect(today!.places.map((p) => [p.park, p.hours?.opens])).toEqual([['animal_kingdom', '08:00'], ['epcot', undefined]])
    expect(today!.bookings.map((b) => [b.reservation.id, b.earlier])).toEqual([['x', true], ['y', false]])
    expect(tomorrow).toMatchObject({ when: 'Tomorrow', sleep: null, checkOut: { name: 'Animal Kingdom Lodge' } })
  })
})

describe('what was decided', () => {
  it('lists the days still to come with their Lightning Lanes, an open day empty', () => {
    const lane = booking({ kind: 'lightning_lane', park: 'animal_kingdom' })
    const views = [days[0]!, dayView('2027-01-02', 'rest', { parkChosen: false }), { ...days[2]!, reservations: [booking({}), lane] }]
    expect(itinerary(views, '2027-01-02')).toEqual([
      { date: '2027-01-02', places: [], lanes: [] },
      { date: '2027-01-03', places: ['animal_kingdom', 'epcot'], lanes: [lane] },
    ])
  })

  it('drops the timeline’s Lightning Lane to-do only once every Disney park day has one', () => {
    const task: TripTask = { id: 'k', tripId: 't', kind: 'buy', label: 'Buy Multi Pass', dueOn: '2026-12-27', doneOn: null, link: null, lineId: null, sort: 0, generated: true, key: 'lightning_lane' }
    const lane = booking({ kind: 'lightning_lane', park: 'animal_kingdom' })
    const booked = days.map((d) => (d.date === '2027-01-03' ? { ...d, reservations: [lane] } : d))
    expect(tasksStillMeant([task], booked)).toEqual([])
    expect(tasksStillMeant([task], days)).toEqual([task])
    expect(tasksStillMeant([task], [...booked, dayView('2027-01-05', 'epcot')])).toEqual([task])
    expect(tasksStillMeant([task], [...booked, dayView('2027-01-05', 'rest', { parkChosen: false })])).toEqual([task])
    const theirs = { ...task, generated: false }
    expect(tasksStillMeant([theirs], booked)).toEqual([theirs])
  })
})

it('points a map at a park or hotel by name, and nowhere for a rest day', () => {
  expect(placeOnMap('epcot')).toBe('EPCOT, Walt Disney World')
  expect(placeOnMap('epic_universe')).toBe('Epic Universe, Universal Orlando')
  expect(placeOnMap('rest')).toBeNull()
  expect(mapHref('Stella & Co')).toContain('query=Stella%20%26%20Co')
})
