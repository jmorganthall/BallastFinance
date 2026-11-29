/**
 * The usual party and its extras (D68, proposed): a band per person (the
 * household's choice of Nov 28, 2026), Park Hopper for the party ("all or
 * nothing for the group") with person by person underneath, Memory Maker on
 * or off, and Lightning Lane park by park.
 */

import { describe, expect, it } from 'vitest'
import {
  DEFAULT_TRIP_ADD_ONS,
  hopsFor,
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
      driverRows: [],
    })
    expect(party).toEqual([
      { name: 'Josh', band: 'adult', parkHopper: true, driver: false },
      { name: 'Shelby', band: 'adult', parkHopper: false, driver: false },
      { name: 'Ian', band: 'child', parkHopper: true, driver: false },
    ])
    expect(travelersFromParty(party)).toEqual([
      { name: 'Josh', band: 'adult', driver: false },
      { name: 'Shelby', band: 'adult', driver: false },
      { name: 'Ian', band: 'child', driver: false },
    ])
  })

  it('reads Driver boxes by row number, and refuses a driver on a child ticket', () => {
    const party = usualPartyFromFields({ names: ['Josh', 'Shelby', 'Madison'], bands: ['adult', 'adult', 'child'], hopperRows: [], driverRows: ['0', '1'] })
    expect(party.map((t) => t.driver)).toEqual([true, true, false])
    expect(travelersFromParty(party).map((t) => t.driver)).toEqual([true, true, false])
    expect(() => usualPartyFromFields({ names: ['Madison'], bands: ['child'], hopperRows: [], driverRows: ['0'] })).toThrow(/cannot be a driver/)
  })

  it('reads a party saved before Driver boxes as nobody driving', () => {
    expect(usualPartyFrom([{ name: 'Shelby', band: 'adult' }])).toEqual([{ name: 'Shelby', band: 'adult', driver: false, parkHopper: false }])
  })

  it('gives no Park Hopper to someone under 3, who has no ticket', () => {
    expect(usualPartyFromFields({ names: ['Baby'], bands: ['infant'], hopperRows: ['0'], driverRows: [] })).toEqual([{ name: 'Baby', band: 'infant', parkHopper: false, driver: false }])
    expect(() => validateUsualParty([{ name: 'Baby', band: 'infant', parkHopper: true, driver: false }])).toThrow(TripDataError)
  })

  it('refuses a band it does not know and a name twice, and allows nobody yet', () => {
    expect(() => usualPartyFromFields({ names: ['Josh'], bands: ['senior'], hopperRows: [], driverRows: [] })).toThrow(TripDataError)
    expect(() => validateUsualParty([{ name: 'Josh', band: 'adult', parkHopper: false, driver: false }, { name: 'josh', band: 'adult', parkHopper: false, driver: false }])).toThrow(TripDataError)
    expect(() => validateUsualParty([])).not.toThrow()
  })

  it('reads an older stored party with Park Hopper off, never guessed', () => {
    expect(usualPartyFrom(null)).toEqual([])
    expect(usualPartyFrom([{ name: 'Josh', band: 'adult', driver: false }])).toEqual([{ name: 'Josh', band: 'adult', parkHopper: false, driver: false }])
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
