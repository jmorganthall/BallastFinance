/**
 * DVC rental availability from the keyholdervacations calendar API (D72,
 * proposed): the call Josh's PowerShell script makes, made plainly.
 *
 * One request asks for a date range and answers with `data`, an object keyed
 * by SKU. Each value says how available that room is (`availabilityLevel`,
 * "none" when it is not), its points (`pointCost`) and a rental price
 * (`rentalCost.standard`), with the resort's code on the row or inside
 * rentalCost. The room type is not a field: it is a segment of the SKU.
 *
 * Room type and SKU are first-class here (Josh's typed-data rule): a SKU
 * whose room type is not one Ballast knows is listed as unknown, by name,
 * never read as a guess or a silent "UNK". The same goes for a resort code.
 * The answer itself is kept raw (source_pulls) before any of this reads it,
 * so a better reading can always be run again on what arrived.
 *
 * What the codes mean is read from the script and the codes themselves;
 * TSTU and RSTU in particular are readings, and the API's own data is what
 * confirms them. Units of rentalCost.standard are taken as whole dollars,
 * as the script reads them; the test on Data collection is there to check.
 *
 * Nothing here does I/O.
 */

import { z } from 'zod'
import { addDays, assertCivilDate, compareDates, toDayNumber, type CivilDate } from './dates'
import type { Cents } from './money'
import { DEFAULT_REFERENCE_PRICES, TripDataError, type ReferencePrice } from './trip'

export const DVC_API_CALENDAR_URL = 'https://api.keyholdervacations.com/v2/dvc/availability/calendar'

/**
 * The room types a SKU can name, in the order a person would list them.
 *
 * The first eight are read from Josh's script. The rest were first seen in
 * the API's own answer (Nov 29); their words are Ballast's reading of the
 * code, so the page shows each one beside its code.
 */
export const DVC_ROOM_TYPES = ['DUO', 'STU', 'TSTU', 'RSTU', 'TST', 'DSTU', 'STUS', 'INN', 'HOT', '1BR', '2BR', '2BRL', '2BRLS', 'PENT', 'BUN', '3BR', 'TH', 'CAB'] as const
export type DvcRoomType = (typeof DVC_ROOM_TYPES)[number]

export const DVC_ROOM_TYPE_WORDS: Record<DvcRoomType, string> = {
  DUO: 'Duo studio',
  STU: 'Studio',
  TSTU: 'Tower studio',
  RSTU: 'Resort studio',
  TST: 'Tower studio',
  DSTU: 'Deluxe studio',
  STUS: 'Studio',
  INN: 'Inn room',
  HOT: 'Hotel room',
  '1BR': '1 bedroom',
  '2BR': '2 bedroom',
  '2BRL': '2 bedroom lock-off',
  '2BRLS': '2 bedroom lock-off',
  PENT: 'Penthouse',
  BUN: 'Bungalow',
  '3BR': '3 bedroom',
  TH: 'Treehouse',
  CAB: 'Cabin',
}

/** What the Room filter offers: bedrooms or type, coarser than the SKU's code. */
export type DvcRoomKind = 'studio' | '1br' | '2br' | '3br' | 'cabin'

export const DVC_ROOM_KINDS: readonly DvcRoomKind[] = ['studio', '1br', '2br', '3br', 'cabin']

export const DVC_ROOM_KIND_WORDS: Record<DvcRoomKind, string> = {
  studio: 'Studio',
  '1br': '1 bedroom',
  '2br': '2 bedroom',
  '3br': '3 bedroom',
  cabin: 'Cabin',
}

/**
 * Each room type's kind, only where the code itself spells it (STU is a
 * studio, 2BR two bedrooms). A code whose size is only Ballast's reading
 * (a penthouse, a bungalow, an inn or hotel room) has none until the data
 * confirms it, so the Room filter never sorts a room by a guess.
 */
export const DVC_ROOM_KIND_OF: Record<DvcRoomType, DvcRoomKind | null> = {
  DUO: 'studio',
  STU: 'studio',
  TSTU: 'studio',
  RSTU: 'studio',
  TST: null,
  DSTU: 'studio',
  STUS: 'studio',
  INN: null,
  HOT: null,
  '1BR': '1br',
  '2BR': '2br',
  '2BRL': '2br',
  '2BRLS': '2br',
  PENT: null,
  BUN: null,
  '3BR': '3br',
  TH: null,
  CAB: 'cabin',
}

