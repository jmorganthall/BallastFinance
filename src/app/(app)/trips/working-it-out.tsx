/**
 * What a tap on Trips, or on its slower tabs, shows at once while the page
 * is worked out: the heading and the tabs, still tappable, and where the
 * page will land. Without it the old page stays on screen until the new one
 * is ready, which reads as a tap that did nothing.
 *
 * Only a page with no form on it may use this as its loading.tsx. Under a
 * loading.tsx Next.js 15.5 saves a form, then now and then shows a blank page
 * or never leaves the old one. Find has a form (the drive from home), so it
 * wraps itself in a Suspense instead; the tabs that are mostly forms answer
 * quickly and go without.
 */
import { Card } from '@/components/ui'
import { TripsHeader } from './shared'

const bar = 'rounded-lg bg-[var(--color-line)] motion-safe:animate-pulse'

export default function WorkingItOut() {
  return (
    <div data-wide="">
      <TripsHeader current="" error={undefined} saved={undefined} />
      <Card>
        <p role="status" className="text-sm text-[var(--color-ink-soft)]">
          Working out your trips…
        </p>
        <div aria-hidden="true" className="mt-4 space-y-3">
          <div className={`${bar} h-10`} />
          <div className={`${bar} h-10 w-2/3`} />
          <div className={`${bar} h-64`} />
        </div>
      </Card>
    </div>
  )
}
