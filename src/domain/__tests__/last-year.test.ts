/** How busy a park was on the same weekday last year, for the days nothing forecasts. */

import { describe, expect, it } from 'vitest'
import { addDays, easterSunday } from '../dates'
import { busynessFor, measuredLevels, measuredMonthsToRead, sameDayBack, sameDayLastYear } from '../park-data'
import type { CrowdLevel, TripPark } from '../trip-plan'

const TODAY = '2026-12-27'
const row = (date: string, park: TripPark, level: number, over: Partial<CrowdLevel> = {}): CrowdLevel => ({ destination: 'wdw', date, park, level, source: 'queue_times', fetchedOn: TODAY, ...over })

describe('the same weekday last year', () => {
  it('is 52 weeks back, and two years back for a date more than a year out', () => {
    const measured = measuredLevels([row('2026-03-13', 'universal_studios', 6)])
    expect(sameDayLastYear(measured, '2027-03-12', 'universal_studios')).toMatchObject({ level: 6, source: 'last_year' })
    expect(sameDayLastYear(measured, addDays('2027-03-12', 364), 'universal_studios')?.level).toBe(6)
    expect(sameDayLastYear(measured, '2027-03-13', 'universal_studios')).toBeNull()
  })

  it('follows Easter, and never measures an ordinary week by an Easter one', () => {
    expect([2025, 2026, 2027, 2028].map(easterSunday)).toEqual(['2025-04-20', '2026-04-05', '2027-03-28', '2028-04-16'])
    expect(sameDayBack('2027-03-26', 1)).toBe('2026-04-03')
    expect(sameDayBack('2027-03-26', 2)).toBe('2025-04-18')
    // April 9, 2027 is 52 weeks after April 10, 2026, the Friday after Easter; so the Friday outside those weeks.
    expect(sameDayBack('2027-04-09', 1)).toBe('2026-04-17')
    expect(sameDayBack('2027-09-18', 1)).toBe('2026-09-19')
  })

  it('only counts a day read after it was over: a forecast is never taken as what happened', () => {
    expect(measuredLevels([row('2026-03-13', 'epcot', 6, { fetchedOn: '2026-03-13' }), row('2027-02-01', 'epcot', 5), row('2026-03-14', 'epcot', 6, { source: 'typed' })]).size).toBe(0)
  })

  it("a day in Epic Universe's first year is read off Universal's other two parks, and one after it off its own", () => {
    const measured = measuredLevels([row('2026-03-13', 'epic_universe', 10), row('2026-03-13', 'universal_studios', 4), row('2026-03-13', 'islands_of_adventure', 6), row('2026-09-11', 'epic_universe', 3), row('2026-09-11', 'universal_studios', 8)])
    expect(sameDayLastYear(measured, '2027-03-12', 'epic_universe')?.level).toBe(5)
    expect(sameDayLastYear(measured, '2027-09-10', 'epic_universe')?.level).toBe(3)
  })

  it('stands in when it knows more of the parks than anything else, and never lends a park of one resort to the other', () => {
    const measured = measuredLevels([row('2026-03-13', 'epcot', 9), row('2026-03-13', 'universal_studios', 4)])
    const on = (park: TripPark, crowdLevels: CrowdLevel[] = []) => busynessFor({ date: '2027-03-12', park, crowdLevels, measured })
    expect(on('epcot')).toMatchObject({ level: 9, source: 'last_year' })
    expect(on('epcot', [row('2027-03-12', 'epcot', 3)])).toMatchObject({ level: 9, source: 'last_year' })
    expect(on('epcot', [row('2027-03-12', 'epcot', 3, { source: 'typed' })])).toMatchObject({ level: 3, source: 'typed' })
    expect(on('other')).toMatchObject({ level: 9, source: 'last_year' })
    expect(on('other', [row('2027-03-12', 'other', 2, { source: 'thrill_data' })])).toMatchObject({ level: 9, source: 'last_year' })
    expect(on('universal_studios')?.level).toBe(4)
    expect(on('epic_universe')?.level).toBe(4)
    expect(on('magic_kingdom')).toBeNull()
  })
})

describe('which months are still to be read', () => {
  it('thirteen the first time; after that a month once it is over, and the one running once a week', () => {
    const all = measuredMonthsToRead(TODAY, new Map())
    expect([all.length, all[0], all[12]]).toEqual([13, '2025-12', '2026-12'])
    const read = new Map(all.map((m) => [m, TODAY] as const))
    expect(measuredMonthsToRead(TODAY, read)).toEqual([])
    expect(measuredMonthsToRead('2027-01-02', read)).toEqual(['2026-12', '2027-01'])
    expect(measuredMonthsToRead('2026-12-31', new Map([...read, ['2026-12', '2026-12-20']]))).toEqual(['2026-12'])
  })
})
