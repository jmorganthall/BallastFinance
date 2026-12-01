/**
 * The trip explorer's options (D68, proposed): Explore grown up. An option
 * is one window in the family's shape at one resort, with what the whole
 * trip costs by car, part by part. Derived per request; nothing here is
 * stored and nothing here does I/O.
 *
 * What an option costs:
 *
 *   sleeping        the resort nights by the night ladder, plus nights on
 *                   the road at the hotel-on-the-way figure (night-cost.ts)
 *   fuel            the drive there and back at the car's miles per gallon
 *   tolls           not known to Ballast: listed, never guessed
 *   tickets         the usual figure by band, times the park days
 *   Park Hopper     on the tickets the party's choice says (trip-party.ts)
 *   Lightning Lane  each park day at the choice for its park
 *   Memory Maker    once, when on
 *   food, souvenirs the usual figures
 *
 * Only sleeping changes between options with the same park days: Disney
 * prices tickets, Lightning Lane and food at the same usual figure whatever
 * the week or the resort, and the drive is the same miles. So the ranking
 * weighs sleeping, compared only between options with the same park days,
 * as Explore does (D55 (4)); the total is there so the number on screen is
 * what the trip costs.
 *
 * How sure: each part carries its own certainty. The option's label is its
 * sleeping part's, since that is the figure that moves between options; a
 * usual figure is Predicted, a flat estimate rather than this trip's price,
 * and a part Ballast has no figure for is left out of the total and named.
 *
 * Lightning Lane by park: Ballast plans each park once before any repeats
 * (park-day-plan.ts), so a window of n park days visits every park n / 4
 * times, and the days left over go to parks the plan picks by crowds on the
 * day. Until there is a trip to plan, those left-over days are priced at
 * the dearest parks' choices, so the figure is never below what the plan
 * could spend.
 */

import { addDays, addMonths, assertCivilDate, compareDates, type CivilDate } from './dates'
import { dvcOptionHint, type DvcFindInput, type DvcOptionHint } from './dvc-find'
import { roomCashGrid, roomKindFrom, STANDARD_ROOM, type RoomKind, type StayRoom } from './room'
import { monthLabel, monthOf, shiftMonth, type CalendarCell, type CalendarMonth } from './park-data'
import { measureWindows, pickTop, windowReasons, type MeasuredWindow, type MeasureInput } from './explore'
import type { Cents } from './money'
import { formatCents } from './money'
import { priceWords, windowPriceOnGrid, type NightGrid, type PriceCertainty, type WindowPrice } from './night-cost'
import type { ThemePark } from './park-day-plan'
import { crowdWord, PARK_LABELS, shortDate, weekdayName } from './trip-plan'
import {
  AREA_WORDS,
  AREAS,
  narrowResorts,
  TIERS,
  tierWords,
  TRANSPORT_MODES,
  TRANSPORT_WORDS,
  type Brand,
  type PlacedResort,
  type ResortArea,
  type ResortNarrowing,
  type ResortTier,
  type TransportMode,
} from './resort'
import {
  DEFAULT_CAR_SEATS,
  fuelCents,
  headCount,
  TripDataError,
  tripFuelEconomy,
  type DriveEstimate,
  type GasPrice,
  type LightningLaneChoice,
  type ReferencePrice,
  type Trip,
  type TravelerBand,
  type TripFuelEconomy,
  type TripVehicle,
} from './trip'
import {
  ADD_ON_PARKS,
  hopsFor,
  LIGHTNING_LANE_WORDS,
  type ParkHopperChoice,
  type TripAddOns,
  type UsualTraveler,
} from './trip-party'
import { exploreTripName, parseParkDays, shapeCode, shapeWindow, shapeWords, type DriveLegs, type ShapedDay, type TripShape } from './trip-shape'
import { BEST_WEEKS_SHOWN, scoresOf, type WeekWeights } from './trip-when'

// ---------------------------------------------------------------- the search

/** The furthest a search may reach: Disney sells rooms about 15 months out. */
export const EXPLORER_MAX_MONTHS = 18

/**
 * One search, read from the address (`/trips?from=…&to=…&days=3-4&area=…`)
 * and never saved. The whole trip, travel days included, fits between
 * `from` and `to`; picking a range exactly a trip long asks for the best
 * resorts for those dates.
 */
export interface ExplorerSearch {
  from: CivilDate
  to: CivilDate
  parkDays: { min: number; max: number }
  narrowing: ResortNarrowing
  /** The whole trip at most this, when said. */
  underCents: Cents | null
  /** Only options whose every resort night is Definite. */
  definiteOnly: boolean
  /** Best weighs how busy, school and sleeping, as Explore does; Cheapest is the whole trip's total. */
  sort: ExplorerSort
  /** This search's own Lightning Lane, Park Hopper and Memory Maker, over the usual ones. */
  addOns: AddOnChange
  /** One set of dates to open, by its first park day and park days; null on Find. */
  focus: WindowKey | null
  /** Who goes, by Disney's bands, Google Flights' passenger count; null is the usual party. */
  people: PartyCount | null
  /** Only these parks: park days, Lightning Lane and how busy are read at them alone; null is all four. */
  parks: ThemePark[] | null
  /** How to drive: straight through, a night on the way down, or one each way; null is the family's shape. */
  drive: DriveChoice | null
  /** The room kind (D75); null is each resort's cheapest room that sleeps everyone. */
  room: RoomKind | null
  /**
   * The first of the months Find's date grid shows ("2027-03"); null is the
   * month of `from`. Earlier and Later move it; it never changes the dates
   * searched.
   */
  month: string | null
}

/** How many go in each of Disney's bands. */
export interface PartyCount {
  adults: number
  /** 3 to 9. */
  children: number
  /** Under 3: no ticket. */
  infants: number
}

/** The party a search with nobody usual starts from, as Google Flights starts from one passenger. */
export const DEFAULT_PARTY_COUNT: PartyCount = { adults: 2, children: 0, infants: 0 }

export type DriveChoice = 'straight' | 'up' | 'both'
export const DRIVE_CHOICES: readonly DriveChoice[] = ['straight', 'up', 'both']
export const DRIVE_CHOICE_WORDS: Record<DriveChoice, string> = {
  straight: 'Straight through',
  up: 'A night on the way down',
  both: 'A night each way',
}

/** The legs a drive choice lays out. */
export function driveLegs(choice: DriveChoice | null): DriveLegs | null {
  if (choice === null) return null
  if (choice === 'straight') return { down: 'full', home: 'full' }
  if (choice === 'up') return { down: 'split', home: 'full' }
  return { down: 'split', home: 'split' }
}

/**
 * The drive choice the household's own rules come to on an ordinary trip,
 * one with no school day or can't-go date in the way, so Find can show it
 * rather than "our usual". Null when no drive is known, when the shortest
 * and longest trips of the search would drive differently, or when the
 * rules give a shape no choice names (a night on the way home only).
 */
export function usualDriveChoice(input: {
  driveMinutes: number | null
  stretchMinutes: number
  splitWhenFree: boolean
  parkDays: { min: number; max: number }
}): DriveChoice | null {
  const { driveMinutes } = input
  if (driveMinutes === null) return null
  const choiceOf = (parkDays: number): DriveChoice | null => {
    const w = shapeWindow({
      // Any ordinary week: nothing about the date changes the rules once school and can't-go are out of the way.
      firstParkDate: '2027-02-10',
      parkDays,
      driveMinutes,
      stretchMinutes: input.stretchMinutes,
      splitWhenFree: input.splitWhenFree,
      isSchoolDay: () => false,
      isCantGo: () => false,
    })
    const down = w.down === 'split' || w.down === 'split_quick'
    const home = w.home === 'split'
    if (!down && !home) return 'straight'
    if (down && !home) return 'up'
    if (down && home) return 'both'
    return null
  }
  const shortest = choiceOf(input.parkDays.min)
  return shortest !== null && shortest === choiceOf(input.parkDays.max) ? shortest : null
}

/** The count of a party, by band. */
export function partyCount(party: readonly Pick<UsualTraveler, 'band'>[]): PartyCount {
  const h = headCount(party)
  return { adults: h.adults, children: h.children, infants: h.infants }
}

