/**
 * What a tap on Trips, or on any of its tabs, shows at once while the page
 * is worked out: the heading and the tabs, still tappable, and where the
 * page will land. Without this file the old page stays on screen until the
 * new one is ready, which reads as a tap that did nothing.
 */
import { Card } from '@/components/ui'
import { TripsHeader } from './shared'

const bar = 'rounded-lg bg-[var(--color-line)] motion-safe:animate-pulse'

export default function TripsLoading() {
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
