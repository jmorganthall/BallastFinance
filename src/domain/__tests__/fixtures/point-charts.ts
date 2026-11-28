/**
 * Points-chart fixtures (D66): positioned text items laid out the way
 * Disney's charts lay them out, from the real 2027 Polynesian Villas and
 * Caribbean Beach values the household viewed on Nov 28, 2026, and a tiny
 * hand-built PDF with the same text at the same places.
 *
 * The DVC chart has three columns: Deluxe Studio Resort View and Preferred
 * View (the real values) and a third made up as the second plus five, so
 * the weekly check still holds.
 */

import type { PdfTextItem } from '../../point-charts'

export const POLY_TITLE = "Disney's Polynesian Villas & Bungalows (including the new Island Tower addition)"

/** The seven 2027 blocks: date labels, then [SUN-THU, FRI-SAT, WEEKLY] for column 0 and column 1. */
export const POLY_2027: { labels: string[]; col0: [number, number, number]; col1: [number, number, number] }[] = [
  { labels: ['Sept 1 - Sept 30'], col0: [15, 18, 111], col1: [20, 24, 148] },
  { labels: ['Jan 1 - Jan 31', 'May 1 - May 14'], col0: [17, 20, 125], col1: [22, 24, 158] },
  { labels: ['May 15 - Jun 10', 'Dec 1 - Dec 23'], col0: [19, 22, 139], col1: [22, 26, 162] },
  { labels: ['Feb 1 - Feb 15', 'Jun 11 - Aug 31'], col0: [20, 23, 146], col1: [24, 27, 174] },
  { labels: ['Oct 1 - Nov 23', 'Nov 27 - Nov 30'], col0: [22, 25, 160], col1: [25, 30, 185] },
  { labels: ['Feb 16 - Mar 20', 'Mar 29 - Apr 30', 'Nov 24 - Nov 26'], col0: [25, 28, 181], col1: [28, 32, 204] },
  { labels: ['Mar 21 - Mar 28', 'Dec 24 - Dec 31'], col0: [34, 36, 242], col1: [41, 43, 291] },
]

const ROW_NAMES = ['SUN—THU', 'FRI—SAT', 'WEEKLY'] as const

/**
 * The Polynesian chart as positioned items. Each block's labels are stacked
 * in the label column, centred on its three rows; the label column is read
 * after every row (as a plain extraction does), so only positions can put
 * a label with its rows.
 */
export function polyItems(options: { title?: string; year?: string; dash?: string; corrupt?: (block: number, row: number, col: number, value: number) => number; dropLabel?: string; extra?: PdfTextItem[] } = {}): PdfTextItem[] {
  const dash = options.dash ?? '—'
  const items: PdfTextItem[] = [
    { page: 1, x: 300, y: 800, str: options.title ?? POLY_TITLE },
    { page: 1, x: 420, y: 782, str: 'AT WALT DISNEY WORLD® RESORT' },
    { page: 1, x: 500, y: 764, str: options.year ?? '2027' },
    { page: 1, x: 450, y: 750, str: 'VACATION POINTS PER NIGHT' },
    { page: 1, x: 200, y: 712, str: 'DELUXE STUDIO' },
    { page: 1, x: 200, y: 696, str: 'R' },
    { page: 1, x: 240, y: 696, str: 'P' },
    { page: 1, x: 280, y: 696, str: 'PM' },
    { page: 1, x: 20, y: 680, str: 'TRAVEL PERIODS' },
  ]
  const labels: PdfTextItem[] = []
  POLY_2027.forEach((block, b) => {
    const top = 660 - b * 46
    const rows = [top, top - 12, top - 24]
    const center = top - 12
    rows.forEach((y, r) => {
      items.push({ page: 1, x: 120, y, str: ROW_NAMES[r]!.replace('—', dash) })
      const values = [block.col0[r]!, block.col1[r]!, block.col1[r]! + (r === 2 ? 35 : 5)]
      values.forEach((v, c) => items.push({ page: 1, x: 200 + c * 40, y, str: String(options.corrupt ? options.corrupt(b, r, c, v) : v) }))
    })
    const n = block.labels.length
    block.labels.forEach((label, i) => {
      if (label === options.dropLabel) return
      // Stacked 10 points apart, centred on the block's middle row.
      labels.push({ page: 1, x: 20, y: center + ((n - 1) / 2 - i) * 10, str: label })
    })
  })
  items.push({ page: 1, x: 20, y: 300, str: 'R Resort View  P Preferred View  PM Premium View  TP Theme Park' })
  return [...items, ...labels, ...(options.extra ?? [])]
}

