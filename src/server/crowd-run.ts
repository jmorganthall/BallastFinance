/**
 * Reading how busy the parks were, and Thrill Data's calendar, in the
 * background. The first read is about ninety pages at one a second, so
 * nobody waits for it: it starts by itself once a new version is up (what is
 * already read is skipped), "Read them now" on Data collection starts it on
 * demand, and the nightly and Sunday jobs run through here too, so the same
 * site is never asked by two of them at once.
 *
 * Crowd levels belong to no household, so there is one run, kept in memory. A
 * restart forgets it, which is right: each park is stored as it is read, and
 * the next start carries on from there. It hangs off globalThis because the
 * scheduler and the pages are bundled apart and would each hold their own.
 */

import type { CrowdRun } from '@/domain'
import type { Engine } from '@/server/engine'

declare global {
  // eslint-disable-next-line no-var
  var __ballastCrowdRun: CrowdRun | undefined
}

/** The run going on now, or the last one since Ballast started; null when there was none. */
export function crowdRun(): CrowdRun | null {
  return globalThis.__ballastCrowdRun ?? null
}

/** Which of the two to read: every park's past year, Thrill Data's year ahead. */
type Wanted = Record<'past' | 'calendar', boolean>

/** Read and wait for it. Null, asking nothing, when a run is already going. */
export async function runCrowds(engine: Pick<Engine, 'fillMeasuredCrowds' | 'pullAndKeepCrowds'>, wanted: Wanted): Promise<CrowdRun | null> {
  if (crowdRun()?.finishedAt === null) return null
  const run: CrowdRun = { startedAt: new Date(), finishedAt: null, doing: null, past: null, calendar: null }
  globalThis.__ballastCrowdRun = run
  const why = (error: unknown) => (error instanceof Error ? error.message : String(error))
  try {
    if (wanted.past) {
      run.doing = 'past'
      run.past = { pages: 0, of: 0, kept: 0, notes: [] }
      try {
        run.past = { ...run.past, ...(await engine.fillMeasuredCrowds({ onPage: (pages, of) => (run.past = { pages, of, kept: 0, notes: [] }) })) }
      } catch (error) {
        run.past = { ...run.past, notes: [why(error)] }
      }
    }
    if (wanted.calendar) {
      run.doing = 'calendar'
      try {
        const done = await engine.pullAndKeepCrowds()
        run.calendar = { kept: done.kept, problem: done.problem }
      } catch (error) {
        run.calendar = { kept: 0, problem: why(error) }
      }
    }
  } finally {
    run.doing = null
    run.finishedAt = new Date()
  }
  for (const line of run.past?.notes ?? []) console.error(`[crowds] ${line}`)
  if (run.past) console.log(`[crowds] read ${run.past.pages} pages of past crowds, ${run.past.kept} park-days`)
  if (run.calendar?.problem) console.error(`[crowds] Thrill Data: ${run.calendar.problem}`)
  if (run.calendar) console.log(`[crowds] kept ${run.calendar.kept} park-days from the crowd calendar`)
  return run
}
