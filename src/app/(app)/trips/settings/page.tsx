/**
 * Trips, Settings: the facts Ballast prices with. Where home is, the
 * school calendar (D59) and the usual figures.
 */
import Link from 'next/link'
import { requireEngine } from '@/server/session'
import { Card, humanDate, Pill } from '@/components/ui'
import {

  addSchoolDayOffAction,
  discardSchoolCalendarAction,
  keepSchoolCalendarAction,
  readSchoolCalendarSourceAction,
  removeSchoolDayOffAction,
  saveSchoolYearDaysAction,
  saveHomeAddressAction,
  saveReferencePricesAction,
  saveSchoolCalendarSourcesAction,
} from '@/server/actions'
import { readerEnabled } from '@/server/reader'
import {
  dollarsForInput,
  homeIsLocated,
  percentForInput,
  referenceFreshness,
  shortDate,
  sourceName,
  weekdayName,
  type SchoolCalendarSourceKind,
  type SchoolDayOff,
} from '@/domain'

import { input, secondaryButton, sectionTitle, smallButton, TripsHeader } from '../shared'

export const dynamic = 'force-dynamic'

const SOURCE_KIND_WORDS: Record<SchoolCalendarSourceKind, string> = { ical: 'Calendar feed (.ics)', pdf: 'PDF', page: 'Web page' }

/** Where a day off came from, in a word or two. */
function dayOffSourceName(source: string): string {
  if (source === 'typed') return 'typed'
  if (source === 'ical') return 'from the feed'
  if (source.startsWith('read:')) return 'read from the document'
  return source
}

/** Under a first or last day of school: where it came from, or, while nobody has said, what it is counted from (D59); asked for when the other end alone counts nothing. */
function schoolYearEndWords(stated: { date: string; source: string } | null, guess: string | null, which: 'first' | 'last', askForIt: boolean): string {
  if (!stated && askForIt) return `Add the ${which} day too: until both are set, this year is not counted`
  if (stated) {
    const words = dayOffSourceName(stated.source)
    return words.charAt(0).toUpperCase() + words.slice(1)
  }
  if (guess) return `Not set: counted from the ${which} day off, ${weekdayName(guess).slice(0, 3)} ${shortDate(guess)}`
  return 'Not set'
}

function bySchoolYear(days: readonly SchoolDayOff[]): { schoolYear: string; days: SchoolDayOff[] }[] {
  const groups = new Map<string, SchoolDayOff[]>()
  for (const d of days) groups.set(d.schoolYear, [...(groups.get(d.schoolYear) ?? []), d])
  return [...groups].map(([schoolYear, list]) => ({ schoolYear, days: list })).sort((a, b) => a.schoolYear.localeCompare(b.schoolYear))
}

