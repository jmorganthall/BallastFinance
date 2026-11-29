/**
 * Trips, New trip (PRD §16): dates, who is going and the car. A search
 * result or a calendar day opens it with the dates (and the layout) filled.
 */
import Link from 'next/link'
import { requireEngine } from '@/server/session'
import { Card } from '@/components/ui'
import { createTripAction } from '@/server/actions'
import { homeIsLocated, layoutFromCode, peopleToPick, tripTravelersOf } from '@/domain'
import { TravelerFields } from '../traveler-fields'
import { CarFields } from '../car-fields'
import { input, primaryButton, sectionTitle, TripsHeader } from '../shared'

export const dynamic = 'force-dynamic'

export default async function TripsNewPage({
  searchParams,
}: {
  searchParams: Promise<{
    error?: string
    saved?: string
    start?: string
    end?: string
    name?: string
    layout?: string
  }>
}) {
  const { error, saved, start: startParam, end: endParam, name: nameParam, layout: layoutParam } = await searchParams
  const { engine } = await requireEngine()
  const [home, carOptions, people] = await Promise.all([engine.homeLocation(), engine.newTripCarOptions(), engine.people()])
  const isDate = (d: string | undefined): d is string => !!d && /^\d{4}-\d{2}-\d{2}$/.test(d)
  const newTripStart = isDate(startParam) ? startParam : ''
  const newTripEnd = isDate(endParam) ? endParam : ''
  const newTripLayout = newTripStart && newTripEnd ? layoutFromCode(newTripStart, newTripEnd, layoutParam) : null

  return (
    <>
      <TripsHeader current="ours" error={error} saved={saved} />
      <h2 id="new-trip" className={sectionTitle + ' mt-0'}>
        New trip
      </h2>
      <Card>
        <form action={createTripAction} className="space-y-4">
          <label className="block text-sm font-medium">
            What to call it
            <input name="name" required placeholder="Disney, June 2027" defaultValue={newTripLayout ? (nameParam ?? '') : ''} className={input} />
          </label>
          <div className="grid grid-cols-2 gap-4">
            <label className="block text-sm font-medium">
              First day
              <input name="start_date" type="date" required defaultValue={newTripStart} className={input} />
            </label>
            <label className="block text-sm font-medium">
              Last day
              <input name="end_date" type="date" required defaultValue={newTripEnd} className={input} />
            </label>
          </div>
          {newTripLayout ? (
            <p className="rounded-lg bg-[var(--color-accent-soft)] p-2 text-xs">
              <input type="hidden" name="layout" value={layoutParam} />
              From the search: the days come laid out, travel days and park days, and the trip&apos;s page can choose the parks. Change the dates and
              the usual days are used instead.
            </p>
          ) : null}
          <TravelerFields initial={tripTravelersOf(people)} people={peopleToPick(people)} />
          <CarFields options={carOptions} car="" seats="" />
          <p className="text-xs text-[var(--color-ink-soft)]">
            The car is only for pricing the drive. Pick no car if you would fly.
            {home
              ? homeIsLocated(home)
                ? ` Home is ${home.label}, from Settings.`
                : ` Home is ${home.label}, but it has not been found on the map yet, so the drive will wait.`
              : ' Set where home is under Settings so the drive can be looked up.'}
          </p>
          <button type="submit" className={primaryButton}>
            Start the trip
          </button>
        </form>
      </Card>
    </>
  )
}
