import { describe, expect, it } from 'vitest'
import {
  DVC_ROOM_KIND_OF,
  DVC_ROOM_TYPES,
  DvcSkuError,
  TripDataError,
  dvcAvailabilitySummary,
  dvcCalendarUrl,
  dvcPerPointSpread,
  dvcPointCostRows,
  dvcRatePerPointCents,
  dvcStayOfUrl,
  dvcNightDetail,
  dvcNightDetailWords,
  dvcOpennessByResort,
  parseDvcAvailability,
  parseDvcSku,
} from '@/domain'

// Hand-written from the response shape Josh's script reads: the host is not
// reachable from the build sandbox, so these SKUs are illustrative.
const ANSWER = {
  data: {
    'BLT-STU-SV-0601': { availabilityLevel: 'high', pointCost: 22, rentalCost: { standard: 484, resortCode: 'BLT' } },
    'BLT-1BR-LV': { availabilityLevel: 'none', pointCost: 40, rentalCost: { standard: 880, resortCode: 'BLT' } },
    'RVA-TSTU-PV': { availabilityLevel: 'low', pointCost: '14', resortCode: 'RVA', rentalCost: { standard: '308' } },
    'AKV2-2BR-SV': { availabilityLevel: 'medium', pointCost: 56, rentalCost: { standard: 1232, resortCode: 'AKV2' } },
    'WCC-CAB': { availabilityLevel: 'high', pointCost: 120, rentalCost: { standard: 2640, resortCode: 'WCC' } },
    'POLYV-BUNG-LV': { availabilityLevel: 'high', pointCost: 200, rentalCost: { standard: 4400, resortCode: 'POLYV' } },
    'XYZ-STU-SV': { availabilityLevel: 'high', pointCost: 20, rentalCost: { standard: 440, resortCode: 'XYZ' } },
    'BCV-STU-SV': { availabilityLevel: 'high', pointCost: 20 },
    'AUL-STU-SV': 'not a row',
  },
}

describe('a DVC SKU', () => {
  it('names its room type in a segment, mid-SKU or at the end', () => {
    expect(parseDvcSku('BLT-STU-SV-0601').roomType).toBe('STU')
    expect(parseDvcSku('WCC-CAB').roomType).toBe('CAB')
    expect(parseDvcSku('RVA-TSTU-PV').roomType).toBe('TSTU')
  })

  it('is refused by name when the room type is not one Ballast knows, never read as UNK', () => {
    expect(() => parseDvcSku('POLYV-BUNG-LV')).toThrow(DvcSkuError)
    expect(() => parseDvcSku('POLYV-BUNG-LV')).toThrow(/POLYV-BUNG-LV/)
    expect(() => parseDvcSku('STUDIO')).toThrow(DvcSkuError)
  })

  it('gives a room type a kind for the filter only where its code spells the size', () => {
    for (const t of DVC_ROOM_TYPES) expect(DVC_ROOM_KIND_OF[t]).not.toBeUndefined()
    expect(DVC_ROOM_KIND_OF.DUO).toBe('studio')
    expect(DVC_ROOM_KIND_OF['3BR']).toBe('3br')
    expect(DVC_ROOM_KIND_OF['2BRL']).toBe('2br')
    expect(DVC_ROOM_KIND_OF.STUS).toBe('studio')
    expect(DVC_ROOM_KIND_OF.PENT).toBeNull()
    expect(DVC_ROOM_KIND_OF.TH).toBeNull()
  })

  it('reads the codes first seen in the API answer, longest first', () => {
    expect(parseDvcSku('AKK-2BRL-SAV').roomType).toBe('2BRL')
    expect(parseDvcSku('CCV-2BRLS-STD').roomType).toBe('2BRLS')
    expect(parseDvcSku('CCV-STUS-STD').roomType).toBe('STUS')
    expect(parseDvcSku('VDH-DSTU-GAR').roomType).toBe('DSTU')
    expect(parseDvcSku('RR-TST-PRE').roomType).toBe('TST')
    expect(parseDvcSku('POL-PENT-TP').roomType).toBe('PENT')
    expect(parseDvcSku('POL-BUN-PRE').roomType).toBe('BUN')
    expect(parseDvcSku('SS-TH-STD').roomType).toBe('TH')
    expect(parseDvcSku('VB-INN-OCN').roomType).toBe('INN')
    expect(parseDvcSku('AUL-HOT-STD').roomType).toBe('HOT')
  })
})

