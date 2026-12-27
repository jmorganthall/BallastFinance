/**
 * The vehicle a car loan is on, on the loan's own page: which one, with a way
 * to it, or a picker and a way to add it. The same link the Vehicles page and
 * What could we buy? read and change.
 */

import Link from 'next/link'
import { Card, Problem } from '@/components/ui'
import { linkDebtToAssetAction } from '@/server/actions'
import { loanVehicleView, type Asset, type Debt } from '@/domain'

const link = 'text-[var(--color-accent)] underline underline-offset-4'

export function LoanVehicle({
  debt,
  assets,
  error,
  saved,
}: {
  debt: Pick<Debt, 'id' | 'name' | 'assetId'>
  assets: readonly Asset[]
  error?: string
  saved: boolean
}) {
  const view = loanVehicleView(debt, assets)
  const picker = (
    <form action={linkDebtToAssetAction} className="mt-4 flex items-end gap-2">
      <input type="hidden" name="back" value="debt" />
      <input type="hidden" name="debt_id" value={debt.id} />
      <label className="min-w-0 flex-1 text-sm font-medium">
        {debt.name} is on
        <select
          name="asset_id"
          defaultValue={view.state === 'on' ? view.id : ''}
          className="mt-1 w-full rounded-lg border border-[var(--color-line)] bg-[var(--color-surface)] px-3 py-2 text-base font-normal text-[var(--color-ink)]"
        >
          <option value="">No vehicle</option>
          {view.picks.map((p) => (
            <option key={p.id} value={p.id}>
              {p.label}
            </option>
          ))}
        </select>
      </label>
      <button type="submit" className="min-h-11 rounded-xl border border-[var(--color-line)] px-4 text-sm font-medium">
        Save
      </button>
    </form>
  )
  return (
    <section className="mb-4">
      <h2 className="mb-2 text-sm font-semibold uppercase tracking-wide text-[var(--color-ink-soft)]">The vehicle</h2>
      <Card>
        {view.state === 'on' ? (
          <>
            <p className="text-sm">
              This loan is on{' '}
              <Link href={view.isVehicle ? `/vehicles#vehicle-${view.id}` : '/debts/equity'} className={link}>
                {view.name}
              </Link>
              .
            </p>
            <details className="mt-2">
              <summary className="cursor-pointer text-xs font-medium text-[var(--color-accent)]">Change</summary>
              {picker}
            </details>
          </>
        ) : (
          <>
            <p className="text-sm">This loan isn&apos;t on a vehicle yet.</p>
            {view.picks.length > 0 ? picker : null}
            <p className="mt-4 text-sm">
              <Link href={`/vehicles?loan=${debt.id}#add`} className={link}>
                {view.picks.length > 0 ? 'Add a different vehicle for it' : 'Add the vehicle it is on'}
              </Link>
            </p>
          </>
        )}
        {error ? (
          <Problem className="mt-2">{error}</Problem>
        ) : saved ? (
          <p role="status" className="mt-2 text-sm text-[var(--color-ahead)]">
            Saved.
          </p>
        ) : null}
      </Card>
    </section>
  )
}
