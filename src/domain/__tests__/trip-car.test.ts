/**
 * The trip's car comes from a vehicle (D67): miles per gallon is stated on
 * the vehicle, city and highway apart, and a trip reads it. The drive is
 * priced at the highway figure, or the city figure when only that is known.
 */

import { describe, expect, it } from 'vitest'
import {
  DEFAULT_CAR_SEATS,
  DEFAULT_REFERENCE_PRICES,
  defaultLines,
  mpgWords,
  parseMpgBox,
  parseTripCarChoice,
  tripCarFormValues,
  tripCarFromChoice,
  tripCarOptions,
  tripCarSentence,
  tripFuelEconomy,
  validateAssetInputs,
  validateTripInputs,
  vehicleMpgSentence,
  AssetDataError,
  TripDataError,
  type Trip,
  type TripVariant,
  type TripVehicle,
} from '..'

const TODAY = '2026-11-28'

const van = (over: Partial<TripVehicle> = {}): TripVehicle => ({
  id: 'van',
  name: 'Minivan',
  kind: 'vehicle',
  state: 'owned',
  cityMpg: 19,
  highwayMpg: 27,
  ...over,
})

const trip: Trip = {
  id: 'trip-1',
  householdId: 'hh',
  name: 'Disney 2027',
  destination: 'wdw',
  startDate: '2027-06-12',
  endDate: '2027-06-18',
  travelers: [{ personId: 'p-josh', name: 'Josh', band: 'adult', driver: false }],
  home: { label: 'Home', latitude: 41.8781, longitude: -87.6298 },
  car: { source: 'vehicle', vehicleId: 'van', seats: 7 },
  chosenVariantId: null,
  packageId: null,
  sentOn: null,
  createdAt: TODAY,
  retiredAt: null,
  lockedOn: null,
  parkDaysWanted: null,
  parkHopper: null,
}

const variant: TripVariant = {
  id: 'var-1',
  tripId: trip.id,
  name: 'Drive',
  choices: { travel: 'drive', lodging: 'disney_resort', lightningLane: 'none', dining: 'out_of_pocket', parkDays: 4 },
  createdAt: TODAY,
}

const fuelLine = (t: Trip, vehicle: TripVehicle | null) =>
  defaultLines(t, variant, {
    referencePrices: DEFAULT_REFERENCE_PRICES,
    today: TODAY,
    drive: { miles: 1_102, minutes: 1_000, fetchedOn: TODAY },
    gasPrice: { centsPerGallon: 305, observationDate: TODAY },
    vehicle,
  }).find((l) => l.label === 'Fuel, there and back')!

describe('which miles per gallon prices the drive', () => {
  it('highway when the vehicle states it, since the drive is nearly all interstate', () => {
    expect(tripFuelEconomy(trip.car, van())).toEqual({ state: 'known', mpg: 27, basis: 'highway', vehicleName: 'Minivan' })
  })

  it('city when only city is stated, which can only overstate the fuel', () => {
    expect(tripFuelEconomy(trip.car, van({ highwayMpg: null }))).toEqual({ state: 'known', mpg: 19, basis: 'city', vehicleName: 'Minivan' })
  })

  it('neither stated: the fuel waits on the vehicle', () => {
    expect(tripFuelEconomy(trip.car, van({ cityMpg: null, highwayMpg: null }))).toEqual({ state: 'no_mpg', vehicleName: 'Minivan' })
  })

  it('a figure typed on an older trip keeps pricing it, and no car is no car', () => {
    expect(tripFuelEconomy({ source: 'typed', mpg: 25, seats: 7 }, null)).toEqual({ state: 'known', mpg: 25, basis: 'typed', vehicleName: null })
    expect(tripFuelEconomy(null, van())).toEqual({ state: 'no_car' })
  })

  it('a trip that names a vehicle must be given that vehicle', () => {
    expect(() => tripFuelEconomy(trip.car, null)).toThrow(TripDataError)
    expect(() => tripFuelEconomy(trip.car, van({ id: 'other' }))).toThrow(TripDataError)
  })
})

