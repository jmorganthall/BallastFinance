/**
 * "What changed" after an update: the merged changes between the build a
 * browser last saw and the one running, from GitHub's public comparison of
 * the two commits. Asked only when a person presses it, no key, and never
 * when the update check is off (BALLAST_UPDATE_CHECK), because that box may
 * have no way out to the internet.
 */

import { changesOf, comparisonSchema, type BuildChange } from '@/domain/build-changes'
import { runningBuild } from './version'

const REPO = 'jmorganthall/BallastFinance'
const TIMEOUT_MS = 8_000
const REVISION = /^[0-9a-f]{7,64}$/i

const cache = new Map<string, BuildChange[]>()

/** The changes since that build, or null when they cannot be read. Never throws. */
export async function buildChangesSince(
  since: string,
  options: { env?: Record<string, string | undefined>; fetchImpl?: typeof fetch } = {},
): Promise<BuildChange[] | null> {
  const env = options.env ?? process.env
  const running = runningBuild(env).revision
  if (env.BALLAST_UPDATE_CHECK === 'off' || env.BALLAST_UPDATE_CHECK === '0') return null
  if (!running || !REVISION.test(running) || !REVISION.test(since)) return null
  const known = cache.get(`${since}...${running}`)
  if (known) return known
  try {
    const response = await (options.fetchImpl ?? fetch)(
      `https://api.github.com/repos/${REPO}/compare/${since}...${running}`,
      {
        headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'Ballast-update-check' },
        cache: 'no-store',
        signal: AbortSignal.timeout(TIMEOUT_MS),
      },
    )
    if (!response.ok) return null
    const changes = changesOf(comparisonSchema.parse(await response.json()))
    if (cache.size > 20) cache.clear()
    cache.set(`${since}...${running}`, changes)
    return changes
  } catch (error) {
    console.warn('[version] could not read what changed:', error instanceof Error ? error.message : error)
    return null
  }
}
