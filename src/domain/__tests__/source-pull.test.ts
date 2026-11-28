/** The raw layer's own rules (D64 (1)): what a pull's body is, and what is refused before it is kept. */

import { describe, expect, it } from 'vitest'
import { byteLength, isKeptAsText, MAX_PULL_BYTES, mediaTypeOf, sourceOfUrl, SourcePullError, validateSourcePull, type NewSourcePull } from '../source-pull'

const pull: NewSourcePull = { source: 'resortings', url: 'https://resortings.com/', how: 'pasted', mediaType: 'text/plain', body: 'October 2026\t$548', pulledOn: '2026-11-28' }

describe('a raw pull', () => {
  it('says what its body is', () => {
    expect(mediaTypeOf('<table><tr><td>$548</td></tr></table>')).toBe('text/html')
    expect(mediaTypeOf('{"listings": []}')).toBe('application/json')
    expect(mediaTypeOf('{ not json }')).toBe('text/plain')
    expect(mediaTypeOf('October 2026\t$548')).toBe('text/plain')
  })

  it('needs a source, an address, a day and a body', () => {
    expect(() => validateSourcePull(pull)).not.toThrow()
    expect(() => validateSourcePull({ ...pull, source: ' ' })).toThrow(SourcePullError)
    expect(() => validateSourcePull({ ...pull, url: 'resortings.com' })).toThrow(SourcePullError)
    expect(() => validateSourcePull({ ...pull, body: '  ' })).toThrow(SourcePullError)
    expect(() => validateSourcePull({ ...pull, pulledOn: 'today' })).toThrow(SourcePullError)
  })

  it('refuses a body too large to be a page', () => {
    expect(byteLength('é')).toBe(2)
    expect(() => validateSourcePull({ ...pull, body: 'x'.repeat(MAX_PULL_BYTES + 1) })).toThrow(SourcePullError)
  })

  it('keeps a fetched answer raw only when it is text', () => {
    expect(isKeptAsText('text/html; charset=utf-8')).toBe(true)
    expect(isKeptAsText('text/calendar')).toBe(true)
    expect(isKeptAsText('application/json')).toBe(true)
    expect(isKeptAsText('application/vnd.api+json')).toBe(true)
    expect(isKeptAsText('application/xml')).toBe(true)
    expect(isKeptAsText(null)).toBe(true)
    expect(isKeptAsText('application/pdf')).toBe(false)
    expect(isKeptAsText('image/png')).toBe(false)
  })

  it('files a fetched answer under the host it came from', () => {
    expect(sourceOfUrl('https://API.Open-Meteo.com/v1/forecast?latitude=28.4')).toBe('api.open-meteo.com')
    expect(sourceOfUrl('http://example.com:8080/x')).toBe('example.com')
    expect(sourceOfUrl('not a url')).toBe('unknown')
  })
})

describe('a PDF kept raw (D66)', () => {
  const pdf: NewSourcePull = { ...pull, source: 'dvc_points', how: 'fetched', mediaType: 'application/pdf', body: btoa('%PDF-1.4 a chart') }

  it('is kept as the base64 text of its bytes, and nothing else passes as one', () => {
    expect(() => validateSourcePull(pdf)).not.toThrow()
    expect(() => validateSourcePull({ ...pdf, body: '%PDF-1.4 a chart' })).toThrow(/base64/)
    expect(() => validateSourcePull({ ...pdf, body: btoa('<html>not a chart</html>') })).toThrow(/not a PDF/)
    expect(() => validateSourcePull({ ...pull, mediaType: 'image/png' as 'text/plain' })).toThrow(SourcePullError)
  })
})
