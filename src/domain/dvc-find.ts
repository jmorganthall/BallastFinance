/**
 * DVC on Find (D72, proposed; Josh, Nov 29): beside a DVC resort's sleeping
 * price, what renting it with points would come to and how open its rooms
 * looked, both Predicted. Neither changes an option's total or its rank.
 *
 * The rental price is Disney's points charts (D66, kept as
 * `resort_night_points`) for each resort night, in the cheapest chart
 * column of the room the search prices (D75, room.ts; column 0 until the
 * room map has matched a room there), summed and priced at the household's "DVC rental, per
 * point" figure. A night with no chart points means no price at all, never
 * a part-price.
 *
 * The availability hint reads the DVC API's kept answers (the raw layer,
 * source `dvc_availability`): the newest answer covering at least half of
 * the window's resort nights that lists the resort, and that resort's share
 * of rooms not at "none" (`dvcOpennessByResort`); from an answer that asked
 * nights outside the window, a "partial" room is said apart and never
 * counted open (D74). It is a sign about the resort, never a room held, so
 * it is Predicted, never Definite.
 *
 * Also the pull's plan (`dvcPullPlan`, D74) and what its last run did
 * (`DvcPullRun`). Nothing here does I/O.
 */

import { z } from 'zod'
import { addDays, addMonths, compareDates, toDayNumber, weekdayOf, type CivilDate } from './dates'
import { DVC_QUERY_MAX_NIGHTS, dvcOpennessByResort, isDvcResortCode, type DvcAvailabilityRead, type DvcCalendarQuery, type DvcStay } from './dvc-availability'
import { formatCents, type Cents } from './money'
import { CERTAINTY_WORDS, type PointsIndex, type PriceCertainty } from './night-cost'
import { cheapestColumn } from './room'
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
  /** The room's points, summed over the resort nights: the cheapest of its chart columns (D75). */
  points: number
  /** The chart column priced, counted from 0. */
  column: number
  ratePerPointCents: Cents
  cents: Cents
  nights: number
  certainty: PriceCertainty
}

/**
 * The room's cheapest chart column over the nights (D75: the columns a room
 * may be, from the room map; column 0 when none is matched yet), at the
 * household's rate a point. Null when the window has no resort nights or any
 * night has no chart points for every column.
 */
export function dvcRentalEstimate(nights: readonly CivilDate[], resortId: string, points: PointsIndex, ratePerPointCents: Cents, columns: readonly number[] = [0]): DvcRentalEstimate | null {
  const best = cheapestColumn(nights, columns, points.byResort.get(resortId))
  if (best === null) return null
  return { points: best.points, column: best.column, ratePerPointCents, cents: best.points * ratePerPointCents, nights: nights.length, certainty: 'predicted' }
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
  /** Rooms counted open for the window: see `partialCounted`. */
  open: number
  /** Rooms at "partial": some of the asked nights free, not all. */
  partial: number
  /**
   * Whether the partial rooms are in `open`. They are only when the answer
   * asked for no nights outside the window: a partial room in a wider answer
   * (a month asked, a week wanted) may be free only on nights the window
   * does not have, so it is said apart, never counted open.
   */
  partialCounted: boolean
  /** The window's resort nights the answer covers, and how many there are. */
  nightsCovered: number
  nights: number
  /** The nights the answer asked for; its levels are for all of them together. */
  askedNights: number
  asOf: CivilDate
  certainty: PriceCertainty
}

function nightsCovered(nights: readonly CivilDate[], stay: DvcStay): number {
  return nights.filter((n) => compareDates(n, stay.firstNight) >= 0 && compareDates(n, stay.lastNight) <= 0).length
}

/** The share of an answer's rows at one catalogue resort, summed across the codes that mean it. */
function opennessAt(read: DvcAvailabilityRead, resortId: string, partialCounted: boolean): { rooms: number; open: number; partial: number } | null {
  const rows = read.rows.filter((r) => catalogueResortOfDvcCode(r.resortCode) === resortId)
  if (rows.length === 0) return null
  const each = dvcOpennessByResort({ rows, unknown: [] })
  const sum = each.reduce((s, e) => ({ rooms: s.rooms + e.rooms, open: s.open + e.open, partial: s.partial + e.partial }), { rooms: 0, open: 0, partial: 0 })
  return partialCounted ? sum : { ...sum, open: sum.open - sum.partial }
}