/**
 * The party a search prices: the usual one, or, with a count said, the
 * usual people band by band (names and Park Hopper kept) with others added
 * or dropped to make the count. An empty usual party with no count is two
 * adults.
 */
export function partyFor(count: PartyCount | null, usual: readonly UsualTraveler[]): UsualTraveler[] {
  const want = count ?? (usual.length > 0 ? null : DEFAULT_PARTY_COUNT)
  if (want === null) return [...usual]
  const out: UsualTraveler[] = []
  const bands: [TravelerBand, number, string][] = [
    ['adult', want.adults, 'Adult'],
    ['child', want.children, 'Child'],
    ['infant', want.infants, 'Under 3'],
  ]
  for (const [band, n, word] of bands) {
    const theirs = usual.filter((t) => t.band === band)
    for (let i = 0; i < n; i++) out.push(theirs[i] ?? { name: `${word} ${i + 1}`, band, driver: false, parkHopper: false })
  }
  return out
}

/** "2 adults, 1 child", for the People button. */
export function partyCountWords(c: PartyCount): string {
  const parts = [plural(c.adults, 'adult', 'adults')]
  if (c.children > 0) parts.push(plural(c.children, 'child', 'children'))
  if (c.infants > 0) parts.push(`${c.infants} under 3`)
  return parts.join(', ')
}

/** At most this many in each band: a family, not a tour group. */
export const PARTY_BAND_MAX = 9

function countFrom(params: Readonly<Record<string, string | undefined>>): PartyCount | null {
  const raw = [params.adults, params.kids, params.under3]
  if (raw.every((r) => r === undefined || r.trim() === '')) return null
  const [adults, children, infants] = raw.map((r) => (r === undefined || r.trim() === '' ? 0 : Number(r))) as [number, number, number]
  for (const n of [adults, children, infants]) {
    if (!Number.isInteger(n) || n < 0 || n > PARTY_BAND_MAX) throw new TripDataError(`Each kind of guest is a whole number from 0 to ${PARTY_BAND_MAX}.`)
  }
  if (adults < 1) throw new TripDataError('A trip needs at least one adult.')
  return { adults, children, infants }
}

export type ExplorerSort = 'best' | 'cheapest'
export const EXPLORER_SORTS: readonly ExplorerSort[] = ['best', 'cheapest']
export const EXPLORER_SORT_WORDS: Record<ExplorerSort, string> = { best: 'Best', cheapest: 'Cheapest' }

/** One set of dates: a first park day and how many park days give exactly one shape. */
export interface WindowKey {
  firstParkDate: CivilDate
  parkDays: number
}

/** A search's add-on choices over the household's usual ones; an empty entry is the usual. */
export interface AddOnChange {
  lightningLane: Partial<Record<ThemePark, LightningLaneChoice>>
  parkHopper: ParkHopperChoice | null
  memoryMaker: boolean | null
}

export const NO_ADD_ON_CHANGE: AddOnChange = { lightningLane: {}, parkHopper: null, memoryMaker: null }

/** Short codes for the address: `ll=mk-premier,ep-multi`. */
export const PARK_CODES: Record<ThemePark, string> = { magic_kingdom: 'mk', epcot: 'ep', hollywood_studios: 'hs', animal_kingdom: 'ak' }
const LL_CODES: Record<LightningLaneChoice, string> = { none: 'none', multi_pass: 'multi', premier: 'premier' }
const LL_CHOICES: readonly LightningLaneChoice[] = ['none', 'multi_pass', 'premier']
const HOPPER_CHOICES: readonly ParkHopperChoice[] = ['everyone', 'nobody', 'per_person']

/** The usual add-ons with a search's changes laid over them. */
export function withAddOns(usual: TripAddOns, change: AddOnChange): TripAddOns {
  const lightningLane = { ...usual.lightningLane }
  for (const park of ADD_ON_PARKS) {
    const c = change.lightningLane[park]
    if (c !== undefined) lightningLane[park] = c
  }
  return { memoryMaker: change.memoryMaker ?? usual.memoryMaker, parkHopper: change.parkHopper ?? usual.parkHopper, lightningLane }
}

/** The change that sets one add-on to `value`, dropping it where that is the usual. */
export function changeAddOn(
  change: AddOnChange,
  usual: TripAddOns,
  set: { park: ThemePark; lightningLane: LightningLaneChoice } | { parkHopper: ParkHopperChoice } | { memoryMaker: boolean },
): AddOnChange {
  const out: AddOnChange = { lightningLane: { ...change.lightningLane }, parkHopper: change.parkHopper, memoryMaker: change.memoryMaker }
  if ('park' in set) {
    if (usual.lightningLane[set.park] === set.lightningLane) delete out.lightningLane[set.park]
    else out.lightningLane[set.park] = set.lightningLane
  } else if ('parkHopper' in set) out.parkHopper = usual.parkHopper === set.parkHopper ? null : set.parkHopper
  else out.memoryMaker = usual.memoryMaker === set.memoryMaker ? null : set.memoryMaker
  return out
}

/** Whether a search changes any add-on from the usual. */
export function addOnsChanged(change: AddOnChange): boolean {
  return Object.keys(change.lightningLane).length > 0 || change.parkHopper !== null || change.memoryMaker !== null
}

function addOnChangeFrom(params: Readonly<Record<string, string | undefined>>): AddOnChange {
  const lightningLane: Partial<Record<ThemePark, LightningLaneChoice>> = {}
  for (const part of (params.ll ?? '').split(',').map((p) => p.trim()).filter((p) => p !== '')) {
    const [code, choiceCode] = part.split('-')
    const park = ADD_ON_PARKS.find((pk) => PARK_CODES[pk] === code)
    const choice = LL_CHOICES.find((c) => LL_CODES[c] === choiceCode)
    if (!park || !choice) throw new TripDataError(`"${part}" is not a Lightning Lane choice, like mk-premier.`)
    lightningLane[park] = choice
  }
  let parkHopper: ParkHopperChoice | null = null
  if (params.hop?.trim()) {
    parkHopper = HOPPER_CHOICES.find((c) => c === params.hop!.trim()) ?? null
    if (parkHopper === null) throw new TripDataError('Park Hopper is everyone, nobody or per_person.')
  }
  let memoryMaker: boolean | null = null
  if (params.mm?.trim()) {
    if (params.mm.trim() !== 'on' && params.mm.trim() !== 'off') throw new TripDataError('Memory Maker is on or off.')
    memoryMaker = params.mm.trim() === 'on'
  }
  return { lightningLane, parkHopper, memoryMaker }
}

function listOf<T extends string>(raw: string | undefined, allowed: readonly T[], what: string): T[] | undefined {
  if (raw === undefined || raw.trim() === '') return undefined
  const out: T[] = []
  for (const part of raw.split(',').map((p) => p.trim()).filter((p) => p !== '')) {
    const hit = allowed.find((a) => a === part)
    if (!hit) throw new TripDataError(`"${part}" is not a ${what}.`)
    if (!out.includes(hit)) out.push(hit)
  }
  return out.length > 0 ? out : undefined
}

const BRANDS: readonly Brand[] = ['disney', 'universal']
const ALL_TIERS: readonly ResortTier[] = [...new Set<ResortTier>([...TIERS.disney, ...TIERS.universal])]

/**
 * The search an address asks for, over the household's defaults: no dates
 * means tomorrow to the horizon (Explore as it is), no park days means the
 * usual shape. Anything that is not a search is refused in words.
 */
