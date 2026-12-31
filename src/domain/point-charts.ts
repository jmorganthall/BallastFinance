/**
 * Disney's points charts (D66, proposed): the free, public charts that say
 * how many Disney Vacation Club points a night costs, resort by resort and
 * night by night. Ballast reads them to shape a month's or a week's
 * average price into a price for each night (night-cost.ts): a Saturday or
 * a holiday week costs more points, so it costs more money.
 *
 * Two layouts, both PDFs, read here from the text items a PDF reader
 * hands back with their positions ({page, x, y, str}; y grows up the page,
 * as PDF coordinates do). The reading itself is in src/server/pdf-items.ts;
 * everything here is pure.
 *
 *   dvc         One chart per DVC resort, one page. Room types across the
 *               top, each with view columns. Under "TRAVEL PERIODS", seven
 *               or so blocks, each three rows ("SUN—THU", "FRI—SAT",
 *               "WEEKLY") of one number per column, with one to three date
 *               ranges ("Feb 16 - Mar 20") stacked in a label cell to the
 *               left, centred on the block. Read plainly, the labels come
 *               out away from their rows, so a label belongs to the block
 *               whose rows sit beside it on the page.
 *   collection  Disney Collection Exchange: Disney's own hotels, a PDF per
 *               tier, each resort over several pages of four months. A row
 *               per day of the month: "1-Jan 29 38 34 1-Feb 22 28 27 ...",
 *               a day-month token then one number per room column. A day a
 *               month lacks is left out, so the token is read before each
 *               group, never a fixed position.
 *
 * Every chart is checked before it can be kept. A DVC chart: each WEEKLY
 * figure is 5 × SUN—THU + 2 × FRI—SAT, every row has the same number of
 * columns, and every day of the year falls in exactly one block. A
 * collection chart: every day of the year once, every row the same width.
 * A chart with any failed check is shown with its failures and cannot be
 * kept: a misread chart would move every price it touched.
 *
 * Columns are kept by their index. The column labels (rotated text in the
 * collection charts) come out of a PDF in an unreliable order, so a label
 * is attached by position when one is near, and nothing depends on it.
 * Shaping uses column 0, the cheapest standard room.
 *
 * Nothing here does I/O.
 */

import { z } from 'zod'
import { addDays, compareDates, weekdayOf, type CivilDate } from './dates'
import { normaliseResortName, resolveResort, type Resort, type ResortAlias } from './resort'

/** One piece of text on a PDF page, where the PDF put it. */
export interface PdfTextItem {
  /** 1-based. */
  page: number
  x: number
  y: number
  str: string
}

export type PointChartKind = 'dvc' | 'collection'

/** The raw layer's source key for every points chart. */
export const POINTS_SOURCE = 'dvc_points'
export const POINTS_CREDIT = { text: "Points charts from Disney Vacation Club", url: 'https://disneyvacationclub.disney.go.com/' }

export interface ChartColumn {
  index: number
  /** Whatever header text sits over the column, best effort; never relied on. */
  label: string | null
}

export interface ChartNightPoints {
  /** The night that starts on this date. */
  date: CivilDate
  /** Points per column, by column index. */
  points: number[]
}

export interface ChartResort {
  /** The resort's name as the chart writes it. */
  sourceName: string
  year: number
  columns: ChartColumn[]
  /** Every night the chart prices, in date order. */
  nights: ChartNightPoints[]
}

export interface ParsedPointChart {
  kind: PointChartKind
  resorts: ChartResort[]
  /** Every check that failed, in words. Any at all and the chart cannot be kept. */
  failures: string[]
}

// ---------------------------------------------------------------- the charts Ballast reads

export interface PointChartAddress {
  url: string
  kind: PointChartKind
  year: number
}

const DVC_2027 = 'https://documents.disneyvacationclub.com/vision-dam/digital/parks-platform/parks-standard-assets/disney-vacation-club/points/'
const DVC_2026 = 'https://documents.disneyvacationclub.com/media/dvc/catalog/resorts/dvc-resorts/'
const COLLECTION = 'https://documents.disneyvacationclub.com/vision-dam/digital/parks-platform/parks-global-assets/disney-vacation-club/guest-services/points-chart/'

