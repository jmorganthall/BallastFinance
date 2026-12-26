import { describe, expect, it } from 'vitest'
import {
  apportion,
  checkSplit,
  DEFAULT_ALLOCATION_RULES,
  isUsualSplit,
  funMoneyReleaseFrom,
  planAllocation,
  putBackInSplit,
  removeFromSplit,
  typedSplit,
  validateRules,
} from '../allocation'

const TODAY = '2026-09-19'

describe('apportionment', () => {
  it('always sums to exactly the total -- never more, never less', () => {
    for (const total of [215000, 1, 7, 99, 100003, 333333]) {
      const parts = apportion(total, [50, 25, 15, 10])
      expect(parts.reduce((s, p) => s + p, 0), `total ${total}`).toBe(total)
    }
  })

  it('never hands out more than was put in, unlike rounding each share up', () => {
    // $100.03 at 50/25/15/10: rounding each up would distribute $100.06.
    const parts = apportion(10003, [50, 25, 15, 10])
    expect(parts.reduce((s, p) => s + p, 0)).toBe(10003)
  })

  it('gives the odd cents to the largest fractional share', () => {
    // 100 cents across three equal ways: 34/33/33, not 33/33/33 losing a cent.
    const parts = apportion(100, [1, 1, 1])
    expect(parts.reduce((s, p) => s + p, 0)).toBe(100)
    expect(parts.filter((p) => p === 34)).toHaveLength(1)
  })

  it('is stable: ties go to the earlier rule, not to sort order', () => {
    expect(apportion(100, [1, 1, 1])).toEqual([34, 33, 33])
    expect(apportion(10, [1, 1, 1, 1])).toEqual([3, 3, 2, 2])
  })

  it('handles zero', () => {
    expect(apportion(0, [50, 50])).toEqual([0, 0])
  })

  it('refuses weights that cannot divide anything', () => {
    expect(() => apportion(100, [0, 0])).toThrow(/more than zero/)
  })
})

describe('allocation rules', () => {
  it('accepts the household default', () => {
    expect(() => validateRules(DEFAULT_ALLOCATION_RULES)).not.toThrow()
    expect(DEFAULT_ALLOCATION_RULES.reduce((s, r) => s + r.percent, 0)).toBe(100)
  })

  it('refuses a set that does not add to 100', () => {
    expect(() =>
      validateRules([
        { destination: 'debt', percent: 60, label: 'x' },
        { destination: 'lifestyle', percent: 30, label: 'y' },
      ]),
    ).toThrow(/not 100%/)
  })

  it('refuses a negative share', () => {
    expect(() =>
      validateRules([
        { destination: 'debt', percent: 110, label: 'x' },
        { destination: 'lifestyle', percent: -10, label: 'y' },
      ]),
    ).toThrow(/cannot be negative/)
  })
})

describe('the PRD §6 worked example', () => {
  // "$2,500 lowest unclaimed cash - $350 buffer = $2,150"
  const plan = planAllocation({ floorCents: 250000, bufferCents: 35000, today: TODAY })

  it('takes the buffer off the top', () => {
    expect(plan.netCents).toBe(215000)
  })

  it('splits by the standing rules', () => {
    const byDestination = Object.fromEntries(plan.shares.map((s) => [s.destination, s.amountCents]))
    expect(byDestination.debt).toBe(107500) // 50%
    expect(byDestination.lifestyle).toBe(53750) // 25%
    expect(byDestination.long_term_savings).toBe(32250) // 15%
    expect(byDestination.emergency).toBe(21500) // 10%
  })

  it('distributes every cent of the net and no more', () => {
    expect(plan.shares.reduce((s, x) => s + x.amountCents, 0)).toBe(plan.netCents)
  })

  it('releases the fun money in two halves, a pay period apart', () => {
    expect(plan.lifestyleReleases).toHaveLength(2)
    expect(plan.lifestyleReleases[0]!.releaseOn).toBe(TODAY)
    expect(plan.lifestyleReleases[1]!.releaseOn).toBe('2026-10-03')
    const halves = plan.lifestyleReleases.reduce((s, r) => s + r.amountCents, 0)
    expect(halves).toBe(53750)
  })
})

describe('edge cases that must not produce nonsense', () => {
  it('allocates nothing when the floor does not clear the buffer', () => {
    const plan = planAllocation({ floorCents: 30000, bufferCents: 35000, today: TODAY })
    expect(plan.netCents).toBe(0)
    expect(plan.shares.every((s) => s.amountCents === 0)).toBe(true)
    expect(plan.lifestyleReleases).toEqual([])
  })

  it('allocates nothing when the floor exactly equals the buffer', () => {
    const plan = planAllocation({ floorCents: 35000, bufferCents: 35000, today: TODAY })
    expect(plan.netCents).toBe(0)
  })

  it('handles an odd single cent without losing it', () => {
    const plan = planAllocation({ floorCents: 35001, bufferCents: 35000, today: TODAY })
    expect(plan.netCents).toBe(1)
    expect(plan.shares.reduce((s, x) => s + x.amountCents, 0)).toBe(1)
  })

  it('honours percentages changed for a single run', () => {
    const plan = planAllocation({
      floorCents: 135000,
      bufferCents: 35000,
      today: TODAY,
      rules: [
        { destination: 'debt', percent: 100, label: 'All of it at the debt' },
        { destination: 'lifestyle', percent: 0, label: 'Fun money' },
      ],
    })
    expect(plan.shares[0]!.amountCents).toBe(100000)
    expect(plan.shares[1]!.amountCents).toBe(0)
    expect(plan.lifestyleReleases).toEqual([])
  })
})

