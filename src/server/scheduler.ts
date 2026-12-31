/**
 * Scheduled jobs (PRD §8, §10).
 *
 * The app owns all computation on its own scheduler; n8n holds no logic, only
 * delivery. A cron expression here decides WHEN, the digest builders decide
 * WHAT, and the webhook decides only HOW it reaches a phone.
 *
 * Every job is wrapped so a failure in one household's digest cannot stop
 * another household's, and cannot crash the server.
 */

import cron, { type ScheduledTask } from 'node-cron'
import { db } from '@/db/client'
import { households } from '@/db/schema'
import {
  buildCheckInNudge,
  buildDueDatePrompts,
  buildPromoWarnings,
  buildWeeklyDigestIfDue,
  weeklyDigestDueToday,
} from '@/server/digest'
import { sendNotification } from '@/server/notifications'
import { Engine } from '@/server/engine'
import { runCrowds } from '@/server/crowd-run'
import { runDvcPull } from '@/server/dvc-pull-runner'
import { fetchMarketMortgageRate, marketRateFetchEnabled } from '@/server/market-rate'
import { checkDining } from '@/server/dining-check'
import { checkWaits } from '@/server/wait-check'
import { parkDataFetchEnabled } from '@/server/park-fetch'
import { tripFetchEnabled } from '@/server/trip-fetch'
import { compareDates } from '@/domain'

const TIMEZONE = process.env.HOUSEHOLD_TIMEZONE ?? 'America/Chicago'

/**
 * The time of day the digest goes out (PRD D31). It is checked every morning
 * and sent to a household only on its own transfer day, so the numbers in it
 * describe the week the reader is in. An older value naming a weekday, like
 * "0 8 * * 6", still works: it just never checks on the other days.
 */
const WEEKLY_DIGEST_CRON = process.env.DIGEST_CRON ?? '0 8 * * *'
// Daily, like the digest: the job checks each household's transfer day itself (D31).
const DUE_PROMPT_CRON = process.env.DUE_PROMPT_CRON ?? '0 9 * * *'
const CHECK_IN_NUDGE_CRON = process.env.CHECK_IN_NUDGE_CRON ?? '0 17 * * 0'
const PROMO_WARNING_CRON = process.env.PROMO_WARNING_CRON ?? '0 10 * * 1'
/**
 * Daily, though the survey is weekly (Thursdays): one small download a day
 * means a missed week heals itself the next morning, not the next Thursday.
 */
const MARKET_RATE_CRON = process.env.MARKET_RATE_CRON ?? '0 9 * * *'
/**
 * Ballast's own park data (PRD §16, D28, D70 proposed). Weather, the crowd
 * outlook and park hours overnight, when the sources have posted the day
 * ahead. Waits are read every half hour while parks are open, to build the
 * history behind how busy a day usually is; while a trip is on they are read
 * every five minutes, as often as the feed changes, for the in-park page.
 * Each is switched off on its own by setting its
 * cron to "off", and all of them by PARK_DATA_FETCH=off. They are reference
 * data shared by every household, so each runs once.
 */
const PARK_WEATHER_CRON = process.env.PARK_WEATHER_CRON ?? '15 3 * * *'
/** The forecast again through the day: a new one is made every six hours and can change a lot. Off with the overnight one. */
const PARK_FORECAST_CRON = process.env.PARK_FORECAST_CRON ?? '15 9,15,21 * * *'
const PARK_HOURS_CRON = process.env.PARK_HOURS_CRON ?? '45 3 * * *'
const WAIT_POLL_CRON = process.env.WAIT_POLL_CRON ?? '*/30 7-23 * * *'
/** Looked at each night, read every few days, and only while a trip is coming up (Engine.refreshDining). */
const DINING_CRON = process.env.DINING_CRON ?? '30 3 * * *'
/** Lightning Lane prices and sellout times, each night while a Disney World trip is coming up (Engine.refreshLightningLanes). */
const LIGHTNING_LANE_CRON = process.env.LIGHTNING_LANE_CRON ?? '50 3 * * *'
/** 6 AM to midnight Central is 7 AM to 1 AM at the parks: early entry to the last extended evening. */
const TRIP_WAIT_POLL_CRON = process.env.TRIP_WAIT_POLL_CRON ?? '*/5 6-23 * * *'
/**
 * The crowd calendars for the next twelve months, park by park (D70
 * proposed): weekly, Sunday early morning, kept as they arrive. The raw
 * pages are kept, and a level a person typed still wins.
 */
const CROWD_CALENDAR_CRON = process.env.CROWD_CALENDAR_CRON ?? '0 4 * * 0'
/**
 * Disney's published rates from resortings.com (D64 (7), proposed): once a
 * week, Monday early morning, and only while the household has the weekly
 * pull switched on under Data collection. A page that changed keeps itself
 * unless a rate moved more than a fifth; then it waits there for a person
 * (D70 proposed).
 */
