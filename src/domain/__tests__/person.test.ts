/**
 * A person (D73, proposed): the one type for who goes on trips. Validation
 * (a child never drives, an account is one person), who usually goes as
 * the form sends it, the account choices a row is offered, and how a name
 * typed on a trip finds one of our people. The migration's own name
 * matching runs against a real database in people.integration.test.ts.
 */

import { describe, expect, it } from 'vitest'
import {
  accountChoices,
  accountsHeldOutside,
  peopleToPick,
  personByName,
  shownName,
  tripPicksFromFields,
  tripTravelersOf,
  usualPartyOf,
  usualPeopleFromFields,
  usualPeopleRows,
  validatePerson,
  validateTripTravelers,
  validateUsualPeople,
  type MemberChoice,
  type Person,
  type UsualPersonRow,
} from '../person'
import { TripDataError } from '../trip'

const members: MemberChoice[] = [
  { userId: 'u-josh', name: 'Josh' },
  { userId: 'u-shelby', name: 'Shelby' },
]

function person(over: Partial<Person> & Pick<Person, 'id' | 'name'>): Person {
  return {
    typedName: over.name,
    band: 'adult',
    driver: false,
    parkHopper: false,
    userId: null,
    usualPosition: null,
    retiredAt: null,
    ...over,
  }
}

function row(over: Partial<UsualPersonRow>): UsualPersonRow {
  return { personId: null, name: '', band: 'adult', driver: false, parkHopper: false, userId: null, ...over }
}

describe('a person', () => {
  it('can drive only on an adult ticket', () => {
    expect(() => validatePerson({ typedName: 'Ian', band: 'child', driver: true, parkHopper: false, userId: null }, 'Ian')).toThrow(/cannot be a driver/)
    expect(() => validatePerson({ typedName: 'Bo', band: 'infant', driver: true, parkHopper: false, userId: null }, 'Bo')).toThrow(TripDataError)
    expect(() => validatePerson({ typedName: 'Josh', band: 'adult', driver: true, parkHopper: false, userId: null }, 'Josh')).not.toThrow()
  })

  it('has Park Hopper only with a ticket', () => {
    expect(() => validatePerson({ typedName: 'Bo', band: 'infant', driver: false, parkHopper: true, userId: null }, 'Bo')).toThrow(/no ticket/)
  })

  it('needs a name, unless an account names them', () => {
    expect(() => validatePerson({ typedName: ' ', band: 'adult', driver: false, parkHopper: false, userId: null }, '')).toThrow(TripDataError)
    expect(() => validatePerson({ typedName: '', band: 'adult', driver: false, parkHopper: false, userId: 'u-josh' }, 'Josh')).not.toThrow()
  })

  it('is shown by the account first name while linked, else by the name typed', () => {
    expect(shownName('Joshua', 'Josh')).toBe('Josh')
    expect(shownName(' Ian ', null)).toBe('Ian')
    expect(shownName('Joshua', '')).toBe('Joshua')
  })
})

