/**
 * How busy Disney Springs and CityWalk usually are on a day (asked for by the
 * household on Dec 27, 2026: "By day not hours").
 *
 * Nobody publishes crowd levels for either by date: the parks' come from ride
 * waits, and neither has any. So this is a usual pattern, never a forecast,
 * from two guides that give their author's own view and cite no data (read
 * Dec 27, 2026): orlando-themeparks.com ?p=19486 (Disney Springs) and
 * ?p=19454 (CityWalk). It is three words and not a number, so it is never set
 * beside a park's 1 to 10, and nothing that plans or compares days reads it.
 *
 *   The day of the week, as the guides rate it.
 *   One step busier in a season the guide calls busy: Thanksgiving to
 *     Christmas at Disney Springs, Thanksgiving week and summer at CityWalk,
 *     and spring break (mid-March to mid-April) at both.
 *   Busy, whatever the day, from Dec 20 through New Year's weekend, and at
 *     CityWalk on a Monday holiday.
 */

import { addDays, compareDates, weekdayOf, type CivilDate } from './dates'
import { federalHolidays, federalHolidaysBetween } from './trip-when'

export type UsualPlace = 'disney_springs' | 'citywalk'
export type UsualCrowd = 'quiet' | 'moderate' | 'busy'

const STEPS: readonly UsualCrowd[] = ['quiet', 'moderate', 'busy']

/** Sunday first. */
const BY_WEEKDAY: Record<UsualPlace, readonly UsualCrowd[]> = {
  disney_springs: ['moderate', 'moderate', 'quiet', 'quiet', 'moderate', 'busy', 'busy'],
  citywalk: ['moderate', 'moderate', 'quiet', 'quiet', 'quiet', 'busy', 'busy'],
}

export const USUAL_PLACES: readonly UsualPlace[] = ['disney_springs', 'citywalk']

/** The colour a park at that word is drawn in: crowdWord's quiet, moderate and busy steps. */
export const USUAL_CROWD_STEP: Record<UsualCrowd, 2 | 3 | 4> = { quiet: 2, moderate: 3, busy: 4 }

/** Dec 20 to New Year's Day, and the weekend after when New Year's Day is a Thursday or later in the week. */
function isHolidayStretch(date: CivilDate): boolean {
  const monthDay = date.slice(5)
  if (monthDay >= '12-20') return true
  const newYear = `${date.slice(0, 4)}-01-01`
  const on = weekdayOf(newYear)
  const last = on >= 4 ? addDays(newYear, 7 - on) : newYear
  return compareDates(date, last) <= 0
}

function isBusySeason(place: UsualPlace, date: CivilDate): boolean {
  const monthDay = date.slice(5)
  if (monthDay >= '03-15' && monthDay <= '04-15') return true
  if (place === 'citywalk' && monthDay >= '06-01' && monthDay <= '08-31') return true
  const thanksgiving = federalHolidays(Number(date.slice(0, 4))).find((h) => h.name === 'Thanksgiving Day')
  if (!thanksgiving || compareDates(date, addDays(thanksgiving.date, -3)) < 0) return false
  return place === 'disney_springs' || compareDates(date, addDays(thanksgiving.date, 3)) <= 0
}

export function usualCrowd(place: UsualPlace, date: CivilDate): UsualCrowd {
  if (isHolidayStretch(date)) return 'busy'
  if (place === 'citywalk' && weekdayOf(date) === 1 && federalHolidaysBetween(date, date).length > 0) return 'busy'
  const usual = BY_WEEKDAY[place][weekdayOf(date)]!
  return isBusySeason(place, date) ? STEPS[Math.min(STEPS.indexOf(usual) + 1, STEPS.length - 1)]! : usual
}