/**
 * Disney's own addresses for the Walt Disney World charts, both years, as
 * its public "Points Charts for Resorts" page links them (read Nov 28,
 * 2026). Never another site's copy.
 */
export const POINT_CHART_ADDRESSES: readonly PointChartAddress[] = [
  ...['2027_BLT', '2027_VWL-BRV', '2027_CFW', '2027_WCC-CCVC', '2027_AKV_AKV2', '2027_BCV', '2027_BWALK', '2027_CLUB-OKW', '2027_POLYV', '2027_RVA', '2027_SSR', '2027_VGF'].map(
    (f) => ({ url: `${DVC_2027}${f}.pdf`, kind: 'dvc' as const, year: 2027 }),
  ),
  ...['2026-BLT', 'VWL-BRV-2026', 'CFW-2026', 'WCC-CCVC-2026', 'AKV-AKV2-2026', 'BCV-2026', 'BWALK-2026', 'CLUB-OKW-2026', 'POLYV-2026', 'RIV-2026', 'SSR-2026', 'VGF-2026'].map(
    (f) => ({ url: `${DVC_2026}${f}.pdf`, kind: 'dvc' as const, year: 2026 }),
  ),
  ...['2027-Web-WDW-Deluxe-Final-3-14-26', '2027-Web-WDW-Final-3-14-26-Moderate', '2027-Web-WDW-Final-3-14-26-Value', '2027-Web-WDW-Final-3-14-26-Fort'].map(
    (f) => ({ url: `${COLLECTION}${f}.pdf`, kind: 'collection' as const, year: 2027 }),
  ),
  ...['2026-Web-WDW-Deluxe-Final-6-25-25', '2026-Web-WDW-Moderate-Final-6-25-25', '2026-Web-WDW-Value-Final-6-25-25', '2026-Web-WDW-Fort-3-28-24'].map(
    (f) => ({ url: `${COLLECTION}${f}.pdf`, kind: 'collection' as const, year: 2026 }),
  ),
]

// ---------------------------------------------------------------- shared helpers

const MONTHS: Record<string, number> = {
  jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, sept: 9, oct: 10, nov: 11, dec: 12,
  january: 1, february: 2, march: 3, april: 4, june: 6, july: 7, august: 8, september: 9, october: 10, november: 11, december: 12,
}

const MONTH_NAMES = 'Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sept?|Oct|Nov|Dec'

