/**
 * The boxes a home or a vehicle is typed into, shared by What could we buy?
 * (homes) and Vehicles. `back` says which page the form lands on again.
 */

import { removeAssetAction, updateAssetAction } from '@/server/actions'
import { dollarsForInput, mpgForInput, percentForInput, type Asset } from '@/domain'

const input =
  'mt-1 w-full rounded-lg border border-[var(--color-line)] bg-[var(--color-surface)] px-3 py-2 text-base text-[var(--color-ink)]'
const secondaryButton = 'w-full rounded-lg border border-[var(--color-line)] px-4 py-2 text-sm font-medium'

/** A vehicle's two miles-per-gallon boxes (D67). Blank means not stated. */
export function MpgFields({ city, highway, note }: { city: string; highway: string; note: string }) {
  return (
    <div>
      <div className="grid grid-cols-2 gap-4">
        <label className="block text-sm font-medium">
          City mpg
          <input name="city_mpg" inputMode="numeric" defaultValue={city} placeholder="19" className={input} />
        </label>
        <label className="block text-sm font-medium">
          Highway mpg
          <input name="highway_mpg" inputMode="numeric" defaultValue={highway} placeholder="27" className={input} />
        </label>
      </div>
      <span className="mt-1 block text-xs text-[var(--color-ink-soft)]">{note}</span>
    </div>
  )
}

export function AssetEditor({
  asset,
  back,
}: {
  asset: Pick<Asset, 'id' | 'name' | 'state' | 'kind' | 'cityMpg' | 'highwayMpg' | 'valueCents' | 'sellingCostBasisPoints'>
  back: 'equity' | 'vehicles'
}) {
  return (
    <details className="mt-2">
      <summary className="cursor-pointer text-xs font-medium text-[var(--color-accent)]">Change</summary>
      <form action={updateAssetAction} className="mt-4 space-y-4">
        <input type="hidden" name="asset_id" value={asset.id} />
        <input type="hidden" name="back" value={back} />
        <label className="block text-sm font-medium">
          Name
          <input name="name" defaultValue={asset.name} className={input} />
        </label>
        <label className="block text-sm font-medium">
          What it would sell for
          <input name="value" inputMode="decimal" defaultValue={dollarsForInput(asset.valueCents)} className={input} />
        </label>
        <label className="block text-sm font-medium">
          Cost of selling, %
          <input name="selling_cost" inputMode="decimal" defaultValue={percentForInput(asset.sellingCostBasisPoints)} className={input} />
        </label>
        {asset.kind === 'vehicle' ? (
          <MpgFields
            city={mpgForInput(asset.cityMpg)}
            highway={mpgForInput(asset.highwayMpg)}
            note="From the window sticker or fueleconomy.gov. A trip that drives it prices the drive at the highway figure."
          />
        ) : null}
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" name="sold" defaultChecked={asset.state === 'sold'} /> We&apos;ve sold it
        </label>
        <button type="submit" className={secondaryButton}>
          Save
        </button>
      </form>
      <form action={removeAssetAction} className="mt-2">
        <input type="hidden" name="asset_id" value={asset.id} />
        <input type="hidden" name="back" value={back} />
        <button type="submit" className="w-full rounded-lg px-4 py-2 text-sm text-[var(--color-behind)]">
          Remove — it was added by mistake
        </button>
      </form>
    </details>
  )
}