export function explorerSearchFrom(
  params: Readonly<Record<string, string | undefined>>,
  defaults: { today: CivilDate; horizonMonths: number; parkDays: { min: number; max: number } },
): ExplorerSearch {
  const { from, to, month } = explorerDatesFrom(params, defaults)
  const tomorrow = addDays(defaults.today, 1)

  const parkDays = params.days?.trim() ? parseParkDays(params.days) : defaults.parkDays
  if (!parkDays) throw new TripDataError('Park days are a number or a range, like 3 or 3-4.')

  const narrowing: ResortNarrowing = {}
  const brands = listOf(params.brand, BRANDS, 'brand')
  if (brands) narrowing.brands = brands
  const areas = listOf<ResortArea>(params.area, AREAS, 'resort area')
  if (areas) narrowing.areas = areas
  const tiers = listOf(params.tier, ALL_TIERS, 'resort tier')
  if (tiers) narrowing.tiers = tiers
  const modes = listOf<TransportMode>(params.way, TRANSPORT_MODES, 'way to the parks')
  if (modes) narrowing.modes = modes
  const resortIds = params.resort?.split(',').map((r) => r.trim()).filter((r) => /^[a-z0-9-]+$/.test(r))
  if (resortIds && resortIds.length > 0) narrowing.resortIds = resortIds

  let underCents: Cents | null = null
  if (params.under?.trim()) {
    const dollars = Number(params.under.replace(/[$,\s]/g, ''))
    if (!Number.isInteger(dollars) || dollars <= 0 || dollars > 200_000) throw new TripDataError('"Under" is a whole number of dollars.')
    underCents = dollars * 100
  }
  const sort: ExplorerSort = params.sort === 'cheapest' ? 'cheapest' : 'best'

  let focus: WindowKey | null = null
  if (params.park?.trim() || params.pd?.trim()) {
    const firstParkDate = params.park?.trim() ?? ''
    const n = Number(params.pd)
    try {
      assertCivilDate(firstParkDate)
    } catch {
      throw new TripDataError('Those dates are not a trip Ballast can open.')
    }
    if (!Number.isInteger(n) || n < 1 || n > 14) throw new TripDataError('Those dates are not a trip Ballast can open.')
    if (compareDates(firstParkDate, tomorrow) < 0) throw new TripDataError('Those dates have passed.')
    if (compareDates(firstParkDate, addMonths(defaults.today, EXPLORER_MAX_MONTHS)) > 0) throw new TripDataError(`The search reaches ${EXPLORER_MAX_MONTHS} months out at most.`)
    focus = { firstParkDate, parkDays: n }
  }
  const parks = listOf(params.parks, ADD_ON_PARKS.map((p) => PARK_CODES[p]), 'park, like mk')
  let drive: DriveChoice | null = null
  if (params.stop?.trim()) {
    drive = DRIVE_CHOICES.find((c) => c === params.stop!.trim()) ?? null
    if (drive === null) throw new TripDataError('The drive is straight, up or both.')
  }
  return {
    from,
    to,
    parkDays,
    narrowing,
    underCents,
    definiteOnly: params.definite === '1',
    sort,
    addOns: addOnChangeFrom(params),
    focus,
    people: countFrom(params),
    parks: parks ? ADD_ON_PARKS.filter((p) => parks.includes(PARK_CODES[p])) : null,
    drive,
    room: roomKindFrom(params.room),
    month,
  }
}

/**
 * The dates a search covers and the first month its date grid shows, read
 * from the address alone: the page asks for those months' calendars
 * before the search is priced. The rest of the search is explorerSearchFrom.
 */
export function explorerDatesFrom(
  params: Readonly<Record<string, string | undefined>>,
  defaults: { today: CivilDate; horizonMonths: number },
): Pick<ExplorerSearch, 'from' | 'to' | 'month'> {
  const tomorrow = addDays(defaults.today, 1)
  const from = params.from?.trim() || tomorrow
  const to = params.to?.trim() || addMonths(defaults.today, defaults.horizonMonths)
  try {
    assertCivilDate(from)
    assertCivilDate(to)
  } catch {
    throw new TripDataError('The dates need to be real days.')
  }
  if (compareDates(from, tomorrow) < 0) throw new TripDataError('The search starts tomorrow at the earliest.')
  if (compareDates(to, from) <= 0) throw new TripDataError('The last day comes after the first.')
  if (compareDates(to, addMonths(defaults.today, EXPLORER_MAX_MONTHS)) > 0) throw new TripDataError(`The search reaches ${EXPLORER_MAX_MONTHS} months out at most.`)
  const month = params.month?.trim() || null
  if (month !== null && !/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) throw new TripDataError('The months to show start with a year and month, like 2027-03.')
  return { from, to, month }
}

/**
 * The address's values as one string each: a form with ticks sends a key
 * once per tick (`tier=deluxe&tier=moderate`), which reads as a list.
 */
export function flatParams(params: Readonly<Record<string, string | readonly string[] | undefined>>): Record<string, string | undefined> {
  const out: Record<string, string | undefined> = {}
  for (const [k, v] of Object.entries(params)) out[k] = typeof v === 'string' || v === undefined ? v : v.join(',')
  return out
}

// ---------------------------------------------------------------- the parts

export type CostPartKey = 'sleeping' | 'fuel' | 'tolls' | 'tickets' | 'park_hopper' | 'lightning_lane' | 'memory_maker' | 'food' | 'souvenirs'

/** One part of an option's cost, with how sure it is and where it came from. */
export interface CostPart {
  key: CostPartKey
  label: string
  /** Null when Ballast has no figure; the part is then left out of the total and named. */
  cents: Cents | null
  certainty: PriceCertainty
  /** True for the part that changes between options with the same park days. */
  varies: boolean
  /** How it was worked out, in words. */
  detail: string
  asOf: CivilDate | null
  sourceUrl: string | null
}

/** What the explorer needs to price the parts that don't change with the resort. */
export interface FixedCostInput {
  party: readonly UsualTraveler[]
  addOns: TripAddOns
  referencePrices: readonly ReferencePrice[]
  drive: DriveEstimate | null
  gasPrice: GasPrice | null
  economy: TripFuelEconomy
  /** Only these parks get park days; absent or null is all four. */
  parks?: readonly ThemePark[] | null
}

