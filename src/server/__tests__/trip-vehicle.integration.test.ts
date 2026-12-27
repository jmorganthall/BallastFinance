/**
 * A trip's car is one of the household's vehicles (D67). Miles per gallon is
 * stated once, on the vehicle (the Vehicles page), city and highway
 * apart; every open trip that drives it prices its fuel from it, and a better
 * figure there reprices those trips. A figure typed on a trip before D67 is
 * kept until a vehicle is picked.
 */

import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { drizzle } from 'drizzle-orm/postgres-js'
import { and, eq, sql } from 'drizzle-orm'
import postgres from 'postgres'
import * as schema from '@/db/schema'
import { Engine } from '@/server/engine'
import { type Traveler } from '@/domain'

const url = process.env.DATABASE_URL
const describeDb = url ? describe : describe.skip

describeDb('the trip drives a vehicle', () => {
  let client: ReturnType<typeof postgres>
  let db: ReturnType<typeof drizzle<typeof schema>>
  let householdId: string
  let otherHouseholdId: string
  let engine: Engine
  let other: Engine
  const TODAY = '2026-11-28'
  const travelers: Traveler[] = [
    { name: 'Josh', band: 'adult', driver: false },
    { name: 'Ada', band: 'child', driver: false },
  ]
  const drive = { travel: 'drive', lodging: 'disney_resort', lightningLane: 'none', dining: 'out_of_pocket', parkDays: 4 } as const

  const fuelOf = async (tripId: string) => {
    const view = (await engine.tripView(tripId))!
    return view.variants[0]!.lines.find((l) => l.label === 'Fuel, there and back')!
  }

  const tripEvents = async () =>
    db
      .select()
      .from(schema.events)
      .where(and(eq(schema.events.householdId, householdId), eq(schema.events.kind, 'trip_changed')))

  beforeAll(async () => {
    client = postgres(url!, { max: 4, prepare: false })
    db = drizzle(client, { schema })
    const [household] = await db.insert(schema.households).values({ name: `Trip car ${crypto.randomUUID()}` }).returning()
    const [neighbour] = await db.insert(schema.households).values({ name: `Other ${crypto.randomUUID()}` }).returning()
    householdId = household!.id
    otherHouseholdId = neighbour!.id
    engine = new Engine({ householdId, actorUserId: null, db, today: TODAY })
    other = new Engine({ householdId: otherHouseholdId, actorUserId: null, db, today: TODAY })
    await engine.setHomeLocation({ label: 'Home', latitude: 41.8781, longitude: -87.6298 })
    await engine.recordGasPrice({ centsPerGallon: 305, observationDate: TODAY })
  })

  afterAll(async () => {
    for (const id of [householdId, otherHouseholdId].filter(Boolean)) {
      await db.delete(schema.trips).where(eq(schema.trips.householdId, id))
      await db.delete(schema.lineItems).where(eq(schema.lineItems.householdId, id))
      await db.delete(schema.assets).where(eq(schema.assets.householdId, id))
    }
    await client?.end()
  })

  it('a vehicle carries city and highway miles per gallon; a home carries none', async () => {
    const van = await engine.createAsset({ name: 'Minivan', kind: 'vehicle', valueCents: 2_000_000, cityMpg: 19, highwayMpg: 27 })
    expect(van).toMatchObject({ cityMpg: 19, highwayMpg: 27 })
    await expect(engine.createAsset({ name: 'House', kind: 'home', valueCents: 40_000_000, highwayMpg: 27 })).rejects.toThrow('Only a vehicle')
    await expect(engine.createAsset({ name: 'Car', kind: 'vehicle', valueCents: 1_000, cityMpg: 0 })).rejects.toThrow()

    await engine.updateAsset(van.id, { cityMpg: null })
    expect((await engine.listAssets()).find((a) => a.id === van.id)).toMatchObject({ cityMpg: null, highwayMpg: 27 })
    await engine.updateAsset(van.id, { cityMpg: 19 })

    // Changed to a home, it drops the figures; the event keeps them.
    const camper = await engine.createAsset({ name: 'Camper', kind: 'vehicle', valueCents: 500_000, highwayMpg: 12 })
    await engine.updateAsset(camper.id, { kind: 'home' })
    expect((await engine.listAssets()).find((a) => a.id === camper.id)).toMatchObject({ kind: 'home', cityMpg: null, highwayMpg: null })
    await db.delete(schema.assets).where(eq(schema.assets.id, camper.id))

    // The database holds the same line, whatever writes to it.
    await expect(db.execute(sql`UPDATE assets SET city_mpg = 0 WHERE id = ${van.id}`)).rejects.toThrow()
    await db.delete(schema.assets).where(eq(schema.assets.id, van.id))
  })

  it('a trip picks the vehicle and prices the drive at its highway figure; a better figure reprices the open trip', async () => {
    const van = await engine.createAsset({ name: 'Minivan', kind: 'vehicle', valueCents: 2_000_000, cityMpg: 19, highwayMpg: 27 })
    const trip = await engine.createTrip({
      name: 'Disney 2027',
      startDate: '2027-06-12',
      endDate: '2027-06-18',
      travelers,
      car: { pick: 'vehicle', vehicleId: van.id, seats: 7 },
    })
    expect(trip.car).toEqual({ source: 'vehicle', vehicleId: van.id, seats: 7 })
    await engine.addVariant(trip.id, { name: 'Drive', choices: drive })
    await engine.recordDriveEstimate(trip.id, { miles: 1_102, minutes: 1_000, fetchedOn: TODAY })

    // 2204 miles / 27 = 81.6 -> 82 gallons x 3.05 = $250.10 -> $251
    expect(await fuelOf(trip.id)).toMatchObject({ unitAmountCents: 25_100, source: 'fetched', note: '2204 miles at 27 mpg highway (Minivan), gas 3.05/gal' })
    const view = (await engine.tripView(trip.id))!
    expect(view.fuelEconomy).toEqual({ state: 'known', mpg: 27, basis: 'highway', vehicleName: 'Minivan' })
    expect(view.carOptions.map((o) => o.value)).toEqual(['', van.id])

    const before = (await tripEvents()).length
    await engine.updateAsset(van.id, { highwayMpg: 29 })
    // 2204 / 29 = 76 gallons x 3.05 = $231.80 -> $232
    expect(await fuelOf(trip.id)).toMatchObject({ unitAmountCents: 23_200, note: '2204 miles at 29 mpg highway (Minivan), gas 3.05/gal' })
    expect((await tripEvents()).length).toBeGreaterThan(before)

    // Only city stated: the city figure, which can only overstate the fuel.
    await engine.updateAsset(van.id, { highwayMpg: null })
    expect(await fuelOf(trip.id)).toMatchObject({ unitAmountCents: 35_400, note: '2204 miles at 19 mpg city (Minivan), gas 3.05/gal' })

    // Neither: the line waits, and says where to fill it in.
    await engine.updateAsset(van.id, { cityMpg: null })
    expect(await fuelOf(trip.id)).toMatchObject({ unitAmountCents: 0, source: 'typed', note: 'Add miles per gallon to Minivan on the Vehicles page to fill this in' })
    await engine.updateAsset(van.id, { cityMpg: 19, highwayMpg: 27 })
    expect(await fuelOf(trip.id)).toMatchObject({ unitAmountCents: 25_100, source: 'fetched' })

    // A figure the person typed over the fuel line is still never overwritten.
    const fuel = await fuelOf(trip.id)
    await engine.updateTripLine(trip.id, fuel.id, { unitAmountCents: 30_000 })
    await engine.updateAsset(van.id, { highwayMpg: 30 })
    expect(await fuelOf(trip.id)).toMatchObject({ unitAmountCents: 30_000, source: 'typed' })

    // The vehicle stays a vehicle while a trip drives it.
    await expect(engine.updateAsset(van.id, { kind: 'home' })).rejects.toThrow('stays a vehicle')
  })

  it('the Vehicles page ties a loan and a trip to a car, and changes no equity figure', async () => {
    const car = await engine.createAsset({ name: 'Expedition', kind: 'vehicle', valueCents: 4_000_000, cityMpg: 16, highwayMpg: 22 })
    const loan = await engine.createDebt({
      name: 'Expedition loan',
      category: 'auto',
      balanceCents: 2_500_000,
      aprBasisPoints: 600,
      minPaymentRule: { type: 'fixed', amountCents: 60_000 },
    })
    const trip = await engine.createTrip({ name: 'February', startDate: '2027-02-10', endDate: '2027-02-16', travelers, car: { pick: 'none' } })
    expect((await engine.vehicles()).waitingLoans.map((d) => d.id)).toContain(loan.id)

    await engine.linkDebtToAsset(loan.id, car.id)
    await engine.setTripVehicle(trip.id, car.id)
    const view = await engine.reading((e) => e.vehicles())
    const row = view.owned.find((r) => r.equity.asset.id === car.id)!
    expect(row.equity.debts.map((d) => d.id)).toEqual([loan.id])
    expect(row.trips.map((t) => t.id)).toEqual([trip.id])
    expect(row.equity).toEqual((await engine.nextHome()).position.assets.find((r) => r.asset.id === car.id))
    expect((await engine.tripView(trip.id))!.trip.car).toEqual({ source: 'vehicle', vehicleId: car.id, seats: 5 })

    await expect(other.setTripVehicle(trip.id, car.id)).rejects.toThrow('No such trip')
    await engine.setTripVehicle(trip.id, null)
    expect((await engine.tripView(trip.id))!.trip.car).toBeNull()
    await db.delete(schema.debts).where(eq(schema.debts.id, loan.id))
  })

  it('the trip\'s page prices every other week with the same vehicle', async () => {
    const car = await engine.createAsset({ name: 'Expedition', kind: 'vehicle', valueCents: 3_000_000, highwayMpg: 22 })
    const trip = await engine.createTrip({ name: 'January', startDate: '2027-01-01', endDate: '2027-01-09', travelers, car: { pick: 'none' } })
    await engine.addVariant(trip.id, { name: 'Drive', choices: drive })
    await engine.recordDriveEstimate(trip.id, { miles: 1_102, minutes: 1_000, fetchedOn: TODAY })
    await engine.setTripVehicle(trip.id, car.id)

    // 2204 miles / 22 = 100.2 -> 101 gallons x 3.05 = $308.05 -> $309, whichever week it is.
    expect(await fuelOf(trip.id)).toMatchObject({ unitAmountCents: 30_900 })
    const view = (await engine.tripPlanView(trip.id))!
    expect(view.weeks.length).toBeGreaterThan(1)
    const own = view.weeks.find((w) => w.current)!
    expect(own.travelCents).toBeGreaterThanOrEqual(30_900)
    expect(view.weeks.map((w) => w.travelCents)).toEqual(view.weeks.map(() => own.travelCents))
    expect(own.price.totalCents).toBe((await engine.tripView(trip.id))!.variants[0]!.price.totalCents)
    expect(view.bestWeeks).toBeTruthy()
  })

  it('refuses a home, or another household\'s vehicle, as the car', async () => {
    const house = await engine.createAsset({ name: 'House', kind: 'home', valueCents: 40_000_000 })
    const theirs = await other.createAsset({ name: 'Their car', kind: 'vehicle', valueCents: 1_000_000, highwayMpg: 30 })
    const base = { name: 'Weekend', startDate: '2027-03-12', endDate: '2027-03-14', travelers }
    await expect(engine.createTrip({ ...base, car: { pick: 'vehicle', vehicleId: house.id, seats: 5 } })).rejects.toThrow('Pick one of your vehicles')
    await expect(engine.createTrip({ ...base, car: { pick: 'vehicle', vehicleId: theirs.id, seats: 5 } })).rejects.toThrow('Pick one of your vehicles')
    await expect(engine.createTrip({ ...base, car: { pick: 'typed', seats: 5 } })).rejects.toThrow('Pick one of your vehicles')
  })

  it('an older trip keeps the figure typed on it until a vehicle is picked', async () => {
    const trip = await engine.createTrip({ name: 'Older', startDate: '2027-08-01', endDate: '2027-08-05', travelers, car: { pick: 'none' } })
    // As the migration leaves a trip that had a figure typed on it.
    await db.update(schema.trips).set({ carTypedMpg: 25, carSeats: 7 }).where(eq(schema.trips.id, trip.id))
    await engine.addVariant(trip.id, { name: 'Drive', choices: drive })
    await engine.recordDriveEstimate(trip.id, { miles: 1_102, minutes: 1_000, fetchedOn: TODAY })
    expect(await fuelOf(trip.id)).toMatchObject({ unitAmountCents: 27_200, note: '2204 miles at 25 mpg, gas 3.05/gal' })
    expect((await engine.tripView(trip.id))!.carOptions.at(-1)).toEqual({ value: 'typed', label: 'Keep the 25 mpg typed on this trip' })

    // Changing only the seats keeps the figure.
    await engine.updateTrip(trip.id, { car: { pick: 'typed', seats: 6 } })
    expect((await engine.tripView(trip.id))!.trip.car).toEqual({ source: 'typed', mpg: 25, seats: 6 })

    // Picking a vehicle replaces it; the event log still holds the figure that was there.
    const car = await engine.createAsset({ name: 'Sedan', kind: 'vehicle', valueCents: 1_500_000, highwayMpg: 34 })
    await engine.updateTrip(trip.id, { car: { pick: 'vehicle', vehicleId: car.id, seats: 5 } })
    const row = (await db.select().from(schema.trips).where(eq(schema.trips.id, trip.id)))[0]!
    expect(row).toMatchObject({ vehicleId: car.id, carTypedMpg: null, carSeats: 5 })
    // 2204 / 34 = 64.8 -> 65 gallons x 3.05 = $198.25 -> $199
    expect(await fuelOf(trip.id)).toMatchObject({ unitAmountCents: 19_900 })
    const payloads = (await tripEvents()).map((e) => JSON.stringify(e.payload))
    expect(payloads.some((p) => p.includes('"typed_mpg":25'))).toBe(true)

    // Once a vehicle is picked there is no typed figure to go back to.
    await expect(engine.updateTrip(trip.id, { car: { pick: 'typed', seats: 5 } })).rejects.toThrow('Pick one of your vehicles')
  })

  it('removing a vehicle keeps its figure on the trips that drove it', async () => {
    const wagon = await engine.createAsset({ name: 'Wagon', kind: 'vehicle', valueCents: 1_000_000, cityMpg: 22, highwayMpg: 31 })
    const trip = await engine.createTrip({
      name: 'Fall trip',
      startDate: '2027-10-01',
      endDate: '2027-10-04',
      travelers,
      car: { pick: 'vehicle', vehicleId: wagon.id, seats: 5 },
    })
    await engine.removeAsset(wagon.id)
    expect((await engine.tripView(trip.id))!.trip.car).toEqual({ source: 'typed', mpg: 31, seats: 5 })

    const bare = await engine.createAsset({ name: 'Bare', kind: 'vehicle', valueCents: 1_000_000 })
    const second = await engine.createTrip({
      name: 'Winter trip',
      startDate: '2027-12-01',
      endDate: '2027-12-04',
      travelers,
      car: { pick: 'vehicle', vehicleId: bare.id, seats: 5 },
    })
    await engine.removeAsset(bare.id)
    expect((await engine.tripView(second.id))!.trip.car).toBeNull()
  })
})
