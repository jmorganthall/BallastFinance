/**
 * The household's usual party and the extras it usually buys (D68,
 * proposed): who goes when nobody has said otherwise, and what they add to
 * the tickets. The trip explorer prices every option for this party; a new
 * trip starts with it. Both are settings, typed and validated here; nothing
 * here is stored and nothing here does I/O.
 *
 * The household's choices of Nov 28, 2026: each person keeps a ticket band,
 * not a birth year ("Band is fine"); Memory Maker is on or off; Lightning
 * Lane is none, Multi Pass or Premier for each park; Park Hopper is on or
 * off for each person's ticket.
 */

import type { ThemePark } from './park-day-plan'
import { TripDataError, type LightningLaneChoice, type Traveler } from './trip'

/** One of the usual party: a name, a ticket band, and whether their ticket hops. */
export interface UsualTraveler extends Traveler {
  /** Park Hopper on this person's ticket. Always false under 3, who has no ticket. */
  parkHopper: boolean
}

/** The extras bought for the whole party, as a household usually does. */
export interface TripAddOns {
  memoryMaker: boolean
  /** For each theme park: none, Multi Pass or Premier, bought for every guest on a day at that park. */
  lightningLane: Record<ThemePark, LightningLaneChoice>
}

/** Nobody yet: the party is the household's to say, so no names are made up. */
export const DEFAULT_USUAL_PARTY: readonly UsualTraveler[] = []

/** What the trip line builder already assumes: Memory Maker on, no Lightning Lane. */
export const DEFAULT_TRIP_ADD_ONS: TripAddOns = {
  memoryMaker: true,
  lightningLane: { magic_kingdom: 'none', epcot: 'none', hollywood_studios: 'none', animal_kingdom: 'none' },
}

export const LIGHTNING_LANE_WORDS: Record<LightningLaneChoice, string> = {
  none: 'None',
  multi_pass: 'Multi Pass',
  premier: 'Premier Pass',
}

export const LIGHTNING_LANE_CHOICES: readonly LightningLaneChoice[] = ['none', 'multi_pass', 'premier']

/** The four parks a Lightning Lane choice is kept for, in the order the screen asks. */
export const ADD_ON_PARKS: readonly ThemePark[] = ['magic_kingdom', 'epcot', 'hollywood_studios', 'animal_kingdom']

/**
 * A usual party is a list of people with names told apart, each in one of
 * Disney's bands, hopping only with a ticket. Empty is allowed: it means
 * the household has not said yet, and the explorer asks.
 */
export function validateUsualParty(party: readonly UsualTraveler[]): void {
  if (party.length > 20) throw new TripDataError('The usual party is at most 20 people.')
  const seen = new Set<string>()
  for (const t of party) {
    const name = t.name.trim()
    if (!name) throw new TripDataError('Everyone in the usual party needs a name.')
    if (!['adult', 'child', 'infant'].includes(t.band)) throw new TripDataError(`"${name}" needs an age band.`)
    if (typeof t.parkHopper !== 'boolean') throw new TripDataError(`Say whether "${name}" has Park Hopper.`)
    if (t.band === 'infant' && t.parkHopper) throw new TripDataError(`"${name}" is under 3 and has no ticket to add Park Hopper to.`)
    const key = name.toLowerCase()
    if (seen.has(key)) throw new TripDataError(`"${name}" is in the usual party twice.`)
    seen.add(key)
  }
}

/** Every theme park has a Lightning Lane choice, and Memory Maker is on or off. */
export function validateTripAddOns(addOns: TripAddOns): void {
  if (typeof addOns.memoryMaker !== 'boolean') throw new TripDataError('Say whether Memory Maker is usual.')
  const parks = Object.keys(addOns.lightningLane)
  if (parks.length !== ADD_ON_PARKS.length || !ADD_ON_PARKS.every((p) => parks.includes(p))) {
    throw new TripDataError('Lightning Lane needs a choice for each of the four parks, and no others.')
  }
  for (const park of ADD_ON_PARKS) {
    if (!LIGHTNING_LANE_CHOICES.includes(addOns.lightningLane[park])) throw new TripDataError(`${addOns.lightningLane[park]} is not a Lightning Lane choice.`)
  }
}

/** A stored party read back: older or partial rows get Park Hopper off, never a guess. */
export function usualPartyFrom(stored: readonly (Traveler & { parkHopper?: boolean })[] | null): UsualTraveler[] {
  if (!stored) return [...DEFAULT_USUAL_PARTY]
  return stored.map((t) => ({ name: t.name, band: t.band, parkHopper: t.band !== 'infant' && t.parkHopper === true }))
}

/** Stored extras read back over the defaults, park by park, so a park added later is not missing. */
export function tripAddOnsFrom(stored: { memoryMaker?: boolean; lightningLane?: Partial<Record<ThemePark, LightningLaneChoice>> } | null): TripAddOns {
  const lightningLane = { ...DEFAULT_TRIP_ADD_ONS.lightningLane }
  for (const park of ADD_ON_PARKS) {
    const choice = stored?.lightningLane?.[park]
    if (choice !== undefined) lightningLane[park] = choice
  }
  return { memoryMaker: stored?.memoryMaker ?? DEFAULT_TRIP_ADD_ONS.memoryMaker, lightningLane }
}

/** A trip's travellers from the usual party: the same people and bands; the extras stay the party's. */
export function travelersFromParty(party: readonly UsualTraveler[]): Traveler[] {
  return party.map((t) => ({ name: t.name, band: t.band }))
}

const BANDS: readonly Traveler['band'][] = ['adult', 'child', 'infant']

/**
 * The usual party as a form sends it: names and bands row by row, and the
 * row numbers whose Park Hopper box is ticked. A blank name is a row left
 * empty and is dropped. Validated before it is returned.
 */
export function usualPartyFromFields(fields: { names: readonly string[]; bands: readonly string[]; hopperRows: readonly string[] }): UsualTraveler[] {
  const hops = new Set(fields.hopperRows.map((r) => Number(r)))
  const party: UsualTraveler[] = []
  fields.names.forEach((raw, i) => {
    const name = raw.trim()
    if (name === '') return
    const band = BANDS.find((b) => b === fields.bands[i])
    if (!band) throw new TripDataError(`"${name}" needs an age band.`)
    party.push({ name, band, parkHopper: band !== 'infant' && hops.has(i) })
  })
  validateUsualParty(party)
  return party
}

/** The extras as a form sends them: Memory Maker's box, and one Lightning Lane choice per park. */
export function tripAddOnsFromFields(fields: { memoryMaker: boolean; lightningLane: (park: ThemePark) => string }): TripAddOns {
  const lightningLane = { ...DEFAULT_TRIP_ADD_ONS.lightningLane }
  for (const park of ADD_ON_PARKS) {
    const choice = LIGHTNING_LANE_CHOICES.find((c) => c === fields.lightningLane(park))
    if (!choice) throw new TripDataError('Pick None, Multi Pass or Premier Pass for each park.')
    lightningLane[park] = choice
  }
  const addOns: TripAddOns = { memoryMaker: fields.memoryMaker, lightningLane }
  validateTripAddOns(addOns)
  return addOns
}
