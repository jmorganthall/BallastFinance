import { describe, expect, it, vi } from 'vitest'
import { buildChangesSince } from '../build-changes'

const env = { BALLAST_BUILD_SHA: 'bbbbbbb2' }
const answer = { commits: [{ sha: 'bbbbbbb2', commit: { message: 'Faster (#2)' } }] }

describe('reading what changed from GitHub', () => {
  it('compares the two builds, and asks once for the same pair', async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () => Response.json(answer))
    const first = await buildChangesSince('aaaaaaa1', { env, fetchImpl })
    expect(first).toEqual([{ title: 'Faster', pullRequest: 2, sha: 'bbbbbbb2' }])
    await buildChangesSince('aaaaaaa1', { env, fetchImpl })
    expect(fetchImpl).toHaveBeenCalledTimes(1)
    expect(String(fetchImpl.mock.calls[0]?.[0])).toMatch(/\/compare\/aaaaaaa1\.\.\.bbbbbbb2$/)
  })

  it('asks nothing with the update check off, or for something that is not a build', async () => {
    const fetchImpl = vi.fn<typeof fetch>()
    expect(await buildChangesSince('aaaaaaa3', { env: { ...env, BALLAST_UPDATE_CHECK: 'off' }, fetchImpl })).toBeNull()
    expect(await buildChangesSince('../../users', { env, fetchImpl })).toBeNull()
    expect(fetchImpl).not.toHaveBeenCalled()
  })

  it('says it cannot tell when GitHub refuses, or answers something else', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    expect(await buildChangesSince('aaaaaaa4', { env, fetchImpl: async () => new Response('', { status: 403 }) })).toBeNull()
    expect(await buildChangesSince('aaaaaaa4', { env, fetchImpl: async () => Response.json({}) })).toBeNull()
  })
})
