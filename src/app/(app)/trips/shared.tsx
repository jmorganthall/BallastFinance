/**
 * What every Trips page shares: the tabs across the top (Find, Calendar,
 * Our trips, Preferences, Settings, Data collection), the saved and error
 * notes a form comes back with, and the field and button styles.
 */

import Link from 'next/link'
import { PageHeader, Problem } from '@/components/ui'

export const input =
  'mt-1 w-full rounded-lg border border-[var(--color-line)] bg-[var(--color-surface)] px-3 py-2 text-base text-[var(--color-ink)]'
export const primaryButton = 'w-full rounded-lg bg-[var(--color-accent)] px-4 py-2 text-sm font-medium text-[var(--color-on-fill)] disabled:cursor-not-allowed disabled:opacity-40'
export const secondaryButton = 'w-full rounded-lg border border-[var(--color-line)] px-4 py-2 text-sm font-medium disabled:cursor-not-allowed disabled:opacity-40'
export const sectionTitle = 'mb-4 mt-8 text-sm font-semibold uppercase tracking-wide text-[var(--color-ink-soft)]'
export const smallButton = 'rounded-lg border border-[var(--color-line)] px-3 py-2 text-sm font-medium disabled:cursor-not-allowed disabled:opacity-40'

export const TRIPS_TABS = [
  { key: 'find', href: '/trips', label: 'Find' },
  { key: 'calendar', href: '/trips/calendar', label: 'Calendar' },
  { key: 'ours', href: '/trips/ours', label: 'Our trips' },
  { key: 'preferences', href: '/trips/preferences', label: 'Preferences' },
  { key: 'settings', href: '/trips/settings', label: 'Settings' },
  { key: 'data', href: '/trips/data', label: 'Data collection' },
] as const

export function TripsHeader({ current, error, saved }: { current: string; error: string | undefined; saved: string | undefined }) {
  return (
    <>
      <PageHeader title="Trips" subtitle="Find the best trip, price it, and add it to Plans in one tap." />
      <nav aria-label="Trips" className="-mt-2 mb-6 flex gap-1 overflow-x-auto border-b border-[var(--color-line)]">
        {TRIPS_TABS.map((t) => (
          <Link
            key={t.key}
            href={t.href}
            aria-current={t.key === current ? 'page' : undefined}
            className={`shrink-0 border-b-2 px-3 py-2 text-sm ${
              t.key === current ? 'border-[var(--color-accent)] font-semibold' : 'border-transparent text-[var(--color-ink-soft)]'
            }`}
          >
            {t.label}
          </Link>
        ))}
      </nav>
      {error ? <Problem className="mb-4">{error}</Problem> : null}
      {saved && saved !== 'home' ? <p className="mb-4 rounded-xl bg-[var(--color-ahead-soft)] p-3 text-sm text-[var(--color-ahead)]">Saved.</p> : null}
    </>
  )
}
