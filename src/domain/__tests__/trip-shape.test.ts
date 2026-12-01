/**
 * The family's trip shape (PRD D55): park days with a travel day each side,
 * and when a drive is split. Each rule at the top of trip-shape.ts has a
 * case here, on a 7.5-hour drive with two drivers (an easy stretch of 4
 * hours) unless the case needs otherwise.
 */

import { describe, expect, it } from 'vitest'
import {
  DEFAULT_TRIP_SHAPE,
  driversWords,
  easyStretchMinutes,
  layoutFromCode,
  parseParkDays,
  shapeSchoolDaysMissed,
  shapeWindow,
  shapeWords,
  usualDrivers,
  validateTripShape,
  type ShapedWindow,
} from '../trip-shape'
import { TripPlanError } from '../trip-plan'

// 2026-11-06 is a Friday.
const weekdaySchool = (d: string) => {
  const wd = new Date(`${d}T00:00:00Z`).getUTCDay()
  return wd !== 0 && wd !== 6
}
const noSchool = () => false
const canGo = () => false

function shape(over: Partial<Parameters<typeof shapeWindow>[0]> = {}): ShapedWindow {
  return shapeWindow({
    firstParkDate: '2026-11-07',
    parkDays: 2,
    driveMinutes: 450,
    stretchMinutes: 240,
    splitWhenFree: true,
    isSchoolDay: weekdaySchool,
    isCantGo: canGo,
    ...over,
  })
}

const roles = (w: ShapedWindow) => w.days.map((d) => `${d.date.slice(5)} ${d.role}`)

describe('the easy stretch and the settings', () => {
  it('is two hours a driver unless typed', () => {
    expect(easyStretchMinutes(DEFAULT_TRIP_SHAPE, 2)).toBe(240)
    expect(easyStretchMinutes({ easyStretchMinutes: null }, 1)).toBe(120)
    expect(easyStretchMinutes({ easyStretchMinutes: 210 }, 2)).toBe(210)
  })

  it('reads park days from the address, and nothing from anything else', () => {
    expect(parseParkDays('3-4')).toEqual({ min: 3, max: 4 })
    expect(parseParkDays('5')).toEqual({ min: 5, max: 5 })
    expect(parseParkDays('4-2')).toBeNull()
    expect(parseParkDays('0')).toBeNull()
    expect(parseParkDays('lots')).toBeNull()
    expect(parseParkDays(undefined)).toBeNull()
  })

  it('refuses a shape that cannot be laid out, in plain words', () => {
    expect(() => validateTripShape(DEFAULT_TRIP_SHAPE)).not.toThrow()
    expect(() => validateTripShape({ ...DEFAULT_TRIP_SHAPE, parkDaysMin: 5, parkDaysMax: 3 })).toThrow(TripPlanError)
    expect(() => validateTripShape({ ...DEFAULT_TRIP_SHAPE, adultDrivers: 0 })).toThrow(/drivers/)
    expect(() => validateTripShape({ ...DEFAULT_TRIP_SHAPE, easyStretchMinutes: 30 })).toThrow(/1 to 12 hours/)
    expect(() => validateTripShape({ ...DEFAULT_TRIP_SHAPE, stay: { kind: 'resort', name: ' ' } })).toThrow(/resort/)
  })
})

