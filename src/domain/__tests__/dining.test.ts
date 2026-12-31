import { describe, expect, it } from 'vitest'
import { diningDays, diningOpensOn, diningTables, isBooked, parseHardestTables, parseTableOpenings, whenToLook } from '../dining'
import { needsPark, type TripDay, type TripPark, type TripReservation } from '../trip-plan'

// Entries as supapark.com/api/agent/tools answered on 2026-12-27, a few kept, some fields and hours left out.
const HARDEST = {
  tool: 'get_hardest_dining_reservations',
  as_of: '2026-12-27T04:10:04.166Z',
  quality_state: 'ok',
  items: [
    { rank: 1, restaurant: "Oga's Cantina", slug: 'oga-s-cantina', park: 'hs', park_name: 'Hollywood Studios', tier: 'Very Hard', open_rate: '<1%', drops_30d: 39 },
    { rank: 4, restaurant: 'The Cake Bake Shop® Restaurant by Gwendolyn Rogers', slug: 'the-cake-bake-shop-restaurant-by-gwendolyn-rogers', park: null, park_name: null, tier: 'Very Hard', open_rate: null, drops_30d: 1046 },
    { rank: 10, restaurant: 'Nomad Lounge', slug: 'nomad-lounge', park: 'ak', park_name: 'Animal Kingdom', tier: 'Moderate', open_rate: '43%', drops_30d: 939 },
  ],
}
const hours = (...top: [number, number][]) => ({ n: 100, top_hours: top.map(([hour_24, share_pct]) => ({ hour: '', hour_24, n: 1, share_pct })) })
const OPENINGS = {
  tool: 'get_dining_drop_odds',
  data: [
    { restaurant_slug: 'nomad-lounge', name: 'Nomad Lounge', park: 'ak', openings_first_seen_by_hour: { weekday: hours([9, 12], [14, 9], [15, 7], [10, 7]), weekend: hours([12, 8], [13, 8], [11, 7]) }, typical_open: { gone_within_minutes_median: 30 } },
    { restaurant_slug: 'yak-yeti-restaurant', name: 'Yak & Yeti™ Restaurant', park: 'ak', openings_first_seen_by_hour: { weekday: hours([11, 8], [12, 7], [16, 7]), weekend: hours([10, 8], [11, 7], [15, 7]) }, typical_open: { gone_within_minutes_median: 32.7 } },
    { restaurant_slug: 'tiffins-restaurant', name: 'Tiffins Restaurant', park: 'ak', openings_first_seen_by_hour: { weekday: hours([9, 21], [11, 15], [15, 13], [0, 13]), weekend: null }, typical_open: null },
    { restaurant_slug: 'ohana', name: "'Ohana", park: 'resort-hotels', openings_first_seen_by_hour: null, typical_open: null },
  ],
}
const tables = diningTables(parseHardestTables(HARDEST).rows, parseTableOpenings(OPENINGS).rows)
const said = (slug: string) => whenToLook(named(slug))?.replaceAll('\u00a0', ' ') ?? null
const named = (slug: string) => tables.find((t) => t.slug === slug)!

describe("SupaPark's dining figures", () => {
  it('reads both lists as one, a restaurant once, hardest first', () => {
    expect(tables.map((t) => [t.slug, t.park, t.tier])).toEqual([
      ['oga-s-cantina', 'hollywood_studios', 'very_hard'],
      ['the-cake-bake-shop-restaurant-by-gwendolyn-rogers', null, 'very_hard'],
      ['nomad-lounge', 'animal_kingdom', 'moderate'],
      ['yak-yeti-restaurant', 'animal_kingdom', null],
      ['tiffins-restaurant', 'animal_kingdom', null],
      ['ohana', null, null],
    ])
    expect(named('nomad-lounge').foundRate).toBe('43%')
  })

  it('says when to look, and does not make a best hour of one hardly better than the rest', () => {
    expect(said('nomad-lounge')).toBe('Tables come back most often around 9 AM, 2 PM or 3 PM on weekdays; 12 PM, 1 PM or 11 AM on weekends. Half are gone within 30 minutes.')
    expect(said('yak-yeti-restaurant')).toBe('Tables come back all day, slightly more around 11 AM, 12 PM or 4 PM on weekdays; 10 AM, 11 AM or 3 PM on weekends. Half are gone within 33 minutes.')
    expect(said('tiffins-restaurant')).toBe('Tables come back most often around 9 AM, 11 AM or 3 PM on weekdays.')
    expect(said('ohana')).toBeNull()
    expect(said('oga-s-cantina')).toBeNull()
  })

  it('leaves out an entry it cannot read, and says when the whole answer is something else', () => {
    expect(parseHardestTables({ items: [{ slug: 'x' }, { ...HARDEST.items[0], tier: 'Impossible' }, HARDEST.items[2]] }).rows.map((r) => r.slug)).toEqual(['nomad-lounge'])
    expect(parseHardestTables({ quality_state: 'unavailable', reason: 'x' })).toEqual({ rows: [], reason: 'SupaPark did not answer with a list of restaurants.' })
    expect(parseTableOpenings(null).reason).toBe('SupaPark did not say when tables come back.')
    expect(parseHardestTables({ items: [] }).reason).not.toBeNull()
  })
})