/** Room types read from the API's answer rather than the script: shown with their code, since their words are a reading. */
export const DVC_ROOM_TYPES_READ: readonly DvcRoomType[] = ['TST', 'DSTU', 'STUS', 'INN', 'HOT', '2BRL', '2BRLS', 'PENT', 'BUN', 'TH']

export function isDvcRoomType(s: string): s is DvcRoomType {
  return (DVC_ROOM_TYPES as readonly string[]).includes(s)
}

export interface DvcResortInfo {
  name: string
  /** At Walt Disney World, so a trip there can use it. */
  orlando: boolean
}

/** The resort codes the API uses, as the script names them. Several codes may name one resort. */
export const DVC_RESORTS: Readonly<Record<string, DvcResortInfo>> = {
  AKV: { name: 'Animal Kingdom - Jambo House', orlando: true },
  AKV2: { name: 'Animal Kingdom - Kidani Village', orlando: true },
  BCV: { name: 'Beach Club Villas', orlando: true },
  BLT: { name: 'Bay Lake Tower', orlando: true },
  BWALK: { name: 'BoardWalk Villas', orlando: true },
  CFW: { name: 'Cabins at Fort Wilderness', orlando: true },
  CLUB: { name: 'Old Key West', orlando: true },
  POLYV: { name: 'Polynesian Villas & Bungalows', orlando: true },
  RVA: { name: 'Riviera Resort', orlando: true },
  SSR: { name: 'Saratoga Springs', orlando: true },
  VGF: { name: 'Villas at Grand Floridian', orlando: true },
  VWL: { name: 'Wilderness Lodge - Boulder Ridge', orlando: true },
  WCC: { name: 'Wilderness Lodge - Copper Creek', orlando: true },
  HH: { name: 'Hilton Head Island', orlando: false },
  HILTN: { name: 'Hilton Head Island', orlando: false },
  VB: { name: 'Vero Beach', orlando: false },
  VERO: { name: 'Vero Beach', orlando: false },
  VDH: { name: 'Vero Beach', orlando: false },
  AUL: { name: 'Aulani', orlando: false },
  // Seen in the API's own answer (Nov 29) as the resortCode on Aulani's rows.
  AULV: { name: 'Aulani', orlando: false },
  DLT: { name: 'Disneyland Hotel Tower', orlando: false },
  GCV: { name: 'Grand Californian Villas', orlando: false },
  // Seen in the API's own answer (Nov 29) as the resortCode on the GCV rows.
  GCAL: { name: 'Grand Californian Villas', orlando: false },
}

export function isDvcResortCode(s: string): boolean {
  return Object.prototype.hasOwnProperty.call(DVC_RESORTS, s)
}

/** A SKU, read: the code as the API sent it, and the room type it names. */
export interface DvcSku {
  sku: string
  roomType: DvcRoomType
}

export class DvcSkuError extends Error {}

// Longest codes first, so 2BRLS is not read as 2BR.
const ROOM_SEGMENT = /-(2BRLS|2BRL|TSTU|RSTU|DSTU|STUS|STU|TST|DUO|INN|HOT|1BR|2BR|PENT|BUN|3BR|TH|CAB)(?:-|$)/

/** The room type a SKU names. A SKU naming none Ballast knows is refused by name. */
export function parseDvcSku(sku: string): DvcSku {
  const match = ROOM_SEGMENT.exec(sku)
  const segment = match ? match[1] : undefined
  if (segment === undefined || !isDvcRoomType(segment)) throw new DvcSkuError(`${sku} names no room type Ballast knows.`)
  return { sku, roomType: segment }
}

// -- the question

export interface DvcCalendarQuery {
  /** The first night slept, which is the API's startDate. */
  firstNight: CivilDate
  /** The last night slept. The API's endDate is the check-out day, the morning after (tested Nov 29: a startDate equal to its endDate lists no rooms, and a one-night ask prices one night). */
  lastNight: CivilDate
  resorts?: readonly string[]
  roomTypes?: readonly DvcRoomType[]
  occupancy?: number
}

