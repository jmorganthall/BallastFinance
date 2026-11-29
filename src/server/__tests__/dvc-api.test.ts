/**
 * The DVC availability call (D72, proposed) against a fake fetch: it asks
 * with Ballast's own User-Agent and JSON, sets no origin or referer, and
 * hands back a refusal as an answer rather than retrying in disguise. The
 * host is not reachable from the sandbox; nothing here is a live call.
 */

import { describe, expect, it } from 'vitest'
import { askDvcApi } from '../dvc-api'

interface Seen {
  url: string
  headers: Record<string, string>
}

const answering = (body: string, status: number, seen: Seen[]) =>
  (async (url: string, init: RequestInit) => {
    seen.push({ url, headers: (init.headers ?? {}) as Record<string, string> })
    return new Response(body, { status, headers: { 'content-type': 'application/json' } })
  }) as unknown as typeof fetch

describe('asking the DVC API', () => {
  it('asks plainly: its own name, JSON, no origin, no referer', async () => {
    const seen: Seen[] = []
    const answer = await askDvcApi('https://api.keyholdervacations.com/v2/dvc/availability/calendar?startDate=2027-06-01&endDate=2027-06-08', answering('{"data":{}}', 200, seen))
    expect(seen).toHaveLength(1)
    const names = Object.keys(seen[0]!.headers).map((k) => k.toLowerCase())
    expect(names.sort()).toEqual(['accept', 'user-agent'])
    expect(seen[0]!.headers['user-agent']).toMatch(/^BallastFinance\//)
    expect(answer).toMatchObject({ status: 200, ok: true, body: '{"data":{}}' })
  })

  it('hands back a refusal once, as it came', async () => {
    const seen: Seen[] = []
    const answer = await askDvcApi('https://api.keyholdervacations.com/v2/dvc/availability/calendar?startDate=2027-06-01&endDate=2027-06-08', answering('{"error":"forbidden"}', 403, seen))
    expect(seen).toHaveLength(1)
    expect(answer).toMatchObject({ status: 403, ok: false })
  })
})
