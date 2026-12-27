/**
 * A resort is a first-class fact (D64, proposed): the one thing a Disney
 * rate, a quote, a DVC listing and a stay perk are about, at Walt Disney
 * World or Universal Orlando.
 *
 * Three layers, so a better parser, a better match or a new screen never
 * changes what was received (D64 (1), the household's medallion rule):
 *
 *   raw      source_pulls: each page or paste exactly as it arrived,
 *            append-only (source-pull.ts)
 *   facts    resorts, resort_aliases, resort_perks, and the rates,
 *            quotes and listings. A fact keeps the source's own name for
 *            a resort beside nothing else: which resort it is about is
 *            worked out, never stored
 *   derived  which resort a name means (resolveResort), a stay's
 *            canonical key (canonicalStay), and every price label and
 *            prediction built on them. Never a column
 *
 * Each brand has its own tier ladder, as each sells it (D64 (2)). Disney's
 * villas are deluxe with dvc set, matching the three tiers Disney's
 * published rates are averaged over. Universal's ladder is its own three
 * groups. A tier is never compared across brands.
 *
 * A name is matched by its normalised spelling only: exactly, then by an
 * alias kept for that source, then by an alias for any source. There is no
 * fuzzy matching: a name nothing matches stays unmatched and says so,
 * because a wrong guess would price one resort at another's rate.
 *
 * Nothing here is stored and nothing here does I/O.
 */

import { z } from 'zod'
import type { Destination } from './trip'

export type Brand = 'disney' | 'universal'

export const BRAND_OF_DESTINATION: Record<Destination, Brand> = { wdw: 'disney', uor: 'universal' }

/**
 * Disney's ladder. `campground` is the Fort Wilderness campsites, which
 * Disney prices on their own and resortings.com leaves out of the three
 * tier averages' names; it is never folded into value or moderate.
 */
export type DisneyTier = 'value' | 'moderate' | 'deluxe' | 'campground'
/** Universal's three groups: Value Inns and Suites, Prime Value Hotels, Signature Collection. */
export type UniversalTier = 'value' | 'prime_value' | 'signature'
export type ResortTier = DisneyTier | UniversalTier

export const TIERS: { readonly disney: readonly DisneyTier[]; readonly universal: readonly UniversalTier[] } = {
  disney: ['value', 'moderate', 'deluxe', 'campground'],
  universal: ['value', 'prime_value', 'signature'],
}

const TIER_WORDS: Record<Brand, Record<string, string>> = {
  disney: { value: 'Value', moderate: 'Moderate', deluxe: 'Deluxe', campground: 'Campground' },
  universal: { value: 'Value Inns and Suites', prime_value: 'Prime Value', signature: 'Signature Collection' },
}

export interface Resort {
  /** A stable slug, e.g. "wdw-pop-century". */
  id: string
  destination: Destination
  brand: Brand
  /** The owner's own name for it, e.g. "Disney's Pop Century Resort". */
  name: string
  tier: ResortTier
  /** A Disney Vacation Club resort: its rooms can be rented with points. Always false at Universal. */
  dvc: boolean
}

/** Any source: an alias kept under this applies to every source's spelling. */
export const ANY_SOURCE = 'any'

/** Another spelling of a resort's name, as one source writes it. */
export interface ResortAlias {
  source: string
  /** As the source writes it; matched normalised. */
  alias: string
  resortId: string
}

export type ResortPerkKind = 'express_unlimited'

export const PERK_WORDS: Record<ResortPerkKind, string> = {
  express_unlimited: 'Universal Express Unlimited included',
}

/**
 * A perk a resort's guests get, as a source said it on a date. It is an
 * observation, not a promise: a perk older than the trip's booking is
 * checked again, like any dated fact.
 */
export interface ResortPerk {
  resortId: string
  perk: ResortPerkKind
  /** What it covers, in the source's terms, e.g. which parks. */
  detail: string
  source: string
  sourceUrl: string
  observedOn: string
}

export class ResortError extends Error {}

const ResortRow = z.object({
  id: z.string(),
  destination: z.enum(['wdw', 'uor']),
  brand: z.enum(['disney', 'universal']),
  name: z.string(),
  tier: z.enum(['value', 'moderate', 'deluxe', 'campground', 'prime_value', 'signature']),
  dvc: z.boolean(),
})