/** The most nights one test asks for. Ballast's own limit, so a test stays one small answer. */
export const DVC_QUERY_MAX_NIGHTS = 31

export function dvcCalendarUrl(q: DvcCalendarQuery, base: string = DVC_API_CALENDAR_URL): string {
  assertCivilDate(q.firstNight)
  assertCivilDate(q.lastNight)
  if (compareDates(q.lastNight, q.firstNight) < 0) throw new TripDataError('The last night comes on or after the first.')
  if (toDayNumber(q.lastNight) - toDayNumber(q.firstNight) + 1 > DVC_QUERY_MAX_NIGHTS) throw new TripDataError(`Ask for ${DVC_QUERY_MAX_NIGHTS} nights or fewer at a time.`)
  const params = new URLSearchParams({ startDate: q.firstNight, endDate: addDays(q.lastNight, 1) })
  const resorts = q.resorts ?? []
  for (const code of resorts) if (!isDvcResortCode(code)) throw new TripDataError(`${code} is not a resort code Ballast knows.`)
  if (resorts.length > 0) params.set('resorts', resorts.join(','))
  const rooms = q.roomTypes ?? []
  if (rooms.length > 0) params.set('roomTypes', rooms.join(','))
  if (q.occupancy !== undefined) {
    if (!Number.isInteger(q.occupancy) || q.occupancy < 1 || q.occupancy > 12) throw new TripDataError('Guests is a whole number from 1 to 12.')
    params.set('occupancy', String(q.occupancy))
  }
  return `${base}?${params.toString()}`
}

// -- the answer

/** What came back from one request, refused or not, before anything reads it. */
export interface DvcApiAnswer {
  status: number
  ok: boolean
  /** The response's own content type, as it said it. */
  contentType: string | null
  body: string
  /** The address the answer came from, after any redirect. */
  url: string
}

/** The newest kept answer, read again from the raw layer; problem says why it could not be read. */
/** The nights an answer covers, read back from the address it was asked at. Its points and prices are for this whole stay. */
export interface DvcStay {
  firstNight: CivilDate
  lastNight: CivilDate
  checkOut: CivilDate
  nights: number
}

/** The stay an asked address covers, taking its endDate as the check-out day. Null when the address names no valid range. */
export function dvcStayOfUrl(url: string): DvcStay | null {
  let params: URLSearchParams
  try {
    params = new URL(url).searchParams
  } catch {
    return null
  }
  const firstNight = params.get('startDate')
  const checkOut = params.get('endDate')
  if (firstNight === null || checkOut === null) return null
  try {
    assertCivilDate(firstNight)
    assertCivilDate(checkOut)
  } catch {
    return null
  }
  const nights = toDayNumber(checkOut) - toDayNumber(firstNight)
  if (nights < 0) return null
  return { firstNight, lastNight: addDays(checkOut, -1), checkOut, nights }
}

export interface DvcLatestAnswer {
  pulledOn: CivilDate
  url: string
  /** The nights the answer covers; its points and prices are totals for them. */
  stay: DvcStay | null
  summary: DvcAvailabilitySummary | null
  /** Each room read, for the points-against-price table. Null when the answer could not be read. */
  read: DvcAvailabilityRead | null
  /** Whether it lists each night (D74), read from the raw body at view time; null when the body is not JSON. */
  nightDetail: DvcNightDetail | null
  problem: string | null
}


const NumberLike = z.union([z.number(), z.string().regex(/^\d+(\.\d+)?$/).transform(Number)])

const DvcRowSchema = z.object({
  availabilityLevel: z.string(),
  pointCost: NumberLike.nullable().optional(),
  resortCode: z.string().optional(),
  rentalCost: z
    .object({ standard: NumberLike.nullable().optional(), resortCode: z.string().optional() })
    .nullable()
    .optional(),
})

// Only the fields read here: the whole answer is kept raw, so nothing is lost by not carrying the rest.
const DvcAnswerSchema = z.object({ data: z.record(z.string(), z.unknown()) })

