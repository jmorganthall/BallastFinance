/**
 * The trip explorer's options (D68, proposed): the search read from the
 * address, each part of what a trip costs by car, and the ranking, which
 * weighs sleeping between options with the same park days.
 */

import { describe, expect, it } from 'vitest'
import { addDays } from '../dates'
import { calendarMonth } from '../park-data'
import { pointsIndex, type NightCost, type NightGrid, type NightPoints } from '../night-cost'
import type { PlacedResort, Resort } from '../resort'
import { DEFAULT_REFERENCE_PRICES, TripDataError, type ReferencePrice, type TripVehicle } from '../trip'
import { DEFAULT_TRIP_ADD_ONS, type TripAddOns, type UsualTraveler } from '../trip-party'
import {
  exploreOptions,
  explorerEconomy,
  explorerSearchFrom,
  explorerHref,
  explorerRowOffHref,
  explorerVehicle,
  deltaWords,
  lightningLaneParks,
  narrowingChips,
  flatParams,
  optionTripHref,
  partyCosts,
  travelCost,
  NO_ADD_ON_CHANGE,
  addOnsChanged,
  changeAddOn,
  windowChoices,
  withAddOns,
  partyFor,
  partyCount,
  partyCountWords,
  parksWords,
  driveLegs,
  explorerParamsWithout,
  DEFAULT_PARTY_COUNT,
  gridCents,
  tripMarks,
  tripMarksAttr,
  TRIP_MARKS,
  TRIP_MARK_HALVES,
  usualDriveChoice,
  explorerDatesFrom,
  findDayWords,
  findGrid,
  findMonths,
  findMonthsWords,
  startLevels,
  type ExplorerInput,
  type ExplorerSearch,
} from '../trip-option'
import { shapeWindow } from '../trip-shape'

const TODAY = '2026-10-31'
const DEFAULTS = { today: TODAY, horizonMonths: 12, parkDays: { min: 3, max: 4 } }

const PARTY: UsualTraveler[] = [
  { name: 'Josh', band: 'adult', parkHopper: false, driver: false },
  { name: 'Shelby', band: 'adult', parkHopper: false, driver: false },
  { name: 'Ian', band: 'child', parkHopper: true, driver: false },
  { name: 'Baby', band: 'infant', parkHopper: false, driver: false },
]

const price = (key: string): number => DEFAULT_REFERENCE_PRICES.find((p) => p.key === key)!.amountCents

describe('the search, from the address', () => {
  it('is tomorrow to the horizon in the usual shape when the address says nothing', () => {
    const s = explorerSearchFrom({}, DEFAULTS)
    expect(s).toEqual({
      from: '2026-11-01',
      to: '2027-10-31',
      parkDays: { min: 3, max: 4 },
      narrowing: {},
      underCents: null,
      definiteOnly: false,
      sort: 'best',
      addOns: NO_ADD_ON_CHANGE,
      focus: null,
      people: null,
      parks: null,
      drive: null,
      room: null,
      month: null,
    })
  })

  it('reads dates, park days, the chips and a ceiling', () => {
    const s = explorerSearchFrom(
      { from: '2027-03-01', to: '2027-03-31', days: '4', brand: 'disney', area: 'magic_kingdom,epcot', tier: 'deluxe', way: 'monorail', under: '$6,000', definite: '1' },
      DEFAULTS,
    )
    expect(s.parkDays).toEqual({ min: 4, max: 4 })
    expect(s.narrowing).toEqual({ brands: ['disney'], areas: ['magic_kingdom', 'epcot'], tiers: ['deluxe'], modes: ['monorail'] })
    expect(s.underCents).toBe(600_000)
    expect(s.definiteOnly).toBe(true)
  })

  it('refuses what is not a search, in words', () => {
    expect(() => explorerSearchFrom({ from: '2026-10-01' }, DEFAULTS)).toThrow(TripDataError)
    expect(() => explorerSearchFrom({ from: '2027-03-10', to: '2027-03-01' }, DEFAULTS)).toThrow(TripDataError)
    expect(() => explorerSearchFrom({ to: '2028-12-01' }, DEFAULTS)).toThrow(/18 months/)
    expect(() => explorerSearchFrom({ area: 'downtown' }, DEFAULTS)).toThrow(/"downtown" is not a resort area/)
    expect(() => explorerSearchFrom({ under: '12.50' }, DEFAULTS)).toThrow(TripDataError)
    expect(() => explorerSearchFrom({ from: 'March' }, DEFAULTS)).toThrow(TripDataError)
  })
})

describe('what the party costs, the same at every resort', () => {
  const costs = (addOns: Partial<TripAddOns> = {}, prices: readonly ReferencePrice[] = DEFAULT_REFERENCE_PRICES) =>
    partyCosts({ party: PARTY, addOns: { ...DEFAULT_TRIP_ADD_ONS, ...addOns }, referencePrices: prices }, 4, 6)

  it('prices tickets by band, none under 3', () => {
    const tickets = costs().find((p) => p.key === 'tickets')!
    expect(tickets.cents).toBe((2 * price('tickets_adult_per_day') + price('tickets_child_per_day')) * 4)
    expect(tickets.certainty).toBe('predicted')
    expect(tickets.detail).toBe('2 adults at $119.00 and 1 child at $114.00 a day, 4 days')
  })

  it('puts Park Hopper on the tickets the party choice says, never under 3', () => {
    expect(costs({ parkHopper: 'nobody' }).some((p) => p.key === 'park_hopper')).toBe(false)
    expect(costs({ parkHopper: 'everyone' }).find((p) => p.key === 'park_hopper')!.cents).toBe(3 * price('park_hopper_per_ticket'))
    expect(costs({ parkHopper: 'per_person' }).find((p) => p.key === 'park_hopper')!.cents).toBe(price('park_hopper_per_ticket'))
  })

  it('leaves a part with no usual figure out, by name', () => {
    const withoutHopper = DEFAULT_REFERENCE_PRICES.filter((p) => p.key !== 'park_hopper_per_ticket')
    const hopper = costs({ parkHopper: 'everyone' }, withoutHopper).find((p) => p.key === 'park_hopper')!
    expect(hopper.cents).toBeNull()
    expect(hopper.certainty).toBe('unknown')
  })

  it('adds Memory Maker once when on, and food for every guest on every day', () => {
    expect(costs({ memoryMaker: true }).find((p) => p.key === 'memory_maker')!.cents).toBe(price('memory_maker_flat'))
    expect(costs({ memoryMaker: false }).some((p) => p.key === 'memory_maker')).toBe(false)
    expect(costs().find((p) => p.key === 'food')!.cents).toBe(3 * 6 * price('dining_out_of_pocket_per_person_per_day'))
  })
})

