/**
 * The PDF wrapper (D66): a tiny PDF built by hand, with Helvetica text at
 * known places, read back through unpdf with its positions, and a whole
 * points chart drawn into a PDF read back by the domain parser.
 */

import { describe, expect, it } from 'vitest'
import { parseDvcChart } from '@/domain'
import { pdfBytesOfPull, pullBodyOfPdf, readPdfItems } from '@/server/pdf-items'
import { pdfOf, polyItems } from '@/domain/__tests__/fixtures/point-charts'

describe('reading a PDF with positions', () => {
  it('hands back each text item where the PDF drew it', async () => {
    const items = await readPdfItems(
      pdfOf([
        { page: 1, x: 120, y: 660, str: 'SUN-THU' },
        { page: 1, x: 200, y: 660, str: '15' },
        { page: 1, x: 20, y: 650, str: 'Sept 1 - Sept 30' },
      ]),
    )
    expect(items).toEqual([
      { page: 1, x: 120, y: 660, str: 'SUN-THU' },
      { page: 1, x: 200, y: 660, str: '15' },
      { page: 1, x: 20, y: 650, str: 'Sept 1 - Sept 30' },
    ])
  })

  it('reads a whole chart drawn into a PDF, through base64 and back', async () => {
    const bytes = pdfOf(polyItems({ dash: '-' }), 'fixture')
    const body = pullBodyOfPdf(bytes)
    expect(body.startsWith('JVBERi')).toBe(true)
    const chart = parseDvcChart(await readPdfItems(pdfBytesOfPull(body)))
    expect(chart.failures).toEqual([])
    expect(chart.resorts[0]!.nights).toHaveLength(365)
  })
})
