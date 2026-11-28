/**
 * Which car the trip drives (D67): one of the household's vehicles, whose
 * stated miles per gallon prices the fuel, or none. Miles per gallon is never
 * typed here; it lives on the vehicle under What could we buy?, so a better
 * figure there reprices every trip that drives it. An older trip that had a
 * figure typed on it is offered "keep" until a vehicle is picked.
 */

import Link from 'next/link'
import type { TripCarOption } from '@/domain'

const input =
  'mt-1 w-full rounded-lg border border-[var(--color-line)] bg-[var(--color-surface)] px-3 py-2 text-base text-[var(--color-ink)]'

export function CarFields({ options, car, seats }: { options: TripCarOption[]; car: string; seats: string }) {
  const noVehicles = options.every((o) => o.value === '' || o.value === 'typed')
  return (
    <div>
      <div className="grid grid-cols-[2fr_1fr] gap-4">
        <label className="block text-sm font-medium">
          Car
          <select name="car" defaultValue={car} className={input}>
            {options.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </select>
        </label>
        <label className="block text-sm font-medium">
          Seats
          <input name="car_seats" inputMode="numeric" defaultValue={seats} placeholder="5" className={input} />
        </label>
      </div>
      <p className="mt-1 text-xs text-[var(--color-ink-soft)]">
        {noVehicles ? (
          <>
            Miles per gallon comes from your vehicle.{' '}
            <Link href="/debts/equity" className="text-[var(--color-accent)] underline">
              Add your car under What could we buy?
            </Link>{' '}
            and pick it here to price the drive.
          </>
        ) : (
          <>
            Miles per gallon comes from the vehicle, under{' '}
            <Link href="/debts/equity" className="text-[var(--color-accent)] underline">
              What could we buy?
            </Link>
            . The drive is priced at its highway figure.
          </>
        )}
      </p>
    </div>
  )
}
