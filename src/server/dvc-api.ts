/**
 * The DVC availability calendar (D72, proposed): the keyholdervacations API
 * Josh's PowerShell script calls, asked for plainly.
 *
 * Unlike park-fetch.ts, this is not an address the service documents for the
 * public: it is the one a rental site's own pages use, and Josh chose it
 * (Nov 29) because it answers everything at once. So it is asked for only
 * when a person presses a test on Data collection, or by the pull
 * (`Engine.pullDvcAvailability`, Monday's schedule or "Pull now") while the
 * household has switched it on there (off until then; TRIP_FETCH=off still
 * stops it). That pull is gentle: one request at a time, 3 or 5 seconds
 * apart, a block already kept in the last six days not asked again, never
 * two runs at once, and the first refusal ends the run. Every request is asked honestly: this app's own User-Agent, JSON, and nothing
 * else. No request sets an origin or a referer, and none pretends to be the
 * rental site's front end. If the API refuses a plain request, the refusal is
 * what the page shows; Ballast does not dress the request up to get past it.
 *
 * The host is not reachable from the build sandbox, so the call is tested
 * against a fake fetch.
 */

import type { DvcApiAnswer } from '@/domain'
import { userAgent } from '@/server/trip-fetch'

export const DVC_API_SOURCE = 'dvc_availability'

/** Ask once. A network fault or a timeout is thrown with what happened; any HTTP answer, refused or not, is returned. */
export async function askDvcApi(url: string, fetchImpl: typeof fetch = fetch): Promise<DvcApiAnswer> {
  const response = await fetchImpl(url, {
    headers: { accept: 'application/json', 'user-agent': userAgent() },
    signal: AbortSignal.timeout(20_000),
  })
  const body = await response.text()
  return { status: response.status, ok: response.ok, contentType: response.headers.get('content-type'), body, url: response.url || url }
}
