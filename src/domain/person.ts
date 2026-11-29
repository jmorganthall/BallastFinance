/**
 * A person (D73, proposed): one of the household's people, the one type for
 * who goes on trips. A person may be linked to a signed-in member, and is
 * then shown by the account's first name, as Income names a member
 * (`memberFirstName`); the typed name is kept as the fallback. A person with
 * no account, such as a child, is normal.
 *
 * Who usually goes is the people with a usual position, in that order. Each
 * trip lists its own people with the ticket band and Driver box as they are
 * on that trip, so a child moving to an adult ticket later never changes an
 * old trip. Find's quick headcount stand-ins (`partyFor`) stay unnamed and
 * are not people.
 *
 * Pure: the engine reads and writes the rows; the rules and the form
 * readers are here. Nothing here does I/O.
 */

import type { CivilDate } from './dates'
import type { Id } from './types'
import { TripDataError, type Traveler, type TravelerBand } from './trip'
import type { UsualTraveler } from './trip-party'

export interface Person {
  id: Id
  /** The name shown: the account's first name while linked, else the name as typed. */
  name: string
  /** The name as typed: the fallback while linked, and may be empty then. */
  typedName: string
  /** Disney's band today. A trip keeps the band it was planned with. */
  band: TravelerBand
  /** Usually takes a turn at the wheel. Only an adult ticket can. */
  driver: boolean
  /** Park Hopper on this person's ticket when the usual party's choice is person by person (D68). */
  parkHopper: boolean
  /** The signed-in member this person is, or null: no account. */
  userId: Id | null
  /** Place in who usually goes, from 0, or null: not one of who usually goes. */
  usualPosition: number | null
  /** Put away on this day, or null: still one of the household's people. */
  retiredAt: CivilDate | null
}

/** A signed-in member as the people screens offer them: the first name only, never the email. */
export interface MemberChoice {
  userId: Id
  name: string
}

/** One person on one trip: who, and their ticket band and Driver box on this trip. */
export interface TripTraveler extends Traveler {
  personId: Id
}

/**
 * One row of who usually goes, as the form sends it: one of the household's
 * people by id, or a name (someone already among the people by that name, or
 * someone new), with the account it is linked to, if any.
 */
export interface UsualPersonRow {
  personId: Id | null
  name: string
  band: TravelerBand
  driver: boolean
  parkHopper: boolean
  userId: Id | null
}

/** One person on a trip as the form sends it: one of the household's people by id, or a name. */
export type TripPersonPick =
  | { personId: Id; band: TravelerBand; driver: boolean }
  | { name: string; band: TravelerBand; driver: boolean }

/** Who usually goes is at most this many: a family, not a tour group. */
export const USUAL_PEOPLE_MAX = 20

const BANDS: readonly TravelerBand[] = ['adult', 'child', 'infant']

function bandFrom(value: string | undefined, name: string): TravelerBand {
  const band = BANDS.find((b) => b === value)
  if (!band) throw new TripDataError(`"${name}" needs an age band.`)
  return band
}

/** The key two names are compared on: trimmed, ignoring case. */
export function nameKey(name: string): string {
  return name.trim().toLowerCase()
}

/** The name a person is shown by: the account's first name while linked, else the typed name. */
export function shownName(typedName: string, accountFirstName: string | null): string {
  return accountFirstName !== null && accountFirstName.trim() !== '' ? accountFirstName : typedName.trim()
}

/**
 * A person is a name (or an account), a band, a Driver box only on an adult
 * ticket, and Park Hopper only with a ticket. The table's checks say the same.
 */
export function validatePerson(p: Pick<Person, 'typedName' | 'band' | 'driver' | 'parkHopper' | 'userId'>, shown: string): void {
  const name = shown.trim() || p.typedName.trim()
  if (p.userId === null && !p.typedName.trim()) throw new TripDataError('Everyone needs a name, or an account to take it from.')
  if (!BANDS.includes(p.band)) throw new TripDataError(`"${name}" needs an age band.`)
  if (typeof p.driver !== 'boolean') throw new TripDataError(`Say whether "${name}" drives.`)
  if (p.driver && p.band !== 'adult') throw new TripDataError(`"${name}" is on a child's ticket, so cannot be a driver.`)
  if (typeof p.parkHopper !== 'boolean') throw new TripDataError(`Say whether "${name}" has Park Hopper.`)
  if (p.parkHopper && p.band === 'infant') throw new TripDataError(`"${name}" is under 3 and has no ticket to add Park Hopper to.`)
}

