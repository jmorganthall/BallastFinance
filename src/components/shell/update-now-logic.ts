/**
 * The decisions the Update now button and an open tab make, kept apart from
 * React so they can be tested on their own.
 */

/**
 * A successful update stops this container while the action is still
 * answering, so the browser's call can fail with a network error -- a
 * `TypeError` from fetch -- which means "it is happening": wait for the new
 * build. An error the server answered with (Next.js rethrows it with a
 * `digest`), or anything else, means the server was alive and the press
 * failed before Watchtower was asked: say so, never "updating".
 */
export function outcomeOfCallError(error: unknown): 'started' | 'failed' {
  const answered = typeof error === 'object' && error !== null && 'digest' in error
  return error instanceof TypeError && !answered ? 'started' : 'failed'
}

/** A build other than the one this page came from is answering (`polled` as askWhichBuild gives it). */
export function isAnotherBuild(fromRevision: string | null, polled: string | null): boolean {
  return Boolean(polled) && polled !== fromRevision
}

/**
 * The revision of the build answering now: null when nothing answers, empty
 * when it does not know its own (a local build). Each ask gives up after
 * two seconds: while the container is replaced an address on the LAN may
 * accept nothing and refuse nothing, and a browser left to itself waits far
 * longer than the update takes.
 */
export async function askWhichBuild(fetchImpl: typeof fetch = fetch): Promise<string | null> {
  try {
    const response = await fetchImpl('/api/version', {
      cache: 'no-store',
      signal: AbortSignal.timeout(ASK_TIMEOUT_MS),
    })
    if (!response.ok) return null
    const body: unknown = await response.json()
    if (typeof body !== 'object' || body === null || !('revision' in body)) return null
    return typeof body.revision === 'string' ? body.revision : ''
  } catch {
    return null
  }
}

const ASK_TIMEOUT_MS = 2_000
export const POLL_EVERY_MS = 1_000
/** A pull and recreate takes seconds; after this the page stops waiting and says so. */
export const GIVE_UP_AFTER_MS = 4 * 60 * 1000
/**
 * Watchtower answers after it has done its work, and doing it stops this
 * container. An answer that got here means it most likely changed nothing.
 */
export const GIVE_UP_AFTER_ANSWER_MS = 45 * 1000

/** What the page says while it waits. `answering`: the last ask got an answer from the old build. */
export function waitingWords(answering: boolean): string {
  return answering
    ? 'Getting the new version. Ballast keeps working while it downloads.'
    : 'Restarting with the new version. This page reloads by itself.'
}