describe('when Disney opens dining', () => {
  const trip = { startDate: '2027-03-01' }
  const resort = { travel: 'drive', lodging: 'disney_resort', lightningLane: 'none', dining: 'out_of_pocket', parkDays: 4 } as const
  const stay = (checkIn: string, checkOut: string, brand: 'disney' | 'universal') => ({ id: checkIn, tripId: 't', name: 'H', checkIn, checkOut, brand })

  it('is 60 days ahead of each date for a stay elsewhere', () => {
    expect(diningOpensOn('2027-03-05', trip, { ...resort, lodging: 'rental' })).toBe('2027-01-04')
    expect(diningOpensOn('2027-03-05', trip, null)).toBe('2027-01-04')
  })
  it('is 60 days before check-in for the first ten nights at a Disney hotel, and the booked hotel is what counts', () => {
    expect(diningOpensOn('2027-03-05', trip, resort)).toBe('2026-12-31')
    const stays = [stay('2027-03-01', '2027-03-03', 'universal'), stay('2027-03-03', '2027-03-20', 'disney')]
    expect(diningOpensOn('2027-03-02', trip, resort, stays)).toBe('2027-01-01')
    expect(diningOpensOn('2027-03-13', trip, resort, stays)).toBe('2027-01-02')
    expect(diningOpensOn('2027-03-14', trip, resort, stays)).toBe('2027-01-13')
    expect(diningOpensOn('2027-03-05', trip, resort, [stay('2027-03-01', '2027-03-08', 'universal')])).toBe('2027-01-04')
  })
})

describe('the days', () => {
  const day = (date: string, park: TripPark, parkChosen = true): TripDay => ({ id: date, tripId: 't', date, park, plan: { notes: '', ropeDrop: false, parkChosen }, sort: 0 })
  const table = (date: string, name: string, kind: TripReservation['kind'] = 'dining'): TripReservation => ({ id: name, tripId: 't', date, time: null, kind, name, park: null, confirmation: null, party: 2, perPersonCents: null, lineId: null, note: null })
  const days = diningDays({
    trip: { startDate: '2027-01-02' },
    choices: null,
    stays: [],
    tables,
    undecided: needsPark,
    today: '2027-01-03',
    days: [day('2027-01-02', 'epcot'), day('2027-01-03', 'animal_kingdom'), day('2027-01-04', 'rest', false), day('2027-01-05', 'epic_universe'), day('2027-01-06', 'magic_kingdom')],
    reservations: [table('2027-01-03', 'nomad lounge '), table('2027-01-03', 'Multi Pass', 'lightning_lane'), table('2027-01-04', "'Ohana")],
  })

  it("shows each day still to come its own park's restaurants, and the hotels apart", () => {
    expect(days.map((d) => d.date)).toEqual(['2027-01-03', '2027-01-04', '2027-01-05', '2027-01-06'])
    expect(days[0]!.inParks.map((g) => [g.park, g.tables.map((t) => t.slug)])).toEqual([['animal_kingdom', ['nomad-lounge', 'yak-yeti-restaurant', 'tiffins-restaurant']]])
    expect(days[0]!.outside.map((t) => t.slug)).toEqual(['the-cake-bake-shop-restaurant-by-gwendolyn-rogers', 'ohana'])
    expect(days[1]).toMatchObject({ undecided: true, inParks: [] })
    expect(days[2]).toMatchObject({ atUniversal: true, inParks: [], undecided: false })
    expect(days[3]!.inParks).toEqual([{ park: 'magic_kingdom', tables: [] }])
  })

  it('lists each park of a Park Hopper day, in the order they are visited', () => {
    const hop = day('2027-01-06', 'magic_kingdom')
    const [only] = diningDays({
      trip: { startDate: '2027-01-06' },
      choices: null,
      days: [{ ...hop, plan: { ...hop.plan, alsoParks: ['animal_kingdom'] } }],
      stays: [],
      reservations: [],
      tables: diningTables(parseHardestTables(HARDEST).rows, []),
      undecided: () => false,
      today: '2026-12-27',
    })
    expect(only!.parks).toEqual(['magic_kingdom', 'animal_kingdom'])
    expect(only!.inParks.map((g) => [g.park, g.tables.map((t) => t.slug)])).toEqual([
      ['magic_kingdom', []],
      ['animal_kingdom', ['nomad-lounge']],
    ])
  })

  it('knows a table already booked, and no other kind of booking', () => {
    expect(days[0]!.booked.map((r) => r.name)).toEqual(['nomad lounge '])
    expect(isBooked(days[0]!, named('nomad-lounge'))).toBe(true)
    expect(isBooked(days[0]!, named('tiffins-restaurant'))).toBe(false)
  })
})
