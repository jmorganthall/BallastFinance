'use client'

/**
 * Who usually goes (D68, proposed): a name and a ticket band each, and Park
 * Hopper once for the party, as the household usually buys it (everyone or
 * nobody). "Person by person" shows a box on each row. A box's value is its
 * row number, so an unticked box (which a form never sends) still lines up
 * with its name; the boxes stay in the form while hidden, so switching back
 * keeps what was ticked. Someone under 3 has no ticket, so no box.
 *
 * Driver, on each person (Nov 29, 2026): who takes a turn at the wheel. The
 * easy stretch of driving is two hours for each person ticked. Only an adult
 * ticket can be ticked; its value is its row number too.
 */

import { useState } from 'react'
import { PARK_HOPPER_CHOICES, PARK_HOPPER_WORDS, type ParkHopperChoice, type TravelerBand, type UsualTraveler } from '@/domain'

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

function hopperOf(value: string): ParkHopperChoice {
  for (const c of PARK_HOPPER_CHOICES) if (c === value) return c
  return 'nobody'
}

export function PartyFields({ initial, initialHopper }: { initial: UsualTraveler[]; initialHopper: ParkHopperChoice }) {
  const [rows, setRows] = useState<UsualTraveler[]>(initial.length > 0 ? initial : [{ name: '', band: 'adult', driver: false, parkHopper: false }])
  const [hopper, setHopper] = useState<ParkHopperChoice>(initialHopper)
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
                  change(i, { band, parkHopper: band === 'infant' ? false : row.parkHopper, driver: band === 'adult' ? row.driver : false })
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
            <label className={`mb-2 flex items-center gap-1 text-sm ${row.band === 'adult' ? '' : 'opacity-50'}`}>
              <input
                type="checkbox"
                name="party_driver"
                value={i}
                checked={row.driver}
                disabled={row.band !== 'adult'}
                onChange={(e) => change(i, { driver: e.target.checked })}
              />
              Driver
            </label>
            <label className={hopper === 'per_person' ? 'mb-2 flex items-center gap-1 text-sm' : 'hidden'}>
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
              aria-label={`Take ${row.name.trim() || 'this person'} off`}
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
        onClick={() => setRows([...rows, { name: '', band: 'child', driver: false, parkHopper: false }])}
        className="mt-2 text-sm text-[var(--color-accent)] underline underline-offset-4"
      >
        Add someone
      </button>
      <label className="mt-3 block max-w-xs text-xs text-[var(--color-ink-soft)]">
        Park Hopper
        <select name="park_hopper" value={hopper} onChange={(e) => setHopper(hopperOf(e.target.value))} className={input}>
          {PARK_HOPPER_CHOICES.map((c) => (
            <option key={c} value={c}>
              {PARK_HOPPER_WORDS[c]}
            </option>
          ))}
        </select>
      </label>
    </fieldset>
  )
}
