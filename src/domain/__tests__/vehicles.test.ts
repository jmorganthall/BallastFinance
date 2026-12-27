import { describe, expect, it } from 'vitest'
import { assetEquity, loanVehicleView, tripCarPickedFor, vehiclesView, type Asset, type Debt, type Trip } from '..'

const TODAY = '2026-12-27'

const asset = (over: Partial<Asset>): Asset => ({
  id: 'van',
  householdId: 'h',
  name: 'Van',
  kind: 'vehicle',
  valueCents: 3_000_000,
  valueAsOf: TODAY,
  sellingCostBasisPoints: 0,
  state: 'owned',
  cityMpg: 17,
  highwayMpg: 24,
  ...over,
})
const debt = (over: Partial<Debt>): Debt =>
  ({ id: 'loan', name: 'Van loan', category: 'auto', state: 'open', balanceCents: 2_000_000, assetId: null, ...over }) as Debt
const trip = (over: Partial<Trip>): Trip =>
  ({
    id: 'disney',
    name: 'Disney',
    startDate: '2027-02-10',
    endDate: '2027-02-16',
    car: null,
    packageId: null,
    retiredAt: null,
    ...over,
  }) as Trip
const drives = (vehicleId: string) => ({ source: 'vehicle' as const, vehicleId, seats: 7 })

describe('the Vehicles page', () => {
  it('gathers a car with its loan and its trips, at the equity figures', () => {
    const van = asset({})
    const debts = [debt({ assetId: 'van' })]
    const view = vehiclesView({
      assets: [van, asset({ id: 'house', name: 'House', kind: 'home' })],
      debts,
      trips: [trip({ car: drives('van') })],
      today: TODAY,
    })
    expect(view.owned).toHaveLength(1)
    const row = view.owned[0]!
    expect(row.equity).toEqual(assetEquity(van, debts))
    expect(row.equity.walkAwayCents).toBe(1_000_000)
    expect(row.trips).toEqual([
      { id: 'disney', name: 'Disney', startDate: '2027-02-10', endDate: '2027-02-16', canChange: true },
    ])
    // Neither is offered again on the car it is already on.
    expect(row.loanPicks).toEqual([])
    expect(row.tripPicks).toEqual([])
    expect(view.waitingLoans).toEqual([])
  })

  it('offers only car loans, and says which car one is on now', () => {
    const view = vehiclesView({
      assets: [asset({}), asset({ id: 'old', name: 'Old car', state: 'sold' })],
      debts: [
        debt({ id: 'a', name: 'Loose' }),
        debt({ id: 'b', name: 'On the sold one', assetId: 'old' }),
        debt({ id: 'c', name: 'Card', category: 'consumer' }),
        debt({ id: 'd', name: 'House', category: 'mortgage' }),
        debt({ id: 'e', name: 'Paid off', state: 'paid_off' }),
      ],
      trips: [],
      today: TODAY,
    })
    expect(view.owned[0]!.loanPicks.map((p) => p.label)).toEqual(['Loose', 'On the sold one (now on Old car)'])
    // A loan on a car since sold still needs one, as What could we buy? says.
    expect(view.waitingLoans.map((d) => d.id)).toEqual(['a', 'b'])
    expect(view.sold.map((r) => r.equity.asset.id)).toEqual(['old'])
  })

  it('a trip that is a plan or over shows but cannot be changed; one put away is left out', () => {
    const view = vehiclesView({
      assets: [asset({})],
      debts: [],
      trips: [
        trip({ id: 'plan', car: drives('van'), packageId: 'p' }),
        trip({ id: 'over', car: drives('van'), startDate: '2026-06-01', endDate: '2026-06-05' }),
        trip({ id: 'away', car: drives('van'), retiredAt: '2026-10-01' }),
        trip({ id: 'open' }),
        trip({ id: 'open-plan', packageId: 'p2' }),
      ],
      today: TODAY,
    })
    expect(view.owned[0]!.trips.map((t) => [t.id, t.canChange])).toEqual([
      ['plan', false],
      ['over', false],
    ])
    expect(view.tripPicks.map((p) => p.id)).toEqual(['open'])
  })

  it('a car picked from its own side keeps the seats the trip had', () => {
    expect(tripCarPickedFor(trip({ car: drives('van') }), 'truck')).toEqual({ pick: 'vehicle', vehicleId: 'truck', seats: 7 })
    expect(tripCarPickedFor(trip({}), 'van')).toEqual({ pick: 'vehicle', vehicleId: 'van', seats: 5 })
    expect(tripCarPickedFor(trip({}), null)).toEqual({ pick: 'none' })
  })

  it('opened from a loan or a trip, asks about that one first and fills the new vehicle form', () => {
    const facts = {
      assets: [asset({})],
      debts: [debt({ id: 'a', name: 'A' }), debt({ id: 'b', name: 'B' })],
      trips: [trip({}), trip({ id: 'plan', packageId: 'p' })],
      today: TODAY,
    }
    const view = vehiclesView({ ...facts, openedFor: { loanId: 'b', tripId: 'disney' } })
    expect(view.waitingLoans.map((p) => p.id)).toEqual(['b', 'a'])
    expect(view.waitingTrip).toEqual({ id: 'disney', label: 'Disney' })
    expect(view.newVehicle).toEqual({ loanId: 'b', tripId: 'disney' })
    // A trip that is a plan, or an id we do not know, is ignored.
    expect(vehiclesView({ ...facts, openedFor: { loanId: 'x', tripId: 'plan' } })).toMatchObject({
      waitingTrip: null,
      newVehicle: { loanId: '', tripId: '' },
    })
  })

  it("a loan's page says what it is on, and keeps a sold car in its picker", () => {
    const assets = [asset({}), asset({ id: 'old', name: 'Old car', state: 'sold' }), asset({ id: 'house', name: 'House', kind: 'home' })]
    expect(loanVehicleView({ assetId: null }, assets)).toEqual({ state: 'none', picks: [{ id: 'van', label: 'Van' }] })
    expect(loanVehicleView({ assetId: 'old' }, assets)).toMatchObject({
      state: 'on',
      isVehicle: true,
      picks: [{ id: 'old', label: 'Old car (sold)' }, { id: 'van', label: 'Van' }],
    })
  })
})
