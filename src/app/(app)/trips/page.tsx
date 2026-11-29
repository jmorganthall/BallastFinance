/**
 * Trips, Find (PRD §16, D68 proposed): the trip explorer's search and its
 * options first, then the best times to go in the family's shape. The other
 * jobs each have their own page under the tabs (shared.tsx).
 */
import Link from 'next/link'
import { requireEngine } from '@/server/session'
import { Card, Problem } from '@/components/ui'
import { weightsSentence, parseParkDays, TripDataError } from '@/domain'
import { ExploreSection } from './explore'
import { ExplorerSection } from './explorer'
import { sectionTitle, smallButton, TripsHeader } from './shared'

export const dynamic = 'force-dynamic'

export default async function TripsFindPage({
  searchParams,
}: {
  searchParams: Promise<{
    error?: string
    saved?: string
    parks?: string
    stay?: string
    drive?: string
    from?: string
    to?: string
    days?: string
    brand?: string
    area?: string
    tier?: string
    way?: string
    resort?: string
    under?: string
    definite?: string
  }>
}) {
  const { error, saved, parks: parksParam, stay: stayParam, drive: driveParam, ...explorerParams } = await searchParams
  const { engine } = await requireEngine()
  // Explore (D55): the park days asked for in the address, else the family's usual. The trip explorer (D68) prices whole trips by car, every Disney resort, narrowed by the chips in the address; a search it can't read says why in its own section.
  const parkDays = parseParkDays(parksParam)
  const [explored, explorer, homeDrive, weekWeights] = await Promise.all([
    engine.explore({ parkDays, stay: stayParam ?? null }),
    engine.exploreOptions(explorerParams).catch((e: unknown) => (e instanceof TripDataError ? e.message : Promise.reject(e))),
    engine.homeDrive(),
    engine.weekWeights(),
  ])
  const lookedUp = /^\d+:\d+$/.test(driveParam ?? '') ? { miles: Number(driveParam!.split(':')[0]), minutes: Number(driveParam!.split(':')[1]) } : null

  return (
    <>
      <TripsHeader current="find" error={error} saved={saved} />
      <h2 id="explorer" className={sectionTitle + ' mt-0'}>
        Trip explorer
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
          <ExplorerSection view={explorer} />
        )}
      </Card>

      <h2 id="explore" className={sectionTitle}>
        Best times to go
      </h2>
      <Card>
        <ExploreSection result={explored} parks={parkDays ? parksParam!.trim() : null} drive={homeDrive} lookedUp={lookedUp} judged={weightsSentence(weekWeights)} />
      </Card>
    </>
  )
}
