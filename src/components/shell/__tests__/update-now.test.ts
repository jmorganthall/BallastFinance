import { describe, expect, it } from 'vitest'
import { askWhichBuild, isAnotherBuild, outcomeOfCallError, waitingWords } from '../update-now-logic'

describe('the Update now button', () => {
  it('reads a call cut off by the network as started, because the update stops this container', () => {
    expect(outcomeOfCallError(new TypeError('Failed to fetch'))).toBe('started')
    expect(outcomeOfCallError(new TypeError('Load failed'))).toBe('started')
  })

  it('reads an error the server answered with as failed, never as an update under way', () => {
    // Next.js rethrows a server-side failure with a digest: the server was alive and said no.
    expect(outcomeOfCallError(Object.assign(new Error('An error occurred in the Server Components render.'), { digest: '123' }))).toBe('failed')
    expect(outcomeOfCallError(Object.assign(new TypeError('x'), { digest: '123' }))).toBe('failed')
    expect(outcomeOfCallError(new Error('something else'))).toBe('failed')
  })

  it('reloads only once a different build answers', () => {
    expect(isAnotherBuild('aaa', 'bbb')).toBe(true)
    expect(isAnotherBuild('aaa', 'aaa')).toBe(false)
    expect(isAnotherBuild('aaa', null)).toBe(false)
    expect(isAnotherBuild('aaa', '')).toBe(false)
    expect(isAnotherBuild(null, 'bbb')).toBe(true)
  })

  it('reads a server that does not answer, or answers with an error, as no build', async () => {
    expect(await askWhichBuild(async () => Response.json({ revision: 'bbb' }))).toBe('bbb')
    expect(await askWhichBuild(async () => Response.json({ revision: null }))).toBe('')
    expect(await askWhichBuild(async () => new Response('', { status: 502 }))).toBeNull()
    expect(await askWhichBuild(async () => Promise.reject(new TypeError('Failed to fetch')))).toBeNull()
  })

  it('gives every ask a time limit, so an address that never answers cannot hold up the next one', async () => {
    let signal: AbortSignal | null | undefined
    await askWhichBuild(async (_url, init) => {
      signal = init?.signal
      return Response.json({ revision: null })
    })
    expect(signal).toBeInstanceOf(AbortSignal)
  })

  it('says it is downloading while the old build answers, and restarting once nothing does', () => {
    expect(waitingWords(true)).toMatch(/keeps working/)
    expect(waitingWords(false)).toMatch(/^Restarting/)
  })
})