function usualPart(
  key: CostPartKey,
  label: string,
  price: ReferencePrice | undefined,
  quantity: number,
  detail: (amount: string) => string,
): CostPart {
  if (!price) return { key, label, cents: null, certainty: 'unknown', varies: false, detail: 'No usual figure yet', asOf: null, sourceUrl: null }
  return {
    key,
    label,
    cents: quantity * price.amountCents,
    certainty: 'predicted',
    varies: false,
    detail: detail(formatCents(price.amountCents)),
    asOf: price.asOf,
    sourceUrl: price.sourceUrl,
  }
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`

/**
 * Getting there by car: fuel at the car's figure, and tolls, which Ballast
 * has no figure for. The nights on the road are part of sleeping.
 */
export function travelCost(input: Pick<FixedCostInput, 'drive' | 'gasPrice' | 'economy'>): CostPart[] {
  const { drive, gasPrice: gas, economy } = input
  let fuel: CostPart
  if (drive && gas && economy.state === 'known') {
    const miles = Math.round(drive.miles * 2)
    fuel = {
      key: 'fuel',
      label: 'Fuel, there and back',
      cents: fuelCents({ roundTripMiles: drive.miles * 2, mpg: economy.mpg, centsPerGallon: gas.centsPerGallon }),
      certainty: 'predicted',
      varies: false,
      detail: `${miles} miles at ${economy.mpg} mpg${economy.vehicleName ? ` (${economy.vehicleName})` : ''}, gas ${formatCents(gas.centsPerGallon)} a gallon`,
      asOf: compareDates(drive.fetchedOn, gas.observationDate) < 0 ? drive.fetchedOn : gas.observationDate,
      sourceUrl: null,
    }
  } else {
    const why =
      economy.state === 'no_mpg'
        ? `Add miles per gallon to ${economy.vehicleName} to price it`
        : economy.state === 'no_car'
          ? 'No car with miles per gallon yet'
          : 'Check the drive and the gas price to price it'
    fuel = { key: 'fuel', label: 'Fuel, there and back', cents: null, certainty: 'unknown', varies: false, detail: why, asOf: null, sourceUrl: null }
  }
  const tolls: CostPart = { key: 'tolls', label: 'Tolls, each way', cents: null, certainty: 'unknown', varies: false, detail: 'Not in the total: Ballast has no toll figure', asOf: null, sourceUrl: null }
  return [fuel, tolls]
}

/**
 * The parks a window of n park days visits, for pricing Lightning Lane:
 * each park n / 4 times, and the days left over at the parks whose choice
 * costs most (see the top of this file).
 */
export function lightningLaneParks(
  parkDays: number,
  addOns: TripAddOns,
  perDayCents: (choice: LightningLaneChoice) => Cents,
  among: readonly ThemePark[] = ADD_ON_PARKS,
): ThemePark[] {
  const pool = among.length > 0 ? among : ADD_ON_PARKS
  const parks: ThemePark[] = []
  for (let round = 0; round < Math.floor(parkDays / pool.length); round++) parks.push(...pool)
  const left = parkDays % pool.length
  const dearest = [...pool].sort((a, b) => perDayCents(addOns.lightningLane[b]) - perDayCents(addOns.lightningLane[a]) || ADD_ON_PARKS.indexOf(a) - ADD_ON_PARKS.indexOf(b))
  parks.push(...dearest.slice(0, left))
  return parks
}

/**
 * Everything but sleeping and the drive, for a number of park days and a
 * trip of `tripDays` days: the same for every resort and every week.
 */
export function partyCosts(input: Pick<FixedCostInput, 'party' | 'addOns' | 'referencePrices' | 'parks'>, parkDays: number, tripDays: number): CostPart[] {
  const prices = new Map(input.referencePrices.map((p) => [p.key, p]))
  const heads = headCount(input.party)
  const parts: CostPart[] = []

  // Tickets, by band. Under 3 needs none.
  const adult = prices.get('tickets_adult_per_day')
  const child = prices.get('tickets_child_per_day')
  if (heads.guests > 0 && adult && child) {
    parts.push({
      key: 'tickets',
      label: 'Park tickets',
      cents: (heads.adults * adult.amountCents + heads.children * child.amountCents) * parkDays,
      certainty: 'predicted',
      varies: false,
      detail: [
        heads.adults > 0 ? `${plural(heads.adults, 'adult', 'adults')} at ${formatCents(adult.amountCents)}` : null,
        heads.children > 0 ? `${plural(heads.children, 'child', 'children')} at ${formatCents(child.amountCents)}` : null,
      ]
        .filter((p): p is string => p !== null)
        .join(' and ') + ` a day, ${plural(parkDays, 'day', 'days')}`,
      asOf: compareDates(adult.asOf, child.asOf) < 0 ? adult.asOf : child.asOf,
      sourceUrl: adult.sourceUrl,
    })
  } else if (heads.guests > 0) {
    parts.push({ key: 'tickets', label: 'Park tickets', cents: null, certainty: 'unknown', varies: false, detail: 'No usual ticket figure yet', asOf: null, sourceUrl: null })
  }

  // Park Hopper, on the tickets the party's choice says.
  const hopping = hopsFor(input.party, input.addOns.parkHopper).filter(Boolean).length
  if (hopping > 0) {
    parts.push(usualPart('park_hopper', 'Park Hopper', prices.get('park_hopper_per_ticket'), hopping, (a) => `${plural(hopping, 'ticket', 'tickets')} at ${a}`))
  }

  // Lightning Lane, each park day at its park's choice.
  if (heads.guests > 0 && parkDays > 0) {
    const multi = prices.get('ll_multi_pass_per_person_per_day')
    const premier = prices.get('ll_premier_per_person_per_day')
    const perDay = (c: LightningLaneChoice): Cents => (c === 'multi_pass' ? (multi?.amountCents ?? 0) : c === 'premier' ? (premier?.amountCents ?? 0) : 0)
    const pool = input.parks && input.parks.length > 0 ? input.parks : ADD_ON_PARKS
    const parks = lightningLaneParks(parkDays, input.addOns, perDay, pool)
    const paid = parks.filter((p) => input.addOns.lightningLane[p] !== 'none')
    if (paid.length > 0) {
      const missing = paid.some((p) => (input.addOns.lightningLane[p] === 'multi_pass' ? !multi : !premier))
      const choices = new Set(paid.map((p) => input.addOns.lightningLane[p]))
      const used = [choices.has('multi_pass') ? multi : undefined, choices.has('premier') ? premier : undefined].filter((p): p is ReferencePrice => p !== undefined)
      const exact = parkDays % pool.length === 0 || new Set(pool.map((p) => input.addOns.lightningLane[p])).size === 1
      parts.push({
        key: 'lightning_lane',
        label: 'Lightning Lane',
        cents: missing ? null : paid.reduce((s, p) => s + perDay(input.addOns.lightningLane[p]), 0) * heads.guests,
        certainty: missing ? 'unknown' : 'predicted',
        varies: false,
        detail:
          paid.map((p) => `${PARK_LABELS[p]} ${LIGHTNING_LANE_WORDS[input.addOns.lightningLane[p]]}`).join(', ') +
          `, ${plural(heads.guests, 'guest', 'guests')}` +
          (exact ? '' : '; the days left after each park once are priced at the dearer parks'),
        asOf: used.reduce<CivilDate | null>((o, p) => (o === null || compareDates(p.asOf, o) < 0 ? p.asOf : o), null),
        sourceUrl: used[0]?.sourceUrl ?? null,
      })
    }
  }

  if (input.addOns.memoryMaker) parts.push(usualPart('memory_maker', 'Memory Maker', prices.get('memory_maker_flat'), 1, (a) => `once, ${a}`))
  if (heads.guests > 0) {
    parts.push(usualPart('food', 'Food out of pocket', prices.get('dining_out_of_pocket_per_person_per_day'), heads.guests * tripDays, (a) => `${plural(heads.guests, 'guest', 'guests')}, ${plural(tripDays, 'day', 'days')} at ${a}`))
    parts.push(usualPart('souvenirs', 'Souvenirs', prices.get('souvenirs_per_person'), heads.guests, (a) => `${plural(heads.guests, 'guest', 'guests')} at ${a}`))
  }
  return parts
}

/** Sleeping as a part: the resort nights and the nights on the road, labelled by its least sure night; the room first when one is named (D75). */
export function sleepingPart(price: WindowPrice, room?: Pick<StayRoom, 'words'>): CostPart {
  const l = price.lodging
  const road = price.roadNights > 0 ? `, ${plural(price.roadNights, 'night', 'nights')} on the way at ${formatCents(price.roadNightCents)}` : ''
  return {
    key: 'sleeping',
    label: 'Sleeping',
    cents: price.cents,
    certainty: l.certainty,
    varies: true,
    detail: `${room ? `${room.words}, ` : ''}${plural(l.nights, 'night', 'nights')} at the resort, ${priceWords(price)}${road}`,
    asOf: l.oldestAsOf,
    sourceUrl: null,
  }
}

// ---------------------------------------------------------------- options

/** One window at one resort, with what the whole trip costs. */
export interface TripOption {
  window: Omit<MeasuredWindow, 'blackedOut'>
  resort: PlacedResort
  parts: CostPart[]
  /** Every part with a figure; null until sleeping is known. */
  totalCents: Cents | null
  /** Labels of the parts left out of the total. */
  notIncluded: string[]
  /** What the ranking weighs: sleeping. */
  varyingCents: Cents | null
  /** Sleeping's certainty: the figure that moves between options. */
  certainty: PriceCertainty
  /** Lower is better. To three places. */
  score: number
  reasons: string[]
  /** The shape in words. */
  words: string
  /**
   * At a DVC resort, what renting with points would come to and how open
   * its rooms looked (D72, proposed), both Predicted. Beside the option,
   * never in its total or its rank; set only on the options Find shows.
   */
  dvc?: DvcOptionHint | null
  /** The room priced (D75). */
  room: StayRoom
}

export interface ExplorerInput extends Omit<MeasureInput, 'from' | 'lastStart' | 'priceOf' | 'parkDays'> {
  search: ExplorerSearch
  /** Every resort with a room for the search (D75), each with that room and its night grid; no room is a standard room, as Find priced before rooms. */
  stays: readonly { resort: PlacedResort; room?: StayRoom; grid: NightGrid }[]
  roadNightCents: Cents
  costs: FixedCostInput
  weights?: WeekWeights
  limit?: number
  /** The kept charts, the household's rate a point and the kept DVC API answers, for the DVC hint; without it no option has one. */
  dvc?: DvcFindInput
}

export interface ExplorerResult {
  /** The best options, one per stretch of dates. */
  top: TripOption[]
  /** Windows in the dates, before any resort or filter. */
  windows: number
  /** Options priced: windows times resorts. */
  considered: number
  excludedByBlackout: number
  excludedByPrice: number
  excludedByCertainty: number
  /** Resorts the narrowing keeps. */
  resorts: number
  /**
   * Each resort's cheapest whole trip in the dates, under the same filters
   * but before the narrowing, so a chip can say what it costs you.
   */
  bestByResort: Record<string, Cents>
  /** The cheapest whole trip among the resorts kept; null when none is priced. */
  bestCents: Cents | null
  /** Find's list: the best sets of dates, each with its cheapest resort, in the search's order. */
  choices: WindowChoice[]
  /** When the search opens one set of dates: every resort kept for it, cheapest first. */
  focused: TripOption[]
  /**
   * Google Flights' price calendar: for each day a trip can leave on, the
   * cheapest whole trip that fits every pick, and the dates it is.
   */
  byStart: Record<CivilDate, StartPrice>
}

/** The cheapest trip leaving on one day, under the search's picks. */
export interface StartPrice {
  cents: Cents
  window: WindowKey
  /** Every day of that trip, travel or park, so the grid can show what the price is for. */
  trip: TripMarkDay[]
}

/**
 * How a day of a start's trip is shown when the start is pointed at on
 * Find's grid, as two halves: the top is the morning, the bottom the
 * afternoon and evening. The mark names a page attribute matched by
 * Tailwind, so it holds no underscore: Tailwind reads one as a space.
 *
 *   travel   a whole travel day
 *   park     a whole park day
 *   evening  home in the morning, on the road in the evening (we leave after school)
 *   arrive   the morning leg of a split drive, then the parks (a quick first park day)
 *   depart   the parks, then on the road in the evening (a quick last park day)
 */
export type TripMark = 'travel' | 'park' | 'evening' | 'arrive' | 'depart'

export const TRIP_MARKS: readonly TripMark[] = ['travel', 'park', 'evening', 'arrive', 'depart']

export const TRIP_MARK_WORDS: Record<TripMark, string> = {
  travel: 'Travel day',
  park: 'Park day',
  evening: 'Leave in the evening',
  arrive: 'Drive in the morning, then park',
  depart: 'Park, then drive in the evening',
}

/** What each half of a marked day is: null is a half at home. */
export type DayHalf = 'travel' | 'park' | null

export const TRIP_MARK_HALVES: Record<TripMark, { morning: DayHalf; evening: DayHalf }> = {
  travel: { morning: 'travel', evening: 'travel' },
  park: { morning: 'park', evening: 'park' },
  evening: { morning: null, evening: 'travel' },
  arrive: { morning: 'travel', evening: 'park' },
  depart: { morning: 'park', evening: 'travel' },
}

export interface TripMarkDay {
  date: CivilDate
  mark: TripMark
}

/**
 * A trip's days as the grid marks them. A quick park day right after the
 * evening we leave is the arrival (the morning leg, then the parks); any
 * other quick park day is the last one, ending on the road home.
 */
export function tripMarks(days: readonly ShapedDay[]): TripMarkDay[] {
  return days.map((d, i) => {
    if (d.role === 'leave_evening') return { date: d.date, mark: 'evening' }
    if (d.role === 'quick_park') {
      const afterLeaving = i > 0 && days[i - 1]!.role === 'leave_evening'
      return { date: d.date, mark: afterLeaving ? 'arrive' : 'depart' }
    }
    return { date: d.date, mark: d.role === 'park' ? 'park' : 'travel' }
  })
}

/** The trip's days for the page to read on hover: "2027-01-03:travel 2027-01-04:park". */
export function tripMarksAttr(trip: readonly TripMarkDay[]): string {
  return trip.map((d) => `${d.date}:${d.mark}`).join(' ')
}

/** The cheapest priced option leaving on each day. */
export function cheapestByStart(options: readonly Pick<TripOption, 'window' | 'totalCents'>[]): Record<CivilDate, StartPrice> {
  const out: Record<CivilDate, StartPrice> = {}
  for (const o of options) {
    if (o.totalCents === null) continue
    const have = out[o.window.startDate]
    if (have === undefined || o.totalCents < have.cents) {
      out[o.window.startDate] = { cents: o.totalCents, window: { firstParkDate: o.window.firstParkDate, parkDays: o.window.parkDays }, trip: tripMarks(o.window.days) }
    }
  }
  return out
}

/** A price small enough for a calendar cell: "$412", "$4.2k". */
export function gridCents(cents: Cents): string {
  const dollars = Math.round(cents / 100)
  return dollars < 1000 ? `$${dollars}` : `$${(dollars / 1000).toFixed(1).replace(/\.0$/, '')}k`
}

/** How a start's price sits among the rest on the grid, Google Flights' green for the low third. */
export type StartLevel = 'low' | 'typical' | 'high'

/**
 * Where a start's price sits among every start the search priced, not only
 * the months on screen: the low third is low, the top third high, as
 * Google Flights shades its calendar.
 */
export function startLevels(byStart: Readonly<Record<CivilDate, StartPrice>>): (cents: Cents) => StartLevel {
  const prices = Object.values(byStart)
    .map((p) => p.cents)
    .sort((a, b) => a - b)
  const lowTo = prices[Math.floor((prices.length - 1) / 3)]
  const highFrom = prices[Math.ceil(((prices.length - 1) * 2) / 3)]
  return (cents) => {
    if (lowTo === undefined || highFrom === undefined || lowTo === highFrom) return 'typical'
    if (cents <= lowTo) return 'low'
    if (cents >= highFrom) return 'high'
    return 'typical'
  }
}

/** How many months Find's date grid shows at a time. */
export const FIND_MONTHS_SHOWN = 3

/** The months Find's date grid shows, and where Earlier and Later go; null where the search's dates end. */
export interface FindMonths {
  months: string[]
  earlier: string | null
  later: string | null
}

/**
 * The three months on Find: from the month asked for, else the month of
 * `from`, kept inside the search's dates (a month before `from`'s, or one
 * that would leave the last month past `to`'s, is moved back in). Earlier
 * and Later page three months at a time and stop at the search's ends.
 */
export function findMonths(search: Pick<ExplorerSearch, 'from' | 'to' | 'month'>): FindMonths {
  const first = monthOf(search.from)
  const lastStart = maxMonth(first, shiftMonth(monthOf(search.to), 1 - FIND_MONTHS_SHOWN))
  const start = minMonth(maxMonth(search.month ?? first, first), lastStart)
  return {
    months: Array.from({ length: FIND_MONTHS_SHOWN }, (_, i) => shiftMonth(start, i)),
    earlier: start > first ? maxMonth(first, shiftMonth(start, -FIND_MONTHS_SHOWN)) : null,
    later: start < lastStart ? minMonth(lastStart, shiftMonth(start, FIND_MONTHS_SHOWN)) : null,
  }
}

/** The months shown, in words: "March to May 2027", or "December 2026 to February 2027" across a new year. */
export function findMonthsWords(months: readonly string[]): string {
  const first = months[0]
  const last = months[months.length - 1]
  if (first === undefined || last === undefined) return ''
  if (first === last) return monthLabel(first)
  return first.slice(0, 4) === last.slice(0, 4) ? `${monthLabel(first).replace(/ \d{4}$/, '')} to ${monthLabel(last)}` : `${monthLabel(first)} to ${monthLabel(last)}`
}

// "2027-03" sorts as text.
const maxMonth = (a: string, b: string): string => (a > b ? a : b)
const minMonth = (a: string, b: string): string => (a < b ? a : b)

/** One day on Find's date grid: the park calendar's day, with the cheapest trip leaving it. */
export interface FindDay {
  /** The day as the park calendar reads it: how busy, school, days we cannot go. */
  cell: CalendarCell
  /** The cheapest whole trip leaving this day under the picks; null outside the search's dates or where none is priced. */
  price: StartPrice | null
  level: StartLevel | null
  /** Inside the search's dates. */
  inSearch: boolean
  /** Everything on the cell in words, for a screen reader and a hover. */
  words: string
}

/** A month of Find's date grid, Sunday first, padded with nulls as the park calendar's month is. */
export interface FindMonth {
  month: string
  words: string
  weeks: (FindDay | null)[][]
}

/**
 * Find's date grid: each month's park calendar, each day with the cheapest
 * trip leaving it when the day is inside the search's dates.
 */
export function findGrid(byStart: Readonly<Record<CivilDate, StartPrice>>, search: Pick<ExplorerSearch, 'from' | 'to'>, calendars: readonly CalendarMonth[]): FindMonth[] {
  const levelOf = startLevels(byStart)
  return calendars.map((m) => ({
    month: m.month,
    words: m.label,
    weeks: m.weeks.map((week) =>
      week.map((cell) => {
        if (cell === null) return null
        const inSearch = compareDates(cell.date, search.from) >= 0 && compareDates(cell.date, search.to) <= 0
        const price = inSearch && byStart[cell.date] !== undefined ? byStart[cell.date]! : null
        const day = { cell, price, level: price === null ? null : levelOf(price.cents), inSearch }
        return { ...day, words: findDayWords(day) }
      }),
    ),
  }))
}

/**
 * A day on Find in words: the price and whether it is among the cheapest,
 * how busy, school or no school, and whether we can go, so neither the
 * shading nor the colour of the price is the only sign of any of it.
 */
export function findDayWords(day: Omit<FindDay, 'words'>): string {
  const { cell, price } = day
  const when = `${weekdayName(cell.date)} ${shortDate(cell.date)}`
  const parts = [
    price !== null
      ? `Leave ${when}, from ${formatCents(price.cents)}${day.level === 'low' ? ', among the cheapest' : ''}`
      : day.inSearch
        ? `${when}, no trip priced leaving this day`
        : `${when}, outside the dates searched`,
  ]
  parts.push(cell.busyness ? `how busy ${Math.round(cell.busyness.level)}, ${crowdWord(cell.busyness.level)}` : 'how busy not known yet')
  if (cell.daysOff.length > 0) parts.push(`no school: ${cell.daysOff.join(', ')}`)
  else if (cell.noSchool) parts.push(cell.weekend ? 'no school, a weekend' : 'no school')
  else parts.push('a school day')
  for (const h of cell.holidays) parts.push(h)
  if (cell.blackouts.length > 0) parts.push(`cannot go: ${cell.blackouts.join(', ')}`)
  return parts.join(' · ')
}

/**
 * One set of dates on Find, Google Flights style: the dates first, with
 * the cheapest resort that fits them, and every resort behind a tap.
 */
export interface WindowChoice {
  window: Omit<MeasuredWindow, 'blackedOut'>
  /** The cheapest whole trip in these dates among the resorts kept; the best ranked when none has a price. */
  cheapest: TripOption
  /** Resorts kept that fit these dates. */
  resorts: number
  /** The dates' best score at any resort; lower is better. */
  score: number
  /** How busy, school and the drive, without the price, which the row shows on its own. */
  reasons: string[]
  words: string
}

const byTotal = (a: Pick<TripOption, 'totalCents'>, b: Pick<TripOption, 'totalCents'>) =>
  (a.totalCents ?? Number.MAX_SAFE_INTEGER) - (b.totalCents ?? Number.MAX_SAFE_INTEGER)

/** The options grouped by their dates, one choice each, in the search's order, spread so no two overlap. */
export function windowChoices(options: readonly TripOption[], sort: ExplorerSort, limit: number): WindowChoice[] {
  const groups = new Map<string, TripOption[]>()
  for (const o of options) {
    const key = `${o.window.firstParkDate}|${o.window.parkDays}`
    const g = groups.get(key)
    if (g) g.push(o)
    else groups.set(key, [o])
  }
  const choices: WindowChoice[] = [...groups.values()].map((g) => {
    const cheapest = [...g].sort((a, b) => byTotal(a, b) || a.score - b.score || a.resort.resort.name.localeCompare(b.resort.resort.name))[0]!
    const w = cheapest.window
    return {
      window: w,
      cheapest,
      resorts: g.length,
      score: Math.min(...g.map((o) => o.score)),
      reasons: windowReasons({ ...w, blackedOut: false }, '').filter((r) => r !== ''),
      words: cheapest.words,
    }
  })
  choices.sort(
    (a, b) =>
      (sort === 'cheapest' ? byTotal(a.cheapest, b.cheapest) || a.score - b.score : a.score - b.score || byTotal(a.cheapest, b.cheapest)) ||
      compareDates(a.window.startDate, b.window.startDate) ||
      a.window.parkDays - b.window.parkDays,
  )
  return pickTop(
    choices.map((c) => ({ ...c, startDate: c.window.startDate, endDate: c.window.endDate })),
    limit,
  ).map(({ startDate: _s, endDate: _e, ...c }) => c)
}

/**
 * A bigger room's nights (D75): no published cash rate covers them yet
 * (resortings.com publishes the standard room only), so each night is
 * Unknown rather than the studio's price.
 */
function noCashRate(grid: NightGrid): NightGrid {
  return { stay: grid.stay, today: grid.today, costOf: (date) => ({ date, winner: null, stale: false, disagrees: null }) }
}

/**
 * Every window in the dates at every resort kept, priced in full and
 * ranked. The engine gathers the facts and builds each resort's grid once;
 * this decides.
 */
export function exploreOptions(input: ExplorerInput): ExplorerResult {
  const { search } = input
  const keptIds = new Set(narrowResorts(input.stays.map((s) => s.resort), search.narrowing).map((r) => r.resort.id))
  const kept = input.stays.filter((s) => keptIds.has(s.resort.resort.id)).length
  const measured = input.stays.length === 0 ? [] : measureWindowsInRange(input)
  // Opened dates are the dates Find showed, so they are not held to the search's last day again.
  const inDates = search.focus ? measured : measured.filter((m) => compareDates(m.endDate, search.to) <= 0)
  const eligible = inDates.filter((m) => !m.blackedOut)

  const travel = travelCost(input.costs)
  const fixedByShape = new Map<string, CostPart[]>()
  const fixedFor = (parkDays: number, tripDays: number) => {
    const key = `${parkDays}|${tripDays}`
    let parts = fixedByShape.get(key)
    if (!parts) {
      parts = [...travel, ...partyCosts({ ...input.costs, parks: search.parks }, parkDays, tripDays)]
      fixedByShape.set(key, parts)
    }
    return parts
  }

  // Each resort's sleeping grid for its room, once (D75): a standard room is the grid as it stands; a
  // bigger DVC room is the studio's night scaled by points, Predicted; anything else has no cash rate.
  const roomGrids = new Map<string, NightGrid>()
  for (const stay of input.stays) {
    const room = stay.room ?? STANDARD_ROOM
    const charted = input.dvc?.points.byResort.get(stay.resort.resort.id)
    const grid =
      room.kind === 'standard'
        ? stay.grid
        : stay.resort.resort.dvc && room.studioColumns.length > 0 && charted !== undefined
          ? roomCashGrid(stay.grid, charted, room.studioColumns, room.columns)
          : noCashRate(stay.grid)
    roomGrids.set(stay.resort.resort.id, grid)
  }

  const options: Omit<TripOption, 'score' | 'reasons'>[] = []
  const bestByResort: Record<string, Cents> = {}
  let excludedByPrice = 0
  let excludedByCertainty = 0
  for (const m of eligible) {
    const { blackedOut: _, ...window } = m
    const fixed = fixedFor(m.parkDays, m.days.length)
    for (const stay of input.stays) {
      const id = stay.resort.resort.id
      const isKept = keptIds.has(id)
      const room = stay.room ?? STANDARD_ROOM
      const price = windowPriceOnGrid(m, roomGrids.get(id)!, input.roadNightCents)
      const sleeping = sleepingPart(price, stay.room)
      const parts = [sleeping, ...fixed]
      const known = parts.filter((p) => p.cents !== null)
      const totalCents = sleeping.cents === null ? null : known.reduce((s, p) => s + p.cents!, 0)
      if (search.definiteOnly && sleeping.certainty !== 'definite') {
        if (isKept) excludedByCertainty += 1
        continue
      }
      if (search.underCents !== null && (totalCents === null || totalCents > search.underCents)) {
        if (isKept) excludedByPrice += 1
        continue
      }
      if (totalCents !== null && (bestByResort[id] === undefined || totalCents < bestByResort[id]!)) bestByResort[id] = totalCents
      if (!isKept) continue
      options.push({
        window,
        resort: stay.resort,
        parts,
        totalCents,
        notIncluded: parts.filter((p) => p.cents === null).map((p) => p.label),
        varyingCents: sleeping.cents,
        certainty: sleeping.certainty,
        words: shapeWords(m),
        room,
      })
    }
  }

  const scores = scoresOf(
    options.map((o) => ({ ...o.window, priceCents: o.varyingCents, priceGroup: o.window.parkDays })),
    input.weights,
  )
  const scored: TripOption[] = options.map((o, i) => ({
    ...o,
    score: scores[i]!,
    reasons: windowReasons({ ...o.window, blackedOut: false }, optionPriceWords(o)),
  }))
  scored.sort(
    (a, b) =>
      a.score - b.score ||
      (a.varyingCents ?? Number.MAX_SAFE_INTEGER) - (b.varyingCents ?? Number.MAX_SAFE_INTEGER) ||
      compareDates(a.window.startDate, b.window.startDate) ||
      a.window.parkDays - b.window.parkDays ||
      a.resort.resort.name.localeCompare(b.resort.resort.name),
  )
  const top = pickTop(
    scored.map((o) => ({ ...o, startDate: o.window.startDate, endDate: o.window.endDate })),
    input.limit ?? BEST_WEEKS_SHOWN,
  ).map(({ startDate: _s, endDate: _e, ...o }) => o)

  const priced = options.filter((o) => o.totalCents !== null).map((o) => o.totalCents!)
  const focused = search.focus ? [...scored].sort((a, b) => byTotal(a, b) || a.resort.resort.name.localeCompare(b.resort.resort.name)) : []
  // The DVC hint goes only on what Find shows, after ranking, so it can never move a rank or a total.
  const dvcInput = input.dvc
  const withDvc = (o: TripOption): TripOption => (dvcInput === undefined ? o : { ...o, dvc: dvcOptionHint(o.window.resortNights, o.resort.resort, dvcInput, o.room.columns) })
  const choices = search.focus ? [] : windowChoices(scored, search.sort, input.limit ?? BEST_WEEKS_SHOWN).map((c) => ({ ...c, cheapest: withDvc(c.cheapest) }))
  return {
    top: top.map(withDvc),
    windows: inDates.length,
    considered: eligible.length * kept,
    excludedByBlackout: inDates.length - eligible.length,
    excludedByPrice,
    excludedByCertainty,
    resorts: kept,
    bestByResort,
    bestCents: priced.length > 0 ? Math.min(...priced) : null,
    choices,
    focused: focused.map(withDvc),
    byStart: search.focus ? {} : cheapestByStart(scored),
  }
}

/** Windows that start in the dates; whether each ends in them is checked after shaping. */
function measureWindowsInRange(input: ExplorerInput): MeasuredWindow[] {
  const f = input.search.focus
  // The search's parks and drive shape every window, so each price and rank follows the picks.
  const picked = { ...input, parks: input.search.parks, legs: driveLegs(input.search.drive) }
  if (f) {
    // A trip starts on its first park day or up to two days before it.
    return measureWindows({ ...picked, parkDays: { min: f.parkDays, max: f.parkDays }, from: addDays(f.firstParkDate, -3), lastStart: f.firstParkDate }).filter(
      (m) => m.firstParkDate === f.firstParkDate && m.parkDays === f.parkDays,
    )
  }
  return measureWindows({ ...picked, parkDays: input.search.parkDays, from: input.search.from, lastStart: input.search.to })
}

/** "$3,412 in all, $1,206 to sleep" or what is missing. */
export function optionPriceWords(o: Pick<TripOption, 'totalCents' | 'varyingCents' | 'certainty' | 'notIncluded'>): string {
  if (o.totalCents === null) return 'no price for these nights yet'
  const sure = o.certainty === 'predicted' ? ', predicted' : ''
  return `${formatCents(o.totalCents)} in all, ${formatCents(o.varyingCents!)} to sleep${sure}`
}

/**
 * The car the explorer prices the drive in, until a search says otherwise:
 * the one the newest trip drives, while the household still owns it, else
 * the household's only vehicle. With two vehicles and no trip, none is
 * guessed.
 */
export function explorerVehicle(
  trips: readonly Pick<Trip, 'startDate' | 'car'>[],
  vehicles: readonly TripVehicle[],
): TripVehicle | null {
  const owned = vehicles.filter((v) => v.kind === 'vehicle' && v.state === 'owned')
  const newest = [...trips].sort((a, b) => compareDates(b.startDate, a.startDate)).find((t) => t.car?.source === 'vehicle')
  const car = newest?.car
  if (car?.source === 'vehicle') {
    const driven = owned.find((v) => v.id === car.vehicleId)
    if (driven) return driven
  }
  return owned.length === 1 ? owned[0]! : null
}

/** The explorer's fuel economy from its car: the highway figure, as a trip reads it (D67). */
export function explorerEconomy(vehicle: TripVehicle | null): TripFuelEconomy {
  if (!vehicle) return { state: 'no_car' }
  return tripFuelEconomy({ source: 'vehicle', vehicleId: vehicle.id, seats: DEFAULT_CAR_SEATS }, vehicle)
}

// ---------------------------------------------------------------- narrowing

/** What a search puts in the address, beyond the dates and park days the form asks for. */
export function explorerExtraParams(search: ExplorerSearch): [string, string][] {
  const out: [string, string][] = []
  const n = search.narrowing
  if (n.brands) out.push(['brand', n.brands.join(',')])
  if (n.areas) out.push(['area', n.areas.join(',')])
  if (n.tiers) out.push(['tier', n.tiers.join(',')])
  if (n.modes) out.push(['way', n.modes.join(',')])
  if (n.resortIds) out.push(['resort', n.resortIds.join(',')])
  return [...out, ...laterParams(search)]
}

/** Sort, add-ons and the opened dates: after the ceiling in the address, so older addresses read the same. */
function laterParams(search: ExplorerSearch): [string, string][] {
  const out: [string, string][] = []
  if (search.sort !== 'best') out.push(['sort', search.sort])
  const ll = ADD_ON_PARKS.filter((p) => search.addOns.lightningLane[p] !== undefined).map((p) => `${PARK_CODES[p]}-${LL_CODES[search.addOns.lightningLane[p]!]}`)
  if (ll.length > 0) out.push(['ll', ll.join(',')])
  if (search.addOns.parkHopper !== null) out.push(['hop', search.addOns.parkHopper])
  if (search.addOns.memoryMaker !== null) out.push(['mm', search.addOns.memoryMaker ? 'on' : 'off'])
  if (search.people) {
    out.push(['adults', `${search.people.adults}`])
    out.push(['kids', `${search.people.children}`])
    out.push(['under3', `${search.people.infants}`])
  }
  if (search.parks) out.push(['parks', search.parks.map((p) => PARK_CODES[p]).join(',')])
  if (search.drive) out.push(['stop', search.drive])
  if (search.room) out.push(['room', search.room])
  if (search.month) out.push(['month', search.month])
  if (search.focus) {
    out.push(['park', search.focus.firstParkDate])
    out.push(['pd', `${search.focus.parkDays}`])
  }
  return out
}

/**
 * Where a search goes: Find (`/trips`) for the list of dates, or one set of
 * dates opened (`/trips/window`) when the search has a focus. Anything not
 * changed carries over, so a chip keeps the rest of the search.
 */
export function explorerHref(
  search: ExplorerSearch,
  change: Partial<Pick<ExplorerSearch, 'narrowing' | 'sort' | 'addOns' | 'focus' | 'people' | 'parks' | 'drive' | 'room' | 'month'>> = {},
): string {
  const s: ExplorerSearch = { ...search, ...change }
  const q = new URLSearchParams()
  q.set('from', s.from)
  q.set('to', s.to)
  q.set('days', s.parkDays.min === s.parkDays.max ? `${s.parkDays.min}` : `${s.parkDays.min}-${s.parkDays.max}`)
  const later = laterParams(s)
  for (const [k, v] of explorerExtraParams(s).slice(0, explorerExtraParams(s).length - later.length)) q.set(k, v)
  if (s.underCents !== null) q.set('under', `${s.underCents / 100}`)
  if (s.definiteOnly) q.set('definite', '1')
  for (const [k, v] of later) q.set(k, v)
  return s.focus ? `/trips/window?${q.toString()}` : `/trips?${q.toString()}#explorer`
}