/** The name a usual row will be shown by: its account's first name, else its typed name. */
function rowName(row: UsualPersonRow, members: readonly MemberChoice[]): string {
  const member = row.userId === null ? undefined : members.find((m) => m.userId === row.userId)
  return shownName(row.name, member ? member.name : null)
}

/**
 * Who usually goes: each row a valid person, shown by names told apart, a
 * person listed once, and each account linked to at most one row, always
 * one of the household's signed-in members. Empty is allowed: the
 * household has not said yet.
 */
export function validateUsualPeople(rows: readonly UsualPersonRow[], members: readonly MemberChoice[]): void {
  if (rows.length > USUAL_PEOPLE_MAX) throw new TripDataError(`Who usually goes is at most ${USUAL_PEOPLE_MAX} people.`)
  const names = new Set<string>()
  const ids = new Set<Id>()
  const accounts = new Set<Id>()
  for (const row of rows) {
    const shown = rowName(row, members)
    validatePerson({ typedName: row.name, band: row.band, driver: row.driver, parkHopper: row.parkHopper, userId: row.userId }, shown)
    if (row.userId !== null) {
      if (!members.some((m) => m.userId === row.userId)) throw new TripDataError(`Pick one of us for "${shown}", or No account.`)
      if (accounts.has(row.userId)) throw new TripDataError(`An account can be one person only, and "${shown}" is picked twice.`)
      accounts.add(row.userId)
    }
    if (row.personId !== null) {
      if (ids.has(row.personId)) throw new TripDataError(`"${shown}" is in who usually goes twice.`)
      ids.add(row.personId)
    }
    const key = nameKey(shown)
    if (names.has(key)) throw new TripDataError(`"${shown}" is in who usually goes twice.`)
    names.add(key)
  }
}

/**
 * Who usually goes as the form sends it: row by row, the person's id (empty
 * for someone new), name, band and account, and the row numbers whose Park
 * Hopper and Driver boxes are ticked. A row with no id, no name and no
 * account was left empty and is dropped. Validated before it is returned.
 */
export function usualPeopleFromFields(
  fields: {
    personIds: readonly string[]
    names: readonly string[]
    bands: readonly string[]
    accounts: readonly string[]
    hopperRows: readonly string[]
    driverRows: readonly string[]
  },
  members: readonly MemberChoice[],
): UsualPersonRow[] {
  const hops = new Set(fields.hopperRows.map((r) => Number(r)))
  const drives = new Set(fields.driverRows.map((r) => Number(r)))
  const rows: UsualPersonRow[] = []
  fields.names.forEach((raw, i) => {
    const personId = (fields.personIds[i] ?? '').trim() || null
    const userId = (fields.accounts[i] ?? '').trim() || null
    const name = raw.trim()
    if (personId === null && userId === null && name === '') return
    const band = bandFrom(fields.bands[i], name || 'Someone')
    rows.push({ personId, name, band, userId, driver: drives.has(i), parkHopper: band !== 'infant' && hops.has(i) })
  })
  validateUsualPeople(rows, members)
  return rows
}

/** Who usually goes, in order. Someone put away is never usual. */
export function usualPeople(people: readonly Person[]): Person[] {
  return people
    .filter((p) => p.usualPosition !== null && p.retiredAt === null)
    .sort((a, b) => (a.usualPosition ?? 0) - (b.usualPosition ?? 0))
}

/** The usual party the explorer prices and a new trip starts with: who usually goes, by their shown names. */
export function usualPartyOf(people: readonly Person[]): UsualTraveler[] {
  return usualPeople(people).map((p) => ({ name: p.name, band: p.band, driver: p.driver, parkHopper: p.parkHopper }))
}

/** The household's people a trip can pick from: everyone not put away, usual first, then by name. */
export function peopleToPick(people: readonly Person[]): Person[] {
  const usual = usualPeople(people)
  const rest = people.filter((p) => p.retiredAt === null && p.usualPosition === null).sort((a, b) => a.name.localeCompare(b.name))
  return [...usual, ...rest]
}