describe("one share-out's own split", () => {
  const usual = DEFAULT_ALLOCATION_RULES

  it('is the usual one until something is typed', () => {
    const got = checkSplit(usual, {}, 217751)
    expect(got.rules).toEqual(usual)
    expect(isUsualSplit(usual, got.rules!)).toBe(true)
  })

  it('shows exactly what the plan will hand out once it adds up', () => {
    const typed = { debt: '33.3', lifestyle: '33.3%', long_term_savings: ' 33.4 ', emergency: '' }
    const got = checkSplit(usual, typed, 217751)
    expect(got.problem).toBe('')
    expect(isUsualSplit(usual, got.rules!)).toBe(false)
    const plan = planAllocation({ floorCents: 252751, bufferCents: 35000, rules: got.rules!, today: TODAY })
    expect(got.rows.map((r) => r.amountCents)).toEqual(plan.shares.map((s) => s.amountCents))
  })

  it('says how far off it is, and what each percentage is worth meanwhile', () => {
    const under = checkSplit(usual, { debt: '40' }, 200000)
    expect([under.rules, under.totalPercent, under.problem]).toEqual([null, 90, '10% still to place.'])
    expect(under.rows[0]!.amountCents).toBe(80000)
    expect(checkSplit(usual, { debt: '62.5' }, 200000).problem).toBe('12.5% too much.')
  })

  it('refuses what is not a percentage, by name', () => {
    for (const debt of ['-5', '101', 'lots', '1e1', '.']) {
      const got = checkSplit(usual, { debt }, 200000)
      expect(got.rules, debt).toBeNull()
      expect(got.problem, debt).toBe('Paying off debt needs a percentage from 0 to 100.')
    }
  })

  it('reads the boxes by name and ignores anything else', () => {
    const fields: Record<string, unknown> = { percent_debt: '60', percent_lifestyle: ['1', '2'], percent_other: '5' }
    expect(typedSplit(usual, (field) => fields[field])).toEqual({ debt: '60' })
  })
})

describe('leaving a part out of one share-out', () => {
  const rowsOf = (typed: Parameters<typeof checkSplit>[1] = {}) =>
    checkSplit(DEFAULT_ALLOCATION_RULES, typed, 215000).rows

  it('gives a removed part to the others in the proportions they have', () => {
    const typed = removeFromSplit(rowsOf(), 'debt')!
    expect(typed).toEqual({ debt: '0', lifestyle: '50', long_term_savings: '30', emergency: '20' })
    expect(rowsOf(typed).map((r) => r.amountCents)).toEqual([0, 107500, 64500, 43000])
    // A second one goes the same way, and nothing already removed comes back.
    expect(removeFromSplit(rowsOf(typed), 'lifestyle')).toEqual({
      debt: '0', lifestyle: '0', long_term_savings: '60', emergency: '40',
    })
  })

  it('always leaves a split that adds up to exactly 100%, whatever the thirds', () => {
    for (const { destination } of DEFAULT_ALLOCATION_RULES) {
      const typed = removeFromSplit(rowsOf({ debt: '33.33', lifestyle: '33.33', long_term_savings: '33.34', emergency: '0' }), destination)!
      expect(checkSplit(DEFAULT_ALLOCATION_RULES, typed, 215001).rules).not.toBeNull()
    }
  })

  it('puts a part back at its usual percentage, which undoes the removal', () => {
    const removed = rowsOf(removeFromSplit(rowsOf(), 'debt')!)
    expect(putBackInSplit(DEFAULT_ALLOCATION_RULES, removed, 'debt')).toEqual({
      debt: '50', lifestyle: '25', long_term_savings: '15', emergency: '10',
    })
  })

  it('is not offered when nothing else would take the money, or a box cannot be read', () => {
    const only = { debt: '100', lifestyle: '0', long_term_savings: '0', emergency: '0' }
    expect(removeFromSplit(rowsOf(only), 'debt')).toBeNull()
    expect(removeFromSplit(rowsOf({ lifestyle: 'lots' }), 'debt')).toBeNull()
  })
})

describe('the fun money all at once', () => {
  it('is one release today of the whole share', () => {
    const plan = planAllocation({ floorCents: 250000, bufferCents: 35000, today: TODAY, funMoney: 'once' })
    expect(plan.lifestyleReleases).toEqual([{ amountCents: 53750, releaseOn: TODAY }])
  })

  it('is two halves unless "once" was picked', () => {
    expect(['once', 'halves', undefined, 'x'].map(funMoneyReleaseFrom)).toEqual(['once', 'halves', 'halves', 'halves'])
  })
})
