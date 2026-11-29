'use client'

/**
 * Who is going: one of our people each (D73, proposed), or someone new by
 * name, with an age band each. Disney's bands decide what a person pays for
 * (adult from 10, child 3 to 9, infant under 3 pays for no ticket, Lightning
 * Lane, dining plan or souvenirs), so the band is the one fact asked for
 * beyond who, with a Driver box for an adult who takes a turn at the wheel.
 * The band and the box are this trip's own: changing them here never
 * changes the person or another trip. Rows are plain inputs posted with the
 * form; every row sends a person (empty for someone new) and a name, and a
 * Driver box sends its row number, so an unticked one still lines up.
 */

import { useState } from 'react'
import type { Person, TravelerBand, TripTravelerRow } from '@/domain'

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

const NEW = ''

export function TravelerFields({ initial = [], people }: { initial?: TripTravelerRow[]; people: Person[] }) {
  const [rows, setRows] = useState<TripTravelerRow[]>(
    initial.length > 0
      ? initial
      : [
          { personId: null, name: '', band: 'adult', driver: false },
          { personId: null, name: '', band: 'adult', driver: false },
        ],
  )
  const change = (i: number, next: Partial<TripTravelerRow>) => setRows(rows.map((r, j) => (j === i ? { ...r, ...next } : r)))
  const pick = (i: number, value: string) => {
    const person = people.find((p) => p.id === value)
    // Picking someone starts from their own band and Driver box; this trip can still change both.
    change(i, person ? { personId: person.id, name: person.name, band: person.band, driver: person.driver } : { personId: null, name: '' })
  }

  return (
    <fieldset>
      <legend className="text-sm font-medium">Who is going</legend>
      <div className="mt-1 space-y-2">
        {rows.map((row, i) => {
          // Each of our people once: someone picked on another row is not offered again.
          const offered = people.filter((p) => p.id === row.personId || !rows.some((r) => r.personId === p.id))
          return (
            <div key={i} className="flex flex-wrap items-end gap-2">
              <label className="min-w-0 flex-1 text-xs text-[var(--color-ink-soft)]">
                Who
                <select name="traveler_person" value={row.personId === null ? NEW : row.personId} onChange={(e) => pick(i, e.target.value)} className={input}>
                  {offered.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                  {row.personId !== null && !offered.some((p) => p.id === row.personId) ? <option value={row.personId}>{row.name}</option> : null}
                  <option value={NEW}>Someone new</option>
                </select>
              </label>
              {row.personId === null ? (
                <label className="min-w-0 flex-1 text-xs text-[var(--color-ink-soft)]">
                  Name
                  <input name="traveler_name" value={row.name} onChange={(e) => change(i, { name: e.target.value })} placeholder="Josh" className={input} />
                </label>
              ) : (
                <input type="hidden" name="traveler_name" value="" />
              )}
              <label className="text-xs text-[var(--color-ink-soft)]">
                Age
                <select
                  name="traveler_band"
                  value={row.band}
                  onChange={(e) => {
                    const band = bandOf(e.target.value)
                    change(i, { band, driver: band === 'adult' ? row.driver : false })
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
                  name="traveler_driver"
                  value={i}
                  checked={row.driver}
                  disabled={row.band !== 'adult'}
                  onChange={(e) => change(i, { driver: e.target.checked })}
                />
                Driver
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
          )
        })}
      </div>
      <button
        type="button"
        onClick={() => setRows([...rows, { personId: null, name: '', band: 'child', driver: false }])}
        className="mt-2 text-sm text-[var(--color-accent)] underline underline-offset-4"
      >
        Add someone
      </button>
      <p className="mt-1 text-xs text-[var(--color-ink-soft)]">
        Someone new becomes one of our people, so the next trip can pick them from the list.
      </p>
    </fieldset>
  )
}