export interface DvcAvailabilityRow {
  sku: DvcSku
  resortCode: string
  /** As the API says it; "none" means not available. */
  availabilityLevel: string
  available: boolean
  points: number | null
  /** rentalCost.standard, read as whole dollars (see the header). */
  standardDollars: number | null
}

export interface DvcUnknownSku {
  sku: string
  why: string
}

export interface DvcAvailabilityRead {
  rows: DvcAvailabilityRow[]
  unknown: DvcUnknownSku[]
}

/** Read an answer. The answer as a whole must have `data`; each SKU is then read on its own, and one it cannot read is listed, never dropped. */
export function parseDvcAvailability(json: unknown): DvcAvailabilityRead {
  const answer = DvcAnswerSchema.safeParse(json)
  if (!answer.success) throw new TripDataError('The answer has no data object keyed by SKU, so it is not the calendar Ballast asked for.')
  const rows: DvcAvailabilityRow[] = []
  const unknown: DvcUnknownSku[] = []
  for (const [code, value] of Object.entries(answer.data.data)) {
    const row = DvcRowSchema.safeParse(value)
    if (!row.success) {
      unknown.push({ sku: code, why: 'its row is not shaped like the others' })
      continue
    }
    let sku: DvcSku
    try {
      sku = parseDvcSku(code)
    } catch (error) {
      if (!(error instanceof DvcSkuError)) throw error
      unknown.push({ sku: code, why: 'it names no room type Ballast knows' })
      continue
    }
    const rental = row.data.rentalCost ?? null
    const resortCode = (rental === null ? undefined : rental.resortCode) ?? row.data.resortCode
    if (resortCode === undefined) {
      unknown.push({ sku: code, why: 'it names no resort' })
      continue
    }
    if (!isDvcResortCode(resortCode)) {
      unknown.push({ sku: code, why: `its resort code ${resortCode} is not one Ballast knows` })
      continue
    }
    const level = row.data.availabilityLevel
    const points = row.data.pointCost ?? null
    const standard = rental === null ? null : (rental.standard ?? null)
    rows.push({ sku, resortCode, availabilityLevel: level, available: level.toLowerCase() !== 'none', points, standardDollars: standard })
  }
  return { rows, unknown }
}

export interface DvcAvailabilitySummary {
  skus: number
  available: number
  /** Room types seen, in DVC_ROOM_TYPES order, with how many SKUs and how many available. */
  roomTypes: { roomType: DvcRoomType; words: string; skus: number; available: number }[]
  /** Resorts seen, by name, with their codes. */
  resorts: { name: string; codes: string[]; orlando: boolean; skus: number }[]
  /** The availability levels the answer used, so a new level shows. */
  levels: string[]
  unknown: DvcUnknownSku[]
}

export function dvcAvailabilitySummary(read: DvcAvailabilityRead): DvcAvailabilitySummary {
  const roomTypes = DVC_ROOM_TYPES.map((roomType) => {
    const of = read.rows.filter((r) => r.sku.roomType === roomType)
    return { roomType, words: DVC_ROOM_TYPE_WORDS[roomType], skus: of.length, available: of.filter((r) => r.available).length }
  }).filter((t) => t.skus > 0)
  const byName = new Map<string, { name: string; codes: string[]; orlando: boolean; skus: number }>()
  for (const r of read.rows) {
    const info = DVC_RESORTS[r.resortCode]
    if (info === undefined) continue // parseDvcAvailability lets through only codes it knows
    const entry = byName.get(info.name) ?? { name: info.name, codes: [], orlando: info.orlando, skus: 0 }
    if (!entry.codes.includes(r.resortCode)) entry.codes.push(r.resortCode)
    entry.skus += 1
    byName.set(info.name, entry)
  }
  const resorts = [...byName.values()].sort((a, b) => Number(b.orlando) - Number(a.orlando) || a.name.localeCompare(b.name))
  const levels = [...new Set(read.rows.map((r) => r.availabilityLevel))].sort()
  return { skus: read.rows.length + read.unknown.length, available: read.rows.filter((r) => r.available).length, roomTypes, resorts, levels, unknown: read.unknown }
}

// -- how open each resort is (D72, proposed; Josh, Nov 29: DVC availability
// "is probably a good sign for those resorts about availability liklihood
// elsewhere")

