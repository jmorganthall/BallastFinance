'use client'

/**
 * The lock-in form. Its boxes are held here so a refusal ("those two hotels
 * share a night") never costs a person what they typed. The rules are the
 * engine's; this only collects.
 */

import { useActionState, useState } from 'react'
import { Problem } from '@/components/ui'
import { nextStay, type TripStayInput } from '@/domain'
import { lockInTripAction, type FormState } from '@/server/actions'
import { input, primaryButton, smallButton } from '../../shared'

const START: FormState = { problems: [] }

export function LockForm({
  tripId,
  startDate,
  endDate,
  datesFixed,
  stays,
  hotels,
  locked,
}: {
  tripId: string
  startDate: string
  endDate: string
  datesFixed: boolean
  stays: TripStayInput[]
  hotels: string[]
  locked: boolean
}) {
  const [state, action, pending] = useActionState(lockInTripAction, START)
  const [dates, setDates] = useState({ start: startDate, end: endDate })
  const [rows, setRows] = useState<TripStayInput[]>(stays.length > 0 ? stays : [{ name: '', checkIn: startDate, checkOut: '' }])
  const change = (i: number, patch: Partial<TripStayInput>) => setRows(rows.map((r, j) => (j === i ? { ...r, ...patch } : r)))

  return (
    <form action={action} className="space-y-4">
      {state.problems.map((p) => (
        <Problem key={p.message}>{p.message}</Problem>
      ))}
      <input type="hidden" name="trip_id" value={tripId} />
      <div className="grid grid-cols-2 gap-4">
        <label className="block text-sm font-medium">
          First day
          <input name="start_date" type="date" required readOnly={datesFixed} value={dates.start} onChange={(e) => setDates({ ...dates, start: e.target.value })} className={input} />
        </label>
        <label className="block text-sm font-medium">
          Last day
          <input name="end_date" type="date" required readOnly={datesFixed} value={dates.end} onChange={(e) => setDates({ ...dates, end: e.target.value })} className={input} />
        </label>
      </div>
      {datesFixed ? <p className="text-xs text-[var(--color-ink-soft)]">This trip is in Plans, so its dates stay as they are.</p> : null}

      <fieldset className="space-y-4">
        <legend className="text-sm font-medium">Where you sleep</legend>
        <datalist id="known-hotels">
          {hotels.map((h) => (
            <option key={h} value={h} />
          ))}
        </datalist>
        {rows.map((row, i) => (
          <div key={i} className="rounded-xl border border-[var(--color-line)] p-3">
            <label className="block text-sm">
              Hotel {rows.length > 1 ? i + 1 : ''}
              <input name="stay_name" list="known-hotels" value={row.name} onChange={(e) => change(i, { name: e.target.value })} placeholder="Start typing, or any name" className={input} />
            </label>
            <div className="mt-2 grid grid-cols-2 gap-4">
              <label className="block text-sm">
                Check in
                <input name="stay_in" type="date" value={row.checkIn} onChange={(e) => change(i, { checkIn: e.target.value })} className={input} />
              </label>
              <label className="block text-sm">
                Check out
                <input name="stay_out" type="date" value={row.checkOut} onChange={(e) => change(i, { checkOut: e.target.value })} className={input} />
              </label>
            </div>
            <button type="button" onClick={() => setRows(rows.filter((_, j) => j !== i))} className="mt-2 min-h-11 text-sm text-[var(--color-behind)] underline underline-offset-4">
              Take this hotel off
            </button>
          </div>
        ))}
        <button type="button" onClick={() => setRows([...rows, nextStay(rows, dates.start)])} className={`${smallButton} min-h-11`}>
          Add another hotel
        </button>
      </fieldset>

      <button type="submit" disabled={pending} className={`${primaryButton} min-h-11`}>
        {pending ? 'Saving…' : locked ? 'Save what we decided' : "This is what we're doing"}
      </button>
      <p className="text-xs text-[var(--color-ink-soft)]">Nothing is booked or paid by this. You can change it later.</p>
    </form>
  )
}