/** Real Caribbean Beach rows from the 2027 Moderate chart, Jan-Apr. */
export const CARIBBEAN_ROWS = [
  '1-Jan 29 38 34 1-Feb 22 28 27 1-Mar 25 34 31 1-Apr 31 38 34',
  '2-Jan 26 35 32 2-Feb 22 28 27 2-Mar 25 34 31 2-Apr 29 37 33',
  '3-Jan 24 30 28 3-Feb 22 28 27 3-Mar 25 34 31 3-Apr 29 37 33',
  '4-Jan 22 28 27 4-Feb 27 35 31 4-Mar 27 34 32 4-Apr 27 34 32',
  '5-Jan 22 28 27 5-Feb 29 38 34 5-Mar 29 37 33 5-Apr 25 34 31',
  '15-Jan 27 32 29 15-Feb 25 34 31 15-Mar 25 34 31 15-Apr 27 35 31',
  '28-Jan 24 30 28 28-Feb 27 34 32 28-Mar 31 38 34 28-Apr 25 30 28',
  '29-Jan 27 32 29 29-Mar 31 38 34 29-Apr 25 33 29',
  '31-Jan 24 30 28 31-Mar 31 38 34',
]

/**
 * A collection page: its heading, the month-range label (split the way
 * Disney's text comes out when `split` is set), rotated column labels in
 * no particular order, and one row per line. Rows go in as one item each,
 * or token by token at increasing x, to show both read the same.
 */
export function collectionPage(page: number, rows: readonly string[], options: { name?: string; months?: string; split?: boolean; tokens?: boolean } = {}): PdfTextItem[] {
  const items: PdfTextItem[] = [
    { page, x: 300, y: 820, str: 'DISNEY COLLECTION EXCHANGE' },
    { page, x: 300, y: 800, str: options.name ?? "Disney's Caribbean Beach Resort" },
    { page, x: 300, y: 784, str: 'AT WALT DISNEY WORLD ® RESORT' },
  ]
  const months = options.months ?? 'Jan-Apr 2027'
  if (options.split) {
    const [a, b] = months.split('-')
    items.push({ page, x: 40, y: 760, str: a! }, { page, x: 80, y: 760, str: 'Reseration Points' }, { page, x: 200, y: 760, str: `-${b}` })
  } else items.push({ page, x: 40, y: 760, str: months }, { page, x: 200, y: 750, str: 'Reseration Points PER NIGHT' })
  items.push({ page, x: 75, y: 735, str: 'King Bed' }, { page, x: 55, y: 735, str: 'Standard Location' }, { page, x: 65, y: 735, str: 'Preferred Location' })
  rows.forEach((row, i) => {
    const y = 720 - i * 11
    if (options.tokens) row.split(' ').forEach((t, j) => items.push({ page, x: 40 + j * 12, y, str: t }))
    else items.push({ page, x: 40, y, str: row })
  })
  return items
}

/** A whole year of made-up collection rows, four months a page, every row three columns. */
export function collectionYear(year: number, name = "Disney's Caribbean Beach Resort"): PdfTextItem[] {
  const short = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
  const items: PdfTextItem[] = []
  for (let p = 0; p < 3; p++) {
    const rows: string[] = []
    for (let day = 1; day <= 31; day++) {
      const parts: string[] = []
      for (let m = p * 4; m < p * 4 + 4; m++) {
        if (day > new Date(Date.UTC(year, m + 1, 0)).getUTCDate()) continue
        parts.push(`${day}-${short[m]} ${20 + (day % 5)} ${28 + (day % 5)} ${26 + (day % 5)}`)
      }
      rows.push(parts.join(' '))
    }
    items.push(...collectionPage(p + 1, rows, { name, months: `${short[p * 4]}-${short[p * 4 + 3]} ${year}`, split: p === 1 }))
  }
  return items
}

/**
 * A minimal valid PDF: one landscape page, Helvetica, each item drawn at
 * its own x and y. Text outside Latin-1's printable ASCII is replaced, as a
 * standard font cannot draw it anyway. An optional comment makes the bytes
 * unique, so a test's file is its own in the append-only raw layer.
 */
export function pdfOf(items: readonly PdfTextItem[], comment = ''): Uint8Array {
  const esc = (s: string) => s.replace(/[^\x20-\x7e]/g, '-').replace(/([\\()])/g, '\\$1')
  const content = items.map((i) => `BT /F1 8 Tf 1 0 0 1 ${i.x} ${i.y} Tm (${esc(i.str)}) Tj ET`).join('\n')
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 1300 900] /Resources << /Font << /F1 5 0 R >> >> /Contents 4 0 R >>',
    `<< /Length ${content.length} >>\nstream\n${content}\nendstream`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ]
  let out = `%PDF-1.4\n%${comment.replace(/[^\x20-\x7e]/g, '')}\n`
  const offsets: number[] = []
  objects.forEach((body, i) => {
    offsets.push(out.length)
    out += `${i + 1} 0 obj\n${body}\nendobj\n`
  })
  const xref = out.length
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}`
  out += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`
  return new TextEncoder().encode(out)
}
