/**
 * Whether the trip data Ballast collects is fresh, and what, if anything, a
 * person has to do about it (asked for by the household on Dec 27, 2026).
 *
 * Each source runs on its own clock. It is:
 *  - `off`      switched off, so nothing is expected of it;
 *  - `missing`  on, but nothing has ever arrived;
 *  - `failed`   the newest try brought nothing, and it is newer than the last good one;
 *  - `late`     no try is known to have failed, but nothing has come for longer than its clock allows;
 *  - `current`  otherwise. A source that came today with one park missing is
 *               current, with what was missing in its detail.
 * Nothing here is stored but the tries themselves.
 */
import { compareDates, type CivilDate } from './dates'
import type { ParsedCrowdLevel } from './trip-plan'

/** The last time a source was asked: the day, what went wrong (null when it answered), and the last day it answered. */
export interface SourceTry {
  on: CivilDate
  problem: string | null
  goodOn: CivilDate | null
}

/** The sources whose tries are kept; the DVC pull and the crowd calendar keep their own. */
export type TriedSource = 'weather' | 'hours' | 'forecast' | 'outlook' | 'rates' | 'points'

/** The try to keep after asking today; a failed one remembers the last day that worked. */
export function nextTry(before: SourceTry | null, on: CivilDate, answered: boolean, problem: string | null): SourceTry {
  return { on, problem, goodOn: answered ? on : (before?.goodOn ?? null) }
}

export type SourceState = 'current' | 'late' | 'failed' | 'missing' | 'off'

export interface SourceFacts {
  on: boolean
  /** The newest day anything from it was kept. */
  arrivedOn: CivilDate | null
  tried: SourceTry | null
  /** How often it is asked, in days. */
  everyDays: number
}

export interface SourceHealth {
  state: SourceState
  /** The last day it is known to have answered. */
  goodOn: CivilDate | null
  /** What the newest try said, when it said anything; shown in the detail even while the source is current. */
  problem: string | null
  triedOn: CivilDate | null
}

/** Days past its own clock before a source reads Late: one missed night is not news. */
export const LATE_GRACE_DAYS = 1

export function sourceHealth(facts: SourceFacts, today: CivilDate): SourceHealth {
  const goodOn = later(facts.arrivedOn, facts.tried?.goodOn ?? null)
  const problem = facts.tried?.problem ?? null
  const triedOn = facts.tried?.on ?? null
  const say = (state: SourceState): SourceHealth => ({ state, goodOn, problem, triedOn })
  if (!facts.on) return say('off')
  if (problem !== null && triedOn !== null && (goodOn === null || compareDates(triedOn, goodOn) > 0)) return say('failed')
  if (goodOn === null) return say('missing')
  return say(compareDates(today, goodOn) > facts.everyDays + LATE_GRACE_DAYS ? 'late' : 'current')
}

function later(a: CivilDate | null, b: CivilDate | null): CivilDate | null {
  if (a === null) return b
  if (b === null) return a
  return compareDates(a, b) >= 0 ? a : b
}

export const SOURCE_STATE_WORDS: Record<SourceState, string> = {
  current: 'Up to date',
  late: 'Late',
  failed: 'Not answering',
  missing: 'Nothing yet',
  off: 'Off',
}

/** Whether a source needs a look: switched on and not up to date. */
export function inTrouble(state: SourceState): boolean {
  return state !== 'current' && state !== 'off'
}

/** The page's one-line answer: is the data fresh, and is anything broken? A backup does not count. */
export function dataHeadline(rows: readonly Pick<DataSourceRow, 'key' | 'health'>[]): { ok: boolean; title: string; detail: string } {
  const sources = rows.filter((r) => !BACKUP_SOURCES.includes(r.key)).map((r) => ({ name: DATA_SOURCES[r.key].name, state: r.health.state }))
  const on = sources.filter((s) => s.state !== 'off')
  const trouble = on.filter((s) => inTrouble(s.state))
  if (on.length === 0) return { ok: true, title: 'Nothing is being collected', detail: 'Every source below is switched off.' }
  if (trouble.length === 0) return { ok: true, title: 'Everything is up to date', detail: 'Ballast collects and saves all of this by itself.' }
  const names = trouble.map((s) => `${s.name} (${SOURCE_STATE_WORDS[s.state].toLowerCase()})`).join(', ')
  return {
    ok: false,
    title: trouble.length === on.length ? 'Nothing is up to date' : `${on.length - trouble.length} of ${on.length} sources are up to date`,
    detail: `Not up to date: ${names}. Ballast keeps trying and keeps what it already saved, so there is nothing for you to do.`,
  }
}