describe('the fuel line reads the vehicle', () => {
  it('prices at highway and says which figure and which vehicle', () => {
    // 2204 miles / 27 = 81.6 -> 82 gallons x 3.05 = 250.10 -> $251 (rounded up)
    expect(fuelLine(trip, van())).toMatchObject({
      unitAmountCents: 25_100,
      source: 'fetched',
      note: '2204 miles at 27 mpg highway (Minivan), gas 3.05/gal',
    })
  })

  it('falls back to city', () => {
    // 2204 / 19 = 116.0 -> 116 gallons x 3.05 = 353.80 -> $354
    expect(fuelLine(trip, van({ highwayMpg: null }))).toMatchObject({ unitAmountCents: 35_400, note: '2204 miles at 19 mpg city (Minivan), gas 3.05/gal' })
  })

  it('with no figure on the vehicle, says where to add one', () => {
    expect(fuelLine(trip, van({ cityMpg: null, highwayMpg: null }))).toMatchObject({
      unitAmountCents: 0,
      source: 'typed',
      note: 'Add miles per gallon to Minivan on the Vehicles page to fill this in',
    })
  })

  it('a typed figure prices the same as it always did', () => {
    expect(fuelLine({ ...trip, car: { source: 'typed', mpg: 25, seats: 7 } }, null)).toMatchObject({
      unitAmountCents: 27_200,
      note: '2204 miles at 25 mpg, gas 3.05/gal',
    })
  })

  it('no car asks for one', () => {
    expect(fuelLine({ ...trip, car: null }, null)).toMatchObject({ unitAmountCents: 0, note: 'Pick the car on the trip to fill this in' })
  })
})

describe('the car picker', () => {
  it('offers no car and every owned vehicle with its figures, never a home or a sold car', () => {
    const vehicles: TripVehicle[] = [
      van(),
      van({ id: 'old', name: 'Old sedan', state: 'sold' }),
      van({ id: 'house', name: 'House', kind: 'home', cityMpg: null, highwayMpg: null }),
      van({ id: 'truck', name: 'Truck', cityMpg: null, highwayMpg: null }),
    ]
    expect(tripCarOptions(null, vehicles)).toEqual([
      { value: '', label: 'No car (we would fly)' },
      { value: 'van', label: 'Minivan: 19 city, 27 highway mpg' },
      { value: 'truck', label: 'Truck: no miles per gallon yet' },
    ])
  })

  it('keeps a sold vehicle the trip still drives, and offers to keep a typed figure', () => {
    const sold = van({ state: 'sold' })
    expect(tripCarOptions(trip.car, [sold]).map((o) => o.label)).toEqual(['No car (we would fly)', 'Minivan (sold): 19 city, 27 highway mpg'])
    expect(tripCarOptions({ source: 'typed', mpg: 25, seats: 7 }, [van()]).at(-1)).toEqual({ value: 'typed', label: 'Keep the 25 mpg typed on this trip' })
  })

  it('shows the trip\'s car back in the form', () => {
    expect(tripCarFormValues(trip.car)).toEqual({ car: 'van', seats: '7' })
    expect(tripCarFormValues({ source: 'typed', mpg: 25, seats: 6 })).toEqual({ car: 'typed', seats: '6' })
    expect(tripCarFormValues(null)).toEqual({ car: '', seats: '' })
  })
})

