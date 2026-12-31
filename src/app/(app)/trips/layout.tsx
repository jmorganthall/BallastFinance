/**
 * Every Trips page shows crowd levels or something worked out from them, and
 * Parky's terms ask for one visible link on each page that does. It lives
 * here so a new page cannot leave it off.
 */
import type { ReactNode } from 'react'
import { PARKY_ATTRIBUTION } from '@/domain'

export default function TripsLayout({ children }: { children: ReactNode }) {
  return (
    <>
      {children}
      <p className="mt-6 text-xs text-[var(--color-ink-soft)]">
        <a href={PARKY_ATTRIBUTION.url} target="_blank" rel="noopener noreferrer" className="underline underline-offset-4">
          {PARKY_ATTRIBUTION.text}
        </a>
      </p>
    </>
  )
}
