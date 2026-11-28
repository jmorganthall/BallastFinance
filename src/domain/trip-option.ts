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
import { measureWindows, pickTop, windowReasons, type MeasuredWindow, type MeasureInput } from './explore'
import type { Cents } from './money'
import { formatCents } from './money'
import { priceWords, windowPriceOnGrid, type NightGrid, type PriceCertainty, type WindowPrice } from './night-cost'
import type { ThemePark } from './park-day-plan'
import { PARK_LABELS } from './trip-plan'
import {
  AREAS,
  TIERS,
  TRANSPORT_MODES,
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
  type TripFuelEconomy,
  type TripVehicle,
} from './trip'
import { ADD_ON_PARKS, hopsFor, LIGHTNING_LANE_WORDS, type TripAddOns, type UsualTraveler } from './trip-party'
import { parseParkDays, shapeWords } from './trip-shape'
import { BEST_WEEKS_SHOWN, scoresOf, type WeekWeights } from './trip-when'

// ---------------------------------------------------------------- the search

/** The furthest a search may reach: Disney sells rooms about 15 months out. */
export const EXPLORER_MAX_MONTHS = 18

/**
 * One search, read from the address (`/trips?from=…&to=…&parks=3-4&area=…`)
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

  const parkDays = params.parks?.trim() ? parseParkDays(params.parks) : defaults.parkDays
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
  return { from, to, parkDays, narrowing, underCents, definiteOnly: params.definite === '1' }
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
export function lightningLaneParks(parkDays: number, addOns: TripAddOns, perDayCents: (choice: LightningLaneChoice) => Cents): ThemePark[] {
  const parks: ThemePark[] = []
  for (let round = 0; round < Math.floor(parkDays / ADD_ON_PARKS.length); round++) parks.push(...ADD_ON_PARKS)
  const left = parkDays % ADD_ON_PARKS.length
  const dearest = [...ADD_ON_PARKS].sort((a, b) => perDayCents(addOns.lightningLane[b]) - perDayCents(addOns.lightningLane[a]) || ADD_ON_PARKS.indexOf(a) - ADD_ON_PARKS.indexOf(b))
  parks.push(...dearest.slice(0, left))
  return parks
}

/**
 * Everything but sleeping and the drive, for a number of park days and a
 * trip of `tripDays` days: the same for every resort and every week.
 */
export function partyCosts(input: Pick<FixedCostInput, 'party' | 'addOns' | 'referencePrices'>, parkDays: number, tripDays: number): CostPart[] {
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
    const parks = lightningLaneParks(parkDays, input.addOns, perDay)
    const paid = parks.filter((p) => input.addOns.lightningLane[p] !== 'none')
    if (paid.length > 0) {
      const missing = paid.some((p) => (input.addOns.lightningLane[p] === 'multi_pass' ? !multi : !premier))
      const choices = new Set(paid.map((p) => input.addOns.lightningLane[p]))
      const used = [choices.has('multi_pass') ? multi : undefined, choices.has('premier') ? premier : undefined].filter((p): p is ReferencePrice => p !== undefined)
      const exact = parkDays % ADD_ON_PARKS.length === 0 || new Set(ADD_ON_PARKS.map((p) => input.addOns.lightningLane[p])).size === 1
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

/** Sleeping as a part: the resort nights and the nights on the road, labelled by its least sure night. */
export function sleepingPart(price: WindowPrice): CostPart {
  const l = price.lodging
  const road = price.roadNights > 0 ? `, ${plural(price.roadNights, 'night', 'nights')} on the way at ${formatCents(price.roadNightCents)}` : ''
  return {
    key: 'sleeping',
    label: 'Sleeping',
    cents: price.cents,
    certainty: l.certainty,
    varies: true,
    detail: `${plural(l.nights, 'night', 'nights')} at the resort, ${priceWords(price)}${road}`,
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
}

export interface ExplorerInput extends Omit<MeasureInput, 'from' | 'lastStart' | 'priceOf' | 'parkDays'> {
  search: ExplorerSearch
  /** The resorts the narrowing keeps, each with its night grid. */
  stays: readonly { resort: PlacedResort; grid: NightGrid }[]
  roadNightCents: Cents
  costs: FixedCostInput
  weights?: WeekWeights
  limit?: number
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
  resorts: number
}

/**
 * Every window in the dates at every resort kept, priced in full and
 * ranked. The engine gathers the facts and builds each resort's grid once;
 * this decides.
 */
export function exploreOptions(input: ExplorerInput): ExplorerResult {
  const { search } = input
  const measured = input.stays.length === 0 ? [] : measureWindowsInRange(input)
  const inDates = measured.filter((m) => compareDates(m.endDate, search.to) <= 0)
  const eligible = inDates.filter((m) => !m.blackedOut)

  const travel = travelCost(input.costs)
  const fixedByShape = new Map<string, CostPart[]>()
  const fixedFor = (parkDays: number, tripDays: number) => {
    const key = `${parkDays}|${tripDays}`
    let parts = fixedByShape.get(key)
    if (!parts) {
      parts = [...travel, ...partyCosts(input.costs, parkDays, tripDays)]
      fixedByShape.set(key, parts)
    }
    return parts
  }

  const options: Omit<TripOption, 'score' | 'reasons'>[] = []
  let excludedByPrice = 0
  let excludedByCertainty = 0
  for (const m of eligible) {
    const { blackedOut: _, ...window } = m
    const fixed = fixedFor(m.parkDays, m.days.length)
    for (const stay of input.stays) {
      const price = windowPriceOnGrid(m, stay.grid, input.roadNightCents)
      const sleeping = sleepingPart(price)
      const parts = [sleeping, ...fixed]
      const known = parts.filter((p) => p.cents !== null)
      const totalCents = sleeping.cents === null ? null : known.reduce((s, p) => s + p.cents!, 0)
      if (search.definiteOnly && sleeping.certainty !== 'definite') {
        excludedByCertainty += 1
        continue
      }
      if (search.underCents !== null && (totalCents === null || totalCents > search.underCents)) {
        excludedByPrice += 1
        continue
      }
      options.push({
        window,
        resort: stay.resort,
        parts,
        totalCents,
        notIncluded: parts.filter((p) => p.cents === null).map((p) => p.label),
        varyingCents: sleeping.cents,
        certainty: sleeping.certainty,
        words: shapeWords(m),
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

  return {
    top,
    windows: inDates.length,
    considered: eligible.length * input.stays.length,
    excludedByBlackout: inDates.length - eligible.length,
    excludedByPrice,
    excludedByCertainty,
    resorts: input.stays.length,
  }
}

/** Windows that start in the dates; whether each ends in them is checked after shaping. */
function measureWindowsInRange(input: ExplorerInput): MeasuredWindow[] {
  return measureWindows({ ...input, parkDays: input.search.parkDays, from: input.search.from, lastStart: input.search.to })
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