function iso(year: number, month: number, day: number): CivilDate {
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`
}

function daysIn(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate()
}

/** Every date of a year, in order. */
export function daysOfYear(year: number): CivilDate[] {
  const out: CivilDate[] = []
  for (let d = iso(year, 1, 1); d.startsWith(String(year)); d = addDays(d, 1)) out.push(d)
  return out
}

/** Friday and Saturday nights are the dear ones on a DVC chart. */
export function isFriSatNight(date: CivilDate): boolean {
  const w = weekdayOf(date)
  return w === 5 || w === 6
}

/** Text items on one line: within this many points of each other's y. */
const LINE_TOLERANCE = 2.5

interface Line {
  y: number
  items: PdfTextItem[]
  text: string
}

/** Items grouped into lines, top of the page first, each line read left to right. */
function linesOf(items: readonly PdfTextItem[]): Line[] {
  const sorted = [...items].filter((i) => i.str.trim() !== '').sort((a, b) => b.y - a.y || a.x - b.x)
  const lines: Line[] = []
  for (const item of sorted) {
    const line = lines.find((l) => Math.abs(l.y - item.y) <= LINE_TOLERANCE)
    if (line) line.items.push(item)
    else lines.push({ y: item.y, items: [item], text: '' })
  }
  for (const l of lines) {
    l.items.sort((a, b) => a.x - b.x)
    l.text = l.items.map((i) => i.str.trim()).join(' ').replace(/\s+/g, ' ')
  }
  return lines.sort((a, b) => b.y - a.y)
}

/** A token of a line with the x of the item it came from. */
interface Token {
  x: number
  y: number
  str: string
}

function tokensOf(items: readonly PdfTextItem[]): Token[] {
  const out: Token[] = []
  for (const i of [...items].sort((a, b) => a.x - b.x)) {
    for (const s of i.str.trim().split(/\s+/)) if (s !== '') out.push({ x: i.x, y: i.y, str: s })
  }
  return out
}

const isCount = (s: string) => /^\d{1,4}$/.test(s)

function median(values: readonly number[]): number | null {
  if (values.length === 0) return null
  const v = [...values].sort((a, b) => a - b)
  const mid = Math.floor(v.length / 2)
  return v.length % 2 === 1 ? v[mid]! : (v[mid - 1]! + v[mid]!) / 2
}

/** "Disney's Polynesian Villas & Bungalows (including ...)" as the chart writes it, from the line above "AT WALT DISNEY WORLD". */
function titleAbove(lines: readonly Line[], at: Line, xFrom: number, xTo: number): string | null {
  const above = lines.filter((l) => l.y > at.y && l.y - at.y <= 60)
  for (const l of [...above].sort((a, b) => a.y - b.y)) {
    const text = l.items.filter((i) => i.x >= xFrom && i.x < xTo).map((i) => i.str.trim()).join(' ').replace(/\s+/g, ' ').trim()
    // A line with no letters (a ® set above the title's last word) is not the title.
    if (/\p{L}/u.test(text) && !/DISNEY COLLECTION EXCHANGE/i.test(text) && !/^\d{4}$/.test(text)) return text
  }
  return null
}

const AT_WDW = 'ATWALTDISNEYWORLD'

/**
 * Where "AT WALT DISNEY WORLD" starts on a line, and every item it spans.
 * Disney's text can come as one item, a word at a time or a letter at a
 * time, in any case ("At Walt Disney World® Resort"), so the line's items
 * are read together with the spaces taken out.
 */
function atWdwIn(line: Line): { start: PdfTextItem; items: PdfTextItem[] }[] {
  const out: { start: PdfTextItem; items: PdfTextItem[] }[] = []
  const its = line.items
  for (let i = 0; i < its.length; i++) {
    let joined = ''
    const span: PdfTextItem[] = []
    for (let j = i; j < its.length && joined.length < AT_WDW.length; j++) {
      joined += its[j]!.str.replace(/\s+/g, '').toUpperCase()
      span.push(its[j]!)
      const k = Math.min(joined.length, AT_WDW.length)
      if (joined.slice(0, k) !== AT_WDW.slice(0, k)) break
    }
    if (joined.startsWith(AT_WDW)) {
      out.push({ start: its[i]!, items: span })
      i += span.length - 1
    }
  }
  return out
}

/** Every item that is part of "AT WALT DISNEY WORLD", so no column label is read from it. */
function atWdwItems(items: readonly PdfTextItem[]): Set<PdfTextItem> {
  return new Set(linesOf(items).flatMap((l) => atWdwIn(l).flatMap((a) => a.items)))
}

// ---------------------------------------------------------------- DVC resort charts

type RowKind = 'sun_thu' | 'fri_sat' | 'weekly'

function rowKindOf(str: string): RowKind | null {
  const s = str.toUpperCase().replace(/[‐-―−-]/g, '-').replace(/\s+/g, '')
  if (s === 'SUN-THU') return 'sun_thu'
  if (s === 'FRI-SAT') return 'fri_sat'
  if (s === 'WEEKLY') return 'weekly'
  return null
}

interface ChartRow {
  kind: RowKind
  y: number
  labelX: number
  numbers: Token[]
}

interface DateRange {
  text: string
  from: CivilDate
  to: CivilDate
}

const RANGE = new RegExp(`(${MONTH_NAMES})[a-z]*\\.?\\s*(\\d{1,2})\\s*[-‐-―−]\\s*(${MONTH_NAMES})[a-z]*\\.?\\s*(\\d{1,2})`, 'gi')

/** The date ranges in one label line, each checked to be real dates in order. */
function rangesIn(text: string, year: number, failures: string[]): DateRange[] {
  const out: DateRange[] = []
  for (const m of text.matchAll(RANGE)) {
    const fm = MONTHS[m[1]!.toLowerCase()]
    const tm = MONTHS[m[3]!.toLowerCase()]
    const fd = Number(m[2])
    const td = Number(m[4])
    if (!fm || !tm || fd < 1 || td < 1 || fd > daysIn(year, fm) || td > daysIn(year, tm)) {
      failures.push(`"${m[0]}" is not a real range of dates in ${year}.`)
      continue
    }
    const from = iso(year, fm, fd)
    const to = iso(year, tm, td)
    if (compareDates(to, from) < 0) {
      failures.push(`"${m[0]}" ends before it starts.`)
      continue
    }
    out.push({ text: m[0], from, to })
  }
  return out
}

interface Region {
  page: number
  xFrom: number
  xTo: number
  title: string | null
}

/** One resort's area of a page: a page with two resort titles side by side is split between them. */
function regionsOf(page: number, items: readonly PdfTextItem[]): Region[] {
  const lines = linesOf(items)
  const ats = lines.flatMap((l) => atWdwIn(l).map((a) => ({ line: l, item: a.start })))
  // Titles at clearly different x are side by side; at about the same x (one above the other) they are one resort's title read twice.
  const distinct = ats.filter((a, i) => ats.findIndex((b) => Math.abs(b.item.x - a.item.x) < 100) === i).sort((a, b) => a.item.x - b.item.x)
  if (distinct.length <= 1) {
    const at = distinct[0]
    return [{ page, xFrom: -Infinity, xTo: Infinity, title: at ? titleAbove(lines, at.line, -Infinity, Infinity) : null }]
  }
  // Where one chart ends and the next begins: the widest empty stretch between one chart's row names and the next's,
  // which falls between the first chart's last column and the next chart's date labels. Without one row-name column per
  // title, half-way between the titles.
  const rowXs = items.filter((i) => rowKindOf(i.str) !== null).map((i) => i.x).sort((a, b) => a - b)
  const clusters = rowXs.filter((x, i) => i === 0 || x - rowXs[i - 1]! > 100)
  const bounds: number[] = []
  for (let i = 1; i < distinct.length; i++) {
    let bound = (distinct[i - 1]!.item.x + distinct[i]!.item.x) / 2
    if (clusters.length === distinct.length) {
      const xs = [...new Set(items.map((it) => it.x).filter((x) => x > clusters[i - 1]! && x < clusters[i]!))].sort((a, b) => a - b)
      let widest = 0
      for (let j = 1; j < xs.length; j++) {
        if (xs[j]! - xs[j - 1]! > widest) {
          widest = xs[j]! - xs[j - 1]!
          bound = (xs[j]! + xs[j - 1]!) / 2
        }
      }
    }
    bounds.push(bound)
  }
  return distinct.map((a, i) => {
    const xFrom = i === 0 ? -Infinity : bounds[i - 1]!
    const xTo = i === distinct.length - 1 ? Infinity : bounds[i]!
    // The title line can start left of "AT WALT DISNEY WORLD", so it is read from the region's edge.
    return { page, xFrom, xTo, title: titleAbove(lines, a.line, xFrom, xTo) }
  })
}

function yearIn(lines: readonly Line[]): number | null {
  for (const l of lines) {
    const m = l.text.match(/^(20\d{2})\b/) ?? l.text.match(/\b(20\d{2})\s+VACATION POINTS/i)
    if (m) return Number(m[1])
  }
  return null
}

/**
 * A DVC resort chart from its positioned text. Each page (or each side of
 * a page that carries two resort titles) is one resort.
 */
export function parseDvcChart(items: readonly PdfTextItem[]): ParsedPointChart {
  const failures: string[] = []
  const resorts: ChartResort[] = []
  const pages = [...new Set(items.map((i) => i.page))].sort((a, b) => a - b)
  for (const page of pages) {
    const onPage = items.filter((i) => i.page === page)
    for (const region of regionsOf(page, onPage)) {
      const regionItems = onPage.filter((i) => i.x >= region.xFrom && i.x < region.xTo)
      const read = readDvcRegion(regionItems, region, failures)
      if (read) resorts.push(read)
    }
  }
  if (resorts.length === 0 && failures.length === 0) failures.push('No points chart could be read from this file.')
  return { kind: 'dvc', resorts, failures }
}

function readDvcRegion(items: readonly PdfTextItem[], region: Region, failures: string[]): ChartResort | null {
  const lines = linesOf(items)
  const rowLabels = lines.flatMap((l) => l.items.map((i) => ({ item: i, kind: rowKindOf(i.str) }))).filter((r): r is { item: PdfTextItem; kind: RowKind } => r.kind !== null)
  if (rowLabels.length === 0) return null // a page with no chart on it (a cover, a legend page)
  const where = `page ${region.page}${region.title ? ` (${region.title})` : ''}`
  const say = (text: string) => failures.push(`${where}: ${text}`)
  if (!region.title) say('the resort\'s name could not be found above "AT WALT DISNEY WORLD".')
  const year = yearIn(lines)
  if (year === null) {
    say('the chart does not say its year.')
    return null
  }

  // Each row: its label, then the numbers to its right on the same line.
  const rows: ChartRow[] = rowLabels
    .map(({ item, kind }) => {
      const line = items.filter((i) => Math.abs(i.y - item.y) <= LINE_TOLERANCE && i.x > item.x)
      return { kind, y: item.y, labelX: item.x, numbers: tokensOf(line).filter((t) => isCount(t.str)) }
    })
    .sort((a, b) => b.y - a.y)
  const width = rows[0]!.numbers.length
  if (width === 0) {
    say('the rows carry no numbers.')
    return null
  }
  for (const r of rows) if (r.numbers.length !== width) say(`a ${r.kind === 'sun_thu' ? 'SUN—THU' : r.kind === 'fri_sat' ? 'FRI—SAT' : 'WEEKLY'} row has ${r.numbers.length} numbers where the first has ${width}.`)

  // Blocks of three rows, top to bottom.
  interface Block {
    sunThu: number[]
    friSat: number[]
    weekly: number[]
    top: number
    bottom: number
    ranges: DateRange[]
  }
  const blocks: Block[] = []
  for (let i = 0; i < rows.length; i += 3) {
    const [a, b, c] = [rows[i], rows[i + 1], rows[i + 2]]
    if (!a || !b || !c || a.kind !== 'sun_thu' || b.kind !== 'fri_sat' || c.kind !== 'weekly') {
      say(`the rows do not come in threes of SUN—THU, FRI—SAT and WEEKLY (at row ${i + 1}).`)
      return null
    }
    const n = (r: ChartRow) => r.numbers.map((t) => Number(t.str))
    blocks.push({ sunThu: n(a), friSat: n(b), weekly: n(c), top: a.y, bottom: c.y, ranges: [] })
  }

  // The weekly check: every column of every block.
  blocks.forEach((b, bi) => {
    for (let c = 0; c < width; c++) {
      const want = 5 * (b.sunThu[c] ?? 0) + 2 * (b.friSat[c] ?? 0)
      if (b.weekly[c] !== want) say(`block ${bi + 1}, column ${c + 1}: WEEKLY is ${b.weekly[c] ?? 'missing'}, but 5 × ${b.sunThu[c]} + 2 × ${b.friSat[c]} is ${want}.`)
    }
  })

  // The label column: left of the row labels, beside the blocks. Each label line goes to the block whose rows it sits beside.
  const labelEdge = Math.min(...rows.map((r) => r.labelX)) - 1
  const pitch = median(blocks.map((b) => (b.top - b.bottom) / 2)) ?? 10
  for (const line of linesOf(items.filter((i) => i.x < labelEdge))) {
    const ranges = rangesIn(line.text, year, failures)
    if (ranges.length === 0) continue
    let best: Block | null = null
    let bestDistance = Infinity
    for (const b of blocks) {
      const d = Math.abs(line.y - (b.top + b.bottom) / 2)
      if (d < bestDistance) {
        best = b
        bestDistance = d
      }
    }
    if (!best || bestDistance > (best.top - best.bottom) / 2 + pitch) {
      say(`the dates "${line.text}" sit beside no block of rows.`)
      continue
    }
    best.ranges.push(...ranges)
  }
  blocks.forEach((b, bi) => {
    if (b.ranges.length === 0) say(`block ${bi + 1} has no dates beside it.`)
  })

  // The coverage check: every day of the year in exactly one block.
  const blockOf = new Map<CivilDate, number[]>()
  blocks.forEach((b, bi) => {
    for (const r of b.ranges) for (let d = r.from; compareDates(d, r.to) <= 0; d = addDays(d, 1)) blockOf.set(d, [...(blockOf.get(d) ?? []), bi])
  })
  const missing = daysOfYear(year).filter((d) => !blockOf.has(d))
  const twice = [...blockOf].filter(([, bs]) => bs.length > 1).map(([d]) => d)
  if (missing.length > 0) say(`${missing.length} ${missing.length === 1 ? 'day is' : 'days are'} in no travel period (first ${missing[0]}).`)
  if (twice.length > 0) say(`${twice.length} ${twice.length === 1 ? 'day is' : 'days are'} in more than one travel period (first ${twice.sort()[0]}).`)

  const nights: ChartNightPoints[] = []
  for (const date of daysOfYear(year)) {
    const bi = blockOf.get(date)?.[0]
    if (bi === undefined) continue
    const b = blocks[bi]!
    nights.push({ date, points: [...(isFriSatNight(date) ? b.friSat : b.sunThu)] })
  }

  // Column labels, best effort: the header text over each column of the first row.
  const first = rows[0]!
  const xs = first.numbers.map((t) => t.x)
  const spacing = median(xs.slice(1).map((x, i) => x - xs[i]!)) ?? 0
  const atWdw = atWdwItems(items)
  const header = items.filter((i) => i.y > first.y + LINE_TOLERANCE && i.y < first.y + 160 && i.x > labelEdge && !atWdw.has(i))
  const columns: ChartColumn[] = xs.map((x, index) => {
    const near = spacing > 0 && new Set(xs).size === xs.length ? header.filter((h) => Math.abs(h.x - x) < spacing / 2).sort((a, b) => b.y - a.y) : []
    const label = near.map((h) => h.str.trim()).join(' ').trim()
    return { index, label: label === '' ? null : label }
  })

  return { sourceName: region.title ?? `page ${region.page}`, year, columns, nights }
}

// ---------------------------------------------------------------- Disney Collection Exchange charts

const DAY_MONTH = new RegExp(`^(\\d{1,2})-(${MONTH_NAMES})[a-z]*\\.?$`, 'i')

/** The year a collection page's month-range label gives: "Jan-Apr 2027", or split as "May Reseration Points -Aug 2027". */
function collectionYear(lines: readonly Line[]): number | null {
  const all = lines.map((l) => l.text).join('\n')
  const m = all.match(new RegExp(`(?:${MONTH_NAMES})[a-z]*[^\\n]{0,60}?-\\s*(?:${MONTH_NAMES})[a-z]*\\.?\\s+(20\\d{2})\\b`, 'i')) ?? all.match(new RegExp(`-\\s*(?:${MONTH_NAMES})[a-z]*\\.?\\s+(20\\d{2})\\b`, 'i'))
  return m ? Number(m[1]) : null
}

/**
 * A Disney Collection Exchange chart from its positioned text: each page
 * names its resort and its months; a resort over several pages is put back
 * together by its name.
 */
export function parseCollectionChart(items: readonly PdfTextItem[]): ParsedPointChart {
  const failures: string[] = []
  interface Building {
    sourceName: string
    year: number
    width: number | null
    columns: ChartColumn[]
    nights: Map<CivilDate, number[]>
  }
  const byName = new Map<string, Building>()
  const pages = [...new Set(items.map((i) => i.page))].sort((a, b) => a - b)
  for (const page of pages) {
    const onPage = items.filter((i) => i.page === page)
    const lines = linesOf(onPage)
    const tokens = lines.flatMap((l) => tokensOf(l.items))
    if (!tokens.some((t) => DAY_MONTH.test(t.str))) continue // no chart on this page
    const at = lines.find((l) => atWdwIn(l).length > 0)
    const name = at ? titleAbove(lines, at, -Infinity, Infinity) : null
    const where = `page ${page}${name ? ` (${name})` : ''}`
    if (!name) {
      failures.push(`${where}: the resort's name could not be found above "AT WALT DISNEY WORLD".`)
      continue
    }
    const year = collectionYear(lines)
    if (year === null) {
      failures.push(`${where}: the page does not say which months and year it covers.`)
      continue
    }
    const key = `${normaliseResortName(name)}|${year}`
    const building = byName.get(key) ?? { sourceName: name, year, width: null, columns: [], nights: new Map<CivilDate, number[]>() }
    byName.set(key, building)

    // Day-month groups: the token, then the numbers up to the next token.
    interface Group {
      date: CivilDate | null
      token: Token
      numbers: Token[]
    }
    const groups: Group[] = []
    for (const t of tokens) {
      const m = t.str.match(DAY_MONTH)
      if (m) {
        const month = MONTHS[m[2]!.toLowerCase()]!
        const day = Number(m[1])
        const ok = day >= 1 && day <= daysIn(year, month)
        if (!ok) failures.push(`${where}: "${t.str}" is not a day in ${year}.`)
        groups.push({ date: ok ? iso(year, month, day) : null, token: t, numbers: [] })
      } else if (isCount(t.str) && groups.length > 0 && Math.abs(groups[groups.length - 1]!.token.y - t.y) <= LINE_TOLERANCE) {
        groups[groups.length - 1]!.numbers.push(t)
      }
    }
    const width = building.width ?? (() => {
      const sizes = groups.map((g) => g.numbers.length)
      const counts = new Map<number, number>()
      for (const s of sizes) counts.set(s, (counts.get(s) ?? 0) + 1)
      return [...counts].sort((a, b) => b[1] - a[1] || b[0] - a[0])[0]?.[0] ?? 0
    })()
    if (width === 0) {
      failures.push(`${where}: the rows carry no numbers.`)
      continue
    }
    if (building.width === null) {
      building.width = width
      building.columns = collectionColumns(onPage, groups, width)
    }
    for (const g of groups) {
      if (g.numbers.length !== width) {
        failures.push(`${where}: ${g.token.str} has ${g.numbers.length} numbers where the resort has ${width} columns.`)
        continue
      }
      if (!g.date) continue
      const points = g.numbers.map((n) => Number(n.str))
      const had = building.nights.get(g.date)
      if (had && had.join(',') !== points.join(',')) failures.push(`${where}: ${g.date} is given twice, differently.`)
      building.nights.set(g.date, points)
    }
  }

  const resorts: ChartResort[] = []
  for (const b of byName.values()) {
    const missing = daysOfYear(b.year).filter((d) => !b.nights.has(d))
    if (missing.length > 0) failures.push(`${b.sourceName}: ${missing.length} ${missing.length === 1 ? 'day of' : 'days of'} ${b.year} ${missing.length === 1 ? 'has' : 'have'} no points (first ${missing[0]}).`)
    const nights = [...b.nights].sort((x, y) => compareDates(x[0], y[0])).map(([date, points]) => ({ date, points }))
    resorts.push({ sourceName: b.sourceName, year: b.year, columns: b.columns, nights })
  }
  if (resorts.length === 0 && failures.length === 0) failures.push('No points chart could be read from this file.')
  return { kind: 'collection', resorts, failures }
}