const LODGING_PRICES_CRON = process.env.LODGING_PRICES_CRON ?? '30 4 * * 1'
/**
 * Disney's points charts (D66, proposed): once a month, the first at 4:15
 * AM, and only while the household has the monthly read switched on under
 * Data collection. Disney publishes a year's charts once, so a month is
 * often enough; a chart that changed keeps itself, its page kept raw (D70
 * proposed).
 */
const POINTS_CHARTS_CRON = process.env.POINTS_CHARTS_CRON ?? '15 4 1 * *'
/**
 * The DVC availability calendar (D72, D74 proposed): once a week, Monday at
 * 5 AM, after the resortings.com read at 4:30, and only while the household
 * has the pull switched on under Data collection. It covers the household's
 * Trips horizon, a month at a time when a month-wide answer lists each
 * night and a week at a time otherwise, one request at a time 3 or 5
 * seconds apart, skipping a block already kept in the last six days; the
 * first refusal stops it, and Data collection says why. It runs through
 * dvc-pull-runner.ts, so it never overlaps a "Pull now".
 */
const DVC_AVAILABILITY_CRON = process.env.DVC_AVAILABILITY_CRON ?? '0 5 * * 1'

const tasks: ScheduledTask[] = []

function baseUrl(): string {
  return process.env.AUTH_URL ?? 'http://localhost:3000'
}

async function forEachHousehold(
  label: string,
  run: (householdId: string, timezone: string) => Promise<void>,
): Promise<void> {
  try {
    const rows = await db.select().from(households)
    for (const household of rows) {
      try {
        await run(household.id, household.timezone)
      } catch (error) {
        console.error(`[cron:${label}] household ${household.id} failed:`, error)
      }
    }
  } catch (error) {
    console.error(`[cron:${label}] could not list households:`, error)
  }
}

/**
 * Reference data belongs to no household, but every write goes through an
 * engine bound to one (PRD §10). The first household stands in: the rows it
 * writes carry no household, and the settings it reads (park ids, the
 * outlook link) are the ones the screen's button would read too.
 */
async function referenceEngine(): Promise<Engine | null> {
  const [household] = await db.select().from(households).limit(1)
  if (!household) return null
  return new Engine({ householdId: household.id, actorUserId: null, timezone: household.timezone })
}

function schedule(expression: string, label: string, job: () => Promise<void>): void {
  if (expression.trim().toLowerCase() === 'off') {
    console.log(`[cron] ${label} is off`)
    return
  }
  if (!cron.validate(expression)) {
    console.error(`[cron:${label}] invalid expression "${expression}"; job not scheduled`)
    return
  }
  tasks.push(
    cron.schedule(
      expression,
      () => {
        void job().catch((error) => console.error(`[cron:${label}] failed:`, error))
      },
      { timezone: TIMEZONE },
    ),
  )
  console.log(`[cron] ${label} scheduled at "${expression}" (${TIMEZONE})`)
}

/** One download, stored for every household. A failure leaves the last rate in place. */
async function refreshMarketRate(): Promise<void> {
  const rate = await fetchMarketMortgageRate()
  if (!rate) {
    console.error('[cron:market-rate] FRED returned nothing that reads as a mortgage rate; keeping the last one')
    return
  }
  await forEachHousehold('market-rate', async (householdId, timezone) => {
    await new Engine({ householdId, actorUserId: null, timezone }).recordMarketMortgageRate(rate)
  })
}

async function refreshParkWeather(): Promise<void> {
  const engine = await referenceEngine()
  if (!engine) return
  const done = await engine.refreshParkData({ parts: ['weather', 'outlook'] })
  for (const line of done.notes) console.error(`[cron:park-weather] ${line}`)
  console.log(`[cron:park-weather] stored ${done.weather} weather days and ${done.outlook} outlook park-days`)
}

async function refreshForecast(): Promise<void> {
  const engine = await referenceEngine()
  if (!engine) return
  const done = await engine.refreshParkData({ parts: ['weather'], duringDay: true })
  for (const line of done.notes) console.error(`[cron:park-forecast] ${line}`)
  console.log(`[cron:park-forecast] stored ${done.weather} forecast days`)
}

/** Every night: the forecasts, then whatever of the past year's crowds is new. */
async function refreshParkWeatherAndPast(): Promise<void> {
  await refreshParkWeather()
  const engine = await referenceEngine()
  if (engine) await runCrowds(engine, { past: true, calendar: false })
}

async function refreshParkHours(): Promise<void> {
  const engine = await referenceEngine()
  if (!engine) return
  const done = await engine.refreshParkData({ parts: ['hours'] })
  for (const line of done.notes) console.error(`[cron:park-hours] ${line}`)
  console.log(`[cron:park-hours] stored ${done.hours} park-days of hours`)
}

