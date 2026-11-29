/**
 * The DVC pull, run in the background (D74, proposed). A pull of a year
 * takes a few minutes (one request every 3 or 5 seconds), so "Pull now" on
 * Data collection starts it here and answers at once; the page then says a
 * pull is running, and when it finishes, what it did (`DvcPullRun`, kept by
 * the engine). Monday's schedule runs through here too, so the button and
 * the schedule never send two pulls at once for one household.
 *
 * Ballast runs as one server process, so the guard is held in memory. A
 * restart mid-pull forgets it, which is right: the pull stopped with the
 * process, and the next one skips every block already kept this week.
 */

import type { DvcPullRun } from '@/domain'
import type { Engine } from '@/server/engine'

const running = new Map<string, Date>()
const failures = new Map<string, string>()

/** When the pull now running for a household started, or null when none is. */
export function dvcPullRunningSince(householdId: string): Date | null {
  return running.get(householdId) ?? null
}

/** Why the last pull that failed outright failed, until another starts; a refusal is not this, it is kept with the run. */
export function dvcPullFailure(householdId: string): string | null {
  return failures.get(householdId) ?? null
}

/** Run a pull and wait for it. Null, asking nothing, when one is already running for the household. */
export async function runDvcPull(householdId: string, engine: Engine): Promise<DvcPullRun | null> {
  if (running.has(householdId)) return null
  running.set(householdId, new Date())
  failures.delete(householdId)
  try {
    return await engine.pullDvcAvailability()
  } catch (error) {
    failures.set(householdId, error instanceof Error ? error.message : String(error))
    throw error
  } finally {
    running.delete(householdId)
  }
}

/** Start a pull without waiting for it. False when one is already running. */
export function startDvcPull(householdId: string, engine: Engine): boolean {
  if (running.has(householdId)) return false
  void runDvcPull(householdId, engine).catch((error) => console.error('[dvc-pull] failed:', error))
  return true
}
