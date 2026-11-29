/**
 * DVC on Find (D72, proposed; Josh, Nov 29): beside a DVC resort's sleeping
 * price, what renting it with points would come to and how open its rooms
 * looked, both Predicted. Neither changes an option's total or its rank.
 *
 * The rental price is Disney's points charts (D66, kept as
 * `resort_night_points`) for each resort night, column 0 (the cheapest
 * standard room), summed and priced at the household's "DVC rental, per
 * point" figure. A night with no chart points means no price at all, never
 * a part-price.
 *
 * The availability hint reads the DVC API's kept answers (the raw layer,
 * source `dvc_availability`): the newest answer covering at least half of
 * the window's resort nights that lists the resort, and that resort's share
 * of rooms not at "none" (`dvcOpennessByResort`). It is a sign about the
 * resort, never a room held, so it is Predicted, never Definite.
 *
 * Also the weekly pull's plan (`dvcPullBlocks`) and what its last run did
 * (`DvcPullRun`). Nothing here does I/O.
 */

import { z } from 'zod'
import { addDays, compareDates, weekdayOf, type CivilDate } from './dates'
import { dvcOpennessByResort, isDvcResortCode, type DvcAvailabilityRead, type DvcCalendarQuery, type DvcStay } from './dvc-availability'
import { formatCents, type Cents } from './money'
import { CERTAINTY_WORDS, type PointsIndex, type PriceCertainty } from './night-cost'
import { shortDate } from './trip-plan'

/** The catalogue's DVC resorts at Walt Disney World that the DVC API names (migration 0032's slugs). */
export const DVC_CATALOGUE_RESORT_IDS = [
  'wdw-animal-kingdom-jambo',
  'wdw-animal-kingdom-kidani',
  'wdw-beach-club-villas',
  'wdw-bay-lake-tower',
  'wdw-boardwalk-villas',
  'wdw-fort-wilderness-cabins',
  'wdw-old-key-west',
  'wdw-polynesian-villas',
  'wdw-riviera',
  'wdw-saratoga-springs',
  'wdw-grand-floridian-villas',
  'wdw-boulder-ridge-villas',
  'wdw-copper-creek-villas',
] as const
export type DvcCatalogueResortId = (typeof DVC_CATALOGUE_RESORT_IDS)[number]

/**
 * Which catalogue resort each DVC API resort code means, written out, never
 * matched by name. A code with no entry (Aulani, Vero Beach, Hilton Head,
 * the Disneyland villas: no Find resort) is skipped, never guessed.
 */
export const DVC_CODE_RESORT: Readonly<Record<string, DvcCatalogueResortId>> = {
  AKV: 'wdw-animal-kingdom-jambo',
  AKV2: 'wdw-animal-kingdom-kidani',
  BCV: 'wdw-beach-club-villas',
  BLT: 'wdw-bay-lake-tower',
  BWALK: 'wdw-boardwalk-villas',
  CFW: 'wdw-fort-wilderness-cabins',
  CLUB: 'wdw-old-key-west',
  POLYV: 'wdw-polynesian-villas',
  RVA: 'wdw-riviera',
  SSR: 'wdw-saratoga-springs',
  VGF: 'wdw-grand-floridian-villas',
  VWL: 'wdw-boulder-ridge-villas',
  WCC: 'wdw-copper-creek-villas',
}

/** The catalogue resort a DVC API code means, or null when Find has none for it. */
export function catalogueResortOfDvcCode(code: string): DvcCatalogueResortId | null {
  if (!isDvcResortCode(code) || !Object.prototype.hasOwnProperty.call(DVC_CODE_RESORT, code)) return null
  return DVC_CODE_RESORT[code]!
}

// -- the rental price

/** What renting the window's resort nights with points comes to, from Disney's charts. Always Predicted. */
export interface DvcRentalEstimate {
  /** Column 0 points, summed over the resort nights. */
  points: number
  ratePerPointCents: Cents
  cents: Cents
  nights: number
  certainty: PriceCertainty
}

/** Null when the window has no resort nights or any night has no chart points. */
export function dvcRentalEstimate(nights: readonly CivilDate[], resortId: string, points: PointsIndex, ratePerPointCents: Cents): DvcRentalEstimate | null {
  if (nights.length === 0) return null
  const charted = points.byResort.get(resortId)
  if (charted === undefined) return null
  let total = 0
  for (const night of nights) {
    const kept = charted.get(night)
    const p = kept === undefined ? undefined : kept.points[0]
    if (p === undefined || !(p > 0)) return null
    total += p
  }
  return { points: total, ratePerPointCents, cents: total * ratePerPointCents, nights: nights.length, certainty: 'predicted' }
}

// -- the availability hint

/** One answer kept from the DVC API, read: the nights it covers, when it was pulled, and its rooms. */
export interface DvcKeptAnswer {
  pulledOn: CivilDate
  stay: DvcStay
  read: DvcAvailabilityRead
}

/** How open a resort's DVC rooms looked over a window's nights, from one kept answer. Always Predicted. */
export interface DvcAvailabilityHint {
  rooms: number
  open: number
  partial: number
  /** The window's resort nights the answer covers, and how many there are. */
  nightsCovered: number
  nights: number
  asOf: CivilDate
  certainty: PriceCertainty
}

function nightsCovered(nights: readonly CivilDate[], stay: DvcStay): number {
  return nights.filter((n) => compareDates(n, stay.firstNight) >= 0 && compareDates(n, stay.lastNight) <= 0).length
}

