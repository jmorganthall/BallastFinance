/**
 * One set of dates opened from Find (D68, proposed): Google Flights' second
 * step. The dates are chosen; now the resort, Lightning Lane, Park Hopper,
 * Memory Maker and the drive, each with what it does to the total. The
 * search rides along in the address, so the chips and the add-ons change
 * the figures here and on Find alike, and "All dates" goes back to the same
 * list. Every figure is the domain's (exploreOptions with a focus).
 */
import { Suspense } from 'react'
import Link from 'next/link'
import { redirect } from 'next/navigation'
import { requireEngine } from '@/server/session'
import { Card, Problem } from '@/components/ui'
import {
  AREA_WORDS,
  CERTAINTY_WORDS,
  deltaWords,
  DRIVE_CHOICE_WORDS,
  dvcOpenWords,
  dvcRentalWords,
  explorerHref,
  flatParams,
  formatCents,
  hoursWords,
  optionTripHref,
  parksWords,
  partyCountWords,
  tierWords,
  TRANSPORT_WORDS,
  TripDataError,
  ROOM_KIND_WORDS,
} from '@/domain'
import { ChipMenus } from '../chip-menus'
import { AddOnPicker, datesWords, DriveMenu, NarrowingMenus, PartRows, resortWords } from '../explorer'
import { sectionTitle, smallButton, TripsHeader } from '../shared'

export const dynamic = 'force-dynamic'

const TRAVEL = new Set(['fuel', 'tolls'])
const EXTRAS = new Set(['lightning_lane', 'park_hopper', 'memory_maker'])

