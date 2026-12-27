/**
 * The controls beside a day, as icons, the same in the trip's list and on the
 * day itself: undo clears the day back to unselected, the lock holds it. A
 * locked day shows a closed lock and nothing to undo; tapping the lock opens it.
 */

import { StayForm } from '@/components/stay-put'
import { dayParksWords, type OnMyOwnDay, type ParkDayComparison, type ParkSwap } from '@/domain'
import { holdDayAction, swapParksAction } from '@/server/actions'
import { smallButton } from '../../shared'
import { dayName } from './day-name'

const PATHS = {
  undo: 'M9 14 4 9l5-5M4 9h10.5a5.5 5.5 0 0 1 0 11H11',
  lock: 'M6 11h12a1 1 0 0 1 1 1v8a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1v-8a1 1 0 0 1 1-1ZM8 11V7.5a4 4 0 0 1 8 0V11',
  unlock: 'M6 11h12a1 1 0 0 1 1 1v8a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1v-8a1 1 0 0 1 1-1ZM8 11V7.5a4 4 0 0 1 7.7-1.5',
  swap: 'M4 8h15l-4-4M20 16H5l4 4',
  check: 'm5 12.5 4.5 4.5L19 7.5',
  remove: 'M6 6l12 12M18 6 6 18',
  consider: 'M12 3a9 9 0 1 1 0 18 9 9 0 0 1 0-18ZM12 7.5v5.5M12 16.5v.01',
} as const

export function Icon({ name, className = 'h-5 w-5' }: { name: keyof typeof PATHS; className?: string }) {
  return (
    <svg aria-hidden="true" viewBox="0 0 24 24" className={`shrink-0 ${className}`} fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d={PATHS[name]} />
    </svg>
  )
}

/** Beside a day of the list: a green check where the pick is what Ballast would do, amber where it is worth another look. */
export function DaySign({ day }: { day: OnMyOwnDay }) {
  if (day.sign === null) return null
  const same = day.sign === 'same'
  const words = same ? `You picked the same: ${day.yours}` : 'Not what I picked. Worth another look'
  return (
    <span role="img" aria-label={words} title={words} className={same ? 'text-[var(--color-ahead)]' : 'text-[var(--color-caution)]'}>
      <Icon name={same ? 'check' : 'consider'} className="h-6 w-6" />
    </span>
  )
}

const square = 'inline-flex h-11 w-11 items-center justify-center rounded-lg border'
const closed = 'border-[var(--color-accent)] bg-[var(--color-accent)] text-[var(--color-card)]'
const open = 'border-[var(--color-line)] text-[var(--color-ink-soft)]'

export function DayControls({ tripId, day, held, editable }: { tripId: string; day: Pick<OnMyOwnDay, 'dayId' | 'date'>; held: ParkDayComparison['held']; editable: boolean }) {
  const name = dayName(day.date)
  if (held === 'lightning_lane' || (held && !editable)) {
    const why = held === 'lightning_lane' ? `${name} is held by its Lightning Lane` : `${name} is locked in`
    return (
      <span role="img" aria-label={why} title={why} className={`${square} ${closed}`}>
        <Icon name="lock" />
      </span>
    )
  }
  if (!editable) return null
  const button = (what: 'undo' | 'lock' | 'unlock', icon: keyof typeof PATHS, label: string, look: string) => (
    <button type="submit" name="what" value={what} aria-label={label} title={label} className={`${square} ${look}`}>
      <Icon name={icon} />
    </button>
  )
  return (
    <StayForm action={holdDayAction} className="flex shrink-0 gap-2">
      <input type="hidden" name="trip_id" value={tripId} />
      <input type="hidden" name="day_id" value={day.dayId} />
      {held ? (
        button('unlock', 'lock', `${name} is locked in. Unlock it`, closed)
      ) : (
        <>
          {button('undo', 'undo', `Undo ${name}, back to not picked`, open)}
          {button('lock', 'unlock', `Lock in ${name}`, open)}
        </>
      )}
    </StayForm>
  )
}

/** Two picked days better the other way round, with one tap to do it. */
export function SwapLine({ tripId, swap, editable }: { tripId: string; swap: ParkSwap; editable: boolean }) {
  const [a, b] = swap.days
  return (
    <StayForm action={swapParksAction} className="flex items-start gap-3 text-sm">
      <input type="hidden" name="trip_id" value={tripId} />
      {swap.days.map((d) => (
        <input key={d.dayId} type="hidden" name="swap" value={`${d.dayId}:${d.now.join(',')}`} />
      ))}
      <div className="min-w-0 flex-1">
        <p className="font-medium">
          {swap.worth ? 'Swap' : 'Worth a look: swap'} {dayName(a.date)} and {dayName(b.date)}
        </p>
        <ul>
          {swap.days.map((d) => (
            <li key={d.dayId}>
              <span className="text-[var(--color-ink-soft)]">{dayName(d.date)}</span> {dayParksWords(d.then)}
            </li>
          ))}
        </ul>
        <p className="mt-1 text-xs text-[var(--color-ink-soft)]">{swap.why}</p>
      </div>
      {editable ? (
        <button type="submit" aria-label={`Swap ${dayName(a.date)} and ${dayName(b.date)}`} className={`${smallButton} inline-flex min-h-11 items-center gap-2`}>
          <Icon name="swap" /> Swap
        </button>
      ) : null}
    </StayForm>
  )
}
