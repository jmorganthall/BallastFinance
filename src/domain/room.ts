/**
 * Room type, first-class (D75, proposed; Josh, Nov 29: room type is a "huge
 * impact to cost", and "the find view defaults to best or cheapest until the
 * user refines selection").
 *
 * A room kind is what Find's Room picker offers: a studio or standard room,
 * 1, 2 or 3 bedrooms, or a cabin. A resort's rooms are:
 *
 *   a hotel       one standard room, sleeping 4. resortings.com's rate is
 *                 that room, so it is the only room a hotel offers here.
 *   a DVC resort  each room the DVC API has listed there (its SKU: room type
 *                 and view), with the points chart column it is.
 *
 * Which chart column a SKU is, is never read from the chart's own column
 * labels (rotated text, read best effort, never relied on). It is matched:
 * a kept API answer gives a SKU's points for a stay, the kept chart gives
 * each column's points for each of those nights, and the column whose nights
 * sum to the API's points is that SKU's column. Every kept answer is a vote;
 * a SKU is matched when one column has the most votes and at least half of
 * the answers that could vote. The map is derived each time from the two
 * raw layers, never stored, so a new chart or answer redraws it.
 *
 * How many a room sleeps is Ballast's reading of the room type, the fewest
 * the type sleeps at any resort (a studio 4, though some sleep 5; a Duo or
 * Tower studio 2), so a room is never said to fit a party it may not. A
 * party's size is its guests: adults and children 3 and over, as
 * `headCount` counts them; under-3s are not counted.
 *
 * With no room picked, a resort's room is its cheapest that sleeps the party;
 * a resort with none that does is left out. Only a standard room has a cash
 * rate (resortings.com publishes no other), so a bigger DVC room's cash is
 * the studio's rate scaled by points, Predicted. Nothing here does I/O.
 */

import { addDays, compareDates, type CivilDate } from './dates'
import { DVC_ROOM_KIND_OF, DVC_ROOM_TYPE_WORDS, type DvcAvailabilityRead, type DvcRoomType, type DvcStay } from './dvc-availability'
import type { NightCost, NightGrid, PointsIndex } from './night-cost'
import { TripDataError } from './trip'

export type RoomKind = 'standard' | '1br' | '2br' | '3br' | 'cabin'

export const ROOM_KINDS: readonly RoomKind[] = ['standard', '1br', '2br', '3br', 'cabin']

export const ROOM_KIND_WORDS: Record<RoomKind, string> = {
  standard: 'Studio or standard room',
  '1br': '1 bedroom',
  '2br': '2 bedroom',
  '3br': '3 bedroom',
  cabin: 'Cabin',
}

/** A standard hotel room sleeps 4 at every Disney resort tier Ballast prices. */
export const HOTEL_ROOM_SLEEPS = 4

/**
 * The fewest each DVC room type sleeps, Ballast's reading of the type; null
 * where the type is too loose to say (an inn or hotel room). Lower bounds,
 * so a room is never said to fit a party it may not.
 */
export const DVC_ROOM_SLEEPS: Record<DvcRoomType, number | null> = {
  DUO: 2,
  STU: 4,
  TSTU: 2,
  RSTU: 4,
  TST: 2,
  DSTU: 4,
  STUS: 4,
  INN: null,
  HOT: null,
  '1BR': 4,
  '2BR': 8,
  '2BRL': 8,
  '2BRLS': 8,
  PENT: 8,
  BUN: 8,
  '3BR': 12,
  TH: 9,
  CAB: 6,
}

/** A DVC room type's kind for the picker: a studio is a "Studio or standard room"; a type with no kind is listed, never picked. */
export function roomKindOfDvc(roomType: DvcRoomType): RoomKind | null {
  const k = DVC_ROOM_KIND_OF[roomType]
  if (k === null) return null
  return k === 'studio' ? 'standard' : k
}

/** `room=` in Find's address; null is no pick: each resort's cheapest room that sleeps the party. */
export function roomKindFrom(raw: string | undefined): RoomKind | null {
  const v = raw?.trim() ?? ''
  if (v === '' || v === 'any') return null
  const kind = ROOM_KINDS.find((k) => k === v)
  if (kind === undefined) throw new TripDataError('Room is standard, 1br, 2br, 3br or cabin.')
  return kind
}

