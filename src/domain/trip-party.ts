/**
 * The household's usual party and the extras it usually buys (D68,
 * proposed): who goes when nobody has said otherwise, and what they add to
 * the tickets. The trip explorer prices every option for this party; a new
 * trip starts with it. Who usually goes is the household's people with a
 * usual position (D73, proposed; `src/domain/person.ts`); the extras are a
 * setting, typed and validated here. The 'trip_party' setting that held the
 * party before is the pre-Person raw copy and is never read. Nothing here is
 * stored and nothing here does I/O.
 *
 * The household's choices of Nov 28, 2026: each person keeps a ticket band,
 * not a birth year ("Band is fine"); Memory Maker is on or off; Lightning
 * Lane is none, Multi Pass or Premier for each park; Park Hopper is on or
 * off for each person's ticket. Then, the same day: "generally park hopper
 * would be all or nothing for the group", so Park Hopper is chosen once for
 * the party (everyone or nobody), with person by person kept underneath for
 * the odd trip that needs it.
 */

import type { ThemePark } from './park-day-plan'
import { TripDataError, type LightningLaneChoice, type Traveler } from './trip'

/** One of the usual party: a name, a ticket band, and whether their ticket hops. */
export interface UsualTraveler extends Traveler {
  /**
   * Park Hopper on this person's ticket when the party's choice is person by
   * person; `hopsFor` reads it only then. Always false under 3, who has no ticket.
   */
  parkHopper: boolean
}

/** Park Hopper for the party: all or nothing, as a household usually buys it, or person by person. */
export type ParkHopperChoice = 'everyone' | 'nobody' | 'per_person'

/** The extras bought for the whole party, as a household usually does. */
export interface TripAddOns {
  memoryMaker: boolean
  /** Park Hopper for the whole party, or person by person from each traveller's own box. */
  parkHopper: ParkHopperChoice
  /** For each theme park: none, Multi Pass or Premier, bought for every guest on a day at that park. */
  lightningLane: Record<ThemePark, LightningLaneChoice>
}

/** What the trip line builder already assumes: Memory Maker on, no Lightning Lane. */
export const DEFAULT_TRIP_ADD_ONS: TripAddOns = {
  memoryMaker: true,
  parkHopper: 'nobody',
  lightningLane: { magic_kingdom: 'none', epcot: 'none', hollywood_studios: 'none', animal_kingdom: 'none' },
}

export const LIGHTNING_LANE_WORDS: Record<LightningLaneChoice, string> = {
  none: 'None',
  multi_pass: 'Multi Pass',
  premier: 'Premier Pass',
}

export const PARK_HOPPER_WORDS: Record<ParkHopperChoice, string> = {
  everyone: 'Everyone',
  nobody: 'Nobody',
  per_person: 'Person by person',
}

export const PARK_HOPPER_CHOICES: readonly ParkHopperChoice[] = ['nobody', 'everyone', 'per_person']

export const LIGHTNING_LANE_CHOICES: readonly LightningLaneChoice[] = ['none', 'multi_pass', 'premier']

/** The four parks a Lightning Lane choice is kept for, in the order the screen asks. */
export const ADD_ON_PARKS: readonly ThemePark[] = ['magic_kingdom', 'epcot', 'hollywood_studios', 'animal_kingdom']

/** Every theme park has a Lightning Lane choice, and Memory Maker is on or off. */
export function validateTripAddOns(addOns: TripAddOns): void {
  if (typeof addOns.memoryMaker !== 'boolean') throw new TripDataError('Say whether Memory Maker is usual.')
  if (!PARK_HOPPER_CHOICES.includes(addOns.parkHopper)) throw new TripDataError('Say whether Park Hopper is for everyone, nobody, or person by person.')
  const parks = Object.keys(addOns.lightningLane)
  if (parks.length !== ADD_ON_PARKS.length || !ADD_ON_PARKS.every((p) => parks.includes(p))) {
    throw new TripDataError('Lightning Lane needs a choice for each of the four parks, and no others.')
  }
  for (const park of ADD_ON_PARKS) {
    if (!LIGHTNING_LANE_CHOICES.includes(addOns.lightningLane[park])) throw new TripDataError(`${addOns.lightningLane[park]} is not a Lightning Lane choice.`)
  }
}

/** Stored extras read back over the defaults, park by park, so a park added later is not missing. */
export function tripAddOnsFrom(
  stored: { memoryMaker?: boolean; parkHopper?: ParkHopperChoice; lightningLane?: Partial<Record<ThemePark, LightningLaneChoice>> } | null,
): TripAddOns {
  const lightningLane = { ...DEFAULT_TRIP_ADD_ONS.lightningLane }
  for (const park of ADD_ON_PARKS) {
    const choice = stored?.lightningLane?.[park]
    if (choice !== undefined) lightningLane[park] = choice
  }
  const parkHopper = PARK_HOPPER_CHOICES.find((c) => c === stored?.parkHopper) ?? DEFAULT_TRIP_ADD_ONS.parkHopper
  return { memoryMaker: stored?.memoryMaker ?? DEFAULT_TRIP_ADD_ONS.memoryMaker, parkHopper, lightningLane }
}

/**
 * Whose ticket hops, person by person, in the party's order: everyone with
 * a ticket, nobody, or each person's own box. Under 3 never, with no ticket.
 */
export function hopsFor(party: readonly UsualTraveler[], parkHopper: ParkHopperChoice): boolean[] {
  return party.map((t) => {
    if (t.band === 'infant') return false
    if (parkHopper === 'everyone') return true
    if (parkHopper === 'nobody') return false
    return t.parkHopper
  })
}

/** The extras as a form sends them: Memory Maker's box, Park Hopper for the party, and one Lightning Lane choice per park. */
export function tripAddOnsFromFields(fields: { memoryMaker: boolean; parkHopper: string; lightningLane: (park: ThemePark) => string }): TripAddOns {
  const lightningLane = { ...DEFAULT_TRIP_ADD_ONS.lightningLane }
  for (const park of ADD_ON_PARKS) {
    const choice = LIGHTNING_LANE_CHOICES.find((c) => c === fields.lightningLane(park))
    if (!choice) throw new TripDataError('Pick None, Multi Pass or Premier Pass for each park.')
    lightningLane[park] = choice
  }
  const parkHopper = PARK_HOPPER_CHOICES.find((c) => c === fields.parkHopper)
  if (!parkHopper) throw new TripDataError('Pick Everyone, Nobody or Person by person for Park Hopper.')
  const addOns: TripAddOns = { memoryMaker: fields.memoryMaker, parkHopper, lightningLane }
  validateTripAddOns(addOns)
  return addOns
}
