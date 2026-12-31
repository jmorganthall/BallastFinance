/**
 * Trips, Find (PRD §16, D68 proposed), Google Flights style: one search
 * bar, Best or Cheapest, dropdown chips, and the best sets of dates first,
 * each with the cheapest resort that fits it. A tap opens the dates
 * (/trips/window) to pick the resort, Lightning Lane and the rest. The
 * other jobs each have their own page under the tabs (shared.tsx).
 */
import { Suspense } from 'react'
import Link from 'next/link'
import { requireEngine } from '@/server/session'
import { Card, Problem } from '@/components/ui'
import { explorerDatesFrom, findMonths, flatParams, partyCountWords, weightsSentence, shortDate, TripDataError } from '@/domain'
import { DriveNotice } from '../explore'
import { ChipMenus } from '../chip-menus'
import { FindChips, FindSearch, StartGrid, WindowList } from '../explorer'
import { sectionTitle, smallButton, TripsHeader } from '../shared'
import WorkingItOut from '../working-it-out'

export const dynamic = 'force-dynamic'

type Address = Record<string, string | string[] | undefined>

/** The loading screen is a Suspense here and never a loading.tsx: see working-it-out.tsx. A new search shows it again. */
export default async function TripsFindPage({ searchParams }: { searchParams: Promise<Address> }) {
  const address = await searchParams
  return (
    <Suspense key={JSON.stringify(address)} fallback={<WorkingItOut />}>
      <Find address={address} />
    </Suspense>
  )
}

async function Find({ address }: { address: Address }) {
  const { error, saved, drive: driveParam, ...params } = flatParams(address)
  const { engine } = await requireEngine()
  const today = engine.today()
  // Find lists dates; opened dates live on their own page, so a focus in the address is dropped here.
  // The date grid's three months of the park calendar (how busy, school, days we cannot go) load beside the search,
  // read from the address alone; an address that is not a search shows its words from exploreOptions instead.
  // All of it reads one moment (docs/data-flow.md), so what the search and the months share is read once.
  const [explorer, homeDrive, weekWeights, calendars] = await engine.reading((e) =>
    Promise.all([
      e.exploreOptions({ ...params, park: undefined, pd: undefined }).catch((error: unknown) => (error instanceof TripDataError ? error.message : Promise.reject(error))),
      e.homeDrive(),
      e.weekWeights(),
      e
        .horizonMonths()
        .then((horizonMonths) => Promise.all(findMonths(explorerDatesFrom(params, { today, horizonMonths })).months.map((m) => e.calendarMonth(m))))
        .catch((error: unknown) => (error instanceof TripDataError ? [] : Promise.reject(error))),
    ]),
  )
  const lookedUp = /^\d+:\d+$/.test(driveParam || '') ? { miles: Number(driveParam!.split(':')[0]), minutes: Number(driveParam!.split(':')[1]) } : null

  // data-wide: Find takes the screen beside the sidebar, so the date grid's three months sit side by side on a laptop.
  return (
    <div data-wide="" data-find="">
      <Suspense fallback={null}>
        <ChipMenus />
      </Suspense>
      <TripsHeader current="find" error={error} saved={saved} />
      <h2 id="explorer" className={sectionTitle + ' mt-0'}>
        Find a trip
      </h2>
      <Card>
        {typeof explorer === 'string' ? (
          <div>
            <Problem>{explorer}</Problem>
            <Link href="/trips#explorer" className={smallButton + ' mt-3 inline-block'}>
              Start the search over
            </Link>
          </div>
        ) : (
          <>
            <FindSearch view={explorer} />
            <FindChips view={explorer} />
            <StartGrid view={explorer} calendars={calendars} />
            <WindowList view={explorer} />
            <p className="mt-3 max-w-[70ch] text-xs leading-snug text-[var(--color-ink-soft)]">
              Every trip fits between {shortDate(explorer.search.from)} and {shortDate(explorer.search.to)}, {explorer.search.to.slice(0, 4)}, travel days included:{' '}
              {explorer.considered} trips priced across {explorer.resorts} {explorer.resorts === 1 ? 'resort' : 'resorts'}.{' '}
              {explorer.search.sort === 'cheapest'
                ? 'Cheapest is the whole trip, so fewer park days come first.'
                : `Best weighs what sleeping costs against trips with the same park days. ${weightsSentence(weekWeights)}`}{' '}
              Priced for {partyCountWords(explorer.people)}. Tickets, Lightning Lane, food and the drive cost the same whatever the week for the same park days; usual figures are predicted.
              {explorer.vehicle ? ` Fuel is priced for the ${explorer.vehicle.name}.` : ' No car with miles per gallon yet, so fuel is left out.'}
              {explorer.excludedByBlackout > 0 ? ` ${explorer.excludedByBlackout} left out for days we cannot go.` : ''}
              {explorer.excludedByPrice > 0 ? ` ${explorer.excludedByPrice} over the ceiling.` : ''}
              {explorer.excludedByCertainty > 0 ? ` ${explorer.excludedByCertainty} without definite prices.` : ''}
              {explorer.universalLeftOut ? ' Universal resorts are left out until Ballast has their park data and prices.' : ''}
            </p>
          </>
        )}
        <DriveNotice drive={homeDrive} lookedUp={lookedUp} />
      </Card>
    </div>
  )
}