describe('Lightning Lane by park', () => {
  const perDay = (c: string) => (c === 'premier' ? 250_00 : c === 'multi_pass' ? 30_00 : 0)
  const mixed: TripAddOns = { ...DEFAULT_TRIP_ADD_ONS, lightningLane: { magic_kingdom: 'premier', epcot: 'multi_pass', hollywood_studios: 'multi_pass', animal_kingdom: 'none' } }

  it('visits each park once before any repeats, the days left over at the dearest parks', () => {
    expect(lightningLaneParks(4, mixed, perDay)).toEqual(['magic_kingdom', 'epcot', 'hollywood_studios', 'animal_kingdom'])
    expect(lightningLaneParks(2, mixed, perDay)).toEqual(['magic_kingdom', 'epcot'])
    expect(lightningLaneParks(5, mixed, perDay)).toEqual(['magic_kingdom', 'epcot', 'hollywood_studios', 'animal_kingdom', 'magic_kingdom'])
  })

  it('prices each park day at its park choice for every guest, and says when the leftover days were assumed', () => {
    const ll = partyCosts({ party: PARTY, addOns: mixed, referencePrices: DEFAULT_REFERENCE_PRICES }, 3, 5).find((p) => p.key === 'lightning_lane')!
    expect(ll.cents).toBe((price('ll_premier_per_person_per_day') + 2 * price('ll_multi_pass_per_person_per_day')) * 3)
    expect(ll.detail).toMatch(/priced at the dearer parks/)
    const four = partyCosts({ party: PARTY, addOns: mixed, referencePrices: DEFAULT_REFERENCE_PRICES }, 4, 6).find((p) => p.key === 'lightning_lane')!
    expect(four.detail).not.toMatch(/dearer/)
    expect(partyCosts({ party: PARTY, addOns: DEFAULT_TRIP_ADD_ONS, referencePrices: DEFAULT_REFERENCE_PRICES }, 4, 6).some((p) => p.key === 'lightning_lane')).toBe(false)
  })
})

describe('getting there by car', () => {
  const car: TripVehicle = { id: 'v1', name: 'Telluride', kind: 'vehicle', state: 'owned', cityMpg: 20, highwayMpg: 26 }

  it('prices fuel at the highway figure and never guesses tolls', () => {
    const [fuel, tolls] = travelCost({
      drive: { miles: 450, minutes: 420, fetchedOn: '2026-10-20' },
      gasPrice: { centsPerGallon: 310, observationDate: '2026-10-27' },
      economy: explorerEconomy(car),
    })
    // 900 miles at 26 mpg is 35 gallons (rounded up), $108.50 at $3.10, then up to the whole dollar.
    expect(fuel!.cents).toBe(10_900)
    expect(fuel!.asOf).toBe('2026-10-20')
    expect(tolls!.cents).toBeNull()
  })

  it('says what is missing when there is no car or no drive', () => {
    expect(travelCost({ drive: null, gasPrice: null, economy: explorerEconomy(null) })[0]!.cents).toBeNull()
  })

  it('drives the car of the newest trip while it is owned, else the only one', () => {
    const other: TripVehicle = { ...car, id: 'v2', name: 'Civic' }
    const trips = [
      { startDate: '2026-03-01', car: { source: 'vehicle' as const, vehicleId: 'v1', seats: 5 } },
      { startDate: '2026-07-01', car: { source: 'vehicle' as const, vehicleId: 'v2', seats: 5 } },
    ]
    expect(explorerVehicle(trips, [car, other])!.id).toBe('v2')
    expect(explorerVehicle(trips, [car, { ...other, state: 'sold' }])!.id).toBe('v1')
    expect(explorerVehicle([], [car, other])).toBeNull()
    expect(explorerVehicle([], [car])!.id).toBe('v1')
  })
})

