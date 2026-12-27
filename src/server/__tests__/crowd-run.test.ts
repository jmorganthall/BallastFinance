import { beforeEach, describe, expect, it, vi } from 'vitest'
import { crowdRunWords } from '@/domain'
import { crowdRun, runCrowds } from '@/server/crowd-run'
import { politely } from '@/server/trip-fetch'

const calendar = { kept: 0, months: [], notes: [], problem: 'Thrill Data answered 403' }

describe('reading past crowds in the background', () => {
  beforeEach(() => {
    globalThis.__ballastCrowdRun = undefined
  })

  it('says the page it is on, never runs twice at once, and says what came of each', async () => {
    let finish = () => {}
    const engine = {
      fillMeasuredCrowds: vi.fn(async ({ onPage }: { onPage?: (pages: number, of: number) => void } = {}) => {
        onPage?.(12, 90)
        await new Promise<void>((resolve) => (finish = resolve))
        return { pages: 90, kept: 2643, notes: [] }
      }),
      pullAndKeepCrowds: vi.fn(async () => calendar),
    }
    const going = runCrowds(engine, { past: true, calendar: true })
    expect(crowdRunWords(crowdRun()!)).toEqual(['Reading how busy each park was over the past year: page 12 of 90.'])
    expect(await runCrowds(engine, { past: true, calendar: true })).toBeNull()
    finish()
    expect(crowdRunWords((await going)!)).toEqual(['How busy each park was over the past year: 2,643 park-days read from 90 pages.', 'Thrill Data brought nothing. Thrill Data answered 403'])
    expect(engine.fillMeasuredCrowds).toHaveBeenCalledTimes(1)
  })

  it('one that cannot be reached never keeps the other from being asked, and the next run can start', async () => {
    const engine = { fillMeasuredCrowds: async () => Promise.reject(new Error('Queue-Times answered 503')), pullAndKeepCrowds: async () => ({ ...calendar, kept: 300, problem: null }) }
    const run = await runCrowds(engine, { past: true, calendar: true })
    expect(crowdRunWords(run!)).toEqual(['Queue-Times answered 503', 'Thrill Data: 300 park-days read.'])
    const again = await runCrowds({ ...engine, fillMeasuredCrowds: async () => ({ pages: 0, kept: 0, notes: [] }) }, { past: true, calendar: false })
    expect(crowdRunWords(again!)).toEqual(['How busy each park was over the past year: already up to date.'])
  })

  it('asks each address once a run, a pause apart, and a refusal is not asked again', async () => {
    const asked: number[] = []
    const fetchOnce = politely(async () => {
      asked.push(Date.now())
      return new Response('no', { status: 403 })
    }, 40)
    const [a, b, c] = await Promise.all([fetchOnce('https://a.test/'), fetchOnce('https://a.test/'), fetchOnce('https://b.test/')])
    expect([await a.text(), await b.text(), c.status]).toEqual(['no', 'no', 403])
    expect(asked).toHaveLength(2)
    expect(asked[1]! - asked[0]!).toBeGreaterThanOrEqual(38)
  })
})