// -- the room map: which chart column each DVC room is

/** One kept API answer, as the room map reads it. */
export interface RoomMapAnswer {
  stay: DvcStay
  read: DvcAvailabilityRead
}

export type RoomMatch = 'matched' | 'unsure' | 'no_match' | 'not_charted'

export const ROOM_MATCH_WORDS: Record<RoomMatch, string> = {
  matched: 'Matched',
  unsure: 'Two columns fit; not used',
  no_match: 'No column adds up; not used',
  not_charted: 'No chart covers its nights yet',
}

/** One DVC room at one resort, and the chart column it is. */
export interface DvcRoom {
  resortId: string
  sku: string
  roomType: DvcRoomType
  /** The SKU's view, its last part ("SV", "LV", "STD"); null when it has none. */
  view: string | null
  kind: RoomKind | null
  sleeps: number | null
  /** The chart column, counted from 0; null unless matched. */
  column: number | null
  match: RoomMatch
  /** Answers whose points the matched column gave exactly, of the answers that could vote. */
  votes: number
  voters: number
}

/** "BLT-STU-SV" -> "SV"; a code with a date or number on the end ("BLT-STU-SV-0601") keeps its view. */
function viewOf(sku: string, roomType: DvcRoomType): string | null {
  const parts = sku.split('-')
  const at = parts.indexOf(roomType)
  const after = at < 0 ? [] : parts.slice(at + 1).filter((p) => /[A-Z]/.test(p))
  return after[0] ?? null
}

function nightsOf(stay: DvcStay): CivilDate[] {
  const out: CivilDate[] = []
  for (let d = stay.firstNight; compareDates(d, stay.lastNight) <= 0; d = addDays(d, 1)) out.push(d)
  return out
}

/** Each column's points over the nights, or null when any night has no chart. */
function columnSums(nights: readonly CivilDate[], charted: ReadonlyMap<CivilDate, { points: readonly number[] }> | undefined): number[] | null {
  if (charted === undefined || nights.length === 0) return null
  let sums: number[] | null = null
  for (const n of nights) {
    const p = charted.get(n)
    if (p === undefined) return null
    if (sums === null) sums = p.points.map(() => 0)
    if (p.points.length !== sums.length) return null // a chart change mid-stay: no fair vote
    for (let c = 0; c < sums.length; c++) sums[c]! += p.points[c]!
  }
  return sums
}

/**
 * Every DVC room the kept answers list at a catalogue resort, with its chart
 * column. `resortOf` turns an API resort code into a catalogue resort id (null
 * when Find has none). Sorted by resort, then kind, then column.
 */
export function dvcRoomMap(answers: readonly RoomMapAnswer[], points: PointsIndex, resortOf: (code: string) => string | null): DvcRoom[] {
  const tally = new Map<string, { resortId: string; sku: string; roomType: DvcRoomType; voters: number; votes: Map<number, number> }>()
  for (const a of answers) {
    if (a.stay.nights < 1) continue
    const nights = nightsOf(a.stay)
    const sumsByResort = new Map<string, number[] | null>()
    for (const row of a.read.rows) {
      const resortId = resortOf(row.resortCode)
      if (resortId === null) continue
      const key = `${resortId}|${row.sku.sku}`
      const t = tally.get(key) ?? { resortId, sku: row.sku.sku, roomType: row.sku.roomType, voters: 0, votes: new Map<number, number>() }
      tally.set(key, t)
      if (row.points === null || !(row.points > 0)) continue
      if (!sumsByResort.has(resortId)) sumsByResort.set(resortId, columnSums(nights, points.byResort.get(resortId)))
      const sums = sumsByResort.get(resortId)!
      if (sums === null) continue
      t.voters += 1
      sums.forEach((s, c) => {
        if (s === row.points) t.votes.set(c, (t.votes.get(c) ?? 0) + 1)
      })
    }
  }
  const rooms: DvcRoom[] = [...tally.values()].map((t) => {
    const ranked = [...t.votes.entries()].sort((x, y) => y[1] - x[1] || x[0] - y[0])
    const [best, second] = ranked
    let match: RoomMatch
    let column: number | null = null
    if (t.voters === 0) match = 'not_charted'
    else if (best === undefined || best[1] * 2 < t.voters) match = 'no_match'
    else if (second !== undefined && second[1] === best[1]) match = 'unsure'
    else {
      match = 'matched'
      column = best[0]
    }
    return {
      resortId: t.resortId,
      sku: t.sku,
      roomType: t.roomType,
      view: viewOf(t.sku, t.roomType),
      kind: roomKindOfDvc(t.roomType),
      sleeps: DVC_ROOM_SLEEPS[t.roomType],
      column,
      match,
      votes: best === undefined ? 0 : best[1],
      voters: t.voters,
    }
  })
  const kindOrder = (k: RoomKind | null) => (k === null ? ROOM_KINDS.length : ROOM_KINDS.indexOf(k))
  return rooms.sort(
    (a, b) =>
      a.resortId.localeCompare(b.resortId) ||
      kindOrder(a.kind) - kindOrder(b.kind) ||
      (a.column ?? 99) - (b.column ?? 99) ||
      a.sku.localeCompare(b.sku),
  )
}

