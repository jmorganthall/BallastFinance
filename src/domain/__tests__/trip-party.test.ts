/**
 * The usual party and its extras (D68, proposed): a band per person (the
 * household's choice of Nov 28, 2026), Park Hopper per ticket, Memory
 * Maker on or off, and Lightning Lane park by park.
 */

import { describe, expect, it } from 'vitest'
import {
  DEFAULT_TRIP_ADD_ONS,
  travelersFromParty,
  tripAddOnsFrom,
  tripAddOnsFromFields,
  usualPartyFrom,
  usualPartyFromFields,
  validateTripAddOns,
  validateUsualParty,
} from '../trip-party'
import { TripDataError } from '../trip'

describe('the usual party', () => {
  it('reads a form row by row, dropping blank rows, with Park Hopper by row number', () => {
    const party = usualPartyFromFields({
      names: ['Josh', ' Shelby ', '', 'Ian'],
      bands: ['adult', 'adult', 'adult', 'child'],
      hopperRows: ['0', '3'],
    })
    expect(party).toEqual([
      { name: 'Josh', band: 'adult', parkHopper: true },
      { name: 'Shelby', band: 'adult', parkHopper: false },
      { name: 'Ian', band: 'child', parkHopper: true },
    ])
    expect(travelersFromParty(party)).toEqual([
      { name: 'Josh', band: 'adult' },
      { name: 'Shelby', band: 'adult' },
      { name: 'Ian', band: 'child' },
    ])
  })

  it('gives no Park Hopper to someone under 3, who has no ticket', () => {
    expect(usualPartyFromFields({ names: ['Baby'], bands: ['infant'], hopperRows: ['0'] })).toEqual([{ name: 'Baby', band: 'infant', parkHopper: false }])
    expect(() => validateUsualParty([{ name: 'Baby', band: 'infant', parkHopper: true }])).toThrow(TripDataError)
  })

  it('refuses a band it does not know and a name twice, and allows nobody yet', () => {
    expect(() => usualPartyFromFields({ names: ['Josh'], bands: ['senior'], hopperRows: [] })).toThrow(TripDataError)
    expect(() => validateUsualParty([{ name: 'Josh', band: 'adult', parkHopper: false }, { name: 'josh', band: 'adult', parkHopper: false }])).toThrow(TripDataError)
    expect(() => validateUsualParty([])).not.toThrow()
  })

  it('reads an older stored party with Park Hopper off, never guessed', () => {
    expect(usualPartyFrom(null)).toEqual([])
    expect(usualPartyFrom([{ name: 'Josh', band: 'adult' }])).toEqual([{ name: 'Josh', band: 'adult', parkHopper: false }])
  })
})

describe('the usual extras', () => {
  it('starts as the trip builder already assumes: Memory Maker on, no Lightning Lane', () => {
    expect(tripAddOnsFrom(null)).toEqual(DEFAULT_TRIP_ADD_ONS)
    expect(Object.values(DEFAULT_TRIP_ADD_ONS.lightningLane).every((c) => c === 'none')).toBe(true)
  })

  it('keeps a choice per park, filling a park a stored row leaves out', () => {
    expect(tripAddOnsFrom({ memoryMaker: false, lightningLane: { magic_kingdom: 'premier' } })).toEqual({
      memoryMaker: false,
      lightningLane: { magic_kingdom: 'premier', epcot: 'none', hollywood_studios: 'none', animal_kingdom: 'none' },
    })
  })

  it('reads a form, one choice per park, and refuses a choice it does not know', () => {
    const picks: Record<string, string> = { magic_kingdom: 'premier', epcot: 'multi_pass', hollywood_studios: 'multi_pass', animal_kingdom: 'none' }
    expect(tripAddOnsFromFields({ memoryMaker: true, lightningLane: (p) => picks[p] ?? '' })).toEqual({
      memoryMaker: true,
      lightningLane: { magic_kingdom: 'premier', epcot: 'multi_pass', hollywood_studios: 'multi_pass', animal_kingdom: 'none' },
    })
    expect(() => tripAddOnsFromFields({ memoryMaker: true, lightningLane: () => 'gold' })).toThrow(TripDataError)
  })

  it('refuses extras missing a park', () => {
    const three = { magic_kingdom: 'none', epcot: 'none', hollywood_studios: 'none' }
    expect(() => validateTripAddOns(JSON.parse(JSON.stringify({ memoryMaker: true, lightningLane: three })))).toThrow(TripDataError)
  })
})
