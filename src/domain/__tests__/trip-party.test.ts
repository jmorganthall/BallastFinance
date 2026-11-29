/**
 * The usual party and its extras (D68, proposed): a band per person (the
 * household's choice of Nov 28, 2026), Park Hopper for the party ("all or
 * nothing for the group") with person by person underneath, Memory Maker on
 * or off, and Lightning Lane park by park. Who usually goes is the
 * household's people (D73): person.test.ts.
 */

import { describe, expect, it } from 'vitest'
import { DEFAULT_TRIP_ADD_ONS, hopsFor, tripAddOnsFrom, tripAddOnsFromFields, validateTripAddOns } from '../trip-party'
import { TripDataError } from '../trip'

describe('the usual extras', () => {
  it('starts as the trip builder already assumes: Memory Maker on, no Lightning Lane', () => {
    expect(tripAddOnsFrom(null)).toEqual(DEFAULT_TRIP_ADD_ONS)
    expect(Object.values(DEFAULT_TRIP_ADD_ONS.lightningLane).every((c) => c === 'none')).toBe(true)
  })

  it('keeps a choice per park, filling a park a stored row leaves out', () => {
    expect(tripAddOnsFrom({ memoryMaker: false, lightningLane: { magic_kingdom: 'premier' } })).toEqual({
      memoryMaker: false,
      parkHopper: 'nobody',
      lightningLane: { magic_kingdom: 'premier', epcot: 'none', hollywood_studios: 'none', animal_kingdom: 'none' },
    })
  })

  it('reads a form, one choice per park, and refuses a choice it does not know', () => {
    const picks: Record<string, string> = { magic_kingdom: 'premier', epcot: 'multi_pass', hollywood_studios: 'multi_pass', animal_kingdom: 'none' }
    expect(tripAddOnsFromFields({ memoryMaker: true, parkHopper: 'everyone', lightningLane: (p) => picks[p] ?? '' })).toEqual({
      memoryMaker: true,
      parkHopper: 'everyone',
      lightningLane: { magic_kingdom: 'premier', epcot: 'multi_pass', hollywood_studios: 'multi_pass', animal_kingdom: 'none' },
    })
    expect(() => tripAddOnsFromFields({ memoryMaker: true, parkHopper: 'nobody', lightningLane: () => 'gold' })).toThrow(TripDataError)
    expect(() => tripAddOnsFromFields({ memoryMaker: true, parkHopper: 'some', lightningLane: () => 'none' })).toThrow(TripDataError)
  })

  it('refuses extras missing a park', () => {
    const three = { magic_kingdom: 'none', epcot: 'none', hollywood_studios: 'none' }
    expect(() => validateTripAddOns(JSON.parse(JSON.stringify({ memoryMaker: true, parkHopper: 'nobody', lightningLane: three })))).toThrow(TripDataError)
  })
})

describe('Park Hopper for the party', () => {
  const party = [
    { name: 'Josh', band: 'adult' as const, parkHopper: true, driver: false },
    { name: 'Ian', band: 'child' as const, parkHopper: false, driver: false },
    { name: 'Baby', band: 'infant' as const, parkHopper: false, driver: false },
  ]

  it('is nobody unless the household says, and an unknown stored choice reads as nobody', () => {
    expect(DEFAULT_TRIP_ADD_ONS.parkHopper).toBe('nobody')
    expect(tripAddOnsFrom(JSON.parse('{"parkHopper":"some"}')).parkHopper).toBe('nobody')
    expect(tripAddOnsFrom({ parkHopper: 'everyone' }).parkHopper).toBe('everyone')
  })

  it('is all or nothing for everyone with a ticket, and each box only person by person', () => {
    expect(hopsFor(party, 'everyone')).toEqual([true, true, false])
    expect(hopsFor(party, 'nobody')).toEqual([false, false, false])
    expect(hopsFor(party, 'per_person')).toEqual([true, false, false])
  })
})
