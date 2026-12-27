import { describe, expect, it } from 'vitest'
import { addDays } from '../dates'
import { usualCrowd, type UsualPlace } from '../usual-crowds'

const week = (place: UsualPlace, sunday: string) => Array.from({ length: 7 }, (_, i) => usualCrowd(place, addDays(sunday, i)))

describe('how busy Disney Springs and CityWalk usually are', () => {
  it('goes by the day of the week', () => {
    expect(week('disney_springs', '2027-01-24')).toEqual(['moderate', 'moderate', 'quiet', 'quiet', 'moderate', 'busy', 'busy'])
    expect(week('citywalk', '2027-01-24')).toEqual(['moderate', 'moderate', 'quiet', 'quiet', 'quiet', 'busy', 'busy'])
  })

  it("is busy through New Year's weekend, then goes back to the week", () => {
    // Jan 1, 2027 is a Friday: Josh's CityWalk Saturday and the Sunday after are still the holiday.
    for (const date of ['2026-12-22', '2027-01-01', '2027-01-02', '2027-01-03']) expect([usualCrowd('citywalk', date), usualCrowd('disney_springs', date)]).toEqual(['busy', 'busy'])
    expect(usualCrowd('disney_springs', '2027-01-05')).toBe('quiet')
    // Jan 1, 2030 is a Tuesday: the holiday ends with it.
    expect(usualCrowd('citywalk', '2030-01-02')).toBe('quiet')
  })

  it('is a step busier in a busy season, and busy at CityWalk on a Monday holiday', () => {
    expect([usualCrowd('disney_springs', '2026-12-08'), usualCrowd('citywalk', '2026-12-08')]).toEqual(['moderate', 'quiet'])
    expect([usualCrowd('disney_springs', '2027-07-06'), usualCrowd('citywalk', '2027-07-06')]).toEqual(['quiet', 'moderate'])
    expect([usualCrowd('disney_springs', '2027-03-30'), usualCrowd('citywalk', '2027-03-28')]).toEqual(['moderate', 'busy'])
    expect([usualCrowd('disney_springs', '2027-01-18'), usualCrowd('citywalk', '2027-01-18')]).toEqual(['moderate', 'busy'])
  })
})