const PerkRow = z.object({
  resortId: z.string(),
  perk: z.enum(['express_unlimited']),
  detail: z.string(),
  source: z.string(),
  sourceUrl: z.string(),
  observedOn: z.string(),
})

/** A stored resort read back: parsed, then held to its brand's ladder. */
export function parseResort(row: unknown): Resort {
  const resort: Resort = ResortRow.parse(row)
  validateResort(resort)
  return resort
}

/** A stored perk read back, parsed. */
export function parseResortPerk(row: unknown): ResortPerk {
  return PerkRow.parse(row)
}

export function tierWords(brand: Brand, tier: ResortTier): string {
  return TIER_WORDS[brand][tier] ?? tier
}

/** A resort's tier belongs to its brand's ladder, its brand to its destination, and only Disney has DVC. */
export function validateResort(r: Resort): void {
  if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(r.id)) throw new ResortError(`A resort's id is a lower-case slug, not "${r.id}".`)
  if (!r.name.trim()) throw new ResortError('A resort needs a name.')
  if (BRAND_OF_DESTINATION[r.destination] !== r.brand) throw new ResortError(`${r.name} is at ${r.destination}, which is not ${r.brand}'s.`)
  if (!(TIERS[r.brand] as readonly string[]).includes(r.tier)) throw new ResortError(`${r.tier} is not a ${r.brand} tier.`)
  if (r.dvc && r.brand !== 'disney') throw new ResortError('Only a Disney resort can be a DVC resort.')
}

/**
 * A name reduced to what tells two resorts apart: lower case, the owner's
 * prefix dropped wherever it stands ("Disney's", "Disney", "Universal",
 * "Loews"), the words "Resort" and "Hotel" and a leading "The" dropped,
 * "&" read as "and", every dash and punctuation mark a space, and spaces
 * collapsed. "The Villas at Disney's Grand Floridian Resort & Spa" and
 * "Villas at Grand Floridian Resort & Spa" are the same, and so are "Pop
 * Century" and "Disney's Pop Century Resort".
 */
