import { describe, expect, it } from 'vitest'
import { buildReplaced, changesOf } from '../build-changes'

describe('what an update brought', () => {
  it('lists each merged change by its title, newest first, with its pull request', () => {
    const commit = (sha: string, message: string) => ({ sha, commit: { message } })
    expect(changesOf({ commits: [commit('a1', 'Fix the bar (#12)\n\nLong story'), commit('b2', 'Typo')] })).toEqual([
      { title: 'Typo', pullRequest: null, sha: 'b2' },
      { title: 'Fix the bar', pullRequest: 12, sha: 'a1' },
    ])
  })

  it('names the build this browser was on, and nothing when it has not changed', () => {
    expect(buildReplaced({ running: 'bbb', lastSeen: 'aaa', updatedFrom: null })).toBe('aaa')
    expect(buildReplaced({ running: 'bbb', lastSeen: 'bbb', updatedFrom: 'aaa' })).toBeNull()
  })

  it('goes by the update just recorded in a browser that never noted a build', () => {
    expect(buildReplaced({ running: 'bbb', lastSeen: null, updatedFrom: 'aaa' })).toBe('aaa')
    expect(buildReplaced({ running: 'bbb', lastSeen: null, updatedFrom: null })).toBeNull()
  })
})