describe('reading the posted car', () => {
  it('no car, a vehicle, or keep the typed figure; blank seats are the usual five', () => {
    expect(parseTripCarChoice('', '7')).toEqual({ pick: 'none' })
    expect(parseTripCarChoice('van', '')).toEqual({ pick: 'vehicle', vehicleId: 'van', seats: DEFAULT_CAR_SEATS })
    expect(parseTripCarChoice('typed', '6')).toEqual({ pick: 'typed', seats: 6 })
    expect(() => parseTripCarChoice('van', '0')).toThrow(TripDataError)
    expect(() => parseTripCarChoice('van', '2.5')).toThrow(TripDataError)
  })

  it('keeping the typed figure needs one to keep', () => {
    expect(tripCarFromChoice({ pick: 'typed', seats: 6 }, { source: 'typed', mpg: 25, seats: 7 })).toEqual({ source: 'typed', mpg: 25, seats: 6 })
    expect(() => tripCarFromChoice({ pick: 'typed', seats: 6 }, null)).toThrow(TripDataError)
    expect(() => tripCarFromChoice({ pick: 'typed', seats: 6 }, trip.car)).toThrow(TripDataError)
    expect(tripCarFromChoice({ pick: 'vehicle', vehicleId: 'van', seats: 5 }, null)).toEqual({ source: 'vehicle', vehicleId: 'van', seats: 5 })
    expect(tripCarFromChoice({ pick: 'none' }, trip.car)).toBeNull()
  })

  it('a vehicle car needs no figure on the trip; a typed one still must be sensible', () => {
    expect(() => validateTripInputs(trip)).not.toThrow()
    expect(() => validateTripInputs({ ...trip, car: { source: 'typed', mpg: 0, seats: 5 } })).toThrow(TripDataError)
    expect(() => validateTripInputs({ ...trip, car: { source: 'vehicle', vehicleId: 'van', seats: 0 } })).toThrow(TripDataError)
  })
})

describe('miles per gallon on the vehicle', () => {
  it('only a vehicle has it, as a whole number from 1 to 200', () => {
    const base = { valueCents: 1_000_000, sellingCostBasisPoints: 1000 }
    expect(() => validateAssetInputs({ ...base, kind: 'vehicle', cityMpg: 19, highwayMpg: 27 })).not.toThrow()
    expect(() => validateAssetInputs({ ...base, kind: 'home', highwayMpg: 27 })).toThrow(AssetDataError)
    expect(() => validateAssetInputs({ ...base, kind: 'vehicle', cityMpg: 0 })).toThrow(AssetDataError)
    expect(() => validateAssetInputs({ ...base, kind: 'vehicle', highwayMpg: 201 })).toThrow(AssetDataError)
    expect(() => validateAssetInputs({ ...base, kind: 'vehicle', highwayMpg: 27.5 })).toThrow(AssetDataError)
    expect(() => validateAssetInputs({ ...base, kind: 'home' })).not.toThrow()
  })

  it('reads the box: blank is not stated, anything but a whole number is refused', () => {
    expect(parseMpgBox(' ')).toEqual({ ok: true, mpg: null })
    expect(parseMpgBox('27')).toEqual({ ok: true, mpg: 27 })
    expect(parseMpgBox('27.5')).toEqual({ ok: false })
    expect(parseMpgBox('0')).toEqual({ ok: false })
    expect(parseMpgBox('abc')).toEqual({ ok: false })
  })

  it('says what is stated', () => {
    expect(mpgWords({ cityMpg: 19, highwayMpg: 27 })).toBe('19 city, 27 highway mpg')
    expect(mpgWords({ cityMpg: null, highwayMpg: 27 })).toBe('27 highway mpg')
    expect(mpgWords({ cityMpg: 19, highwayMpg: null })).toBe('19 city mpg')
    expect(mpgWords({ cityMpg: null, highwayMpg: null })).toBeNull()
    expect(vehicleMpgSentence({ cityMpg: 19, highwayMpg: 27 })).toBe('19 city, 27 highway mpg.')
    expect(vehicleMpgSentence({ cityMpg: null, highwayMpg: null })).toBe('No miles per gallon yet, so a trip in it cannot price its fuel.')
  })

  it('the trip summary names the vehicle and the figure used', () => {
    expect(tripCarSentence(trip.car, tripFuelEconomy(trip.car, van()))).toBe('Car: Minivan, 27 mpg highway, 7 seats.')
    expect(tripCarSentence(null, { state: 'no_car' })).toBe('No car on this trip.')
  })
})