describe('the options, ranked', () => {
  const resort = (id: string, name: string): PlacedResort => {
    const r: Resort = { id, destination: 'wdw', brand: 'disney', name, tier: 'deluxe', dvc: false }
    return { resort: r, area: 'magic_kingdom', ways: [] }
  }
  /** A grid with one figure a night, every night. */
  const grid = (stay: string, cents: number, certainty: 'typed' | 'rates_week' = 'rates_week'): NightGrid => ({
    stay,
    today: TODAY,
    costOf: (date): NightCost => ({ date, winner: { level: certainty, cents, asOf: TODAY, source: 'test', basis: null }, stale: false, disagrees: null }),
  })
  const input = (over: Partial<ExplorerInput> = {}): ExplorerInput => ({
    search: { from: '2026-11-01', to: '2026-11-30', parkDays: { min: 3, max: 3 }, narrowing: {}, underCents: null, definiteOnly: false, sort: 'best', addOns: NO_ADD_ON_CHANGE, focus: null, people: null, parks: null, drive: null, room: null, month: null },
    stays: [
      { resort: resort('dear', 'Dear Resort'), grid: grid('Dear Resort', 600_00) },
      { resort: resort('cheap', 'Cheap Resort'), grid: grid('Cheap Resort', 200_00) },
    ],
    roadNightCents: 150_00,
    costs: { party: PARTY, addOns: DEFAULT_TRIP_ADD_ONS, referencePrices: DEFAULT_REFERENCE_PRICES, drive: null, gasPrice: null, economy: { state: 'no_car' } },
    stretchMinutes: 240,
    splitWhenFree: true,
    driveMinutes: 450,
    busyness: { crowdLevels: [] },
    daysOff: [],
    blackoutDates: [],
    weights: { busy: 0, price: 2, school: 0 },
    ...over,
  })

  it('prices every window at every resort, totals the known parts and names the rest', () => {
    const r = exploreOptions(input())
    expect(r.resorts).toBe(2)
    expect(r.considered).toBe(r.windows * 2)
    const best = r.top[0]!
    expect(best.resort.resort.id).toBe('cheap')
    expect(best.certainty).toBe('list')
    expect(best.notIncluded).toEqual(['Fuel, there and back', 'Tolls, each way'])
    const known = best.parts.filter((p) => p.cents !== null).reduce((s, p) => s + p.cents!, 0)
    expect(best.totalCents).toBe(known)
    expect(best.varyingCents).toBe(best.parts.find((p) => p.key === 'sleeping')!.cents)
    expect(best.reasons.join(' · ')).toMatch(/in all, .* to sleep/)
  })

  it('keeps every option inside the dates, travel days included, one per stretch of dates', () => {
    const r = exploreOptions(input())
    for (const o of r.top) {
      expect(o.window.startDate >= '2026-11-01').toBe(true)
      expect(o.window.endDate <= '2026-11-30').toBe(true)
    }
    for (const [i, a] of r.top.entries()) for (const b of r.top.slice(i + 1)) expect(a.window.endDate < b.window.startDate || b.window.endDate < a.window.startDate).toBe(true)
  })

  it('gives the best resort for exact dates when the range is one trip long', () => {
    const trip = exploreOptions(input()).top[0]!.window
    const one = exploreOptions(input({ search: { ...input().search, from: trip.startDate, to: trip.endDate } }))
    expect(one.top).toHaveLength(1)
    expect(one.top[0]!.window.startDate).toBe(trip.startDate)
    expect(one.top[0]!.resort.resort.id).toBe('cheap')
  })

  it('leaves out options over the ceiling, and nights not Definite when asked', () => {
    const all = exploreOptions(input())
    const ceiling = all.top[0]!.totalCents! + 1
    const under = exploreOptions(input({ search: { ...input().search, underCents: ceiling } }))
    expect(under.excludedByPrice).toBeGreaterThan(0)
    expect(under.top.every((o) => o.totalCents! <= ceiling)).toBe(true)
    const definite = exploreOptions(input({ search: { ...input().search, definiteOnly: true } }))
    expect(definite.top).toEqual([])
    expect(definite.excludedByCertainty).toBe(definite.considered)
  })

  it("prices a bigger DVC room from the studio's rate by points, Predicted, and a room with no studio to scale from as Unknown (D75)", () => {
    const dvcResort = (id: string, name: string): PlacedResort => ({ ...resort(id, name), resort: { ...resort(id, name).resort, dvc: true } })
    const oneBedroom = { kind: '1br' as const, sleeps: 4, words: '1 bedroom', columns: [1], matched: true, studioColumns: [0] }
    const nights: NightPoints[] = []
    for (let d = '2026-11-01'; d <= '2026-11-30'; d = addDays(d, 1)) nights.push({ resortId: 'cheap', night: d, points: [15, 30], chartYear: 2026, kind: 'dvc' })
    const dvc = { points: pointsIndex(nights, []), ratePerPointCents: 2_200, answers: [] }
    const stays = [
      { resort: dvcResort('cheap', 'Cheap Resort'), room: oneBedroom, grid: grid('Cheap Resort', 200_00) },
      { resort: dvcResort('dear', 'Dear Resort'), room: { ...oneBedroom, studioColumns: [] }, grid: grid('Dear Resort', 600_00) },
    ]
    const search = { ...input().search, room: '1br' as const }
    const r = exploreOptions(input({ stays, dvc, search }))
    const best = r.top[0]!
    expect(best.resort.resort.id).toBe('cheap')
    expect(best.certainty).toBe('predicted')
    expect(best.parts[0]!.cents).toBe(400_00 * best.window.resortNights.length + best.window.roadNights * 150_00)
    expect(best.room.words).toBe('1 bedroom')
    const focus = { firstParkDate: best.window.firstParkDate, parkDays: best.window.parkDays }
    const dear = exploreOptions(input({ stays, dvc, search: { ...search, focus } })).focused.find((o) => o.resort.resort.id === 'dear')!
    expect(dear.parts[0]!.cents).toBeNull()
    // Without the charts there is nothing to scale by.
    expect(exploreOptions(input({ stays, search })).top.every((o) => o.totalCents === null)).toBe(true)
  })

  it('puts the DVC hint beside a DVC resort, never in its total or its rank (D72)', () => {
    const dvcResort = (id: string, name: string): PlacedResort => ({ ...resort(id, name), resort: { ...resort(id, name).resort, dvc: true } })
    const stays = [
      { resort: dvcResort('cheap', 'Cheap Resort'), grid: grid('Cheap Resort', 200_00) },
      { resort: resort('dear', 'Dear Resort'), grid: grid('Dear Resort', 600_00) },
    ]
    const nights: NightPoints[] = []
    for (let d = '2026-11-01'; d <= '2026-11-30'; d = addDays(d, 1)) nights.push({ resortId: 'cheap', night: d, points: [15], chartYear: 2026, kind: 'dvc' })
    const dvc = { points: pointsIndex(nights, []), ratePerPointCents: 2_200, answers: [] }
    const without = exploreOptions(input({ stays }))
    const withHint = exploreOptions(input({ stays, dvc }))
    const strip = (o: { dvc?: unknown }) => {
      const { dvc: _, ...rest } = o
      return rest
    }
    expect(withHint.top.map(strip)).toEqual(without.top.map(strip))
    expect(withHint.choices.map((c) => c.cheapest.totalCents)).toEqual(without.choices.map((c) => c.cheapest.totalCents))
    const best = withHint.top[0]!
    expect(best.resort.resort.id).toBe('cheap')
    expect(best.dvc!.rental).toMatchObject({ points: 15 * best.window.resortNights.length, cents: 15 * best.window.resortNights.length * 2_200, certainty: 'predicted' })
    expect(best.dvc!.availability).toBeNull()
    expect(without.top[0]!.dvc).toBeUndefined()
    const focus = { firstParkDate: best.window.firstParkDate, parkDays: best.window.parkDays }
    const focused = exploreOptions(input({ stays, dvc, search: { ...input().search, focus } })).focused
    expect(focused.find((o) => o.resort.resort.id === 'dear')!.dvc).toBeNull()
    expect(focused.find((o) => o.resort.resort.id === 'cheap')!.dvc!.rental).not.toBeNull()
  })

  it('keeps nothing when no resort is kept', () => {
    expect(exploreOptions(input({ stays: [] })).top).toEqual([])
  })

  describe('narrowing, and what each chip costs', () => {
    const placed = (id: string, name: string, area: PlacedResort['area'], tier: Resort['tier'], monorail: boolean): PlacedResort => {
      const r: Resort = { id, destination: 'wdw', brand: 'disney', name, tier, dvc: false }
      return { resort: r, area, ways: monorail ? [{ mode: 'monorail', place: 'magic_kingdom', transfers: 0 }] : [] }
    }
    const three = [
      { resort: placed('pop', "Disney's Pop Century Resort", 'epcot', 'value', false), grid: grid('Pop', 200_00) },
      { resort: placed('poly', "Disney's Polynesian Village Resort", 'magic_kingdom', 'deluxe', true), grid: grid('Poly', 700_00) },
      { resort: placed('yacht', "Disney's Yacht Club Resort", 'epcot', 'deluxe', false), grid: grid('Yacht', 500_00) },
    ]
    const search = (narrowing: ExplorerInput['search']['narrowing'] = {}) => ({ ...input().search, narrowing })

    it('narrows inside, but prices every resort so the chips can say what they cost', () => {
      const r = exploreOptions(input({ search: search({ areas: ['magic_kingdom'] }), stays: three }))
      expect(r.resorts).toBe(1)
      expect(r.top.every((o) => o.resort.resort.id === 'poly')).toBe(true)
      expect(Object.keys(r.bestByResort).sort()).toEqual(['poly', 'pop', 'yacht'])
      expect(r.bestCents).toBe(r.top[0]!.totalCents)
      // The same party, drive and park days at each resort: only the nightly rate differs ($500, $200, $300 apart).
      const { pop, poly, yacht } = r.bestByResort
      expect(poly! > yacht! && yacht! > pop!).toBe(true)
      expect(3 * (poly! - yacht!)).toBe(2 * (yacht! - pop!))
    })

    it('shows each chip against the cheapest trip now, a tap adding it to its row or taking it out', () => {
      const best = exploreOptions(input({ stays: three })).bestByResort
      const all = three.map((s) => s.resort)
      const open = narrowingChips(search(), all, best)
      const mk = open.find((c) => c.dimension === 'area' && c.value === 'magic_kingdom')!
      expect(mk.on).toBe(false)
      expect(mk.resorts).toBe(1)
      expect(mk.deltaCents).toBe(best.poly! - best.pop!)
      expect(mk.href).toContain('area=magic_kingdom')
      expect(open.find((c) => c.dimension === 'tier' && c.value === 'deluxe')!.deltaCents).toBe(best.yacht! - best.pop!)
      expect(open.find((c) => c.dimension === 'way' && c.value === 'monorail')!.deltaCents).toBe(best.poly! - best.pop!)
      // Chips that keep no resort are left out.
      expect(open.some((c) => c.value === 'espn' || c.value === 'campground' || c.value === 'skyliner')).toBe(false)

      const narrowed = narrowingChips(search({ areas: ['epcot'] }), all, best)
      const epcot = narrowed.find((c) => c.value === 'epcot')!
      expect(epcot.on).toBe(true)
      expect(epcot.deltaCents).toBeNull()
      expect(epcot.href).not.toContain('area=')
      // Against the cheapest in the Epcot area now, deluxe means the Yacht Club.
      expect(narrowed.find((c) => c.value === 'deluxe')!.deltaCents).toBe(best.yacht! - best.pop!)
      // A row takes several picks: adding Magic Kingdom to Epcot widens it, so the cheapest stays Pop Century.
      const mkToo = narrowed.find((c) => c.value === 'magic_kingdom')!
      expect(mkToo.deltaCents).toBe(0)
      expect(mkToo.fromCents).toBe(best.poly)
      expect(mkToo.href).toContain('area=magic_kingdom%2Cepcot')
    })

    it('keeps several tiers at once, and leaves out the one not picked', () => {
      const r = exploreOptions(input({ search: search({ tiers: ['deluxe', 'moderate'] }), stays: three }))
      expect(r.resorts).toBe(2)
      expect(r.choices.every((c) => c.cheapest.resort.resort.id === 'yacht')).toBe(true)
      const parsed = explorerSearchFrom({ tier: 'deluxe,moderate' }, DEFAULTS)
      expect(parsed.narrowing.tiers).toEqual(['deluxe', 'moderate'])
      expect(flatParams({ tier: ['deluxe', 'moderate'], from: '2026-11-01' })).toEqual({ tier: 'deluxe,moderate', from: '2026-11-01' })
    })

    it('writes the search back into the address', () => {
      const s: ExplorerSearch = {
        from: '2027-03-01',
        to: '2027-03-31',
        parkDays: { min: 3, max: 4 },
        narrowing: { areas: ['epcot'], modes: ['skyliner'] },
        underCents: 6000_00,
        definiteOnly: true,
        sort: 'best',
        addOns: NO_ADD_ON_CHANGE,
        focus: null,
        people: null,
        parks: null,
        drive: null,
        room: null,
        month: null,
      }
      expect(explorerHref(s)).toBe('/trips?from=2027-03-01&to=2027-03-31&days=3-4&area=epcot&way=skyliner&under=6000&definite=1#explorer')
      expect(explorerRowOffHref(s, 'way')).toBe('/trips?from=2027-03-01&to=2027-03-31&days=3-4&area=epcot&under=6000&definite=1#explorer')
      expect(explorerSearchFrom({ from: s.from, to: s.to, days: '3-4', area: 'epcot', way: 'skyliner', under: '6000', definite: '1' }, DEFAULTS)).toEqual(s)
    })

    it('says a chip\'s cost in whole dollars, or the same', () => {
      expect(deltaWords(412_00)).toBe('+$412')
      expect(deltaWords(-80_00)).toBe('\u2212$80')
      expect(deltaWords(1850_00)).toBe('+$1,850')
      expect(deltaWords(0)).toBe('same')
    })

    it('starts a trip on the option\'s dates, laid out, named for the month and the resort', () => {
      const o = exploreOptions(input({ stays: three })).top[0]!
      const href = optionTripHref(o)
      expect(href).toContain(`start=${o.window.startDate}&end=${o.window.endDate}&layout=`)
      expect(decodeURIComponent(href)).toMatch(/name=Disney, \w{3} \d{4}, Pop Century Resort#new-trip$/)
    })
  })

  describe('dates first, then the resort (Find, Google Flights style)', () => {
    it('lists sets of dates, each with its cheapest resort and how many fit, none overlapping', () => {
      const r = exploreOptions(input())
      expect(r.choices.length).toBeGreaterThan(0)
      for (const c of r.choices) {
        expect(c.cheapest.resort.resort.id).toBe('cheap')
        expect(c.resorts).toBe(2)
        expect(c.reasons.join(' ')).not.toMatch(/in all/)
      }
      for (const [i, a] of r.choices.entries()) for (const b of r.choices.slice(i + 1)) expect(a.window.endDate < b.window.startDate || b.window.endDate < a.window.startDate).toBe(true)
      expect(r.choices.map((c) => c.score)).toEqual([...r.choices.map((c) => c.score)].sort((a, b) => a - b))
      expect(r.focused).toEqual([])
    })

    it('orders by the whole trip on Cheapest', () => {
      const r = exploreOptions(input({ search: { ...input().search, parkDays: { min: 3, max: 4 }, sort: 'cheapest' } }))
      const totals = r.choices.map((c) => c.cheapest.totalCents!)
      expect(totals).toEqual([...totals].sort((a, b) => a - b))
      // Fewer park days cost less, so the cheapest are the three-day trips.
      expect(r.choices[0]!.window.parkDays).toBe(3)
    })

    it('opens one set of dates with every resort, cheapest first, even past the last day searched', () => {
      const first = exploreOptions(input()).choices[0]!.window
      const focus = { firstParkDate: first.firstParkDate, parkDays: first.parkDays }
      const r = exploreOptions(input({ search: { ...input().search, to: first.firstParkDate, focus } }))
      expect(r.focused.map((o) => o.resort.resort.id)).toEqual(['cheap', 'dear'])
      expect(r.focused.every((o) => o.window.startDate === first.startDate && o.window.endDate === first.endDate)).toBe(true)
      expect(r.choices).toEqual([])
      expect(r.windows).toBe(1)
    })

    it('reads a search\'s own add-ons and lays them over the usual ones', () => {
      const s = explorerSearchFrom({ ll: 'mk-premier,ep-none', hop: 'everyone', mm: 'off' }, DEFAULTS)
      expect(s.addOns).toEqual({ lightningLane: { magic_kingdom: 'premier', epcot: 'none' }, parkHopper: 'everyone', memoryMaker: false })
      const usual: TripAddOns = { ...DEFAULT_TRIP_ADD_ONS, lightningLane: { ...DEFAULT_TRIP_ADD_ONS.lightningLane, epcot: 'multi_pass' } }
      expect(withAddOns(usual, s.addOns)).toEqual({
        memoryMaker: false,
        parkHopper: 'everyone',
        lightningLane: { magic_kingdom: 'premier', epcot: 'none', hollywood_studios: 'none', animal_kingdom: 'none' },
      })
      expect(() => explorerSearchFrom({ ll: 'mk-gold' }, DEFAULTS)).toThrow(/Lightning Lane choice/)
      expect(() => explorerSearchFrom({ mm: 'yes' }, DEFAULTS)).toThrow(/on or off/)
    })

    it('drops a change that sets an add-on back to the usual', () => {
      const changed = changeAddOn(NO_ADD_ON_CHANGE, DEFAULT_TRIP_ADD_ONS, { park: 'epcot', lightningLane: 'multi_pass' })
      expect(addOnsChanged(changed)).toBe(true)
      expect(changeAddOn(changed, DEFAULT_TRIP_ADD_ONS, { park: 'epcot', lightningLane: 'none' })).toEqual(NO_ADD_ON_CHANGE)
      expect(changeAddOn(NO_ADD_ON_CHANGE, DEFAULT_TRIP_ADD_ONS, { memoryMaker: DEFAULT_TRIP_ADD_ONS.memoryMaker })).toEqual(NO_ADD_ON_CHANGE)
    })

    it('prices the whole search with its add-ons', () => {
      const usual = exploreOptions(input()).choices[0]!.cheapest
      const premier = exploreOptions(input({ costs: { ...input().costs, addOns: withAddOns(DEFAULT_TRIP_ADD_ONS, { ...NO_ADD_ON_CHANGE, lightningLane: { magic_kingdom: 'premier' } }) } }))
        .choices[0]!.cheapest
      expect(premier.totalCents! - usual.totalCents!).toBe(3 * price('ll_premier_per_person_per_day'))
    })

    it('writes opened dates and add-ons into the address and reads them back', () => {
      const s: ExplorerSearch = {
        ...input().search,
        sort: 'cheapest',
        addOns: { lightningLane: { animal_kingdom: 'multi_pass' }, parkHopper: null, memoryMaker: true },
        focus: { firstParkDate: '2026-11-12', parkDays: 3 },
      }
      const href = explorerHref(s)
      expect(href).toBe('/trips/window?from=2026-11-01&to=2026-11-30&days=3&sort=cheapest&ll=ak-multi&mm=on&park=2026-11-12&pd=3')
      expect(explorerSearchFrom(Object.fromEntries(new URLSearchParams(href.split('?')[1])), DEFAULTS)).toEqual(s)
      expect(explorerHref(s, { focus: null })).toBe('/trips?from=2026-11-01&to=2026-11-30&days=3&sort=cheapest&ll=ak-multi&mm=on#explorer')
      expect(windowChoices([], 'best', 10)).toEqual([])
    })

    it('prices each day a trip can leave on at its cheapest trip that fits the picks, like a price calendar', () => {
      const r = exploreOptions(input())
      const starts = Object.keys(r.byStart)
      expect(starts.length).toBeGreaterThan(0)
      for (const start of starts) {
        const cheapestHere = Math.min(...r.choices.filter((c) => c.window.startDate === start).map((c) => c.cheapest.totalCents!))
        if (Number.isFinite(cheapestHere)) expect(r.byStart[start]!.cents).toBeLessThanOrEqual(cheapestHere)
      }
      // Leaving out the cheap resort raises every day's figure.
      const dearOnly = exploreOptions(input({ search: { ...input().search, narrowing: { resortIds: ['dear'] } } }))
      for (const start of Object.keys(dearOnly.byStart)) expect(dearOnly.byStart[start]!.cents).toBeGreaterThanOrEqual(r.byStart[start]!.cents)
    })

    it("names the drive choice the household's rules come to, so Find shows it as the default", () => {
      const at = (driveMinutes: number | null, splitWhenFree: boolean, min: number, max = min) =>
        usualDriveChoice({ driveMinutes, stretchMinutes: 300, splitWhenFree, parkDays: { min, max } })
      expect(at(null, true, 4)).toBeNull()
      // Inside one easy stretch: no night on the road.
      expect(at(240, true, 4)).toBe('straight')
      // Over two stretches: a night each way, however long the trip.
      expect(at(660, false, 3)).toBe('both')
      // Between one and two stretches: split only when the household likes to, and home only on a long trip.
      expect(at(420, false, 4)).toBe('straight')
      expect(at(420, true, 3)).toBe('up')
      expect(at(420, true, 5)).toBe('both')
      // A search whose shortest and longest trips drive differently has no single usual.
      expect(at(420, true, 3, 5)).toBeNull()
    })

    it('marks each half of a day, morning on top, and writes the trip for the page', () => {
      // A split drive down needed by school: leave in the evening, the morning leg, then the parks.
      const down = tripMarks([
        { date: '2027-01-02', role: 'leave_evening' },
        { date: '2027-01-03', role: 'quick_park' },
        { date: '2027-01-04', role: 'park' },
        { date: '2027-01-05', role: 'travel' },
      ])
      expect(down.map((d) => d.mark)).toEqual(['evening', 'arrive', 'park', 'travel'])
      expect(tripMarksAttr(down)).toBe('2027-01-02:evening 2027-01-03:arrive 2027-01-04:park 2027-01-05:travel')
      // A night each way: leave in the evening, a travel day, the parks, the last one ending on the road.
      const both = tripMarks([
        { date: '2027-01-01', role: 'leave_evening' },
        { date: '2027-01-02', role: 'travel' },
        { date: '2027-01-03', role: 'park' },
        { date: '2027-01-04', role: 'quick_park' },
        { date: '2027-01-05', role: 'travel' },
      ])
      expect(both.map((d) => d.mark)).toEqual(['evening', 'travel', 'park', 'depart', 'travel'])
      expect(TRIP_MARK_HALVES.evening).toEqual({ morning: null, evening: 'travel' })
      expect(TRIP_MARK_HALVES.arrive).toEqual({ morning: 'travel', evening: 'park' })
      expect(TRIP_MARK_HALVES.depart).toEqual({ morning: 'park', evening: 'travel' })
      // Tailwind reads an underscore in group-data-[trip-mark=...] as a space, so a mark never holds one.
      for (const m of TRIP_MARKS) expect(m).toMatch(/^[a-z-]+$/)
    })

    it("carries each start's whole trip, travel and park days, so the grid can show what the price is for", () => {
      const r = exploreOptions(input())
      for (const [start, price] of Object.entries(r.byStart)) {
        expect(price.trip[0]!.date).toBe(start)
        expect(['travel', 'evening']).toContain(price.trip[0]!.mark)
        expect(price.trip[price.trip.length - 1]!.mark).toBe('travel')
        // The full park days are the window's; a quick day each side is on top of them.
        const full = price.trip.filter((d) => d.mark === 'park')
        expect(full).toHaveLength(price.window.parkDays)
        expect(full[0]!.date).toBe(price.window.firstParkDate)
        const quick = price.trip.filter((d) => d.mark === 'arrive' || d.mark === 'depart')
        for (const q of quick) expect(Object.values(TRIP_MARK_HALVES[q.mark])).toContain('park')
      }
    })
  })
})

describe('Find follows every pick', () => {
  it('counts people like Google Flights, keeping the usual people band by band', () => {
    const s = explorerSearchFrom({ adults: '2', kids: '2', under3: '0' }, DEFAULTS)
    expect(s.people).toEqual({ adults: 2, children: 2, infants: 0 })
    expect(explorerSearchFrom({}, DEFAULTS).people).toBeNull()
    expect(() => explorerSearchFrom({ adults: '0', kids: '2' }, DEFAULTS)).toThrow(TripDataError)
    expect(() => explorerSearchFrom({ adults: '2', kids: '12' }, DEFAULTS)).toThrow(TripDataError)

    const party = partyFor(s.people, PARTY)
    expect(party.map((t) => t.name)).toEqual(['Josh', 'Shelby', 'Ian', 'Child 2'])
    expect(partyCount(party)).toEqual({ adults: 2, children: 2, infants: 0 })
    expect(partyFor(null, PARTY)).toEqual(PARTY)
    // Nobody usual and no count: two adults, so tickets and food are never left at nothing.
    expect(partyCount(partyFor(null, []))).toEqual(DEFAULT_PARTY_COUNT)
    expect(partyCountWords({ adults: 2, children: 1, infants: 1 })).toBe('2 adults, 1 child, 1 under 3')
  })

  it('puts park days, and so Lightning Lane, only at the parks picked', () => {
    const premierAll: TripAddOns = { ...DEFAULT_TRIP_ADD_ONS, lightningLane: { magic_kingdom: 'premier', epcot: 'premier', hollywood_studios: 'multi_pass', animal_kingdom: 'none' } }
    const perDay = (c: string) => (c === 'premier' ? 250_00 : c === 'multi_pass' ? 30_00 : 0)
    expect(lightningLaneParks(3, premierAll, perDay, ['magic_kingdom'])).toEqual(['magic_kingdom', 'magic_kingdom', 'magic_kingdom'])
    const mkOnly = partyCosts({ party: PARTY, addOns: premierAll, referencePrices: DEFAULT_REFERENCE_PRICES, parks: ['magic_kingdom'] }, 3, 5).find((p) => p.key === 'lightning_lane')!
    expect(mkOnly.cents).toBe(3 * price('ll_premier_per_person_per_day') * 3)
    const akOnly = partyCosts({ party: PARTY, addOns: premierAll, referencePrices: DEFAULT_REFERENCE_PRICES, parks: ['animal_kingdom'] }, 3, 5)
    expect(akOnly.some((p) => p.key === 'lightning_lane')).toBe(false)

    const s = explorerSearchFrom({ parks: 'mk' }, DEFAULTS)
    expect(s.parks).toEqual(['magic_kingdom'])
    expect(parksWords(s.parks)).toBe('Magic Kingdom only')
    expect(parksWords(null)).toBe('All parks')
    expect(() => explorerSearchFrom({ parks: 'disneyland' }, DEFAULTS)).toThrow(TripDataError)
  })

  it('drives straight through, or stops for a night on the way down, or each way, as the search says', () => {
    const base = { firstParkDate: '2027-03-10', parkDays: 4, driveMinutes: 540, stretchMinutes: 300, splitWhenFree: true, isSchoolDay: () => false, isCantGo: () => false }
    expect(shapeWindow(base).roadNights).toBe(1)
    const straight = shapeWindow({ ...base, legs: driveLegs('straight') })
    expect([straight.down, straight.home, straight.roadNights]).toEqual(['full', 'full', 0])
    const up = shapeWindow({ ...base, legs: driveLegs('up') })
    expect([up.down, up.home, up.roadNights]).toEqual(['split', 'full', 1])
    const both = shapeWindow({ ...base, splitWhenFree: false, legs: driveLegs('both') })
    expect([both.down, both.home, both.roadNights]).toEqual(['split', 'split', 2])
    expect(driveLegs(null)).toBeNull()
    expect(explorerSearchFrom({ stop: 'up' }, DEFAULTS).drive).toBe('up')
    expect(() => explorerSearchFrom({ stop: 'fly' }, DEFAULTS)).toThrow(TripDataError)
  })

  it('writes people, parks and the drive into the address and keeps them through a chip', () => {
    const s: ExplorerSearch = { ...explorerSearchFrom({ from: '2026-11-01', to: '2026-11-30', days: '3' }, DEFAULTS), people: { adults: 2, children: 1, infants: 0 }, parks: ['magic_kingdom', 'epcot'], drive: 'up' }
    expect(explorerHref(s)).toBe('/trips?from=2026-11-01&to=2026-11-30&days=3&adults=2&kids=1&under3=0&parks=mk%2Cep&stop=up#explorer')
    expect(explorerSearchFrom(Object.fromEntries(explorerParamsWithout(s, [])), DEFAULTS)).toEqual(s)
    expect(explorerParamsWithout(s, ['parks']).some(([k]) => k === 'parks')).toBe(false)
  })
})

describe('the date grid', () => {
  const w = (d: string) => ({ firstParkDate: d, parkDays: 3 })
  const search = { from: '2026-11-02', to: '2027-01-20', month: null }

  it('shows three months from the month of the first day, and pages three at a time inside the dates searched', () => {
    const wide = { from: '2026-11-02', to: '2027-10-31', month: null }
    expect(findMonths(wide)).toEqual({ months: ['2026-11', '2026-12', '2027-01'], earlier: null, later: '2027-02' })
    expect(findMonths({ ...wide, month: '2027-02' })).toEqual({ months: ['2027-02', '2027-03', '2027-04'], earlier: '2026-11', later: '2027-05' })
    // The last page ends on the month of the last day, and Earlier comes back to the first month, never before it.
    expect(findMonths({ ...wide, month: '2027-08' })).toEqual({ months: ['2027-08', '2027-09', '2027-10'], earlier: '2027-05', later: null })
    expect(findMonths({ ...wide, month: '2027-07' }).later).toBe('2027-08')
    expect(findMonths({ ...wide, month: '2026-12' }).earlier).toBe('2026-11')
    // A month outside the dates is moved back in, so an old address still shows the search.
    expect(findMonths({ ...wide, month: '2026-01' }).months[0]).toBe('2026-11')
    expect(findMonths({ ...wide, month: '2029-01' }).months[0]).toBe('2027-08')
    // Dates shorter than three months still show three, from the first, with nowhere to page.
    expect(findMonths({ from: '2027-03-05', to: '2027-03-20', month: null })).toEqual({ months: ['2027-03', '2027-04', '2027-05'], earlier: null, later: null })
  })

  it('reads the month from the address, writes it back, and refuses one that is not a month', () => {
    expect(explorerDatesFrom({ from: '2026-11-02', month: '2027-02' }, DEFAULTS)).toEqual({ from: '2026-11-02', to: '2027-10-31', month: '2027-02' })
    const s = explorerSearchFrom({ from: '2026-11-02', to: '2027-06-30', days: '3', month: '2027-02' }, DEFAULTS)
    expect(s.month).toBe('2027-02')
    expect(explorerHref(s)).toBe('/trips?from=2026-11-02&to=2027-06-30&days=3&month=2027-02#explorer')
    expect(explorerHref(s, { month: '2027-05' })).toContain('month=2027-05')
    expect(explorerSearchFrom(Object.fromEntries(explorerParamsWithout(s, [])), DEFAULTS)).toEqual(s)
    // Paging keeps the dates searched.
    expect(explorerSearchFrom(Object.fromEntries(new URLSearchParams(explorerHref(s, { month: '2027-05' }).split('?')[1]!.replace(/#.*$/, ''))), DEFAULTS)).toMatchObject({ from: s.from, to: s.to, month: '2027-05' })
    expect(() => explorerSearchFrom({ month: 'March' }, DEFAULTS)).toThrow(/like 2027-03/)
    expect(() => explorerSearchFrom({ month: '2027-13' }, DEFAULTS)).toThrow(TripDataError)
  })

  it('says the months shown in words', () => {
    expect(findMonthsWords(['2027-03', '2027-04', '2027-05'])).toBe('March to May 2027')
    expect(findMonthsWords(['2026-12', '2027-01', '2027-02'])).toBe('December 2026 to February 2027')
  })

  it('marks the low third of every price the search found, not only the months on screen', () => {
    const levelOf = startLevels({
      '2026-11-02': { cents: 300_000, trip: [], window: w('2026-11-03') },
      '2026-11-03': { cents: 400_000, trip: [], window: w('2026-11-04') },
      '2027-04-04': { cents: 500_000, trip: [], window: w('2027-04-05') },
    })
    expect([300_000, 400_000, 500_000].map(levelOf)).toEqual(['low', 'typical', 'high'])
    expect(startLevels({ '2026-11-02': { cents: 300_000, trip: [], window: w('2026-11-03') } })(300_000)).toBe('typical')
  })

  it('lays each month out as the park calendar does, with the cheapest trip on the days inside the search, how busy and school in words', () => {
    const byStart = {
      '2026-11-02': { cents: 300_000, trip: [], window: w('2026-11-03') },
      '2026-11-03': { cents: 400_000, trip: [], window: w('2026-11-04') },
      '2026-11-04': { cents: 500_000, trip: [], window: w('2026-11-05') },
    }
    const nov = calendarMonth({
      month: '2026-11',
      weather: [],
      hours: [],
      busyness: { crowdLevels: [{ destination: 'wdw', date: '2026-11-02', park: 'other', level: 7, source: 'queue_times', fetchedOn: '2026-10-20' }] },
      daysOff: [{ date: '2026-11-03', label: 'Election Day' }],
      schoolYearDays: [
        { schoolYear: '2026-27', which: 'first', date: '2026-08-12' },
        { schoolYear: '2026-27', which: 'last', date: '2027-05-28' },
      ],
      holidays: [],
      blackouts: [{ from: '2026-11-04', to: '2026-11-04', label: 'Work trip' }],
      today: TODAY,
    })
    const [month] = findGrid(byStart, search, [nov])
    expect(month!.words).toBe('November 2026')
    const days = month!.weeks.flat().filter((d) => d !== null)
    // November 1st, 2026 is a Sunday: no padding, and the first is before the search.
    expect(month!.weeks[0]![0]!.cell.date).toBe('2026-11-01')
    expect(days[0]!).toMatchObject({ inSearch: false, price: null, level: null })
    expect(days[0]!.words).toBe('Sunday Nov 1, outside the dates searched · how busy not known yet · no school, a weekend')
    expect(days.slice(1, 4).map((d) => d.level)).toEqual(['low', 'typical', 'high'])
    expect(days[1]!.price!.window.firstParkDate).toBe('2026-11-03')
    expect(days[1]!.words).toBe('Leave Monday Nov 2, from $3,000.00, among the cheapest · how busy 7, busy · a school day')
    expect(days[2]!.words).toBe('Leave Tuesday Nov 3, from $4,000.00 · how busy not known yet · no school: Election Day')
    expect(days[3]!.words).toContain('cannot go: Work trip')
    expect(days[4]!).toMatchObject({ inSearch: true, price: null })
    expect(days[4]!.words).toBe('Thursday Nov 5, no trip priced leaving this day · how busy not known yet · a school day')
    expect(findDayWords({ cell: days[4]!.cell, price: null, level: null, inSearch: true })).toBe(days[4]!.words)
  })

  it('writes a price small enough for a cell', () => {
    expect(gridCents(41_249)).toBe('$412')
    expect(gridCents(420_000)).toBe('$4.2k')
    expect(gridCents(500_000)).toBe('$5k')
  })
})