/** A new trip starts with who usually goes, each with their own band and Driver box. */
export function tripTravelersOf(people: readonly Person[]): TripTraveler[] {
  return usualPeople(people).map((p) => ({ personId: p.id, name: p.name, band: p.band, driver: p.driver }))
}

/**
 * The accounts row `row` can pick: the household's signed-in members held
 * by no other row and by nobody outside the rows (`accountsHeldOutside`).
 * The row's own link stays offered.
 */
export function accountChoices(
  members: readonly MemberChoice[],
  rows: readonly Pick<UsualPersonRow, 'userId'>[],
  row: number,
  heldOutside: readonly Id[],
): MemberChoice[] {
  const taken = new Set<Id>(heldOutside)
  rows.forEach((r, i) => {
    if (i !== row && r.userId !== null) taken.add(r.userId)
  })
  const own = rows[row]?.userId ?? null
  return members.filter((m) => m.userId === own || !taken.has(m.userId))
}

/**
 * The person a name means, among the household's people not put away: the
 * one whose shown or typed name matches, trimmed and ignoring case, or null
 * when nobody does (someone new). Two people answering to the name is a
 * refusal: the list says which one.
 */
export function personByName(people: readonly Person[], name: string): Person | null {
  const key = nameKey(name)
  if (key === '') return null
  const found = people.filter((p) => p.retiredAt === null && (nameKey(p.name) === key || nameKey(p.typedName) === key))
  if (found.length > 1) throw new TripDataError(`More than one person is called "${name.trim()}". Pick the one you mean from the list.`)
  return found[0] ?? null
}

/**
 * Who is going on a trip, as the form sends it: row by row, the person's id
 * (empty for someone typed in), the name typed, the band, and the row
 * numbers whose Driver box is ticked. A row with neither is left empty and
 * dropped.
 */
export function tripPicksFromFields(fields: {
  personIds: readonly string[]
  names: readonly string[]
  bands: readonly string[]
  driverRows: readonly string[]
}): TripPersonPick[] {
  const drives = new Set(fields.driverRows.map((r) => Number(r)))
  const picks: TripPersonPick[] = []
  const rows = Math.max(fields.personIds.length, fields.names.length)
  for (let i = 0; i < rows; i++) {
    const personId = (fields.personIds[i] ?? '').trim()
    const name = (fields.names[i] ?? '').trim()
    if (personId === '' && name === '') continue
    const band = bandFrom(fields.bands[i], name || 'Someone')
    picks.push(personId !== '' ? { personId, band, driver: drives.has(i) } : { name, band, driver: drives.has(i) })
  }
  return picks
}

/** A trip lists each person once. The rest of who is going is `validateTripInputs`. */
export function validateTripTravelers(travelers: readonly TripTraveler[]): void {
  const seen = new Set<Id>()
  for (const t of travelers) {
    if (seen.has(t.personId)) throw new TripDataError(`"${t.name}" is on this trip twice.`)
    seen.add(t.personId)
  }
}

/** A band read back from a row; the table's check keeps it one of three, so anything else is a broken row. */
export function travelerBandOf(value: string): TravelerBand {
  const band = BANDS.find((b) => b === value)
  if (!band) throw new TripDataError(`${value} is not an age band.`)
  return band
}

/** One row of a trip's "Who is going" form: one of our people by id, or null with a name typed for someone new. */
export interface TripTravelerRow {
  personId: Id | null
  name: string
  band: TravelerBand
  driver: boolean
}

/** Who usually goes as the form's rows: each person's typed name (empty while an account names them). */
export function usualPeopleRows(people: readonly Person[]): UsualPersonRow[] {
  return usualPeople(people).map((p) => ({
    personId: p.id,
    name: p.typedName,
    band: p.band,
    driver: p.driver,
    parkHopper: p.parkHopper,
    userId: p.userId,
  }))
}

/** The accounts held by people outside these rows (not usual, or put away): never offered to a row. */
export function accountsHeldOutside(people: readonly Person[], rowPersonIds: readonly (Id | null)[]): Id[] {
  return people.flatMap((p) => (p.userId !== null && !rowPersonIds.includes(p.id) ? [p.userId] : []))
}