/** Column labels by x over the first month's numbers, best effort: rotated headers come out in no reliable order. */
function collectionColumns(items: readonly PdfTextItem[], groups: readonly { token: Token; numbers: Token[] }[], width: number): ChartColumn[] {
  const first = groups.find((g) => g.numbers.length === width)
  const xs = first ? first.numbers.map((t) => t.x) : []
  const distinct = new Set(xs).size === xs.length && xs.length === width
  const spacing = distinct ? (median(xs.slice(1).map((x, i) => x - xs[i]!)) ?? 0) : 0
  const topRow = first?.token.y ?? 0
  const atWdw = atWdwItems(items)
  const header = items.filter((i) => i.y > topRow + LINE_TOLERANCE && !isCount(i.str.trim()) && !DAY_MONTH.test(i.str.trim()) && !atWdw.has(i))
  return Array.from({ length: width }, (_, index) => {
    if (spacing <= 0) return { index, label: null }
    const x = xs[index]!
    const near = header.filter((h) => Math.abs(h.x - x) < spacing / 2).map((h) => h.str.trim())
    const label = near.join(' ').trim()
    return { index, label: label === '' ? null : label }
  })
}

/** Read a chart of either kind. */
export function parsePointChart(kind: PointChartKind, items: readonly PdfTextItem[]): ParsedPointChart {
  return kind === 'dvc' ? parseDvcChart(items) : parseCollectionChart(items)
}