export default async function TripsSettingsPage({
  searchParams,
}: {
  searchParams: Promise<{
    error?: string
    saved?: string
    read?: string
  }>
}) {
  const { error, saved } = await searchParams
  const { engine } = await requireEngine()
  const [home, daysOff, schoolYears, calendarSources, pendingCalendar, prices] = await Promise.all([
    engine.homeLocation(),
    engine.schoolDaysOff(),
    engine.schoolYearsAhead(),
    engine.schoolCalendarSources(),
    engine.pendingSchoolCalendar(),
    engine.referencePrices(),
  ])
  const today = engine.today()
  const readerOn = readerEnabled()
  const stale = prices.filter((p) => referenceFreshness(p, today).stale)

  return (
    <>
      <TripsHeader current="settings" error={error} saved={saved} />
      {saved === 'home' ? (
        <p className="mb-4 rounded-xl bg-[var(--color-ahead-soft)] p-3 text-sm text-[var(--color-ahead)]">
          Home saved{home?.resolvedName ? ` and found on the map: ${home.resolvedName}` : ''}.
        </p>
      ) : null}
      <div data-wide="" className="lg:columns-2 lg:gap-6 2xl:columns-3">
        <section className="break-inside-avoid pt-8 empty:hidden [&>h2:first-child]:mt-0">
          <h2 id="home" className={sectionTitle}>Where home is</h2>
          <Card>
            <p className="mb-4 text-xs leading-snug text-[var(--color-ink-soft)]">
              For looking up the drive to Orlando. Type the address; saving finds it on the map once, through the public
              OpenStreetMap service, and keeps the spot. Nothing is sent anywhere except when you press save.
            </p>
            {home ? (
              <p className="mb-4 text-sm">
                {homeIsLocated(home) ? (
                  <>
                    <strong>{home.address ?? home.label}</strong>
                    {home.resolvedName ? (
                      <span className="block text-xs text-[var(--color-ink-soft)]">
                        Found on the map as {home.resolvedName}
                        {home.geocodedOn ? `, ${humanDate(home.geocodedOn)}` : ''}.
                      </span>
                    ) : (
                      <span className="block text-xs text-[var(--color-ink-soft)]">Saved as a spot on the map, before addresses were typed here.</span>
                    )}
                  </>
                ) : (
                  <>
                    <strong>{home.address ?? home.label}</strong>
                    <span className="block text-xs text-[var(--color-behind)]">
                      Not found on the map yet, so the drive cannot be looked up. Check the address and save it again.
                    </span>
                  </>
                )}
              </p>
            ) : null}
            <form action={saveHomeAddressAction} className="space-y-4">
              <label className="block text-sm font-medium">
                Address
                <input
                  name="address"
                  required
                  defaultValue={home?.address ?? ''}
                  placeholder="123 Main St, Springfield, IL 62701"
                  autoComplete="street-address"
                  className={input}
                />
              </label>
              <button type="submit" className={secondaryButton}>
                Save and find it on the map
              </button>
            </form>
          </Card>
        </section>

        <section className="break-inside-avoid pt-8 empty:hidden [&>h2:first-child]:mt-0">
          <h2 id="school" className={sectionTitle}>
            School calendar
          </h2>
          {pendingCalendar ? (
            <Card className="mb-4 bg-[var(--color-accent-soft)]">
              <h3 className="font-semibold">Days off school, as {pendingCalendar.label} lists them</h3>
              <p className="mt-1 text-sm">
                {pendingCalendar.items.length} {pendingCalendar.items.length === 1 ? 'day' : 'days'}
                {pendingCalendar.schoolYear ? ` for ${pendingCalendar.schoolYear}` : ''}, {dayOffSourceName(pendingCalendar.source)} on{' '}
                {humanDate(pendingCalendar.readOn)}. Look them over; nothing is a day off until you keep
                them.
                {pendingCalendar.source.startsWith('read:') ? ' The reader can misread a table, so check the dates against the document.' : ''}
              </p>
              {(pendingCalendar.yearDays ?? []).length > 0 ? (
                <ul className="mt-2 text-sm">
                  {(pendingCalendar.yearDays ?? []).map((d) => (
                    <li key={`${d.schoolYear}|${d.which}`}>
                      {d.which === 'first' ? 'First' : 'Last'} day of school for {d.schoolYear}: {weekdayName(d.date).slice(0, 3)} {shortDate(d.date)},{' '}
                      {d.date.slice(0, 4)} <span className="text-xs text-[var(--color-ink-soft)]">· {d.label}</span>
                    </li>
                  ))}
                </ul>
              ) : null}
              <ul className="mt-2 max-h-64 overflow-y-auto text-xs text-[var(--color-ink-soft)]">
                {pendingCalendar.items.map((d) => (
                  <li key={`${d.date}|${d.label}`}>
                    {weekdayName(d.date).slice(0, 3)} {shortDate(d.date)}, {d.date.slice(0, 4)} · {d.label}
                  </li>
                ))}
                {pendingCalendar.notes.map((n) => (
                  <li key={n} className="mt-1 italic">
                    {n}
                  </li>
                ))}
              </ul>
              <div className="mt-4 flex gap-2">
                <form action={keepSchoolCalendarAction} className="flex-1">
                  <button type="submit" className={secondaryButton}>
                    Keep these
                  </button>
                </form>
                <form action={discardSchoolCalendarAction} className="flex-1">
                  <button type="submit" className={secondaryButton}>
                    Not now
                  </button>
                </form>
              </div>
            </Card>
          ) : null}
          <Card>
            <h3 className="text-sm font-semibold">When school starts and ends</h3>
            <p className="mb-2 text-xs leading-snug text-[var(--color-ink-soft)]">
              Every day before the first day of school and after the last is summer: no school missed, and the calendar
              shades it. A district&apos;s calendar feed fills these in when it names them; what you type here stays.
            </p>
            <ul className="mb-4 divide-y divide-[var(--color-line)]">
              {schoolYears.map((y) => (
                <li key={y.schoolYear} className="py-2">
                  <form action={saveSchoolYearDaysAction} className="grid grid-cols-[1fr_1fr_auto] items-end gap-2">
                    <input type="hidden" name="school_year" value={y.schoolYear} />
                    <input type="hidden" name="first_day_was" value={y.first?.date ?? ''} />
                    <input type="hidden" name="last_day_was" value={y.last?.date ?? ''} />
                    <p className="col-span-3 text-xs font-semibold uppercase tracking-wide text-[var(--color-ink-soft)]">{y.schoolYear}</p>
                    <label className="block text-xs text-[var(--color-ink-soft)]">
                      First day of school
                      <input name="first_day" type="date" defaultValue={y.first?.date ?? ''} className={input} />
                      <span className="mt-0.5 block">{schoolYearEndWords(y.first, y.guessFirst, 'first', !y.counted && y.last !== null)}</span>
                    </label>
                    <label className="block text-xs text-[var(--color-ink-soft)]">
                      Last day of school
                      <input name="last_day" type="date" defaultValue={y.last?.date ?? ''} className={input} />
                      <span className="mt-0.5 block">{schoolYearEndWords(y.last, y.guessLast, 'last', !y.counted && y.first !== null)}</span>
                    </label>
                    <button type="submit" className={`${smallButton} self-start mt-4`}>
                      Save
                    </button>
                  </form>
                </li>
              ))}
            </ul>
            <h3 className="text-sm font-semibold">Days off school</h3>
            <p className="mb-4 text-xs leading-snug text-[var(--color-ink-soft)]">
              Days off school make long weekends, and a trip on a school day is a day missed. The best-weeks list on each trip
              uses both. Type the days, or point at the district&apos;s calendar below and read it in.
            </p>
            {daysOff.length === 0 ? (
              <p className="mb-4 text-sm text-[var(--color-ink-soft)]">
                No days off yet, so every weekday counts as school. Federal holidays are already known.
              </p>
            ) : (
              bySchoolYear(daysOff).map((group) => (
                <div key={group.schoolYear} className="mb-4">
                  <h3 className="text-xs font-semibold uppercase tracking-wide text-[var(--color-ink-soft)]">{group.schoolYear}</h3>
                  <ul className="mt-1 divide-y divide-[var(--color-line)]">
                    {group.days.map((d) => (
                      <li key={d.id} className="flex items-center justify-between gap-4 py-1.5 text-sm">
                        <span className="min-w-0">
                          {weekdayName(d.date).slice(0, 3)} {shortDate(d.date)}, {d.date.slice(0, 4)} · {d.label}
                          <span className="block text-xs text-[var(--color-ink-soft)]">{dayOffSourceName(d.source)}</span>
                        </span>
                        <form action={removeSchoolDayOffAction}>
                          <input type="hidden" name="day_off_id" value={d.id} />
                          <button type="submit" className="text-xs text-[var(--color-behind)] underline underline-offset-4">
                            Remove
                          </button>
                        </form>
                      </li>
                    ))}
                  </ul>
                </div>
              ))
            )}
            <form action={addSchoolDayOffAction} className="grid grid-cols-2 items-end gap-2 sm:grid-cols-[1fr_1.4fr_0.8fr_auto]">
              <label className="block text-xs text-[var(--color-ink-soft)]">
                Date
                <input name="date" type="date" required className={input} />
              </label>
              <label className="block text-xs text-[var(--color-ink-soft)]">
                What
                <input name="label" required placeholder="Teacher work day" className={input} />
              </label>
              <label className="block text-xs text-[var(--color-ink-soft)]">
                School year
                <input name="school_year" placeholder="2026-27" className={input} />
              </label>
              <button type="submit" className={smallButton}>
                Add
              </button>
            </form>

            <h3 className="mt-6 text-sm font-semibold">Where the calendar is</h3>
            <p className="mb-2 text-xs leading-snug text-[var(--color-ink-soft)]">
              A district&apos;s calendar feed is read straight in. A PDF or a web page has no fixed shape, so those go to the
              reader, which shows you what it found before anything is kept.
              {readerOn
                ? ''
                : ' The reader is off on this machine: add a reader key in the environment to read PDFs and pages.'}
            </p>
            {calendarSources.length > 0 ? (
              <ul className="mb-4 divide-y divide-[var(--color-line)]">
                {calendarSources.map((s, i) => (
                  <li key={`${s.url}|${i}`} className="flex items-center justify-between gap-4 py-2 text-sm">
                    <span className="min-w-0">
                      {s.label}
                      <span className="block truncate text-xs text-[var(--color-ink-soft)]">
                        {SOURCE_KIND_WORDS[s.kind]} · {s.url}
                      </span>
                    </span>
                    <form action={readSchoolCalendarSourceAction}>
                      <input type="hidden" name="source_index" value={i} />
                      <button type="submit" className={smallButton} disabled={s.kind !== 'ical' && !readerOn}>
                        Read it
                      </button>
                    </form>
                  </li>
                ))}
              </ul>
            ) : null}
            <form action={saveSchoolCalendarSourcesAction} className="space-y-2">
              {[...calendarSources, { label: '', url: '', kind: 'ical' as SchoolCalendarSourceKind }].map((s, i) => (
                <div key={i} className="grid grid-cols-1 gap-2 sm:grid-cols-[1fr_1.6fr_1fr]">
                  <label className="block text-xs text-[var(--color-ink-soft)]">
                    Name
                    <input name="source_label" defaultValue={s.label} placeholder="District calendar" className={input} />
                  </label>
                  <label className="block text-xs text-[var(--color-ink-soft)]">
                    Link
                    <input name="source_url" type="url" defaultValue={s.url} placeholder="https://" className={input} />
                  </label>
                  <label className="block text-xs text-[var(--color-ink-soft)]">
                    Kind
                    <select name="source_kind" defaultValue={s.kind} className={input}>
                      {(Object.keys(SOURCE_KIND_WORDS) as SchoolCalendarSourceKind[]).map((kind) => (
                        <option key={kind} value={kind}>
                          {SOURCE_KIND_WORDS[kind]}
                        </option>
                      ))}
                    </select>
                  </label>
                </div>
              ))}
              <button type="submit" className={secondaryButton}>
                Save the calendar links
              </button>
            </form>
          </Card>
        </section>

        <section className="break-inside-avoid pt-8 empty:hidden [&>h2:first-child]:mt-0">
          <h2 id="figures" className={sectionTitle}>Our usual figures</h2>
          <Card>
            <p className="mb-4 text-xs leading-snug text-[var(--color-ink-soft)]">
              Where every new trip&apos;s figures start. Each one has the date it was checked and where; nothing Disney
              sells can be looked up by the app, so these are yours to keep current. Changing a figure marks it checked
              today unless you type a date.
              {stale.length > 0 ? ` ${stale.length} ${stale.length === 1 ? 'is' : 'are'} over six months old.` : ''}
            </p>
            <form action={saveReferencePricesAction} className="space-y-4">
              <ul className="divide-y divide-[var(--color-line)]">
                {prices.map((price) => {
                  const fresh = referenceFreshness(price, today)
                  return (
                    <li key={price.key} className="py-3 first:pt-0 last:pb-0">
                      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
                        <span className="text-sm font-medium">{price.label}</span>
                        <span className="text-xs text-[var(--color-ink-soft)]">
                          {sourceName(price.sourceUrl)}, {humanDate(price.asOf)}
                          {fresh.stale ? (
                            <>
                              {' '}
                              <Pill tone="caution">over six months old</Pill>
                            </>
                          ) : null}
                        </span>
                      </div>
                      <div className="mt-1 grid grid-cols-2 gap-2 sm:grid-cols-3">
                        <label className="block text-xs text-[var(--color-ink-soft)]">
                          {price.unit === 'percent' ? 'Percent' : 'Amount'}
                          <input
                            name={`amount_${price.key}`}
                            inputMode="decimal"
                            defaultValue={price.unit === 'percent' ? percentForInput(price.amountCents) : dollarsForInput(price.amountCents)}
                            className={input}
                          />
                        </label>
                        <label className="block text-xs text-[var(--color-ink-soft)]">
                          Checked on
                          <input name={`as_of_${price.key}`} type="date" defaultValue={price.asOf} className={input} />
                        </label>
                        <label className="col-span-2 block text-xs text-[var(--color-ink-soft)] sm:col-span-1">
                          Where (link)
                          <input name={`source_${price.key}`} type="url" defaultValue={price.sourceUrl ?? ''} placeholder="Blank if it is our own guess" className={input} />
                        </label>
                      </div>
                    </li>
                  )
                })}
              </ul>
              <button type="submit" className={secondaryButton}>
                Save the usual figures
              </button>
            </form>
          </Card>
        </section>
      </div>
    </>
  )
}
