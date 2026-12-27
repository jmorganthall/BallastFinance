/**
 * A resort as a first-class fact (D64): the tier ladders, the name match,
 * and the seed list in migration 0032 read back as the domain sees it.
 * The 31 names below are resortings.com's own spellings, read from its
 * prices-by-month page (updated Nov 11, 2026) on Nov 28, 2026.
 */

import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import {
  byTransport,
  canonicalStay,
  inArea,
  narrowResorts,
  normaliseResortName,
  parseResortArea,
  parseResortTransport,
  placeResorts,
  parseResort,
  resolveResort,
  ResortError,
  tierWords,
  unmatchedNames,
  validateResort,
  waysInWords,
  type Resort,
  type ResortAlias,
  type ResortAreaFact,
  type ResortTransportFact,
} from '../resort'

const RESORTINGS_NAMES = [
  'The Villas at Grand Floridian Resort & Spa',
  'Grand Floridian Resort & Spa',
  'Polynesian Village Resort',
  'Bay Lake Tower at Contemporary Resort',
  'BoardWalk Inn',
  'BoardWalk Villas',
  'Beach Club Villas',
  'Beach Club Resort',
  'Yacht Club Resort',
  'Contemporary Resort',
  'Boulder Ridge Villas at Wilderness Lodge',
  'Wilderness Lodge',
  'Copper Creek Villas & Cabins at Wilderness Lodge',
  'Polynesian Villas & Bungalows',
  'Riviera Resort',
  'Lakeshore Lodge',
  'Animal Kingdom Lodge',
  'Animal Kingdom Villas - Kidani Village',
  'Old Key West Resort',
  'Saratoga Springs Resort & Spa',
  'Animal Kingdom Villas - Jambo House',
  'Caribbean Beach Resort',
  'Port Orleans Resort - Riverside',
  'Port Orleans Resort - French Quarter',
  'Coronado Springs Resort',
  'Art of Animation Resort',
  'Pop Century Resort',
  'All-Star Music Resort',
  'All-Star Movies Resort',
  'All-Star Sports Resort',
  'The Campsites at Fort Wilderness Resort',
]

