import { beforeEach, describe, expect, it, vi } from 'vitest'

describe('asking the wait feed', () => {
  beforeEach(() => vi.resetModules())
  const fresh = async () => (await import('@/server/wait-check')).checkWaits

  it('asks once a minute however many ask, and everyone gets the same answer', async () => {
    const checkWaits = await fresh()
    const pollWaits = vi.fn(async () => ({ inserted: 3, notes: [] }))
    const [a, b] = await Promise.all([checkWaits({ pollWaits }, 0), checkWaits({ pollWaits }, 59_999)])
    expect(pollWaits).toHaveBeenCalledTimes(1)
    expect(a).toEqual({ inserted: 3, notes: [], failed: false })
    expect(b).toEqual(a)
    await checkWaits({ pollWaits }, 60_000)
    expect(pollWaits).toHaveBeenCalledTimes(2)
  })

  it('says a feed that could not be reached failed, rather than throwing', async () => {
    const checkWaits = await fresh()
    expect(await checkWaits({ pollWaits: async () => Promise.reject(new Error('The wait service answered 503')) }, 0)).toEqual({ inserted: 0, notes: ['The wait service answered 503'], failed: true })
  })
})
