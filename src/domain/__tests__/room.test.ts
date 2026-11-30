/**
 * Room type, first-class (D75, proposed): which chart column each DVC room
 * is, matched against the DVC API's own points; a resort's room for a
 * search; and Find's Room pick in the address.
 */

import { describe, expect, it } from 'vitest'
import {
  cheapestColumn,
  dvcRoomMap,
  dvcRoomWords,
  explorerHref,
  explorerSearchFrom,
  parseDvcSku,
  pointsIndex,
  roomCashGrid,
  roomKindFrom,
  roomMapRows,
  stayRoom,
  type DvcAvailabilityRow,
  type DvcRoom,
  type NightGrid,
  type NightPoints,
  type RoomMapAnswer,
} from '@/domain'

const BLT = 'wdw-bay-lake-tower'
const resortOf = (code: string) => (code === 'BLT' ? BLT : null)

// Three columns a night: a Duo studio, a studio and a 1 bedroom, as a chart might lay them out.
const night = (date: string, points: number[]): NightPoints => ({ resortId: BLT, night: date, points, chartYear: 2027, kind: 'dvc' })
const charts = pointsIndex(
  [night('2027-06-06', [8, 14, 27]), night('2027-06-07', [8, 14, 27]), night('2027-06-08', [10, 16, 31]), night('2027-06-13', [9, 15, 29]), night('2027-06-14', [9, 15, 29])],
  [],
)

const row = (sku: string, points: number | null, resortCode = 'BLT'): DvcAvailabilityRow => ({
  sku: parseDvcSku(sku),
  resortCode,
  availabilityLevel: 'partial',
  available: true,
  points,
  standardDollars: null,
})
const answer = (firstNight: string, lastNight: string, nights: number, rows: DvcAvailabilityRow[]): RoomMapAnswer => ({
  stay: { firstNight, lastNight, checkOut: '2099-01-01', nights },
  read: { rows, unknown: [] },
})

describe('the room map', () => {
  // Jun 6-8: 8+8+10 = 26, 14+14+16 = 44, 27+27+31 = 85. Jun 13-14: 18, 30, 58.
  const week1 = answer('2027-06-06', '2027-06-08', 3, [row('BLT-DUO-STD', 26), row('BLT-STU-SV', 44), row('BLT-1BR-LV', 85), row('BLT-2BR-STD', 999)])
  const week2 = answer('2027-06-13', '2027-06-14', 2, [row('BLT-DUO-STD', 18), row('BLT-STU-SV', 30), row('BLT-1BR-LV', 58), row('BLT-2BR-STD', 120)])

  it('matches each room to the column whose nights add up to its points', () => {
    const map = dvcRoomMap([week1, week2], charts, resortOf)
    const of = (sku: string) => map.find((r) => r.sku === sku)!
    expect(of('BLT-DUO-STD')).toMatchObject({ kind: 'standard', sleeps: 2, column: 0, match: 'matched', votes: 2, voters: 2, view: 'STD' })
    expect(of('BLT-STU-SV')).toMatchObject({ kind: 'standard', sleeps: 4, column: 1, match: 'matched' })
    expect(of('BLT-1BR-LV')).toMatchObject({ kind: '1br', sleeps: 4, column: 2, match: 'matched' })
    expect(of('BLT-2BR-STD')).toMatchObject({ kind: '2br', column: null, match: 'no_match', votes: 0, voters: 2 })
    expect(dvcRoomWords(of('BLT-STU-SV'))).toBe('Studio, SV')
  })

  it('says unsure when two columns fit as often, and keeps no column', () => {
    const flat = pointsIndex([night('2027-06-06', [14, 14])], [])
    const map = dvcRoomMap([answer('2027-06-06', '2027-06-06', 1, [row('BLT-STU-SV', 14)])], flat, resortOf)
    expect(map[0]).toMatchObject({ match: 'unsure', column: null })
  })

  it('needs at least half the answers to agree, and never votes without a chart for every night', () => {
    // Week 1 agrees with column 1, a stay with no chart cannot vote, a third answer disagrees: one of two, still half.
    const odd = answer('2027-06-13', '2027-06-14', 2, [row('BLT-STU-SV', 99)])
    const uncharted = answer('2027-07-01', '2027-07-02', 2, [row('BLT-STU-SV', 30)])
    const map = dvcRoomMap([week1, odd, uncharted], charts, resortOf)
    expect(map.find((r) => r.sku === 'BLT-STU-SV')).toMatchObject({ match: 'matched', column: 1, votes: 1, voters: 2 })
    expect(dvcRoomMap([uncharted], charts, resortOf)[0]).toMatchObject({ match: 'not_charted', column: null, voters: 0 })
  })

  it('leaves out a resort Find has none for, and a room with no points', () => {
    const map = dvcRoomMap([answer('2027-06-06', '2027-06-08', 3, [row('AUL-STU-SV', 44, 'AUL'), row('BLT-STU-SV', null)])], charts, resortOf)
    expect(map.map((r) => r.sku)).toEqual(['BLT-STU-SV'])
    expect(map[0]).toMatchObject({ match: 'not_charted', voters: 0 })
  })
})

