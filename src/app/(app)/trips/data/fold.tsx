/** What the Data collection page and its DVC detail share: a folded part, and a moment in the household's words. */
import type { ReactNode } from 'react'

/** A moment as the household reads it: "Nov 30, 2026, 5:03 AM". */
export const at = (when: Date) =>
  new Intl.DateTimeFormat('en-US', {
    dateStyle: 'medium',
    timeStyle: 'short',
    timeZone: process.env.HOUSEHOLD_TIMEZONE || 'America/Chicago',
  }).format(when)

export function Chevron() {
  return (
    <svg aria-hidden="true" viewBox="0 0 16 16" className="fold-chevron h-4 w-4 shrink-0 text-[var(--color-ink-soft)]" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round">
      <path d="m6 3.5 4.5 4.5L6 12.5" />
    </svg>
  )
}

/** A part most visits never need, inside a source's detail. */
export function Fold({ title, children }: { title: string; children: ReactNode }) {
  return (
    <details className="mt-4">
      <summary className="flex cursor-pointer list-none items-center gap-1.5 py-1 text-sm font-medium [&::-webkit-details-marker]:hidden">
        <Chevron />
        {title}
      </summary>
      <div className="mt-2">{children}</div>
    </details>
  )
}