describe('the way down', () => {
  it('splits when the travel day would cost school and the morning leg is easy: that day becomes a quick park day', () => {
    const w = shape()
    expect(w.down).toBe('split')
    expect(w.downReason).toBe('needed')
    expect(roles(w)).toEqual(['11-05 leave_evening', '11-06 quick_park', '11-07 park', '11-08 park', '11-09 travel'])
    // The quick day is on top of the full park days, and a ticket day.
    expect(w.parkDays).toBe(2)
    expect(w.ticketDays).toBe(3)
    expect(w.resortNights).toEqual(['2026-11-06', '2026-11-07', '2026-11-08'])
    expect(w.roadNights).toBe(1)
    // Leaving Thursday after school costs nothing; the quick Friday and driving home on Monday cost a day each.
    expect(shapeSchoolDaysMissed(w, weekdaySchool)).toBe(2)
    expect(shapeWords(w)).toBe('leave Thu evening → quick park day Fri · 2 park days · home Mon')
  })

  it('splits by preference when it is free: leave the evening before, the morning leg, then the parks that afternoon', () => {
    const w = shape({ isSchoolDay: noSchool })
    expect(w.down).toBe('split')
    expect(w.downReason).toBe('preferred')
    expect(roles(w)).toEqual(['11-05 leave_evening', '11-06 quick_park', '11-07 park', '11-08 park', '11-09 travel'])
    expect(w.ticketDays).toBe(3)
    expect(w.resortNights).toEqual(['2026-11-06', '2026-11-07', '2026-11-08'])
    expect(w.roadNights).toBe(1)
  })

  it('does a full travel day when the family does not split by preference, or the evening is a day we cannot go', () => {
    expect(shape({ isSchoolDay: noSchool, splitWhenFree: false }).down).toBe('full')
    expect(shape({ isSchoolDay: noSchool, isCantGo: (d) => d === '2026-11-05' }).down).toBe('full')
    const w = shape({ isSchoolDay: noSchool, splitWhenFree: false })
    expect(roles(w)).toEqual(['11-06 travel', '11-07 park', '11-08 park', '11-09 travel'])
    expect(w.ticketDays).toBe(2)
  })

  it('always splits a drive longer than two easy stretches, each way, with a quick park day each side', () => {
    const w = shape({ driveMinutes: 540, splitWhenFree: false })
    expect(w.down).toBe('split')
    expect(w.downReason).toBe('ceiling')
    expect(w.home).toBe('split')
    expect(roles(w)).toEqual(['11-05 leave_evening', '11-06 quick_park', '11-07 park', '11-08 park', '11-09 quick_park', '11-10 travel'])
    expect(w.ticketDays).toBe(4)
    // The quick Friday, the quick Monday and Tuesday home are school days.
    expect(shapeSchoolDaysMissed(w, weekdaySchool)).toBe(3)
  })

  it('drives a short trip the evening before, after school, and sleeps at the resort', () => {
    const w = shape({ driveMinutes: 200 })
    expect(w.down).toBe('evening')
    expect(w.roadNights).toBe(0)
    expect(w.resortNights[0]).toBe('2026-11-06')
    expect(w.ticketDays).toBe(2)
    expect(shapeSchoolDaysMissed(w, weekdaySchool)).toBe(1)
  })

  it('is a full travel day each way, and says so, with no drive looked up', () => {
    const w = shape({ driveMinutes: null })
    expect(w.driveKnown).toBe(false)
    expect([w.down, w.home]).toEqual(['full', 'full'])
  })
})

describe('the way home', () => {
  it('splits by preference only on a long trip: a quick park day after the full ones, then home the next morning', () => {
    expect(shape({ parkDays: 4, isSchoolDay: noSchool }).home).toBe('full')
    const w = shape({ parkDays: 5, isSchoolDay: noSchool })
    expect(w.home).toBe('split')
    expect(w.days.at(-2)).toEqual({ date: '2026-11-12', role: 'quick_park' })
    expect(w.days.at(-1)).toEqual({ date: '2026-11-13', role: 'travel' })
    expect(w.resortNights.at(-1)).toBe('2026-11-11')
    expect(w.roadNights).toBe(2)
    expect(w.ticketDays).toBe(7)
    expect(shapeWords(w)).toBe('leave Thu evening → quick park day Fri · 5 park days · quick park day Thu, leave that evening → home Fri')
  })

  it('is never split for need: the morning drive still uses the day', () => {
    expect(shape({ parkDays: 2, isSchoolDay: () => true }).home).toBe('full')
  })
})

describe('usual drivers (Nov 29, 2026: a Driver box on each person)', () => {
  const shelby = { name: 'Shelby', driver: true }
  const madison = { name: 'Madison', driver: false }
  const josh = { name: 'Josh', driver: true }

  it('counts the people ticked as drivers', () => {
    const d = usualDrivers(DEFAULT_TRIP_SHAPE, [josh, shelby, madison])
    expect(d).toEqual({ from: 'ticked', count: 2, names: ['Josh', 'Shelby'] })
    expect(driversWords(d)).toBe('Drivers: Josh and Shelby, ticked in Who usually goes.')
  })

  it('falls back to the count saved before, and says so, while nobody is ticked', () => {
    const d = usualDrivers({ adultDrivers: 3 }, [madison])
    expect(d).toEqual({ from: 'earlier_count', count: 3 })
    expect(driversWords(d)).toMatch(/counts 3 drivers, the number saved before/)
  })

  it('makes the easy stretch two hours a ticked driver', () => {
    expect(easyStretchMinutes({ easyStretchMinutes: null }, usualDrivers(DEFAULT_TRIP_SHAPE, [shelby]).count)).toBe(120)
  })
})

describe('laying a trip out from its shape', () => {
  it('drives the morning of the quick day after the night on the way, and leaves the evening of the quick day home', () => {
    const days = layoutFromCode('2026-11-05', '2026-11-11', 'EQPPPQT')!
    expect(days.map((d) => d.park)).toEqual(['travel', 'rest', 'rest', 'rest', 'rest', 'rest', 'travel'])
    expect(days[1]!.notes).toBe('Drive the rest of the way this morning, then a quick park day.')
    expect(days[5]!.notes).toBe('Quick park day, then drive this evening and stop for the night.')
    expect(days[2]!.notes).toBe('')
  })
})
