/**
 * One way to ask the wait feed. The half-hourly poll, the five-minute poll
 * while a trip is on, and "Check now" on the in-park page can all fall in
 * the same minute; a free service is asked once, and whoever else asked
 * gets the same answer. The guard is in memory: Ballast is one process.
 */

import type { WaitCheck } from '@/domain'
import type { Engine } from '@/server/engine'

/** The feed changes every five minutes, so asking again inside one minute learns nothing. */
export const WAIT_CHECK_GAP_MS = 60_000

let last: { startedAt: number; answer: Promise<WaitCheck> } | null = null

export function checkWaits(engine: Pick<Engine, 'pollWaits'>, now: number = Date.now()): Promise<WaitCheck> {
  if (last && now - last.startedAt < WAIT_CHECK_GAP_MS) return last.answer
  const answer = engine.pollWaits().then(
    (done) => ({ ...done, failed: done.notes.length > 0 }),
    (error: unknown) => ({ inserted: 0, notes: [error instanceof Error ? error.message : String(error)], failed: true }),
  )
  last = { startedAt: now, answer }
  return answer
}