/** "Studio, SV" or "1 bedroom, LV": the room as Find names it. */
export function dvcRoomWords(r: Pick<DvcRoom, 'roomType' | 'view'>): string {
  return r.view === null ? DVC_ROOM_TYPE_WORDS[r.roomType] : `${DVC_ROOM_TYPE_WORDS[r.roomType]}, ${r.view}`
}

/** One row of the Data collection page's room map, worded. */
export interface RoomMapRow {
  key: string
  resort: string
  room: string
  code: string
  picker: string
  sleeps: string
  column: string
  match: string
  matched: boolean
}

/** The room map as the Data collection page lists it; `nameOf` gives a resort's name, null when unknown (its id stands in). */
export function roomMapRows(map: readonly DvcRoom[], nameOf: (resortId: string) => string | null): RoomMapRow[] {
  return map.map((r) => {
    const name = nameOf(r.resortId)
    return {
      key: `${r.resortId}|${r.sku}`,
      resort: name === null ? r.resortId : name.replace(/^Disney's\s+/, ''),
      room: dvcRoomWords(r),
      code: r.sku,
      picker: r.kind === null ? 'Not offered' : ROOM_KIND_WORDS[r.kind],
      sleeps: r.sleeps === null ? '' : `${r.sleeps}`,
      column: r.column === null ? '' : `${r.column + 1}`,
      match: r.voters > 0 ? `${ROOM_MATCH_WORDS[r.match]}, ${r.votes} of ${r.voters} answers` : ROOM_MATCH_WORDS[r.match],
      matched: r.match === 'matched',
    }
  })
}

// -- a resort's room for a search

/** The room an option prices: its kind, how many it sleeps, and for DVC the chart columns that room may be. */
export interface StayRoom {
  kind: RoomKind
  sleeps: number
  /** Find's words for it. */
  words: string
  /**
   * At a DVC resort, the matched chart columns of the rooms that fit; the
   * cheapest of them over an option's nights is the one priced. Column 0 alone
   * when no answer has matched any room there yet. Empty at a hotel.
   */
  columns: number[]
  /** True when the columns come from matched rooms, false when column 0 stands in. */
  matched: boolean
  /**
   * At a DVC resort, the matched columns of its studios that sleep 4: the
   * room resortings.com's cash rate is. A bigger room's cash is that rate
   * scaled by points (`roomCashGrid`). Empty at a hotel, or when no studio is
   * matched there yet.
   */
  studioColumns: number[]
}

/** A standard room, column 0 at a DVC resort: what Find priced before rooms were first-class. */
export const STANDARD_ROOM: StayRoom = { kind: 'standard', sleeps: HOTEL_ROOM_SLEEPS, words: 'Standard room', columns: [0], matched: false, studioColumns: [] }

/**
 * A resort's room for a search: the picked kind, or with none picked the
 * smallest kind with a room that sleeps everyone (a studio or standard room
 * first, the cheapest, then up). Null when the resort has no such room, so
 * Find leaves it out.
 */
export function stayRoom(resort: { id: string; dvc: boolean }, picked: RoomKind | null, guests: number, map: readonly DvcRoom[]): StayRoom | null {
  const need = Math.max(1, guests)
  if (!resort.dvc) {
    if ((picked !== null && picked !== 'standard') || need > HOTEL_ROOM_SLEEPS) return null
    return { kind: 'standard', sleeps: HOTEL_ROOM_SLEEPS, words: 'Standard room', columns: [], matched: false, studioColumns: [] }
  }
  const here = map.filter((r) => r.resortId === resort.id)
  const studioColumns = columnsOf(here.filter((r) => r.kind === 'standard' && r.match === 'matched' && r.column !== null && r.sleeps !== null && r.sleeps >= 4))
  const kinds = picked === null ? ROOM_KINDS : [picked]
  for (const kind of kinds) {
    const fits = here.filter((r) => r.kind === kind && r.match === 'matched' && r.column !== null && r.sleeps !== null && r.sleeps >= need)
    if (fits.length > 0) {
      const sleeps = Math.min(...fits.map((r) => r.sleeps!))
      return { kind, sleeps, words: kind === 'standard' ? 'Studio' : ROOM_KIND_WORDS[kind], columns: columnsOf(fits), matched: true, studioColumns }
    }
    // No room matched here yet: a studio stands in at column 0, as Find priced before rooms (a studio sleeps 4).
    if (kind === 'standard' && !here.some((r) => r.match === 'matched') && need <= 4) {
      return { kind, sleeps: 4, words: 'Studio', columns: [0], matched: false, studioColumns: [] }
    }
  }
  return null
}

function columnsOf(rooms: readonly DvcRoom[]): number[] {
  return [...new Set(rooms.map((r) => r.column!))].sort((a, b) => a - b)
}

/** The basis a bigger room's predicted night carries. */
export const ROOM_CASH_BASIS = "a bigger room's rate is the studio rate scaled by its points"

/**
 * A bigger DVC room's cash, night by night: the studio's night (resortings.com's
 * rate, by the ladder) times the room's points over the studio's points that
 * night, the cheapest of each's columns. Always Predicted: Disney publishes no
 * cash rate for it here. A night with no studio figure, or no chart for either,
 * has none. A night's figure is rounded up to the cent.
 */
export function roomCashGrid(studio: NightGrid, charted: ReadonlyMap<CivilDate, { points: readonly number[] }> | undefined, studioColumns: readonly number[], roomColumns: readonly number[]): NightGrid {
  const fewest = (points: readonly number[], columns: readonly number[]): number | null => {
    const got = columns.map((c) => points[c]).filter((p): p is number => p !== undefined && p > 0)
    return got.length === 0 ? null : Math.min(...got)
  }
  const seen = new Map<CivilDate, NightCost>()
  return {
    stay: studio.stay,
    today: studio.today,
    costOf(date) {
      const had = seen.get(date)
      if (had) return had
      const base = studio.costOf(date)
      const points = charted?.get(date)?.points
      const from = points === undefined ? null : fewest(points, studioColumns)
      const to = points === undefined ? null : fewest(points, roomColumns)
      const cost: NightCost =
        base.winner === null || from === null || to === null
          ? { date, winner: null, stale: false, disagrees: null }
          : {
              date,
              winner: { ...base.winner, level: 'predicted' as const, cents: Math.ceil((base.winner.cents * to) / from), basis: ROOM_CASH_BASIS },
              stale: base.stale,
              disagrees: null,
            }
      seen.set(date, cost)
      return cost
    },
  }
}

/** The column of `columns` with the fewest points over the nights, and those points; null when any night has no chart for it. */
export function cheapestColumn(nights: readonly CivilDate[], columns: readonly number[], charted: ReadonlyMap<CivilDate, { points: readonly number[] }> | undefined): { column: number; points: number } | null {
  if (charted === undefined || nights.length === 0) return null
  let best: { column: number; points: number } | null = null
  for (const c of columns) {
    let total = 0
    let ok = true
    for (const n of nights) {
      const p = charted.get(n)?.points[c]
      if (p === undefined || !(p > 0)) {
        ok = false
        break
      }
      total += p
    }
    if (ok && (best === null || total < best.points)) best = { column: c, points: total }
  }
  return best
}