// ---------------------------------------------------------------- which resort a chart means

/**
 * Which Walt Disney World resort a chart's name means, through the resort
 * list and its aliases (D64 (4)): the name as written, then with a
 * parenthesis ("(including the new Island Tower addition)") left out.
 * Never fuzzy; a name nothing matches is null and is shown as not matched.
 */
export function matchChartResort(sourceName: string, catalogue: { resorts: readonly Resort[]; aliases: readonly ResortAlias[] }): Resort | null {
  const wdw = { resorts: catalogue.resorts.filter((r) => r.destination === 'wdw'), aliases: catalogue.aliases }
  const bare = sourceName.replace(/\([^)]*\)/g, ' ').replace(/\s+/g, ' ').trim()
  for (const name of [sourceName, bare]) {
    const hit = resolveResort(POINTS_SOURCE, name, wdw)
    if (hit) return hit
  }
  return null
}

// ---------------------------------------------------------------- held for a person to keep

export interface HeldChartResort {
  sourceName: string
  /** Null when no Ballast resort matches the chart's name. */
  resortId: string | null
  resortName: string | null
  year: number
  nights: number
  /** Null when the chart priced no nights. */
  from: CivilDate | null
  to: CivilDate | null
}

export interface HeldPointChart {
  pullId: string
  url: string
  kind: PointChartKind
  resorts: HeldChartResort[]
  failures: string[]
}