describe("a resort's room for a search", () => {
  const map: DvcRoom[] = dvcRoomMap(
    [answer('2027-06-06', '2027-06-08', 3, [row('BLT-DUO-STD', 26), row('BLT-STU-SV', 44), row('BLT-1BR-LV', 85)])],
    charts,
    resortOf,
  )
  const hotel = { id: 'wdw-pop-century', dvc: false }
  const blt = { id: BLT, dvc: true }

  it('gives a hotel its standard room, sleeping 4, and nothing bigger', () => {
    expect(stayRoom(hotel, null, 3, map)).toMatchObject({ kind: 'standard', sleeps: 4, words: 'Standard room', columns: [] })
    expect(stayRoom(hotel, 'standard', 4, map)).not.toBeNull()
    expect(stayRoom(hotel, null, 5, map)).toBeNull()
    expect(stayRoom(hotel, '1br', 2, map)).toBeNull()
  })

  it('with no pick, takes the smallest kind with a matched room that sleeps everyone', () => {
    // Two fit a Duo studio as well as a studio: both columns, and the cheaper is priced.
    expect(stayRoom(blt, null, 2, map)).toMatchObject({ kind: 'standard', words: 'Studio', sleeps: 2, columns: [0, 1], matched: true })
    // Three do not fit the Duo studio.
    expect(stayRoom(blt, null, 3, map)).toMatchObject({ kind: 'standard', sleeps: 4, columns: [1] })
    // The studio cash rate is the studio that sleeps 4, never the Duo.
    expect(stayRoom(blt, '1br', 3, map)!.studioColumns).toEqual([1])
    expect(stayRoom(hotel, null, 3, map)!.studioColumns).toEqual([])
    // Five fit no studio or 1 bedroom here, and no 2 bedroom is matched: left out.
    expect(stayRoom(blt, null, 5, map)).toBeNull()
  })

  it('takes the picked kind only', () => {
    expect(stayRoom(blt, '1br', 3, map)).toMatchObject({ kind: '1br', words: '1 bedroom', columns: [2] })
    expect(stayRoom(blt, '2br', 3, map)).toBeNull()
  })

  it('stands a studio in at column 0 where no room is matched yet, as Find priced before rooms', () => {
    expect(stayRoom(blt, null, 3, [])).toMatchObject({ kind: 'standard', columns: [0], matched: false })
    expect(stayRoom(blt, null, 5, [])).toBeNull()
    expect(stayRoom(blt, '1br', 3, [])).toBeNull()
  })

  it('prices the cheapest of the columns over the nights, or nothing when a night has no chart', () => {
    const charted = charts.byResort.get(BLT)
    expect(cheapestColumn(['2027-06-06', '2027-06-07'], [1, 2], charted)).toEqual({ column: 1, points: 28 })
    expect(cheapestColumn(['2027-06-06', '2027-06-09'], [1, 2], charted)).toBeNull()
    expect(cheapestColumn([], [1], charted)).toBeNull()
  })
})