/**
 * The newest kept answer (by the day it was pulled; the order given breaks a
 * tie, newest first) covering at least half of the nights and listing the
 * resort, read for that resort. Null when none does.
 *
 * An answer that asked for nights outside the window (D74: a month-wide
 * answer read for a week) gives one level per room for all its nights, so a
 * "partial" room may be free only outside the window: it is counted apart,
 * never as open. Only a room open for the whole stay asked counts open then.
 * Night-by-night detail, where an answer has it, is not read yet.
 */
export function dvcAvailabilityHint(nights: readonly CivilDate[], resortId: string, answers: readonly DvcKeptAnswer[]): DvcAvailabilityHint | null {
  if (nights.length === 0) return null
  const order = answers.map((a, i) => ({ a, i })).sort((x, y) => compareDates(y.a.pulledOn, x.a.pulledOn) || x.i - y.i)
  for (const { a } of order) {
    const covered = nightsCovered(nights, a.stay)
    if (covered * 2 < nights.length) continue
    const partialCounted = a.stay.nights <= covered
    const open = opennessAt(a.read, resortId, partialCounted)
    if (open === null) continue
    return { ...open, partialCounted, nightsCovered: covered, nights: nights.length, askedNights: a.stay.nights, asOf: a.pulledOn, certainty: 'predicted' }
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

/** The hint for one option, or null when the resort is not DVC or neither part has anything to say. The room's columns price the rental (D75). */
export function dvcOptionHint(nights: readonly CivilDate[], resort: { id: string; dvc: boolean }, input: DvcFindInput, columns: readonly number[] = [0]): DvcOptionHint | null {
  if (!resort.dvc) return null
  const rental = dvcRentalEstimate(nights, resort.id, input.points, input.ratePerPointCents, columns)
  const availability = dvcAvailabilityHint(nights, resort.id, input.answers)
  return rental === null && availability === null ? null : { rental, availability }
}

/** "DVC rental about $1,936, Predicted" (whole dollars: it is an estimate). */
export function dvcRentalWords(e: DvcRentalEstimate): string {
  return `DVC rental about ${formatCents(Math.round(e.cents / 100) * 100).replace(/\.00$/, '')}, ${CERTAINTY_WORDS[e.certainty]}`
}

/**
 * "DVC rooms: 6 of 13 open for these nights, as of Nov 29, Predicted", and
 * from a wider answer with rooms only partly free, "..., 2 more free only some
 * nights of the 31 asked, ...".
 */
export function dvcOpenWords(h: DvcAvailabilityHint): string {
  const which = h.nightsCovered === h.nights ? 'these nights' : `${h.nightsCovered} of these ${h.nights} nights`
  const some = !h.partialCounted && h.partial > 0 ? `, ${h.partial} more free only some nights of the ${h.askedNights} asked` : ''
  return `DVC rooms: ${h.open} of ${h.rooms} open for ${which}${some}, as of ${shortDate(h.asOf)}, ${CERTAINTY_WORDS[h.certainty]}`
}

// -- the pull (D72, D74 proposed)

/** Nights in one week block. */
export const DVC_PULL_BLOCK_NIGHTS = 7
/** A block asked for this many days ago or fewer is not asked again. */
export const DVC_PULL_FRESH_DAYS = 6
/** The least time between two requests when asking a week at a time. */
export const DVC_PULL_WEEK_GAP_MS = 3_000
/** The least time between two requests when asking a month at a time: wider answers, asked more slowly. */
export const DVC_PULL_MONTH_GAP_MS = 5_000
/** The most requests one run sends, whatever the horizon, so a run stays a few minutes. */
export const DVC_PULL_MAX_REQUESTS = 60
/** How far ahead the pull asks when the household has no Trips horizon. */
export const DVC_PULL_DEFAULT_MONTHS = 12
/** An answer this wide or wider is month-wide: whether it lists each night decides the pull's shape. */
export const DVC_MONTH_WIDE_NIGHTS = 28

/** The Sunday after today: where the pull starts, so a run on any day of one week asks the same blocks. */
export function dvcPullStart(today: CivilDate): CivilDate {
  // weekdayOf is 0 on a Sunday, so a Sunday's next Sunday is seven days on.
  return addDays(today, 7 - weekdayOf(today))
}

/** Seven nights each, the first starting on the Sunday after today. */
export function dvcPullBlocks(today: CivilDate, weeks: number): DvcCalendarQuery[] {
  const first = dvcPullStart(today)
  return Array.from({ length: Math.max(0, weeks) }, (_, i) => {
    const firstNight = addDays(first, i * 7)
    return { firstNight, lastNight: addDays(firstNight, DVC_PULL_BLOCK_NIGHTS - 1) }
  })
}

/** How the pull asks: a week at a time, or a calendar month at a time. */
export type DvcPullShape = 'week' | 'month'

export interface DvcPullPlan {
  shape: DvcPullShape
  blocks: DvcCalendarQuery[]
  gapMs: number
  /** How many months ahead it covers, as asked. */
  months: number
}

function lastOfMonth(d: CivilDate): CivilDate {
  return addDays(addMonths(`${d.slice(0, 7)}-01`, 1), -1)
}

/**
 * The pull's plan (D74, proposed). It covers the household's Trips horizon
 * (12 months when unset) from the Sunday after today. When a month-wide
 * answer kept earlier listed each night, one request a calendar month says
 * as much as four weeks, so it asks month by month (the first block runs
 * from that Sunday to the month's end), 5 seconds apart. Otherwise one
 * month-wide answer gives one level per room for the whole month, which
 * cannot say which week is open, so it keeps asking a week at a time, 3
 * seconds apart. Never more than DVC_PULL_MAX_REQUESTS blocks.
 */
export function dvcPullPlan(today: CivilDate, horizonMonths: number | null, listsNights: boolean): DvcPullPlan {
  const months = horizonMonths !== null && Number.isInteger(horizonMonths) && horizonMonths > 0 ? horizonMonths : DVC_PULL_DEFAULT_MONTHS
  const start = dvcPullStart(today)
  const end = addDays(addMonths(start, months), -1)
  if (!listsNights) {
    const weeks = Math.min(DVC_PULL_MAX_REQUESTS, Math.ceil((toDayNumber(end) - toDayNumber(start) + 1) / DVC_PULL_BLOCK_NIGHTS))
    return { shape: 'week', blocks: dvcPullBlocks(today, weeks), gapMs: DVC_PULL_WEEK_GAP_MS, months }
  }
  const blocks: DvcCalendarQuery[] = []
  let firstNight = start
  while (compareDates(firstNight, end) <= 0 && blocks.length < DVC_PULL_MAX_REQUESTS) {
    const monthEnd = lastOfMonth(firstNight)
    const lastNight = compareDates(monthEnd, end) < 0 ? monthEnd : end
    blocks.push({ firstNight, lastNight })
    firstNight = addDays(lastNight, 1)
  }
  return { shape: 'month', blocks, gapMs: DVC_PULL_MONTH_GAP_MS, months }
}

/** "the next 12 months, a month at a time, one request every 5 seconds". */
export function dvcPullPlanWords(plan: DvcPullPlan): string {
  const every = `one request every ${Math.round(plan.gapMs / 1000)} seconds`
  return plan.shape === 'month'
    ? `the next ${plan.months} ${plan.months === 1 ? 'month' : 'months'}, a month at a time, ${every}`
    : `the next ${plan.blocks.length} weeks, a week at a time, ${every}`
}

/** The month test on Data collection: the 31 nights from the first of next month, the widest one ask may be. */
export function dvcMonthTestQuery(today: CivilDate): DvcCalendarQuery {
  const firstNight = addMonths(`${today.slice(0, 7)}-01`, 1)
  return { firstNight, lastNight: addDays(firstNight, DVC_QUERY_MAX_NIGHTS - 1) }
}

/** What the last pull did, kept as setting `dvc_availability_last_run` so Data collection can say it. */
export interface DvcPullRun {
  ranOn: CivilDate
  /** How it asked. A run kept before D74 has none and reads as 'week', which is all it could do. */
  shape: DvcPullShape
  /** When it finished, as an instant; null on a run kept before D74. */
  finishedAt: string | null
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
  shape: z.enum(['week', 'month']).default('week'),
  finishedAt: z.string().nullable().default(null),
  blocks: z.number().int().min(0),
  asked: z.number().int().min(0),
  kept: z.number().int().min(0),
  unchanged: z.number().int().min(0),
  skipped: z.number().int().min(0),
  stoppedBecause: z.string().nullable(),
})

/** A kept run read back, an older run as a week run; anything else (none yet, or not a run) is null. */
export function parseDvcPullRun(value: unknown): DvcPullRun | null {
  const parsed = DvcPullRunSchema.safeParse(value)
  return parsed.success ? parsed.data : null
}