async function pollWaits(): Promise<void> {
  const engine = await referenceEngine()
  if (!engine) return
  const done = await checkWaits(engine)
  for (const line of done.notes) console.error(`[cron:wait-poll] ${line}`)
  if (done.inserted > 0) console.log(`[cron:wait-poll] ${done.inserted} new postings`)
}

/** Every five minutes, but only while some household is on a trip. */
async function pollWaitsOnTrip(): Promise<void> {
  let onTrip = false
  await forEachHousehold('trip-wait-poll', async (householdId, timezone) => {
    onTrip ||= await new Engine({ householdId, actorUserId: null, timezone }).onTripNow()
  })
  if (onTrip) await pollWaits()
}

/** How hard each restaurant is to book, every few days while a trip is coming up; the engine decides whether it is time. */
async function refreshDining(): Promise<void> {
  const engine = await referenceEngine()
  if (!engine) return
  const done = await checkDining(engine)
  if (done.problem) console.error(`[cron:dining] ${done.problem}`)
  if (done.asked > 0) console.log(`[cron:dining] read ${done.asked} pages from SupaPark`)
}

/** What Lightning Lanes cost and when they run out; the engine decides whether there is anything to ask. */
async function refreshLightningLanes(): Promise<void> {
  const engine = await referenceEngine()
  if (!engine) return
  const done = await engine.refreshLightningLanes()
  if (done.problem) console.error(`[cron:lightning-lanes] ${done.problem}`)
  if (done.asked > 0) console.log(`[cron:lightning-lanes] read ${done.asked} pages from SupaPark`)
}

async function pullCrowdCalendars(): Promise<void> {
  const engine = await referenceEngine()
  if (!engine) return
  if ((await runCrowds(engine, { past: false, calendar: true })) === null) console.log('[cron:crowd-calendars] a read is already running; this one was not started')
}

/** At start, once per hold: what waited for a person before collected data saved itself (Dec 27, 2026). */
async function settleWaitingData(): Promise<void> {
  await forEachHousehold('settle-waiting', async (householdId, timezone) => {
    const done = await new Engine({ householdId, actorUserId: null, timezone }).settleWaitingData()
    for (const line of done.notes) console.error(`[settle-waiting] ${line}`)
    if (done.crowds + done.rates + done.nights > 0) console.log(`[settle-waiting] saved what was waiting: ${done.crowds} park-days, ${done.rates} rates, ${done.nights} nights of points`)
  })
}

/**
 * At start: whatever today's jobs would have brought and has not come yet,
 * so a new install or an update has data in minutes and not the next
 * morning. A source already read today is not asked again.
 */
async function catchUpParkData(): Promise<void> {
  const engine = await referenceEngine()
  if (!engine) return
  const today = engine.today()
  const have = await engine.parkDataArrived()
  /** One source that cannot be reached never keeps the next from being asked. */
  const each = async (name: string, read: () => Promise<unknown>) => {
    try {
      await read()
    } catch (error) {
      console.error(`[cron:park-catch-up] ${name} failed:`, error)
    }
  }
  if (parkDataFetchEnabled()) {
    const on = (cronValue: string) => cronValue.trim().toLowerCase() !== 'off'
    if (on(PARK_WEATHER_CRON) && (have.weather.fetchedOn !== today || have.outlook.fetchedOn !== today || have.forecast.fetchedOn !== today || have.rainOwed)) await each('weather and outlook', refreshParkWeather)
    if (on(PARK_HOURS_CRON) && have.hours.fetchedOn !== today) await each('hours', refreshParkHours)
    if (on(WAIT_POLL_CRON)) await each('waits', pollWaits)
    if (on(DINING_CRON)) await each('dining', refreshDining)
    if (on(LIGHTNING_LANE_CRON)) await each('lightning lanes', refreshLightningLanes)
  }
  const crowdsOn = tripFetchEnabled() && CROWD_CALENDAR_CRON.trim().toLowerCase() !== 'off'
  // The past year's crowds are always looked at: a month already read is not asked for again.
  const past = parkDataFetchEnabled() && PARK_WEATHER_CRON.trim().toLowerCase() !== 'off'
  const calendar = crowdsOn && (have.calendar.fetchedOn === null || compareDates(today, have.calendar.fetchedOn) >= 7)
  if (past || calendar) await runCrowds(engine, { past, calendar })
}

async function pullLodgingPrices(): Promise<void> {
  const engine = await referenceEngine()
  if (!engine || !(await engine.lodgingPullOn())) return
  const done = await engine.pullLodgingPage()
  if (done.unchanged) console.log('[cron:lodging-prices] resortings.com unchanged')
  else console.log(`[cron:lodging-prices] kept ${done.kept} rates; ${done.swings.length} moved more than a fifth and wait on Data collection as one question`)
}