describe('the Room pick in the address', () => {
  const DEFAULTS = { today: '2026-10-15', horizonMonths: 12, parkDays: { min: 3, max: 4 } }

  it('reads room= and writes it back; no pick is the cheapest that fits', () => {
    expect(roomKindFrom(undefined)).toBeNull()
    expect(roomKindFrom('')).toBeNull()
    expect(roomKindFrom('any')).toBeNull()
    expect(roomKindFrom('2br')).toBe('2br')
    expect(() => roomKindFrom('suite')).toThrow(/Room is/)
    const s = explorerSearchFrom({ from: '2027-03-01', to: '2027-03-31', days: '3', room: '1br' }, DEFAULTS)
    expect(s.room).toBe('1br')
    const href = explorerHref(s)
    expect(href).toBe('/trips?from=2027-03-01&to=2027-03-31&days=3&room=1br#explorer')
    expect(explorerSearchFrom(Object.fromEntries(new URLSearchParams(href.split('?')[1]!.replace('#explorer', ''))), DEFAULTS)).toEqual(s)
    expect(explorerSearchFrom({ from: '2027-03-01', to: '2027-03-31' }, DEFAULTS).room).toBeNull()
  })
})

describe('the room map, as Data collection lists it', () => {
  it('words each room, the resort by name and the column counted from 1', () => {
    const map = dvcRoomMap([answer('2027-06-06', '2027-06-08', 3, [row('BLT-STU-SV', 44), row('BLT-INN-STD', 44)])], charts, resortOf)
    const rows = roomMapRows(map, (id) => (id === BLT ? "Disney's Bay Lake Tower" : null))
    expect(rows[0]).toEqual({
      key: `${BLT}|BLT-STU-SV`,
      resort: 'Bay Lake Tower',
      room: 'Studio, SV',
      code: 'BLT-STU-SV',
      picker: 'Studio or standard room',
      sleeps: '4',
      column: '2',
      match: 'Matched, 1 of 1 answers',
      matched: true,
    })
    expect(rows[1]).toMatchObject({ picker: 'Not offered', sleeps: '' })
    expect(roomMapRows(map, () => null)[0]!.resort).toBe(BLT)
  })
})

describe("a bigger room's cash", () => {
  const studio: NightGrid = {
    stay: BLT,
    today: '2026-11-30',
    costOf: (date) => ({
      date,
      winner: date === '2027-06-08' ? null : { level: 'rates_week', cents: 700_00, asOf: '2026-11-20', source: 'resortings.com', basis: null },
      stale: false,
      disagrees: null,
    }),
  }
  const charted = charts.byResort.get(BLT)

  it("is the studio's night times the room's points over the studio's, Predicted", () => {
    const grid = roomCashGrid(studio, charted, [1], [2])
    // Jun 6: 700 x 27 / 14 = 1,350.
    expect(grid.costOf('2027-06-06').winner).toMatchObject({ level: 'predicted', cents: 1350_00, asOf: '2026-11-20', source: 'resortings.com' })
    expect(grid.costOf('2027-06-06').winner!.basis).toMatch(/studio rate scaled by its points/)
  })

  it('takes the cheapest column of each, and rounds up to the cent', () => {
    // Jun 13: studio columns 1 and 2 give 15; room columns 0 and 2 give 9. 700 x 9 / 15 = 420.
    expect(roomCashGrid(studio, charted, [1, 2], [0, 2]).costOf('2027-06-13').winner!.cents).toBe(420_00)
    const odd: NightGrid = { ...studio, costOf: (date) => ({ ...studio.costOf(date), winner: { ...studio.costOf(date).winner!, cents: 1 } }) }
    expect(roomCashGrid(odd, charted, [1], [2]).costOf('2027-06-06').winner!.cents).toBe(2)
  })

  it('has no night where the studio has none or a chart is missing', () => {
    const grid = roomCashGrid(studio, charted, [1], [2])
    expect(grid.costOf('2027-06-08').winner).toBeNull()
    expect(grid.costOf('2027-06-20').winner).toBeNull()
    expect(roomCashGrid(studio, undefined, [1], [2]).costOf('2027-06-06').winner).toBeNull()
    expect(roomCashGrid(studio, charted, [1], [7]).costOf('2027-06-06').winner).toBeNull()
  })
})
