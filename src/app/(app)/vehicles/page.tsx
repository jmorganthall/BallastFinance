/**
 * Vehicles: each car with what it is worth, its miles per gallon, the loan on
 * it and the trips it drives, connected from here in either direction.
 *
 * The facts are the ones What could we buy? and Trips already read
 * (`debts.asset_id`, `trips.vehicle_id`, D67); this is the page they meet on.
 * A car loan's page and a trip open it with `?loan=` or `?trip=`, and that
 * loan or trip is offered first. This screen only renders `vehiclesView`.
 */

import Link from 'next/link'
import { requireEngine } from '@/server/session'
import { Card, humanDate, Money, PageHeader, Pill, Problem } from '@/components/ui'
import { AssetEditor, MpgFields } from '@/components/asset-forms'
import { createAssetAction, linkDebtToAssetAction, setTripVehicleAction } from '@/server/actions'
import { vehicleMpgSentence, type VehiclePick, type VehicleRow } from '@/domain'

export const dynamic = 'force-dynamic'

const input =
  'mt-1 w-full rounded-lg border border-[var(--color-line)] bg-[var(--color-surface)] px-3 py-2 text-base font-normal text-[var(--color-ink)]'
const link = 'text-[var(--color-accent)] underline underline-offset-4'
const smallButton = 'min-h-11 shrink-0 rounded-xl border border-[var(--color-line)] px-4 text-sm font-medium'
const primaryButton = 'w-full rounded-lg bg-[var(--color-accent)] px-4 py-2 text-sm font-medium text-[var(--color-on-fill)]'
const partTitle = 'text-xs font-semibold uppercase tracking-wide text-[var(--color-ink-soft)]'

export default async function VehiclesPage({
  searchParams,
}: {
  searchParams: Promise<{ loan?: string; trip?: string; error?: string; saved?: string }>
}) {
  const { loan, trip, error, saved } = await searchParams
  const { engine } = await requireEngine()
  const view = await engine.reading((e) => e.vehicles({ loanId: loan, tripId: trip }))
  const { vehiclePicks, waitingLoans, waitingTrip, newVehicle } = view
  const openedForOne = newVehicle.loanId !== '' || newVehicle.tripId !== ''

  return (
    <div data-wide="">
      <PageHeader title="Vehicles" subtitle="Each car, the loan on it, and the trips it drives." />

      {error ? (
        <Problem className="mb-4">{error}</Problem>
      ) : saved ? (
        <p role="status" className="mb-4 rounded-xl bg-[var(--color-ahead-soft)] p-3 text-sm text-[var(--color-ahead)]">
          Saved.
        </p>
      ) : null}

      {/* What still needs a car, asked before anything else. */}
      {vehiclePicks.length > 0 && (waitingTrip || waitingLoans.length > 0) ? (
        <Card className="mb-4 bg-[var(--color-accent-soft)]">
          <ul className="space-y-4">
            {waitingTrip ? (
              <li>
                <form action={setTripVehicleAction} className="flex items-end gap-2">
                  <input type="hidden" name="back" value="vehicles" />
                  <input type="hidden" name="trip_id" value={waitingTrip.id} />
                  <VehicleSelect name="vehicle_id" label={`Which car does ${waitingTrip.label} drive?`} picks={vehiclePicks} />
                  <button type="submit" className={smallButton}>
                    Save
                  </button>
                </form>
              </li>
            ) : null}
            {waitingLoans.map((d) => (
              <li key={d.id}>
                <form action={linkDebtToAssetAction} className="flex items-end gap-2">
                  <input type="hidden" name="back" value="vehicles" />
                  <input type="hidden" name="debt_id" value={d.id} />
                  <VehicleSelect name="asset_id" label={`Which car is ${d.label} on?`} picks={vehiclePicks} />
                  <button type="submit" className={smallButton}>
                    Save
                  </button>
                </form>
              </li>
            ))}
          </ul>
          <p className="mt-4 text-sm">
            Not in the list?{' '}
            <a href="#add" className={link}>
              Add the car
            </a>
          </p>
        </Card>
      ) : null}

      <div className="grid items-start gap-4 lg:grid-cols-2">
        {view.owned.map((row) => (
          <VehicleCard key={row.equity.asset.id} row={row} />
        ))}

        <section id="add" className="scroll-mt-20">
          <Card>
            <details open={view.owned.length === 0 || openedForOne}>
              <summary className="cursor-pointer text-sm font-medium">Add a vehicle</summary>
              <form action={createAssetAction} className="mt-4 space-y-4">
                <input type="hidden" name="back" value="vehicles" />
                <input type="hidden" name="kind" value="vehicle" />
                <label className="block text-sm font-medium">
                  Name
                  <input name="name" required placeholder="Minivan" className={input} />
                </label>
                <label className="block text-sm font-medium">
                  What it would sell for (from KBB)
                  <input name="value" required inputMode="decimal" placeholder="25000" className={input} />
                </label>
                <MpgFields
                  city=""
                  highway=""
                  note="From the window sticker or fueleconomy.gov. A trip that drives it prices its fuel from these."
                />
                {view.loanPicks.length > 0 ? (
                  <label className="block text-sm font-medium">
                    The loan on it
                    <PickSelect name="loan" none="No loan" picks={view.loanPicks} value={newVehicle.loanId} />
                  </label>
                ) : null}
                {view.tripPicks.length > 0 ? (
                  <label className="block text-sm font-medium">
                    A trip it drives
                    <PickSelect name="trip" none="No trip" picks={view.tripPicks} value={newVehicle.tripId} />
                  </label>
                ) : null}
                <button type="submit" className={primaryButton}>
                  Add it
                </button>
              </form>
            </details>
          </Card>
        </section>

        {view.sold.map((row) => (
          <Card key={row.equity.asset.id} className="opacity-70">
            <div id={`vehicle-${row.equity.asset.id}`} className="scroll-mt-20">
              <span className="font-medium">{row.equity.asset.name}</span> <Pill>Sold</Pill>
              <AssetEditor asset={row.equity.asset} back="vehicles" />
            </div>
          </Card>
        ))}
      </div>

      <p className="mt-4 text-sm text-[var(--color-ink-soft)]">
        A loan shows up here once its type is Car on its page under{' '}
        <Link href="/debts" className={link}>
          Debts
        </Link>
        . What selling a car would leave you counts toward{' '}
        <Link href="/debts/equity" className={link}>
          What could we buy?
        </Link>
      </p>
    </div>
  )
}

