/**
 * The Vehicles page: each car with the loan on it and the trips it drives.
 *
 * Nothing here is a new fact. A loan names its vehicle (`debts.asset_id`) and
 * a trip names its car (`trips.vehicle_id`, D67); this gathers both around
 * the vehicle, with what each picker offers. The money is `assetEquity`'s, so
 * a car reads the same here as under What could we buy?.
 */

import type { CivilDate } from './dates'
import type { Debt } from './debt'
import { assetEquity, valueFreshness, type Asset, type AssetEquity } from './equity'
import { DEFAULT_CAR_SEATS, tripStage, type Trip, type TripCarChoice } from './trip'
import type { Id } from './types'

/** One entry in a picker: a loan, a trip or a vehicle, and where it is now. */
export interface VehiclePick {
  id: Id
  label: string
}

export interface VehicleRow {
  equity: AssetEquity
  freshness: { ageDays: number; stale: boolean }
  /** The trips that drive it, soonest first; one put away is left out. */
  trips: { id: Id; name: string; startDate: CivilDate; endDate: CivilDate; canChange: boolean }[]
  /** Car loans that could go on it: every open one not on it already. */
  loanPicks: VehiclePick[]
  /** Trips that could drive it: every one still being worked out and not over. */
  tripPicks: VehiclePick[]
}

export interface VehiclesView {
  owned: VehicleRow[]
  sold: VehicleRow[]
  /**
   * Car loans still to be put on a car: the one the page was opened for, then
   * every open one with something owed that is on nothing we own.
   */
  waitingLoans: VehiclePick[]
  /** The trip the page was opened for, while its car can be picked. */
  waitingTrip: VehiclePick | null
  /** The owned vehicles, for those two pickers. */
  vehiclePicks: VehiclePick[]
  /** What a new vehicle's loan and trip boxes start at: what the page was opened for, else empty. */
  newVehicle: { loanId: Id | ''; tripId: Id | '' }
  /** Every open car loan, for a new vehicle's form. */
  loanPicks: VehiclePick[]
  /** Every trip whose car can still be picked, for a new vehicle's form. */
  tripPicks: VehiclePick[]
}

/** Can this trip's car still be picked? Not once it is a plan, put away or over. */
export function canPickCar(trip: Pick<Trip, 'packageId' | 'retiredAt' | 'lockedOn' | 'endDate'>, today: CivilDate): boolean {
  return tripStage(trip) === 'working' && trip.endDate >= today
}

export function vehiclesView(args: {
  assets: readonly Asset[]
  debts: readonly Debt[]
  trips: readonly Trip[]
  today: CivilDate
  /** The loan or trip the page was opened from; one that cannot be picked is ignored. */
  openedFor?: { loanId?: Id; tripId?: Id }
}): VehiclesView {
  const { assets, debts, trips, today, openedFor = {} } = args
  const nameOf = new Map(assets.map((a) => [a.id, a.name]))
  const ownedIds = new Set(assets.filter((a) => a.state === 'owned').map((a) => a.id))
  const carLoans = debts.filter((d) => d.state === 'open' && d.category === 'auto')
  const openTrips = trips.filter((t) => canPickCar(t, today))

  const now = (id: Id | null | undefined) => (id != null && nameOf.has(id) ? ` (now on ${nameOf.get(id)})` : '')
  const vehicleOf = (t: Trip) => (t.car?.source === 'vehicle' ? t.car.vehicleId : null)
  const loanPick = (d: Debt): VehiclePick => ({ id: d.id, label: `${d.name}${now(d.assetId)}` })
  const tripPick = (t: Trip): VehiclePick => ({ id: t.id, label: `${t.name}${now(vehicleOf(t))}` })

  const rows = assets
    .filter((a) => a.kind === 'vehicle')
    .sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id))
    .map(
      (asset): VehicleRow => ({
        equity: assetEquity(asset, debts),
        freshness: valueFreshness(asset, today),
        trips: trips
          .filter((t) => vehicleOf(t) === asset.id && tripStage(t) !== 'put_away')
          .map((t) => ({ id: t.id, name: t.name, startDate: t.startDate, endDate: t.endDate, canChange: canPickCar(t, today) })),
        loanPicks: carLoans.filter((d) => d.assetId !== asset.id).map(loanPick),
        tripPicks: openTrips.filter((t) => vehicleOf(t) !== asset.id).map(tripPick),
      }),
    )

  const owned = rows.filter((r) => r.equity.asset.state === 'owned')
  const loanPicks = carLoans.map(loanPick)
  const tripPicks = openTrips.map(tripPick)
  const openedLoan = loanPicks.filter((p) => p.id === openedFor.loanId)
  const openedTrip = tripPicks.find((p) => p.id === openedFor.tripId) ?? null
  const loose = carLoans.filter((d) => d.balanceCents > 0 && (d.assetId == null || !ownedIds.has(d.assetId)))

  return {
    owned,
    sold: rows.filter((r) => r.equity.asset.state === 'sold'),
    waitingLoans: [...openedLoan, ...loose.filter((d) => d.id !== openedFor.loanId).map(loanPick)],
    waitingTrip: openedTrip,
    vehiclePicks: owned.map((r) => ({ id: r.equity.asset.id, label: r.equity.asset.name })),
    newVehicle: { loanId: openedLoan[0]?.id ?? '', tripId: openedTrip?.id ?? '' },
    loanPicks,
    tripPicks,
  }
}

/** The vehicle a car loan is on, for the loan's own page, and what its picker offers. */
export type LoanVehicleView =
  | { state: 'none'; picks: VehiclePick[] }
  /** `isVehicle` is false for a car loan put on a home, which lives under What could we buy?. */
  | { state: 'on'; id: Id; name: string; isVehicle: boolean; picks: VehiclePick[] }

export function loanVehicleView(debt: Pick<Debt, 'assetId'>, assets: readonly Asset[]): LoanVehicleView {
  // The one it is on stays in the list, sold or not, so the picker never shows something else.
  const picks = assets
    .filter((a) => a.id === debt.assetId || (a.kind === 'vehicle' && a.state === 'owned'))
    .sort((a, b) => a.name.localeCompare(b.name))
    .map((a) => ({ id: a.id, label: a.state === 'sold' ? `${a.name} (sold)` : a.name }))
  const on = assets.find((a) => a.id === debt.assetId)
  return on ? { state: 'on', id: on.id, name: on.name, isVehicle: on.kind === 'vehicle', picks } : { state: 'none', picks }
}

/** The car a trip gets when it is picked from the vehicle's side: the seats it had, else a five-seat car. */
export function tripCarPickedFor(trip: Pick<Trip, 'car'>, vehicleId: Id | null): TripCarChoice {
  if (vehicleId === null) return { pick: 'none' }
  return { pick: 'vehicle', vehicleId, seats: trip.car?.seats ?? DEFAULT_CAR_SEATS }
}
