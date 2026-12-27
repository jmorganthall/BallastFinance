'use client'

/**
 * A page left open while Ballast was updated still runs the old build's code,
 * and its buttons no longer exist on the server. This notices, when the tab is
 * opened again and every few minutes, and offers a reload. It never reloads by
 * itself: the page may hold a half-filled form. It sits under the top bar, in
 * the page's own flow, so it never covers a button.
 */

import { useEffect, useState } from 'react'
import { askWhichBuild, isAnotherBuild } from './update-now-logic'

const LOOK_EVERY_MS = 5 * 60 * 1000

export function NewerBuildNotice({ revision }: { revision: string | null }) {
  // The build this tab's code came from: a later prop is the new server talking to the old code.
  const [loaded] = useState(revision)
  const [stale, setStale] = useState(false)

  useEffect(() => {
    if (loaded === null || stale) return
    const look = async () => {
      if (document.visibilityState === 'visible' && isAnotherBuild(loaded, await askWhichBuild())) setStale(true)
    }
    const timer = setInterval(look, LOOK_EVERY_MS)
    document.addEventListener('visibilitychange', look)
    return () => {
      clearInterval(timer)
      document.removeEventListener('visibilitychange', look)
    }
  }, [loaded, stale])

  if (!stale) return null
  return (
    <div
      role="status"
      className="sticky top-[calc(3.5rem+env(safe-area-inset-top))] z-10 flex items-center justify-between gap-3 border-b border-[var(--color-accent)] bg-[var(--color-accent-soft)] px-4 py-2 text-sm text-[var(--color-ink)]"
    >
      <p>Ballast was updated since you opened this page.</p>
      <button
        type="button"
        onClick={() => window.location.reload()}
        className="shrink-0 rounded-xl bg-[var(--color-accent)] px-3 py-1.5 font-medium text-[var(--color-on-fill)]"
      >
        Reload
      </button>
    </div>
  )
}