export type ChipDimension = 'area' | 'tier' | 'way'

/** One narrowing chip: what it keeps, and what the cheapest trip costs with it on against now. */
export interface NarrowingChip {
  dimension: ChipDimension
  value: string
  words: string
  on: boolean
  /** Resorts it keeps, with the rest of the narrowing. */
  resorts: number
  /** The cheapest trip with this chip on, less the cheapest now; null while either has no price, or when the chip is on. */
  deltaCents: Cents | null
  /** The cheapest trip with just this chip on in its row, the rest of the picks kept; null with no price. */
  fromCents: Cents | null
  /** The search with this chip added to its row or, when on, taken out of it. */
  href: string
}

/** The narrowing with one row set to just `value`, or with the row off when `value` is null. */
function withRow(n: ResortNarrowing, dimension: ChipDimension, value: string | null): ResortNarrowing {
  return withRowValues(n, dimension, value === null ? [] : [value])
}

/** The narrowing with one row set to `values`, in the row's own order; none is the row off. */
function withRowValues(n: ResortNarrowing, dimension: ChipDimension, values: readonly string[]): ResortNarrowing {
  const out: ResortNarrowing = { ...n }
  if (dimension === 'area') {
    if (values.length === 0) delete out.areas
    else out.areas = AREAS.filter((a) => values.includes(a))
  } else if (dimension === 'tier') {
    if (values.length === 0) delete out.tiers
    else out.tiers = ALL_TIERS.filter((t) => values.includes(t))
  } else if (values.length === 0) delete out.modes
  else out.modes = TRANSPORT_MODES.filter((m) => values.includes(m))
  return out
}

