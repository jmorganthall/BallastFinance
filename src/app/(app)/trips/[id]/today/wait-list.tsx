'use client'

/**
 * The posted waits, judged by the clock while the page stays open. A phone
 * in a pocket keeps an hour-old page on screen, and signal in the parks is
 * poor, so the age of each wait is worked out again here every half minute
 * from the same domain rules (waitBoard): a wait that goes old while nobody
 * reloads stops being shown as current. The page also reads itself again
 * every minute, and at once when the phone is picked up.
 *
 * The clock is the server's, moved on by the time since the page arrived,
 * so a phone set wrong does not change a wait's age.
 */

import { useRouter } from 'next/navigation'
import { useEffect, useState } from 'react'
import { waitBoard, type LatestWait, type RideWait } from '@/domain'

const TICK_MS = 30_000
const READ_AGAIN_MS = 60_000

/**
 * Read the page again, but only once the server has answered something small.
 * Next.js turns a refresh that cannot reach the server into a full page load,
 * and with no signal that swaps this page for the browser's error screen.
 */
async function readAgain(router: ReturnType<typeof useRouter>): Promise<void> {
  try {
    const answer = await fetch('/api/version', { cache: 'no-store', signal: AbortSignal.timeout(10_000) })
    if (answer.ok && document.visibilityState === 'visible') router.refresh()
  } catch {
    // No signal: what is here stays, and its ages go on counting.
  }
}

function Rides({ rides }: { rides: RideWait[] }) {
  return (
    <ul className="divide-y divide-[var(--color-line)]">
      {rides.map((r) => (
        <li key={r.rideId} className="flex items-baseline justify-between gap-4 py-2.5">
          <span className="min-w-0">
            <span className="block text-base">{r.rideName}</span>
            {r.posted ? <span className="block text-xs text-[var(--color-ink-soft)]">posted {r.posted}</span> : null}
          </span>
          <span className={`shrink-0 tabular-nums ${r.age === 'current' ? 'text-lg font-semibold' : 'text-sm text-[var(--color-ink-soft)]'}`}>{r.words}</span>
        </li>
      ))}
    </ul>
  )
}

const groupTitle = 'mt-5 text-sm font-semibold text-[var(--color-caution)]'

export function WaitList({ waits, timezone, loadedAt }: { waits: LatestWait[]; timezone: string; loadedAt: number }) {
  const router = useRouter()
  const [now, setNow] = useState(loadedAt)

  useEffect(() => {
    const arrived = Date.now()
    const tick = () => setNow(loadedAt + Math.max(0, Date.now() - arrived))
    tick()
    const timer = setInterval(tick, TICK_MS)
    const pickedUp = () => {
      if (document.visibilityState !== 'visible') return
      tick()
      void readAgain(router)
    }
    document.addEventListener('visibilitychange', pickedUp)
    return () => {
      clearInterval(timer)
      document.removeEventListener('visibilitychange', pickedUp)
    }
  }, [loadedAt, router])

  useEffect(() => {
    const timer = setInterval(() => {
      if (document.visibilityState === 'visible') void readAgain(router)
    }, READ_AGAIN_MS)
    return () => clearInterval(timer)
  }, [router])

  const board = waitBoard(waits, new Date(now), timezone)
  return (
    <>
      {board.notice ? <p className="rounded-xl bg-[var(--color-caution-soft)] p-3 text-sm text-[var(--color-caution)]">{board.notice}</p> : null}
      {board.current.length > 0 ? <Rides rides={board.current} /> : null}
      {board.old.length > 0 ? (
        <>
          <h3 className={groupTitle}>Old: posted earlier today</h3>
          <Rides rides={board.old} />
        </>
      ) : null}
      {board.missing.length > 0 ? (
        <>
          <h3 className={groupTitle}>Nothing posted today</h3>
          <Rides rides={board.missing} />
        </>
      ) : null}
    </>
  )
}
