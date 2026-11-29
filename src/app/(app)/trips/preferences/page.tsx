/**
 * Trips, Preferences: our defaults, what "best" means for us. The usual
 * party and its extras (D68), the trip shape and how a week is judged
 * (D25, D55), and the weeks we cannot go.
 */
import Link from 'next/link'
import { requireEngine } from '@/server/session'
import { Card } from '@/components/ui'
import { saveBlackoutDatesAction, saveWeekSettingsAction, saveUsualPartyAction } from '@/server/actions'
import {

  driversWords,
  easyStretchField,
  usualDrivers,
  usualPartyOf,
  usualPeopleRows,
  peopleToPick,
  accountsHeldOutside,
  importanceOf,
  IMPORTANCES,
  IMPORTANCE_WORDS,
  weightsSentence,
  PARK_LABELS,
  ADD_ON_PARKS,
  LIGHTNING_LANE_CHOICES,
  LIGHTNING_LANE_WORDS,
  stayKey,
  stayWords,
} from '@/domain'

import { PartyFields } from '../party-fields'

import { input, secondaryButton, sectionTitle, TripsHeader } from '../shared'

export const dynamic = 'force-dynamic'

/** The three questions behind the score (D25), each answered A lot / Some / A little / Not at all. */
const WEIGHT_QUESTIONS: readonly { key: 'busy' | 'price' | 'school'; field: string; label: string }[] = [
  { key: 'busy', field: 'weight_busy', label: 'Quiet parks' },
  { key: 'price', field: 'weight_price', label: 'A cheap stay' },
  { key: 'school', field: 'weight_school', label: 'Missing no school' },
]

