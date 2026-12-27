/**
 * Trips, Our trips (PRD §16): every trip being priced, and the ones put
 * away. A trip is a price tag and a due date on its way to becoming a plan.
 */
import Link from 'next/link'
import { requireEngine } from '@/server/session'
import { Card, Empty, humanDate, Pill } from '@/components/ui'
import { headCount, tripStage, type Trip, type TripStage } from '@/domain'
import { sectionTitle, smallButton, TripsHeader } from '../shared'

export const dynamic = 'force-dynamic'

const STAGE_BADGES: Record<TripStage, { tone: 'neutral' | 'accent' | 'ahead'; label: string }> = {
  put_away: { tone: 'neutral', label: 'Put away' },
  plan: { tone: 'ahead', label: 'A plan now' },
  locked: { tone: 'ahead', label: 'Locked in' },
  working: { tone: 'accent', label: 'Working it out' },
}

function tripStatus(trip: Trip): { tone: 'neutral' | 'accent' | 'ahead'; label: string } {
  return STAGE_BADGES[tripStage(trip)]
}

export default async function TripsOursPage({
  searchParams,
}: {
  searchParams: Promise<{
    error?: string
    saved?: string
  }>
}) {
  const { error, saved } = await searchParams
  const { engine } = await requireEngine()
  const trips = await engine.listTrips()
  const open = trips.filter((t) => !t.retiredAt)
  const putAway = trips.filter((t) => t.retiredAt)

  // data-wide: the trips lay out three across on a wide screen instead of one narrow column.
  return (
    <div data-wide="">
      <TripsHeader current="ours" error={error} saved={saved} />
      <div className="mb-4 flex justify-end">
        <Link href="/trips/new" className={smallButton}>
          New trip
        </Link>
      </div>
      {open.length === 0 ? (
        <Empty title="No trips yet.">
          <p>Start one with New trip, or from a search on Find: dates and who is going. Then try a few ways to do it, side by side.</p>
        </Empty>
      ) : (
        <ul className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {open.map((trip) => {
            const status = tripStatus(trip)
            const heads = headCount(trip.travelers)
            return (
              <li key={trip.id}>
                <Link href={`/trips/${trip.id}`}>
                  <Card>
                    <div className="flex items-start justify-between gap-4">
                      <h2 className="font-semibold">{trip.name}</h2>
                      <Pill tone={status.tone}>{status.label}</Pill>
                    </div>
                    <p className="mt-2 text-sm text-[var(--color-ink-soft)]">
                      {humanDate(trip.startDate)} to {humanDate(trip.endDate)} · {heads.everyone} going
                      {heads.infants > 0 ? ` (${heads.infants} under 3)` : ''}
                    </p>
                  </Card>
                </Link>
              </li>
            )
          })}
        </ul>
      )}

      {putAway.length > 0 ? (
        <>
          <h2 className={sectionTitle}>Put away</h2>
          <ul className="space-y-2">
            {putAway.map((trip) => (
              <li key={trip.id} className="text-sm text-[var(--color-ink-soft)]">
                <Link href={`/trips/${trip.id}`} className="underline underline-offset-4">
                  {trip.name}
                </Link>{' '}
                · {humanDate(trip.startDate)}
              </li>
            ))}
          </ul>
        </>
      ) : null}
    </div>
  )
}
