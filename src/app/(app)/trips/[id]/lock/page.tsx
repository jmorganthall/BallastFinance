/**
 * "This is what we're doing": the first and last day and the hotel for each
 * night, said once. From here the dates hold until the family changes them,
 * and the next page asks what each day is for.
 */

import Link from 'next/link'
import { notFound } from 'next/navigation'
import { Card, PageHeader } from '@/components/ui'
import { requireEngine } from '@/server/session'
import { LockForm } from './lock-form'

export const dynamic = 'force-dynamic'

export default async function LockInPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const { engine } = await requireEngine()
  const trip = (await engine.listTrips()).find((t) => t.id === id)
  if (!trip || trip.retiredAt) notFound()
  const [stays, catalogue] = await Promise.all([engine.tripStays(id), engine.resortCatalogue()])
  return (
    <>
      <PageHeader title={trip.lockedOn ? 'Change what we decided' : 'Lock this trip in'} subtitle={trip.name} />
      <p className="-mt-4 mb-4 text-sm">
        <Link href={`/trips/${trip.id}`} className="text-[var(--color-accent)] underline underline-offset-4">
          The whole trip
        </Link>
      </p>
      <Card>
        <p className="mb-4 text-sm text-[var(--color-ink-soft)]">
          Say the dates and where you sleep. Several hotels on one trip is fine. Next, you choose what each day is for.
        </p>
        <LockForm
          tripId={trip.id}
          startDate={trip.startDate}
          endDate={trip.endDate}
          datesFixed={trip.packageId !== null}
          stays={stays.map((s) => ({ name: s.name, checkIn: s.checkIn, checkOut: s.checkOut }))}
          hotels={catalogue.resorts.map((r) => r.name)}
          locked={trip.lockedOn !== null}
        />
      </Card>
    </>
  )
}