export default async function TripsPreferencesPage({
  searchParams,
}: {
  searchParams: Promise<{
    error?: string
    saved?: string
  }>
}) {
  const { error, saved } = await searchParams
  const { engine } = await requireEngine()
  const [shape, stays, horizonMonths, weekWeights, blackouts, people, members, addOns, prices] = await Promise.all([
    engine.tripShape(),
    engine.lodgingStays(),
    engine.horizonMonths(),
    engine.weekWeights(),
    engine.blackoutDates(),
    engine.people(),
    engine.householdMembers(),
    engine.tripAddOns(),
    engine.referencePrices(),
  ])
  const drivers = usualDrivers(shape, usualPartyOf(people))
  const partyRows = usualPeopleRows(people)
  const otherNames = peopleToPick(people)
    .filter((p) => p.usualPosition === null)
    .map((p) => p.name)
  const stayChoices = stays.includes(stayKey(shape.stay)) ? stays : [...stays, stayKey(shape.stay)]

  return (
    <>
      <TripsHeader current="preferences" error={error} saved={saved} />
      {/* Wide screens: the rest in columns (D48). */}
      <div data-wide="" className="lg:columns-2 lg:gap-6 2xl:columns-3">
        <section className="break-inside-avoid pt-8 empty:hidden [&>h2:first-child]:mt-0">
          <h2 id="usual-party" className={sectionTitle}>
            Who usually goes
          </h2>
          <Card>
            <p className="mb-4 text-xs leading-snug text-[var(--color-ink-soft)]">
              A new trip starts with these people, and the trip explorer prices every option for them: each ticket, with Park Hopper for everyone
              or nobody (or person by person), and the extras below. A trip can still change any of it. Someone who signs in can be linked to
              their account, and is then shown by its first name.
            </p>
            <form action={saveUsualPartyAction} className="space-y-4">
              <PartyFields
                initial={partyRows}
                initialHopper={addOns.parkHopper}
                members={members}
                heldOutside={accountsHeldOutside(people, partyRows.map((r) => r.personId))}
                otherNames={otherNames}
              />
              <fieldset className="space-y-2">
                <legend className="text-sm font-medium">What we usually add</legend>
                <label className="flex items-center gap-2 text-sm">
                  <input type="checkbox" name="memory_maker" defaultChecked={addOns.memoryMaker} />
                  Memory Maker
                </label>
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                  {ADD_ON_PARKS.map((park) => (
                    <label key={park} className="block text-xs text-[var(--color-ink-soft)]">
                      Lightning Lane, {PARK_LABELS[park]}
                      <select name={`lightning_lane_${park}`} defaultValue={addOns.lightningLane[park]} className={input}>
                        {LIGHTNING_LANE_CHOICES.map((c) => (
                          <option key={c} value={c}>
                            {LIGHTNING_LANE_WORDS[c]}
                          </option>
                        ))}
                      </select>
                    </label>
                  ))}
                </div>
              </fieldset>
              <button type="submit" className={secondaryButton}>
                Save who usually goes
              </button>
            </form>
          </Card>
        </section>

        <section className="break-inside-avoid pt-8 empty:hidden [&>h2:first-child]:mt-0">
          <h2 id="best-weeks" className={sectionTitle}>
            How we like to go
          </h2>
          <Card>
            <p className="mb-4 text-xs leading-snug text-[var(--color-ink-soft)]">
              The best times to go on Find are trips of this shape: park days with a travel day each side. A drive longer than an easy stretch
              can leave the evening before and finish in the morning; when a travel day would cost school, that makes the first day a quick park
              day. Each trip also lists its ten best weeks of its own length. A week you cannot go is left out.
            </p>
            <form action={saveWeekSettingsAction} className="grid grid-cols-2 gap-2 sm:grid-cols-4">
              <label className="block text-xs text-[var(--color-ink-soft)]">
                Fewest park days
                <input name="park_days_min" inputMode="numeric" defaultValue={shape.parkDaysMin} className={input} />
              </label>
              <label className="block text-xs text-[var(--color-ink-soft)]">
                Most park days
                <input name="park_days_max" inputMode="numeric" defaultValue={shape.parkDaysMax} className={input} />
              </label>
              <label className="block text-xs text-[var(--color-ink-soft)]">
                Easy stretch, hours
                <input
                  name="easy_stretch_hours"
                  inputMode="decimal"
                  defaultValue={easyStretchField(shape, drivers.count).typed}
                  placeholder={easyStretchField(shape, drivers.count).usual}
                  className={input}
                />
              </label>
              <p className="col-span-2 text-xs text-[var(--color-ink-soft)] sm:col-span-4">
                {driversWords(drivers)}
              </p>
              <label className="col-span-2 flex items-center gap-2 text-sm sm:col-span-4">
                <input type="checkbox" name="split_when_free" defaultChecked={shape.splitWhenFree} />
                Split a long drive whenever it costs nothing
              </label>
              <label className="col-span-2 block text-xs text-[var(--color-ink-soft)] sm:col-span-4">
                Where we usually stay, for what a night costs
                <select name="stay" defaultValue={stayKey(shape.stay)} className={input}>
                  {(stayChoices.length > 0 ? stayChoices : ['all']).map((k) => (
                    <option key={k} value={k}>
                      {stayWords(k)}
                    </option>
                  ))}
                </select>
              </label>
              <label className="block text-xs text-[var(--color-ink-soft)]">
                Months ahead
                <input name="horizon_months" inputMode="numeric" defaultValue={horizonMonths} className={input} />
              </label>
              <div className="col-span-2 space-y-2 sm:col-span-4">
                <p className="text-sm font-medium">How much does each matter?</p>
                {WEIGHT_QUESTIONS.map((q) => (
                  <fieldset key={q.field} className="flex flex-wrap items-center gap-x-4 gap-y-1">
                    <legend className="float-left w-40 text-sm">{q.label}</legend>
                    <div className="flex flex-wrap gap-1">
                      {IMPORTANCES.map((level) => (
                        <label key={level} className="cursor-pointer">
                          <input
                            type="radio"
                            name={q.field}
                            value={level}
                            defaultChecked={importanceOf(weekWeights[q.key]) === level}
                            className="peer sr-only"
                          />
                          <span className="inline-block rounded-full border border-[var(--color-line)] px-3 py-1 text-sm peer-checked:border-[var(--color-accent)] peer-checked:bg-[var(--color-accent-soft)] peer-checked:font-medium peer-focus-visible:ring-2 peer-focus-visible:ring-[var(--color-accent)]">
                            {IMPORTANCE_WORDS[level]}
                          </span>
                        </label>
                      ))}
                    </div>
                  </fieldset>
                ))}
                <p className="rounded-lg bg-[var(--color-accent-soft)] p-2 text-xs">{weightsSentence(weekWeights)}</p>
              </div>
              <button type="submit" className={secondaryButton + ' col-span-2 sm:col-span-4'}>
                Save how we like to go
              </button>
            </form>
          </Card>
        </section>

        <section className="break-inside-avoid pt-8 empty:hidden [&>h2:first-child]:mt-0">
          <h2 id="blackout" className={sectionTitle}>Weeks we cannot go</h2>
          <Card>
            <p className="mb-4 text-xs leading-snug text-[var(--color-ink-soft)]">
              School terms, work trips, the recital. A trip&apos;s &ldquo;When&rdquo; section flags any week that runs into
              one of these. Leave a row blank to drop it.
            </p>
            <form action={saveBlackoutDatesAction} className="space-y-2">
              {[...blackouts, { from: '', to: '', label: '' }, { from: '', to: '', label: '' }].map((b, i) => (
                <div key={i} className="grid grid-cols-2 gap-2 sm:grid-cols-[1fr_1fr_1.4fr]">
                  <label className="block text-xs text-[var(--color-ink-soft)]">
                    From
                    <input name="blackout_from" type="date" defaultValue={b.from} className={input} />
                  </label>
                  <label className="block text-xs text-[var(--color-ink-soft)]">
                    To
                    <input name="blackout_to" type="date" defaultValue={b.to} className={input} />
                  </label>
                  <label className="col-span-2 block text-xs text-[var(--color-ink-soft)] sm:col-span-1">
                    What
                    <input name="blackout_label" defaultValue={b.label} placeholder="School term" className={input} />
                  </label>
                </div>
              ))}
              <button type="submit" className={secondaryButton}>
                Save these weeks
              </button>
            </form>
          </Card>
        </section>
      </div>
    </>
  )
}