/** One resort's rooms for the nights asked: how many are listed, open, and only partly open. */
export interface DvcResortOpenness {
  name: string
  orlando: boolean
  rooms: number
  /** Not at "none". */
  open: number
  /** At "partial": some nights free, not all. */
  partial: number
  /** open / rooms, to a hundredth. A sign about the resort, never a promise of a room: Predicted. */
  share: number
}

/** Each resort's share of rooms not fully booked, most open first. Rooms Ballast cannot read are left out of both counts. */
export function dvcOpennessByResort(read: DvcAvailabilityRead): DvcResortOpenness[] {
  const byName = new Map<string, DvcResortOpenness>()
  for (const r of read.rows) {
    const info = DVC_RESORTS[r.resortCode]
    if (info === undefined) continue // parseDvcAvailability lets through only codes it knows
    const entry = byName.get(info.name) ?? { name: info.name, orlando: info.orlando, rooms: 0, open: 0, partial: 0, share: 0 }
    entry.rooms += 1
    if (r.available) entry.open += 1
    if (r.availabilityLevel.toLowerCase() === 'partial') entry.partial += 1
    byName.set(info.name, entry)
  }
  const out = [...byName.values()].map((e) => ({ ...e, share: Math.round((e.open / e.rooms) * 100) / 100 }))
  return out.sort((a, b) => Number(b.orlando) - Number(a.orlando) || b.share - a.share || a.name.localeCompare(b.name))
}

// -- points against price (D72, proposed; Josh, Nov 29: "Dvc points with a
// price per point metric is a really good cost test")

/** One room as a cost test: what the API asks to rent it, against its points at the household's rate a point. */
export interface DvcPointCostRow {
  sku: string
  resortName: string
  roomType: DvcRoomType
  roomWords: string
  available: boolean
  points: number | null
  rentalCents: Cents | null
  /** The rental price divided by its points, to the cent; null without both. */
  perPointCents: Cents | null
  /** Its points at the household's rate a point (Trips > Settings, "DVC rental, per point"). */
  atRateCents: Cents | null
}

export function dvcPointCostRows(read: DvcAvailabilityRead, ratePerPointCents: Cents): DvcPointCostRow[] {
  const rows: DvcPointCostRow[] = []
  for (const r of read.rows) {
    const info = DVC_RESORTS[r.resortCode]
    if (info === undefined) continue
    const rentalCents = r.standardDollars === null ? null : Math.round(r.standardDollars * 100)
    const points = r.points
    rows.push({
      sku: r.sku.sku,
      resortName: info.name,
      roomType: r.sku.roomType,
      roomWords: DVC_ROOM_TYPE_WORDS[r.sku.roomType],
      available: r.available,
      points,
      rentalCents,
      perPointCents: rentalCents === null || points === null || points <= 0 ? null : Math.round(rentalCents / points),
      atRateCents: points === null ? null : points * ratePerPointCents,
    })
  }
  return rows.sort((a, b) => a.resortName.localeCompare(b.resortName) || DVC_ROOM_TYPES.indexOf(a.roomType) - DVC_ROOM_TYPES.indexOf(b.roomType) || a.sku.localeCompare(b.sku))
}

/** The spread of price a point across rooms that have both, so one look says whether the rate holds. */
export interface DvcPerPointSpread {
  rooms: number
  lowCents: Cents
  medianCents: Cents
  highCents: Cents
}

export function dvcPerPointSpread(rows: readonly DvcPointCostRow[]): DvcPerPointSpread | null {
  const values = rows.flatMap((r) => (r.perPointCents === null ? [] : [r.perPointCents])).sort((a, b) => a - b)
  if (values.length === 0) return null
  const mid = Math.floor(values.length / 2)
  const median = values.length % 2 === 1 ? values[mid]! : Math.round((values[mid - 1]! + values[mid]!) / 2)
  return { rooms: values.length, lowCents: values[0]!, medianCents: median, highCents: values[values.length - 1]! }
}

