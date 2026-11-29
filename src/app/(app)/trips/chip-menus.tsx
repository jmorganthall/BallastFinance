'use client'

/**
 * Find's dropdown chips, Google Flights style: one menu open at a time, a
 * click outside or Escape closes it, a menu that would run off the right of
 * the screen slides back on, and Apply or a pick closes it. While a new
 * search loads (no full page reload, see next/form), the results dim.
 *
 * It renders nothing: it watches the page's <details data-chip-menu> menus.
 * The Lightning Lane menu is marked data-keep-open, so several parks can be
 * changed in a row.
 */
import { useEffect } from 'react'
import { usePathname, useSearchParams } from 'next/navigation'

const MENU = 'details[data-chip-menu]'
const GUTTER = 8

function openMenus(): HTMLDetailsElement[] {
  return Array.from(document.querySelectorAll<HTMLDetailsElement>(`${MENU}[open]`))
}

function closeAll(except: Element | null): void {
  for (const d of openMenus()) if (d !== except) d.open = false
}

/** Slides an open menu's panel left until it fits, never past the left gutter. */
function fit(details: HTMLDetailsElement): void {
  const panel = details.querySelector<HTMLElement>(':scope > :not(summary)')
  if (!panel) return
  panel.style.transform = ''
  const box = panel.getBoundingClientRect()
  const room = document.documentElement.clientWidth - GUTTER
  let shift = 0
  if (box.right > room) shift = room - box.right
  if (box.left + shift < GUTTER) shift = GUTTER - box.left
  if (shift !== 0) panel.style.transform = `translateX(${Math.round(shift)}px)`
}

let busyTimer: ReturnType<typeof setTimeout> | null = null

/** Dims the results while a search loads; gives up after 20 seconds so a failed load never leaves them dim. */
function setBusy(busy: boolean): void {
  if (busyTimer !== null) clearTimeout(busyTimer)
  busyTimer = null
  if (!busy) {
    document.documentElement.removeAttribute('data-find-busy')
    return
  }
  document.documentElement.setAttribute('data-find-busy', '')
  busyTimer = setTimeout(() => setBusy(false), 20_000)
}

/** True when a link leads where the page already is, so nothing will load. */
function here(a: HTMLAnchorElement): boolean {
  const to = new URL(a.href, window.location.href)
  return to.pathname === window.location.pathname && to.search === window.location.search
}

export function ChipMenus() {
  const pathname = usePathname()
  const search = useSearchParams()

  // A new search has arrived: nothing is loading any more.
  useEffect(() => {
    setBusy(false)
  }, [pathname, search])

  useEffect(() => {
    const onToggle = (e: Event) => {
      const d = e.target
      if (!(d instanceof HTMLDetailsElement) || !d.matches(MENU) || !d.open) return
      closeAll(d)
      fit(d)
    }
    const onPointerDown = (e: PointerEvent) => {
      const t = e.target
      if (!(t instanceof Node)) return
      for (const d of openMenus()) if (!d.contains(t)) d.open = false
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      const first = openMenus()[0]
      if (!first) return
      closeAll(null)
      const summary = first.querySelector('summary')
      if (summary) summary.focus()
    }
    const onSubmit = (e: Event) => {
      const t = e.target
      if (!(t instanceof HTMLFormElement) || !t.closest('[data-find]')) return
      closeAll(null)
      // Only a search (a GET form) loads new results; a saved setting does not.
      if (t.method.toLowerCase() === 'get') setBusy(true)
    }
    const onClick = (e: MouseEvent) => {
      if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return
      const t = e.target
      if (!(t instanceof Element)) return
      const a = t.closest('a[href]')
      if (!(a instanceof HTMLAnchorElement) || !a.closest('[data-find]')) return
      if (!a.closest('[data-keep-open]')) closeAll(null)
      if (!here(a)) setBusy(true)
    }
    const onResize = () => {
      for (const d of openMenus()) fit(d)
    }
    document.addEventListener('toggle', onToggle, true)
    document.addEventListener('pointerdown', onPointerDown)
    document.addEventListener('keydown', onKey)
    document.addEventListener('submit', onSubmit, true)
    document.addEventListener('click', onClick, true)
    window.addEventListener('resize', onResize)
    return () => {
      document.removeEventListener('toggle', onToggle, true)
      document.removeEventListener('pointerdown', onPointerDown)
      document.removeEventListener('keydown', onKey)
      document.removeEventListener('submit', onSubmit, true)
      document.removeEventListener('click', onClick, true)
      window.removeEventListener('resize', onResize)
      setBusy(false)
    }
  }, [])

  return null
}