describe('the calendar question', () => {
  it('asks for the nights slept, sending the check-out morning as the end date', () => {
    expect(dvcCalendarUrl({ firstNight: '2027-06-01', lastNight: '2027-06-07' })).toBe(
      'https://api.keyholdervacations.com/v2/dvc/availability/calendar?startDate=2027-06-01&endDate=2027-06-08',
    )
    expect(dvcCalendarUrl({ firstNight: '2027-02-27', lastNight: '2027-02-27' })).toContain('startDate=2027-02-27&endDate=2027-02-28')
    const url = new URL(dvcCalendarUrl({ firstNight: '2027-06-01', lastNight: '2027-06-07', resorts: ['BLT', 'RVA'], roomTypes: ['STU', '1BR'], occupancy: 4 }))
    expect(url.searchParams.get('resorts')).toBe('BLT,RVA')
    expect(url.searchParams.get('roomTypes')).toBe('STU,1BR')
    expect(url.searchParams.get('occupancy')).toBe('4')
  })

  it('refuses a backwards or long stay, an unknown resort and a bad guest count', () => {
    expect(() => dvcCalendarUrl({ firstNight: '2027-06-08', lastNight: '2027-06-01' })).toThrow(TripDataError)
    expect(() => dvcCalendarUrl({ firstNight: '2027-06-01', lastNight: '2027-07-02' })).toThrow(TripDataError)
    expect(() => dvcCalendarUrl({ firstNight: '2027-06-01', lastNight: '2027-07-01' })).not.toThrow()
    expect(() => dvcCalendarUrl({ firstNight: '2027-06-01', lastNight: '2027-06-07', resorts: ['XYZ'] })).toThrow(TripDataError)
    expect(() => dvcCalendarUrl({ firstNight: '2027-06-01', lastNight: '2027-06-07', occupancy: 0 })).toThrow(TripDataError)
  })

  it('reads back the nights an asked address covers, including addresses kept before this fix', () => {
    expect(dvcStayOfUrl(dvcCalendarUrl({ firstNight: '2027-02-27', lastNight: '2027-03-05' }))).toEqual({
      firstNight: '2027-02-27',
      lastNight: '2027-03-05',
      checkOut: '2027-03-06',
      nights: 7,
    })
    expect(dvcStayOfUrl('https://api.keyholdervacations.com/v2/dvc/availability/calendar?startDate=2027-02-27&endDate=2027-02-27')).toMatchObject({ nights: 0 })
    expect(dvcStayOfUrl('https://api.keyholdervacations.com/v2/dvc/availability/calendar')).toBeNull()
    expect(dvcStayOfUrl('not an address')).toBeNull()
  })
})