function VehicleCard({ row }: { row: VehicleRow }) {
  const { asset, debts, owedCents, walkAwayCents } = row.equity
  return (
    <Card>
      <div id={`vehicle-${asset.id}`} className="scroll-mt-20">
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="text-lg font-semibold">{asset.name}</h2>
          {walkAwayCents < 0 ? <Pill tone="behind">Worth less than owed</Pill> : null}
        </div>

        <dl className="mt-4 grid grid-cols-3 gap-4 text-sm">
          <div>
            <dt className="text-xs text-[var(--color-ink-soft)]">Worth</dt>
            <dd className="font-medium">
              <Money cents={asset.valueCents} />
              <span className="block text-xs font-normal text-[var(--color-ink-soft)]">
                checked {humanDate(asset.valueAsOf)}
                {row.freshness.stale ? ', worth a fresh look' : ''}
              </span>
            </dd>
          </div>
          <div>
            <dt className="text-xs text-[var(--color-ink-soft)]">Owed</dt>
            <dd className="font-medium">
              <Money cents={owedCents} />
            </dd>
          </div>
          <div>
            <dt className="text-xs text-[var(--color-ink-soft)]">Left if you sold</dt>
            <dd className="font-medium">
              <Money cents={walkAwayCents} />
            </dd>
          </div>
        </dl>
        <p className="mt-4 text-sm">{vehicleMpgSentence(asset)}</p>

        <div className="mt-4 border-t border-[var(--color-line)] pt-4">
          <h3 className={partTitle}>Loan</h3>
          <ul className="mt-2 space-y-2 text-sm">
            {debts.map((d) => (
              <li key={d.id} className="flex items-center justify-between gap-2">
                <span className="min-w-0">
                  <Link href={`/debts/${d.id}`} className={link}>
                    {d.name}
                  </Link>
                  , <Money cents={d.balanceCents} />
                </span>
                <form action={linkDebtToAssetAction} className="shrink-0">
                  <input type="hidden" name="back" value="vehicles" />
                  <input type="hidden" name="debt_id" value={d.id} />
                  <input type="hidden" name="asset_id" value="" />
                  <TakeOff what={`${d.name} off ${asset.name}`} />
                </form>
              </li>
            ))}
            {debts.length === 0 ? <li className="text-[var(--color-ink-soft)]">No loan on it.</li> : null}
          </ul>
          {row.loanPicks.length > 0 ? (
            <form action={linkDebtToAssetAction} className="mt-2 flex items-end gap-2">
              <input type="hidden" name="back" value="vehicles" />
              <input type="hidden" name="asset_id" value={asset.id} />
              <label className="min-w-0 flex-1 text-sm font-medium">
                {debts.length === 0 ? 'Put a loan on it' : 'Put another loan on it'}
                <PickSelect name="debt_id" none="Pick a loan" picks={row.loanPicks} required />
              </label>
              <button type="submit" className={smallButton}>
                Save
              </button>
            </form>
          ) : null}
        </div>

        <div className="mt-4 border-t border-[var(--color-line)] pt-4">
          <h3 className={partTitle}>Trips</h3>
          <ul className="mt-2 space-y-2 text-sm">
            {row.trips.map((t) => (
              <li key={t.id} className="flex items-center justify-between gap-2">
                <span className="min-w-0">
                  <Link href={`/trips/${t.id}`} className={link}>
                    {t.name}
                  </Link>
                  , {humanDate(t.startDate)} to {humanDate(t.endDate)}
                </span>
                {t.canChange ? (
                  <form action={setTripVehicleAction} className="shrink-0">
                    <input type="hidden" name="back" value="vehicles" />
                    <input type="hidden" name="trip_id" value={t.id} />
                    <input type="hidden" name="vehicle_id" value="" />
                    <TakeOff what={`${asset.name} off ${t.name}`} />
                  </form>
                ) : null}
              </li>
            ))}
            {row.trips.length === 0 ? <li className="text-[var(--color-ink-soft)]">No trip drives it yet.</li> : null}
          </ul>
          {row.tripPicks.length > 0 ? (
            <form action={setTripVehicleAction} className="mt-2 flex items-end gap-2">
              <input type="hidden" name="back" value="vehicles" />
              <input type="hidden" name="vehicle_id" value={asset.id} />
              <label className="min-w-0 flex-1 text-sm font-medium">
                Drive it on a trip
                <PickSelect name="trip_id" none="Pick a trip" picks={row.tripPicks} required />
              </label>
              <button type="submit" className={smallButton}>
                Save
              </button>
            </form>
          ) : null}
        </div>

        <div className="mt-4 border-t border-[var(--color-line)] pt-2">
          <AssetEditor asset={asset} back="vehicles" />
        </div>
      </div>
    </Card>
  )
}

function TakeOff({ what }: { what: string }) {
  return (
    <button
      type="submit"
      aria-label={`Take ${what}`}
      className="min-h-11 shrink-0 whitespace-nowrap px-2 text-sm text-[var(--color-ink-soft)] underline underline-offset-4"
    >
      Take off
    </button>
  )
}

function PickSelect({
  name,
  none,
  picks,
  value = '',
  required = false,
}: {
  name: string
  none: string
  picks: readonly VehiclePick[]
  value?: string
  required?: boolean
}) {
  return (
    <select name={name} defaultValue={value} required={required} className={input}>
      <option value="">{none}</option>
      {picks.map((p) => (
        <option key={p.id} value={p.id}>
          {p.label}
        </option>
      ))}
    </select>
  )
}

function VehicleSelect({ name, label, picks }: { name: string; label: string; picks: readonly VehiclePick[] }) {
  return (
    <label className="min-w-0 flex-1 text-sm font-medium">
      {label}
      <PickSelect name={name} none="Pick a car" picks={picks} required />
    </label>
  )
}