describe('who usually goes', () => {
  it('reads a form row by row, dropping empty rows, with Park Hopper and Driver by row number', () => {
    const rows = usualPeopleFromFields(
      {
        personIds: ['p-josh', '', '', ''],
        names: ['', ' Shelby ', '', 'Ian'],
        bands: ['adult', 'adult', 'adult', 'child'],
        accounts: ['u-josh', '', '', ''],
        hopperRows: ['0', '3'],
        driverRows: ['0', '1'],
      },
      members,
    )
    expect(rows).toEqual([
      { personId: 'p-josh', name: '', band: 'adult', driver: true, parkHopper: true, userId: 'u-josh' },
      { personId: null, name: 'Shelby', band: 'adult', driver: true, parkHopper: false, userId: null },
      { personId: null, name: 'Ian', band: 'child', driver: false, parkHopper: true, userId: null },
    ])
  })

  it('refuses a driver on a child ticket and a band it does not know', () => {
    const fields = { personIds: [''], names: ['Madison'], bands: ['child'], accounts: [''], hopperRows: [], driverRows: ['0'] }
    expect(() => usualPeopleFromFields(fields, members)).toThrow(/cannot be a driver/)
    expect(() => usualPeopleFromFields({ ...fields, bands: ['senior'], driverRows: [] }, members)).toThrow(TripDataError)
  })

  it('links an account to one person only, and only an account of ours', () => {
    expect(() => validateUsualPeople([row({ name: 'Josh', userId: 'u-josh' }), row({ name: 'Joshua', userId: 'u-josh' })], members)).toThrow(/one person only/)
    expect(() => validateUsualPeople([row({ name: 'Pat', userId: 'u-someone-else' })], members)).toThrow(TripDataError)
  })

  it('tells names apart by the name shown, ignoring case', () => {
    expect(() => validateUsualPeople([row({ name: 'Josh' }), row({ name: 'josh' })], members)).toThrow(/twice/)
    // Typed "Joshua" but linked to Josh's account: shown as Josh, so a second Josh is the same name twice.
    expect(() => validateUsualPeople([row({ name: 'Joshua', userId: 'u-josh' }), row({ name: 'Josh' })], members)).toThrow(/twice/)
    expect(() => validateUsualPeople([], members)).not.toThrow()
  })

  it('is the people with a usual position, in order, by the name shown', () => {
    const people = [
      person({ id: 'p-ian', name: 'Ian', band: 'child', usualPosition: 1 }),
      person({ id: 'p-josh', name: 'Josh', typedName: '', userId: 'u-josh', driver: true, usualPosition: 0 }),
      person({ id: 'p-gran', name: 'Gran' }),
    ]
    expect(usualPartyOf(people)).toEqual([
      { name: 'Josh', band: 'adult', driver: true, parkHopper: false },
      { name: 'Ian', band: 'child', driver: false, parkHopper: false },
    ])
    expect(usualPeopleRows(people).map((r) => [r.personId, r.name, r.userId])).toEqual([
      ['p-josh', '', 'u-josh'],
      ['p-ian', 'Ian', null],
    ])
    expect(tripTravelersOf(people)).toEqual([
      { personId: 'p-josh', name: 'Josh', band: 'adult', driver: true },
      { personId: 'p-ian', name: 'Ian', band: 'child', driver: false },
    ])
    expect(peopleToPick(people).map((p) => p.id)).toEqual(['p-josh', 'p-ian', 'p-gran'])
  })

  it('offers each row the accounts nobody else holds, keeping its own', () => {
    const rows = [row({ name: 'Josh', userId: 'u-josh' }), row({ name: 'Ian' })]
    expect(accountChoices(members, rows, 0, []).map((m) => m.name)).toEqual(['Josh', 'Shelby'])
    expect(accountChoices(members, rows, 1, []).map((m) => m.name)).toEqual(['Shelby'])
    // Shelby is linked to someone who does not usually go: not offered here.
    const people = [person({ id: 'p-shelby', name: 'Shelby', userId: 'u-shelby' })]
    expect(accountsHeldOutside(people, [null])).toEqual(['u-shelby'])
    expect(accountChoices(members, rows, 1, accountsHeldOutside(people, [null]))).toEqual([])
  })
})

describe('a name typed on a trip', () => {
  const people = [
    person({ id: 'p-josh', name: 'Josh', typedName: 'Joshua', userId: 'u-josh' }),
    person({ id: 'p-ian', name: 'Ian', band: 'child' }),
    person({ id: 'p-old', name: 'Old', retiredAt: '2026-01-01' }),
  ]

  it('finds one of our people by the name shown or typed, trimmed and ignoring case', () => {
    expect(personByName(people, ' ian ')?.id).toBe('p-ian')
    expect(personByName(people, 'JOSH')?.id).toBe('p-josh')
    expect(personByName(people, 'joshua')?.id).toBe('p-josh')
  })

  it('is someone new when nobody has the name, and never someone put away', () => {
    expect(personByName(people, 'Gran')).toBeNull()
    expect(personByName(people, 'Old')).toBeNull()
    expect(personByName(people, ' ')).toBeNull()
  })

  it('is refused when two people answer to it', () => {
    expect(() => personByName([...people, person({ id: 'p-ian-2', name: 'Ian' })], 'Ian')).toThrow(/Pick the one you mean/)
  })

  it('reads the trip form row by row: a person picked, or a name typed', () => {
    const picks = tripPicksFromFields({
      personIds: ['p-josh', '', ''],
      names: ['', 'Gran', ''],
      bands: ['adult', 'adult', 'child'],
      driverRows: ['1'],
    })
    expect(picks).toEqual([
      { personId: 'p-josh', band: 'adult', driver: false },
      { name: 'Gran', band: 'adult', driver: true },
    ])
  })

  it('lists each person once on a trip', () => {
    const twice = [
      { personId: 'p-ian', name: 'Ian', band: 'child' as const, driver: false },
      { personId: 'p-ian', name: 'Ian', band: 'adult' as const, driver: false },
    ]
    expect(() => validateTripTravelers(twice)).toThrow(/twice/)
  })
})