/** A points-chart read held for a person to look at before anything is kept (setting points_chart_pull). */
export interface PointsChartPull {
  heldOn: CivilDate
  charts: HeldPointChart[]
}

const HeldChartResortSchema = z.object({
  sourceName: z.string(),
  resortId: z.string().nullable(),
  resortName: z.string().nullable(),
  year: z.number().int(),
  nights: z.number().int(),
  from: z.string().nullable(),
  to: z.string().nullable(),
})

const PointsChartPullSchema = z.object({
  heldOn: z.string(),
  charts: z.array(
    z.object({
      pullId: z.string(),
      url: z.string(),
      kind: z.enum(['dvc', 'collection']),
      resorts: z.array(HeldChartResortSchema),
      failures: z.array(z.string()),
    }),
  ),
})

/** A stored hold read back; anything else (a cleared hold, an old shape) is nothing held. */
export function parsePointsChartPull(value: unknown): PointsChartPull | null {
  const parsed = PointsChartPullSchema.safeParse(value)
  return parsed.success && parsed.data.charts.length > 0 ? parsed.data : null
}

/** What the screen says about one held chart. */
export function heldChartSummary(chart: HeldPointChart, catalogue: { resorts: readonly Resort[]; aliases: readonly ResortAlias[] }, parsed: ParsedPointChart): HeldPointChart {
  return {
    ...chart,
    failures: parsed.failures,
    resorts: parsed.resorts.map((r) => {
      const resort = matchChartResort(r.sourceName, catalogue)
      return {
        sourceName: r.sourceName,
        resortId: resort?.id ?? null,
        resortName: resort?.name ?? null,
        year: r.year,
        nights: r.nights.length,
        from: r.nights[0]?.date ?? null,
        to: r.nights[r.nights.length - 1]?.date ?? null,
      }
    }),
  }
}

/** What reading Disney's points charts did. */
export interface PointsRead {
  read: number
  reread: number
  unchanged: number
  /** Charts that could not be downloaded, each with why. */
  failed: string[]
  nights: number
  resorts: number
  /** Charts and resorts left out: a check failed, or no resort matched. */
  leftOut: number
}

/** Why a chart was not saved, in one line: its resort (or its file) and the first check that failed. */
export function refusedChartLine(chart: HeldPointChart): string {
  const name = chart.resorts[0]?.sourceName ?? chart.url.slice(chart.url.lastIndexOf('/') + 1)
  return `${name}: ${chart.failures[0] ?? 'no resort could be read from it.'}`
}

/** A held chart can be kept only when every check passed. */
export function chartKeepable(chart: Pick<HeldPointChart, 'failures' | 'resorts'>): boolean {
  return chart.failures.length === 0 && chart.resorts.length > 0
}