/** The household's rate a point: "DVC rental, per point" in Trips > Settings, or Ballast's usual figure. */
export function dvcRatePerPointCents(prices: readonly ReferencePrice[]): Cents {
  const own = prices.find((p) => p.key === 'dvc_per_point')
  const usual = DEFAULT_REFERENCE_PRICES.find((p) => p.key === 'dvc_per_point')
  return own !== undefined ? own.amountCents : usual !== undefined ? usual.amountCents : 0
}

// -- does an answer list each night? (D74, proposed; Josh, Nov 29: pull a
// month at a time, if a month-wide answer still says night by night)

/**
 * Whether a kept answer carries night-by-night detail, and where the first
 * of it sits. Only detection: it never reads a level from that detail.
 */
export interface DvcNightDetail {
  listsNights: boolean
  /** Distinct civil dates found in that detail (0 when none). */
  dates: number
  /** The first path found, with SKUs and dates replaced by <SKU> and <date> so it stays short; null when none. */
  where: string | null
}

const DATE_LIKE = /^(\d{4}-\d{2}-\d{2})(?:[T ][0-9:.]+(?:Z|[+-]\d{2}:?\d{2})?)?$/
const SKU_LIKE = /^[A-Z0-9]+(?:-[A-Z0-9]+)+$/
/** Fields that name the night a per-night entry is for. */
const NIGHT_FIELDS = ['date', 'night', 'day', 'checkIn', 'checkin', 'check_in', 'stayDate', 'startDate', 'arrivalDate']
/** Fields that say something about that night: how available, or its points or price. */
const NIGHT_VALUE_FIELDS = ['availabilityLevel', 'availability', 'level', 'available', 'status', 'pointCost', 'points', 'rentalCost', 'price', 'cost']
/** How deep the walk goes below `data`, and how many values it looks at, so a strange answer cannot run away with it. */
const NIGHT_DETAIL_DEPTH = 6
const NIGHT_DETAIL_BUDGET = 200_000

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v)
}

function civilDateOf(v: unknown): string | null {
  if (typeof v !== 'string') return null
  const m = DATE_LIKE.exec(v)
  return m ? m[1]! : null
}

function keyWords(key: string, atData: boolean): string {
  if (civilDateOf(key) !== null) return '<date>'
  if (atData || SKU_LIKE.test(key)) return '<SKU>'
  return key
}

/** Walk an answer's `data` for per-night detail: keys that are dates, or arrays of entries naming a night beside a level or a price. */
export function dvcNightDetail(json: unknown): DvcNightDetail {
  const none: DvcNightDetail = { listsNights: false, dates: 0, where: null }
  if (!isPlainObject(json) || !('data' in json)) return none
  const dates = new Set<string>()
  let where: string | null = null
  let budget = NIGHT_DETAIL_BUDGET
  const walk = (value: unknown, path: string, depth: number, atData: boolean): void => {
    if (budget <= 0 || depth > NIGHT_DETAIL_DEPTH) return
    budget -= 1
    if (Array.isArray(value)) {
      for (const item of value) {
        if (!isPlainObject(item)) continue
        const field = NIGHT_FIELDS.find((f) => civilDateOf(item[f]) !== null)
        if (field !== undefined && NIGHT_VALUE_FIELDS.some((f) => f in item)) {
          dates.add(civilDateOf(item[field])!)
          if (where === null) where = `${path}[].${field}`
        }
      }
      for (const item of value) walk(item, `${path}[]`, depth + 1, false)
      return
    }
    if (!isPlainObject(value)) return
    for (const [key, child] of Object.entries(value)) {
      const date = civilDateOf(key)
      const here = `${path}.${keyWords(key, atData)}`
      if (date !== null) {
        dates.add(date)
        if (where === null) where = here
      }
      walk(child, here, depth + 1, false)
    }
  }
  walk(json.data, 'data', 0, true)
  return dates.size === 0 ? none : { listsNights: true, dates: dates.size, where }
}

/** "Lists each night: yes (31 dates, at data.<SKU>.calendar[].date)", or no. */
export function dvcNightDetailWords(d: DvcNightDetail): string {
  return d.listsNights
    ? `Lists each night: yes (${d.dates} ${d.dates === 1 ? 'date' : 'dates'}, at ${d.where})`
    : 'Lists each night: no, one level per room for the whole stay'
}