/** The share of an answer's rows at one catalogue resort, summed across the codes that mean it. */
function opennessAt(read: DvcAvailabilityRead, resortId: string): { rooms: number; open: number; partial: number } | null {
  const rows = read.rows.filter((r) => catalogueResortOfDvcCode(r.resortCode) === resortId)
  if (rows.length === 0) return null
  const each = dvcOpennessByResort({ rows, unknown: [] })
  return each.reduce((s, e) => ({ rooms: s.rooms + e.rooms, open: s.open + e.open, partial: s.partial + e.partial }), { rooms: 0, open: 0, partial: 0 })
}

/**
 * The newest kept answer (by the day it was pulled; the order given breaks a
 * tie, newest first) covering at least half of the nights and listing the
 * resort, read for that resort. Null when none does.
 */
export function dvcAvailabilityHint(nights: readonly CivilDate[], resortId: string, answers: readonly DvcKeptAnswer[]): DvcAvailabilityHint | null {
  if (nights.length === 0) return null
  const order = answers.map((a, i) => ({ a, i })).sort((x, y) => compareDates(y.a.pulledOn, x.a.pulledOn) || x.i - y.i)
  for (const { a } of order) {
    const covered = nightsCovered(nights, a.stay)
    if (covered * 2 < nights.length) continue
    const open = opennessAt(a.read, resortId)
    if (open === null) continue
    return { ...open, nightsCovered: covered, nights: nights.length, asOf: a.pulledOn, certainty: 'predicted' }
  }
  return null
}

// -- on an option

/** What Find shows about DVC beside a DVC resort's option. */
export interface DvcOptionHint {
  rental: DvcRentalEstimate | null
  availability: DvcAvailabilityHint | null
}

/** What Find needs to say it: the kept charts, the household's rate a point, and the kept API answers. */
export interface DvcFindInput {
  points: PointsIndex
  ratePerPointCents: Cents
  answers: readonly DvcKeptAnswer[]
}

/** The hint for one option, or null when the resort is not DVC or neither part has anything to say. */
export function dvcOptionHint(nights: readonly CivilDate[], resort: { id: string; dvc: boolean }, input: DvcFindInput): DvcOptionHint | null {
  if (!resort.dvc) return null
  const rental = dvcRentalEstimate(nights, resort.id, input.points, input.ratePerPointCents)
  const availability = dvcAvailabilityHint(nights, resort.id, input.answers)
  return rental === null && availability === null ? null : { rental, availability }
}

/** "DVC rental about $1,936, Predicted" (whole dollars: it is an estimate). */
export function dvcRentalWords(e: DvcRentalEstimate): string {
  return `DVC rental about ${formatCents(Math.round(e.cents / 100) * 100).replace(/\.00$/, '')}, ${CERTAINTY_WORDS[e.certainty]}`
}

/** "DVC rooms: 6 of 13 open for these nights, as of Nov 29, Predicted". */
export function dvcOpenWords(h: DvcAvailabilityHint): string {
  const which = h.nightsCovered === h.nights ? 'these nights' : `${h.nightsCovered} of these ${h.nights} nights`
  return `DVC rooms: ${h.open} of ${h.rooms} open for ${which}, as of ${shortDate(h.asOf)}, ${CERTAINTY_WORDS[h.certainty]}`
}

// -- the weekly pull (D72, proposed)

/** How many weeks ahead the weekly pull asks for, a week at a time. */
export const DVC_PULL_WEEKS = 26
/** Nights in one asked block. */
export const DVC_PULL_BLOCK_NIGHTS = 7
/** A block asked for this many days ago or fewer is not asked again. */
export const DVC_PULL_FRESH_DAYS = 6
/** The least time between two requests. */
export const DVC_PULL_GAP_MS = 3_000

/**
 * The blocks the weekly pull asks for: seven nights each, the first starting
 * on the Sunday after today, so a run on any day of one week asks the same
 * blocks and a block kept earlier that week is recognised.
 */
export function dvcPullBlocks(today: CivilDate, weeks: number = DVC_PULL_WEEKS): DvcCalendarQuery[] {
  // weekdayOf is 0 on a Sunday, so a Sunday's next Sunday is seven days on.
  const first = addDays(today, 7 - weekdayOf(today))
  return Array.from({ length: weeks }, (_, i) => {
    const firstNight = addDays(first, i * 7)
    return { firstNight, lastNight: addDays(firstNight, DVC_PULL_BLOCK_NIGHTS - 1) }
  })
}

/** What the last weekly pull did, kept as setting `dvc_availability_last_run` so Data collection can say it. */
export interface DvcPullRun {
  ranOn: CivilDate
  /** Blocks in the plan. */
  blocks: number
  /** Requests sent. */
  asked: number
  /** Answers kept as new pulls. */
  kept: number
  /** Answers identical to one already kept. */
  unchanged: number
  /** Blocks skipped because one was kept within DVC_PULL_FRESH_DAYS. */
  skipped: number
  /** Why the run stopped early; null when it went through every block. */
  stoppedBecause: string | null
}

const DvcPullRunSchema = z.object({
  ranOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  blocks: z.number().int().min(0),
  asked: z.number().int().min(0),
  kept: z.number().int().min(0),
  unchanged: z.number().int().min(0),
  skipped: z.number().int().min(0),
  stoppedBecause: z.string().nullable(),
})

/** A kept run read back; anything else (none yet, or an older shape) is null. */
export function parseDvcPullRun(value: unknown): DvcPullRun | null {
  const parsed = DvcPullRunSchema.safeParse(value)
  return parsed.success ? parsed.data : null
}
