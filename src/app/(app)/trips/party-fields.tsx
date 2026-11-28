'use client'

/**
 * Who usually goes (D68, proposed): a name, a ticket band and Park Hopper
 * each. A box's value is its row number, so an unticked box (which a form
 * never sends) still lines up with its name. Someone under 3 has no ticket,
 * so no Park Hopper box.
 */

import { useState } from 'react'
import type { TravelerBand, UsualTraveler } from '@/domain'

const input =
  'mt-1 w-full rounded-lg border border-[var(--color-line)] bg-[var(--color-surface)] px-3 py-2 text-base text-[var(--color-ink)]'

const BANDS: { value: TravelerBand; label: string }[] = [
  { value: 'adult', label: 'Adult (10+)' },
  { value: 'child', label: 'Child (3–9)' },
  { value: 'infant', label: 'Under 3' },
]

function bandOf(value: string): TravelerBand {
  for (const b of BANDS) if (b.value === value) return b.value
  return 'adult'
}

export function PartyFields({ initial }: { initial: UsualTraveler[] }) {
  const [rows, setRows] = useState<UsualTraveler[]>(initial.length > 0 ? initial : [{ name: '', band: 'adult', parkHopper: false }])
  const change = (i: number, next: Partial<UsualTraveler>) => setRows(rows.map((r, j) => (j === i ? { ...r, ...next } : r)))

  return (
    <fieldset>
      <legend className="text-sm font-medium">Who usually goes</legend>
      <div className="mt-1 space-y-2">
        {rows.map((row, i) => (
          <div key={i} className="flex flex-wrap items-end gap-2">
            <label className="min-w-0 flex-1 text-xs text-[var(--color-ink-soft)]">
              Name
              <input name="party_name" value={row.name} onChange={(e) => change(i, { name: e.target.value })} placeholder="Josh" className={input} />
            </label>
            <label className="text-xs text-[var(--color-ink-soft)]">
              Ticket
              <select
                name="party_band"
                value={row.band}
                onChange={(e) => {
                  const band = bandOf(e.target.value)
                  change(i, { band, parkHopper: band === 'infant' ? false : row.parkHopper })
                }}
                className={input}
              >
                {BANDS.map((b) => (
                  <option key={b.value} value={b.value}>
                    {b.label}
                  </option>
                ))}
              </select>
            </label>
            <label className="mb-2 flex items-center gap-1 text-sm">
              <input
                type="checkbox"
                name="party_hopper"
                value={i}
                checked={row.parkHopper}
                disabled={row.band === 'infant'}
                onChange={(e) => change(i, { parkHopper: e.target.checked })}
              />
              Park Hopper
            </label>
            <button
              type="button"
              aria-label="Take this person off"
              onClick={() => setRows(rows.filter((_, j) => j !== i))}
              className="mb-1 rounded-lg border border-[var(--color-line)] px-3 py-2 text-sm"
            >
              ×
            </button>
          </div>
        ))}
      </div>
      <button
        type="button"
        onClick={() => setRows([...rows, { name: '', band: 'child', parkHopper: false }])}
        className="mt-2 text-sm text-[var(--color-accent)] underline underline-offset-4"
      >
        Add someone
      </button>
    </fieldset>
  )
}