export function normaliseResortName(name: string): string {
  return name
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[‘’ʼ`]/g, "'")
    .replace(/&/g, ' and ')
    .replace(/\b(disney's|disney|universal's|universal|loews)\b/g, ' ')
    .replace(/[^a-z0-9]+/g, ' ')
    .replace(/\b(resort|hotel)\b/g, ' ')
    .replace(/^\s*the\b/, ' ')
    .trim()
    .replace(/\s+/g, ' ')
}

/** The resort list a name is matched against. */
export interface ResortNames {
  resorts: readonly Resort[]
  aliases: readonly ResortAlias[]
}

/** A catalogue's names reduced once: which resort ids each reduced name could mean. */
interface NameIndex {
  byId: ReadonlyMap<string, Resort>
  own: ReadonlyMap<string, readonly string[]>
  /** By source, then reduced alias. */
  aliases: ReadonlyMap<string, ReadonlyMap<string, readonly string[]>>
  /** Names already looked up, by source then the name as written. */
  resolved: Map<string, Map<string, Resort | null>>
}

/**
 * Pricing a search asks which resort a name means for every rate at every
 * resort, tens of thousands of times, and reducing a name is slow. So a
 * catalogue's names are reduced once and each name looked up once. Held only
 * as long as the catalogue itself is; a catalogue is never changed in place.
 */
const NAME_INDEXES = new WeakMap<ResortNames, NameIndex>()

function nameIndexOf(catalogue: ResortNames): NameIndex {
  const had = NAME_INDEXES.get(catalogue)
  if (had) return had
  const add = (map: Map<string, string[]>, key: string, id: string) => {
    const ids = map.get(key)
    if (!ids) map.set(key, [id])
    else if (!ids.includes(id)) ids.push(id)
  }
  const own = new Map<string, string[]>()
  for (const r of catalogue.resorts) add(own, normaliseResortName(r.name), r.id)
  const aliases = new Map<string, Map<string, string[]>>()
  for (const a of catalogue.aliases) {
    const ofSource = aliases.get(a.source) ?? new Map<string, string[]>()
    aliases.set(a.source, ofSource)
    add(ofSource, normaliseResortName(a.alias), a.resortId)
  }
  const index: NameIndex = { byId: new Map(catalogue.resorts.map((r) => [r.id, r])), own, aliases, resolved: new Map() }
  NAME_INDEXES.set(catalogue, index)
  return index
}

/**
 * Which resort a source's name means, or null when nothing matches:
 * the resort's own name, then an alias kept for that source, then one for
 * any source. Two resorts sharing a normalised name is a catalogue error,
 * and refuses rather than picks.
 */
export function resolveResort(source: string, name: string, catalogue: ResortNames): Resort | null {
  const index = nameIndexOf(catalogue)
  const ofSource = index.resolved.get(source) ?? new Map<string, Resort | null>()
  index.resolved.set(source, ofSource)
  const had = ofSource.get(name)
  if (had !== undefined) return had
  const found = lookUpResort(source, name, index)
  ofSource.set(name, found)
  return found
}

function lookUpResort(source: string, name: string, index: NameIndex): Resort | null {
  const key = normaliseResortName(name)
  if (key === '') return null
  const pick = (ids: readonly string[] = []): Resort | null => {
    if (ids.length > 1) throw new ResortError(`"${name}" could be ${ids.join(' or ')}; the resort list needs fixing.`)
    return ids.length === 1 ? (index.byId.get(ids[0]!) ?? null) : null
  }
  return pick(index.own.get(key)) ?? pick(index.aliases.get(source)?.get(key)) ?? pick(index.aliases.get(ANY_SOURCE)?.get(key))
}

/**
 * A stay key as the ladder compares it: "all" and "tier:<tier>" stand as
 * they are; any other key is a resort's name, which becomes
 * "resort:<id>" when the catalogue knows it and stays the trimmed name
 * when it does not. Two keys that mean the same resort compare equal, so
 * a quote typed as "Pop Century" meets Disney's rate for "Pop Century
 * Resort".
 */
export function canonicalStay(key: string, source: string, catalogue: ResortNames): string {
  const k = key.trim()
  if (k === 'all' || k.startsWith('tier:') || k.startsWith('resort:')) return k
  const resort = resolveResort(source, k, catalogue)
  return resort ? `resort:${resort.id}` : k
}

/** The names a source used that the catalogue cannot place, each once, for the screen and the PR's to-do list. */
export function unmatchedNames(
  source: string,
  names: readonly string[],
  catalogue: { resorts: readonly Resort[]; aliases: readonly ResortAlias[] },
): string[] {
  const out = new Set<string>()
  for (const n of names) {
    const k = n.trim()
    if (k === '' || k === 'all' || k.startsWith('tier:')) continue
    if (!resolveResort(source, k, catalogue)) out.add(k)
  }
  return [...out].sort()
}

/** Every resort, the spellings kept for them, their perks, and where each is and how it reaches the parks. */
export interface ResortCatalogue extends ResortNames {
  resorts: Resort[]
  aliases: ResortAlias[]
  perks: ResortPerk[]
  areas: ResortAreaFact[]
  transport: ResortTransportFact[]
}

// -- where a resort is, and how it reaches the parks (D68, proposed)

/**
 * The area Disney groups a resort in, as its own resort list sorts them
 * ("Magic Kingdom Resort Area" and so on; "Wide World of Sports Resort
 * Area" is espn). Universal sorts its hotels by price group only, so a
 * Universal hotel has no area: how close it is to a park is its ways in
 * (a walk to Epic Universe, a water taxi to CityWalk).
 */
export type ResortArea = 'magic_kingdom' | 'epcot' | 'animal_kingdom' | 'disney_springs' | 'espn'

export const AREAS: readonly ResortArea[] = ['magic_kingdom', 'epcot', 'animal_kingdom', 'disney_springs', 'espn']

export const AREA_WORDS: Record<ResortArea, string> = {
  magic_kingdom: 'Magic Kingdom area',
  epcot: 'Epcot area',
  animal_kingdom: 'Animal Kingdom area',
  disney_springs: 'Disney Springs area',
  espn: 'ESPN Wide World of Sports area',
}

/**
 * A way to a park other than the bus. Every Disney and Universal hotel has
 * buses or shuttles, so a bus is never stored and never a reason to pick
 * one resort over another.
 */
export type TransportMode = 'monorail' | 'skyliner' | 'boat' | 'walk'

export const TRANSPORT_MODES: readonly TransportMode[] = ['monorail', 'skyliner', 'boat', 'walk']

export const TRANSPORT_WORDS: Record<TransportMode, string> = {
  monorail: 'Monorail',
  skyliner: 'Skyliner',
  boat: 'Boat',
  walk: 'Walk',
}

/** A park, or a park-like place, a resort's guests can reach without the bus. */
export type DisneyPlace = 'magic_kingdom' | 'epcot' | 'hollywood_studios' | 'animal_kingdom' | 'disney_springs'
export type UniversalPlace = 'universal_studios' | 'islands_of_adventure' | 'epic_universe' | 'volcano_bay' | 'citywalk'
export type ResortPlace = DisneyPlace | UniversalPlace

export const PLACES: { readonly disney: readonly DisneyPlace[]; readonly universal: readonly UniversalPlace[] } = {
  disney: ['magic_kingdom', 'epcot', 'hollywood_studios', 'animal_kingdom', 'disney_springs'],
  universal: ['universal_studios', 'islands_of_adventure', 'epic_universe', 'volcano_bay', 'citywalk'],
}

/** A resort's area, as a source said it on a date. */
export interface ResortAreaFact {
  resortId: string
  area: ResortArea
  source: string
  sourceUrl: string
  observedOn: string
}

/** One way from a resort to one place without the bus, as a source said it on a date. */
export interface ResortTransportFact {
  resortId: string
  mode: TransportMode
  place: ResortPlace
  /** Changes on the way, e.g. 1 for the monorail to Epcot through the Transportation and Ticket Center. */
  transfers: number
  source: string
  sourceUrl: string
  observedOn: string
}

const AreaRow = z.object({
  resortId: z.string(),
  area: z.enum(['magic_kingdom', 'epcot', 'animal_kingdom', 'disney_springs', 'espn']),
  source: z.string(),
  sourceUrl: z.string(),
  observedOn: z.string(),
})

const TransportRow = z.object({
  resortId: z.string(),
  mode: z.enum(['monorail', 'skyliner', 'boat', 'walk']),
  place: z.enum(['magic_kingdom', 'epcot', 'hollywood_studios', 'animal_kingdom', 'disney_springs', 'universal_studios', 'islands_of_adventure', 'epic_universe', 'volcano_bay', 'citywalk']),
  transfers: z.number().int().min(0).max(2),
  source: z.string(),
  sourceUrl: z.string(),
  observedOn: z.string(),
})

/** A stored area read back, parsed. */
export function parseResortArea(row: unknown): ResortAreaFact {
  return AreaRow.parse(row)
}

/** A stored way to a park read back, parsed. */
export function parseResortTransport(row: unknown): ResortTransportFact {
  return TransportRow.parse(row)
}

/**
 * Only a Disney resort has an area, and a place belongs to the resort's
 * own brand: a Universal hotel never reaches Epcot.
 */
export function validateResortPlacing(resort: Resort, facts: { areas: readonly ResortAreaFact[]; transport: readonly ResortTransportFact[] }): void {
  for (const a of facts.areas) {
    if (a.resortId !== resort.id) continue
    if (resort.brand !== 'disney') throw new ResortError(`${resort.name} is a ${resort.brand} hotel; only Disney groups its resorts by area.`)
  }
  for (const t of facts.transport) {
    if (t.resortId !== resort.id) continue
    if (!(PLACES[resort.brand] as readonly string[]).includes(t.place)) throw new ResortError(`${resort.name} cannot reach ${t.place}: it is not a ${resort.brand} park.`)
  }
}

/** A resort with where it is and its ways to the parks: derived, never stored. */
export interface PlacedResort {
  resort: Resort
  /** null when no source has placed it yet. */
  area: ResortArea | null
  /** Fewest transfers first where two sources differ; buses are never listed. */
  ways: { mode: TransportMode; place: ResortPlace; transfers: number }[]
}

/**
 * Each resort with its area and its ways to the parks, one entry per
 * resort. Two areas for one resort is a catalogue error and refuses; a
 * way two sources both name is listed once.
 */
export function placeResorts(
  resorts: readonly Resort[],
  facts: { areas: readonly ResortAreaFact[]; transport: readonly ResortTransportFact[] },
): PlacedResort[] {
  return resorts.map((resort) => {
    validateResortPlacing(resort, facts)
    const areas = [...new Set(facts.areas.filter((a) => a.resortId === resort.id).map((a) => a.area))]
    if (areas.length > 1) throw new ResortError(`${resort.name} is in ${areas.join(' and ')}; the area list needs fixing.`)
    const byKey = new Map<string, PlacedResort['ways'][number]>()
    for (const t of facts.transport) {
      if (t.resortId !== resort.id) continue
      const key = `${t.mode}|${t.place}`
      const had = byKey.get(key)
      if (!had || t.transfers < had.transfers) byKey.set(key, { mode: t.mode, place: t.place, transfers: t.transfers })
    }
    const ways = [...byKey.values()]
    ways.sort((a, b) => TRANSPORT_MODES.indexOf(a.mode) - TRANSPORT_MODES.indexOf(b.mode) || a.place.localeCompare(b.place))
    return { resort, area: areas[0] ?? null, ways }
  })
}

/**
 * What a narrowing asks of a resort. Every part left out allows anything.
 * Several areas mean any of them; several modes mean any of them; a place
 * means the mode has to reach that place.
 */
export interface ResortNarrowing {
  brands?: readonly Brand[]
  areas?: readonly ResortArea[]
  tiers?: readonly ResortTier[]
  modes?: readonly TransportMode[]
  place?: ResortPlace
  /** With modes: 0 keeps only direct ways. */
  maxTransfers?: number
  resortIds?: readonly string[]
}

/** In one of these areas. A resort no source has placed is in none. */
export function inArea(r: PlacedResort, areas: readonly ResortArea[]): boolean {
  return r.area !== null && areas.includes(r.area)
}

/**
 * Reaches a place (any place, when none is named) by one of these modes,
 * with no more than `maxTransfers` changes (any, when not given).
 */
export function byTransport(r: PlacedResort, modes: readonly TransportMode[], place?: ResortPlace, maxTransfers?: number): boolean {
  return r.ways.some((w) => modes.includes(w.mode) && (place === undefined || w.place === place) && (maxTransfers === undefined || w.transfers <= maxTransfers))
}

/** The resorts a narrowing keeps, in the order given. */
export function narrowResorts(placed: readonly PlacedResort[], n: ResortNarrowing): PlacedResort[] {
  return placed.filter((r) =>
    (n.brands === undefined || n.brands.includes(r.resort.brand)) &&
    (n.areas === undefined || inArea(r, n.areas)) &&
    (n.tiers === undefined || n.tiers.includes(r.resort.tier)) &&
    (n.modes === undefined || byTransport(r, n.modes, n.place, n.maxTransfers)) &&
    (n.resortIds === undefined || n.resortIds.includes(r.resort.id)),
  )
}

/** "Monorail to Magic Kingdom, Monorail to Epcot (1 change)", the ways in words; empty means buses only. */
export function waysInWords(ways: PlacedResort['ways']): string {
  return ways
    .map((w) => `${TRANSPORT_WORDS[w.mode]} to ${PLACE_WORDS[w.place]}${w.transfers === 0 ? '' : ` (${w.transfers} ${w.transfers === 1 ? 'change' : 'changes'})`}`)
    .join(', ')
}

export const PLACE_WORDS: Record<ResortPlace, string> = {
  magic_kingdom: 'Magic Kingdom',
  epcot: 'Epcot',
  hollywood_studios: 'Hollywood Studios',
  animal_kingdom: 'Animal Kingdom',
  disney_springs: 'Disney Springs',
  universal_studios: 'Universal Studios Florida',
  islands_of_adventure: 'Islands of Adventure',
  epic_universe: 'Epic Universe',
  volcano_bay: 'Volcano Bay',
  citywalk: 'CityWalk',
}
