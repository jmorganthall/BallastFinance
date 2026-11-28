/**
 * A PDF's text with where each piece sits (D66): the one place Ballast
 * opens a PDF for its layout. unpdf (pdf.js) hands back each text item with
 * its transform; x is transform[4] and y transform[5], in PDF points from
 * the page's bottom-left corner. Everything read from the items is in
 * src/domain/point-charts.ts, which is pure.
 */

import type { PdfTextItem } from '@/domain'

export async function readPdfItems(bytes: Uint8Array): Promise<PdfTextItem[]> {
  const { getDocumentProxy } = await import('unpdf')
  // pdf.js may take ownership of the buffer it is given, so it gets a copy.
  const pdf = await getDocumentProxy(new Uint8Array(bytes))
  const out: PdfTextItem[] = []
  for (let page = 1; page <= pdf.numPages; page++) {
    const content = await (await pdf.getPage(page)).getTextContent()
    for (const item of content.items) {
      if (!('str' in item) || !Array.isArray(item.transform)) continue
      const x = Number(item.transform[4])
      const y = Number(item.transform[5])
      if (!Number.isFinite(x) || !Number.isFinite(y) || item.str.trim() === '') continue
      out.push({ page, x, y, str: item.str })
    }
  }
  return out
}

/** The bytes of a PDF kept raw as base64 text (source_pulls, media type application/pdf). */
export function pdfBytesOfPull(body: string): Uint8Array {
  return new Uint8Array(Buffer.from(body, 'base64'))
}

export function pullBodyOfPdf(bytes: Uint8Array): string {
  return Buffer.from(bytes).toString('base64')
}
