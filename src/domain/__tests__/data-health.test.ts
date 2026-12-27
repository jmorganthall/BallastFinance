import { describe, expect, it } from 'vitest'
import { crowdReadProblem, dataHeadline, nextTry, sourceHealth, type SourceFacts, type SourceState } from '../data-health'

const TODAY = '2026-12-27'
const facts = (over: Partial<SourceFacts> = {}): SourceFacts => ({ on: true, arrivedOn: TODAY, tried: null, everyDays: 1, ...over })
const state = (over: Partial<SourceFacts>) => sourceHealth(facts(over), TODAY).state

describe('how a source is doing', () => {
  it('is current within its own clock and a day of grace, then late', () => {
    expect(state({})).toBe('current')
    expect(state({ arrivedOn: '2026-12-25' })).toBe('current')
    expect(state({ arrivedOn: '2026-12-24' })).toBe('late')
    expect(state({ arrivedOn: '2026-12-20', everyDays: 7 })).toBe('current')
    expect(state({ arrivedOn: '2026-10-31', everyDays: 7 })).toBe('late')
  })

  it('has failed when its newest try brought nothing, and not when only part of it was missing', () => {
    expect(sourceHealth(facts({ arrivedOn: '2026-10-31', tried: { on: '2026-12-27', problem: 'It answered 403', goodOn: null } }), TODAY)).toEqual({ state: 'failed', goodOn: '2026-10-31', problem: 'It answered 403', triedOn: '2026-12-27' })
    expect(state({ tried: { on: TODAY, problem: 'One park was missing', goodOn: TODAY } })).toBe('current')
  })

  it('is current when it answered with nothing new, however old what it brought is', () => {
    expect(state({ arrivedOn: '2026-10-01', everyDays: 7, tried: { on: TODAY, problem: null, goodOn: TODAY } })).toBe('current')
  })

  it('says off and nothing yet apart', () => {
    expect(state({ on: false, arrivedOn: null })).toBe('off')
    expect(state({ arrivedOn: null })).toBe('missing')
  })

  it('a failed try remembers the last day that worked', () => {
    const good = nextTry(null, '2026-12-20', true, null)
    expect(nextTry(good, TODAY, false, 'no')).toEqual({ on: TODAY, problem: 'no', goodOn: '2026-12-20' })
  })

  it('the headline counts only what is switched on', () => {
    const row = (key: 'weather' | 'forecast' | 'points' | 'calendar', state: SourceState) => ({ key, health: { state, goodOn: null, problem: null, triedOn: null } })
    expect(dataHeadline([row('weather', 'current'), row('points', 'off')])).toMatchObject({ ok: true, title: 'Everything is up to date' })
    const some = dataHeadline([row('weather', 'current'), row('forecast', 'failed')])
    expect(some).toMatchObject({ ok: false, title: '1 of 2 sources are up to date' })
    expect(some.detail).toContain('Crowds for the next 30 days (not answering)')
    // A backup changes no figure, so it is no alarm.
    expect(dataHeadline([row('weather', 'current'), row('calendar', 'failed')]).ok).toBe(true)
  })
})

describe('a crowd read that looks broken', () => {
  const days = (n: number, level: (i: number) => number) => Array.from({ length: n }, (_, i) => ({ date: `2027-01-${String(i + 1).padStart(2, '0')}`, park: 'epcot' as const, level: level(i) }))

  it('is one level for every day where the kept days differ', () => {
    expect(crowdReadProblem(days(20, () => 1), days(20, (i) => (i % 4) + 1))).toMatch(/not trusted/)
  })

  it('is not a flat read with nothing varied to compare, a short one, or an ordinary one', () => {
    expect(crowdReadProblem(days(20, () => 1), [])).toBeNull()
    expect(crowdReadProblem(days(20, () => 3), days(20, () => 4))).toBeNull()
    expect(crowdReadProblem(days(5, () => 1), days(20, (i) => (i % 4) + 1))).toBeNull()
    expect(crowdReadProblem(days(20, (i) => (i % 2) + 1), days(20, (i) => (i % 4) + 1))).toBeNull()
  })
})