function rowOf(n: ResortNarrowing, dimension: ChipDimension): readonly string[] | undefined {
  return dimension === 'area' ? n.areas : dimension === 'tier' ? n.tiers : n.modes
}

function cheapest(placed: readonly PlacedResort[], n: ResortNarrowing, best: Readonly<Record<string, Cents>>): { resorts: number; cents: Cents | null } {
  const kept = narrowResorts(placed, n)
  const figures = kept.map((r) => best[r.resort.id]).filter((c): c is Cents => c !== undefined)
  return { resorts: kept.length, cents: figures.length > 0 ? Math.min(...figures) : null }
}

/**
 * The chips under a search, Google Flights style: each area, tier and way to
 * the parks, with the cheapest trip it leaves, from the prices already
 * worked out. A row takes several picks, as Google Flights takes several
 * airlines: Deluxe and Moderate keeps both and leaves Value out. Chips that
 * would keep no resort are left out.
 */
export function narrowingChips(
  search: ExplorerSearch,
  placed: readonly PlacedResort[],
  best: Readonly<Record<string, Cents>>,
): NarrowingChip[] {
  const now = cheapest(placed, search.narrowing, best).cents
  const rows: { dimension: ChipDimension; values: readonly string[]; words: (v: string) => string }[] = [
    { dimension: 'area', values: AREAS, words: (v) => AREA_WORDS[v as ResortArea] },
    { dimension: 'tier', values: TIERS.disney, words: (v) => tierWords('disney', v as ResortTier) },
    { dimension: 'way', values: TRANSPORT_MODES, words: (v) => TRANSPORT_WORDS[v as TransportMode] },
  ]
  const chips: NarrowingChip[] = []
  for (const row of rows) {
    const current = rowOf(search.narrowing, row.dimension) ?? []
    for (const value of row.values) {
      const on = current.includes(value)
      const alone = cheapest(placed, withRow(search.narrowing, row.dimension, value), best)
      if (alone.resorts === 0) continue
      const toggled = withRowValues(search.narrowing, row.dimension, on ? current.filter((v) => v !== value) : [...current, value])
      const after = cheapest(placed, toggled, best)
      chips.push({
        dimension: row.dimension,
        value,
        words: row.words(value),
        on,
        resorts: alone.resorts,
        deltaCents: on || after.cents === null || now === null ? null : after.cents - now,
        fromCents: alone.cents,
        href: explorerHref(search, { narrowing: toggled }),
      })
    }
  }
  return chips
}