/** The seed in migration 0032, read from the SQL itself so the test and the migration cannot drift apart. */
function seeded(): { resorts: Resort[]; aliases: ResortAlias[] } {
  const sql = readFileSync(new URL('../../../drizzle/0032_resorts_and_raw_pulls.sql', import.meta.url), 'utf8')
  const unquote = (v: string) => v.slice(1, -1).replace(/''/g, "'")
  const resorts = [...sql.matchAll(/\(('[^']+'), '(wdw|uor)', '(disney|universal)', ('(?:[^']|'')+'), '([a-z_]+)', (true|false)\)/g)].map((m) =>
    parseResort({ id: unquote(m[1]!), destination: m[2], brand: m[3], name: unquote(m[4]!), tier: m[5], dvc: m[6] === 'true' }),
  )
  const aliases = [...sql.matchAll(/\('(any|[a-z_]+)', ('(?:[^']|'')+'), '([a-z0-9-]+)'\)/g)].map((m) => ({ source: m[1]!, alias: unquote(m[2]!), resortId: m[3]! }))
  return { resorts, aliases }
}

describe('the resort list (migration 0032)', () => {
  const catalogue = seeded()

  it('holds every Disney resort resortings.com prices, the Fort Wilderness cabins, and Universal\'s 11 hotels', () => {
    expect(catalogue.resorts.filter((r) => r.brand === 'disney')).toHaveLength(32)
    expect(catalogue.resorts.filter((r) => r.brand === 'universal')).toHaveLength(11)
    expect(new Set(catalogue.resorts.map((r) => r.id)).size).toBe(43)
  })

  it('places each of resortings.com\'s 31 names on exactly one resort', () => {
    const placed = RESORTINGS_NAMES.map((n) => resolveResort('resortings', n, catalogue)?.id)
    expect(placed.every((id) => id !== undefined)).toBe(true)
    expect(new Set(placed).size).toBe(31)
    expect(unmatchedNames('resortings', RESORTINGS_NAMES, catalogue)).toEqual([])
  })

  it('never gives two resorts the same normalised name', () => {
    const keys = catalogue.resorts.map((r) => normaliseResortName(r.name))
    expect(new Set(keys).size).toBe(keys.length)
  })

  it('places a DVC broker\'s spellings', () => {
    expect(resolveResort('dvc_rental_store', "Disney's Polynesian Villas", catalogue)?.id).toBe('wdw-polynesian-villas')
    expect(resolveResort('dvc_rental_store', 'Beach Club Villas', catalogue)?.id).toBe('wdw-beach-club-villas')
  })

  it('puts Express Unlimited on no hotel the domain does not know', () => {
    const sql = readFileSync(new URL('../../../drizzle/0032_resorts_and_raw_pulls.sql', import.meta.url), 'utf8')
    const perkIds = [...sql.matchAll(/\('(uor-[a-z-]+)', 'express_unlimited'/g)].map((m) => m[1])
    expect(perkIds.sort()).toEqual(['uor-hard-rock', 'uor-portofino-bay', 'uor-royal-pacific'])
    expect(perkIds.every((id) => catalogue.resorts.some((r) => r.id === id && r.tier === 'signature'))).toBe(true)
  })

  it('keeps the villas deluxe with dvc set, so Disney\'s three published tiers still cover them', () => {
    const villas = catalogue.resorts.filter((r) => r.dvc)
    expect(villas).toHaveLength(14)
    expect(villas.every((r) => r.tier === 'deluxe' && r.brand === 'disney')).toBe(true)
  })
})

describe('matching a name', () => {
  const pop: Resort = { id: 'wdw-pop-century', destination: 'wdw', brand: 'disney', name: "Disney's Pop Century Resort", tier: 'value', dvc: false }
  const aoa: Resort = { id: 'wdw-art-of-animation', destination: 'wdw', brand: 'disney', name: "Disney's Art of Animation Resort", tier: 'value', dvc: false }
  const catalogue = { resorts: [pop, aoa], aliases: [{ source: 'some_broker', alias: 'POP', resortId: 'wdw-pop-century' }] }

  it('reads past the owner\'s prefix, "Resort", "&", dashes, curly quotes and case', () => {
    expect(normaliseResortName("Disney’s Port Orleans Resort – French Quarter")).toBe(normaliseResortName('Port Orleans Resort - French Quarter'))
    expect(normaliseResortName('Saratoga Springs Resort & Spa')).toBe('saratoga springs and spa')
    expect(resolveResort('typed', 'pop century', catalogue)?.id).toBe('wdw-pop-century')
  })

  it('reads the resort list once however many names it is asked', () => {
    // Find asks for every kept rate at every resort; reducing the whole list each time took seconds.
    let reads = 0
    const counted = [pop, aoa].map((r) => Object.defineProperty({ ...r }, 'name', { enumerable: true, get: () => ((reads += 1), r.name) }))
    const list = { resorts: counted, aliases: catalogue.aliases }
    for (let i = 0; i < 100; i++) expect(canonicalStay(i % 2 === 0 ? 'Pop Century' : 'Art of Animation', 'resortings', list)).toBe(i % 2 === 0 ? 'resort:wdw-pop-century' : 'resort:wdw-art-of-animation')
    expect(reads).toBe(2)
  })

  it('uses an alias only for its own source, or for any source', () => {
    expect(resolveResort('some_broker', 'POP', catalogue)?.id).toBe('wdw-pop-century')
    expect(resolveResort('another', 'POP', catalogue)).toBeNull()
  })

  it('leaves a name nothing matches unmatched rather than guessing', () => {
    expect(resolveResort('typed', 'Pop', catalogue)).toBeNull()
    expect(unmatchedNames('typed', ['Pop', 'all', 'tier:value', 'Art of Animation'], catalogue)).toEqual(['Pop'])
  })

  it('refuses when two resorts share a name, rather than pick one', () => {
    const twin = { ...aoa, id: 'wdw-pop-twin', name: 'Pop Century Resort' }
    expect(() => resolveResort('typed', 'Pop Century', { resorts: [pop, twin], aliases: [] })).toThrow(ResortError)
  })

  it('gives a stay its canonical key', () => {
    expect(canonicalStay('all', 'x', catalogue)).toBe('all')
    expect(canonicalStay('tier:value', 'x', catalogue)).toBe('tier:value')
    expect(canonicalStay(' Pop Century ', 'typed', catalogue)).toBe('resort:wdw-pop-century')
    expect(canonicalStay('Somewhere New', 'typed', catalogue)).toBe('Somewhere New')
  })
})

describe('a resort\'s own rules', () => {
  const base: Resort = { id: 'uor-cabana-bay', destination: 'uor', brand: 'universal', name: 'Universal Cabana Bay Beach Resort', tier: 'value', dvc: false }

  it('holds a tier to its brand\'s ladder', () => {
    expect(() => validateResort(base)).not.toThrow()
    expect(() => validateResort({ ...base, tier: 'moderate' })).toThrow(ResortError)
    expect(() => validateResort({ ...base, brand: 'disney' })).toThrow(ResortError)
    expect(() => validateResort({ ...base, dvc: true })).toThrow(ResortError)
    expect(() => validateResort({ ...base, id: 'Cabana Bay' })).toThrow(ResortError)
  })

  it('says each brand\'s tiers in its own words', () => {
    expect(tierWords('universal', 'signature')).toBe('Signature Collection')
    expect(tierWords('disney', 'campground')).toBe('Campground')
  })

  it('refuses a stored row that is not a resort', () => {
    expect(() => parseResort({ ...base, tier: 'luxury' })).toThrow()
    expect(() => parseResort({ ...base, destination: 'dlr' })).toThrow()
  })
})

describe('where a resort is and how it reaches the parks (D68, proposed)', () => {
  const on = { source: 'test', sourceUrl: 'https://example.com/', observedOn: '2026-11-28' }
  const pop: Resort = { id: 'wdw-pop-century', destination: 'wdw', brand: 'disney', name: "Disney's Pop Century Resort", tier: 'value', dvc: false }
  const poly: Resort = { id: 'wdw-polynesian-village', destination: 'wdw', brand: 'disney', name: "Disney's Polynesian Village Resort", tier: 'deluxe', dvc: false }
  const cabana: Resort = { id: 'uor-cabana-bay', destination: 'uor', brand: 'universal', name: 'Universal Cabana Bay Beach Resort', tier: 'value', dvc: false }
  const areas: ResortAreaFact[] = [
    { resortId: pop.id, area: 'epcot', ...on },
    { resortId: poly.id, area: 'magic_kingdom', ...on },
  ]
  const transport: ResortTransportFact[] = [
    { resortId: poly.id, mode: 'boat', place: 'magic_kingdom', transfers: 0, ...on },
    { resortId: poly.id, mode: 'monorail', place: 'magic_kingdom', transfers: 0, ...on },
    { resortId: poly.id, mode: 'monorail', place: 'magic_kingdom', transfers: 0, ...on, source: 'other' },
    { resortId: poly.id, mode: 'monorail', place: 'epcot', transfers: 1, ...on },
    { resortId: pop.id, mode: 'skyliner', place: 'epcot', transfers: 0, ...on },
    { resortId: pop.id, mode: 'skyliner', place: 'hollywood_studios', transfers: 0, ...on },
  ]
  const placed = placeResorts([pop, poly, cabana], { areas, transport })

  it('places each resort once, a way two sources name listed once, monorail before boat', () => {
    expect(placed.map((p) => p.area)).toEqual(['epcot', 'magic_kingdom', null])
    expect(placed[1]!.ways).toEqual([
      { mode: 'monorail', place: 'epcot', transfers: 1 },
      { mode: 'monorail', place: 'magic_kingdom', transfers: 0 },
      { mode: 'boat', place: 'magic_kingdom', transfers: 0 },
    ])
    expect(placed[2]!.ways).toEqual([])
    expect(waysInWords(placed[1]!.ways)).toBe('Monorail to Epcot (1 change), Monorail to Magic Kingdom, Boat to Magic Kingdom')
  })

  it('narrows by area, transport to a park, brand and tier; a resort no source placed is in no area', () => {
    expect(inArea(placed[2]!, ['epcot', 'magic_kingdom'])).toBe(false)
    expect(byTransport(placed[0]!, ['skyliner'])).toBe(true)
    expect(byTransport(placed[0]!, ['skyliner'], 'magic_kingdom')).toBe(false)
    expect(byTransport(placed[1]!, ['monorail'], 'epcot')).toBe(true)
    expect(byTransport(placed[1]!, ['monorail'], 'epcot', 0)).toBe(false)
    expect(narrowResorts(placed, { areas: ['magic_kingdom'] }).map((p) => p.resort.id)).toEqual([poly.id])
    expect(narrowResorts(placed, { modes: ['monorail', 'skyliner'] }).map((p) => p.resort.id)).toEqual([pop.id, poly.id])
    expect(narrowResorts(placed, { modes: ['monorail', 'skyliner'], place: 'epcot', maxTransfers: 0 }).map((p) => p.resort.id)).toEqual([pop.id])
    expect(narrowResorts(placed, { modes: ['skyliner'], place: 'hollywood_studios' }).map((p) => p.resort.id)).toEqual([pop.id])
    expect(narrowResorts(placed, { brands: ['universal'] }).map((p) => p.resort.id)).toEqual([cabana.id])
    expect(narrowResorts(placed, { tiers: ['value'] }).map((p) => p.resort.id)).toEqual([pop.id, cabana.id])
    expect(narrowResorts(placed, {})).toHaveLength(3)
  })

  it('refuses an area on a Universal hotel, a park off the resort\'s own brand, and two areas for one resort', () => {
    expect(() => placeResorts([cabana], { areas: [{ resortId: cabana.id, area: 'epcot', ...on }], transport: [] })).toThrow(ResortError)
    expect(() => placeResorts([pop], { areas: [], transport: [{ resortId: pop.id, mode: 'walk', place: 'citywalk', transfers: 0, ...on }] })).toThrow(ResortError)
    expect(() => placeResorts([pop], { areas: [...areas, { resortId: pop.id, area: 'espn', ...on }], transport: [] })).toThrow(ResortError)
  })

  it('refuses a stored row with a mode or place it does not know', () => {
    expect(() => parseResortTransport({ resortId: pop.id, mode: 'bus', place: 'epcot', transfers: 0, ...on })).toThrow()
    expect(() => parseResortTransport({ resortId: pop.id, mode: 'boat', place: 'epcot', transfers: 3, ...on })).toThrow()
    expect(() => parseResortArea({ resortId: pop.id, area: 'downtown', ...on })).toThrow()
  })
})

describe('the areas and ways in migration 0035 (D68, proposed)', () => {
  const catalogue = seeded()
  const sql = readFileSync(new URL('../../../drizzle/0035_resort_areas_and_transport.sql', import.meta.url), 'utf8')
  const areas = [...sql.matchAll(/\('([a-z0-9-]+)', '([a-z_]+)', '([a-z]+)', '([^']+)', '(\d{4}-\d{2}-\d{2})'\)/g)].map((m) =>
    parseResortArea({ resortId: m[1], area: m[2], source: m[3], sourceUrl: m[4], observedOn: m[5] }),
  )
  const transport = [...sql.matchAll(/\('([a-z0-9-]+)', '([a-z]+)', '([a-z_]+)', (\d), '([a-z]+)', '([^']+)', '(\d{4}-\d{2}-\d{2})'\)/g)].map((m) =>
    parseResortTransport({ resortId: m[1], mode: m[2], place: m[3], transfers: Number(m[4]), source: m[5], sourceUrl: m[6], observedOn: m[7] }),
  )
  const placed = placeResorts(catalogue.resorts, { areas, transport })
  const ids = (n: Parameters<typeof narrowResorts>[1]) => narrowResorts(placed, n).map((p) => p.resort.id).sort()

  it('places every Disney resort in exactly one area and no Universal hotel in any', () => {
    expect(areas).toHaveLength(32)
    expect(placed.filter((p) => p.resort.brand === 'disney').every((p) => p.area !== null)).toBe(true)
    expect(placed.filter((p) => p.resort.brand === 'universal').every((p) => p.area === null)).toBe(true)
  })

  it('names only resorts the list knows, each fact with an https page and the day it was read', () => {
    const known = new Set(catalogue.resorts.map((r) => r.id))
    expect(transport.length).toBeGreaterThan(50)
    expect([...areas, ...transport].every((f) => known.has(f.resortId) && f.sourceUrl.startsWith('https://') && f.observedOn === '2026-11-28')).toBe(true)
  })

  it('answers "on the monorail to Magic Kingdom" with the six resorts on the loop', () => {
    expect(ids({ modes: ['monorail'], place: 'magic_kingdom' })).toEqual([
      'wdw-bay-lake-tower',
      'wdw-contemporary',
      'wdw-grand-floridian',
      'wdw-grand-floridian-villas',
      'wdw-polynesian-village',
      'wdw-polynesian-villas',
    ])
  })

  it('answers "on the Skyliner" with its four resorts, and "walk to Epcot" with the Epcot area\'s five', () => {
    expect(ids({ modes: ['skyliner'] })).toEqual(['wdw-art-of-animation', 'wdw-caribbean-beach', 'wdw-pop-century', 'wdw-riviera'])
    expect(ids({ modes: ['walk'], place: 'epcot' })).toEqual(['wdw-beach-club', 'wdw-beach-club-villas', 'wdw-boardwalk-inn', 'wdw-boardwalk-villas', 'wdw-yacht-club'])
  })

  it('keeps buses-only resorts with no ways, and Epic Universe\'s walking hotels', () => {
    expect(placed.find((p) => p.resort.id === 'wdw-all-star-movies')!.ways).toEqual([])
    expect(ids({ modes: ['walk'], place: 'epic_universe' })).toEqual(['uor-helios-grand', 'uor-stella-nova', 'uor-terra-luna'])
  })
})
