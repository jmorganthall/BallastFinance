/**
 * The drive from home, on Find (PRD D42, D55): until it has been looked
 * up every travel day counts as a full one, so Find asks for it here.
 * A drive just looked up is shown before it is kept. Server-rendered.
 */

import { checkHomeDriveAction, useHomeDriveAction } from '@/server/actions'
import { hoursWords, type DriveEstimate } from '@/domain'

const smallButton = 'rounded-lg border border-[var(--color-line)] px-3 py-2 text-sm font-medium'
const input = 'mt-1 w-full rounded-lg border border-[var(--color-line)] bg-[var(--color-surface)] px-3 py-2 text-base text-[var(--color-ink)]'

export function DriveNotice({
  drive,
  lookedUp,
}: {
  drive: DriveEstimate | null
  /** A drive just looked up, shown before it is kept. */
  lookedUp: { miles: number; minutes: number } | null
}) {
  if (lookedUp) {
    return (
      <div id="explore" className="mt-4 rounded-xl bg-[var(--color-accent-soft)] p-3 text-sm">
        <p>
          The route says {lookedUp.miles} miles, {hoursWords(lookedUp.minutes)} one way. Keep it? Every trip from home uses it.
        </p>
        <form action={useHomeDriveAction} className="mt-2">
          <input type="hidden" name="miles" value={lookedUp.miles} />
          <input type="hidden" name="minutes" value={lookedUp.minutes} />
          <button type="submit" className={smallButton}>
            Keep this drive
          </button>
        </form>
      </div>
    )
  }
  if (drive) return null
  return (
    <div id="explore" className="mt-4 rounded-xl border border-[var(--color-line)] p-3 text-sm">
      <p>The drive has not been looked up, so every travel day is a full one and fuel is left out. Look it up, or type it.</p>
      <div className="mt-2 flex flex-wrap items-end gap-2">
        <form action={checkHomeDriveAction}>
          <button type="submit" className={smallButton}>
            Look up the drive
          </button>
        </form>
        <form action={useHomeDriveAction} className="flex flex-wrap items-end gap-2">
          <label className="block text-xs text-[var(--color-ink-soft)]">
            Miles
            <input name="miles" inputMode="numeric" placeholder="480" className={input.replace('w-full', 'block w-24')} />
          </label>
          <label className="block text-xs text-[var(--color-ink-soft)]">
            Hours
            <input name="hours" inputMode="decimal" placeholder="7.5" className={input.replace('w-full', 'block w-24')} />
          </label>
          <button type="submit" className={smallButton}>
            Save
          </button>
        </form>
      </div>
    </div>
  )
}
