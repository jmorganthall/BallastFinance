'use client'

/**
 * Find's date grid, pointed at: the whole trip a start's price is for is
 * marked on the grid, travel days one colour and park days another. The
 * page draws every day server-side; this only reads the start's
 * data-trip ("2027-01-03:travel 2027-01-04:park ...") and sets
 * data-trip-mark on each day of it, which the day's own classes colour.
 * Keyboard focus marks it the same way.
 */

import { useRef, type ReactNode } from 'react'

export function TripHover({ children }: { children: ReactNode }) {
  const root = useRef<HTMLDivElement>(null)
  const marked = useRef<HTMLElement[]>([])

  const clear = () => {
    for (const el of marked.current) delete el.dataset.tripMark
    marked.current = []
  }

  const show = (target: EventTarget) => {
    const start = target instanceof Element ? target.closest<HTMLElement>('[data-trip]') : null
    const trip = start === null ? undefined : start.dataset.trip
    const grid = root.current
    if (trip === undefined || grid === null) return clear()
    clear()
    for (const part of trip.split(' ')) {
      const [date, mark] = part.split(':')
      const day = grid.querySelector<HTMLElement>(`[data-date="${date}"]`)
      if (day === null || mark === undefined) continue
      day.dataset.tripMark = mark
      marked.current.push(day)
    }
  }

  return (
    <div ref={root} onPointerOver={(e) => show(e.target)} onPointerLeave={clear} onFocus={(e) => show(e.target)} onBlur={clear}>
      {children}
    </div>
  )
}