/** How many days of one park a read needs before "every day the same" says anything. */
export const FLAT_READ_MIN_DAYS = 14

/**
 * Why a crowd read must not replace what is kept, or null when it may. A
 * page whose layout changed tends to read as one level for every day: when a
 * park's days all come back the same and the days already kept from that
 * source did not, the read is refused whole and the kept levels stand.
 */
export function crowdReadProblem(read: readonly ParsedCrowdLevel[], kept: readonly ParsedCrowdLevel[]): string | null {
  for (const park of new Set(read.map((l) => l.park))) {
    const mine = read.filter((l) => l.park === park)
    if (mine.length < FLAT_READ_MIN_DAYS || new Set(mine.map((l) => l.level)).size > 1) continue
    const dates = new Set(mine.map((l) => l.date))
    const before = kept.filter((l) => l.park === park && dates.has(l.date))
    if (before.length >= FLAT_READ_MIN_DAYS && new Set(before.map((l) => l.level)).size >= 3) {
      return `Every one of ${mine.length} days read as the same level, so the page was not trusted and the levels already saved stay.`
    }
  }
  return null
}

// ---------------------------------------------------------------- the sources, as Data collection lists them

export type DataSourceKey = 'weather' | 'hours' | 'forecast' | 'outlook' | 'past' | 'calendar' | 'waits' | 'rates' | 'points' | 'dvc'

/** What each source is for, how often it is asked, and what Ballast goes by while it is not answering. */
export const DATA_SOURCES: Record<DataSourceKey, { name: string; from: string; everyDays: number; when: string; meanwhile: string }> = {
  weather: { name: 'Weather', from: 'the National Weather Service, then Open-Meteo', everyDays: 1, when: 'every night', meanwhile: 'Until it answers, a day shows the last forecast with its date, then what is typical.' },
  hours: { name: 'Park hours', from: 'ThemeParks.wiki', everyDays: 1, when: 'every night, as far ahead as they are posted', meanwhile: 'Until it answers, the hours already saved stay.' },
  forecast: { name: 'Crowds for the next 30 days', from: 'Parky', everyDays: 1, when: 'every night', meanwhile: 'Until it answers, the last forecast stays, and the days past it go by the same weekday last year.' },
  past: { name: 'Crowds after that, from last year', from: 'Queue-Times', everyDays: 7, when: 'every night, for whatever is new', meanwhile: 'Until it answers, the days already saved stay.' },
  waits: { name: 'Ride waits', from: 'Queue-Times', everyDays: 1, when: 'every half hour while parks are open, every five minutes during a trip', meanwhile: 'Until it answers, In the park marks every wait as old.' },
  rates: { name: 'Hotel prices', from: 'resortings.com', everyDays: 7, when: 'every Monday', meanwhile: 'Until it answers, the prices already saved stay.' },
  points: { name: 'Points charts', from: 'Disney', everyDays: 31, when: 'the first of each month', meanwhile: 'Until it answers, the charts already saved stay.' },
  dvc: { name: 'DVC rental rooms', from: 'the DVC rental calendar', everyDays: 7, when: 'every Monday', meanwhile: 'Until it answers, Find goes by the rooms already saved.' },
  outlook: { name: "Disney's parks, about three months out", from: 'Queue-Times', everyDays: 1, when: 'every night', meanwhile: 'Until it answers, the levels already saved stay.' },
  calendar: { name: "Disney's crowds, twelve months out", from: 'Thrill Data', everyDays: 7, when: 'every Sunday', meanwhile: 'Until it answers, the levels already saved stay.' },
}

/**
 * Crowd sources a day turns to only when the forecast and last year have
 * nothing for it (the order is at the top of park-data.ts). One not
 * answering changes no figure, so it never makes the page's headline.
 */
export const BACKUP_SOURCES: readonly DataSourceKey[] = ['outlook', 'calendar']

/** One line of Data collection: a source, how it is doing and how far it reaches. */
export interface DataSourceRow {
  key: DataSourceKey
  health: SourceHealth
  /** The last day it covers; null when it has none to speak of. */
  reaches: CivilDate | null
}
