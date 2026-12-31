/**
 * Under a loading.tsx, Next.js 15.5 saves a form and then now and then shows
 * a blank page, or never leaves the old one (seen Dec 27, 2026, on
 * Preferences, Data collection and Find). So on Trips a loading.tsx stands
 * only beside a page nobody saves anything on.
 */
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

const TRIPS = 'src/app/(app)/trips'

/** Every folder under Trips, Trips itself first. */
function foldersIn(folder: string): string[] {
  const under = readdirSync(folder)
    .map((name) => join(folder, name))
    .filter((path) => statSync(path).isDirectory())
  return [folder, ...under.flatMap(foldersIn)]
}

/** The page and the screens it is built from, so a form in a component counts too. */
function screensOf(file: string, seen: Set<string> = new Set()): Set<string> {
  if (seen.has(file)) return seen
  seen.add(file)
  for (const [, from] of readFileSync(file, 'utf8').matchAll(/from '((?:\.|@\/components\/)[^']*)'/g)) {
    const path = from!.startsWith('@/') ? join('src', from!.slice(2)) : resolve(dirname(file), from!)
    if (existsSync(`${path}.tsx`)) screensOf(resolve(`${path}.tsx`), seen)
  }
  return seen
}

const saves = (file: string) => /from '@\/server\/actions'/.test(readFileSync(file, 'utf8'))

describe('the loading screens on Trips', () => {
  const withLoading = foldersIn(TRIPS).filter((folder) => existsSync(join(folder, 'loading.tsx')))

  it('never stand over a page that saves a form', () => {
    expect(withLoading.length).toBeGreaterThan(0)
    const found = withLoading
      .flatMap((folder) => foldersIn(folder))
      .map((folder) => join(folder, 'page.tsx'))
      .filter((page) => existsSync(page))
      .filter((page) => [...screensOf(resolve(page))].some(saves))
    expect(found).toEqual([])
  })

  it('would be caught on Find, whose form is in a component', () => {
    expect([...screensOf(resolve(TRIPS, '(find)/page.tsx'))].some(saves)).toBe(true)
  })
})