describe('reading an answer', () => {
  const read = parseDvcAvailability(ANSWER)

  it('reads each SKU it can, with points, price and availability', () => {
    expect(read.rows.map((r) => r.sku.sku)).toEqual(['BLT-STU-SV-0601', 'BLT-1BR-LV', 'RVA-TSTU-PV', 'AKV2-2BR-SV', 'WCC-CAB'])
    const riviera = read.rows.find((r) => r.sku.sku === 'RVA-TSTU-PV')
    expect(riviera).toMatchObject({ resortCode: 'RVA', points: 14, standardDollars: 308, available: true })
    expect(read.rows.find((r) => r.sku.sku === 'BLT-1BR-LV')?.available).toBe(false)
  })

  it('lists every SKU it cannot read, with why, rather than dropping it', () => {
    expect(read.unknown).toEqual([
      { sku: 'POLYV-BUNG-LV', why: 'it names no room type Ballast knows' },
      { sku: 'XYZ-STU-SV', why: 'its resort code XYZ is not one Ballast knows' },
      { sku: 'BCV-STU-SV', why: 'it names no resort' },
      { sku: 'AUL-STU-SV', why: 'its row is not shaped like the others' },
    ])
  })

  it('refuses an answer with no data object', () => {
    expect(() => parseDvcAvailability({ error: 'Forbidden' })).toThrow(TripDataError)
    expect(() => parseDvcAvailability([])).toThrow(TripDataError)
  })

  it('sums up room types, resorts and levels for the test on Data collection', () => {
    const s = dvcAvailabilitySummary(read)
    expect(s.skus).toBe(9)
    expect(s.available).toBe(4)
    expect(s.roomTypes.map((t) => [t.roomType, t.skus, t.available])).toEqual([
      ['STU', 1, 1],
      ['TSTU', 1, 1],
      ['1BR', 1, 0],
      ['2BR', 1, 1],
      ['CAB', 1, 1],
    ])
    expect(s.resorts.map((r) => r.name)).toEqual(['Animal Kingdom - Kidani Village', 'Bay Lake Tower', 'Riviera Resort', 'Wilderness Lodge - Copper Creek'])
    expect(s.levels).toEqual(['high', 'low', 'medium', 'none'])
    expect(s.unknown).toHaveLength(4)
  })
})

describe('points against price', () => {
  const read = parseDvcAvailability(ANSWER)

  it('divides each rental by its points and prices the points at the household rate', () => {
    const rows = dvcPointCostRows(read, 2_100)
    const riviera = rows.find((r) => r.sku === 'RVA-TSTU-PV')
    expect(riviera).toMatchObject({ resortName: 'Riviera Resort', roomWords: 'Tower studio', points: 14, rentalCents: 30_800, perPointCents: 2_200, atRateCents: 29_400 })
    expect(rows.map((r) => r.resortName)).toEqual(['Animal Kingdom - Kidani Village', 'Bay Lake Tower', 'Bay Lake Tower', 'Riviera Resort', 'Wilderness Lodge - Copper Creek'])
  })

  it('gives the spread of a point across rooms with both figures', () => {
    expect(dvcPerPointSpread(dvcPointCostRows(read, 2_100))).toEqual({ rooms: 5, lowCents: 2_200, medianCents: 2_200, highCents: 2_200 })
    expect(dvcPerPointSpread([])).toBeNull()
  })

  it("takes the household's own rate a point, or Ballast's usual one", () => {
    expect(dvcRatePerPointCents([{ key: 'dvc_per_point', label: 'DVC rental, per point', amountCents: 2_100, unit: 'per_point', asOf: '2026-11-29', sourceUrl: null }])).toBe(2_100)
    expect(dvcRatePerPointCents([])).toBe(2_400)
  })

  it('knows Aulani by the code the API puts on its rows', () => {
    const aulani = parseDvcAvailability({ data: { 'AUL-1BR-POOL': { availabilityLevel: 'high', pointCost: 30, rentalCost: { standard: 660, resortCode: 'AULV' } } } })
    expect(aulani.unknown).toEqual([])
    expect(aulani.rows[0]!.resortCode).toBe('AULV')
  })
})

describe('the rooms and resorts first seen in the API answer', () => {
  it('reads Grand Californian by the code the API puts on its rows', () => {
    const read = parseDvcAvailability({ data: { 'GCV-STU-STD': { availabilityLevel: 'none', pointCost: 40, rentalCost: { standard: 960, resortCode: 'GCAL' } } } })
    expect(read.unknown).toEqual([])
    expect(read.rows[0]!.resortCode).toBe('GCAL')
  })
})