async function pullPointsCharts(): Promise<void> {
  const engine = await referenceEngine()
  if (!engine || !(await engine.pointsPullOn())) return
  const done = await engine.pullPointCharts()
  for (const line of done.failed) console.error(`[cron:points-charts] ${line}`)
  console.log(`[cron:points-charts] ${done.unchanged} charts unchanged, kept ${done.nights} nights across ${done.resorts} resorts, ${done.leftOut} left out`)
}

async function pullDvcAvailability(): Promise<void> {
  // The reference household, as referenceEngine picks it; its id keys the guard against a "Pull now" running.
  const [household] = await db.select().from(households).limit(1)
  if (!household) return
  const engine = new Engine({ householdId: household.id, actorUserId: null, timezone: household.timezone })
  if (!(await engine.dvcAvailabilityPullOn())) return
  const run = await runDvcPull(household.id, engine)
  if (run === null) {
    console.log('[cron:dvc-availability] a pull is already running; this one was not started')
    return
  }
  if (run.stoppedBecause) console.error(`[cron:dvc-availability] ${run.stoppedBecause}`)
  console.log(`[cron:dvc-availability] asked ${run.asked} of ${run.blocks} ${run.shape === 'month' ? 'months' : 'weeks'}: ${run.kept} kept, ${run.unchanged} unchanged, ${run.skipped} already fresh`)
}

export function startScheduler(): void {
  if (tasks.length > 0) return // already started

  if (parkDataFetchEnabled()) {
    schedule(PARK_WEATHER_CRON, 'park-weather', refreshParkWeatherAndPast)
    if (PARK_WEATHER_CRON.trim().toLowerCase() !== 'off') schedule(PARK_FORECAST_CRON, 'park-forecast', refreshForecast)
    schedule(PARK_HOURS_CRON, 'park-hours', refreshParkHours)
    schedule(WAIT_POLL_CRON, 'wait-poll', pollWaits)
    schedule(TRIP_WAIT_POLL_CRON, 'trip-wait-poll', pollWaitsOnTrip)
    schedule(DINING_CRON, 'dining', refreshDining)
    schedule(LIGHTNING_LANE_CRON, 'lightning-lanes', refreshLightningLanes)
  }

  if (tripFetchEnabled()) schedule(CROWD_CALENDAR_CRON, 'crowd-calendars', pullCrowdCalendars)
  if (tripFetchEnabled()) schedule(LODGING_PRICES_CRON, 'lodging-prices', pullLodgingPrices)
  if (tripFetchEnabled()) schedule(POINTS_CHARTS_CRON, 'points-charts', pullPointsCharts)
  if (tripFetchEnabled()) schedule(DVC_AVAILABILITY_CRON, 'dvc-availability', pullDvcAvailability)

  void settleWaitingData()
    .then(catchUpParkData)
    .catch((error) => console.error('[cron:park-catch-up] failed:', error))

  if (marketRateFetchEnabled()) {
    schedule(MARKET_RATE_CRON, 'market-rate', refreshMarketRate)
    // Once at start, so a fresh install has a rate before its first morning.
    void refreshMarketRate().catch((error) => console.error('[cron:market-rate] failed:', error))
  }

  schedule(WEEKLY_DIGEST_CRON, 'weekly-digest', async () => {
    await forEachHousehold('weekly-digest', async (householdId, timezone) => {
      const payload = await buildWeeklyDigestIfDue({ householdId, baseUrl: baseUrl(), timezone })
      if (payload) await sendNotification(payload)
    })
  })

  schedule(DUE_PROMPT_CRON, 'due-date-prompts', async () => {
    await forEachHousehold('due-date-prompts', async (householdId, timezone) => {
      // "Did this get spent?" lands with the digest, on the household's transfer day.
      if (!(await weeklyDigestDueToday({ householdId, baseUrl: baseUrl(), timezone }))) return
      for (const payload of await buildDueDatePrompts({
        householdId,
        baseUrl: baseUrl(),
        timezone,
      })) {
        await sendNotification(payload)
      }
    })
  })

  schedule(PROMO_WARNING_CRON, 'promo-expiry-warnings', async () => {
    await forEachHousehold('promo-expiry-warnings', async (householdId, timezone) => {
      for (const payload of await buildPromoWarnings({
        householdId,
        baseUrl: baseUrl(),
        timezone,
      })) {
        await sendNotification(payload)
      }
    })
  })

  schedule(CHECK_IN_NUDGE_CRON, 'check-in-nudge', async () => {
    await forEachHousehold('check-in-nudge', async (householdId, timezone) => {
      const payload = await buildCheckInNudge({ householdId, baseUrl: baseUrl(), timezone })
      if (payload) await sendNotification(payload)
    })
  })
}

export function stopScheduler(): void {
  for (const task of tasks) void task.stop()
  tasks.length = 0
}