/** What the explorer screen gets: the ranking, the search it answers, and the chips under it. */
export interface ExplorerView extends ExplorerResult {
  search: ExplorerSearch
  shape: TripShape
  /** Universal resorts the narrowing would keep, left out until there is park data and a price source for them. */
  universalLeftOut: boolean
  /** The car the drive is priced in; null when none is clear. */
  vehicle: TripVehicle | null
  chips: NarrowingChip[]
  /** The household's usual add-ons, and what this search prices with its changes laid over them. */
  usualAddOns: TripAddOns
  addOns: TripAddOns
  /** Lightning Lane per guest per day by choice, from the usual figures; null where there is none. */
  lightningLanePerDay: Record<LightningLaneChoice, Cents | null>
  /** Guests who need a ticket: everyone but under 3. */
  guests: number
  /** Resorts the chips keep that have no room sleeping everyone, or none of the picked kind (D75): left out. */
  roomless: number
  drive: DriveEstimate | null
  /** Who this search prices, by band, and who usually goes. */
  people: PartyCount
  usualPeople: PartyCount
  /** What the household's drive rules come to on an ordinary trip, shown as the Drive chip's default; null when no choice names it. */
  usualDrive: DriveChoice | null
  /** The drive choice the Drive chip shows: the search's own, else the usual one; null is "our usual" with no choice naming it. */
  driveShown: DriveChoice | null
}