describe('how open each resort is', () => {
  it('counts rooms not at none, and partial ones, per resort, Orlando first and most open first', () => {
    const read = parseDvcAvailability({
      data: {
        'BLT-STU-STD': { availabilityLevel: 'high', pointCost: 22, rentalCost: { standard: 528, resortCode: 'BLT' } },
        'BLT-1BR-STD': { availabilityLevel: 'none', pointCost: 44, rentalCost: { standard: 1056, resortCode: 'BLT' } },
        'BLT-2BR-STD': { availabilityLevel: 'partial', pointCost: 57, rentalCost: { standard: 1368, resortCode: 'BLT' } },
        'SS-STU-STD': { availabilityLevel: 'low', pointCost: 18, rentalCost: { standard: 432, resortCode: 'SSR' } },
        'AUL-STU-STD': { availabilityLevel: 'high', pointCost: 17, rentalCost: { standard: 408, resortCode: 'AULV' } },
        'XYZ-STU-STD': { availabilityLevel: 'high', pointCost: 17, rentalCost: { standard: 408, resortCode: 'XYZ' } },
      },
    })
    expect(dvcOpennessByResort(read)).toEqual([
      { name: 'Saratoga Springs', orlando: true, rooms: 1, open: 1, partial: 0, share: 1 },
      { name: 'Bay Lake Tower', orlando: true, rooms: 3, open: 2, partial: 1, share: 0.67 },
      { name: 'Aulani', orlando: false, rooms: 1, open: 1, partial: 0, share: 1 },
    ])
  })
})

describe('whether an answer lists each night (D74)', () => {
  it('finds none in the shape seen so far: one level per room for the whole stay', () => {
    const d = dvcNightDetail(ANSWER)
    expect(d).toEqual({ listsNights: false, dates: 0, where: null })
    expect(dvcNightDetailWords(d)).toBe('Lists each night: no, one level per room for the whole stay')
    expect(dvcNightDetail(null)).toEqual({ listsNights: false, dates: 0, where: null })
    expect(dvcNightDetail({ nights: { '2027-01-01': 'high' } })).toEqual({ listsNights: false, dates: 0, where: null })
  })

  it('finds an object keyed by night, with SKUs shortened', () => {
    const answer = {
      data: {
        'BLT-STU-SV': { availabilityLevel: 'partial', nights: { '2027-01-01': { level: 'high' }, '2027-01-02': { level: 'none' } } },
        'RVA-TSTU-PV': { availabilityLevel: 'high', nights: { '2027-01-02': { level: 'high' }, '2027-01-03T00:00:00Z': { level: 'high' } } },
      },
    }
    const d = dvcNightDetail(answer)
    expect(d).toEqual({ listsNights: true, dates: 3, where: 'data.<SKU>.nights.<date>' })
    expect(dvcNightDetailWords(d)).toBe('Lists each night: yes (3 dates, at data.<SKU>.nights.<date>)')
  })

  it('finds an array of entries naming a night beside a level', () => {
    const answer = {
      data: {
        'BLT-STU-SV': {
          availabilityLevel: 'partial',
          calendar: [
            { date: '2027-01-01', availabilityLevel: 'high' },
            { date: '2027-01-02', availabilityLevel: 'none' },
          ],
        },
      },
    }
    expect(dvcNightDetail(answer)).toEqual({ listsNights: true, dates: 2, where: 'data.<SKU>.calendar[].date' })
  })

  it('finds data keyed by night first, and passes over dates that are not nights', () => {
    expect(dvcNightDetail({ data: { '2027-01-01': { 'BLT-STU-SV': { availabilityLevel: 'high' } } } })).toMatchObject({ listsNights: true, dates: 1, where: 'data.<date>' })
    // A date on its own, or in a list with nothing about the night, is not night-by-night detail.
    const stamped = { data: { 'BLT-STU-SV': { availabilityLevel: 'high', updatedAt: '2026-11-29T10:00:00Z', notes: [{ date: '2026-11-29', by: 'system' }] } } }
    expect(dvcNightDetail(stamped).listsNights).toBe(false)
  })
})