export default async function TripWindowPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const params = flatParams(await searchParams)
  const { engine } = await requireEngine()
  const view = await engine.exploreOptions(params).catch((e: unknown) => (e instanceof TripDataError ? e.message : Promise.reject(e)))

  if (typeof view === 'string') {
    return (
      <>
        <TripsHeader current="find" error={undefined} saved={undefined} />
        <Problem>{view}</Problem>
        <Link href="/trips#explorer" className={smallButton + ' mt-3 inline-block'}>
          Back to Find
        </Link>
      </>
    )
  }
  if (!view.search.focus) redirect(explorerHref(view.search))

  const back = explorerHref(view.search, { focus: null })
  const first = view.focused[0]
  if (!first) {
    return (
      <div data-find="">
        <Suspense fallback={null}>
          <ChipMenus />
        </Suspense>
        <TripsHeader current="find" error={undefined} saved={undefined} />
        <Link href={back} className="text-sm underline">
          ‹ All dates
        </Link>
        <Card className="mt-4">
          <p className="text-sm">
            {view.windows === 0
              ? 'These dates run into a day we cannot go, or have passed.'
              : 'No resort fits these dates with these chips and this ceiling.'}
          </p>
          <div className="mt-3 flex flex-wrap gap-2">
            <NarrowingMenus view={view} />
          </div>
        </Card>
      </div>
    )
  }

  const w = first.window
  const fixed = first.parts.filter((p) => !p.varies)
  const travel = fixed.filter((p) => TRAVEL.has(p.key))
  const extras = fixed.filter((p) => EXTRAS.has(p.key))
  const rest = fixed.filter((p) => !TRAVEL.has(p.key) && !EXTRAS.has(p.key))
  const fixedCents = fixed.reduce((s, p) => s + (p.cents === null ? 0 : p.cents), 0)
  const reasons = first.reasons.filter((r) => !/in all|no price for these nights/.test(r))

  // data-wide: on a wide screen the resorts take the left and the add-ons, the drive and the rest sit beside them.
  return (
    <div data-wide="" data-find="">
      <Suspense fallback={null}>
        <ChipMenus />
      </Suspense>
      <TripsHeader current="find" error={undefined} saved={undefined} />
      <Link href={back} className="text-sm underline">
        ‹ All dates
      </Link>
      <h2 className="mt-3 text-xl font-semibold">{datesWords(w.startDate, w.endDate)}</h2>
      <p className="text-sm text-[var(--color-ink-soft)]">{first.words}</p>
      <p className="text-xs text-[var(--color-ink-soft)]">{reasons.join(' · ')}</p>
      <p className="text-xs text-[var(--color-ink-soft)]">
        For {partyCountWords(view.people)} · {parksWords(view.search.parks)} · {view.search.drive ? DRIVE_CHOICE_WORDS[view.search.drive].toLowerCase() : 'our usual drive'} ·{' '}
        {view.search.room ? ROOM_KIND_WORDS[view.search.room].toLowerCase() : 'the cheapest room that fits'}
      </p>

      <div className="xl:grid xl:grid-cols-[minmax(0,3fr)_minmax(0,2fr)] xl:items-start xl:gap-x-6">
        <section>
          <h2 className={sectionTitle}>Where to stay</h2>
          <Card>
            <div className="flex flex-wrap gap-2">
              <NarrowingMenus view={view} />
            </div>
            <ol className="mt-4 divide-y divide-[var(--color-line)]">
              {view.focused.map((o, i) => {
                const sleeping = o.parts.find((p) => p.key === 'sleeping')
                const ways = [...new Set(o.resort.ways.map((x) => TRANSPORT_WORDS[x.mode]))]
                const where = [o.resort.area ? AREA_WORDS[o.resort.area] : null, tierWords(o.resort.resort.brand, o.resort.resort.tier), ways.length > 0 ? ways.join(', ') : null]
                  .filter((p): p is string => p !== null)
                  .join(' · ')
                const more = i === 0 || o.totalCents === null || first.totalCents === null ? null : o.totalCents - first.totalCents
                return (
                  <li key={o.resort.resort.id} className="flex items-start justify-between gap-4 py-3">
                    <div className="min-w-0 text-sm">
                      <span className="block font-medium">{resortWords(o.resort.resort.name)}</span>
                      <span className="block text-xs text-[var(--color-ink-soft)]">{where}</span>
                      {sleeping ? <span className="block text-xs text-[var(--color-ink-soft)]">{sleeping.detail}</span> : null}
                      {o.dvc && o.dvc.rental ? <span className="block text-xs text-[var(--color-ink-soft)]">{dvcRentalWords(o.dvc.rental)}</span> : null}
                      {o.dvc && o.dvc.availability ? <span className="block text-xs text-[var(--color-ink-soft)]">{dvcOpenWords(o.dvc.availability)}</span> : null}
                      <Link href={optionTripHref(o)} className={smallButton + ' mt-2 inline-block'}>
                        Make this a trip
                      </Link>
                    </div>
                    <div className="shrink-0 text-right">
                      <span className="block text-lg font-semibold">{o.totalCents === null ? 'No price yet' : formatCents(o.totalCents)}</span>
                      <span className="block text-xs text-[var(--color-ink-soft)]">{more === null ? (i === 0 ? 'cheapest' : '') : deltaWords(more)}</span>
                      <span className="block text-xs text-[var(--color-ink-soft)]">{CERTAINTY_WORDS[o.certainty]}</span>
                    </div>
                  </li>
                )
              })}
            </ol>
            <p className="mt-2 text-xs text-[var(--color-ink-soft)]">
              Each total is the whole trip. Only sleeping changes between resorts; everything below is the same at each, {formatCents(fixedCents)} in all
              {fixed.some((p) => p.cents === null) ? `, without ${fixed.filter((p) => p.cents === null).map((p) => p.label.toLowerCase()).join(' and ')}` : ''}.
            </p>
          </Card>
        </section>

        <section>
          <h2 className={sectionTitle}>Lightning Lane and extras</h2>
          <Card>
            <AddOnPicker view={view} />
            {extras.length > 0 ? (
              <div className="mt-4 border-t border-[var(--color-line)] pt-3">
                <PartRows parts={extras} />
              </div>
            ) : (
              <p className="mt-4 border-t border-[var(--color-line)] pt-3 text-sm text-[var(--color-ink-soft)]">No Lightning Lane, Park Hopper or Memory Maker on these dates.</p>
            )}
          </Card>

          <h2 className={sectionTitle}>Getting there</h2>
          <Card>
            <div className="mb-3">
              <DriveMenu view={view} />
            </div>
            <p className="text-sm">
              {view.drive ? `${view.drive.miles} miles, ${hoursWords(view.drive.minutes)} each way by car. ` : 'The drive has not been looked up yet, so each travel day is a full one. '}
              {w.roadNights > 0 ? `${w.roadNights} ${w.roadNights === 1 ? 'night' : 'nights'} on the road, counted in sleeping.` : 'No nights on the road.'}
            </p>
            <div className="mt-3">
              <PartRows parts={travel} />
            </div>
            {view.drive ? null : (
              <Link href="/trips#explore" className={smallButton + ' mt-3 inline-block'}>
                Look up the drive on Find
              </Link>
            )}
          </Card>

          <h2 className={sectionTitle}>The rest of the trip</h2>
          <Card>
            <PartRows parts={rest} />
          </Card>
        </section>
      </div>
    </div>
  )
}