/** "+$412", "−$80" or "same", for a chip. */
export function deltaWords(cents: Cents): string {
  if (cents === 0) return 'same'
  return `${cents > 0 ? '+' : '−'}${formatCents(Math.abs(cents)).replace(/\.00$/, '')}`
}

/** What "Make this a trip" starts: the dates laid out, named for the month and the resort. */
export function optionTripHref(o: Pick<TripOption, 'window' | 'resort'> & { room?: Pick<StayRoom, 'kind' | 'words'> }): string {
  // A bigger room is in the name until trips carry a resort and a room (D75).
  const room = o.room && o.room.kind !== 'standard' ? `, ${o.room.words}` : ''
  const name = `${exploreTripName(o.window)}, ${o.resort.resort.name.replace(/^Disney's\s+/, '')}${room}`
  return `/trips/new?start=${o.window.startDate}&end=${o.window.endDate}&layout=${shapeCode(o.window)}&name=${encodeURIComponent(name)}#new-trip`
}

/** The search with one row of chips off, for its "Any" chip. */
export function explorerRowOffHref(search: ExplorerSearch, dimension: ChipDimension): string {
  return explorerHref(search, { narrowing: withRow(search.narrowing, dimension, null) })
}

/** Whether a row of chips is narrowing the search now. */
export function explorerRowOn(search: ExplorerSearch, dimension: ChipDimension): boolean {
  return rowOf(search.narrowing, dimension) !== undefined
}

export const CHIP_ROW_WORDS: Record<ChipDimension, string> = { area: 'Area', tier: 'Tier', way: 'Way to the parks' }
export const CHIP_ROWS: readonly ChipDimension[] = ['area', 'tier', 'way']
/** Each row's key in the address. */
export const CHIP_ROW_PARAM: Record<ChipDimension, string> = { area: 'area', tier: 'tier', way: 'way' }

/**
 * Every key and value of a search's address but those named, for a form
 * that sets them itself and keeps the rest of the search (a dropdown of
 * ticks and Apply, or the search bar).
 */
export function explorerParamsWithout(search: ExplorerSearch, drop: readonly string[]): [string, string][] {
  const href = explorerHref(search)
  const q = new URLSearchParams(href.slice(href.indexOf('?') + 1).replace(/#.*$/, ''))
  return [...q.entries()].filter(([k]) => !drop.includes(k))
}

/** The parks a search keeps, in words: "Magic Kingdom only", "Magic Kingdom and EPCOT", or "All parks". */
export function parksWords(parks: readonly ThemePark[] | null): string {
  if (!parks || parks.length === 0 || parks.length === ADD_ON_PARKS.length) return 'All parks'
  const names = parks.map((p) => PARK_LABELS[p])
  return names.length === 1 ? `${names[0]} only` : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`
}
