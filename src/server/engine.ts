/**
 * The engine: the only write path into core data (PRD §10).
 *
 * Every method is bound to one household at construction, so a query cannot
 * accidentally reach across households -- the scoping is structural rather than
 * a rule each caller has to remember (PRD §2). Route handlers and UI never
 * touch tables; they call through here.
 *
 * Reads return FACTS. Derived figures come from the derivation module, which
 * this file calls but never duplicates: there is no arithmetic in this layer.
 */

import { and, count, desc, eq, gte, inArray, isNotNull, isNull, lte, or, sql } from 'drizzle-orm'
import { db as defaultDb, type Db } from '@/db/client'
import {
  assets as assetsTable,
  debts as debtsTable,
  events,
  lineItems as lineItemsTable,
  packages as packagesTable,
  reserveAccounts as reserveAccountsTable,
  settings as settingsTable,
  eventKindEnum,
  crowdLevels as crowdLevelsTable,
  lodgingQuotes as lodgingQuotesTable,
  lodgingRates as lodgingRatesTable,
  dvcListings as dvcListingsTable,
  resortAliases as resortAliasesTable,
  resortPerks as resortPerksTable,
  resortAreas as resortAreasTable,
  resortTransport as resortTransportTable,
  resorts as resortsTable,
  sourcePulls as sourcePullsTable,
  resortNightPoints as resortNightPointsTable,
  parkHours as parkHoursTable,
  parkWeather as parkWeatherTable,
  parkWeatherHours as parkWeatherHoursTable,
  waitObservations as waitObservationsTable,
  recurringExpenses as recurringExpensesTable,
  incomeSources as incomeSourcesTable,
  incomePayments as incomePaymentsTable,
  householdMembers as householdMembersTable,
  users as usersTable,
  updateAttempts as updateAttemptsTable,
  databaseBackups as databaseBackupsTable,
  backupNoticeDismissals as backupNoticeDismissalsTable,
  schoolDaysOff as schoolDaysOffTable,
  schoolYearDays as schoolYearDaysTable,
  tripDays as tripDaysTable,
  tripLines as tripLinesTable,
  tripReservations as tripReservationsTable,
  tripTasks as tripTasksTable,
  tripVariants as tripVariantsTable,
  trips as tripsTable,
  people as peopleTable,
  tripParkPriorities as tripParkPrioritiesTable,
  tripStays as tripStaysTable,
  tripPeople as tripPeopleTable,
} from '@/db/schema'
import { createHash, randomUUID } from 'node:crypto'
import {
  settleAttempt,
  type AttemptOutcome,
  type AttemptVerdict,
  type UpdateAttempt,
} from '@/server/self-update'
import {
  balanceHistory,
  type BalanceHistory,
  debtOverTime,
  type DebtOverTimeLine,
  parseResortingsPrices,
  RESORTINGS_SOURCE,
  settleRates,
  type LodgingRead,
  type PointsRead,
  crowdReadProblem,
  nextTry,
  sourceHealth,
  DATA_SOURCES,
  type DataSourceKey,
  type DataSourceRow,
  type SourceFacts,
  type DeclinedRate,
  type SourceTry,
  type TriedSource,
  type RateSwing,
  shiftMonth,
  RESORTINGS_URL,
  stayKey,
  stayWords,
  wayLodging,
  type WayLodging,
  validateLodgingQuote,
  validateLodgingRate,
  nightGrid,
  windowPriceOnGrid,
  priceFactsFor,
  dayPrices,
  SCALE_DAYS,
  type DayPrice,
  isKeptAsText,
  mediaTypeOf,
  SourcePullError,
  sourceOfUrl,
  parseResort,
  parseResortPerk,
  parseResortArea,
  parseResortTransport,
  placeResorts,
  validateSourcePull,
  type NewSourcePull,
  type Resort,
  type ResortAlias,
  type ResortPerk,
  type ResortAreaFact,
  type ResortCatalogue,
  type ResortTransportFact,
  type PlacedResort,
  staysIn,
  type LodgingQuote,
  type LodgingRate,
  DEFAULT_TRIP_SHAPE,
  type LaidOutDay,
  easyStretchMinutes,
  usualDrivers,
  explore,
  exploreOptions,
  explorerSearchFrom,
  explorerVehicle,
  explorerEconomy,
  narrowResorts,
  BRAND_OF_DESTINATION,
  narrowingChips,
  headCount,
  withAddOns,
  partyCount,
  usualDriveChoice,
  partyFor,
  type ExplorerView,
  validateTripShape,
  validateTripAddOns,
  tripAddOnsFrom,
  shownName,
  personByName,
  usualPartyOf,
  validatePerson,
  validateTripTravelers,
  validateUsualPeople,
  type MemberChoice,
  type Person,
  type TripPersonPick,
  type TripTraveler,
  type UsualPersonRow,
  travelerBandOf,
  type UsualTraveler,
  type TripAddOns,
  type Explore,
  type TripShape,
  debtStatuses,
  type DebtHistoryEntry,
  type DebtStatuses,
  likelyDebtBalance,
  billsAccountOf,
  billsAccountSetting,
  creditTodos,
  debtWithCharges,
  type BillsAccount,
  type CreditTodo,
  type DebtPaymentMade,
  canWriteAccount,
  closeOutPrompts,
  oldestOpenRound,
  roundsOf,
  type RoundEvent,
  resolveSnoozeUntil,
  type CloseOutSnooze,
  type SnoozeChoice,
  DEFAULT_TRANSFER_ROUND_UP_CENTS,
  DEFAULT_TRANSFER_WEEKDAY,
  isWeekday,
  ledgerOf,
  donePressesOf,
  newestPressOn,
  todoAccountIds,
  todoKey,
  type DoneEventRow,
  type DonePress,
  commitOpenings,
  debtTopUps,
  householdView,
  type HouseholdView,
  onItsWayOf,
  type Ledger,
  type Weekday,
  findShortfalls,
  formatCents,
  lineItemTotalCents,
  openingSinceLastOccurrence,
  recurrenceOf,
  rollToFuture,
  annualFeePlanOf,
  annualFeesOf,
  ANNUAL_FEES_MODULE,
  ANNUAL_FEES_PLAN_NAME,
  YEARLY,
  type AnnualFee,
  type AnnualFeeInput,
  type AnnualFeePlan,
  type AnnualFeeSetup,
  type AnnualFeeRecord,
  annualFeeFor,
  annualFeeRecord,
  DEFAULT_ALLOCATION_RULES,
  DEFAULT_BUFFER_CENTS,
  DEFAULT_PRIORITY_WEIGHT,
  DEFAULT_PROMO_LEAD_WEEKS,
  INTAKE_CONTRACT_VERSION,
  optimiseLumpSum,
  planAllocation,
  scoreDebts,
  validateDebtInputs,
  validateDebtRates,
  snowballLadder,
  driftAdjustmentsFrom,
  openCommitmentsFor,
  outstandingInstructions,
  packageViews,
  todayIn,
  validateIntake,
  position,
  planChart,
  type PlanChart,
  type HouseholdPosition,
  type PositionInput,
  type CivilDate,
  type EndedInstruction,
  minDate,
  type OpenCommitments,
  type Id,
  type IntakeProblem,
  type LineItem,
  type LineItemChange,
  type LineItemCycle,
  type LineItemSnapshot,
  type Recurrence,
  type TimelineStart,
  type TimelineStartChoice,
  defaultTimelineStart,
  resolveTimelineStart,
  timelineChoiceOf,
  timelineStartRecord,
  type Package,
  type PackageView,
  type AccountScope,
  type ReserveAccount,
  type Cents,
  type CloseOutPrompt,
  type ConfirmedInstruction,
  type DriftAdjustment,
  type InstructionPurpose,
  type InstructionType,
  type IssuedInstruction,
  type OutstandingInstruction,
  type AllocationPlan,
  type FunMoneyRelease,
  type AllocationRule,
  type Shortfall,
  type Debt,
  type DebtCategory,
  type LadderRung,
  type MinPaymentRule,
  type OptimizerResult,
  type PromoRule,
  type TransferOffer,
  validateTransferOffer,
  type SheetImport,
  type SheetProblem,
  DEFAULT_HOME_BUYING,
  DEFAULT_SELLING_COST_BASIS_POINTS,
  equityPosition,
  mortgagePaymentsCents,
  homeCost,
  mostHouseForPayment,
  rateInUse,
  validateAssetInputs,
  validateHomeBuying,
  type Asset,
  type AssetKind,
  type AssetState,
  type EquityPosition,
  type HomeBuyingAssumptions,
  type HomeCost,
  type MarketRate,
  type RateInUse,
  contingencyBasisPoints,
  defaultLines,
  DEFAULT_MAX_DRIVE_MINUTES,
  DEFAULT_REFERENCE_PRICES,
  driveSettingKey,
  headlineDueDate,
  keepTypedLines,
  mergeReferencePrices,
  toIntake,
  validateChoices,
  withLaidOutParkDays,
  laidOutParkDays,
  validateDriveEstimate,
  validateGasPrice,
  validateHomeLocation,
  validateLineInputs,
  validateReferencePrices,
  validateTripInputs,
  variantPrice,
  tripCarFromChoice,
  tripCarOptions,
  tripFuelEconomy,
  type DefaultLine,
  type DriveEstimate,
  type GasPrice,
  type HomeLocation,
  type ReferencePrice,
  type Traveler,
  type Trip,
  type TripCar,
  type TripCarChoice,
  type TripCarOption,
  type TripDestination,
  type TripFuelEconomy,
  type TripVehicle,
  type VehiclesView,
  tripCarPickedFor,
  vehiclesView,
  type TripLine,
  type TripLineCategory,
  type TripVariant,
  type VariantChoices,
  type VariantPrice,
  homeIsLocated,
  ADDED_LINE_SORT,
  addDays,
  compareDates,
  lineTotalCents as tripLineTotalCents,
  bookingTimeline,
  comingUpTasks,
  cutDays,
  dayPlan,
  mergeTimeline,
  reservationMoney,
  sortReservations,
  sortTasks,
  validateBlackoutDates,
  validateCrowdLevel,
  validateDayInputs,
  validatePackTemplate,
  validateReservationInputs,
  validateTaskInputs,
  weekComparison,
  type BlackoutRange,
  type CrowdLevel,
  type DayView,
  type GeocodeResult,
  type ParsedCrowdLevel,
  type ReservationMoney,
  type TaskKind,
  type TripDay,
  type TripPark,
  TripPlanError,
  type TripReservation,
  type TripTask,
  type WeekComparisonRow,
  addMonths,
  bestWeeks,
  DEFAULT_HORIZON_MONTHS,
  DVC_LISTING_SOURCES,
  CROWD_SOURCES,
  type CrowdSource,
  DEFAULT_WEEK_WEIGHTS,
  diffDaysOff,
  listingWindow,
  listingsForTrip,
  schoolYearOf,
  schoolYearOfBound,
  parseDebtLink,
  splitSchoolYearDays,
  schoolYearDaysNote,
  schoolLeftOutNote,
  schoolYearRows,
  type SchoolYearRow,
  validateSchoolYearDay,
  validateSchoolYearSpan,
  type SchoolYearBound,
  type SchoolYearDay,
  validateDayOff,
  validateDvcListing,
  validateHorizonMonths,
  validateSchoolCalendarSources,
  validateWeekWeights,
  type BestWeeks,
  type DayOffInput,
  type DvcListing,
  type ParsedListings,
  type SchoolCalendarSource,
  type SchoolDayOff,
  type WeekWeights,
  busynessSources,
  calendarMonth as layOutMonth,
  tripStage,
  QUEUE_TIMES_PARKS,
  inParkView,
  tripIsOn,
  WAIT_LOOK_BACK_DAYS,
  type InParkView,
  type LatestWait,
  DESTINATIONS,
  federalHolidaysBetween,
  indexWaitHistory,
  monthBounds,
  monthOf,
  yearStrip,
  yearStripBounds,
  normalsForDates,
  normalsFromArchive,
  OPEN_METEO_SOURCE,
  WEATHER_SERVICE_SOURCE,
  bestForecast,
  rainRunsFrom,
  type HourlyWeather,
  type ParkHourlyWeather,
  OUTLOOK_SOURCE,
  PARKY_SOURCE,
  CROWD_PARKS,
  PARK_LABELS,
  THEMEPARKS_SOURCE,
  validateMonth,
  validateParkHours,
  validateParkWeather,
  validateWaitObservation,
  type BusynessSources,
  type CalendarMonth,
  type CalendarTrip,
  type YearStripMonth,
  type ParkHours,
  type ParkWeather,
  parkDayPlanDiff,
  planParkDays,
  compareParkDays,
  settleStatus,
  planGaps,
  lanedParks,
  parksWithLanes,
  TRIP_PARKS,
  checkHops,
  dayParks,
  defaultPark,
  needsPark,
  weekdayName,
  dayWithBoth,
  dayWithPick,
  hopsWithoutHopper,
  parkAdvice,
  tripHopper,
  type ParkPick,
  type TripHopper,
  lightningLaneWindow,
  bookedStays,
  checkStays,
  movedEnds,
  parkDaysAsked,
  resolveResort,
  dataAlarm,
  goesToUniversal,
  UNIVERSAL_PARKS,
  UNIVERSAL_PARK_IDS,
  isUniversalPark,
  measuredLevels,
  measuredMonthsToRead,
  YEAR_BACK_DAYS,
  type CrowdCalendarTry,
  type MeasuredLevels,
  type TripStay,
  type TripStayInput,
  isThemePark,
  parkPrioritiesFrom,
  validateParkPriorities,
  THEME_PARKS,
  shortDate,
  type ParkDayPlanInput,
  SETTLE_PARKS_KEY,
  type ParkPriorities,
  type ParkSettleView,
  sameParkDayPlan,
  type ParkDayAssignment,
  type ParkDayPlan,
  type ParsedParkHours,
  type ParsedWeatherDay,
  type ResolvedPark,
  type WaitDaySummary,
  type WaitObservation,
  type WaitParkNames,
  type WeatherHorizon,
} from '@/domain'
import {
  chartKeepable,
  heldChartSummary,
  matchChartResort,
  parsePointChart,
  parsePointsChartPull,
  pointsIndex,
  POINT_CHART_ADDRESSES,
  POINTS_SOURCE,
  type HeldPointChart,
  type NightPoints,
  type PointChartAddress,
  type PointsChartPull,
  type PointsIndex,
} from '@/domain'
import {
  dvcAvailabilitySummary,
  dvcCalendarUrl,
  dvcStayOfUrl,
  dvcRoomMap,
  roomMapRows,
  stayRoom,
  type RoomMapRow,
  catalogueResortOfDvcCode,
  type DvcRoom,
  dvcNightDetail,
  dvcPullPlan,
  dvcRatePerPointCents,
  parseDvcAvailability,
  parseDvcPullRun,
  DVC_MONTH_WIDE_NIGHTS,
  DVC_PULL_FRESH_DAYS,
  TripDataError,
  type DvcNightDetail,
  type DvcPullPlan,
  type DvcAvailabilitySummary,
  type DvcKeptAnswer,
  type DvcPullRun,
  type DvcApiAnswer,
  type DvcCalendarQuery,
  type DvcLatestAnswer,
} from '@/domain'
import { askDvcApi, DVC_API_SOURCE } from '@/server/dvc-api'
import { pdfBytesOfPull, pullBodyOfPdf, readPdfItems } from '@/server/pdf-items'
import {
  cleanSimplifiNames,
  diffSimplifiPaste,
  householdIncome,
  incomeSourceProblem,
  memberFirstName,
  isFrequency,
  monthlyPaymentCents,
  paycheckOf,
  parseSimplifiRecurring,
  recurringView,
  type Direction,
  type Frequency,
  type HouseholdIncome,
  type IncomePayment,
  type IncomeSource,
  type LinkKind,
  type PasteDiff,
  type PaystubLine,
  type RecurringItem,
  type RecurringView,
  type SimplifiPaste,
  type SimplifiRow,
  type SimplifiTarget,
  diningDays,
  diningTables,
  DINING_READ_EVERY_DAYS,
  DINING_SOURCE,
  parseHardestTables,
  parseTableOpenings,
  parseMultiPassOnSale,
  parseSinglePassDates,
  parseMultiPassHistory,
  parseSinglePassPrices,
  parseWeekSellouts,
  type LightningLaneFigures,
  type DiningTable,
  type DiningView,
  type Parsed,
} from '@/domain'
import { fetchPointChart, fetchResortingsPage, fetchSchoolCalendarIcal, politely, pullCrowdCalendar, pullDvcListings, tripFetchEnabled } from '@/server/trip-fetch'
import {
  fetchArchive,
  fetchForecast,
  fetchWeatherServiceHours,
  fetchCrowdMonth,
  fetchQueueTimesParks,
  fetchQueueTimesWaits,
  fetchCrowdOutlook,
  fetchParkyCrowds,
  fetchSubseasonal,
  fetchThemeParksChildren,
  fetchThemeParksHours,
  HOURS_DAYS_AHEAD,
  parkDataFetchEnabled,
  fetchSupaPark,
  supaParkDiningUrls,
  supaParkLaneUrls,
} from '@/server/park-fetch'

/** What a Done on This week did (D62). */
export type TodoDoneResult =
  | { status: 'recorded'; groupId: Id; newTodoKeys: string[] }
  /**
   * The page was out of date and nothing was recorded: `press` is the one made
   * since (null when the to-do left the list some other way), `stillToDo`
   * whether the to-do is still in the list.
   */
  | { status: 'already'; press: DonePress | null; stillToDo: boolean }

/** One instruction recorded as asked and done at once (D35). */
interface DoneInstructionInput {
  type: InstructionType
  amountCents: Cents
  targetId: Id
  targetLabel: string
  purpose?: InstructionPurpose
  note?: string
}

/** The rates a read left as a question, because each moved more than a fifth (D70). A hold from before Dec 27, 2026 is a whole page, settled by `settleWaitingData`. */
export interface LodgingPull {
  source: string
  label: string
  url: string
  basis: string | null
  rates: LodgingRate[]
  fetchedOn: CivilDate
  /** The raw paste or page (D64 (1)); absent on a hold made before raw pages were kept. */
  pullId?: string
}

export class EngineError extends Error {}

const FEE_ON_A_CARD_ONLY = 'Only a credit card or a line of credit can have an annual fee'

/** "2027_POLYV.pdf": a chart's file name, for a line on the screen. */
function chartFileName(url: string): string {
  return url.slice(url.lastIndexOf('/') + 1)
}

/** How an "Update now" call went, filled in after the request. */
export interface AttemptFinish {
  outcome: AttemptOutcome
  httpStatus?: number | null
  responseBody?: string | null
  error?: string | null
  elapsedMs?: number | null
  verdict?: AttemptVerdict
}

export type DatabaseBackup = typeof databaseBackupsTable.$inferSelect

/** A migration that ran without a backup, for the footer until this person says "Got it". */
export interface BackupNotice {
  id: Id
  takenAt: Date
  reason: string
  migrations: string[]
}

/** One spend, finish or save back up on a plan's page (D53 (6)), with whether it was taken back. */
export interface RoundHistoryEntry {
  eventId: Id
  kind: RoundEvent['kind']
  lineItemId: Id
  label: string
  recurrence: Recurrence | null
  roundDue: CivilDate
  amountCents: Cents
  on: CivilDate
  undone: boolean
  /** The card a spend went on (paid on credit); absent when it was paid straight from the account. */
  debtId?: Id
  /** A card's spend whose money has moved or been paid to the card: it can no longer be taken back. */
  settled?: true
}

/** One account's line in "If you commit this today" (D35). */
export interface CommitPreview {
  accountId: Id
  accountName: string
  weeklyNowCents: Cents
  weeklyAfterCents: Cents
  /** A one-time move the account would need, zero when none. */
  moveAfterCents: Cents
  moveBy: CivilDate | null
}

export type CreatePackageResult =
  | { ok: true; packageId: Id; lineItemIds: Id[] }
  | { ok: false; problems: IntakeProblem[] }

/** A transaction handle, or the connection itself for a read outside one. */
type TripDayPatch = Partial<{ park: TripPark; plan: Partial<TripDay['plan']> }>
type Tx = Parameters<Parameters<Db['transaction']>[0]>[0]
type Conn = Db | Tx

/** The event kinds the ledger reads (`src/domain/ledger.ts`); every other kind is history only. */
const LEDGER_EVENT_KINDS = [
  'package_committed',
  'line_item_added',
  'opening_recorded',
  'balance_confirmed',
  'spend_confirmed',
  'spend_recorded',
  'round_finished',
  'round_saved_back_up',
  'event_undone',
  'close_out_snoozed',
  'instruction_issued',
  'instruction_confirmed',
  'instruction_ended',
  'payment_confirmed',
  'debt_balance_updated',
  'debt_updated',
  'debt_added',
  // Paid on credit: the move to the bills account and the card's payment.
  'credit_moved',
  'credit_paid',
  // Where each part was when, for spends recorded before they carried their account.
  'line_item_changed',
  'package_created',
  'package_deleted',
] as const

type EventKind = (typeof eventKindEnum.enumValues)[number]

/** The same ids, in any order. */
function sameIds(a: readonly Id[], b: readonly Id[]): boolean {
  if (a.length !== b.length) return false
  const set = new Set(a)
  return b.every((id) => set.has(id)) && new Set(b).size === b.length
}

/**
 * A crowd calendar pull, held for the person to look at before it is kept
 * (D23). Facts as fetched, not yet crowd levels: "Use these" makes them so.
 */
export interface CrowdPull {
  source: string
  label: string
  destination: TripDestination
  months: string[]
  levels: ParsedCrowdLevel[]
  fetchedOn: CivilDate
  /** What each source said when it gave nothing, so the screen can say so plainly. */
  notes: string[]
}

/**
 * A school calendar as a feed gave it, held for the person to
 * look at before it is kept (D25). Kept, it becomes days off with this
 * source and link.
 */
export interface SchoolCalendarPending {
  label: string
  /** 'ical'. */
  source: string
  sourceUrl: string
  /** The year as the document names it; a feed does not say, so each day's is worked out from its date. */
  schoolYear: string | null
  items: DayOffInput[]
  /** The first and last days of school the feed named (D59 (4)), kept apart from the days off. Absent on a hold from before D59. */
  yearDays?: FeedSchoolYearDay[]
  readOn: CivilDate
  notes: string[]
}

/** A first or last day of school as a feed named it (D59 (4)). */
export type FeedSchoolYearDay = Pick<SchoolYearDay, 'schoolYear' | 'which' | 'date'> & { label: string }

/** DVC rooms a broker had, held for the person to look at before they are kept (D26). */
export interface DvcPull {
  /** The source key. */
  source: string
  label: string
  url: string
  from: CivilDate
  to: CivilDate
  listings: ParsedListings['listings']
  seenOn: CivilDate
  notes: string[]
  /** The raw page (D64 (1)); absent on a hold made before raw pages were kept. */
  pullId?: string
}

/** What "Refresh park data" did (D29): how many rows each pull stored, and what each source said. */
export interface ParkDataRefresh {
  weather: number
  /** The weather count split by horizon, so a missing "typical" is visible, not folded into a total. */
  weatherByHorizon: Record<WeatherHorizon, number>
  /** True when what is typical was already stored this month and was not fetched again. */
  typicalKept: boolean
  hours: number
  outlook: number
  notes: string[]
}

/** How far one source's days reach, and the day they last came; null when nothing ever has. */
export interface SourceArrived {
  reaches: CivilDate | null
  fetchedOn: CivilDate | null
}

export interface ParkDataArrived {
  /** The daily forecast alone. */
  weather: SourceArrived
  /** The forecast is there, and no day ahead has its chance of rain or its hours: that read failed, or an update needs it again. */
  rainOwed: boolean
  hours: SourceArrived
  /** Parky's forecast, all seven parks. */
  forecast: SourceArrived
  /** Queue-Times' forecast, Disney's parks. */
  outlook: SourceArrived
  /** Thrill Data's year, for the months past the outlook. */
  calendar: SourceArrived
  waits: { latest: Date | null; postings: number }
  /** The days measured after they were over, which last year's levels are read from, and how many parks have them. */
  past: { from: CivilDate | null; to: CivilDate | null; parks: number }
  /** The last read of Thrill Data, when it brought nothing: the day and what it said. */
  calendarProblem: CrowdCalendarTry | null
}

/** The fetch a job or a test hands the park-data pulls. */
export interface ParkFetchDeps {
  fetchImpl?: typeof fetch
}

/** What is typical for a date is refreshed when what is stored is older than this. */
export const NORMALS_REFRESH_AFTER_DAYS = 30

/** What "Read it" or "Check what DVC brokers have" came back with: something to look at, or nothing with the reasons. */
export type ReadOutcome = { ok: true; count: number } | { ok: false; notes: string[] }

/** The fetch a test can replace. */
export interface ReadDeps {
  fetchImpl?: typeof fetch
}

/** Everything the planning sections of the trip screen show (D22): facts, plus the derivation module's views of them. */
export interface TripPlanView {
  trip: Trip
  /** The way the plan follows: the one sent, else the first. */
  variant: (TripVariant & { lines: TripLine[] }) | null
  days: TripDay[]
  dayViews: DayView[]
  reservations: TripReservation[]
  money: ReservationMoney
  tasks: TripTask[]
  weeks: WeekComparisonRow[]
  crowdLevels: CrowdLevel[]
  blackoutDates: BlackoutRange[]
  /** The top ten dates across the horizon, with the reasons (D25). */
  bestWeeks: BestWeeks
  horizonMonths: number
  weekWeights: WeekWeights
  /** What a broker had for the trip's dates, two days either side (D26). */
  dvcListings: DvcListing[]
  pendingDvcPull: DvcPull | null
  /** Which park, which day: the proposal beside the current choice (D32). */
  parkDayPlan: ParkDayPlan
  /** The hotels booked, once the trip is locked in. */
  stays: TripStay[]
}

/** Everything the trip screen shows: facts, plus each way's price tag from the derivation module. */
export interface TripView {
  trip: Trip
  variants: (TripVariant & { lines: TripLine[]; price: VariantPrice; firstMoneyDue: CivilDate })[]
  referencePrices: ReferencePrice[]
  bufferCents: Cents
  drive: DriveEstimate | null
  gasPrice: GasPrice | null
  maxDriveMinutes: number
  /** The vehicle the trip drives, when it drives one of the household's (D67). */
  vehicle: TripVehicle | null
  /** The miles per gallon the drive is priced at, and where it came from (D67). */
  fuelEconomy: TripFuelEconomy
  /** What the car picker offers on this trip. */
  carOptions: TripCarOption[]
}

/**
 * Parts a person added by hand sort from here, above every default part, so a
 * rebuild after a change of choices can tell them apart and keep them.
 */

export interface EngineContext {
  householdId: Id
  actorUserId: Id | null
  timezone?: string
  db?: Db
  /**
   * Override "today". The derivation layer already takes today as a parameter;
   * this carries that property up to the engine, so a scheduled job, a backfill
   * or a test can be fully deterministic instead of depending on the wall clock.
   */
  today?: CivilDate
}

export class Engine {
  /**
   * Bound to one read-only transaction by `reading`: every read sees the same
   * moment, and a read that would open a snapshot of its own uses this one.
   */
  private snapshot: boolean
  /** What a snapshot has already read, by what was asked (`readOnce`). Always empty outside one. */
  private readonly alreadyRead = {
    catalogue: new Map<'all', Promise<ResortCatalogue>>(),
    points: new Map<string, Promise<NightPoints[]>>(),
    waits: new Map<TripDestination, Promise<Pick<BusynessSources, 'waitHistory' | 'waitParkNames' | 'waitHistoryAsOf'>>>(),
    measured: new Map<TripDestination, Promise<MeasuredLevels>>(),
  }
  private readonly db: Db
  private readonly householdId: Id
  private readonly actorUserId: Id | null
  private readonly timezone: string
  private readonly pinnedToday: CivilDate | undefined

  constructor(context: EngineContext) {
    this.db = context.db ?? defaultDb
    this.householdId = context.householdId
    this.actorUserId = context.actorUserId
    this.timezone = context.timezone ?? 'America/Chicago'
    this.pinnedToday = context.today
    this.snapshot = false
  }

  /**
   * Run a page's reads against one moment of the database (docs/data-flow.md,
   * "One snapshot per page"): the engine handed to `run` is bound to a single
   * read-only, repeatable-read transaction, so a write landing while the page
   * is read can never show one figure from before it and one from after.
   * Only reads: a write inside fails, as a read-only transaction should.
   */
  async reading<T>(run: (engine: Engine) => Promise<T>): Promise<T> {
    if (this.snapshot) return run(this)
    return this.db.transaction(
      (tx) => {
        const bound = this.within(tx)
        bound.snapshot = true
        return run(bound)
      },
      { isolationLevel: 'repeatable read', accessMode: 'read only' },
    )
  }

  /**
   * A read that several parts of one page ask for, done once: inside
   * `reading` the database cannot change, so the first answer is every
   * answer. Outside a snapshot it always reads again. The key must name
   * everything the read depends on, and the answer must not be changed.
   */
  private readOnce<K, T>(kept: Map<K, Promise<T>>, key: K, read: () => Promise<T>): Promise<T> {
    if (!this.snapshot) return read()
    const had = kept.get(key)
    if (had) return had
    const reading = read()
    kept.set(key, reading)
    return reading
  }

  /**
   * Everything this household has, as it stands, for the export (PRD §11,
   * the data-freedom guarantee): every table that belongs to it -- the
   * money facts, debts, assets, the household's people, trips with their
   * people, variants, lines, days, reservations and to-dos, the school calendar, lodging quotes, income,
   * the recurring list and the settings -- and the whole event log, all read
   * in one snapshot so they agree with each other. Reference data that
   * belongs to no household (crowd levels, park weather and hours, waits,
   * lodging rates, broker listings) is the public sources', not the
   * household's, and is left out.
   */
  async exportAll(): Promise<Record<string, unknown[]>> {
    return this.reading(async (engine) => engine.readEverything())
  }

  private async readEverything(): Promise<Record<string, unknown[]>> {
    const mine = this.householdId
    const [
      members,
      accounts,
      plans,
      parts,
      debts,
      assets,
      trips,
      schoolDaysOff,
      schoolYearDays,
      lodgingQuotes,
      recurringExpenses,
      incomeSources,
      incomePayments,
      settings,
      log,
      people,
    ] = await Promise.all([
      this.db
        .select({ userId: householdMembersTable.userId, email: usersTable.email, name: usersTable.displayName })
        .from(householdMembersTable)
        .innerJoin(usersTable, eq(usersTable.id, householdMembersTable.userId))
        .where(eq(householdMembersTable.householdId, mine)),
      this.db.select().from(reserveAccountsTable).where(eq(reserveAccountsTable.householdId, mine)),
      this.db.select().from(packagesTable).where(eq(packagesTable.householdId, mine)),
      this.db.select().from(lineItemsTable).where(eq(lineItemsTable.householdId, mine)),
      this.db.select().from(debtsTable).where(eq(debtsTable.householdId, mine)),
      this.db.select().from(assetsTable).where(eq(assetsTable.householdId, mine)),
      this.db.select().from(tripsTable).where(eq(tripsTable.householdId, mine)),
      this.db.select().from(schoolDaysOffTable).where(eq(schoolDaysOffTable.householdId, mine)),
      this.db.select().from(schoolYearDaysTable).where(eq(schoolYearDaysTable.householdId, mine)),
      this.db.select().from(lodgingQuotesTable).where(eq(lodgingQuotesTable.householdId, mine)),
      this.db.select().from(recurringExpensesTable).where(eq(recurringExpensesTable.householdId, mine)),
      this.db.select().from(incomeSourcesTable).where(eq(incomeSourcesTable.householdId, mine)),
      this.db.select().from(incomePaymentsTable).where(eq(incomePaymentsTable.householdId, mine)),
      this.db.select().from(settingsTable).where(eq(settingsTable.householdId, mine)),
      this.db.select().from(events).where(eq(events.householdId, mine)).orderBy(events.recordedAt, events.id),
      this.db.select().from(peopleTable).where(eq(peopleTable.householdId, mine)),
    ])
    // A trip's own facts hang off the trip, and its lines off its ways of doing it.
    const tripIds = trips.map((t) => t.id)
    const [variants, days, reservations, tasks, tripPeople, parkPriorities, stays] =
      tripIds.length === 0
        ? [[], [], [], [], [], [], []]
        : await Promise.all([
            this.db.select().from(tripVariantsTable).where(inArray(tripVariantsTable.tripId, tripIds)),
            this.db.select().from(tripDaysTable).where(inArray(tripDaysTable.tripId, tripIds)),
            this.db.select().from(tripReservationsTable).where(inArray(tripReservationsTable.tripId, tripIds)),
            this.db.select().from(tripTasksTable).where(inArray(tripTasksTable.tripId, tripIds)),
            this.db.select().from(tripPeopleTable).where(inArray(tripPeopleTable.tripId, tripIds)),
            this.db.select().from(tripParkPrioritiesTable).where(inArray(tripParkPrioritiesTable.tripId, tripIds)),
            this.db.select().from(tripStaysTable).where(inArray(tripStaysTable.tripId, tripIds)),
          ])
    const variantIds = variants.map((v) => v.id)
    const lines =
      variantIds.length === 0
        ? []
        : await this.db.select().from(tripLinesTable).where(inArray(tripLinesTable.variantId, variantIds))
    return {
      members,
      reserve_accounts: accounts,
      packages: plans,
      line_items: parts,
      debts,
      assets,
      trips,
      trip_variants: variants,
      trip_lines: lines,
      trip_days: days,
      trip_reservations: reservations,
      trip_tasks: tasks,
      people,
      trip_people: tripPeople,
      trip_park_priorities: parkPriorities,
      trip_stays: stays,
      school_days_off: schoolDaysOff,
      school_year_days: schoolYearDays,
      lodging_quotes: lodgingQuotes,
      recurring_expenses: recurringExpenses,
      income_sources: incomeSources,
      income_payments: incomePayments,
      settings,
      events: log,
    }
  }

  /** Today in the household's timezone. The single source of "now". */
  today(): CivilDate {
    return this.pinnedToday ?? todayIn(this.timezone)
  }

  // ---------------------------------------------------------------- reserve accounts

  async listReserveAccounts(): Promise<ReserveAccount[]> {
    const rows = await this.db
      .select()
      .from(reserveAccountsTable)
      .where(eq(reserveAccountsTable.householdId, this.householdId))
    return rows.map(toReserveAccount)
  }

  /**
   * Create a reserve account. An individual account belongs to whoever creates
   * it: you cannot hand one to your spouse, because the point of the scope is
   * that its owner controls it.
   */
  async createReserveAccount(input: {
    name: string
    institutionLabel: string
    scope?: AccountScope
  }): Promise<ReserveAccount> {
    const scope: AccountScope = input.scope ?? 'household'
    if (scope === 'individual' && !this.actorUserId) {
      throw new EngineError('An individual account needs a signed-in owner')
    }

    const row = await this.db.transaction(async (tx) => {
      const [created] = await tx
        .insert(reserveAccountsTable)
        .values({
          householdId: this.householdId,
          name: input.name.trim(),
          institutionLabel: input.institutionLabel.trim(),
          scope,
          ownerUserId: scope === 'individual' ? this.actorUserId : null,
        })
        .returning()
      if (!created) throw new EngineError('Could not create the reserve account')
      await this.recordEvent(tx, 'account_added', {
        reserve_account_id: created.id,
        name: created.name,
        institution_label: created.institutionLabel,
        scope: created.scope,
        owner_user_id: created.ownerUserId,
      })
      return created
    })
    return toReserveAccount(row)
  }

  /**
   * Every account this household has, and whether the current viewer may write
   * to each. Both spouses see the whole list; the flag drives what the UI
   * offers rather than what it shows.
   */
  async reserveAccountsForViewer(): Promise<(ReserveAccount & { writable: boolean })[]> {
    const accounts = await this.listReserveAccounts()
    return accounts.map((account) => ({
      ...account,
      writable: canWriteAccount(account, this.actorUserId),
    }))
  }

  /** Throws unless the viewer may write to this account. */
  private async assertCanWriteAccount(accountId: Id): Promise<ReserveAccount> {
    const account = (await this.listReserveAccounts()).find((a) => a.id === accountId)
    if (!account) throw new EngineError('No such reserve account in this household')
    if (!canWriteAccount(account, this.actorUserId)) {
      throw new EngineError(
        `"${account.name}" belongs to someone else in the household. Only its owner can change it.`,
      )
    }
    return account
  }

  // ---------------------------------------------------------------- packages

  /**
   * The single way a package is created (PRD §4). The manual builder and every
   * future planner module both arrive here, and both land in simulated state.
   */
  async createPackageFromIntake(raw: unknown): Promise<CreatePackageResult> {
    const today = this.today()
    const [accounts, existing] = await Promise.all([
      this.listReserveAccounts(),
      this.listPackages(),
    ])

    const result = validateIntake(raw, {
      today,
      accounts,
      packages: existing,
      actorUserId: this.actorUserId,
    })
    if (!result.ok) return { ok: false, problems: result.problems }

    const created = await this.db.transaction(async (tx) => {
      const [pkg] = await tx
        .insert(packagesTable)
        .values({
          householdId: this.householdId,
          name: result.value.name,
          module: result.value.module,
          detail: result.value.detail,
          state: 'simulated',
          createdAt: today,
          committedAt: null,
        })
        .returning({ id: packagesTable.id })
      if (!pkg) throw new EngineError('Could not create the package')

      const items = await tx
        .insert(lineItemsTable)
        .values(
          result.value.lineItems.map((item) => ({
            householdId: this.householdId,
            packageId: pkg.id,
            label: item.label,
            unitAmountCents: item.unitAmountCents,
            quantity: item.quantity,
            dueDate: item.dueDate,
            reserveAccountId: item.reserveAccountId,
            recurEvery: item.recurrence?.every ?? null,
            recurUnit: item.recurrence?.unit ?? null,
            timelineStart: item.timelineStart,
            timelineStartDate: item.timelineStartDate,
            state: 'planned' as const,
          })),
        )
        .returning({ id: lineItemsTable.id })

      // The draft as it was made, so the log explains every later change.
      await this.recordEvent(tx, 'package_created', {
        package_id: pkg.id,
        name: result.value.name,
        module: result.value.module,
        line_items: result.value.lineItems.map((item, i) => ({
          line_item_id: items[i]!.id,
          label: item.label,
          unit_amount_cents: item.unitAmountCents,
          quantity: item.quantity,
          due_date: item.dueDate,
          reserve_account_id: item.reserveAccountId,
          recurrence: item.recurrence ?? null,
          timeline_start: timelineStartRecord(item.timelineStart, item.timelineStartDate),
        })),
      })

      return { packageId: pkg.id, lineItemIds: items.map((i) => i.id) }
    })

    return { ok: true, ...created }
  }

  /**
   * Commit: state becomes active, committed_at is today, and base accrual
   * components start from here (PRD §5). One tap plus one optional number:
   * how much is already set aside for this. A declared opening balance is
   * split across the parts in proportion to their cost (largest remainder, so
   * the parts add up to exactly what was declared) and recorded on the commit
   * event, which is where the accrual math reads it from. It reduces what the
   * base components have to cover, so the weekly figure is right from the
   * first week rather than over-collecting for money the household already has.
   *
   * A part whose timeline starts at the last time it came round (D30) already
   * counts the elapsed share of its cycle, so a single declared opening is
   * shared only across the parts that start at the commit; the money is real
   * either way, and what those parts do not count shows as extra at the next
   * check-in. When every part starts at its last occurrence or at a day a
   * person gave (D33) the opening is shared across all of them, and each
   * then runs from the commit (see `componentsForLineItem`): a stated
   * balance is where a timeline begins.
   */
  async commitPackage(
    packageId: Id,
    options: {
      openingCents?: Cents
      /**
       * What each part already holds, when the caller knows per part -- the
       * figure offered for a recurring plan, where one part may be most of a
       * year in and another brand new. Apportioning a single total by cost
       * would put that money in the wrong places.
       */
      openingByLineItem?: Readonly<Record<Id, Cents>>
      /**
       * Where each part's timeline starts, as the commit form had it: a kind,
       * or a kind with the day when it is 'typed' (D33). A part not named
       * keeps what it has; a one-off is always 'commit'. A day that is after
       * today or not before the due date refuses the commit.
       */
      timelineStartByLineItem?: Readonly<Record<Id, TimelineStart | TimelineStartChoice>>
    } = {},
  ): Promise<void> {
    const today = this.today()
    await this.db.transaction(async (tx) => {
      const [pkg] = await tx
        .select()
        .from(packagesTable)
        .where(and(eq(packagesTable.id, packageId), eq(packagesTable.householdId, this.householdId)))

      if (!pkg) throw new EngineError('No such package in this household')
      if (pkg.state === 'active') throw new EngineError(`"${pkg.name}" is already committed`)
      if (pkg.state === 'retired') throw new EngineError(`"${pkg.name}" is retired`)

      const planned = await tx
        .select()
        .from(lineItemsTable)
        .where(and(eq(lineItemsTable.packageId, packageId), eq(lineItemsTable.state, 'planned')))

      const starts = options.timelineStartByLineItem ?? {}
      const items = planned.map((item) => {
        const wanted = starts[item.id]
        const resolved = resolveTimelineStart({
          recurrence: recurrenceOf(item.recurEvery, item.recurUnit),
          choice: wanted ?? { kind: item.timelineStart, date: item.timelineStartDate },
          dueDate: item.dueDate as CivilDate,
          today,
        })
        if (!resolved.ok) throw new EngineError(`${item.label}: ${resolved.problem}`)
        return {
          ...item,
          timelineStart: resolved.timelineStart,
          timelineStartDate: resolved.timelineStartDate,
        }
      })
      for (const [index, item] of items.entries()) {
        const was = planned[index]!
        if (
          item.timelineStart !== was.timelineStart ||
          item.timelineStartDate !== was.timelineStartDate
        ) {
          await tx
            .update(lineItemsTable)
            .set({ timelineStart: item.timelineStart, timelineStartDate: item.timelineStartDate })
            .where(eq(lineItemsTable.id, item.id))
          // Recorded as an edit to the part records it: equal money
          // snapshots, the change of "Saving since" beside them.
          const snapshot: LineItemSnapshot = {
            unitAmountCents: was.unitAmountCents,
            quantity: was.quantity,
            dueDate: was.dueDate as CivilDate,
            reserveAccountId: was.reserveAccountId,
          }
          await this.recordEvent(tx, 'line_item_changed', {
            line_item_id: item.id,
            before: snapshot,
            after: snapshot,
            timeline_start: {
              before: timelineStartRecord(was.timelineStart, was.timelineStartDate as CivilDate | null),
              after: timelineStartRecord(item.timelineStart, item.timelineStartDate as CivilDate | null),
            },
          })
        }
      }

      await tx
        .update(packagesTable)
        .set({ state: 'active', committedAt: today })
        .where(eq(packagesTable.id, packageId))

      await tx
        .update(lineItemsTable)
        .set({ state: 'accruing' })
        .where(and(eq(lineItemsTable.packageId, packageId), eq(lineItemsTable.state, 'planned')))

      // What each part already holds: what was said per part, or one figure
      // shared by cost across the parts that start at the commit (domain).
      const { openingCents, shares } = commitOpenings({
        items,
        openingCents: options.openingCents,
        perItem: options.openingByLineItem,
      })

      await tx.insert(events).values({
        householdId: this.householdId,
        kind: 'package_committed',
        occurredAt: today,
        actorUserId: this.actorUserId,
        payload: {
          package_id: packageId,
          opening_cents: openingCents,
          openings: items.map((item, index) => ({
            line_item_id: item.id,
            amount_cents: shares[index] ?? 0,
          })),
        },
      })
    })
  }

  /**
   * What each part of a not-yet-committed plan would already have set aside,
   * had the household been saving since the last time it came round.
   *
   * Only a suggestion, and only for the parts that repeat: the money is only
   * there if a person says it is (PRD §5 -- nothing is done until a human
   * confirms it). The figure comes from the domain, which prices a full cycle
   * exactly as a committed item is priced.
   */
  async suggestedOpenings(
    packageId: Id,
    options: {
      /**
       * Where each part's timeline would start, as the commit form has it
       * right now. A part starting at its last occurrence or at a day a
       * person gave gets no offer (D30, D33); one starting at the commit
       * gets the D8 figure.
       */
      timelineStartByLineItem?: Readonly<Record<Id, TimelineStart | TimelineStartChoice>>
    } = {},
  ): Promise<{ lineItemId: Id; label: string; lastOccurrence: CivilDate; cents: Cents }[]> {
    const today = this.today()
    const [rows, transferWeekday] = await Promise.all([
      this.db
        .select()
        .from(lineItemsTable)
        .where(
          and(
            eq(lineItemsTable.packageId, packageId),
            eq(lineItemsTable.householdId, this.householdId),
          ),
        ),
      this.transferWeekday(),
    ])

    return rows.flatMap((row) => {
      const item = toLineItem(row)
      const suggestion = openingSinceLastOccurrence({
        totalCents: lineItemTotalCents(item),
        dueDate: item.dueDate,
        recurrence: item.recurrence,
        today,
        timelineStart: (() => {
          const wanted = options.timelineStartByLineItem?.[item.id]
          return wanted ? timelineChoiceOf(wanted).timelineStart : item.timelineStart
        })(),
        transferWeekday,
      })
      return suggestion
        ? [
            {
              lineItemId: item.id,
              label: item.label,
              lastOccurrence: suggestion.lastOccurrence,
              cents: suggestion.cents,
            },
          ]
        : []
    })
  }

  async listPackages(): Promise<Package[]> {
    const rows = await this.db
      .select()
      .from(packagesTable)
      .where(eq(packagesTable.householdId, this.householdId))
    return rows.map(toPackage)
  }

  async renamePackage(packageId: Id, name: string): Promise<void> {
    const trimmed = name.trim()
    if (!trimmed) throw new EngineError('A plan needs a name')
    const existing = await this.listPackages()
    const target = existing.find((p) => p.id === packageId)
    if (!target) throw new EngineError('No such package in this household')
    const clash = existing.some(
      (p) => p.id !== packageId && p.state !== 'retired' && p.name.toLowerCase() === trimmed.toLowerCase(),
    )
    if (clash) throw new EngineError(`There is already a plan called "${trimmed}".`)
    if (trimmed === target.name) return
    await this.db.transaction(async (tx) => {
      await tx
        .update(packagesTable)
        .set({ name: trimmed })
        .where(and(eq(packagesTable.id, packageId), eq(packagesTable.householdId, this.householdId)))
      await this.recordEvent(tx, 'package_renamed', { package_id: packageId, before: target.name, after: trimmed })
    })
  }

  /**
   * Stop a plan. The package and every live part retire together; nothing is
   * deleted, so the history of what was planned and what was set aside for it
   * stays readable. Money already in the account is the account's business
   * and shows up as extra at the next check-in.
   */
  async retirePackage(packageId: Id): Promise<void> {
    const today = this.today()
    await this.db.transaction(async (tx) => {
      const [pkg] = await tx
        .select()
        .from(packagesTable)
        .where(and(eq(packagesTable.id, packageId), eq(packagesTable.householdId, this.householdId)))
      if (!pkg) throw new EngineError('No such package in this household')
      if (pkg.state === 'retired') return

      await tx.update(packagesTable).set({ state: 'retired' }).where(eq(packagesTable.id, packageId))
      await tx
        .update(lineItemsTable)
        .set({ state: 'retired' })
        .where(eq(lineItemsTable.packageId, packageId))
      await tx.insert(events).values({
        householdId: this.householdId,
        kind: 'package_retired',
        occurredAt: today,
        actorUserId: this.actorUserId,
        payload: { package_id: packageId, was: pkg.state },
      })
    })
  }

  /**
   * Take a finished plan off the books for good. Only a retired plan can go,
   * and only with its name typed back exactly: the check is here, in the one
   * write path, not left to a screen. The rows go (its parts with them); the
   * events stay, as they always do, and a `package_deleted` event records what
   * the plan was, so the log still explains the money that went through it.
   */
  async deletePackage(packageId: Id, confirmName: string): Promise<void> {
    const today = this.today()
    await this.db.transaction(async (tx) => {
      const [pkg] = await tx
        .select()
        .from(packagesTable)
        .where(and(eq(packagesTable.id, packageId), eq(packagesTable.householdId, this.householdId)))
      if (!pkg) throw new EngineError('No such package in this household')
      if (pkg.state !== 'retired') {
        throw new EngineError('Only a finished plan can be deleted. Stop saving for it first.')
      }
      if (confirmName.trim() !== pkg.name) {
        throw new EngineError('The name typed does not match the plan, so nothing was deleted.')
      }

      const parts = await tx.select().from(lineItemsTable).where(eq(lineItemsTable.packageId, packageId))
      await tx.insert(events).values({
        householdId: this.householdId,
        kind: 'package_deleted',
        occurredAt: today,
        actorUserId: this.actorUserId,
        payload: {
          package_id: packageId,
          name: pkg.name,
          module: pkg.module,
          created_at: pkg.createdAt,
          committed_at: pkg.committedAt,
          line_items: parts.map((row) => ({
            line_item_id: row.id,
            label: row.label,
            unit_amount_cents: row.unitAmountCents,
            quantity: row.quantity,
            due_date: row.dueDate,
            reserve_account_id: row.reserveAccountId,
            state: row.state,
            recurrence: toLineItem(row).recurrence,
          })),
        },
      })
      await tx.delete(lineItemsTable).where(eq(lineItemsTable.packageId, packageId))
      await tx.delete(packagesTable).where(eq(packagesTable.id, packageId))
    })
  }

  // ---------------------------------------------------------------- line items

  /**
   * Edit a line item. The row holds current state; the change itself is an
   * append-only event, and it is that event the accrual math reads to build the
   * catch-up component (PRD §3, §5). Writing the row without the event would
   * silently erase the reason a weekly number changed.
   *
   * Where the timeline starts (D30, D33) is recorded on the same event as
   * `timeline_start: { before, after }`, each side a `TimelineStartRecord`:
   * the bare kind for 'last_occurrence' and 'commit', exactly as D30 wrote
   * it, and `{ kind: 'typed', date }` for a day a person gave, so a log from
   * before D33 reads unchanged and a typed day is never lost from the log.
   */
  async updateLineItem(
    lineItemId: Id,
    patch: Partial<
      Pick<
        LineItem,
        | 'label'
        | 'unitAmountCents'
        | 'quantity'
        | 'dueDate'
        | 'reserveAccountId'
        | 'recurrence'
        | 'timelineStart'
        | 'timelineStartDate'
      >
    >,
    /** Set only by the card's own annual fee (`updateDebt`), which is where a fee is changed. */
    options: { fromCard?: boolean } = {},
  ): Promise<void> {
    const today = this.today()

    await this.db.transaction(async (tx) => {
      const [row] = await tx
        .select()
        .from(lineItemsTable)
        .where(
          and(eq(lineItemsTable.id, lineItemId), eq(lineItemsTable.householdId, this.householdId)),
        )
      if (!row) throw new EngineError('No such line item in this household')
      if (
        row.feeDebtId !== null &&
        !options.fromCard &&
        ['label', 'unitAmountCents', 'quantity', 'dueDate', 'recurrence'].some((field) => field in patch)
      ) {
        throw new EngineError('This is an annual fee. Change its amount or date on the card.')
      }

      // Moving an item into an account you do not own is a write to that
      // account's plan, so it needs the same permission as funding it.
      if (patch.reserveAccountId && patch.reserveAccountId !== row.reserveAccountId) {
        await this.assertCanWriteAccount(patch.reserveAccountId)
      }

      const before: LineItemSnapshot = {
        unitAmountCents: row.unitAmountCents,
        quantity: row.quantity,
        dueDate: row.dueDate,
        reserveAccountId: row.reserveAccountId,
      }
      const after: LineItemSnapshot = {
        unitAmountCents: patch.unitAmountCents ?? before.unitAmountCents,
        quantity: patch.quantity ?? before.quantity,
        dueDate: patch.dueDate ?? before.dueDate,
        reserveAccountId: patch.reserveAccountId ?? before.reserveAccountId,
      }

      // Where the timeline starts (D30, D33) follows the recurrence: a one-off
      // is always 'commit'; a part that starts repeating with nothing said
      // gets the default for a repeating part; otherwise what was asked, or
      // what it had. A day given is checked against today and the due date
      // as it will be after this save; any other kind clears the day.
      const { recurrence, timelineStart: askedStart, timelineStartDate: askedDate, ...columns } = patch
      const recurrenceAfter =
        'recurrence' in patch ? (recurrence ?? null) : recurrenceOf(row.recurEvery, row.recurUnit)
      const kindAsked: TimelineStart =
        askedStart ??
        (row.recurEvery === null && recurrenceAfter
          ? defaultTimelineStart(recurrenceAfter)
          : row.timelineStart)
      const resolved = resolveTimelineStart({
        recurrence: recurrenceAfter,
        choice: {
          kind: kindAsked,
          date: 'timelineStartDate' in patch ? (askedDate ?? null) : row.timelineStartDate,
        },
        dueDate: after.dueDate,
        today,
      })
      if (!resolved.ok) throw new EngineError(resolved.problem)
      const { timelineStart: timelineStartAfter, timelineStartDate: timelineDateAfter } = resolved
      await tx
        .update(lineItemsTable)
        .set({
          ...columns,
          ...('recurrence' in patch
            ? { recurEvery: recurrence?.every ?? null, recurUnit: recurrence?.unit ?? null }
            : {}),
          timelineStart: timelineStartAfter,
          timelineStartDate: timelineDateAfter,
        })
        .where(eq(lineItemsTable.id, lineItemId))

      const movesMoney =
        before.unitAmountCents !== after.unitAmountCents ||
        before.quantity !== after.quantity ||
        before.dueDate !== after.dueDate ||
        before.reserveAccountId !== after.reserveAccountId
      const movesTimeline =
        timelineStartAfter !== row.timelineStart || timelineDateAfter !== row.timelineStartDate
      const relabels = patch.label !== undefined && patch.label !== row.label
      const recurrenceBefore = recurrenceOf(row.recurEvery, row.recurUnit)
      const recurs =
        'recurrence' in patch &&
        ((recurrenceAfter?.every ?? null) !== (recurrenceBefore?.every ?? null) ||
          (recurrenceAfter?.unit ?? null) !== (recurrenceBefore?.unit ?? null))

      // A label-only edit is not a plan change and must not create a component.
      // A timeline change moves the weekly number without moving money: the
      // snapshots stay equal (a zero delta, so no component -- the math reads
      // the part's current setting over the whole cycle), and the change is
      // written beside them so the log still explains it.
      // Every edit is recorded (Phase 4): a new name or a new way of coming
      // round is written beside the snapshots too.
      if (movesMoney || movesTimeline || relabels || recurs) {
        await tx.insert(events).values({
          householdId: this.householdId,
          kind: 'line_item_changed',
          occurredAt: today,
          actorUserId: this.actorUserId,
          payload: {
            line_item_id: lineItemId,
            before,
            after,
            ...(relabels ? { label: { before: row.label, after: patch.label } } : {}),
            ...(recurs ? { recurrence: { before: recurrenceBefore, after: recurrenceAfter } } : {}),
            ...(movesTimeline
              ? {
                  timeline_start: {
                    before: timelineStartRecord(row.timelineStart, row.timelineStartDate),
                    after: timelineStartRecord(timelineStartAfter, timelineDateAfter),
                  },
                }
              : {}),
          },
        })
      }
    })
  }

  /**
   * Add a part to an existing plan. In a draft it is just another planned row;
   * in a live plan it starts accruing today, and the event that records the
   * addition is what tells the accrual math not to backdate it to the commit.
   */
  async addLineItem(
    packageId: Id,
    item: {
      label: string
      unitAmountCents: Cents
      quantity: number
      dueDate: CivilDate
      reserveAccountId: Id
      recurrence?: Recurrence | null
      /** Where its timeline starts (D30). Absent: the default for its recurrence. */
      timelineStart?: TimelineStart
      /** The day, when `timelineStart` is 'typed' (D33). */
      timelineStartDate?: CivilDate | null
    },
  ): Promise<Id> {
    const today = this.today()
    const label = item.label.trim()
    if (!label) throw new EngineError('Every part needs a name')
    if (!Number.isInteger(item.quantity) || item.quantity < 1) {
      throw new EngineError('How many must be a whole number, at least one')
    }
    if (item.unitAmountCents <= 0) throw new EngineError('The cost must be more than zero')
    await this.assertCanWriteAccount(item.reserveAccountId)

    return this.db.transaction(async (tx) => {
      const [pkg] = await tx
        .select()
        .from(packagesTable)
        .where(and(eq(packagesTable.id, packageId), eq(packagesTable.householdId, this.householdId)))
      if (!pkg) throw new EngineError('No such package in this household')
      if (pkg.state === 'retired') throw new EngineError(`"${pkg.name}" is finished`)

      const recurrence = item.recurrence ?? null
      const dueDate = rollToFuture(item.dueDate, recurrence, today)
      if (dueDate <= today) throw new EngineError('The date has to be ahead of us')

      const start = resolveTimelineStart({
        recurrence,
        choice: {
          kind: item.timelineStart ?? defaultTimelineStart(recurrence),
          date: item.timelineStartDate ?? null,
        },
        dueDate,
        today,
      })
      if (!start.ok) throw new EngineError(start.problem)

      const [row] = await tx
        .insert(lineItemsTable)
        .values({
          householdId: this.householdId,
          packageId,
          label,
          unitAmountCents: item.unitAmountCents,
          quantity: item.quantity,
          dueDate,
          reserveAccountId: item.reserveAccountId,
          recurEvery: recurrence?.every ?? null,
          recurUnit: recurrence?.unit ?? null,
          timelineStart: start.timelineStart,
          timelineStartDate: start.timelineStartDate,
          state: pkg.state === 'active' ? 'accruing' : 'planned',
        })
        .returning({ id: lineItemsTable.id })
      if (!row) throw new EngineError('Could not add the part')

      if (pkg.state === 'active') {
        await tx.insert(events).values({
          householdId: this.householdId,
          kind: 'line_item_added',
          occurredAt: today,
          actorUserId: this.actorUserId,
          payload: { line_item_id: row.id, package_id: packageId },
        })
      }
      return row.id
    })
  }

  // ---------------------------------------------------------------- annual fees

  /** Every card's annual fee, by card, read from its part (`annual-fee.ts`). */
  async annualFees(): Promise<Map<Id, AnnualFee>> {
    const [packages, lineItems] = await Promise.all([this.listPackages(), this.listLineItems()])
    return annualFeesOf(packages, lineItems, this.today())
  }

  /** The plan annual fees are kept in, or null before the first one. */
  async annualFeePlan(): Promise<AnnualFeePlan | null> {
    const [packages, lineItems, accounts] = await Promise.all([
      this.listPackages(),
      this.listLineItems(),
      this.listReserveAccounts(),
    ])
    return annualFeePlanOf(packages, lineItems, new Map(accounts.map((a) => [a.id, a.name])))
  }

  /** What a form offering an annual fee needs to know. */
  async annualFeeSetup(): Promise<AnnualFeeSetup> {
    const [plan, accounts] = await Promise.all([this.annualFeePlan(), this.reserveAccountsForViewer()])
    return { plan, accounts: accounts.filter((a) => a.writable).map((a) => ({ id: a.id, name: a.name })) }
  }

  /**
   * This engine inside a transaction already open: a page's snapshot, or a
   * write under way whose several writes land together or not at all. Today
   * is read once, so everything in it shares the day too.
   */
  private within(tx: Tx): Engine {
    return new Engine({
      householdId: this.householdId,
      actorUserId: this.actorUserId,
      timezone: this.timezone,
      db: tx as unknown as Db,
      today: this.today(),
    })
  }

  /**
   * Bring a card's part in the annual fees plan to what the card now says:
   * its fee, its name. The first fee makes the plan, through the intake
   * contract like any other, and starts it; later ones join it, in the same
   * account. Returns the fee before and after, for the debt's own event.
   */
  private async applyAnnualFee(
    tx: Tx,
    card: { id: Id; name: string },
    fee: AnnualFeeInput | null,
  ): Promise<{ before: AnnualFeeRecord; after: AnnualFeeRecord }> {
    const engine = this.within(tx)
    const today = this.today()
    const now = annualFeeFor(await engine.annualFees(), card.id)
    const before = annualFeeRecord(now)

    if (!fee) {
      if (now) await engine.retireLineItem(now.lineItemId, { fromCard: true })
      return { before, after: null }
    }
    if (!Number.isInteger(fee.amountCents) || fee.amountCents <= 0) {
      throw new EngineError('The annual fee must be more than zero')
    }
    // A date already past is when it was last charged: the next is a year on.
    const nextOn = rollToFuture(fee.nextOn, YEARLY, today)

    if (now) {
      const dateMoved = nextOn !== now.nextOn
      if (dateMoved) {
        const asking = (await engine.closeOutPrompts()).some((p) => p.lineItemId === now.lineItemId)
        // Moving the date would drop the question about the fee already due.
        if (asking) {
          throw new EngineError('Say whether the last annual fee was charged first (it is on This week), then change the date.')
        }
      }
      await engine.updateLineItem(
        now.lineItemId,
        {
          label: card.name,
          unitAmountCents: fee.amountCents,
          quantity: 1,
          ...(dateMoved ? { dueDate: nextOn } : {}),
        },
        { fromCard: true },
      )
      return { before, after: annualFeeRecord({ ...fee, nextOn }) }
    }

    const plan = await engine.annualFeePlan()
    const lineItemId = plan
      ? await engine.addLineItem(plan.packageId, {
          label: card.name,
          unitAmountCents: fee.amountCents,
          quantity: 1,
          dueDate: nextOn,
          reserveAccountId: plan.accountId,
          recurrence: YEARLY,
        })
      : await engine.startAnnualFeePlan(card.name, { ...fee, nextOn })
    // The link to the card, recorded beside equal money snapshots.
    const [part] = await tx
      .update(lineItemsTable)
      .set({ feeDebtId: card.id })
      .where(and(eq(lineItemsTable.id, lineItemId), eq(lineItemsTable.householdId, this.householdId)))
      .returning()
    const { unitAmountCents, quantity, dueDate, reserveAccountId } = toLineItem(part!)
    const snapshot: LineItemSnapshot = { unitAmountCents, quantity, dueDate, reserveAccountId }
    await this.recordEvent(tx, 'line_item_changed', {
      line_item_id: lineItemId,
      before: snapshot,
      after: snapshot,
      fee_debt_id: { before: null, after: card.id },
    })
    return { before, after: annualFeeRecord({ ...fee, nextOn }) }
  }

  /** The annual fees plan with its first fee, saving from today. Returns the fee's part. */
  private async startAnnualFeePlan(label: string, fee: AnnualFeeInput): Promise<Id> {
    if (!fee.accountId) throw new EngineError('Pick the account the annual fees are kept in')
    const created = await this.createPackageFromIntake({
      contract_version: INTAKE_CONTRACT_VERSION,
      package: { name: ANNUAL_FEES_PLAN_NAME, module: ANNUAL_FEES_MODULE },
      line_items: [
        {
          label,
          unit_amount: (fee.amountCents / 100).toFixed(2),
          due_date: fee.nextOn,
          reserve_account: fee.accountId,
          recurrence: YEARLY,
        },
      ],
    })
    if (!created.ok) throw new EngineError(created.problems.map((p) => p.message).join(' '))
    await this.commitPackage(created.packageId)
    return created.lineItemIds[0]!
  }

  /**
   * "It was charged": the fee went on its card (paid on credit), so This week
   * asks for the move and the payment. A fee is charged once, so the round is
   * finished whatever the amount; less than was saved leaves the rest in the
   * account. The card is the part's own, never one a form names.
   */
  async recordAnnualFeeCharged(input: { lineItemId: Id; roundDue: CivilDate; amountCents?: Cents }): Promise<void> {
    await this.db.transaction(async (tx) => {
      const engine = this.within(tx)
      const { item } = await engine.roundsForWrite(tx, input.lineItemId)
      if (!item.feeDebtId) throw new EngineError('That one is not an annual fee')
      await engine.recordSpend({ ...input, debtId: item.feeDebtId })
      const { rounds } = await engine.roundsForWrite(tx, input.lineItemId)
      const stillOpen = [...rounds.past, ...(rounds.current ? [rounds.current] : [])].some(
        (r) => r.dueDate === input.roundDue,
      )
      if (stillOpen) await engine.finishRound({ lineItemId: item.id, roundDue: input.roundDue })
    })
  }

  /** Take a part out of a plan. Retired, not deleted: its history stays. */
  async retireLineItem(lineItemId: Id, options: { fromCard?: boolean } = {}): Promise<void> {
    const today = this.today()
    await this.db.transaction(async (tx) => {
      const [row] = await tx
        .select()
        .from(lineItemsTable)
        .where(and(eq(lineItemsTable.id, lineItemId), eq(lineItemsTable.householdId, this.householdId)))
      if (!row) throw new EngineError('No such line item in this household')
      if (row.state === 'retired') return
      if (row.feeDebtId !== null && !options.fromCard) {
        throw new EngineError('This is an annual fee. Take it off on the card.')
      }
      await this.assertCanWriteAccount(row.reserveAccountId)

      await tx.update(lineItemsTable).set({ state: 'retired' }).where(eq(lineItemsTable.id, lineItemId))
      await tx.insert(events).values({
        householdId: this.householdId,
        kind: 'line_item_retired',
        occurredAt: today,
        actorUserId: this.actorUserId,
        payload: { line_item_id: lineItemId, package_id: row.packageId },
      })
    })
  }

  async listLineItems(): Promise<LineItem[]> {
    const rows = await this.db
      .select()
      .from(lineItemsTable)
      .where(eq(lineItemsTable.householdId, this.householdId))
    return rows.map(toLineItem)
  }

  /**
   * Every cycle start the accrual math needs (PRD §5): the commit, with the
   * opening balance declared then; a part added to a live plan; a recurring
   * part confirmed spent and rolled forward, which starts again at $0; and a
   * check-in that counted money already in the account toward a part.
   */
  async listCycleStarts(): Promise<LineItemCycle[]> {
    return (await this.ledger()).cycleStarts
  }

  /** Every recorded plan change, in the shape the accrual math consumes. */
  async listLineItemChanges(): Promise<LineItemChange[]> {
    const rows = await this.db
      .select()
      .from(events)
      .where(and(eq(events.householdId, this.householdId), eq(events.kind, 'line_item_changed')))

    return rows
      .map((row) => {
        const payload = row.payload as {
          line_item_id: Id
          before: LineItemSnapshot
          after: LineItemSnapshot
        }
        return {
          lineItemId: payload.line_item_id,
          occurredAt: row.occurredAt as CivilDate,
          before: payload.before,
          after: payload.after,
        }
      })
      .sort((a, b) => (a.occurredAt < b.occurredAt ? -1 : a.occurredAt > b.occurredAt ? 1 : 0))
  }

  // ---------------------------------------------------------------- derived views

  /**
   * The step the bank figure is rounded up to. A household rule (a setting,
   * versioned like the others): nearest $10 unless they say otherwise, zero
   * for exact.
   */
  async transferRoundUpCents(db: Conn = this.db): Promise<Cents> {
    return this.settingIn<number>(db, 'transfer_round_up_cents', DEFAULT_TRANSFER_ROUND_UP_CENTS)
  }

  /**
   * The day the recurring transfer runs (PRD D31), 0 Sunday to 6 Saturday. A
   * household fact, not the software's: every count of weeks reads it, so
   * changing it re-derives every weekly figure (nothing derived is stored,
   * D9). Saturday until a person picks a day. A value that is not a weekday
   * -- a hand-edited row, say -- reads as the default rather than breaking
   * every screen.
   */
  async transferWeekday(db: Conn = this.db): Promise<Weekday> {
    const stored = await this.settingIn<unknown>(db, 'transfer_weekday', DEFAULT_TRANSFER_WEEKDAY)
    return isWeekday(stored) ? stored : DEFAULT_TRANSFER_WEEKDAY
  }

  /** Recorded like every other setting: a dated row, never an edit. */
  async setTransferWeekday(day: number): Promise<void> {
    if (!isWeekday(day)) throw new EngineError('The transfer day has to be a day of the week')
    await this.putSetting('transfer_weekday', day)
  }

  // ---------------------------------------------------------------- paid on credit

  /**
   * The account the household pays bills from (paid on credit): where a
   * plan's money goes before it pays the card. Null until they say which.
   * A value that is not one (a hand-edited row) reads as not said yet.
   */
  async billsAccount(db: Conn = this.db): Promise<BillsAccount | null> {
    return billsAccountOf(await this.settingIn<unknown>(db, 'bills_account', null))
  }

  /** Recorded like every other setting: a dated row, never an edit. */
  async setBillsAccount(input: unknown): Promise<void> {
    const parsed = billsAccountSetting.safeParse(input)
    if (!parsed.success) throw new EngineError('Pick the account, or type the name of the one you pay bills from')
    const bills = parsed.data
    if (bills.kind === 'reserve_account' && !(await this.listReserveAccounts()).some((a) => a.id === bills.accountId)) {
      throw new EngineError('No such reserve account in this household')
    }
    await this.putSetting('bills_account', bills)
  }

  /**
   * What plans put on cards still calls for (`creditTodos`): one move per
   * plans' account into the bills account and one payment per card, side by side. Given
   * a transaction, it reads inside it (a write checking what is open now).
   */
  async creditTodos(db?: Conn): Promise<CreditTodo[]> {
    const read = async (conn: Conn) => {
      const mine = this.householdId
      const [ledger, bills, accounts, debtRows, packageRows, itemRows] = await Promise.all([
        this.ledger(conn),
        this.billsAccount(conn),
        conn
          .select({ id: reserveAccountsTable.id, name: reserveAccountsTable.name })
          .from(reserveAccountsTable)
          .where(eq(reserveAccountsTable.householdId, mine)),
        conn.select({ id: debtsTable.id, name: debtsTable.name }).from(debtsTable).where(eq(debtsTable.householdId, mine)),
        conn.select({ id: packagesTable.id, name: packagesTable.name }).from(packagesTable).where(eq(packagesTable.householdId, mine)),
        conn
          .select({ id: lineItemsTable.id, label: lineItemsTable.label, packageId: lineItemsTable.packageId })
          .from(lineItemsTable)
          .where(eq(lineItemsTable.householdId, mine)),
      ])
      const planName = new Map(packageRows.map((p) => [p.id, p.name]))
      return creditTodos({
        charges: ledger.creditCharges,
        bills,
        names: {
          accounts: new Map(accounts.map((a) => [a.id, a.name])),
          debts: new Map(debtRows.map((d) => [d.id, d.name])),
          parts: new Map(itemRows.map((li) => [li.id, `${planName.get(li.packageId) ?? 'A plan'} · ${li.label}`])),
        },
      })
    }
    return db ? read(db) : this.inSnapshot(read)
  }

  /**
   * "Done" on a move to the bills account: the plans' money for the charges
   * the to-do listed is out of that account. The amount is the to-do's, never
   * a figure a form posted; if what is open has changed since the page was
   * shown (another charge, or someone else pressed Done), nothing is
   * recorded and the person looks again.
   */
  async confirmCreditMove(input: { fromAccountId: Id; chargeIds: readonly Id[] }): Promise<void> {
    await this.assertCanWriteAccount(input.fromAccountId)
    await this.db.transaction(async (tx) => {
      const todo = (await this.creditTodos(tx)).find(
        (t) => t.kind === 'move_to_bills' && t.fromAccountId === input.fromAccountId,
      )
      if (!todo) throw new EngineError('Nothing from plans is waiting to be moved out of that account')
      if (!sameIds(todo.charges.map((c) => c.chargeId), input.chargeIds)) {
        throw new EngineError('What plans put on cards changed since this page was shown. Look again.')
      }
      const bills = await this.billsAccount(tx)
      await this.recordEvent(tx, 'credit_moved', {
        from_reserve_account_id: input.fromAccountId,
        to_reserve_account_id: bills?.kind === 'reserve_account' ? bills.accountId : null,
        charge_ids: todo.charges.map((c) => c.chargeId),
        amount_cents: todo.amountCents,
      })
    })
  }

  /** "Done" on paying a card for what plans put on it: in full, at the to-do's amount (as `confirmCreditMove`). */
  async confirmCreditPayoff(input: { debtId: Id; chargeIds: readonly Id[] }): Promise<void> {
    await this.db.transaction(async (tx) => {
      const todo = (await this.creditTodos(tx)).find((t) => t.kind === 'pay_card' && t.debtId === input.debtId)
      if (!todo) throw new EngineError('Nothing plans put on that card is waiting to be paid')
      if (!sameIds(todo.charges.map((c) => c.chargeId), input.chargeIds)) {
        throw new EngineError('What plans put on cards changed since this page was shown. Look again.')
      }
      await this.recordEvent(tx, 'credit_paid', {
        debt_id: input.debtId,
        charge_ids: todo.charges.map((c) => c.chargeId),
        amount_cents: todo.amountCents,
      })
    })
  }

  /** Home / This Week: the per-account numbers to move (PRD §9). */
  /** Every plan with its parts and its total; how each stands is the position's (D35). */
  async packageViews(): Promise<PackageView[]> {
    const [packages, lineItems] = await Promise.all([this.listPackages(), this.listLineItems()])
    return packageViews({ today: this.today(), packages, lineItems })
  }

  /**
   * The plan's chart (D40): what will happen on the transfer set up now and,
   * while the plan is Short, after the fix. Read from the one position, so
   * the chart and the plan's figures are the same numbers.
   */
  async planChart(packageId: Id): Promise<PlanChart | null> {
    const [current, transferWeekday] = await Promise.all([this.position(), this.transferWeekday()])
    const plan = current.plans.find((p) => p.package.id === packageId)
    return plan ? planChart({ plan, household: current, today: current.today, transferWeekday }) : null
  }

  // ---------------------------------------------------------------- the one position (D35)

  /**
   * Every fact the position reads, in one consistent read (PRD §5, "The one
   * position"): the rows, the two settings and the ledger, all inside one
   * read-only snapshot, so a write landing halfway can never give the
   * position a count from after it and a move from before. What came after
   * which count, which "Done" counts and which spends are taken back is the
   * ledger's (`src/domain/ledger.ts`); this only hands its answers on.
   */
  async positionInput(): Promise<PositionInput> {
    return this.inSnapshot(async (tx) => {
      const [accounts, packages, lineItems, transferRoundUpCents, transferWeekday, ledger] = await Promise.all([
        tx
          .select()
          .from(reserveAccountsTable)
          .where(eq(reserveAccountsTable.householdId, this.householdId))
          .then((rows) => rows.map(toReserveAccount)),
        tx
          .select()
          .from(packagesTable)
          .where(eq(packagesTable.householdId, this.householdId))
          .then((rows) => rows.map(toPackage)),
        tx
          .select()
          .from(lineItemsTable)
          .where(eq(lineItemsTable.householdId, this.householdId))
          .then((rows) => rows.map(toLineItem)),
        this.transferRoundUpCents(tx),
        this.transferWeekday(tx),
        this.ledger(tx),
      ])
      const adjustments = driftAdjustmentsFrom({
        issued: ledger.issued,
        confirmed: ledger.confirmed,
        ended: ledger.ended,
        transferWeekday,
      })
      // Money on its way (D56 (2)): every move still asked for into an
      // account, less every one still asked for out of it.
      const onItsWay = onItsWayOf(
        outstandingInstructions({
          issued: ledger.issued,
          confirmed: ledger.confirmed,
          ended: ledger.ended,
          today: this.today(),
        }),
      )

      return {
        today: this.today(),
        accounts,
        packages,
        lineItems,
        cycleStarts: ledger.cycleStarts,
        counts: ledger.counts,
        transfers: ledger.transfers,
        adjustments: adjustments.accepted,
        movesSinceCount: ledger.movesSinceCount,
        spendsSinceCount: ledger.spendsSinceCount,
        onItsWay: onItsWay.accounts,
        transferRoundUpCents,
        transferWeekday,
        roundEvents: ledger.roundEvents,
      }
    })
  }

  // ---------------------------------------------------------------- the ledger

  /**
   * The household's events put in order once (`ledgerOf`, the middle layer):
   * every read of counts, transfers, moves, spends, rounds, snoozes,
   * instructions and debt payments goes through here. Given a transaction,
   * it reads inside it (a write checking what is there now); otherwise in a
   * snapshot of its own.
   */
  async ledger(db?: Conn): Promise<Ledger> {
    if (db) return this.ledgerFrom(db)
    return this.inSnapshot((tx) => this.ledgerFrom(tx))
  }

  /** The household's events of these kinds as recorded, in no order, with who recorded each. */
  private async recordedEvents(db: Conn, kinds: readonly (typeof LEDGER_EVENT_KINDS)[number][]): Promise<DoneEventRow[]> {
    const rows = await db
      .select({
        id: events.id,
        kind: events.kind,
        on: events.occurredAt,
        recordedAtMicros: sql<string>`(extract(epoch from ${events.recordedAt}) * 1000000)::bigint::text`,
        actorUserId: events.actorUserId,
        payload: events.payload,
      })
      .from(events)
      .where(and(eq(events.householdId, this.householdId), inArray(events.kind, kinds)))
    return rows.map((row) => ({
      ...row,
      on: row.on as CivilDate,
      payload: (row.payload ?? {}) as Record<string, unknown>,
    }))
  }

  private async ledgerFrom(db: Conn): Promise<Ledger> {
    const [recorded, lineItems, debts] = await Promise.all([
      this.recordedEvents(db, LEDGER_EVENT_KINDS),
      db
        .select({ id: lineItemsTable.id, reserveAccountId: lineItemsTable.reserveAccountId })
        .from(lineItemsTable)
        .where(eq(lineItemsTable.householdId, this.householdId)),
      db
        .select({
          id: debtsTable.id,
          balanceRecordedAtMicros: sql<string>`(extract(epoch from ${debtsTable.balanceRecordedAt}) * 1000000)::bigint::text`,
          statedBalanceCents: debtsTable.balanceCents,
          balanceAsOf: debtsTable.balanceAsOf,
          enteredOn: debtsTable.enteredOn,
        })
        .from(debtsTable)
        .where(eq(debtsTable.householdId, this.householdId)),
    ])
    return ledgerOf({
      events: recorded,
      lineItems,
      debts: debts.map((d) => ({
        ...d,
        balanceAsOf: d.balanceAsOf as CivilDate,
        enteredOn: d.enteredOn as CivilDate,
      })),
    })
  }

  /** A read-only transaction that sees one moment of the database. */
  private inSnapshot<T>(run: (tx: Tx) => Promise<T>): Promise<T> {
    // Already inside a page's snapshot (`reading`): that one is this one.
    if (this.snapshot) return run(this.db as unknown as Tx)
    return this.db.transaction(run, { isolationLevel: 'repeatable read', accessMode: 'read only' })
  }

  /**
   * The household view (D56): the position, the debts' statuses and the asks
   * still open, put together once -- the one list of what to do, whether the
   * household is caught up, and what needs attention. This week, the digest
   * and the share-out read this, never the pieces on their own.
   */
  async view(): Promise<{
    position: HouseholdPosition
    debts: DebtStatuses
    household: HouseholdView
  }> {
    const [position, debts, open, credit] = await Promise.all([
      this.position(),
      this.debtStatuses(),
      this.outstandingInstructions(),
      this.creditTodos(),
    ])
    return { position, debts, household: householdView({ position, debts, open, credit }) }
  }

  /** The one position: every money figure any screen, the digest or a to-do shows (D35). */
  async position(): Promise<HouseholdPosition> {
    return position(await this.positionInput())
  }

  /**
   * What committing a draft today would do to each account: the weekly
   * amount before and after, and any one-time move it would need. The same
   * function the live screens read, run with the draft as if committed.
   */
  async whatIfCommit(packageId: Id): Promise<CommitPreview[]> {
    const input = await this.positionInput()
    const target = input.packages.find((p) => p.id === packageId)
    if (!target) return []
    const before = position(input)
    const after = position({
      ...input,
      packages: input.packages.map((p) =>
        p.id === packageId ? { ...p, state: 'active' as const, committedAt: input.today } : p,
      ),
    })
    return after.accounts
      .map((a) => {
        const was = before.accounts.find((b) => b.account.id === a.account.id)
        return {
          accountId: a.account.id,
          accountName: a.account.name,
          // What each account needs a week, as its card says (D56 (5)).
          weeklyNowCents: was?.neededPerWeekCents ?? 0,
          weeklyAfterCents: a.neededPerWeekCents,
          moveAfterCents: a.oneTimeMove?.amountCents ?? 0,
          moveBy: a.oneTimeMove?.byDate ?? null,
        }
      })
      .filter((line) => line.weeklyAfterCents !== line.weeklyNowCents || line.moveAfterCents > 0)
  }

  /**
   * "Yes, the transfer is set to this" (D35). The ask was derived, never
   * issued ahead, so marking it done records the instruction and its
   * confirmation together, at the amount the person says the bank moves.
   * From then on the run-forward uses it.
   */
  async confirmTransfer(input: { reserveAccountId: Id; perWeekCents: Cents }): Promise<{ groupId: Id }> {
    const account = await this.assertCanWriteAccount(input.reserveAccountId)
    if (!Number.isInteger(input.perWeekCents) || input.perWeekCents < 0) {
      throw new EngineError('A weekly transfer is zero or more, in whole cents')
    }
    return this.recordDoneInstruction({
      type: 'set_weekly_transfer',
      amountCents: input.perWeekCents,
      targetId: account.id,
      targetLabel: account.name,
    })
  }

  /**
   * "Yes, I moved it" for the one-time move the position asks for (D35):
   * recorded as a catch-up move asked and done at once, which the next read
   * carries as money in the account until the next count (D34).
   */
  async confirmMoveIn(input: { reserveAccountId: Id; amountCents: Cents }): Promise<{ groupId: Id }> {
    const account = await this.assertCanWriteAccount(input.reserveAccountId)
    if (!Number.isInteger(input.amountCents) || input.amountCents <= 0) {
      throw new EngineError('A move is more than zero, in whole cents')
    }
    return this.recordDoneInstruction({
      type: 'one_time_move',
      purpose: 'catch_up',
      amountCents: input.amountCents,
      targetId: account.id,
      targetLabel: account.name,
      note: 'So everything due soon is covered without raising the weekly transfer.',
    })
  }

  /**
   * "Yes, I moved it" for spare money from one account into one that is
   * Short (D40): the move out and the move in recorded together, in one
   * transaction, so the same dollars are never counted in both accounts or
   * in neither. Each side is an account the person may write to: an
   * individual account's side is its owner's.
   */
  async confirmMoveBetween(input: {
    fromAccountId: Id
    toAccountId: Id
    amountCents: Cents
  }): Promise<{ groupId: Id }> {
    if (input.fromAccountId === input.toAccountId) {
      throw new EngineError('A move between accounts needs two different accounts')
    }
    const from = await this.assertCanWriteAccount(input.fromAccountId)
    const to = await this.assertCanWriteAccount(input.toAccountId)
    if (!Number.isInteger(input.amountCents) || input.amountCents <= 0) {
      throw new EngineError('A move is more than zero, in whole cents')
    }
    return this.recordDoneInstructions([
      {
        type: 'one_time_move_out',
        amountCents: input.amountCents,
        targetId: from.id,
        targetLabel: from.name,
        note: `Spare money moved into ${to.name}, which needed it.`,
      },
      {
        type: 'one_time_move',
        purpose: 'catch_up',
        amountCents: input.amountCents,
        targetId: to.id,
        targetLabel: to.name,
        note: `Spare money from ${from.name}, so every date is covered.`,
      },
    ])
  }

  private async recordDoneInstruction(input: DoneInstructionInput): Promise<{ groupId: Id }> {
    return this.recordDoneInstructions([input])
  }

  /**
   * Each instruction asked and done at once; several are recorded in one
   * transaction. One press is one group (D62): every instruction it records
   * carries the same `group_id`, which Done lately lists and Undo takes back.
   */
  private async recordDoneInstructions(inputs: readonly DoneInstructionInput[]): Promise<{ groupId: Id }> {
    const today = this.today()
    const groupId = randomUUID()
    await this.db.transaction(async (tx) => {
      for (const input of inputs) {
        const instructionId = randomUUID()
        await tx.insert(events).values({
          householdId: this.householdId,
          kind: 'instruction_issued',
          occurredAt: today,
          actorUserId: this.actorUserId,
          payload: {
            instruction_id: instructionId,
            type: input.type,
            amount_cents: input.amountCents,
            target_id: input.targetId,
            target_label: input.targetLabel,
            note: input.note ?? null,
            ends_on: null,
            purpose: input.purpose ?? null,
            available_on: null,
            group_id: groupId,
          },
        })
        await tx.insert(events).values({
          householdId: this.householdId,
          kind: 'instruction_confirmed',
          occurredAt: today,
          actorUserId: this.actorUserId,
          source: 'manual',
          payload: { instruction_id: instructionId, actual_amount_cents: null },
        })
      }
    })
    return { groupId }
  }

  /**
   * "Done" on a savings to-do (D62). The form names the to-do it was shown
   * (`todoKey`) and the newest press on its accounts the page knew of. When
   * the to-do has left the list, or a newer press has touched its accounts,
   * the page was out of date: nothing is recorded and that press is named.
   * Else the person's figure is recorded as that to-do's kind, and the to-dos
   * the list did not have before come back. The lists before and after are
   * read inside the recording transaction, one press at a time per household,
   * so a double tap finds the first press already there.
   */
  async markTodoDone(input: { key: string; amountCents: Cents; seenPressId: Id | null }): Promise<TodoDoneResult> {
    return this.onePressAtATime(async (engine) => {
      const before = await engine.position()
      const todo = before.todos.find((t) => todoKey(t) === input.key)
      const newest = newestPressOn(await engine.donePresses(), todo ? todoAccountIds(todo) : input.key.split(':').slice(1))
      const newer = newest && newest.groupId !== input.seenPressId ? newest : null
      if (!todo || newer) return { status: 'already', press: newer, stillToDo: todo !== undefined }
      const { groupId } =
        todo.kind === 'set_transfer'
          ? await engine.confirmTransfer({ reserveAccountId: todo.accountId, perWeekCents: input.amountCents })
          : todo.kind === 'move_in'
            ? await engine.confirmMoveIn({ reserveAccountId: todo.accountId, amountCents: input.amountCents })
            : await engine.confirmMoveBetween({
                fromAccountId: todo.fromAccountId,
                toAccountId: todo.accountId,
                amountCents: input.amountCents,
              })
      const had = new Set(before.todos.map(todoKey))
      const after = await engine.position()
      return { status: 'recorded', groupId, newTodoKeys: after.todos.map(todoKey).filter((k) => !had.has(k)) }
    })
  }

  /** Run a Done or an Undo with no other from this household under way: a second one waits, then sees the first. */
  private async onePressAtATime<T>(run: (engine: Engine) => Promise<T>): Promise<T> {
    return this.db.transaction(async (tx) => {
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${'todo_done:' + this.householdId}))`)
      return run(this.within(tx))
    })
  }

  /** What was marked done on This week in the last week, newest first, with whether each can be undone (D62). */
  async donePresses(): Promise<DonePress[]> {
    const [rows, transferWeekday] = await Promise.all([
      this.recordedEvents(this.db, ['instruction_issued', 'instruction_confirmed', 'event_undone', 'balance_confirmed']),
      this.transferWeekday(),
    ])
    return donePressesOf({ rows, today: this.today(), transferWeekday })
  }

  /**
   * Undo a press from Done lately (D62): an `event_undone` for each of its
   * instructions, in one transaction, after which the ledger reads them as
   * never recorded. Either spouse may undo, on any account they could have
   * marked it done on; never once the next transfer day has come or an
   * account it touched has been counted since.
   */
  async undoDone(groupId: Id): Promise<void> {
    await this.onePressAtATime(async (engine) => {
      const press = (await engine.donePresses()).find((p) => p.groupId === groupId)
      if (!press) throw new EngineError('That is no longer in Done lately. It may already have been undone.')
      if (!press.undoable) {
        throw new EngineError(
          'It can no longer be undone: the transfer day has come or the account has been counted since. Record what the bank shows instead.',
        )
      }
      for (const accountId of press.accountIds) await engine.assertCanWriteAccount(accountId)
      await engine.recordUndone(press)
    })
  }

  /** An `event_undone` for each instruction a press recorded. */
  private async recordUndone(press: DonePress): Promise<void> {
    await this.db.insert(events).values(
      press.lines.map((line) => ({
        householdId: this.householdId,
        kind: 'event_undone' as const,
        occurredAt: this.today(),
        actorUserId: this.actorUserId,
        source: 'manual' as const,
        payload: {
          event_id: line.issuedEventId,
          kind: 'instruction_issued',
          instruction_id: line.instructionId,
          group_id: press.groupId,
        },
      })),
    )
  }


  // ---------------------------------------------------------------- settings

  async getSetting<T>(key: string, fallback: T): Promise<T> {
    return this.settingIn(this.db, key, fallback)
  }

  private async settingIn<T>(db: Conn, key: string, fallback: T): Promise<T> {
    // The latest by the day it took effect, then by when it was written: a
    // second change on one day is a second row (migration 0027). Ordered in
    // the database, where the timestamps keep their full precision.
    const [latest] = await db
      .select()
      .from(settingsTable)
      .where(and(eq(settingsTable.householdId, this.householdId), eq(settingsTable.key, key)))
      .orderBy(desc(settingsTable.effectiveFrom), desc(settingsTable.recordedAt))
      .limit(1)
    return latest ? (latest.value as T) : fallback
  }

  // ---------------------------------------------------------------- check-ins and drift

  /**
   * Record a confirmed balance for an account (PRD §5, capability 3). This is
   * how the system learns an actual; the source column marks it as manual entry,
   * which is v1's only implementation of that interface.
   */
  async confirmBalance(input: { reserveAccountId: Id; amountCents: Cents }): Promise<void> {
    // A count is a figure someone read off the bank: whole cents, never below zero.
    if (!Number.isInteger(input.amountCents) || input.amountCents < 0) {
      throw new EngineError('What the account holds must be zero or more, in whole cents')
    }
    await this.assertCanWriteAccount(input.reserveAccountId)

    await this.db.insert(events).values({
      householdId: this.householdId,
      kind: 'balance_confirmed',
      occurredAt: this.today(),
      actorUserId: this.actorUserId,
      source: 'manual',
      payload: {
        reserve_account_id: input.reserveAccountId,
        amount_cents: input.amountCents,
      },
    })
  }

  /**
   * Rate bumps and cuts as account-level catch-up components, split into the
   * ones a human has marked done and the ones still waiting. Only `accepted`
   * moves the weekly number: an offer the user never acted on must not change
   * it in either direction. `pending` only prices what the number becomes
   * once the to-do is done (`AccountView.pendingWeekly`).
   */
  async driftAdjustments(): Promise<{ accepted: DriftAdjustment[]; pending: DriftAdjustment[] }> {
    const [ledger, transferWeekday] = await Promise.all([this.ledger(), this.transferWeekday()])
    return driftAdjustmentsFrom({
      issued: ledger.issued,
      confirmed: ledger.confirmed,
      ended: ledger.ended,
      transferWeekday,
    })
  }

  /**
   * Per account, the bumps and cuts from before D35 still running (D18), so
   * This week can list each under its account with "Stop this".
   */
  async openCommitmentsByAccount(): Promise<Map<Id, OpenCommitments>> {
    const [accounts, adjustments] = await Promise.all([this.listReserveAccounts(), this.driftAdjustments()])
    return new Map(
      accounts.map((account) => [
        account.id,
        openCommitmentsFor({ reserveAccountId: account.id, accepted: adjustments.accepted }),
      ]),
    )
  }

  /** The confirmed bumps and cuts: the only ones the live figures read. */
  async acceptedDriftAdjustments(): Promise<DriftAdjustment[]> {
    return (await this.driftAdjustments()).accepted
  }

  // ---------------------------------------------------------------- close-out

  /**
   * Rounds on or past their date awaiting "did this get spent?" (PRD §5,
   * capability 4; D53 (7)), each with what has gone out so far and the day
   * it wakes while snoozed (D38). Every caller that asks the question shows
   * only the awake ones (`awakeCloseOuts`); the plan page shows the snoozed
   * ones too, so they can be answered early.
   */
  async closeOutPrompts(): Promise<CloseOutPrompt[]> {
    const [lineItems, packages, snoozes, rounds] = await Promise.all([
      this.listLineItems(),
      this.listPackages(),
      this.closeOutSnoozes(),
      this.roundEvents(),
    ])
    const byId = new Map(packages.map((p) => [p.id, p]))
    return closeOutPrompts({
      lineItems,
      today: this.today(),
      isLive: (item) => byId.get(item.packageId)?.state === 'active',
      snoozes,
      roundEvents: rounds.events,
    })
  }

  /** Every snooze recorded (D38), in the order it was recorded. */
  private async closeOutSnoozes(): Promise<CloseOutSnooze[]> {
    return (await this.ledger()).snoozes
  }

  /**
   * Snooze "did this get spent?" (D38) for one round until a day, or wake it
   * today. Either spouse may: it moves no money and changes no figure, so
   * account scope (which restricts money writes) does not apply. Only a
   * round that is asking can be snoozed; with no round named, the oldest.
   */
  async snoozeCloseOut(
    input: { lineItemId: Id; roundDue?: CivilDate | null } & (
      | { choice: SnoozeChoice; pickedDate?: CivilDate | null }
      | { wake: true }
    ),
  ): Promise<CivilDate> {
    const today = this.today()
    const asking = (await this.closeOutPrompts()).filter((p) => p.lineItemId === input.lineItemId)
    const prompt = input.roundDue ? asking.find((p) => p.dueDate === input.roundDue) : asking[asking.length - 1]
    if (!prompt) throw new EngineError('That one is not waiting on "did this get spent?"')
    let until: CivilDate = today
    if (!('wake' in input)) {
      const resolved = resolveSnoozeUntil({
        choice: input.choice,
        today,
        transferWeekday: await this.transferWeekday(),
        pickedDate: input.pickedDate ?? null,
      })
      if (!resolved.ok) throw new EngineError(resolved.reason)
      until = resolved.until
    }
    await this.db.insert(events).values({
      householdId: this.householdId,
      kind: 'close_out_snoozed',
      occurredAt: today,
      actorUserId: this.actorUserId,
      source: 'manual',
      payload: { line_item_id: input.lineItemId, due_date: prompt.dueDate, until },
    })
    return until
  }

  // ---------------------------------------------------------------- rounds (D53)

  /**
   * Every spend, finish and save back up recorded against a round (D53), in
   * the order recorded, with the ones taken back by an `event_undone` left
   * out -- and the ids of those taken back, for the money and the history.
   */
  async roundEvents(db?: Conn): Promise<{ events: RoundEvent[]; undone: Set<Id> }> {
    const ledger = await this.ledger(db)
    return { events: ledger.roundEvents, undone: new Set(ledger.undone) }
  }

  /**
   * A part's rows and its open rounds, read inside a write so the round the
   * write names is checked against what is there now. The part must be in a
   * live plan.
   */
  private async roundsForWrite(tx: Tx, lineItemId: Id) {
    const [row] = await tx
      .select()
      .from(lineItemsTable)
      .where(and(eq(lineItemsTable.id, lineItemId), eq(lineItemsTable.householdId, this.householdId)))
    if (!row) throw new EngineError('No such line item in this household')
    const [pkg] = await tx.select().from(packagesTable).where(eq(packagesTable.id, row.packageId))
    if (pkg?.state !== 'active') throw new EngineError('Only a plan being saved for has money going out')
    const item = toLineItem(row)
    const { events: recorded } = await this.roundEvents(tx)
    return { row, item, recorded, rounds: roundsOf({ lineItem: item, events: recorded, today: this.today() }) }
  }

  /** An open round of the part by its date, or the oldest open one when none is named. */
  private openRound(rounds: ReturnType<typeof roundsOf>, roundDue: CivilDate | null | undefined) {
    const open = [...rounds.past, ...(rounds.current ? [rounds.current] : [])]
    const round = roundDue ? open.find((r) => r.dueDate === roundDue) : open[0]
    if (!round) {
      throw new EngineError(open.length === 0 ? 'That one is already finished' : 'That round is not open any more')
    }
    return round
  }

  /**
   * Keep a part's stored row where its rounds are (D53 (9)): a repeating
   * part's due date at its oldest open round; a one-off retired once its
   * round is finished, and back to saving when an undo reopens it.
   */
  private async settleRounds(tx: Tx, item: LineItem, from: CivilDate): Promise<void> {
    const { events: recorded } = await this.roundEvents(tx)
    const oldest = oldestOpenRound({ lineItem: item, from, events: recorded, today: this.today() })
    // Each move is recorded beside the round event that caused it (Phase 4),
    // so the log alone says where the part's date went.
    const snapshot: LineItemSnapshot = {
      unitAmountCents: item.unitAmountCents,
      quantity: item.quantity,
      dueDate: item.dueDate,
      reserveAccountId: item.reserveAccountId,
    }
    if (item.recurrence) {
      if (oldest && oldest !== item.dueDate) {
        await tx.update(lineItemsTable).set({ dueDate: oldest, state: 'accruing' }).where(eq(lineItemsTable.id, item.id))
        await this.recordEvent(tx, 'line_item_changed', {
          line_item_id: item.id,
          before: snapshot,
          after: { ...snapshot, dueDate: oldest },
          reason: 'rounds',
        })
      }
      return
    }
    const state = oldest ? 'accruing' : 'retired'
    if (state !== item.state) {
      await tx.update(lineItemsTable).set({ state }).where(eq(lineItemsTable.id, item.id))
      await this.recordEvent(tx, 'line_item_changed', {
        line_item_id: item.id,
        before: snapshot,
        after: snapshot,
        state: { before: item.state, after: state },
        reason: 'rounds',
      })
    }
  }

  /**
   * Record money that went out against a round (D53 (2)): any time, before
   * or after its date, as often as needed. It comes off what the account
   * holds and off what the round still needs; once the spends reach its
   * total the round is finished, and more than that is allowed -- the extra
   * came out of what the account holds for other plans. With no round
   * named, the oldest open one; with no amount, what the round still
   * holds, read here and never a figure a form posted.
   */
  async recordSpend(input: {
    lineItemId: Id
    roundDue?: CivilDate | null
    amountCents?: Cents
    /**
     * The card or line of credit it went on (paid on credit), or absent when
     * it was paid straight from the account. A card's spend then asks for
     * the money to be moved to the bills account and the card paid.
     */
    debtId?: Id
  }): Promise<void> {
    if (input.amountCents !== undefined && (!Number.isInteger(input.amountCents) || input.amountCents <= 0)) {
      throw new EngineError('What went out must be more than zero, in whole cents')
    }
    await this.db.transaction(async (tx) => {
      if (input.debtId !== undefined) {
        const [card] = await tx
          .select({ category: debtsTable.category })
          .from(debtsTable)
          .where(and(eq(debtsTable.id, input.debtId), eq(debtsTable.householdId, this.householdId)))
        if (!card) throw new EngineError('No such card in this household')
        if (card.category !== 'consumer') throw new EngineError('Only a card or line of credit can be paid on')
      }
      const { item, rounds } = await this.roundsForWrite(tx, input.lineItemId)
      const round = this.openRound(rounds, input.roundDue)
      const amountCents = input.amountCents ?? round.needsCents
      if (amountCents <= 0) throw new EngineError('Nothing is held for that one: use Finish')
      await tx.insert(events).values({
        householdId: this.householdId,
        kind: 'spend_recorded',
        occurredAt: this.today(),
        actorUserId: this.actorUserId,
        source: 'manual',
        // The account it came out of, so moving the part later never moves
        // this spend with it (the ledger reads it from here).
        payload: {
          line_item_id: item.id,
          reserve_account_id: item.reserveAccountId,
          round_due: round.dueDate,
          amount_cents: amountCents,
          ...(input.debtId !== undefined ? { debt_id: input.debtId } : {}),
        },
      })
      await this.settleRounds(tx, item, item.dueDate)
    })
  }

  /**
   * Finish a round (D53 (3)): whatever it still held stays in the account,
   * part of the one pile. A one-off is then done; a repeating part goes on
   * with its next round, at once if this one is finished before its date.
   */
  async finishRound(input: { lineItemId: Id; roundDue?: CivilDate | null }): Promise<void> {
    await this.db.transaction(async (tx) => {
      const { item, rounds } = await this.roundsForWrite(tx, input.lineItemId)
      const round = this.openRound(rounds, input.roundDue)
      await tx.insert(events).values({
        householdId: this.householdId,
        kind: 'round_finished',
        occurredAt: this.today(),
        actorUserId: this.actorUserId,
        source: 'manual',
        payload: { line_item_id: item.id, round_due: round.dueDate },
      })
      await this.settleRounds(tx, item, item.dueDate)
    })
  }

  /**
   * "Save back up to $X" (D53 (5)): the round's target goes back to its full
   * total; the spends so far stay spent, and the account saves the money
   * again. Only for a round still ahead of its date -- it undoes an early
   * withdrawal -- and only while spends have lowered it.
   */
  async saveRoundBackUp(input: { lineItemId: Id; roundDue: CivilDate }): Promise<void> {
    await this.db.transaction(async (tx) => {
      const { item, rounds } = await this.roundsForWrite(tx, input.lineItemId)
      const round = this.openRound(rounds, input.roundDue)
      if (round.past) throw new EngineError('Only a round still ahead of its date can be saved back up')
      if (round.countedSpentCents <= 0) throw new EngineError('Nothing spent has lowered that one')
      await tx.insert(events).values({
        householdId: this.householdId,
        kind: 'round_saved_back_up',
        occurredAt: this.today(),
        actorUserId: this.actorUserId,
        source: 'manual',
        payload: { line_item_id: item.id, round_due: round.dueDate },
      })
    })
  }

  /**
   * Take back a spend, a finish or a save back up (D53 (6)) with a
   * correcting event, never an edit: events are append-only. A spend taken
   * back gives the money back to the account (unless a count has seen the
   * account since, which is the truth about what it holds), and a finished
   * round whose spends fall below its total again opens again. Every figure
   * and to-do is worked out again from the events.
   */
  async undoRoundEvent(input: { eventId: Id }): Promise<void> {
    await this.db.transaction(async (tx) => {
      const [row] = await tx
        .select()
        .from(events)
        .where(
          and(
            eq(events.id, input.eventId),
            eq(events.householdId, this.householdId),
            inArray(events.kind, ['spend_recorded', 'round_finished', 'round_saved_back_up']),
          ),
        )
      if (!row) throw new EngineError('There is nothing like that to take back')
      const { undone } = await this.roundEvents(tx)
      if (undone.has(row.id)) throw new EngineError('That was already taken back')
      if (row.kind === 'spend_recorded') {
        // A charge on a card whose money has moved or whose card was paid
        // can no longer be taken back: the money really went.
        const charge = (await this.ledger(tx)).creditCharges.find((c) => c.chargeId === row.id)
        if (charge && (charge.moved !== null || charge.paidOn !== null)) {
          throw new EngineError('Its money has already been moved or paid to the card, so it cannot be taken back')
        }
      }
      const p = row.payload as { line_item_id: Id; round_due: CivilDate }
      const { row: itemRow, item } = await this.roundsForWrite(tx, p.line_item_id)
      if (itemRow.state === 'retired') {
        // A one-off finished by its spends is retired by them; one taken out
        // of the plan by hand stays out.
        const [takenOut] = await tx
          .select({ id: events.id })
          .from(events)
          .where(
            and(
              eq(events.householdId, this.householdId),
              eq(events.kind, 'line_item_retired'),
              sql`${events.payload}->>'line_item_id' = ${item.id}`,
            ),
          )
        if (takenOut) throw new EngineError('That part was taken out of the plan')
      }
      await tx.insert(events).values({
        householdId: this.householdId,
        kind: 'event_undone',
        occurredAt: this.today(),
        actorUserId: this.actorUserId,
        source: 'manual',
        payload: { event_id: row.id, kind: row.kind, line_item_id: item.id, round_due: p.round_due },
      })
      await this.settleRounds(tx, item, minDate(item.dueDate, p.round_due))
    })
  }

  /**
   * A plan's spends, finishes and saves back up, newest first (D53 (6)), each
   * with whether it was taken back, for the history on the plan's page.
   */
  async roundHistory(packageId: Id): Promise<RoundHistoryEntry[]> {
    const [items, ledger] = await Promise.all([this.listLineItems(), this.ledger()])
    const byId = new Map(items.filter((li) => li.packageId === packageId).map((li) => [li.id, li]))
    const settled = new Set(
      ledger.creditCharges.filter((c) => c.moved !== null || c.paidOn !== null).map((c) => c.chargeId),
    )
    return ledger.roundLog
      .flatMap((entry): RoundHistoryEntry[] => {
        const item = byId.get(entry.lineItemId)
        if (!item) return []
        return [
          {
            ...entry,
            label: item.label,
            recurrence: item.recurrence,
            ...(settled.has(entry.eventId) ? { settled: true as const } : {}),
          },
        ]
      })
      .reverse()
  }

  // ---------------------------------------------------------------- instructions

  async issueInstruction(input: {
    type: InstructionType
    amountCents: Cents
    targetId: Id
    targetLabel: string
    note?: string
    endsOn?: CivilDate
    purpose?: InstructionPurpose
    availableOn?: CivilDate
  }): Promise<Id> {
    const instructionId = randomUUID()
    await this.db.insert(events).values({
      householdId: this.householdId,
      kind: 'instruction_issued',
      occurredAt: this.today(),
      actorUserId: this.actorUserId,
      payload: {
        instruction_id: instructionId,
        type: input.type,
        amount_cents: input.amountCents,
        target_id: input.targetId,
        target_label: input.targetLabel,
        note: input.note ?? null,
        ends_on: input.endsOn ?? null,
        purpose: input.purpose ?? null,
        available_on: input.availableOn ?? null,
      },
    })
    return instructionId
  }

  async confirmInstruction(input: {
    instructionId: Id
    actualAmountCents?: Cents
  }): Promise<void> {
    // A move into or out of an account is funding it: an individual account's
    // is its owner's to mark done (canWriteAccount), as on every other path.
    const asked = (await this.listIssuedInstructions()).find((i) => i.instructionId === input.instructionId)
    if (
      asked &&
      (asked.type === 'one_time_move' || asked.type === 'one_time_move_out') &&
      (await this.listReserveAccounts()).some((a) => a.id === asked.targetId)
    ) {
      await this.assertCanWriteAccount(asked.targetId)
    }
    await this.db.transaction(async (tx) => {
      // "Done" is said once: a double tap or a second press later records
      // nothing more, so the same move can never be counted twice. The lock
      // holds a second submission until the first has committed.
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${'instruction_confirmed:' + input.instructionId}))`)
      const [already] = await tx
        .select({ id: events.id })
        .from(events)
        .where(
          and(
            eq(events.householdId, this.householdId),
            eq(events.kind, 'instruction_confirmed'),
            sql`${events.payload}->>'instruction_id' = ${input.instructionId}`,
          ),
        )
        .limit(1)
      if (already) return
      await tx.insert(events).values({
        householdId: this.householdId,
        kind: 'instruction_confirmed',
        occurredAt: this.today(),
        actorUserId: this.actorUserId,
        source: 'manual',
        payload: {
          instruction_id: input.instructionId,
          actual_amount_cents: input.actualAmountCents ?? null,
        },
      })
      // "Done" on a pay-a-debt to-do is the payment itself (D49 (1)): the
      // debt's balance reads it from here, and one that reaches nothing is
      // paid off.
      const [issued] = await tx
        .select({ payload: events.payload })
        .from(events)
        .where(
          and(
            eq(events.householdId, this.householdId),
            eq(events.kind, 'instruction_issued'),
            sql`${events.payload}->>'instruction_id' = ${input.instructionId}`,
            sql`${events.payload}->>'type' = 'debt_payment'`,
          ),
        )
      if (issued) await this.settleDebtIfCleared(tx, (issued.payload as { target_id: Id }).target_id)
    })
  }

  /**
   * End an instruction early (D18). An open ask is withdrawn; a confirmed bump
   * or cut stops today, and the numbers change the moment this is recorded,
   * because changing the transfer back is something the person has already
   * done in the bank. Nothing is edited: the issued and confirmed events stay,
   * and every derivation folds this one in.
   *
   * Only an instruction this household issued can be ended. The lookup goes
   * through the household-bound read, so ending someone else's is not a
   * permission to check but a thing that cannot be said.
   */
  async endInstruction(input: { instructionId: Id }): Promise<void> {
    const [issued, ended] = await Promise.all([
      this.listIssuedInstructions(),
      this.listEndedInstructions(),
    ])
    if (!issued.some((i) => i.instructionId === input.instructionId)) {
      throw new Error('No such instruction in this household.')
    }
    if (ended.some((e) => e.instructionId === input.instructionId)) {
      throw new Error('That instruction has already been ended.')
    }
    await this.db.insert(events).values({
      householdId: this.householdId,
      kind: 'instruction_ended',
      occurredAt: this.today(),
      actorUserId: this.actorUserId,
      source: 'manual',
      payload: { instruction_id: input.instructionId },
    })
  }

  async listEndedInstructions(): Promise<EndedInstruction[]> {
    return (await this.ledger()).ended
  }

  async listIssuedInstructions(): Promise<IssuedInstruction[]> {
    return (await this.ledger()).issued
  }

  /** One confirmation per instruction: the first (the ledger's rule). */
  async listConfirmedInstructions(): Promise<ConfirmedInstruction[]> {
    return (await this.ledger()).confirmed
  }

  async outstandingInstructions(): Promise<OutstandingInstruction[]> {
    const ledger = await this.ledger()
    return outstandingInstructions({
      issued: ledger.issued,
      confirmed: ledger.confirmed,
      ended: ledger.ended,
      today: this.today(),
    })
  }

  // ---------------------------------------------------------------- allocation

  async allocationRules(): Promise<AllocationRule[]> {
    return this.getSetting<AllocationRule[]>('allocation_split', DEFAULT_ALLOCATION_RULES)
  }

  async bufferCents(): Promise<number> {
    return this.getSetting<number>('buffer_amount', DEFAULT_BUFFER_CENTS)
  }

  /** Preview only: shows the split without recording anything (PRD §6). */
  /**
   * What is short right now: reserve accounts behind their plans, and
   * deal-rate balances the minimums will not clear in time. The optional
   * first step of a share-out (PRD §6) covers these before the split.
   */
  async shortfalls(): Promise<Shortfall[]> {
    const [current, debts] = await Promise.all([this.position(), this.debtStatuses()])
    return findShortfalls({ accounts: current.accounts, debts: debts.debts })
  }

  /**
   * The shortfalls a person ticked, by "kind:id", resolved against what is
   * actually short now. A form only ever says WHICH to cover; the amounts
   * come from here, so nothing posted back can inflate a top-up.
   */
  async chosenShortfalls(keys: readonly string[]): Promise<Shortfall[]> {
    if (keys.length === 0) return []
    const wanted = new Set(keys)
    return (await this.shortfalls()).filter((s) => wanted.has(`${s.kind}:${s.targetId}`))
  }

  async previewAllocation(
    floorCents: Cents,
    rules?: AllocationRule[],
    cover?: readonly Shortfall[],
    funMoney?: FunMoneyRelease,
  ): Promise<AllocationPlan> {
    return planAllocation({
      floorCents,
      bufferCents: await this.bufferCents(),
      rules: rules ?? (await this.allocationRules()),
      today: this.today(),
      cover,
      funMoney,
    })
  }

  /**
   * Record an allocation run: one allocation_entered event plus an issued
   * instruction per destination, each independently confirmable (PRD §6).
   *
   * Nothing here moves money or marks anything done. The run is a recommendation
   * until a human confirms each instruction.
   */
  async runAllocation(input: {
    floorCents: Cents
    rules?: AllocationRule[]
    /**
     * When the money being shared out is the extra a check-in found sitting
     * in a reserve account, name it: the run then also asks for that money
     * to be moved out, so the to-do list says where it comes from as well as
     * where it goes.
     */
    sourceAccountId?: Id
    /** Shortfalls to cover first, off the top, before the split. */
    cover?: readonly Shortfall[]
    /** The fun money all at once, or in two halves (the default). */
    funMoney?: FunMoneyRelease
  }): Promise<{ plan: AllocationPlan; instructionIds: Id[] }> {
    const today = this.today()
    const plan = await this.previewAllocation(input.floorCents, input.rules, input.cover, input.funMoney)

    if (plan.netCents <= 0) return { plan, instructionIds: [] }

    const accounts = await this.listReserveAccounts()
    const instructionIds: Id[] = []

    if (input.sourceAccountId) {
      const source = accounts.find((a) => a.id === input.sourceAccountId)
      if (!source) throw new EngineError('No such reserve account in this household')
      instructionIds.push(
        await this.issueInstruction({
          type: 'one_time_move_out',
          amountCents: plan.netCents,
          targetId: source.id,
          targetLabel: source.name,
          note: 'The extra a check-in found here, shared out below.',
        }),
      )
    }

    // The first step: what was short gets covered before anything is split.
    for (const topUp of plan.topUps) {
      instructionIds.push(
        await this.issueInstruction(
          topUp.kind === 'plan'
            ? {
                type: 'one_time_move',
                amountCents: topUp.amountCents,
                targetId: topUp.targetId,
                targetLabel: topUp.label,
                purpose: 'cover' as const,
                note:
                  topUp.amountCents < topUp.shortCents
                    ? `Covers part of the ${formatCents(topUp.shortCents)} it is short by.`
                    : 'Covers what it is short, before the rest is shared out.',
              }
            : {
                type: 'debt_payment',
                amountCents: topUp.amountCents,
                targetId: topUp.targetId,
                targetLabel: topUp.label,
                note:
                  topUp.amountCents < topUp.shortCents
                    ? `Part of the ${formatCents(topUp.shortCents)} its minimums will not clear before the deal ends.`
                    : 'Clears what its minimums will not before the deal ends.',
              },
        ),
      )
    }

    for (const share of plan.shares) {
      if (share.amountCents <= 0) continue

      if (share.destination === 'lifestyle') {
        // In halves so it is not spent all at once (PRD §6), or in one when
        // the person picked that for this share-out.
        for (const release of plan.lifestyleReleases) {
          if (release.amountCents <= 0) continue
          instructionIds.push(
            await this.issueInstruction({
              type: 'one_time_move',
              amountCents: release.amountCents,
              targetId: 'lifestyle',
              targetLabel: share.label,
              purpose: 'share_out',
              availableOn: release.releaseOn,
              note:
                plan.lifestyleReleases.length === 1
                  ? 'All of the fun money, available now.'
                  : release.releaseOn === today
                    ? 'The first half of the fun money, available now.'
                    : 'The second half of the fun money, held back so it is not all spent at once.',
            }),
          )
        }
        continue
      }

      if (share.destination === 'debt') {
        // The debt share is handed to the optimizer, which names actual debts
        // (PRD §6 step 3) rather than leaving "put it at debt" for the user to
        // resolve. If there are no debts, it comes back with nothing and the
        // share is issued unassigned rather than silently dropped.
        const optimised = await this.optimiseLumpSum(share.amountCents, undefined, {
          lessPaid: debtTopUps(plan),
        })

        if (optimised.consideredDebts === 0) {
          instructionIds.push(
            await this.issueInstruction({
              type: 'debt_payment',
              amountCents: share.amountCents,
              targetId: 'debt',
              targetLabel: share.label,
              note: 'No debts recorded yet, so this has nowhere specific to go.',
            }),
          )
          continue
        }

        for (const allocation of optimised.allocations) {
          instructionIds.push(
            await this.issueInstruction({
              type: 'debt_payment',
              amountCents: allocation.amountCents,
              targetId: allocation.debtId,
              targetLabel: allocation.debtName,
              note: allocation.reason,
            }),
          )
        }

        // Anything the optimizer could not place -- every debt cleared, or
        // every debt left on a deal it is on track to clear -- is still the
        // household's money and must not vanish from the plan. The optimizer
        // says which, in its own words.
        if (optimised.unallocatedCents > 0) {
          instructionIds.push(
            await this.issueInstruction({
              type: 'one_time_move',
              amountCents: optimised.unallocatedCents,
              targetId: 'debt',
              targetLabel: share.label,
              purpose: 'left_over',
              note: optimised.why,
            }),
          )
        }
        continue
      }

      // A destination that maps to a real reserve account names that account,
      // so the instruction says where the money actually goes.
      const account = accounts.find((a) => a.name.toLowerCase() === share.label.toLowerCase())

      instructionIds.push(
        await this.issueInstruction({
          type: 'one_time_move',
          amountCents: share.amountCents,
          targetId: account?.id ?? share.destination,
          targetLabel: account?.name ?? share.label,
          purpose: 'share_out',
        }),
      )
    }

    await this.db.insert(events).values({
      householdId: this.householdId,
      kind: 'allocation_entered',
      occurredAt: today,
      actorUserId: this.actorUserId,
      source: 'manual',
      payload: {
        floor_cents: plan.floorCents,
        buffer_cents: plan.bufferCents,
        net_cents: plan.netCents,
        top_ups: plan.topUps.map((t) => ({
          kind: t.kind,
          target_id: t.targetId,
          short_cents: t.shortCents,
          amount_cents: t.amountCents,
        })),
        split_cents: plan.splitCents,
        splits: plan.shares.map((s) => ({
          destination: s.destination,
          percent: s.percent,
          amount_cents: s.amountCents,
        })),
        fun_money_release: input.funMoney ?? 'halves',
        instruction_set: instructionIds,
      },
    })

    return { plan, instructionIds }
  }

  // ---------------------------------------------------------------- spreadsheet import (temporary)

  /**
   * Create what a parsed spreadsheet describes: missing accounts, one plan per
   * expense row committed with its "reserved now" as the opening balance, and
   * the debts with their dated balances. Every row goes through the same
   * paths a person would use by hand -- the intake contract, commit, createDebt
   * -- so nothing the importer makes is a special case. Rows the engine
   * refuses are reported by their sheet line and the rest still land.
   */
  async importSheet(parsed: SheetImport): Promise<{
    accountsCreated: string[]
    plansCreated: string[]
    debtsCreated: string[]
    problems: SheetProblem[]
  }> {
    const problems: SheetProblem[] = [...parsed.problems]
    const accountsCreated: string[] = []
    const plansCreated: string[] = []
    const debtsCreated: string[] = []

    for (const name of parsed.accountsToCreate) {
      const exists = (await this.listReserveAccounts()).some(
        (a) => a.name.toLowerCase() === name.toLowerCase(),
      )
      if (exists) continue
      await this.createReserveAccount({ name, institutionLabel: name })
      accountsCreated.push(name)
    }

    for (const expense of parsed.expenses) {
      const account = (await this.listReserveAccounts()).find(
        (a) => a.name.toLowerCase() === expense.account.toLowerCase(),
      )
      if (!account) {
        problems.push({ row: expense.row, message: `No account called "${expense.account}".` })
        continue
      }
      const created = await this.createPackageFromIntake({
        contract_version: INTAKE_CONTRACT_VERSION,
        package: { name: expense.label, module: 'sheet' },
        line_items: [
          {
            label: expense.label,
            unit_amount: expense.amountCents / 100,
            quantity: 1,
            due_date: expense.dueDate,
            reserve_account: account.id,
            recurrence: expense.recurrence,
          },
        ],
      })
      if (!created.ok) {
        problems.push({
          row: expense.row,
          message: `${expense.label}: ${created.problems.map((p) => p.message).join(' ')}`,
        })
        continue
      }
      await this.commitPackage(created.packageId, { openingCents: expense.openingCents })
      plansCreated.push(expense.label)
    }

    for (const debt of parsed.debts) {
      try {
        await this.createDebt({
          name: debt.name,
          category: debt.category,
          balanceCents: debt.balanceCents,
          aprBasisPoints: debt.aprBasisPoints,
          minPaymentRule: debt.minPaymentRule,
          creditLimitCents: debt.creditLimitCents,
          plannedPaymentCents: debt.plannedPaymentCents,
          ...(debt.balanceAsOf ? { balanceAsOf: debt.balanceAsOf } : {}),
        })
        debtsCreated.push(debt.name)
      } catch (error) {
        problems.push({ row: debt.row, message: `${debt.name}: ${(error as Error).message}` })
      }
    }

    return { accountsCreated, plansCreated, debtsCreated, problems: problems.sort((a, b) => a.row - b.row) }
  }

  // ---------------------------------------------------------------- debts

  /**
   * Every debt, at its balance today (PRD D49 (2)): the last balance a person
   * stated, less the payments marked done since it was recorded.
   */
  async listDebts(): Promise<Debt[]> {
    return this.debtsAsOfNow(this.db)
  }

  private async debtsAsOfNow(db: Conn, extra?: { debtId: Id; payment: DebtPaymentMade }): Promise<Debt[]> {
    const read = async (conn: Conn) =>
      Promise.all([
        conn.select().from(debtsTable).where(eq(debtsTable.householdId, this.householdId)),
        this.ledger(conn),
      ])
    // Inside a write, read what the write sees; otherwise one snapshot.
    const [rows, ledger] = db === this.db ? await this.inSnapshot(read) : await read(db)
    const today = this.today()
    return rows.map((row) => {
      const stated = toDebt(row)
      const payments = [
        ...(ledger.debtPaymentsSinceStated.get(row.id) ?? []),
        ...(extra?.debtId === row.id ? [extra.payment] : []),
      ]
      // What plans put on it (paid on credit): on the card, left out of the payoff.
      const sinceStated = ledger.creditSinceStated.get(row.id) ?? { chargedCents: 0, paidCents: 0 }
      const onCardCents = ledger.creditCharges
        .filter((c) => c.debtId === row.id && c.paidOn === null)
        .reduce((sum, c) => sum + c.amountCents, 0)
      const figures = debtWithCharges({
        likelyCents: likelyDebtBalance({ debt: stated, payments, today }),
        chargedSinceStatedCents: sinceStated.chargedCents,
        paidSinceStatedCents: sinceStated.paidCents,
        onCardCents,
      })
      return {
        ...stated,
        balanceCents: figures.balanceCents,
        ...(figures.onCardFromPlansCents > 0 ? { onCardFromPlansCents: figures.onCardFromPlansCents } : {}),
        statedBalanceCents: stated.balanceCents,
      }
    })
  }

  /**
   * A debt that a payment has just taken to nothing is paid off: the zero is
   * stated on the row, from now, so it is the balance from here on.
   */
  private async settleDebtIfCleared(tx: Tx, debtId: Id): Promise<Cents | null> {
    const debt = (await this.debtsAsOfNow(tx)).find((d) => d.id === debtId)
    if (!debt) return null
    if (debt.state === 'open' && debt.balanceCents === 0) {
      await tx
        .update(debtsTable)
        .set({ balanceCents: 0, balanceAsOf: this.today(), balanceRecordedAt: sql`now()`, state: 'paid_off' })
        .where(eq(debtsTable.id, debtId))
      // The zero is recorded as the balance from here (Phase 4); the history
      // already shows the payment that made it, so it lists this once.
      await this.recordEvent(tx, 'debt_balance_updated', {
        debt_id: debtId,
        balance_cents: 0,
        as_of: this.today(),
        cleared_by_payment: true,
      })
    }
    return debt.balanceCents
  }

  async createDebt(input: {
    name: string
    category: DebtCategory
    balanceCents: Cents
    aprBasisPoints: number
    minPaymentRule: MinPaymentRule
    promoRules?: PromoRule[]
    creditLimitCents?: Cents | null
    /** What the household pays each month when that beats the minimum. */
    plannedPaymentCents?: Cents | null
    /** When the balance was last known to be right. Defaults to today. */
    balanceAsOf?: CivilDate
    /** The day of the month the regular payment goes out (D49 (3)). */
    paymentDay?: number | null
    /** The lender's page for this debt (D60). */
    linkUrl?: string | null
    /** A standing offer to move money onto it (D61). */
    transferOffer?: TransferOffer | null
    /** What it charges once a year: a part of the annual fees plan. */
    annualFee?: AnnualFeeInput | null
  }): Promise<Debt> {
    const linkUrl = debtLinkOrRefuse(input.linkUrl)
    if (input.annualFee && input.category !== 'consumer') throw new EngineError(FEE_ON_A_CARD_ONLY)
    if (input.transferOffer) validateTransferOffer(input.transferOffer, input.aprBasisPoints, input.category)
    validateDebtInputs({
      balanceCents: input.balanceCents,
      aprBasisPoints: input.aprBasisPoints,
      minPaymentRule: input.minPaymentRule,
      plannedPaymentCents: input.plannedPaymentCents,
      paymentDay: input.paymentDay,
    })
    validateDebtRates({
      aprBasisPoints: input.aprBasisPoints,
      promoRules: input.promoRules ?? [],
    })

    const row = await this.db.transaction(async (tx) => {
      const [created] = await tx
        .insert(debtsTable)
        .values({
          householdId: this.householdId,
          name: input.name.trim(),
          category: input.category,
          balanceCents: input.balanceCents,
          balanceAsOf: input.balanceAsOf ?? this.today(),
          aprBasisPoints: input.aprBasisPoints,
          promoRules: input.promoRules ?? [],
          minPaymentRule: input.minPaymentRule,
          creditLimitCents: input.creditLimitCents ?? null,
          plannedPaymentCents: input.plannedPaymentCents ?? null,
          paymentDay: input.paymentDay ?? null,
          linkUrl,
          transferOffer: input.transferOffer ?? null,
          enteredOn: this.today(),
          state: 'open',
        })
        .returning()
      if (!created) throw new EngineError('Could not create the debt')
      const fee = input.annualFee ? (await this.applyAnnualFee(tx, created, input.annualFee)).after : null
      await this.recordEvent(tx, 'debt_added', {
        debt_id: created.id,
        balance_cents: created.balanceCents,
        as_of: created.balanceAsOf,
        terms: {
          name: created.name,
          category: created.category,
          apr_basis_points: created.aprBasisPoints,
          min_payment_rule: created.minPaymentRule,
          promo_rules: created.promoRules,
          credit_limit_cents: created.creditLimitCents ?? null,
          payment_day: created.paymentDay ?? null,
          planned_payment_cents: created.plannedPaymentCents ?? null,
          link_url: created.linkUrl ?? null,
          transfer_offer: created.transferOffer ?? null,
          annual_fee: fee,
        },
      })
      return created
    })
    return toDebt(row)
  }

  /**
   * Correct a debt's terms: the name, kind, rate, minimum-payment rule, promo
   * rules and limit. The balance has its own paths (a payment, or a statement
   * balance), because a balance is a dated fact and these are terms. The
   * change is recorded before and after, so a rate that later looks wrong can
   * be traced to when it was typed.
   */
  async updateDebt(
    debtId: Id,
    patch: Partial<
      Pick<
        Debt,
        | 'name'
        | 'category'
        | 'aprBasisPoints'
        | 'minPaymentRule'
        | 'promoRules'
        | 'creditLimitCents'
        | 'plannedPaymentCents'
        | 'paymentDay'
        | 'linkUrl'
        | 'transferOffer'
      >
    > & {
      /** Its annual fee, null for none. Left out, the fee stays as it is. */
      annualFee?: AnnualFeeInput | null
    },
  ): Promise<void> {
    const today = this.today()
    await this.db.transaction(async (tx) => {
      const [row] = await tx
        .select()
        .from(debtsTable)
        .where(and(eq(debtsTable.id, debtId), eq(debtsTable.householdId, this.householdId)))
      if (!row) throw new EngineError('No such debt in this household')
      const before = toDebt(row)
      const { annualFee, ...terms } = patch
      const after: Debt = {
        ...before,
        ...terms,
        name: (patch.name ?? before.name).trim(),
        promoRules: patch.promoRules ?? before.promoRules,
        creditLimitCents: patch.creditLimitCents === undefined ? before.creditLimitCents : patch.creditLimitCents,
        plannedPaymentCents:
          patch.plannedPaymentCents === undefined ? before.plannedPaymentCents : patch.plannedPaymentCents,
        paymentDay: patch.paymentDay === undefined ? before.paymentDay : patch.paymentDay,
        linkUrl: patch.linkUrl === undefined ? (before.linkUrl ?? null) : debtLinkOrRefuse(patch.linkUrl),
        transferOffer: patch.transferOffer === undefined ? (before.transferOffer ?? null) : patch.transferOffer,
      }
      if (!after.name) throw new EngineError('A debt needs a name')
      if (after.transferOffer) validateTransferOffer(after.transferOffer, after.aprBasisPoints, after.category)

      validateDebtInputs({
        balanceCents: after.balanceCents,
        aprBasisPoints: after.aprBasisPoints,
        minPaymentRule: after.minPaymentRule,
        plannedPaymentCents: after.plannedPaymentCents,
        paymentDay: after.paymentDay,
      })
      validateDebtRates({ aprBasisPoints: after.aprBasisPoints, promoRules: after.promoRules })

      await tx
        .update(debtsTable)
        .set({
          name: after.name,
          category: after.category,
          aprBasisPoints: after.aprBasisPoints,
          minPaymentRule: after.minPaymentRule,
          promoRules: after.promoRules,
          creditLimitCents: after.creditLimitCents ?? null,
          plannedPaymentCents: after.plannedPaymentCents ?? null,
          paymentDay: after.paymentDay ?? null,
          linkUrl: after.linkUrl ?? null,
          transferOffer: after.transferOffer ?? null,
        })
        .where(eq(debtsTable.id, debtId))

      // The fee's part follows the card: its amount and date, its name, and
      // off with the fee when the debt is no longer a card.
      if (annualFee && after.category !== 'consumer') throw new EngineError(FEE_ON_A_CARD_ONLY)
      const standing = (await this.within(tx).annualFees()).get(debtId)
      const wanted: AnnualFeeInput | null =
        after.category !== 'consumer'
          ? null
          : annualFee !== undefined
            ? annualFee
            : standing
              ? { amountCents: standing.amountCents, nextOn: standing.nextOn, accountId: null }
              : null
      const fee = await this.applyAnnualFee(tx, { id: debtId, name: after.name }, wanted)

      await tx.insert(events).values({
        householdId: this.householdId,
        kind: 'debt_updated',
        occurredAt: today,
        actorUserId: this.actorUserId,
        source: 'manual',
        payload: {
          debt_id: debtId,
          before: {
            name: before.name,
            category: before.category,
            apr_basis_points: before.aprBasisPoints,
            min_payment_rule: before.minPaymentRule,
            promo_rules: before.promoRules,
            credit_limit_cents: before.creditLimitCents ?? null,
            payment_day: before.paymentDay ?? null,
            planned_payment_cents: before.plannedPaymentCents ?? null,
            link_url: before.linkUrl ?? null,
            transfer_offer: before.transferOffer ?? null,
            annual_fee: fee.before,
          },
          after: {
            name: after.name,
            category: after.category,
            apr_basis_points: after.aprBasisPoints,
            min_payment_rule: after.minPaymentRule,
            promo_rules: after.promoRules,
            credit_limit_cents: after.creditLimitCents ?? null,
            payment_day: after.paymentDay ?? null,
            planned_payment_cents: after.plannedPaymentCents ?? null,
            link_url: after.linkUrl ?? null,
            transfer_offer: after.transferOffer ?? null,
            annual_fee: fee.after,
          },
        },
      })
    })
  }

  /**
   * Remove a debt that should never have been entered. The row goes; what it
   * said is kept on the event, so the ladder's history still makes sense.
   */
  async removeDebt(debtId: Id): Promise<void> {
    const today = this.today()
    await this.db.transaction(async (tx) => {
      const [row] = await tx
        .select()
        .from(debtsTable)
        .where(and(eq(debtsTable.id, debtId), eq(debtsTable.householdId, this.householdId)))
      if (!row) throw new EngineError('No such debt in this household')
      // Its annual fee goes with it, while the part still says whose it is.
      await this.applyAnnualFee(tx, row, null)

      await tx.insert(events).values({
        householdId: this.householdId,
        kind: 'debt_removed',
        occurredAt: today,
        actorUserId: this.actorUserId,
        source: 'manual',
        payload: {
          debt_id: debtId,
          name: row.name,
          category: row.category,
          balance_cents: row.balanceCents,
          balance_as_of: row.balanceAsOf,
          apr_basis_points: row.aprBasisPoints,
          min_payment_rule: row.minPaymentRule,
          promo_rules: row.promoRules,
          credit_limit_cents: row.creditLimitCents,
        },
      })
      await tx.delete(debtsTable).where(eq(debtsTable.id, debtId))
    })
  }

  /**
   * A confirmed payment (PRD §7). Balances move only through confirmations, so a
   * recommendation the user did not act on never changes a score.
   */
  async confirmDebtPayment(input: { debtId: Id; amountCents: Cents }): Promise<void> {
    const today = this.today()
    await this.db.transaction(async (tx) => {
      const [row] = await tx
        .select({ id: debtsTable.id })
        .from(debtsTable)
        .where(and(eq(debtsTable.id, input.debtId), eq(debtsTable.householdId, this.householdId)))
      if (!row) throw new EngineError('No such debt in this household')

      // The payment is the fact; the balance it leaves is worked out from it
      // (D49 (2)) and noted beside it for the history. It does not say when
      // the balance was last checked: only a statement does (D49 (4)).
      const payment: DebtPaymentMade = { on: today, amountCents: input.amountCents, regular: true }
      const after = (await this.debtsAsOfNow(tx, { debtId: input.debtId, payment })).find((d) => d.id === input.debtId)!
      await tx.insert(events).values({
        householdId: this.householdId,
        kind: 'payment_confirmed',
        occurredAt: today,
        actorUserId: this.actorUserId,
        source: 'manual',
        payload: {
          debt_id: input.debtId,
          amount_cents: input.amountCents,
          balance_after_cents: after.balanceCents,
        },
      })
      await this.settleDebtIfCleared(tx, input.debtId)
    })
  }

  /** A statement balance the user read off, rather than a payment they made. */
  async updateDebtBalance(input: { debtId: Id; balanceCents: Cents }): Promise<void> {
    const today = this.today()
    await this.db.transaction(async (tx) => {
      const [row] = await tx
        .select()
        .from(debtsTable)
        .where(and(eq(debtsTable.id, input.debtId), eq(debtsTable.householdId, this.householdId)))
      if (!row) throw new EngineError('No such debt in this household')

      await tx
        .update(debtsTable)
        .set({
          balanceCents: input.balanceCents,
          balanceAsOf: today,
          balanceRecordedAt: sql`now()`,
          state: input.balanceCents === 0 ? 'paid_off' : 'open',
        })
        .where(eq(debtsTable.id, input.debtId))

      await tx.insert(events).values({
        householdId: this.householdId,
        kind: 'debt_balance_updated',
        occurredAt: today,
        actorUserId: this.actorUserId,
        source: 'manual',
        payload: { debt_id: input.debtId, balance_cents: input.balanceCents, as_of: today },
      })
    })
  }

  async priorityWeight(): Promise<number> {
    return this.getSetting<number>('priority_weights', DEFAULT_PRIORITY_WEIGHT)
  }

  async promoLeadWeeks(): Promise<number> {
    return this.getSetting<number>('promo_lead_weeks', DEFAULT_PROMO_LEAD_WEEKS)
  }

  /**
   * What has happened to one debt, oldest first (D49 (11)): each balance a
   * person stated, each payment marked done (on the form or a to-do), each
   * change to its terms. Read from the event log; nothing is stored for it.
   */
  /**
   * Balances over time: each account's counts and each debt's stated
   * balances, with what is held and what is owed added up
   * (`balanceHistory` in `src/domain/balance-history.ts`). Read from the event
   * log; nothing is stored for it.
   */
  async balanceHistory(): Promise<BalanceHistory> {
    const [ledger, accounts, debts] = await Promise.all([this.ledger(), this.listReserveAccounts(), this.listDebts()])
    return balanceHistory({
      accounts: accounts.map((a) => ({ id: a.id, name: a.name })),
      counts: ledger.countHistory,
      debts: debts.map((d) => ({ id: d.id, name: d.name })),
      debtHistory: ledger.debtHistory,
    })
  }

  /**
   * What is owed over time, three ways (`debtOverTime` in
   * `src/domain/debt-over-time.ts`): every debt, every debt but the mortgage,
   * and consumer debt, each cut to 3, 6 and 12 months and all. Read from the
   * event log; nothing is stored for it.
   */
  async debtOverTime(): Promise<DebtOverTimeLine[]> {
    const [ledger, debts] = await Promise.all([this.ledger(), this.listDebts()])
    return debtOverTime({
      debts: debts.map((d) => ({ id: d.id, category: d.category })),
      steps: ledger.debtBalanceSteps,
      today: this.today(),
    })
  }

  async debtHistory(debtId: Id): Promise<DebtHistoryEntry[]> {
    return (await this.ledger()).debtHistory.get(debtId) ?? []
  }

  /** Each open debt's status, its words' figures and its to-dos (PRD D49 (4)-(6)). */
  async debtStatuses(): Promise<DebtStatuses> {
    const [debts, promoLeadWeeks, open] = await Promise.all([
      this.listDebts(),
      this.promoLeadWeeks(),
      this.outstandingInstructions(),
    ])
    // A "Pay $X toward" still open is money on its way (D56 (2)).
    return debtStatuses({ debts, today: this.today(), promoLeadWeeks, onItsWay: onItsWayOf(open).debts })
  }

  /** The payoff order, with the running trade-off at each rung (PRD §7). */
  async debtLadder(weightOverride?: number): Promise<LadderRung[]> {
    const [debts, weight, promoLeadWeeks] = await Promise.all([
      this.listDebts(),
      weightOverride !== undefined ? Promise.resolve(weightOverride) : this.priorityWeight(),
      this.promoLeadWeeks(),
    ])
    return snowballLadder(scoreDebts({ debts, today: this.today(), weight, promoLeadWeeks }))
  }

  /** Where a specific amount should go (PRD §7). */
  async optimiseLumpSum(
    amountCents: Cents,
    weightOverride?: number,
    options: {
      /**
       * Payments already decided before this one, by debt id: the share-out's
       * "cover what is short" step. The optimizer sees the debts as they will
       * be after those (PRD §6, order of operations), so a cliff that step
       * covered is a deal again here and attracts nothing more.
       */
      lessPaid?: Readonly<Record<Id, Cents>>
    } = {},
  ): Promise<OptimizerResult> {
    const [debts, weight, promoLeadWeeks] = await Promise.all([
      this.listDebts(),
      weightOverride !== undefined ? Promise.resolve(weightOverride) : this.priorityWeight(),
      this.promoLeadWeeks(),
    ])
    const lessPaid = options.lessPaid ?? {}
    return optimiseLumpSum({
      debts,
      lessPaid,
      amountCents,
      today: this.today(),
      weight,
      promoLeadWeeks,
    })
  }

  /**
   * Debts whose deal ends inside the promo lead window with the payments set
   * up now not clearing it (PRD §8): exactly the debts the one status calls
   * Short (D49 (5)), read from it, so the push and every screen agree. A deal
   * the payments already clear is never shouted about.
   */
  async promoWarnings(): Promise<
    { debt: Debt; untilDate: CivilDate; onDealCents: Cents; monthlyToClearCents: Cents }[]
  > {
    const { debts } = await this.debtStatuses()
    return debts.flatMap((view) =>
      view.status === 'short' && view.miss
        ? [
            {
              debt: view.debt,
              untilDate: view.miss.untilDate,
              onDealCents: view.miss.onDealCents,
              monthlyToClearCents: view.miss.clearPerMonthCents,
            },
          ]
        : [],
    )
  }

  // ---------------------------------------------------------------- equity (PRD §15)

  async listAssets(): Promise<Asset[]> {
    const rows = await this.db
      .select()
      .from(assetsTable)
      .where(eq(assetsTable.householdId, this.householdId))
    return rows.map(toAsset)
  }

  async createAsset(input: {
    name: string
    kind: AssetKind
    valueCents: Cents
    /** Absent: the usual figure for the kind, which the form shows first. */
    sellingCostBasisPoints?: number
    valueAsOf?: CivilDate
    /** A vehicle's stated miles per gallon (D67); absent or null is not stated. */
    cityMpg?: number | null
    highwayMpg?: number | null
  }): Promise<Asset> {
    const name = input.name.trim()
    if (!name) throw new EngineError('A home or vehicle needs a name')
    const sellingCostBasisPoints =
      input.sellingCostBasisPoints ?? DEFAULT_SELLING_COST_BASIS_POINTS[input.kind]
    const cityMpg = input.cityMpg ?? null
    const highwayMpg = input.highwayMpg ?? null
    validateAssetInputs({ valueCents: input.valueCents, sellingCostBasisPoints, kind: input.kind, cityMpg, highwayMpg })

    return this.db.transaction(async (tx) => {
      const [row] = await tx
        .insert(assetsTable)
        .values({
          householdId: this.householdId,
          name,
          kind: input.kind,
          valueCents: input.valueCents,
          valueAsOf: input.valueAsOf ?? this.today(),
          sellingCostBasisPoints,
          state: 'owned',
          cityMpg,
          highwayMpg,
        })
        .returning()
      if (!row) throw new EngineError('Could not add it')
      const asset = toAsset(row)
      await tx.insert(events).values({
        householdId: this.householdId,
        kind: 'asset_added',
        occurredAt: this.today(),
        actorUserId: this.actorUserId,
        source: 'manual',
        payload: { asset_id: asset.id, ...assetEventShape(asset) },
      })
      return asset
    })
  }

  /**
   * Correct or revalue a home or vehicle. A new value is a fresh reading, so
   * it takes today as the date it was checked; a rename does not.
   */
  async updateAsset(
    assetId: Id,
    patch: Partial<{
      name: string
      kind: AssetKind
      valueCents: Cents
      sellingCostBasisPoints: number
      state: AssetState
      cityMpg: number | null
      highwayMpg: number | null
    }>,
  ): Promise<void> {
    const today = this.today()
    await this.db.transaction(async (tx) => {
      const [row] = await tx
        .select()
        .from(assetsTable)
        .where(and(eq(assetsTable.id, assetId), eq(assetsTable.householdId, this.householdId)))
      if (!row) throw new EngineError('No such home or vehicle in this household')
      const before = toAsset(row)
      const revalued = patch.valueCents !== undefined && patch.valueCents !== before.valueCents
      const merged: Asset = {
        ...before,
        ...patch,
        name: (patch.name ?? before.name).trim(),
        valueAsOf: revalued ? today : before.valueAsOf,
      }
      // Only a vehicle has miles per gallon: one changed to a home drops it (the event keeps it).
      const after: Asset = merged.kind === 'vehicle' ? merged : { ...merged, cityMpg: null, highwayMpg: null }
      if (!after.name) throw new EngineError('A home or vehicle needs a name')
      const driving = await this.tripsDriving(tx, assetId)
      if (after.kind !== 'vehicle' && driving.length > 0) {
        throw new EngineError(`${before.name} is the car on ${driving.map((t) => t.name).join(' and ')}, so it stays a vehicle.`)
      }
      validateAssetInputs(after)

      await tx
        .update(assetsTable)
        .set({
          name: after.name,
          kind: after.kind,
          valueCents: after.valueCents,
          valueAsOf: after.valueAsOf,
          sellingCostBasisPoints: after.sellingCostBasisPoints,
          state: after.state,
          cityMpg: after.cityMpg,
          highwayMpg: after.highwayMpg,
        })
        .where(eq(assetsTable.id, assetId))

      await tx.insert(events).values({
        householdId: this.householdId,
        kind: 'asset_changed',
        occurredAt: today,
        actorUserId: this.actorUserId,
        source: 'manual',
        payload: { asset_id: assetId, before: assetEventShape(before), after: assetEventShape(after) },
      })

      // A better figure on the vehicle reprices every open trip that drives it (D67).
      if (after.cityMpg !== before.cityMpg || after.highwayMpg !== before.highwayMpg) {
        for (const trip of driving) {
          if (trip.packageId || trip.retiredAt) continue
          await this.refreshFetchedLinesIn(tx, trip)
        }
      }
    })
  }

  /**
   * Remove one entered by mistake. Its debts stay, unlinked; the event keeps
   * what it said. A trip that drove it keeps the miles per gallon it was
   * priced at, as a figure on the trip (D67), so no fuel figure moves.
   */
  async removeAsset(assetId: Id): Promise<void> {
    await this.db.transaction(async (tx) => {
      const [row] = await tx
        .select()
        .from(assetsTable)
        .where(and(eq(assetsTable.id, assetId), eq(assetsTable.householdId, this.householdId)))
      if (!row) throw new EngineError('No such home or vehicle in this household')
      const vehicle = toAsset(row)
      for (const trip of await this.tripsDriving(tx, assetId)) {
        const economy = tripFuelEconomy(trip.car, vehicle)
        const car: TripCar | null =
          trip.car && economy.state === 'known' ? { source: 'typed', mpg: economy.mpg, seats: trip.car.seats } : null
        const after: Trip = { ...trip, car }
        await tx.update(tripsTable).set(tripCarColumns(car)).where(eq(tripsTable.id, trip.id))
        await this.recordTripChange(tx, { trip_id: trip.id, before: tripEventShape(trip), after: tripEventShape(after) })
        if (!trip.packageId && !trip.retiredAt) await this.rebuildVariants(tx, after)
      }
      await tx.insert(events).values({
        householdId: this.householdId,
        kind: 'asset_removed',
        occurredAt: this.today(),
        actorUserId: this.actorUserId,
        source: 'manual',
        payload: { asset_id: assetId, ...assetEventShape(toAsset(row)) },
      })
      await tx.delete(assetsTable).where(eq(assetsTable.id, assetId))
    })
  }

  /**
   * Say which home or vehicle a debt is secured on, or none. Both must be this
   * household's: the foreign key alone would accept another household's asset.
   */
  async linkDebtToAsset(debtId: Id, assetId: Id | null): Promise<void> {
    await this.db.transaction(async (tx) => {
      const [debt] = await tx
        .select()
        .from(debtsTable)
        .where(and(eq(debtsTable.id, debtId), eq(debtsTable.householdId, this.householdId)))
      if (!debt) throw new EngineError('No such debt in this household')
      if (assetId !== null) {
        const [asset] = await tx
          .select({ id: assetsTable.id })
          .from(assetsTable)
          .where(and(eq(assetsTable.id, assetId), eq(assetsTable.householdId, this.householdId)))
        if (!asset) throw new EngineError('No such home or vehicle in this household')
      }
      if ((debt.assetId ?? null) === assetId) return

      await tx.update(debtsTable).set({ assetId }).where(eq(debtsTable.id, debtId))
      await tx.insert(events).values({
        householdId: this.householdId,
        kind: 'debt_updated',
        occurredAt: this.today(),
        actorUserId: this.actorUserId,
        source: 'manual',
        payload: { debt_id: debtId, before: { asset_id: debt.assetId ?? null }, after: { asset_id: assetId } },
      })
    })
  }

  /** The weekly average, as the scheduled fetch last stored it. */
  async marketMortgageRate(): Promise<MarketRate | null> {
    return this.getSetting<MarketRate | null>('market_mortgage_rate', null)
  }

  /** Written only by the scheduled fetch (PRD D14). */
  async recordMarketMortgageRate(rate: MarketRate): Promise<void> {
    await this.putSetting('market_mortgage_rate', rate)
  }

  async typedMortgageRate(): Promise<number | null> {
    const stored = await this.getSetting<{ rateBasisPoints: number | null } | null>('mortgage_rate_override', null)
    return stored?.rateBasisPoints ?? null
  }

  /** A lender's quote, say. Null goes back to the weekly average. */
  async setTypedMortgageRate(rateBasisPoints: number | null): Promise<void> {
    if (rateBasisPoints !== null && (!Number.isInteger(rateBasisPoints) || rateBasisPoints <= 0 || rateBasisPoints > 2500)) {
      throw new EngineError('A mortgage rate must be more than 0% and at most 25%.')
    }
    // The value column holds a fact, never SQL null: clearing is a row saying "none".
    await this.putSetting('mortgage_rate_override', { rateBasisPoints })
  }

  async homeBuyingAssumptions(): Promise<HomeBuyingAssumptions> {
    const stored = await this.getSetting<Partial<HomeBuyingAssumptions> | null>('home_buying', null)
    return { ...DEFAULT_HOME_BUYING, ...(stored ?? {}) }
  }

  async setHomeBuyingAssumptions(assumptions: HomeBuyingAssumptions): Promise<void> {
    validateHomeBuying(assumptions)
    await this.putSetting('home_buying', assumptions)
  }

  /**
   * Everything the "What could we buy?" screen shows, from the derivation
   * module. Pass a price to also get what that house would cost a month.
   */
  async nextHome(priceCents?: Cents | null): Promise<{
    today: CivilDate
    assets: Asset[]
    debts: Debt[]
    position: EquityPosition
    rate: RateInUse | null
    assumptions: HomeBuyingAssumptions
    /** What the open mortgages come to, for when no housing payment is stated. */
    mortgagePaymentsCents: Cents
    /** The payment being matched: the stated one, else the mortgages'. */
    targetPaymentCents: Cents
    mostHouse: HomeCost | null
    atPrice: HomeCost | null
  }> {
    const today = this.today()
    const [assets, debts, market, typed, assumptions] = await Promise.all([
      this.listAssets(),
      this.listDebts(),
      this.marketMortgageRate(),
      this.typedMortgageRate(),
      this.homeBuyingAssumptions(),
    ])
    const position = equityPosition(assets, debts)
    const rate = rateInUse({ typedBasisPoints: typed, market, today })
    const fromMortgages = mortgagePaymentsCents(debts, today)
    const target = assumptions.currentHousingPaymentCents ?? fromMortgages
    const common = { equityCents: position.countedCents, assumptions }
    return {
      today,
      assets,
      debts,
      position,
      rate,
      assumptions,
      mortgagePaymentsCents: fromMortgages,
      targetPaymentCents: target,
      mostHouse:
        rate && target > 0
          ? mostHouseForPayment({ ...common, targetMonthlyCents: target, rateBasisPoints: rate.rateBasisPoints })
          : null,
      atPrice:
        rate && priceCents != null && priceCents > 0
          ? homeCost({ ...common, priceCents, rateBasisPoints: rate.rateBasisPoints })
          : null,
    }
  }

  // ---------------------------------------------------------------- trips (PRD §16)

  async listTrips(): Promise<Trip[]> {
    const rows = await this.db
      .select()
      .from(tripsTable)
      .where(eq(tripsTable.householdId, this.householdId))
    const travelers = await this.travelersOf(this.db, rows.map((r) => r.id))
    return rows.map((r) => toTrip(r, travelers.get(r.id) ?? [])).sort((a, b) => a.startDate.localeCompare(b.startDate) || a.name.localeCompare(b.name))
  }

  /** The household's usual figures: the defaults, with whatever it has changed laid over them. */
  async referencePrices(): Promise<ReferencePrice[]> {
    const stored = await this.getSetting<ReferencePrice[] | null>('trip_reference_prices', null)
    return mergeReferencePrices(DEFAULT_REFERENCE_PRICES, stored)
  }

  async setReferencePrices(prices: readonly ReferencePrice[]): Promise<void> {
    validateReferencePrices(prices)
    await this.putSetting('trip_reference_prices', prices)
  }

  async homeLocation(): Promise<HomeLocation | null> {
    return this.getSetting<HomeLocation | null>('home_location', null)
  }

  async setHomeLocation(home: HomeLocation): Promise<void> {
    validateHomeLocation(home)
    await this.putSetting('home_location', home)
  }

  async maxDriveMinutes(): Promise<number> {
    return this.getSetting<number>('trip_max_drive_minutes', DEFAULT_MAX_DRIVE_MINUTES)
  }

  async gasPrice(): Promise<GasPrice | null> {
    return this.getSetting<GasPrice | null>('gas_price', null)
  }

  /** The drive from this trip's home, if it has been looked up. */
  async driveEstimate(trip: Pick<Trip, 'home' | 'destination'>): Promise<DriveEstimate | null> {
    if (!homeIsLocated(trip.home)) return null
    return this.getSetting<DriveEstimate | null>(driveSettingKey(trip.home, trip.destination), null)
  }

  /**
   * A trip, every way of doing it, and what each comes to. The figures are
   * the derivation module's; the rows are facts.
   */
  async tripView(tripId: Id): Promise<TripView | null> {
    const [trip] = (await this.listTrips()).filter((t) => t.id === tripId)
    if (!trip) return null
    const [variants, referencePrices, buffer, drive, gas, maxDriveMinutes, vehicles] = await Promise.all([
      this.variantsWithLines(tripId),
      this.referencePrices(),
      this.bufferCents(),
      this.driveEstimate(trip),
      this.gasPrice(),
      this.maxDriveMinutes(),
      this.listAssets(),
    ])
    const car = trip.car
    const vehicle = car?.source === 'vehicle' ? (vehicles.find((v) => v.id === car.vehicleId) ?? null) : null
    const percent = contingencyBasisPoints(referencePrices)
    return {
      trip,
      variants: variants.map((v) => ({
        ...v,
        price: variantPrice(v.lines, percent),
        firstMoneyDue: headlineDueDate(v.lines, buffer, trip.startDate),
      })),
      referencePrices,
      bufferCents: buffer,
      drive,
      gasPrice: gas,
      maxDriveMinutes,
      vehicle,
      fuelEconomy: tripFuelEconomy(trip.car, vehicle),
      carOptions: tripCarOptions(trip.car, vehicles),
    }
  }

  /** The Vehicles page: each car with its loan and its trips, read in one moment by the caller. */
  async vehicles(openedFor: { loanId?: Id; tripId?: Id } = {}): Promise<VehiclesView> {
    const [assets, debts, trips] = await Promise.all([this.listAssets(), this.listDebts(), this.listTrips()])
    return vehiclesView({ assets, debts, trips, today: this.today(), openedFor })
  }

  /** Pick a trip's car from the vehicle's side (D67), or take it off (null). The trip keeps the seats it had. */
  async setTripVehicle(tripId: Id, vehicleId: Id | null): Promise<void> {
    const trip = (await this.listTrips()).find((t) => t.id === tripId)
    if (!trip) throw new EngineError('No such trip in this household')
    await this.updateTrip(tripId, { car: tripCarPickedFor(trip, vehicleId) })
  }

  /** The car picker on a new trip (D67): no car, or one of the vehicles the household owns. */
  async newTripCarOptions(): Promise<TripCarOption[]> {
    return tripCarOptions(null, await this.listAssets())
  }

  async createTrip(input: {
    name: string
    destination?: TripDestination
    startDate: CivilDate
    endDate: CivilDate
    /** Who is going (D73): each one of our people by id, or a name (one of our people by that name, or someone new). */
    travelers: readonly TripPersonPick[]
    /** Which car, picked on the form (D67). A new trip drives a vehicle or none. */
    car: TripCarChoice
    /** Days laid out by Explore's "Plan this" (D55 (7)); absent, the usual cut. */
    layout?: readonly LaidOutDay[] | null
  }): Promise<Trip> {
    const name = input.name.trim()
    const car = tripCarFromChoice(input.car, null)
    const today = this.today()
    const home = await this.homeLocation()
    return this.db.transaction(async (tx) => {
      const travelers = await this.travelersFor(tx, input.travelers)
      validateTripInputs({ ...input, name, travelers, car })
      if (car?.source === 'vehicle') await this.vehicleFor(tx, car.vehicleId)
      // The trip's people are trip_people (D73); the old travelers column is left empty.
      const [row] = await tx
        .insert(tripsTable)
        .values({
          householdId: this.householdId,
          name,
          destination: input.destination ?? 'wdw',
          startDate: input.startDate,
          endDate: input.endDate,
          home,
          ...tripCarColumns(car),
          createdAt: today,
        })
        .returning()
      if (!row) throw new EngineError('Could not start the trip')
      await this.writeTripPeople(tx, row.id, travelers)
      const trip = toTrip(row, travelers)
      await this.recordTripChange(tx, { trip_id: trip.id, before: null, after: tripEventShape(trip) })
      // The days and the first to-dos come with the trip (D22).
      await this.applyDayCut(tx, trip, false)
      if (input.layout) {
        for (const day of await this.daysOf(tx, trip.id)) {
          const laid = input.layout.find((l) => l.date === day.date)
          if (!laid || (laid.park === day.park && laid.notes === day.plan.notes)) continue
          const after: TripDay = { ...day, park: laid.park, plan: { ...day.plan, notes: laid.notes } }
          validateDayInputs(after)
          await tx.update(tripDaysTable).set({ park: after.park, plan: after.plan }).where(eq(tripDaysTable.id, day.id))
        }
      }
      await this.refreshTimeline(tx, trip)
      return trip
    })
  }

  /**
   * Change the trip's facts. Who is going and for how long decide every
   * part's quantity, so each way of doing it is rebuilt, keeping what a
   * person typed.
   */
  async updateTrip(
    tripId: Id,
    patch: Partial<{ name: string; startDate: CivilDate; endDate: CivilDate; travelers: readonly TripPersonPick[]; car: TripCarChoice; home: HomeLocation | null }>,
  ): Promise<void> {
    await this.db.transaction(async (tx) => this.changeTrip(tx, tripId, patch, false))
  }

  /** The change itself, inside the caller's transaction. Only locking a trip in may move the dates of one already locked. */
  private async changeTrip(tx: Conn, tripId: Id, patch: Parameters<Engine['updateTrip']>[1], lockingIn: boolean): Promise<void> {
    const before = await this.tripForWrite(tx, tripId)
    const { car: carChoice, travelers: picks, ...rest } = patch
    const after: Trip = {
      ...before,
      ...rest,
      car: carChoice ? tripCarFromChoice(carChoice, before.car) : before.car,
      name: (patch.name ?? before.name).trim(),
      travelers: picks ? await this.travelersFor(tx, picks) : before.travelers,
    }
    validateTripInputs(after)
    if (!lockingIn && (after.startDate !== before.startDate || after.endDate !== before.endDate)) assertDatesOpen(before)
    if (after.car?.source === 'vehicle') await this.vehicleFor(tx, after.car.vehicleId)
    if (after.home) validateHomeLocation(after.home)
    await tx
      .update(tripsTable)
      .set({
        name: after.name,
        startDate: after.startDate,
        endDate: after.endDate,
        ...tripCarColumns(after.car),
        home: after.home,
      })
      .where(eq(tripsTable.id, tripId))
    if (picks) await this.writeTripPeople(tx, tripId, after.travelers)
    await this.recordTripChange(tx, { trip_id: tripId, before: tripEventShape(before), after: tripEventShape(after) })
    await this.rebuildVariants(tx, after)
    if (after.startDate !== before.startDate || after.endDate !== before.endDate) {
      await this.applyDayCut(tx, after, true)
      // Only a lock-in re-reads the ends: an ordinary change of dates keeps every remaining day as it was.
      for (const { day, park } of lockingIn ? movedEnds(before, after, await this.daysOf(tx, tripId)) : []) {
        await tx.update(tripDaysTable).set({ park }).where(eq(tripDaysTable.id, day.id))
        await this.recordTripChange(tx, { trip_id: tripId, day_id: day.id, before: dayEventShape(day), after: dayEventShape({ ...day, park }) })
      }
      await this.followLightningLanes(tx, after)
      await this.followLaidOutParkDays(tx, after)
      await this.refreshTimeline(tx, after)
    }
  }

  /**
   * "This is what we're doing": the first and last day and the hotel for
   * each night, said once and held. Said again on a locked trip it changes
   * them. A trip already in Plans can be locked in, but its money is worked
   * out for its dates, so those stay.
   */
  async lockInTrip(tripId: Id, input: { startDate: CivilDate; endDate: CivilDate; stays: readonly TripStayInput[] }): Promise<void> {
    const today = this.today()
    await this.db.transaction(async (tx) => {
      const trip = await this.tripForPlanning(tx, tripId)
      const dates = { startDate: input.startDate, endDate: input.endDate }
      const stays = checkStays(dates, input.stays)
      if (dates.startDate !== trip.startDate || dates.endDate !== trip.endDate) {
        if (trip.packageId) throw new EngineError('This trip is in Plans, and its money is worked out for its dates, so the first and last day stay as they are. The hotels can still be changed.')
        await this.changeTrip(tx, tripId, dates, true)
      }
      const shape = (rows: readonly TripStayInput[]) => rows.map((s) => ({ name: s.name, check_in: s.checkIn, check_out: s.checkOut }))
      const before = shape(await this.staysOf(tx, tripId))
      if (trip.lockedOn && JSON.stringify(before) === JSON.stringify(shape(stays))) return
      await tx.delete(tripStaysTable).where(eq(tripStaysTable.tripId, tripId))
      if (stays.length > 0) await tx.insert(tripStaysTable).values(stays.map((s) => ({ tripId, ...s })))
      const lockedOn = trip.lockedOn ?? today
      await tx.update(tripsTable).set({ lockedOn }).where(eq(tripsTable.id, tripId))
      await this.recordTripChange(tx, { trip_id: tripId, before: { locked_on: trip.lockedOn, stays: before }, after: { locked_on: lockedOn, stays: shape(stays) } })
      await this.refreshTimeline(tx, await this.tripInHousehold(tx, tripId), 'known')
    })
  }

  /** "Open it up again": the dates can move once more. The hotels are kept, and count again when it is next locked in. */
  async unlockTrip(tripId: Id): Promise<void> {
    await this.db.transaction(async (tx) => {
      const trip = await this.tripForPlanning(tx, tripId)
      if (!trip.lockedOn) return
      await tx.update(tripsTable).set({ lockedOn: null }).where(eq(tripsTable.id, tripId))
      await this.recordTripChange(tx, { trip_id: tripId, before: { locked_on: trip.lockedOn }, after: { locked_on: null } })
      await this.refreshTimeline(tx, await this.tripInHousehold(tx, tripId), 'known')
    })
  }

  /** The hotels said for a trip, in date order, locked in or not: what the lock-in page starts from. */
  async tripStays(tripId: Id): Promise<TripStay[]> {
    await this.tripInHousehold(this.db, tripId)
    return this.staysOf(this.db, tripId)
  }

  private async staysOf(tx: Conn, tripId: Id): Promise<TripStay[]> {
    const [rows, catalogue] = await Promise.all([
      tx.select().from(tripStaysTable).where(eq(tripStaysTable.tripId, tripId)).orderBy(tripStaysTable.checkIn),
      this.resortCatalogue(),
    ])
    return rows.map((r) => ({ id: r.id, tripId: r.tripId, name: r.name, checkIn: r.checkIn, checkOut: r.checkOut, brand: resolveResort('typed', r.name, catalogue)?.brand ?? null }))
  }

  /** How many days the family wants in a Disney park; null takes the answer back. */
  async setParkDaysWanted(tripId: Id, wanted: number | null): Promise<void> {
    await this.db.transaction(async (tx) => {
      const trip = await this.tripForPlanning(tx, tripId)
      const days = (await this.daysOf(tx, tripId)).length
      if (wanted !== null && (!Number.isInteger(wanted) || wanted < 0 || wanted > days)) throw new EngineError(`Park days is a whole number from 0 to ${days}, the days in the trip.`)
      if (wanted === trip.parkDaysWanted) return
      await tx.update(tripsTable).set({ parkDaysWanted: wanted }).where(eq(tripsTable.id, tripId))
      await this.recordTripChange(tx, { trip_id: tripId, before: { park_days_wanted: trip.parkDaysWanted }, after: { park_days_wanted: wanted } })
    })
  }

  /**
   * "Use this week" (D22): the same trip, the same length, a different
   * week. The days move with it -- a park picked for the third day is still
   * the third day -- and so does a reservation nobody has confirmed yet. One
   * with a confirmation number is a real booking on a real date and stays
   * where it is, which the screen then points out.
   */
  async shiftTrip(tripId: Id, newStartDate: CivilDate): Promise<void> {
    await this.db.transaction(async (tx) => {
      const before = await this.tripForWrite(tx, tripId)
      const offset = compareDates(newStartDate, before.startDate)
      if (offset === 0) return
      assertDatesOpen(before)
      const after: Trip = { ...before, startDate: newStartDate, endDate: addDays(before.endDate, offset) }
      validateTripInputs(after)
      // Move the rows first, then the trip, so the cut finds them in place.
      // The days go out and come back with their ids, because moving them
      // one at a time would land on a date another still holds.
      const days = await this.daysOf(tx, tripId)
      await tx.delete(tripDaysTable).where(eq(tripDaysTable.tripId, tripId))
      if (days.length > 0) {
        await tx
          .insert(tripDaysTable)
          .values(days.map((d) => ({ id: d.id, tripId, date: addDays(d.date, offset), park: d.park, plan: d.plan, sort: d.sort })))
      }
      for (const r of await this.reservationsOf(tx, tripId)) {
        if (r.confirmation) continue
        await tx.update(tripReservationsTable).set({ date: addDays(r.date, offset) }).where(eq(tripReservationsTable.id, r.id))
      }
      await tx.update(tripsTable).set({ startDate: after.startDate, endDate: after.endDate }).where(eq(tripsTable.id, tripId))
      await this.recordTripChange(tx, { trip_id: tripId, before: tripEventShape(before), after: tripEventShape(after) })
      await this.rebuildVariants(tx, after)
      await this.applyDayCut(tx, after, true)
      await this.followLightningLanes(tx, after)
      await this.refreshTimeline(tx, after)
    })
  }

  /** Put a trip away without sending it. Its rows stay for the record. */
  async retireTrip(tripId: Id): Promise<void> {
    const today = this.today()
    await this.db.transaction(async (tx) => {
      const trip = await this.tripInHousehold(tx, tripId)
      if (trip.retiredAt) return
      await tx.update(tripsTable).set({ retiredAt: today }).where(eq(tripsTable.id, tripId))
      await this.recordTripChange(tx, { trip_id: tripId, before: { retired_at: null }, after: { retired_at: today } })
    })
  }

  /** A way of doing the trip, with every part it needs, priced from the usual figures. */
  async addVariant(tripId: Id, input: { name: string; choices: VariantChoices }): Promise<TripVariant> {
    const name = input.name.trim()
    if (!name) throw new EngineError('Give this way of doing it a name, like "Drive and stay at Pop".')
    const today = this.today()
    return this.db.transaction(async (tx) => {
      const trip = await this.tripForWrite(tx, tripId)
      const choices = withLaidOutParkDays(input.choices, trip, laidOutParkDays(await this.daysOf(tx, tripId)))
      validateChoices(choices, trip)
      const [row] = await tx
        .insert(tripVariantsTable)
        .values({ tripId, name, choices, createdAt: today })
        .returning()
      if (!row) throw new EngineError('Could not add it')
      const variant = toVariant(row)
      const lines = await this.buildLines(tx, trip, variant, [])
      await this.replaceLines(tx, variant.id, lines)
      await this.recordTripChange(tx, { trip_id: tripId, variant_id: variant.id, before: null, after: variantEventShape(variant) })
      await this.refreshTimeline(tx, trip)
      return variant
    })
  }

  async updateVariant(tripId: Id, variantId: Id, patch: Partial<{ name: string; choices: VariantChoices }>): Promise<void> {
    await this.db.transaction(async (tx) => {
      const trip = await this.tripForWrite(tx, tripId)
      const before = await this.variantInTrip(tx, tripId, variantId)
      const asked: TripVariant = { ...before, ...patch, name: (patch.name ?? before.name).trim() }
      const after: TripVariant = { ...asked, choices: withLaidOutParkDays(asked.choices, trip, laidOutParkDays(await this.daysOf(tx, tripId))) }
      if (!after.name) throw new EngineError('Give this way of doing it a name.')
      validateChoices(after.choices, trip)
      await tx.update(tripVariantsTable).set({ name: after.name, choices: after.choices }).where(eq(tripVariantsTable.id, variantId))
      await this.recordTripChange(tx, { trip_id: tripId, variant_id: variantId, before: variantEventShape(before), after: variantEventShape(after) })
      if (patch.choices) {
        const existing = await this.linesOf(tx, variantId)
        await this.replaceLines(tx, variantId, await this.buildLines(tx, trip, after, existing))
        await this.refreshTimeline(tx, trip)
      }
    })
  }

  async removeVariant(tripId: Id, variantId: Id): Promise<void> {
    await this.db.transaction(async (tx) => {
      await this.tripForWrite(tx, tripId)
      const variant = await this.variantInTrip(tx, tripId, variantId)
      await this.recordTripChange(tx, { trip_id: tripId, variant_id: variantId, before: variantEventShape(variant), after: null })
      await tx.delete(tripVariantsTable).where(eq(tripVariantsTable.id, variantId))
      await this.refreshTimeline(tx, await this.tripInHousehold(tx, tripId))
    })
  }

  /** A person's own figure for a part. From here on it is typed, dated today, and no fetch touches it. */
  async updateTripLine(
    tripId: Id,
    lineId: Id,
    patch: Partial<{ label: string; quantity: number; unitAmountCents: Cents; dueDate: CivilDate; reserveAccountId: Id | null; note: string | null }>,
  ): Promise<void> {
    const today = this.today()
    await this.db.transaction(async (tx) => {
      await this.tripForWrite(tx, tripId)
      const before = await this.lineInTrip(tx, tripId, lineId)
      const figureChanged =
        (patch.unitAmountCents !== undefined && patch.unitAmountCents !== before.unitAmountCents) ||
        (patch.quantity !== undefined && patch.quantity !== before.quantity)
      // A deal's note says what it applies to, which its cap depends on, so the note is not the person's to edit there.
      const keepNote = patch.note === undefined || before.category === 'promotion'
      const after: TripLine = {
        ...before,
        ...patch,
        label: (patch.label ?? before.label).trim(),
        note: keepNote ? before.note : patch.note?.trim() || null,
        source: figureChanged ? 'typed' : before.source,
        asOf: figureChanged ? today : before.asOf,
        // A count the person changed is theirs from now on (D69, proposed).
        quantityTyped: before.quantityTyped || (patch.quantity !== undefined && patch.quantity !== before.quantity),
      }
      validateLineInputs(after)
      if (after.reserveAccountId) await this.accountInHousehold(after.reserveAccountId)
      await tx
        .update(tripLinesTable)
        .set({
          label: after.label,
          quantity: after.quantity,
          unitAmountCents: after.unitAmountCents,
          dueDate: after.dueDate,
          reserveAccountId: after.reserveAccountId,
          source: after.source,
          asOf: after.asOf,
          note: after.note,
          quantityTyped: after.quantityTyped,
        })
        .where(eq(tripLinesTable.id, lineId))
      await this.recordTripChange(tx, {
        trip_id: tripId,
        variant_id: before.variantId,
        line_id: lineId,
        before: lineEventShape(before),
        after: lineEventShape(after),
      })
    })
  }

  /** A part the defaults did not think of. Kept through rebuilds. */
  async addTripLine(
    tripId: Id,
    variantId: Id,
    input: { category: TripLineCategory; label: string; quantity: number; unitAmountCents: Cents; dueDate: CivilDate; reserveAccountId?: Id | null; note?: string | null },
  ): Promise<TripLine> {
    const today = this.today()
    return this.db.transaction(async (tx) => {
      await this.tripForWrite(tx, tripId)
      await this.variantInTrip(tx, tripId, variantId)
      const line = { ...input, label: input.label.trim(), note: input.note?.trim() || null }
      validateLineInputs(line)
      if (line.reserveAccountId) await this.accountInHousehold(line.reserveAccountId)
      const existing = await this.linesOf(tx, variantId)
      const sort = Math.max(ADDED_LINE_SORT - 1, ...existing.map((l) => l.sort)) + 1
      const [row] = await tx
        .insert(tripLinesTable)
        .values({
          variantId,
          category: line.category,
          label: line.label,
          quantity: line.quantity,
          unitAmountCents: line.unitAmountCents,
          dueDate: line.dueDate,
          reserveAccountId: line.reserveAccountId ?? null,
          source: 'typed',
          asOf: today,
          note: line.note,
          sort,
          quantityTyped: true,
        })
        .returning()
      if (!row) throw new EngineError('Could not add the part')
      const added = toTripLine(row)
      await this.recordTripChange(tx, { trip_id: tripId, variant_id: variantId, line_id: added.id, before: null, after: lineEventShape(added) })
      return added
    })
  }

  async removeTripLine(tripId: Id, lineId: Id): Promise<void> {
    await this.db.transaction(async (tx) => {
      await this.tripForWrite(tx, tripId)
      const line = await this.lineInTrip(tx, tripId, lineId)
      await this.recordTripChange(tx, { trip_id: tripId, variant_id: line.variantId, line_id: lineId, before: lineEventShape(line), after: null })
      await tx.delete(tripLinesTable).where(eq(tripLinesTable.id, lineId))
    })
  }

  /**
   * Keep a looked-up drive for this trip's home, and refresh every fuel figure
   * that came from a fetch. A typed fuel figure is left alone (D20).
   */
  async recordDriveEstimate(tripId: Id, drive: DriveEstimate): Promise<void> {
    validateDriveEstimate(drive)
    const trip = (await this.listTrips()).find((t) => t.id === tripId)
    if (!trip) throw new EngineError('No such trip in this household')
    if (!trip.home) throw new EngineError('The trip needs a home to drive from. Set it under Trips.')
    if (!homeIsLocated(trip.home)) throw new EngineError('Home has not been found on the map yet, so the drive cannot be measured. Save the address again under Trips.')
    await this.putSetting(driveSettingKey(trip.home, trip.destination), drive)
    await this.refreshFetchedLines(tripId)
  }

  /** Keep this week's gas price and refresh every fetched fuel figure on every open trip. */
  async recordGasPrice(gas: GasPrice): Promise<void> {
    validateGasPrice(gas)
    await this.putSetting('gas_price', gas)
    for (const trip of await this.listTrips()) {
      if (trip.sentOn || trip.retiredAt) continue
      await this.refreshFetchedLines(trip.id)
    }
  }

  /**
   * Add to Plans (PRD §16): the one-way handoff. The way of doing it becomes a
   * package through the intake contract, exactly as the manual builder's
   * would, and the trip records which one went and when. From here on the
   * plan is the truth; the trip's figures are read-only.
   */
  async sendVariantToPlans(
    tripId: Id,
    variantId: Id,
    options: { defaultAccountId: Id },
  ): Promise<CreatePackageResult> {
    const today = this.today()
    const trip = (await this.listTrips()).find((t) => t.id === tripId)
    if (!trip) throw new EngineError('No such trip in this household')
    if (trip.packageId) throw new EngineError('This trip is a plan already.')
    const variant = (await this.variantsWithLines(tripId)).find((v) => v.id === variantId)
    if (!variant) throw new EngineError('No such way of doing it on this trip')
    await this.accountInHousehold(options.defaultAccountId)

    const intake = toIntake({
      trip,
      variant,
      lines: variant.lines,
      referencePrices: await this.referencePrices(),
      defaultAccountId: options.defaultAccountId,
      today,
    })
    // Account scope is checked inside intake (canWriteAccount for the actor),
    // so a part pointed at a spouse's account is refused with a message, not sent.
    const created = await this.createPackageFromIntake(intake)
    if (!created.ok) return created

    await this.db.transaction(async (tx) => {
      await tx
        .update(tripsTable)
        .set({ chosenVariantId: variantId, packageId: created.packageId, sentOn: today })
        .where(and(eq(tripsTable.id, tripId), eq(tripsTable.householdId, this.householdId)))
      await tx.insert(events).values({
        householdId: this.householdId,
        kind: 'trip_sent',
        occurredAt: today,
        actorUserId: this.actorUserId,
        source: 'manual',
        payload: { trip_id: tripId, variant_id: variantId, package_id: created.packageId },
      })
      // The to-dos follow the way that went to Plans.
      await this.refreshTimeline(tx, await this.tripInHousehold(tx, tripId))
    })
    return created
  }

  // ---------------------------------------------------------------- planning a trip (PRD §16 D22-D24)

  /**
   * The planning sections of the trip screen: the days, what is booked, the
   * to-dos, how the candidate weeks compare. Every figure is the derivation
   * module's; the rows are facts. A trip made before days existed gets its
   * rows here, once.
   */
  async tripPlanView(tripId: Id): Promise<TripPlanView | null> {
    const trip = (await this.listTrips()).find((t) => t.id === tripId)
    if (!trip) return null
    const days = await this.listTripDays(tripId)
    if (!trip.retiredAt) await this.askToSettleParks(trip)
    const [variants, reservations, tasks, referencePrices, drive, gas, maxDriveMinutes, vehicle, blackoutDates] = await Promise.all([
      this.variantsWithLines(tripId),
      this.listReservations(tripId),
      this.listTasks(tripId),
      this.referencePrices(),
      this.driveEstimate(trip),
      this.gasPrice(),
      this.maxDriveMinutes(),
      this.vehicleOfTrip(this.db, trip),
      this.blackoutDates(),
    ])
    const variant = planningVariant(trip, variants)
    const today = this.today()
    const [horizonMonths, weekWeights, daysOff, schoolYearDays, pendingDvcPull] = await Promise.all([this.horizonMonths(), this.weekWeights(), this.schoolDaysOff(), this.schoolYearDays(), this.pendingDvcPull()])
    // One read of the crowd levels covers the ±3 weeks and the whole horizon the best-weeks list looks across.
    const from = addDays(trip.startDate, -7 * 3)
    const to = addDays(trip.endDate, 7 * 3)
    const horizonEnd = addDays(addMonths(today, horizonMonths), compareDates(trip.endDate, trip.startDate) + 7)
    const busyness = await this.busynessSources({ from: compareDates(today, from) < 0 ? today : from, to: compareDates(horizonEnd, to) > 0 ? horizonEnd : to }, trip.destination)
    const crowdLevels = [...(busyness.crowdLevels ?? [])]
    const listingDates = listingWindow(trip)
    const dvcListings = listingsForTrip(await this.dvcListings(listingDates.from, listingDates.to), trip)
    const lodgingFor =
      variant && variant.choices.lodging !== 'rental'
        ? await this.wayLodgingFor(trip, { from: compareDates(today, from) < 0 ? today : from, to: compareDates(horizonEnd, to) > 0 ? horizonEnd : to })
        : null
    const pricing = { trip, variant, lines: variant?.lines ?? [], referencePrices, drive, gasPrice: gas, maxDriveMinutes, vehicle, lodgingFor, today }
    // One read of the weather, so a day's card and the park plan can never disagree about it.
    const weather = await this.parkWeather({ from: trip.startDate, to: trip.endDate }, trip.destination)
    const parkDayPlan = planParkDays(await this.parkDayFacts(trip, days, busyness, weather))
    return {
      trip,
      variant,
      days,
      dayViews: dayPlan(trip, days, reservations, crowdLevels, busyness, weather),
      reservations,
      money: reservationMoney(reservations),
      tasks,
      weeks: weekComparison({ ...pricing, days, crowdLevels, busyness, blackoutDates }),
      crowdLevels,
      blackoutDates,
      bestWeeks: bestWeeks({ ...pricing, days, crowdLevels, busyness, daysOff, schoolYearDays, blackoutDates, horizonMonths, weights: weekWeights }),
      horizonMonths,
      weekWeights,
      dvcListings,
      pendingDvcPull,
      parkDayPlan,
      stays: bookedStays(trip, await this.staysOf(this.db, tripId)),
    }
  }

  /** The top ten dates for a trip (D25): the facts gathered here, the choosing in the derivation module. */
  async bestWeeks(tripId: Id): Promise<BestWeeks> {
    const view = await this.tripPlanView(tripId)
    if (!view) throw new EngineError('No such trip in this household')
    return view.bestWeeks
  }

  /**
   * "Use these dates" (D25): a window of the trip's own length moves the
   * whole trip, days and unconfirmed reservations with it; a long weekend
   * of another length sets the first and last day, and the days are cut
   * afresh.
   */
  async useDates(tripId: Id, dates: { startDate: CivilDate; endDate: CivilDate }): Promise<void> {
    const trip = await this.tripInHousehold(this.db, tripId)
    if (compareDates(dates.endDate, dates.startDate) === compareDates(trip.endDate, trip.startDate)) {
      await this.shiftTrip(tripId, dates.startDate)
      return
    }
    await this.updateTrip(tripId, { startDate: dates.startDate, endDate: dates.endDate })
  }

  /** The trip's day rows, in date order. A trip from before they existed gets them now; nothing else changes. */
  async listTripDays(tripId: Id): Promise<TripDay[]> {
    return this.db.transaction(async (tx) => {
      const trip = await this.tripInHousehold(tx, tripId)
      const existing = await this.daysOf(tx, tripId)
      const cut = cutDays(trip, existing)
      if (cut.add.length === 0 && cut.remove.length === 0 && cut.keep.every((k) => k.day.sort === k.sort)) return existing
      await this.applyDayCut(tx, trip, false)
      return this.daysOf(tx, tripId)
    })
  }

  async updateTripDay(tripId: Id, dayId: Id, patch: TripDayPatch): Promise<void> {
    await this.updateTripDays(tripId, [{ dayId, patch }])
  }

  /** Several days changed as one: all of them, or none. */
  private async updateTripDays(tripId: Id, changes: readonly { dayId: Id; patch: TripDayPatch }[]): Promise<void> {
    // Asked only when a park is added: taking one off a day is always allowed.
    const has = changes.some((c) => (c.patch.plan?.alsoParks?.length ?? 0) > 0) ? await this.tripHopper(tripId) : null
    await this.db.transaction(async (tx) => {
      for (const { dayId, patch } of changes) await this.changeTripDay(tx, tripId, dayId, patch, (patch.plan?.alsoParks?.length ?? 0) > 0 ? has : null)
    })
  }

  private async changeTripDay(tx: Conn, tripId: Id, dayId: Id, patch: TripDayPatch, hopper: TripHopper | null): Promise<void> {
    await this.tripForPlanning(tx, tripId)
    const before = await this.dayInTrip(tx, tripId, dayId)
    const after: TripDay = {
      ...before,
      park: patch.park ?? before.park,
      plan: {
        notes: (patch.plan?.notes ?? before.plan.notes).trim(),
        ropeDrop: patch.plan?.ropeDrop ?? before.plan.ropeDrop,
        parkChosen: patch.plan?.parkChosen ?? before.plan.parkChosen,
        ...((patch.plan?.locked ?? before.plan.locked) ? { locked: true } : {}),
        // The plan's own rest day stands until the day is changed or handed back to the plan.
        // A day handed back to the plan, or made something but a Disney park, goes on nowhere after it.
        ...hopsAfter(before, patch),
        ...((patch.plan?.restPlanned ?? (before.plan.restPlanned && patch.park === undefined && patch.plan?.parkChosen === undefined)) ? { restPlanned: true } : {}),
      },
    }
    validateDayInputs(after)
    if (before.plan.locked && after.plan.locked && (dayParks(after).join() !== dayParks(before).join() || !after.plan.parkChosen)) throw new EngineError(`${weekdayName(before.date)} ${shortDate(before.date)} is locked in. Unlock it first, under "What are you doing each day?"`)
    if (hopper) checkHops(after, hopper)
    // Going to a second park says the trip has Park Hopper, when nobody had said.
    if (hopper?.who === 'nobody') await this.sayParkHopper(tx, tripId, true)
    if (dayParks(after).join() !== dayParks(before).join()) {
      // A Lightning Lane holds its park on the day, each of them when there are several.
      const lost = lanedParks(before.date, await this.reservationsOf(tx, tripId)).filter((p) => !dayParks(after).includes(p))
      const lock = lost.find((p) => dayParks(before).includes(p))
      if (lock) {
        throw new EngineError(`A Lightning Lane is booked at ${PARK_LABELS[lock]} on ${shortDate(before.date)}. Change or remove that reservation first.`)
      }
    }
    await tx.update(tripDaysTable).set({ park: after.park, plan: after.plan }).where(eq(tripDaysTable.id, dayId))
    await this.recordTripChange(tx, { trip_id: tripId, day_id: dayId, before: dayEventShape(before), after: dayEventShape(after) })
    const trip = await this.tripInHousehold(tx, tripId)
    await this.followLaidOutParkDays(tx, trip)
    await this.refreshTimeline(tx, trip, 'known')
  }

  /** A tap on the parks page: this park and nothing else, this one before or after what the day has, or this one off the day. `then` takes a park and the hop after it together. */
  async pickDayPark(tripId: Id, dayId: Id, park: TripPark, how: ParkPick, then: TripPark | null = null): Promise<void> {
    const day = await this.dayInTrip(this.db, tripId, dayId)
    await this.updateTripDay(tripId, dayId, then ? dayWithBoth(day, park, then) : dayWithPick(day, park, how))
  }

  /** "Yes, move it": a park off the day it was picked for and onto another. A day left with no other park is open again. */
  async moveDayPark(tripId: Id, park: TripPark, fromDayId: Id, toDayId: Id): Promise<void> {
    const from = await this.dayInTrip(this.db, tripId, fromDayId)
    if (!dayParks(from).includes(park)) throw new EngineError(`${PARK_LABELS[park]} is not on ${shortDate(from.date)} any more. Have another look.`)
    const to = await this.dayInTrip(this.db, tripId, toDayId)
    await this.updateTripDays(tripId, [
      { dayId: fromDayId, patch: dayParks(from).length > 1 ? dayWithPick(from, park, 'drop') : { park: 'rest', plan: { parkChosen: false } } },
      { dayId: toDayId, patch: dayWithPick(to, park, 'only') },
    ])
  }

  /** The lock on a day: held as it is until somebody unlocks it. Locking a day the plan set makes it the person's own pick. */
  async lockTripDay(tripId: Id, dayId: Id, locked: boolean): Promise<void> {
    const day = await this.dayInTrip(this.db, tripId, dayId)
    if (locked && needsPark(day)) throw new EngineError('Pick something for that day before locking it in.')
    await this.updateTripDay(tripId, dayId, { plan: locked ? { locked, parkChosen: true, alsoParks: dayParks(day).slice(1) } : { locked } })
  }

  /** Undo on a day: back to unselected, as if nobody had picked it. Refused while it is locked in or a Lightning Lane holds it. */
  async clearTripDay(tripId: Id, dayId: Id): Promise<void> {
    const [trip, day] = await Promise.all([this.tripInHousehold(this.db, tripId), this.dayInTrip(this.db, tripId, dayId)])
    await this.updateTripDay(tripId, dayId, { park: defaultPark(trip, day.date), plan: { parkChosen: false, restPlanned: false, alsoParks: [] } })
  }

  /** "Yes, swap them": two picked days trade the parks they have. Refused when either is not what the page showed. */
  async swapDayParks(tripId: Id, days: readonly [{ dayId: Id; now: readonly string[] }, { dayId: Id; now: readonly string[] }]): Promise<void> {
    const [a, b] = await Promise.all([this.dayInTrip(this.db, tripId, days[0].dayId), this.dayInTrip(this.db, tripId, days[1].dayId)])
    if (dayParks(a).join() !== days[0].now.join() || dayParks(b).join() !== days[1].now.join()) throw new EngineError('One of those days has changed since. Have another look.')
    const taking = (day: TripDay): TripDayPatch => ({ park: day.park, plan: { parkChosen: true, alsoParks: dayParks(day).slice(1) } })
    await this.updateTripDays(tripId, [{ dayId: a.id, patch: taking(b) }, { dayId: b.id, patch: taking(a) }])
  }

  /** Whether this trip has Park Hopper: priced on the trip, or what the household usually buys for the people going. */
  async tripHopper(tripId: Id): Promise<TripHopper> {
    const trip = await this.tripInHousehold(this.db, tripId)
    const [people, addOns, variants] = await Promise.all([this.people(), this.tripAddOns(), this.variantsWithLines(tripId)])
    return tripHopper({ said: trip.parkHopper, travelers: trip.travelers, people, addOns, lines: planningVariant(trip, variants)?.lines ?? [] })
  }

  /** "Do you have Park Hopper?" for this trip. A day already holding two parks is left as it is, and the page says so. */
  async setTripParkHopper(tripId: Id, has: boolean): Promise<void> {
    await this.db.transaction(async (tx) => this.sayParkHopper(tx, tripId, has))
  }

  private async sayParkHopper(tx: Conn, tripId: Id, has: boolean): Promise<void> {
    const trip = await this.tripForPlanning(tx, tripId)
    if (trip.parkHopper === has) return
    await tx.update(tripsTable).set({ parkHopper: has }).where(eq(tripsTable.id, tripId))
    await this.recordTripChange(tx, { trip_id: tripId, before: { park_hopper: trip.parkHopper }, after: { park_hopper: has } })
  }

  /**
   * Which park, which day (D32): the facts for the trip's dates gathered
   * here -- how busy per park, the weather, the park hours -- and the
   * choosing in the derivation module. Nothing is stored.
   */
  async parkDayPlan(tripId: Id): Promise<ParkDayPlan> {
    const trip = await this.tripInHousehold(this.db, tripId)
    const days = await this.listTripDays(tripId)
    const range = { from: trip.startDate, to: trip.endDate }
    const [busyness, weather] = await Promise.all([this.busynessSources(range, trip.destination), this.parkWeather(range, trip.destination)])
    return planParkDays(await this.parkDayFacts(trip, days, busyness, weather))
  }

  private async parkDayFacts(trip: Trip, days: readonly TripDay[], busyness: BusynessSources, weather: readonly ParkWeather[]): Promise<ParkDayPlanInput> {
    const range = { from: trip.startDate, to: trip.endDate }
    const [hours, hourly, priorities, reservations, stays, shape] = await Promise.all([
      this.parkHours(range, trip.destination),
      this.hourlyWeather(range, trip.destination),
      this.parkPriorities(trip.id),
      this.reservationsOf(this.db, trip.id),
      this.staysOf(this.db, trip.id),
      this.tripShape(),
    ])
    return { days, busyness, weather, hourly, hours, today: this.today(), priorities, reservations, stays: bookedStays(trip, stays), parkDays: parkDaysAsked(trip, shape) }
  }

  /**
   * The "settle your parks" page. Only reads, so it can run inside
   * `reading`; a trip from before its days were kept shows none until its
   * own page has been opened. Null when no such trip.
   */
  async parkSettleView(tripId: Id): Promise<ParkSettleView | null> {
    const trip = (await this.listTrips()).find((t) => t.id === tripId)
    if (!trip) return null
    const range = { from: trip.startDate, to: trip.endDate }
    const [days, variants, busyness, weather] = await Promise.all([
      this.daysOf(this.db, tripId),
      this.variantsWithLines(tripId),
      this.busynessSources(range, trip.destination),
      this.parkWeather(range, trip.destination),
    ])
    const facts = await this.parkDayFacts(trip, days, busyness, weather)
    const { today, priorities = await this.parkPriorities(tripId), reservations = [], stays = [] } = facts
    const window = lightningLaneWindow(trip, planningVariant(trip, variants)?.choices ?? null, days, stays)
    const hopper = await this.tripHopper(tripId)
    const comparison = compareParkDays(facts)
    const plan = planParkDays(facts)
    return {
      trip,
      comparison,
      plan,
      advice: parkAdvice(facts, plan, comparison, hopper),
      priorities,
      reservations: [...reservations],
      window,
      status: settleStatus({ days, reservations, priorities, window, today }),
      gaps: [...hopsWithoutHopper(days, hopper), ...planGaps(facts)],
      alarm: dataAlarm(facts, goesToUniversal(days, stays, reservations)),
      stays: [...stays],
      parkDays: facts.parkDays ?? null,
      universal: goesToUniversal(days, stays, reservations),
      lightningLanes: await this.lightningLaneFigures(),
    }
  }

  /**
   * The dining page: each day still to come with its parks' restaurants, how
   * hard they are to book and when a table tends to come back, read again
   * from SupaPark's newest answers kept raw. Only reads. Null when no such
   * trip.
   */
  async diningView(tripId: Id): Promise<DiningView | null> {
    const trip = (await this.listTrips()).find((t) => t.id === tripId)
    if (!trip) return null
    const [days, variants, reservations, stays, kept] = await Promise.all([
      this.daysOf(this.db, tripId),
      this.variantsWithLines(tripId),
      this.reservationsOf(this.db, tripId),
      this.staysOf(this.db, tripId),
      this.keptDining(),
    ])
    return {
      trip,
      days: diningDays({
        trip,
        choices: planningVariant(trip, variants)?.choices ?? null,
        days,
        stays: bookedStays(trip, stays),
        reservations,
        tables: kept.tables,
        undecided: needsPark,
        today: this.today(),
      }),
      readOn: kept.readOn,
      problems: kept.problems,
    }
  }

  /** SupaPark's newest kept answer for each address, for the domain's parsers to read. */
  private async keptSupaPark(urls: readonly string[]) {
    const p = sourcePullsTable
    const rows = await this.db
      .selectDistinctOn([p.url], { url: p.url, body: p.body, pulledOn: p.pulledOn })
      .from(p)
      .where(and(eq(p.source, DINING_SOURCE), inArray(p.url, [...urls])))
      .orderBy(p.url, desc(p.pulledOn), desc(p.createdAt))
    const problems = new Set<string>()
    const read = <T>(wanted: readonly string[], parse: (json: unknown) => Parsed<T>): T[] =>
      wanted.flatMap((url) => {
        const row = rows.find((r) => r.url === url)
        if (!row) return []
        // A file that is not JSON goes to its parser as text.
        let json: unknown = row.body
        try {
          json = JSON.parse(row.body)
        } catch (error) {
          if (!(error instanceof SyntaxError)) throw error
        }
        const got = parse(json)
        if (got.reason) problems.add(got.reason)
        return got.rows
      })
    // The oldest of them: a page never says a figure is newer than it is.
    return { read, problems, readOn: rows.map((r) => r.pulledOn).sort()[0] ?? null }
  }

  private async keptDining(): Promise<{ tables: DiningTable[]; readOn: CivilDate | null; problems: string[] }> {
    const urls = supaParkDiningUrls()
    const { read, problems, readOn } = await this.keptSupaPark([...urls.hardest, ...urls.openings])
    const tables = diningTables(read(urls.hardest, parseHardestTables), read(urls.openings, parseTableOpenings))
    return { tables, readOn, problems: [...problems] }
  }

  /** Lightning Lane prices and sellout times. Only reads. */
  private async lightningLaneFigures(): Promise<LightningLaneFigures> {
    const urls = supaParkLaneUrls()
    const { read, problems, readOn } = await this.keptSupaPark(Object.values(urls).flat())
    const figures = {
      sellouts: read(urls.sellouts, parseWeekSellouts),
      singles: read(urls.singles, parseSinglePassPrices),
      multi: read(urls.multi, parseMultiPassHistory),
      onDates: [...read(urls.multiOnDates, parseMultiPassOnSale), ...read(urls.singleOnDates, parseSinglePassDates)],
    }
    return { ...figures, readOn, problems: [...problems] }
  }

  /** Whether a Disney World trip, not put away, is still to come or on now. */
  private async disneyTripComing(): Promise<boolean> {
    const [coming] = await this.db
      .select({ id: tripsTable.id })
      .from(tripsTable)
      .where(and(isNull(tripsTable.retiredAt), eq(tripsTable.destination, 'wdw'), gte(tripsTable.endDate, this.today())))
      .limit(1)
    return coming !== undefined
  }

  /** Ask SupaPark for each address not read since a day, a second apart, and keep the answers raw. The first refusal stops it. */
  private async askSupaPark(urls: readonly string[], since: CivilDate, options: { fetchImpl?: typeof fetch; pauseMs?: number }): Promise<{ asked: number; problem: string | null }> {
    const fresh = await this.db
      .selectDistinct({ url: sourcePullsTable.url })
      .from(sourcePullsTable)
      .where(and(eq(sourcePullsTable.source, DINING_SOURCE), inArray(sourcePullsTable.url, [...urls]), gte(sourcePullsTable.pulledOn, since)))
    const fetchImpl = politely(this.keepingRaw(options.fetchImpl ?? fetch), options.pauseMs ?? 1000)
    let asked = 0
    for (const url of urls.filter((u) => !fresh.some((f) => f.url === u))) {
      try {
        await fetchSupaPark(url, fetchImpl)
        asked++
      } catch (error) {
        return { asked, problem: error instanceof Error ? error.message : String(error) }
      }
    }
    return { asked, problem: null }
  }

  /**
   * Ask SupaPark for its dining figures and keep the answers raw. Unless told
   * to, it asks nothing while no trip is coming up or the last read is
   * recent: the figures cover a month or two, and every answer is kept.
   */
  async refreshDining(options: { fetchImpl?: typeof fetch; pauseMs?: number; now?: boolean } = {}): Promise<{ asked: number; problem: string | null }> {
    const today = this.today()
    if (!options.now && !(await this.disneyTripComing())) return { asked: 0, problem: null }
    const urls = supaParkDiningUrls()
    return this.askSupaPark([...urls.hardest, ...urls.openings], options.now ? today : addDays(today, 1 - DINING_READ_EVERY_DAYS), options)
  }

  /** Ask SupaPark for Lightning Lane prices and sellout times, once a day while a Disney World trip is coming up. */
  async refreshLightningLanes(options: { fetchImpl?: typeof fetch; pauseMs?: number } = {}): Promise<{ asked: number; problem: string | null }> {
    if (!(await this.disneyTripComing())) return { asked: 0, problem: null }
    return this.askSupaPark(Object.values(supaParkLaneUrls()).flat(), this.today(), options)
  }

  /** How much each park matters on this trip; one nobody has said is one they would like. */
  async parkPriorities(tripId: Id): Promise<ParkPriorities> {
    await this.tripInHousehold(this.db, tripId)
    return parkPrioritiesFrom(await this.db.select().from(tripParkPrioritiesTable).where(eq(tripParkPrioritiesTable.tripId, tripId)))
  }

  async setParkPriorities(tripId: Id, priorities: ParkPriorities): Promise<void> {
    validateParkPriorities(priorities)
    await this.db.transaction(async (tx) => {
      await this.tripForPlanning(tx, tripId)
      const rows = await tx.select().from(tripParkPrioritiesTable).where(eq(tripParkPrioritiesTable.tripId, tripId))
      const before = parkPrioritiesFrom(rows)
      const changed = [...THEME_PARKS.filter(isThemePark), ...UNIVERSAL_PARKS].filter((p) => before[p] !== priorities[p])
      if (changed.length === 0) return
      for (const park of changed) {
        await tx
          .insert(tripParkPrioritiesTable)
          .values({ tripId, park, priority: priorities[park] })
          .onConflictDoUpdate({ target: [tripParkPrioritiesTable.tripId, tripParkPrioritiesTable.park], set: { priority: priorities[park] } })
      }
      await this.recordTripChange(tx, { trip_id: tripId, before: { park_priorities: before }, after: { park_priorities: priorities } })
    })
  }

  /**
   * "Use this plan": the proposal is derived again here and each day it
   * changes is written through updateTripDay, one trip_changed event per
   * day, with parkChosen left false so a later plan may move it. When the
   * caller says what it showed and the fresh proposal differs, nothing is
   * written: the person looks again. Returns the days changed.
   */
  async applyParkDayPlan(tripId: Id, shown?: readonly Pick<ParkDayAssignment, 'dayId' | 'park'>[]): Promise<number> {
    await this.tripForPlanning(this.db, tripId)
    const plan = await this.parkDayPlan(tripId)
    if (shown && !sameParkDayPlan(shown, plan.assignments)) {
      throw new EngineError('The plan changed since this page was drawn. Have another look before using it.')
    }
    const changes = parkDayPlanDiff(await this.listTripDays(tripId), plan.assignments)
    for (const c of changes) await this.updateTripDay(tripId, c.dayId, { park: c.to, plan: { parkChosen: false, restPlanned: c.to === 'rest' } })
    return changes.length + (await this.db.transaction(async (tx) => this.followLightningLanes(tx, await this.tripInHousehold(tx, tripId))))
  }

  async listReservations(tripId: Id): Promise<TripReservation[]> {
    await this.tripInHousehold(this.db, tripId)
    return this.reservationsOf(this.db, tripId)
  }

  async addReservation(tripId: Id, input: Omit<TripReservation, 'id' | 'tripId'>): Promise<TripReservation> {
    const hopper = input.kind === 'lightning_lane' ? await this.tripHopper(tripId) : null
    return this.db.transaction(async (tx) => {
      await this.tripForPlanning(tx, tripId)
      const r = tidyReservation(input)
      validateReservationInputs(r)
      if (r.lineId) await this.lineInTrip(tx, tripId, r.lineId)
      const [row] = await tx.insert(tripReservationsTable).values({ tripId, ...r }).returning()
      if (!row) throw new EngineError('Could not add the reservation')
      const added = toReservation(row)
      await this.recordTripChange(tx, { trip_id: tripId, reservation_id: added.id, before: null, after: reservationEventShape(added) })
      await this.followLightningLanes(tx, await this.tripInHousehold(tx, tripId), { hopper })
      return added
    })
  }

  async updateReservation(tripId: Id, reservationId: Id, patch: Partial<Omit<TripReservation, 'id' | 'tripId'>>): Promise<void> {
    const hopper = await this.tripHopper(tripId)
    await this.db.transaction(async (tx) => {
      await this.tripForPlanning(tx, tripId)
      const before = await this.reservationInTrip(tx, tripId, reservationId)
      const after: TripReservation = { ...before, ...tidyReservation({ ...before, ...patch }) }
      validateReservationInputs(after)
      if (after.lineId) await this.lineInTrip(tx, tripId, after.lineId)
      const { id: _id, tripId: _tripId, ...columns } = after
      await tx.update(tripReservationsTable).set(columns).where(eq(tripReservationsTable.id, reservationId))
      await this.recordTripChange(tx, { trip_id: tripId, reservation_id: reservationId, before: reservationEventShape(before), after: reservationEventShape(after) })
      await this.followLightningLanes(tx, await this.tripInHousehold(tx, tripId), { hopper, left: before.kind === 'lightning_lane' && before.park !== after.park ? { date: before.date, park: before.park } : null })
    })
  }

  async removeReservation(tripId: Id, reservationId: Id): Promise<void> {
    await this.db.transaction(async (tx) => {
      await this.tripForPlanning(tx, tripId)
      const r = await this.reservationInTrip(tx, tripId, reservationId)
      await this.recordTripChange(tx, { trip_id: tripId, reservation_id: reservationId, before: reservationEventShape(r), after: null })
      await tx.delete(tripReservationsTable).where(eq(tripReservationsTable.id, reservationId))
    })
  }

  async listTasks(tripId: Id): Promise<TripTask[]> {
    await this.tripInHousehold(this.db, tripId)
    return this.tasksOf(this.db, tripId)
  }

  /** A person's own to-do. Never touched by a timeline rebuild. */
  async addTask(tripId: Id, input: { kind: TaskKind; label: string; dueOn: CivilDate; link?: string | null; lineId?: Id | null }): Promise<TripTask> {
    return this.db.transaction(async (tx) => {
      await this.tripForPlanning(tx, tripId)
      const task = { kind: input.kind, label: input.label.trim(), dueOn: input.dueOn, link: input.link?.trim() || null, lineId: input.lineId ?? null }
      validateTaskInputs(task)
      if (task.lineId) await this.lineInTrip(tx, tripId, task.lineId)
      const existing = await this.tasksOf(tx, tripId)
      const sort = Math.max(-1, ...existing.map((t) => t.sort)) + 1
      const [row] = await tx
        .insert(tripTasksTable)
        .values({ tripId, ...task, sort, generated: false, key: null })
        .returning()
      if (!row) throw new EngineError('Could not add the to-do')
      const added = toTask(row)
      await this.recordTripChange(tx, { trip_id: tripId, task_id: added.id, before: null, after: taskEventShape(added) })
      return added
    })
  }

  /** Editing a to-do makes it the person's: the timeline stops rebuilding it. */
  async updateTask(tripId: Id, taskId: Id, patch: Partial<{ kind: TaskKind; label: string; dueOn: CivilDate; link: string | null; lineId: Id | null }>): Promise<void> {
    await this.db.transaction(async (tx) => {
      await this.tripForPlanning(tx, tripId)
      const before = await this.taskInTrip(tx, tripId, taskId)
      const after: TripTask = {
        ...before,
        kind: patch.kind ?? before.kind,
        label: (patch.label ?? before.label).trim(),
        dueOn: patch.dueOn ?? before.dueOn,
        link: patch.link === undefined ? before.link : patch.link?.trim() || null,
        lineId: patch.lineId === undefined ? before.lineId : patch.lineId,
        generated: false,
      }
      validateTaskInputs(after)
      if (after.lineId) await this.lineInTrip(tx, tripId, after.lineId)
      await tx
        .update(tripTasksTable)
        .set({ kind: after.kind, label: after.label, dueOn: after.dueOn, link: after.link, lineId: after.lineId, generated: false })
        .where(eq(tripTasksTable.id, taskId))
      await this.recordTripChange(tx, { trip_id: tripId, task_id: taskId, before: taskEventShape(before), after: taskEventShape(after) })
    })
  }

  async tickTask(tripId: Id, taskId: Id): Promise<void> {
    await this.setTaskDone(tripId, taskId, this.today())
  }

  async untickTask(tripId: Id, taskId: Id): Promise<void> {
    await this.setTaskDone(tripId, taskId, null)
  }

  async removeTask(tripId: Id, taskId: Id): Promise<void> {
    await this.db.transaction(async (tx) => {
      await this.tripForPlanning(tx, tripId)
      const task = await this.taskInTrip(tx, tripId, taskId)
      await this.recordTripChange(tx, { trip_id: tripId, task_id: taskId, before: taskEventShape(task), after: null })
      await tx.delete(tripTasksTable).where(eq(tripTasksTable.id, taskId))
    })
  }

  /** "Rebuild the timeline": the generated to-dos brought up to date; nothing a person edited or ticked is touched. */
  async rebuildTimeline(tripId: Id): Promise<void> {
    await this.db.transaction(async (tx) => {
      const trip = await this.tripForPlanning(tx, tripId)
      await this.refreshTimeline(tx, trip)
    })
  }

  /** The next few trip to-dos across every trip not put away, soonest first, for the home screen. */
  async comingUpTripTasks(limit: number = 3): Promise<(TripTask & { tripName: string })[]> {
    const trips = (await this.listTrips()).filter((t) => !t.retiredAt)
    if (trips.length === 0) return []
    const names = new Map(trips.map((t) => [t.id, t.name]))
    const rows = await this.db
      .select({ task: tripTasksTable })
      .from(tripTasksTable)
      .innerJoin(tripsTable, eq(tripTasksTable.tripId, tripsTable.id))
      .where(and(eq(tripsTable.householdId, this.householdId), isNull(tripsTable.retiredAt), isNull(tripTasksTable.doneOn)))
    const tasks = rows.map((r) => toTask(r.task))
    return comingUpTasks(tasks, limit).map((t) => ({ ...t, tripName: names.get(t.tripId) ?? 'A trip' }))
  }

  // -- how busy (D23): reference data, household-independent, written only here

  async crowdLevels(destination: TripDestination, from: CivilDate, to: CivilDate): Promise<CrowdLevel[]> {
    const rows = await this.db
      .select()
      .from(crowdLevelsTable)
      .where(and(eq(crowdLevelsTable.destination, destination), gte(crowdLevelsTable.date, from), lte(crowdLevelsTable.date, to)))
      .orderBy(crowdLevelsTable.date, crowdLevelsTable.park, crowdLevelsTable.source)
    return rows.map(toCrowdLevel)
  }

  /**
   * Keep what a pull found, one row per date, park and source; a later pull
   * from the same source replaces its own figure for a day, never one read
   * after it. A read that looks broken (`crowdReadProblem`) is refused whole.
   * What a person typed is a source of its own, so no read can touch it.
   * Recorded in the log once per pull: which source, how many days.
   */
  async recordCrowdLevels(levels: readonly ParsedCrowdLevel[], meta: { destination: TripDestination; source: string; fetchedOn: CivilDate }): Promise<number> {
    for (const l of levels) validateCrowdLevel({ ...l, source: meta.source })
    if (levels.length === 0) return 0
    const span = levels.map((l) => l.date).sort()
    const problem = crowdReadProblem(levels, (await this.crowdLevels(meta.destination, span[0]!, span[span.length - 1]!)).filter((l) => l.source === meta.source))
    if (problem) throw new EngineError(problem)
    await this.db.transaction(async (tx) => {
      for (const l of levels) {
        await tx
          .insert(crowdLevelsTable)
          .values({ destination: meta.destination, date: l.date, park: l.park, level: l.level, source: meta.source, fetchedOn: meta.fetchedOn })
          .onConflictDoUpdate({
            target: [crowdLevelsTable.destination, crowdLevelsTable.date, crowdLevelsTable.park, crowdLevelsTable.source],
            set: { level: l.level, fetchedOn: meta.fetchedOn },
            setWhere: lte(crowdLevelsTable.fetchedOn, meta.fetchedOn),
          })
      }
      const dates = levels.map((l) => l.date).sort()
      await this.recordTripChange(tx, {
        crowd_levels: { destination: meta.destination, source: meta.source, count: levels.length, from: dates[0], to: dates[dates.length - 1], fetched_on: meta.fetchedOn },
      })
    })
    return levels.length
  }

  /** A level a person typed for a day: the truest figure there is, shown over any fetched one. */
  async typeCrowdLevel(tripId: Id, input: { date: CivilDate; park: TripPark; level: number }): Promise<void> {
    const trip = await this.tripInHousehold(this.db, tripId)
    await this.recordCrowdLevels([input], { destination: trip.destination, source: 'typed', fetchedOn: this.today() })
  }

  /**
   * How busy, from the crowd calendars (D23): "Check how busy" on a trip, and
   * the crowd step of "Check everything now" on Data collection. What came
   * back is saved as it arrives, like the weekly run; a level a person typed
   * is always shown over it.
   */
  async checkCrowds(
    input: { destination: TripDestination; months: readonly string[] },
    options: { sources?: readonly CrowdSource[] } & ReadDeps = {},
  ): Promise<ReadOutcome> {
    const fetchImpl = this.keepingRaw(options.fetchImpl ?? fetch)
    const pulled = await pullCrowdCalendar(input.destination, [...input.months], fetchImpl, options.sources ?? CROWD_SOURCES)
    if (!pulled.source) return { ok: false, notes: pulled.notes }
    try {
      return { ok: true, count: await this.recordCrowdLevels(pulled.levels, { destination: input.destination, source: pulled.source.key, fetchedOn: this.today() }) }
    } catch (error) {
      if (!(error instanceof EngineError)) throw error
      return { ok: false, notes: [`${pulled.source.label}: ${error.message}`] }
    }
  }

  /**
   * Settle what was waiting on Data collection for a person to keep, from
   * before collected data saved itself (Dec 27, 2026): the held crowd levels
   * and points charts are saved, and of the held rates only those that moved
   * more than a fifth stay, as one question. Nothing read since is replaced
   * by an older hold. Run at start; with nothing waiting it does nothing.
   */
  async settleWaitingData(): Promise<{ crowds: number; rates: number; nights: number; notes: string[] }> {
    const done = { crowds: 0, rates: 0, nights: 0, notes: [] as string[] }
    const crowds = await this.getSetting<CrowdPull | false | null>('trip_crowd_pull', null)
    if (crowds && typeof crowds === 'object' && Array.isArray(crowds.levels)) {
      try {
        done.crowds = await this.recordCrowdLevels(crowds.levels, { destination: crowds.destination, source: crowds.source, fetchedOn: crowds.fetchedOn })
      } catch (error) {
        done.notes.push(`The crowd levels waiting from ${crowds.fetchedOn} were not saved: ${error instanceof Error ? error.message : String(error)}`)
      }
      await this.putSetting('trip_crowd_pull', false)
    }
    const rates = await this.pendingLodgingPull()
    if (rates && rates.rates.length > (await this.pendingLodgingSwings()).length) done.rates = (await this.settleLodgingPull(rates)).kept
    const points = await this.pendingPointsPull()
    if (points?.charts.some(chartKeepable)) done.nights = (await this.keepPointsPull()).nights
    return done
  }

  /** The last time a source was asked, whatever came of it. */
  private async noteTry(source: TriedSource, answered: boolean, problem: string | null): Promise<void> {
    await this.putSetting(`data_try_${source}`, nextTry(await this.sourceTry(source), this.today(), answered, problem))
  }

  async sourceTry(source: TriedSource): Promise<SourceTry | null> {
    return this.getSetting<SourceTry | null>(`data_try_${source}`, null)
  }

  /**
   * The weekly crowd run (D70 proposed): each month from this one through
   * `months` ahead, kept as it arrives, with no hold, since the raw pages are
   * kept (D64 (1)) and a level a person typed still wins (D23). Month by
   * month, so a month no source has published yet ends the run and the
   * earlier months stand.
   */
  async pullAndKeepCrowds(
    options: { destination?: TripDestination; months?: number; fetchImpl?: typeof fetch; sources?: readonly CrowdSource[]; pauseMs?: number } = {},
  ): Promise<{ kept: number; months: string[]; notes: string[]; problem: string | null }> {
    const destination = options.destination ?? 'wdw'
    const fetchImpl = politely(this.keepingRaw(options.fetchImpl ?? fetch), options.pauseMs ?? 1000)
    const sources = options.sources ?? CROWD_SOURCES
    const first = this.today().slice(0, 7)
    const done: { kept: number; months: string[]; notes: string[] } = { kept: 0, months: [], notes: [] }
    for (let i = 0; i < (options.months ?? 12); i++) {
      const month = shiftMonth(first, i)
      const pulled = await pullCrowdCalendar(destination, [month], fetchImpl, sources)
      if (!pulled.source) {
        done.notes.push(`${month}: ${pulled.notes.join(' ') || 'no source had it yet.'}`)
        // The month running may be missing from a page that has the ones after it.
        if (i === 0) continue
        break
      }
      try {
        done.kept += await this.recordCrowdLevels(pulled.levels, { destination, source: pulled.source.key, fetchedOn: this.today() })
      } catch (error) {
        if (!(error instanceof EngineError)) throw error
        done.notes.push(`${month}: ${pulled.source.label}: ${error.message}`)
        continue
      }
      done.months.push(month)
    }
    const tried: CrowdCalendarTry = { on: this.today(), kept: done.kept, problem: done.kept > 0 ? null : (done.notes[0]?.replace(/^\d{4}-\d{2}: [^:]+: /, '') ?? null) }
    await this.putSetting('crowd_calendar_try', tried)
    return { ...done, problem: tried.problem }
  }

  // -- where home is (D24), and the household's planning settings

  /**
   * Home as an address, saved with the point the geocoder found for it. A
   * lookup that failed keeps the address and no point, and the drive waits.
   * Open trips whose home has no point yet take this one, so a second try
   * that works reaches the trip started after the first that did not.
   */
  async setHomeAddress(input: { address: string; geocode: GeocodeResult | null; geocodedOn: CivilDate }): Promise<HomeLocation> {
    const address = input.address.trim()
    const home: HomeLocation = {
      label: address.split(',')[0]?.trim() || address,
      address,
      latitude: input.geocode?.latitude ?? null,
      longitude: input.geocode?.longitude ?? null,
      resolvedName: input.geocode?.resolvedName ?? null,
      geocodedOn: input.geocode ? input.geocodedOn : null,
    }
    validateHomeLocation(home)
    await this.putSetting('home_location', home)
    if (homeIsLocated(home)) {
      await this.db.transaction(async (tx) => {
        for (const trip of await this.listTrips()) {
          if (trip.packageId || trip.retiredAt || homeIsLocated(trip.home)) continue
          const after = { ...trip, home }
          await tx.update(tripsTable).set({ home }).where(eq(tripsTable.id, trip.id))
          await this.recordTripChange(tx, { trip_id: trip.id, before: tripEventShape(trip), after: tripEventShape(after) })
        }
      })
    }
    return home
  }

  async blackoutDates(): Promise<BlackoutRange[]> {
    return this.getSetting<BlackoutRange[]>('trip_blackout_dates', [])
  }

  async setBlackoutDates(ranges: readonly BlackoutRange[]): Promise<void> {
    const tidy = ranges.map((r) => ({ ...r, label: r.label.trim() }))
    validateBlackoutDates(tidy)
    await this.putSetting('trip_blackout_dates', tidy)
  }

  // -- the school calendar (D25): the household's own days off, and where they come from

  /** Days off school, in date order; within a range when one is given. */
  async schoolDaysOff(range?: { from: CivilDate; to: CivilDate }): Promise<SchoolDayOff[]> {
    const where = range
      ? and(eq(schoolDaysOffTable.householdId, this.householdId), gte(schoolDaysOffTable.date, range.from), lte(schoolDaysOffTable.date, range.to))
      : eq(schoolDaysOffTable.householdId, this.householdId)
    const rows = await this.db.select().from(schoolDaysOffTable).where(where)
    return rows.map(toSchoolDayOff).sort((a, b) => compareDates(a.date, b.date) || a.label.localeCompare(b.label))
  }

  /** A day off typed by hand. The same date and name again is the same fact, not a second row. */
  async addSchoolDayOff(input: { date: CivilDate; label: string; schoolYear?: string | null }): Promise<SchoolDayOff> {
    const label = input.label.trim()
    const schoolYear = input.schoolYear?.trim() || schoolYearOf(input.date)
    validateDayOff({ date: input.date, label, schoolYear })
    return this.db.transaction(async (tx) => {
      const [have] = await tx
        .select()
        .from(schoolDaysOffTable)
        .where(and(eq(schoolDaysOffTable.householdId, this.householdId), eq(schoolDaysOffTable.date, input.date), eq(schoolDaysOffTable.label, label)))
      if (have) return toSchoolDayOff(have)
      const [row] = await tx
        .insert(schoolDaysOffTable)
        .values({ householdId: this.householdId, date: input.date, label, schoolYear, source: 'typed', sourceUrl: null, recordedOn: this.today() })
        .returning()
      await this.recordSchoolCalendarChange(tx, { added: [{ date: input.date, label }], removed: [], source: 'typed', source_url: null })
      return toSchoolDayOff(row!)
    })
  }

  async removeSchoolDayOff(dayOffId: Id): Promise<void> {
    await this.db.transaction(async (tx) => {
      const [row] = await tx
        .delete(schoolDaysOffTable)
        .where(and(eq(schoolDaysOffTable.id, dayOffId), eq(schoolDaysOffTable.householdId, this.householdId)))
        .returning()
      if (!row) throw new EngineError('No such day off in this household')
      await this.recordSchoolCalendarChange(tx, { added: [], removed: [{ date: row.date, label: row.label }], source: row.source, source_url: row.sourceUrl })
    })
  }

  /** The school years that touch today to a year from today, each with its first and last day of school (D59 (1)). */
  async schoolYearsAhead(): Promise<SchoolYearRow[]> {
    const [daysOff, yearDays] = await Promise.all([this.schoolDaysOff(), this.schoolYearDays()])
    return schoolYearRows(this.today(), daysOff, yearDays)
  }

  /** The first and last days of school stated so far (D59), by school year, first before last. */
  async schoolYearDays(): Promise<SchoolYearDay[]> {
    const rows = await this.db
      .select()
      .from(schoolYearDaysTable)
      .where(eq(schoolYearDaysTable.householdId, this.householdId))
      .orderBy(schoolYearDaysTable.schoolYear, schoolYearDaysTable.which)
    return rows.map(toSchoolYearDay)
  }

  /**
   * A school year's first and last day of school as a person typed them (D59
   * (1)). Each end is a date, null to take it back (the year is counted from
   * its days off again), or left out to stay as it is; both ends are checked
   * together, so moving both at once never trips over the old pair. A day has
   * to belong to the year it is typed for. What did not change records
   * nothing.
   */
  async setSchoolYearDays(input: { schoolYear: string; first?: CivilDate | null; last?: CivilDate | null }): Promise<void> {
    const schoolYear = input.schoolYear.trim()
    if (!/^\d{4}-\d{2}$/.test(schoolYear)) throw new EngineError('Say which school year this is, like 2026-27.')
    const asked = (['first', 'last'] as const).flatMap((which) => (input[which] === undefined ? [] : [{ which, date: input[which] as CivilDate | null }]))
    for (const a of asked) {
      if (a.date === null) continue
      validateSchoolYearDay({ which: a.which, date: a.date })
      const belongs = schoolYearOfBound(a.which, a.date)
      if (belongs !== schoolYear) throw new EngineError(`${a.which === 'first' ? 'A first day' : 'A last day'} on that date belongs to the ${belongs} school year, not ${schoolYear}.`)
    }
    await this.db.transaction(async (tx) => {
      const rows = (await tx.select().from(schoolYearDaysTable).where(and(eq(schoolYearDaysTable.householdId, this.householdId), eq(schoolYearDaysTable.schoolYear, schoolYear)))).map(toSchoolYearDay)
      const now = (which: SchoolYearBound) => rows.find((r) => r.which === which) ?? null
      const after = (which: SchoolYearBound) => {
        const a = asked.find((x) => x.which === which)
        return a ? a.date : (now(which)?.date ?? null)
      }
      validateSchoolYearSpan(after('first'), after('last'))
      const changed = asked.filter((a) => a.date !== (now(a.which)?.date ?? null) || (a.date !== null && now(a.which)?.source !== 'typed'))
      if (changed.length === 0) return
      for (const a of changed) {
        const where = and(eq(schoolYearDaysTable.householdId, this.householdId), eq(schoolYearDaysTable.schoolYear, schoolYear), eq(schoolYearDaysTable.which, a.which))
        if (a.date === null) await tx.delete(schoolYearDaysTable).where(where)
        else {
          await tx
            .insert(schoolYearDaysTable)
            .values({ householdId: this.householdId, schoolYear, which: a.which, date: a.date, source: 'typed', sourceUrl: null, recordedOn: this.today() })
            .onConflictDoUpdate({
              target: [schoolYearDaysTable.householdId, schoolYearDaysTable.schoolYear, schoolYearDaysTable.which],
              set: { date: a.date, source: 'typed', sourceUrl: null, recordedOn: this.today() },
            })
        }
      }
      await this.recordSchoolCalendarChange(tx, {
        added: [],
        removed: [],
        source: 'typed',
        source_url: null,
        year_days: changed.map((a) => ({ school_year: schoolYear, which: a.which, before: now(a.which)?.date ?? null, after: a.date })),
      })
    })
  }

  /**
   * A feed's first and last days of school, inside the import's own
   * transaction (D59 (4)): a typed day is never replaced, an end no feed has
   * named yet is added, one a feed named before moves to the new date. What
   * changed is returned for the import's one event.
   */
  private async takeFeedSchoolYearDays(
    tx: Conn,
    days: readonly FeedSchoolYearDay[],
    source: string,
    sourceUrl: string | null,
  ): Promise<{ school_year: string; which: SchoolYearBound; before: CivilDate | null; after: CivilDate | null }[]> {
    if (days.length === 0) return []
    const existing = (await tx.select().from(schoolYearDaysTable).where(eq(schoolYearDaysTable.householdId, this.householdId))).map(toSchoolYearDay)
    const changed: { school_year: string; which: SchoolYearBound; before: CivilDate | null; after: CivilDate | null }[] = []
    for (const d of days) {
      validateSchoolYearDay(d)
      const have = existing.find((e) => e.schoolYear === d.schoolYear && e.which === d.which)
      if (have?.source === 'typed' || have?.date === d.date) continue
      const other = existing.find((e) => e.schoolYear === d.schoolYear && e.which !== d.which)
      const first = d.which === 'first' ? d.date : other?.date ?? null
      const last = d.which === 'last' ? d.date : other?.date ?? null
      if (first && last && compareDates(first, last) >= 0) continue
      await tx
        .insert(schoolYearDaysTable)
        .values({ householdId: this.householdId, schoolYear: d.schoolYear, which: d.which, date: d.date, source, sourceUrl, recordedOn: this.today() })
        .onConflictDoUpdate({
          target: [schoolYearDaysTable.householdId, schoolYearDaysTable.schoolYear, schoolYearDaysTable.which],
          set: { date: d.date, source, sourceUrl, recordedOn: this.today() },
        })
      changed.push({ school_year: d.schoolYear, which: d.which, before: have?.date ?? null, after: d.date })
    }
    return changed
  }

  /**
   * A calendar brought in whole (D25, D27): what it lists and is not here
   * yet is added; what this same source and link gave before and the
   * calendar no longer lists is taken away. Days typed by hand or from
   * another source are never touched. The same calendar again changes
   * nothing and records nothing, so an import is safe to repeat.
   */
  async importSchoolCalendar(input: {
    items: readonly DayOffInput[]
    source: string
    sourceUrl: string | null
    schoolYear?: string | null
    /** The first and last days of school the calendar named (D59 (4)). */
    yearDays?: readonly FeedSchoolYearDay[]
  }): Promise<{ added: number; removed: number; yearDays: number }> {
    const source = input.source.trim()
    if (!source) throw new EngineError('An import needs to say where it came from.')
    const items = input.items.map((i) => ({ date: i.date, label: i.label.trim() }))
    for (const i of items) validateDayOff({ ...i, schoolYear: input.schoolYear?.trim() || schoolYearOf(i.date) })
    return this.db.transaction(async (tx) => {
      const existing = (await tx.select().from(schoolDaysOffTable).where(eq(schoolDaysOffTable.householdId, this.householdId))).map(toSchoolDayOff)
      const diff = diffDaysOff(existing, items)
      const mine = new Set(existing.filter((e) => e.source === source && (e.sourceUrl ?? null) === (input.sourceUrl ?? null)).map((e) => `${e.date}|${e.label.toLowerCase()}`))
      const remove = diff.remove.filter((r) => mine.has(`${r.date}|${r.label.toLowerCase()}`))
      const yearDays = await this.takeFeedSchoolYearDays(tx, input.yearDays ?? [], source, input.sourceUrl)
      if (diff.add.length === 0 && remove.length === 0 && yearDays.length === 0) return { added: 0, removed: 0, yearDays: 0 }
      for (const d of diff.add) {
        await tx
          .insert(schoolDaysOffTable)
          .values({
            householdId: this.householdId,
            date: d.date,
            label: d.label,
            schoolYear: input.schoolYear?.trim() || schoolYearOf(d.date),
            source,
            sourceUrl: input.sourceUrl,
            recordedOn: this.today(),
          })
          .onConflictDoNothing()
      }
      for (const r of remove) {
        await tx
          .delete(schoolDaysOffTable)
          .where(and(eq(schoolDaysOffTable.householdId, this.householdId), eq(schoolDaysOffTable.date, r.date), eq(schoolDaysOffTable.label, r.label)))
      }
      await this.recordSchoolCalendarChange(tx, {
        added: diff.add,
        removed: remove.map((r) => ({ date: r.date, label: r.label })),
        source,
        source_url: input.sourceUrl,
        ...(yearDays.length > 0 ? { year_days: yearDays } : {}),
      })
      return { added: diff.add.length, removed: remove.length, yearDays: yearDays.length }
    })
  }

  async schoolCalendarSources(): Promise<SchoolCalendarSource[]> {
    return this.getSetting<SchoolCalendarSource[]>('school_calendar_sources', [])
  }

  async setSchoolCalendarSources(sources: readonly SchoolCalendarSource[]): Promise<void> {
    const tidy = sources.map((s) => ({ label: s.label.trim(), url: s.url.trim(), kind: s.kind }))
    validateSchoolCalendarSources(tidy)
    await this.putSetting('school_calendar_sources', tidy)
  }

  async horizonMonths(): Promise<number> {
    return this.getSetting<number>('trip_horizon_months', DEFAULT_HORIZON_MONTHS)
  }

  async setHorizonMonths(months: number): Promise<void> {
    validateHorizonMonths(months)
    await this.putSetting('trip_horizon_months', months)
  }

  async weekWeights(): Promise<WeekWeights> {
    const stored = await this.getSetting<Partial<WeekWeights> | null>('trip_week_weights', null)
    return { ...DEFAULT_WEEK_WEIGHTS, ...(stored ?? {}) }
  }

  async setWeekWeights(weights: WeekWeights): Promise<void> {
    validateWeekWeights(weights)
    await this.putSetting('trip_week_weights', weights)
  }

  /** The family's usual trip shape (D55): park days, drivers, the easy stretch, splitting, where we stay. */
  async tripShape(): Promise<TripShape> {
    const stored = await this.getSetting<Partial<TripShape> | null>('trip_shape', null)
    return { ...DEFAULT_TRIP_SHAPE, ...(stored ?? {}) }
  }

  async setTripShape(shape: TripShape): Promise<void> {
    validateTripShape(shape)
    await this.putSetting('trip_shape', shape)
  }

  /**
   * The household's people (D73, proposed), put-away ones included, each
   * shown by their account's first name while linked to one.
   */
  async people(): Promise<Person[]> {
    return this.peopleIn(this.db)
  }

  /**
   * Who usually goes, with each ticket's Park Hopper (D68): the people with
   * a usual position, in order (D73). Empty until the household says. The
   * 'trip_party' setting is the pre-Person raw copy and is never read.
   */
  async usualParty(): Promise<UsualTraveler[]> {
    return usualPartyOf(await this.people())
  }

  /**
   * Who usually goes (D73): these rows, in this order. A row is one of our
   * people by id, someone linked to that account, one of our people by name,
   * or someone new. Anyone usual before and not listed is taken off: still
   * one of our people, never deleted. Each person changed is one event.
   */
  async setUsualParty(rows: readonly UsualPersonRow[]): Promise<void> {
    const members: MemberChoice[] = await this.householdMembers()
    validateUsualPeople(rows, members)
    const firstName = (userId: Id | null) => (userId === null ? null : (members.find((m) => m.userId === userId)?.name ?? null))
    await this.db.transaction(async (tx) => {
      const people = (await this.peopleIn(tx)).filter((p) => p.retiredAt === null)
      const after = new Map<Id, Person>()
      const fresh: { fields: Pick<Person, 'typedName' | 'band' | 'driver' | 'parkHopper' | 'userId' | 'usualPosition'>; shown: string }[] = []
      for (const [position, row] of rows.entries()) {
        const shown = shownName(row.name, firstName(row.userId))
        const found =
          row.personId !== null
            ? people.find((p) => p.id === row.personId)
            : (people.find((p) => row.userId !== null && p.userId === row.userId) ?? personByName(people, shown))
        if (row.personId !== null && !found) throw new EngineError('Pick someone from the list of our people.')
        const fields = {
          typedName: row.name.trim(),
          band: row.band,
          driver: row.driver,
          parkHopper: row.parkHopper,
          userId: row.userId,
          usualPosition: position,
        }
        if (!found) {
          fresh.push({ fields, shown })
          continue
        }
        if (after.has(found.id)) throw new TripDataError(`"${shown}" is in who usually goes twice.`)
        after.set(found.id, { ...found, ...fields, name: shown })
      }
      // Anyone usual before and not listed now is taken off, kept as one of our people with any account they had.
      for (const p of people) {
        if (p.usualPosition !== null && !after.has(p.id)) after.set(p.id, { ...p, usualPosition: null })
      }
      // An account picked here is held by nobody else once this is saved (the household's people put away included).
      const holders = [...(await this.peopleIn(tx)).filter((p) => !after.has(p.id)), ...after.values()]
      for (const wanted of [...after.values(), ...fresh.map((f) => ({ ...f.fields, id: null, name: f.shown }))]) {
        if (wanted.userId === null) continue
        const other = holders.find((h) => h.userId === wanted.userId && h.id !== wanted.id)
        if (other) throw new TripDataError(`That account is already "${other.name}". Pick No account for "${wanted.name}".`)
      }
      const changed = [...after.values()].flatMap((a) => {
        const before = people.find((p) => p.id === a.id)
        return before && JSON.stringify(personEventShape(before)) !== JSON.stringify(personEventShape(a)) ? [{ before, after: a }] : []
      })
      // A link moves through no link first, so two people trading accounts never hold one at once.
      for (const { before, after: a } of changed) {
        if (before.userId === null || before.userId === a.userId) continue
        await tx
          .update(peopleTable)
          .set({ userId: null, name: before.typedName.trim() || before.name })
          .where(eq(peopleTable.id, before.id))
      }
      for (const { before, after: a } of changed) {
        validatePerson(a, a.name)
        await tx
          .update(peopleTable)
          .set({ name: a.typedName, band: a.band, driver: a.driver, parkHopper: a.parkHopper, userId: a.userId, usualPosition: a.usualPosition })
          .where(eq(peopleTable.id, a.id))
        await this.recordTripChange(tx, { person_id: a.id, before: personEventShape(before), after: personEventShape(a) })
      }
      for (const f of fresh) await this.addPerson(tx, f.fields, firstName(f.fields.userId))
    })
  }

  /** The extras the household usually buys: Memory Maker, and Lightning Lane park by park (D68, proposed). */
  async tripAddOns(): Promise<TripAddOns> {
    return tripAddOnsFrom(await this.getSetting<Partial<TripAddOns> | null>('trip_add_ons', null))
  }

  async setTripAddOns(addOns: TripAddOns): Promise<void> {
    validateTripAddOns(addOns)
    await this.putSetting('trip_add_ons', addOns)
  }

  /**
   * Explore (D42, D55): the best times to go in the family's shape, needing
   * no trip. A search may ask for other park days (from the address, never
   * saved). The facts are gathered here; the ranking is the domain's.
   */
  async explore(
    search: { parkDays?: { min: number; max: number } | null; stay?: string | null } = {},
    destination: TripDestination = 'wdw',
  ): Promise<Explore & { shape: TripShape; stay: string }> {
    const today = this.today()
    const [shape, horizonMonths, weights, daysOff, schoolYearDays, blackoutDates, home, prices, party] = await Promise.all([
      this.tripShape(),
      this.horizonMonths(),
      this.weekWeights(),
      this.schoolDaysOff(),
      this.schoolYearDays(),
      this.blackoutDates(),
      this.homeLocation(),
      this.referencePrices(),
      this.usualParty(),
    ])
    const parkDays = search.parkDays ?? { min: shape.parkDaysMin, max: shape.parkDaysMax }
    const stay = search.stay?.trim() || stayKey(shape.stay)
    const until = addDays(addMonths(today, horizonMonths), parkDays.max + 7)
    const [busyness, drive, rates, quotes] = await Promise.all([
      this.busynessSources({ from: today, to: until }, destination),
      this.driveEstimate({ home, destination }),
      // Two years back: a prediction reads Disney's rate a year before each night, and the year-on-year change reads the year before that (D64 (6)).
      this.lodgingRates({ from: addMonths(today, -24), to: until }),
      this.lodgingQuotes(),
    ])
    const catalogue = await this.resortCatalogue()
    const facts = priceFactsFor(stay, { rates, quotes }, catalogue)
    // Disney's points charts shape each night (D66); a night 52 weeks back is read when no chart covers it.
    const points = pointsIndex(await this.resortNightPoints({ from: addDays(today, -400), to: until }), catalogue.resorts)
    const roadNightCents = prices.find((p) => p.key === 'midway_hotel_per_night')?.amountCents ?? 0
    // Every window shares its nights with its neighbours: price each night once (D68, proposed).
    const grid = nightGrid({ stay: facts.stay, rates: facts.rates, quotes: facts.quotes, today, points })
    const result = explore({
      today,
      horizonMonths,
      parkDays,
      stretchMinutes: easyStretchMinutes(shape, usualDrivers(shape, party).count),
      splitWhenFree: shape.splitWhenFree,
      driveMinutes: drive?.minutes ?? null,
      busyness,
      daysOff,
      schoolYearDays,
      blackoutDates,
      weights,
      priceOf: (w) => windowPriceOnGrid(w, grid, roadNightCents),
    })
    return { ...result, shape, stay }
  }

  /**
   * The trip explorer (D68, proposed): every window in the searched dates at
   * every Disney resort the search keeps, priced in full by car and ranked.
   * Each resort's nights are priced once, on its own grid. Universal waits
   * on its park data and a price source, so a search for it alone keeps no
   * resort and says so.
   */
  async exploreOptions(
    params: Readonly<Record<string, string | undefined>> = {},
    destination: TripDestination = 'wdw',
  ): Promise<ExplorerView> {
    const today = this.today()
    const [shape, horizonMonths] = await Promise.all([this.tripShape(), this.horizonMonths()])
    const search = explorerSearchFrom(params, { today, horizonMonths, parkDays: { min: shape.parkDaysMin, max: shape.parkDaysMax } })
    // Opened dates may end past the search's last day; read far enough for them too.
    const focusEnd = search.focus ? addDays(search.focus.firstParkDate, search.focus.parkDays + 3) : search.to
    const until = addDays(compareDates(focusEnd, search.to) > 0 ? focusEnd : search.to, 7)
    const priceFrom = search.focus ? addDays(search.focus.firstParkDate, -3) : search.from
    const [weights, daysOff, schoolYearDays, blackoutDates, home, prices, party, addOns, gas, trips, vehicles, placed] = await Promise.all([
      this.weekWeights(),
      this.schoolDaysOff(),
      this.schoolYearDays(),
      this.blackoutDates(),
      this.homeLocation(),
      this.referencePrices(),
      this.usualParty(),
      this.tripAddOns(),
      this.gasPrice(),
      this.listTrips(),
      this.listAssets(),
      this.placedResorts(),
    ])
    const [busyness, drive, rates, quotes, catalogue, nightPoints, dvcAnswers] = await Promise.all([
      this.busynessSources({ from: today, to: until }, destination),
      this.driveEstimate({ home, destination }),
      // Two years back: a prediction reads Disney's rate a year before each night, and the year-on-year change reads the year before that (D64 (6)).
      this.lodgingRates({ from: addMonths(priceFrom, -24), to: until }),
      this.lodgingQuotes(),
      this.resortCatalogue(),
      this.resortNightPoints({ from: addDays(priceFrom, -400), to: until }),
      // Find's DVC hint (D72, proposed): the kept API answers for these dates, beside an option, never in it.
      destination === 'wdw' ? this.dvcKeptAnswers({ from: priceFrom, to: until }) : Promise.resolve([]),
    ])
    const brand = BRAND_OF_DESTINATION[destination]
    const points = pointsIndex(nightPoints, catalogue.resorts)
    // Google Flights' passenger count: the usual party, or the count the search says.
    const priced = partyFor(search.people, party)
    // Each resort's room for the search (D75): the room map is drawn from the same kept answers and charts, never stored.
    const rooms = dvcRoomMap(dvcAnswers, points, catalogueResortOfDvcCode)
    const guests = headCount(priced).guests
    // Every resort of the brand with a room for the search is priced, so each chip can say what it costs you; the narrowing picks which are ranked.
    const ofBrand = placed.filter((r) => r.resort.brand === brand)
    const roomed = ofBrand.map((resort) => ({ resort, room: stayRoom(resort.resort, search.room, guests, rooms) }))
    const stays = roomed.flatMap(({ resort, room }) => {
      if (room === null) return []
      const facts = priceFactsFor(resort.resort.name, { rates, quotes }, catalogue)
      return [{ resort, room, grid: nightGrid({ stay: facts.stay, rates: facts.rates, quotes: facts.quotes, today, points }) }]
    })
    const roomless = narrowResorts(
      roomed.filter((r) => r.room === null).map((r) => r.resort),
      search.narrowing,
    ).length
    const vehicle = explorerVehicle(trips, vehicles)
    const searchAddOns = withAddOns(addOns, search.addOns)
    const result = exploreOptions({
      search,
      stays,
      roadNightCents: prices.find((p) => p.key === 'midway_hotel_per_night')?.amountCents ?? 0,
      costs: { party: priced, addOns: searchAddOns, referencePrices: prices, drive, gasPrice: gas, economy: explorerEconomy(vehicle) },
      stretchMinutes: easyStretchMinutes(shape, usualDrivers(shape, party).count),
      splitWhenFree: shape.splitWhenFree,
      driveMinutes: drive?.minutes ?? null,
      busyness,
      daysOff,
      schoolYearDays,
      blackoutDates,
      weights,
      dvc: { points, ratePerPointCents: dvcRatePerPointCents(prices), answers: dvcAnswers },
    })
    const chips = narrowingChips(search, stays.map((s) => s.resort), result.bestByResort)
    const usualDrive = usualDriveChoice({
      driveMinutes: drive?.minutes ?? null,
      stretchMinutes: easyStretchMinutes(shape, usualDrivers(shape, party).count),
      splitWhenFree: shape.splitWhenFree,
      parkDays: search.parkDays,
    })
    const perDay = (key: string) => prices.find((p) => p.key === key)?.amountCents ?? null
    return {
      ...result,
      search,
      shape,
      universalLeftOut: narrowResorts(placed, search.narrowing).some((r) => r.resort.brand !== brand),
      vehicle,
      chips,
      usualAddOns: addOns,
      addOns: searchAddOns,
      lightningLanePerDay: { none: 0, multi_pass: perDay('ll_multi_pass_per_person_per_day'), premier: perDay('ll_premier_per_person_per_day') },
      guests,
      roomless,
      drive,
      people: partyCount(priced),
      usualPeople: partyCount(party),
      usualDrive,
      driveShown: search.drive ?? usualDrive,
    }
  }

  // -- resorts and the raw layer (D64, proposed)

  /**
   * Land a page or paste exactly as it arrived (D64 (1)) and return its id.
   * The same body from the same source is the pull already kept: the table
   * is append-only, so nothing is ever replaced. Reference data, so it
   * records no household event; the facts read from it do.
   */
  async landPull(pull: NewSourcePull): Promise<string> {
    return (await this.landPullNoting(pull)).id
  }

  /** landPull, also saying whether the body was new: the same body already kept is not new. */
  async landPullNoting(pull: NewSourcePull): Promise<{ id: string; isNew: boolean }> {
    validateSourcePull(pull)
    const sha256 = createHash('sha256').update(pull.body, 'utf8').digest('hex')
    const [inserted] = await this.db
      .insert(sourcePullsTable)
      .values({ ...pull, sha256 })
      .onConflictDoNothing({ target: [sourcePullsTable.source, sourcePullsTable.sha256] })
      .returning({ id: sourcePullsTable.id })
    if (inserted) return { id: inserted.id, isNew: true }
    const [existing] = await this.db
      .select({ id: sourcePullsTable.id })
      .from(sourcePullsTable)
      .where(and(eq(sourcePullsTable.source, pull.source), eq(sourcePullsTable.sha256, sha256)))
    if (!existing) throw new EngineError('The page could not be kept.')
    return { id: existing.id, isNew: false }
  }

  /**
   * A fetch that keeps every page it reads raw before handing it on (D64
   * (1), the medallion rule): each successful text response lands in
   * source_pulls under its host, the same day, before the caller parses
   * it. A page the raw layer refuses (empty, or over MAX_PULL_BYTES) is
   * said in the log and still handed on: the raw layer never stops a feed.
   * Anything else that goes wrong while landing it is thrown, since the
   * facts read from it would not be kept either.
   */
  keepingRaw(inner: typeof fetch): typeof fetch {
    const kept: typeof fetch = async (input, init) => {
      const response = await inner(input, init)
      if (!response.ok || !isKeptAsText(response.headers.get('content-type'))) return response
      const url = response.url || (typeof input === 'string' ? input : input instanceof URL ? input.href : input.url)
      const body = await response.clone().text()
      try {
        await this.landPull({ source: sourceOfUrl(url), url, how: 'fetched', mediaType: mediaTypeOf(body), body, pulledOn: this.today() })
      } catch (error) {
        if (!(error instanceof SourcePullError)) throw error
        console.error(`[raw] ${sourceOfUrl(url)}: not kept raw: ${error.message}`)
      }
      return response
    }
    return kept
  }

  /** A kept pull's body, so a parser can read it again (D64 (1)). Null when there is no such pull. */
  async sourcePull(id: string): Promise<{ id: string; source: string; url: string; how: string; mediaType: string; body: string; sha256: string; pulledOn: CivilDate } | null> {
    const [row] = await this.db.select().from(sourcePullsTable).where(eq(sourcePullsTable.id, id))
    return row ? { id: row.id, source: row.source, url: row.url, how: row.how, mediaType: row.mediaType, body: row.body, sha256: row.sha256, pulledOn: row.pulledOn } : null
  }

  /**
   * Every resort, the spellings kept for them, their perks, and where each
   * is and how it reaches the parks: the list a name is matched against
   * (D64 (2)) and a narrowing filters (D68, proposed).
   */
  async resortCatalogue(): Promise<ResortCatalogue> {
    return this.readOnce(this.alreadyRead.catalogue, 'all', () => this.readResortCatalogue())
  }

  private async readResortCatalogue(): Promise<ResortCatalogue> {
    const [resortRows, aliasRows, perkRows, areaRows, transportRows] = await Promise.all([
      this.db.select().from(resortsTable).orderBy(resortsTable.destination, resortsTable.name),
      this.db.select().from(resortAliasesTable).orderBy(resortAliasesTable.source, resortAliasesTable.alias),
      this.db.select().from(resortPerksTable).orderBy(resortPerksTable.resortId, resortPerksTable.perk, resortPerksTable.source),
      this.db.select().from(resortAreasTable).orderBy(resortAreasTable.resortId),
      this.db.select().from(resortTransportTable).orderBy(resortTransportTable.resortId, resortTransportTable.mode, resortTransportTable.place),
    ])
    return {
      resorts: resortRows.map(parseResort),
      aliases: aliasRows.map((a) => ({ source: a.source, alias: a.alias, resortId: a.resortId })),
      perks: perkRows.map(parseResortPerk),
      areas: areaRows.map(parseResortArea),
      transport: transportRows.map(parseResortTransport),
    }
  }

  /** Each resort with its area and its ways to the parks (D68, proposed): what the explorer's chips narrow. */
  async placedResorts(): Promise<PlacedResort[]> {
    const { resorts, areas, transport } = await this.resortCatalogue()
    return placeResorts(resorts, { areas, transport })
  }

  // -- what a night costs (D55 (5))

  /**
   * Disney's rates over a stretch of dates, as kept from resortings.com.
   * Every stay: which ones are about the stay a person chose is worked out
   * through the resort list (priceFactsFor), not by the spelling.
   */
  async lodgingRates(range: { from: CivilDate; to: CivilDate }): Promise<LodgingRate[]> {
    const rows = await this.db
      .select()
      .from(lodgingRatesTable)
      .where(
        and(
          gte(lodgingRatesTable.periodStart, addDays(range.from, -31)),
          lte(lodgingRatesTable.periodStart, range.to),
        ),
      )
      .orderBy(lodgingRatesTable.periodStart, lodgingRatesTable.stay, lodgingRatesTable.period, lodgingRatesTable.source)
    return rows.map((r) => ({
      source: r.source,
      stay: r.stay,
      period: r.period as LodgingRate['period'],
      periodStart: r.periodStart,
      nightlyCents: r.nightlyCents,
      observedOn: r.observedOn,
      fetchedOn: r.fetchedOn,
      sourceUrl: r.sourceUrl,
    }))
  }

  /** Every stay the kept rates can price: all resorts, the tiers, each resort. */
  async lodgingStays(): Promise<string[]> {
    const rows = await this.db.selectDistinct({ stay: lodgingRatesTable.stay }).from(lodgingRatesTable)
    return staysIn(rows)
  }

  /** Keep rates: one row per stay, period and start, the newest capture over an older one. One trip_changed event says what came in. */
  async recordLodgingRates(rates: readonly LodgingRate[], pullId: string | null = null): Promise<number> {
    for (const r of rates) validateLodgingRate(r)
    if (rates.length === 0) return 0
    await this.db.transaction(async (tx) => {
      for (const r of rates) {
        await tx
          .insert(lodgingRatesTable)
          .values({ ...r, pullId })
          .onConflictDoUpdate({
            target: [lodgingRatesTable.source, lodgingRatesTable.stay, lodgingRatesTable.period, lodgingRatesTable.periodStart],
            set: { nightlyCents: r.nightlyCents, observedOn: r.observedOn, fetchedOn: r.fetchedOn, sourceUrl: r.sourceUrl, pullId },
          })
      }
      const starts = rates.map((r) => r.periodStart).sort()
      await this.recordTripChange(tx, {
        lodging_rates: { source: rates[0]!.source, count: rates.length, from: starts[0], to: starts[starts.length - 1], observed_on: rates[0]!.observedOn, fetched_on: rates[0]!.fetchedOn, pull_id: pullId },
      })
    })
    return rates.length
  }

  async pendingLodgingPull(): Promise<LodgingPull | null> {
    const stored = await this.getSetting<LodgingPull | false | null>('trip_lodging_pull', null)
    return stored && typeof stored === 'object' && Array.isArray(stored.rates) ? stored : null
  }

  private async stashLodgingPull(pull: LodgingPull | null): Promise<void> {
    // A cleared hold is false: a setting is never null.
    await this.putSetting('trip_lodging_pull', pull ?? false)
  }

  /**
   * The resortings.com page as a person pasted it (D55 (5)): read by the
   * parser and saved like a fetched one. A paste with nothing readable is a
   * refusal with the parser's reason.
   */
  async readLodgingPaste(text: string): Promise<LodgingRead> {
    return this.saveLodgingPage(text, 'pasted', RESORTINGS_URL)
  }

  /**
   * The same page fetched (D64 (7), proposed), weekly and on demand: only
   * while the household's weekly pull is switched on (and TRIP_FETCH is not
   * off). How it went is kept either way, so Data collection can say so.
   */
  async pullLodgingPage(options: { fetchImpl?: typeof fetch; enabled?: boolean } = {}): Promise<LodgingRead> {
    const enabled = options.enabled ?? (tripFetchEnabled() && (await this.lodgingPullOn()))
    if (!enabled) throw new EngineError('Reading resortings.com is switched off. Switch it on, or paste its prices-by-month page instead.')
    const failed = async (message: string): Promise<never> => {
      await this.noteTry('rates', false, message)
      throw new EngineError(message)
    }
    let page: { body: string; url: string }
    try {
      page = await fetchResortingsPage(options.fetchImpl ?? fetch)
    } catch (error) {
      return failed(`resortings.com could not be read: ${error instanceof Error ? error.message : String(error)}`)
    }
    const parsed = parseResortingsPrices(page.body)
    if (parsed.reason) {
      // Kept raw even when unreadable, so a fixed parser can read it again (D64 (1)).
      await this.landPull({ source: RESORTINGS_SOURCE, url: page.url, how: 'fetched', mediaType: mediaTypeOf(page.body), body: page.body, pulledOn: this.today() })
      return failed(`resortings.com was read, but ${parsed.reason.charAt(0).toLowerCase()}${parsed.reason.slice(1)}`)
    }
    const done = await this.saveLodgingPage(page.body, 'fetched', page.url)
    await this.noteTry('rates', true, null)
    return done
  }

  /** Whether Ballast reads resortings.com itself, weekly and on demand (D64 (7)). Off until the household switches it on. */
  async lodgingPullOn(): Promise<boolean> {
    return (await this.getSetting<boolean>('resortings_weekly_pull', false)) === true
  }

  async setLodgingPullOn(on: boolean): Promise<void> {
    await this.putSetting('resortings_weekly_pull', on)
  }

  private async saveLodgingPage(text: string, how: 'pasted' | 'fetched', url: string): Promise<LodgingRead> {
    const parsed = parseResortingsPrices(text)
    if (parsed.reason) throw new EngineError(parsed.reason)
    const fetchedOn = this.today()
    // The page is kept as it arrived before anything read from it is (D64 (1)).
    const pullId = await this.landPull({ source: RESORTINGS_SOURCE, url, how, mediaType: mediaTypeOf(text), body: text, pulledOn: fetchedOn })
    const pull: LodgingPull = {
      pullId,
      source: RESORTINGS_SOURCE,
      label: 'resortings.com',
      url: RESORTINGS_URL,
      basis: parsed.basis,
      rates: parsed.rates.map((r) => ({ ...r, fetchedOn, sourceUrl: RESORTINGS_URL })),
      fetchedOn,
    }
    for (const r of pull.rates) validateLodgingRate(r)
    return this.settleLodgingPull(pull)
  }

  /**
   * Save every rate but those that moved more than a fifth, which wait as one
   * question (`settleRates`). The newest read's question replaces an older
   * one: a rate that came back in line is no longer asked about.
   */
  private async settleLodgingPull(pull: LodgingPull): Promise<LodgingRead> {
    const settled = settleRates(pull.rates, await this.keptResortingsRates(), await this.declinedRates())
    const kept = await this.recordLodgingRates(settled.save, pull.pullId ?? null)
    const waiting = await this.pendingLodgingPull()
    if (settled.ask.length > 0) await this.stashLodgingPull({ ...pull, rates: settled.ask })
    else if (waiting) await this.stashLodgingPull(null)
    return { kept, swings: settled.swings, unchanged: kept === 0 && settled.swings.length === 0 }
  }

  /** "Use the new prices": the rates that moved are saved, and the question is gone. */
  async useMovedRates(): Promise<number> {
    const pull = await this.pendingLodgingPull()
    if (!pull) throw new EngineError('That question was already answered.')
    const kept = await this.recordLodgingRates(pull.rates, pull.pullId ?? null)
    await this.stashLodgingPull(null)
    return kept
  }

  /** "Keep the old ones": the saved rates stand, and the same figures are not asked about again. */
  async declineMovedRates(): Promise<void> {
    const pull = await this.pendingLodgingPull()
    if (!pull) throw new EngineError('That question was already answered.')
    const declined: DeclinedRate[] = pull.rates.map((r) => ({ stay: r.stay, period: r.period, periodStart: r.periodStart, nightlyCents: r.nightlyCents }))
    const keyOf = (r: DeclinedRate) => `${r.stay}|${r.period}|${r.periodStart}`
    const now = new Set(declined.map(keyOf))
    await this.putSetting('trip_lodging_declined', [...(await this.declinedRates()).filter((r) => !now.has(keyOf(r))), ...declined])
    await this.stashLodgingPull(null)
  }

  private async declinedRates(): Promise<DeclinedRate[]> {
    return this.getSetting<DeclinedRate[]>('trip_lodging_declined', [])
  }

  /** The kept resortings.com rates, as the domain compares them. */
  private async keptResortingsRates(): Promise<Pick<LodgingRate, 'stay' | 'period' | 'periodStart' | 'nightlyCents' | 'observedOn'>[]> {
    const rows = await this.db.select().from(lodgingRatesTable).where(eq(lodgingRatesTable.source, RESORTINGS_SOURCE))
    return rows.map((r) => ({ stay: r.stay, period: r.period === 'week' ? 'week' : 'month', periodStart: r.periodStart, nightlyCents: r.nightlyCents, observedOn: r.observedOn }))
  }

  /** The rates waiting for an answer, each beside the one saved now; empty when there is no question. */
  async pendingLodgingSwings(): Promise<RateSwing[]> {
    const pull = await this.pendingLodgingPull()
    return pull ? settleRates(pull.rates, await this.keptResortingsRates()).swings : []
  }

  // -- Disney's points charts (D66, proposed)

  /** Whether Ballast reads Disney's points charts itself, monthly and on demand (D66). Off until the household switches it on. */
  async pointsPullOn(): Promise<boolean> {
    return (await this.getSetting<boolean>('dvc_points_pull', false)) === true
  }

  async setPointsPullOn(on: boolean): Promise<void> {
    await this.putSetting('dvc_points_pull', on)
  }

  async pendingPointsPull(): Promise<PointsChartPull | null> {
    return parsePointsChartPull(await this.getSetting<unknown>('points_chart_pull', null))
  }

  /** The charts read and not saved: while one is being read, and after it when a check failed. A cleared hold is false: a setting is never null. */
  private async stashPointsPull(pull: PointsChartPull | null): Promise<void> {
    await this.putSetting('points_chart_pull', pull ?? false)
  }

  // -- the DVC availability calendar (D72, proposed)

  /**
   * Ask the DVC availability API once, plainly (dvc-api.ts), for a person
   * pressing the test on Data collection. A JSON answer is kept raw before
   * anything reads it (D64 (1)); a refusal is said, and nothing is kept, so
   * the page shows exactly what the API did with a plain request.
   */
  async testDvcApi(query: DvcCalendarQuery, options: { fetchImpl?: typeof fetch; enabled?: boolean } = {}): Promise<{ pullId: string; summary: DvcAvailabilitySummary }> {
    if (!(options.enabled ?? tripFetchEnabled())) throw new EngineError('Looking things up is switched off on this machine (TRIP_FETCH=off).')
    const kept = await this.askAndKeepDvc(dvcCalendarUrl(query), options.fetchImpl ?? fetch)
    return { pullId: kept.id, summary: dvcAvailabilitySummary(parseDvcAvailability(JSON.parse(kept.body))) }
  }

  /** One plain request (askDvcApi), its JSON answer kept raw before anything reads it. A refusal, a fault or a page that is not JSON throws why, and nothing is kept. */
  private async askAndKeepDvc(url: string, fetchImpl: typeof fetch): Promise<{ id: string; isNew: boolean; body: string }> {
    let answer: DvcApiAnswer
    try {
      answer = await askDvcApi(url, fetchImpl)
    } catch (error) {
      throw new EngineError(`The DVC API could not be reached: ${error instanceof Error ? error.message : String(error)}`)
    }
    if (!answer.ok) throw new EngineError(`The DVC API refused a plain request (HTTP ${answer.status}). Ballast asks only with its own name and no borrowed headers, so this is as far as it goes.`)
    if (answer.body.trim() === '' || mediaTypeOf(answer.body) !== 'application/json') {
      throw new EngineError(`The DVC API answered HTTP ${answer.status} with ${answer.contentType ?? 'no content type'}, not JSON, so nothing was kept.`)
    }
    const landed = await this.landPullNoting({ source: DVC_API_SOURCE, url, how: 'fetched', mediaType: 'application/json', body: answer.body, pulledOn: this.today() })
    return { ...landed, body: answer.body }
  }

  /** Whether Ballast asks the DVC API itself, weekly (D72, proposed). Off until the household switches it on under Data collection. */
  async dvcAvailabilityPullOn(): Promise<boolean> {
    return (await this.getSetting<boolean>('dvc_availability_weekly_pull', false)) === true
  }

  async setDvcAvailabilityPullOn(on: boolean): Promise<void> {
    await this.putSetting('dvc_availability_weekly_pull', on)
  }

  /** What the last pull did, or null before the first. */
  async lastDvcPullRun(): Promise<DvcPullRun | null> {
    return parseDvcPullRun(await this.getSetting<unknown>('dvc_availability_last_run', null))
  }

  /**
   * Whether the newest kept month-wide answer (DVC_MONTH_WIDE_NIGHTS nights
   * or more) lists each night (D74, proposed), read from its raw body each
   * time and never stored. Null when no month-wide answer is kept yet, or
   * the newest is not JSON.
   */
  async dvcMonthWideNightDetail(): Promise<{ pulledOn: CivilDate; nights: number; detail: DvcNightDetail } | null> {
    const rows = await this.db
      .select({ id: sourcePullsTable.id, url: sourcePullsTable.url })
      .from(sourcePullsTable)
      .where(eq(sourcePullsTable.source, DVC_API_SOURCE))
      .orderBy(desc(sourcePullsTable.createdAt))
      .limit(2000)
    const wide = rows.find((r) => {
      const stay = dvcStayOfUrl(r.url)
      return stay !== null && stay.nights >= DVC_MONTH_WIDE_NIGHTS
    })
    if (!wide) return null
    const pull = await this.sourcePull(wide.id)
    const stay = pull ? dvcStayOfUrl(pull.url) : null
    if (!pull || stay === null) return null
    try {
      return { pulledOn: pull.pulledOn, nights: stay.nights, detail: dvcNightDetail(JSON.parse(pull.body)) }
    } catch (error) {
      if (!(error instanceof SyntaxError)) throw error
      return null
    }
  }

  /**
   * The pull's plan as it stands today (D74, proposed): the household's
   * Trips horizon, a month at a time when the newest month-wide answer
   * listed each night, else a week at a time (`dvcPullPlan`).
   */
  async dvcPullPlanNow(options: { listsNights?: boolean } = {}): Promise<DvcPullPlan> {
    const listsNights = options.listsNights ?? ((await this.dvcMonthWideNightDetail())?.detail.listsNights === true)
    return dvcPullPlan(this.today(), await this.horizonMonths(), listsNights)
  }

  /**
   * The DVC pull (D72, D74 proposed): only while the household's switch is
   * on (and TRIP_FETCH is not off), over the plan above, from Monday's
   * schedule or "Pull now" (dvc-pull-runner.ts keeps two from running at
   * once). One request at a time, the plan's gap apart; a block already
   * kept in the last DVC_PULL_FRESH_DAYS days is not asked again. The first
   * refusal or fault stops the run, and why is kept with what it did and how
   * it asked (`DvcPullRun`), so Data collection can say it. Each answer is
   * kept raw before it is read. `blocks` and `listsNights` are for tests.
   */
  async pullDvcAvailability(
    options: { fetchImpl?: typeof fetch; enabled?: boolean; wait?: (ms: number) => Promise<void>; blocks?: number; listsNights?: boolean } = {},
  ): Promise<DvcPullRun> {
    const enabled = options.enabled ?? (tripFetchEnabled() && (await this.dvcAvailabilityPullOn()))
    if (!enabled) throw new EngineError('Asking the DVC API is switched off. Switch it on under Data collection first.')
    const fetchImpl = options.fetchImpl ?? fetch
    const wait = options.wait ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)))
    const today = this.today()
    const plan = await this.dvcPullPlanNow({ listsNights: options.listsNights })
    const blocks = options.blocks === undefined ? plan.blocks : plan.blocks.slice(0, options.blocks)
    const fresh = await this.db
      .select({ url: sourcePullsTable.url })
      .from(sourcePullsTable)
      .where(and(eq(sourcePullsTable.source, DVC_API_SOURCE), gte(sourcePullsTable.pulledOn, addDays(today, -DVC_PULL_FRESH_DAYS))))
    const freshUrls = new Set(fresh.map((r) => r.url))
    const run: DvcPullRun = { ranOn: today, shape: plan.shape, finishedAt: null, blocks: blocks.length, asked: 0, kept: 0, unchanged: 0, skipped: 0, stoppedBecause: null }
    for (const block of blocks) {
      const url = dvcCalendarUrl(block)
      if (freshUrls.has(url)) {
        run.skipped += 1
        continue
      }
      if (run.asked > 0) await wait(plan.gapMs)
      run.asked += 1
      try {
        const landed = await this.askAndKeepDvc(url, fetchImpl)
        if (landed.isNew) run.kept += 1
        else run.unchanged += 1
      } catch (error) {
        if (!(error instanceof EngineError)) throw error
        run.stoppedBecause = `Stopped at ${block.firstNight}: ${error.message}`
        break
      }
    }
    run.finishedAt = new Date().toISOString()
    await this.putSetting('dvc_availability_last_run', run)
    return run
  }

  /**
   * The kept DVC API answers whose nights touch a stretch, read again from
   * the raw layer, newest first, one per asked stay (the newest), for Find's
   * DVC hint. An answer that cannot be read is left out. Only the addresses
   * are read first, so only the answers needed are loaded.
   */
  /**
   * The room map (D75): every DVC room the kept answers list over the Trips
   * horizon, with the chart column it matched. Drawn each time from the raw
   * answers and the kept charts, the same way Find draws it; never stored.
   */
  /** The room map, worded for the Data collection page. */
  async dvcRoomMapRows(): Promise<RoomMapRow[]> {
    const [map, catalogue] = await Promise.all([this.dvcRoomMapNow(), this.resortCatalogue()])
    const names = new Map(catalogue.resorts.map((c) => [c.id, c.name]))
    return roomMapRows(map, (id) => names.get(id) ?? null)
  }

  async dvcRoomMapNow(): Promise<DvcRoom[]> {
    const today = this.today()
    const until = addMonths(today, await this.horizonMonths())
    const [answers, nightPoints, catalogue] = await Promise.all([
      this.dvcKeptAnswers({ from: today, to: until }),
      this.resortNightPoints({ from: today, to: addDays(until, 31) }),
      this.resortCatalogue(),
    ])
    return dvcRoomMap(answers, pointsIndex(nightPoints, catalogue.resorts), catalogueResortOfDvcCode)
  }

  async dvcKeptAnswers(range: { from: CivilDate; to: CivilDate }, limit: number = 60): Promise<DvcKeptAnswer[]> {
    const rows = await this.db
      .select({ id: sourcePullsTable.id, url: sourcePullsTable.url })
      .from(sourcePullsTable)
      .where(eq(sourcePullsTable.source, DVC_API_SOURCE))
      .orderBy(desc(sourcePullsTable.pulledOn), desc(sourcePullsTable.createdAt))
      .limit(2000)
    const seen = new Set<string>()
    const wanted: string[] = []
    for (const r of rows) {
      const stay = dvcStayOfUrl(r.url)
      if (stay === null || stay.nights === 0) continue
      if (compareDates(stay.lastNight, range.from) < 0 || compareDates(stay.firstNight, range.to) > 0) continue
      const key = `${stay.firstNight}|${stay.lastNight}`
      if (seen.has(key)) continue
      seen.add(key)
      wanted.push(r.id)
      if (wanted.length >= limit) break
    }
    const out: DvcKeptAnswer[] = []
    for (const id of wanted) {
      const pull = await this.sourcePull(id)
      if (!pull) continue
      const stay = dvcStayOfUrl(pull.url)
      if (stay === null) continue
      try {
        out.push({ pulledOn: pull.pulledOn, stay, read: parseDvcAvailability(JSON.parse(pull.body)) })
      } catch (error) {
        if (!(error instanceof TripDataError) && !(error instanceof SyntaxError)) throw error
      }
    }
    return out
  }

  /** The newest DVC API answer kept, read again from the raw layer, or null when there is none yet. */
  async latestDvcAvailability(): Promise<DvcLatestAnswer | null> {
    const [row] = await this.db
      .select({ id: sourcePullsTable.id })
      .from(sourcePullsTable)
      .where(eq(sourcePullsTable.source, DVC_API_SOURCE))
      .orderBy(desc(sourcePullsTable.createdAt))
      .limit(1)
    if (!row) return null
    const pull = await this.sourcePull(row.id)
    if (!pull) return null
    try {
      const json: unknown = JSON.parse(pull.body)
      const read = parseDvcAvailability(json)
      return { pulledOn: pull.pulledOn, url: pull.url, stay: dvcStayOfUrl(pull.url), summary: dvcAvailabilitySummary(read), read, nightDetail: dvcNightDetail(json), problem: null }
    } catch (error) {
      if (!(error instanceof TripDataError) && !(error instanceof SyntaxError)) throw error
      return { pulledOn: pull.pulledOn, url: pull.url, stay: dvcStayOfUrl(pull.url), summary: null, read: null, nightDetail: null, problem: error.message }
    }
  }

  /**
   * Read Disney's points charts (D66, proposed): every address in the seed
   * list, only while the household's monthly read is switched on (and
   * TRIP_FETCH is not off). Each PDF is kept raw first, then saved when it
   * passes its checks (`keepPointsPull`); a file whose bytes were already
   * pulled is not read again. One that failed a check waits, and is read
   * again from the same bytes next time, so a better reader reaches charts
   * Disney has not changed; the points saved before it stand. One chart
   * failing to download never stops the others.
   */
  async pullPointCharts(
    options: { fetchImpl?: typeof fetch; enabled?: boolean; addresses?: readonly PointChartAddress[] } = {},
  ): Promise<PointsRead> {
    const enabled = options.enabled ?? (tripFetchEnabled() && (await this.pointsPullOn()))
    if (!enabled) throw new EngineError("Reading Disney's points charts is switched off. Switch it on first.")
    const catalogue = await this.resortCatalogue()
    const held: HeldPointChart[] = []
    const failed: string[] = []
    const waiting = await this.pendingPointsPull()
    let read = 0
    let reread = 0
    let unchanged = 0
    for (const address of options.addresses ?? POINT_CHART_ADDRESSES) {
      let file: { bytes: Uint8Array; url: string }
      try {
        file = await fetchPointChart(address.url, options.fetchImpl ?? fetch)
      } catch (error) {
        failed.push(`${chartFileName(address.url)} ${error instanceof Error ? error.message : String(error)}`)
        continue
      }
      // The PDF is kept as it arrived before anything read from it is (D64 (1)).
      const landed = await this.landPullNoting({ source: POINTS_SOURCE, url: address.url, how: 'fetched', mediaType: 'application/pdf', body: pullBodyOfPdf(file.bytes), pulledOn: this.today() })
      // A file kept raw already is read again only while its chart still waits to be kept.
      const stillHeld = !landed.isNew && (waiting?.charts ?? []).some((c) => c.pullId === landed.id)
      if (!landed.isNew && !stillHeld) {
        unchanged += 1
        continue
      }
      if (stillHeld) reread += 1
      else read += 1
      const parsed = parsePointChart(address.kind, await readPdfItems(file.bytes).catch(() => []))
      held.push(heldChartSummary({ pullId: landed.id, url: address.url, kind: address.kind, resorts: [], failures: [] }, catalogue, parsed))
    }
    const downloaded = read + reread + unchanged
    await this.noteTry('points', downloaded > 0, failed.length === 0 ? null : `${failed.length} ${failed.length === 1 ? 'chart' : 'charts'} could not be downloaded: ${failed.slice(0, 3).join('; ')}.`)
    if (held.length === 0) return { read, reread, unchanged, failed, nights: 0, resorts: 0, leftOut: 0 }
    // A hold already waiting keeps its other charts; a chart read again replaces its earlier read.
    const charts = [...(waiting?.charts ?? []).filter((c) => !held.some((h) => h.url === c.url)), ...held]
    const pull: PointsChartPull = { heldOn: this.today(), charts }
    await this.stashPointsPull(pull)
    return { read, reread, unchanged, failed, ...(await this.keepPointsPull()) }
  }

  /**
   * Keep the held charts that passed every check (D66): each is read again
   * from its raw pull, its resorts matched again, and each matched resort's
   * nights written. The newest pull wins a night. A chart with a failed
   * check, or a resort no Ballast resort matches, is left out and counted;
   * the chart with the failed check goes on waiting to be read again.
   */
  private async keepPointsPull(): Promise<{ nights: number; resorts: number; leftOut: number }> {
    const pull = await this.pendingPointsPull()
    if (!pull) return { nights: 0, resorts: 0, leftOut: 0 }
    const refused: HeldPointChart[] = []
    const catalogue = await this.resortCatalogue()
    let nights = 0
    let resorts = 0
    let leftOut = 0
    const rows: (typeof resortNightPointsTable.$inferInsert)[] = []
    for (const chart of pull.charts) {
      if (!chartKeepable(chart)) {
        leftOut += Math.max(1, chart.resorts.length)
        refused.push(chart)
        continue
      }
      const raw = await this.sourcePull(chart.pullId)
      if (!raw || raw.mediaType !== 'application/pdf') {
        leftOut += chart.resorts.length
        continue
      }
      const parsed = parsePointChart(chart.kind, await readPdfItems(pdfBytesOfPull(raw.body)))
      if (parsed.failures.length > 0) {
        leftOut += Math.max(1, parsed.resorts.length)
        refused.push({ ...chart, failures: parsed.failures })
        continue
      }
      for (const r of parsed.resorts) {
        const resort = matchChartResort(r.sourceName, catalogue)
        if (!resort) {
          leftOut += 1
          continue
        }
        resorts += 1
        for (const n of r.nights) {
          rows.push({ resortId: resort.id, night: n.date, source: POINTS_SOURCE, chartKind: chart.kind, sourceName: r.sourceName, chartYear: r.year, points: n.points, pullId: raw.id, pulledOn: raw.pulledOn })
          nights += 1
        }
      }
    }
    if (rows.length > 0) {
      await this.db.transaction(async (tx) => {
        for (let i = 0; i < rows.length; i += 1000) {
          await tx
            .insert(resortNightPointsTable)
            .values(rows.slice(i, i + 1000))
            .onConflictDoUpdate({
              target: [resortNightPointsTable.resortId, resortNightPointsTable.night],
              set: {
                source: sql`excluded.source`,
                chartKind: sql`excluded.chart_kind`,
                sourceName: sql`excluded.source_name`,
                chartYear: sql`excluded.chart_year`,
                points: sql`excluded.points`,
                pullId: sql`excluded.pull_id`,
                pulledOn: sql`excluded.pulled_on`,
              },
              // The newest pull wins a night: an older chart kept later never replaces a newer one.
              setWhere: sql`${resortNightPointsTable.pulledOn} <= excluded.pulled_on`,
            })
        }
        const dates = rows.map((r) => r.night).sort()
        await this.recordTripChange(tx, {
          resort_night_points: { source: POINTS_SOURCE, nights, resorts, from: dates[0], to: dates[dates.length - 1], pull_ids: [...new Set(rows.map((r) => r.pullId))] },
        })
      })
    }
    await this.stashPointsPull(refused.length > 0 ? { ...pull, charts: refused } : null)
    return { nights, resorts, leftOut }
  }

  /** The kept points for every resort over a stretch of nights (D66). */
  async resortNightPoints(range: { from: CivilDate; to: CivilDate }): Promise<NightPoints[]> {
    return this.readOnce(this.alreadyRead.points, `${range.from}|${range.to}`, () => this.readResortNightPoints(range))
  }

  private async readResortNightPoints(range: { from: CivilDate; to: CivilDate }): Promise<NightPoints[]> {
    const rows = await this.db
      .select()
      .from(resortNightPointsTable)
      .where(and(gte(resortNightPointsTable.night, range.from), lte(resortNightPointsTable.night, range.to)))
      .orderBy(resortNightPointsTable.resortId, resortNightPointsTable.night)
    return rows.map((r) => ({ resortId: r.resortId, night: r.night, points: r.points, chartYear: r.chartYear, kind: r.chartKind === 'collection' ? 'collection' : 'dvc' }))
  }

  /** The kept points, indexed for nightCosts (D66). */
  async pointsShaping(range: { from: CivilDate; to: CivilDate }): Promise<PointsIndex> {
    return pointsIndex(await this.resortNightPoints(range), (await this.resortCatalogue()).resorts)
  }

  /** The nightly prices this household was quoted, newest first. */
  async lodgingQuotes(): Promise<LodgingQuote[]> {
    const rows = await this.db.select().from(lodgingQuotesTable).where(eq(lodgingQuotesTable.householdId, this.householdId))
    return rows
      .map((r) => ({ id: r.id, stay: r.stay, fromDate: r.fromDate, toDate: r.toDate, nightlyCents: r.nightlyCents, note: r.note, recordedOn: r.recordedOn }))
      .sort((a, b) => compareDates(b.recordedOn, a.recordedOn) || compareDates(a.fromDate, b.fromDate))
  }

  /** A price we were quoted for some nights: the most trusted figure for them (D55 (5)). */
  async typeLodgingQuote(input: { stay: string; fromDate: CivilDate; toDate: CivilDate; nightlyCents: Cents; note?: string }): Promise<LodgingQuote> {
    const quote = { stay: input.stay.trim(), fromDate: input.fromDate, toDate: input.toDate, nightlyCents: input.nightlyCents, note: (input.note ?? '').trim(), recordedOn: this.today() }
    validateLodgingQuote(quote)
    return this.db.transaction(async (tx) => {
      const [row] = await tx
        .insert(lodgingQuotesTable)
        .values({ householdId: this.householdId, ...quote })
        .returning()
      if (!row) throw new EngineError('Could not keep the quote')
      await this.recordLodgingQuoteChange(tx, { before: null, after: { ...quote, id: row.id } })
      return { ...quote, id: row.id }
    })
  }

  async removeLodgingQuote(id: Id): Promise<void> {
    await this.db.transaction(async (tx) => {
      const [row] = await tx
        .select()
        .from(lodgingQuotesTable)
        .where(and(eq(lodgingQuotesTable.id, id), eq(lodgingQuotesTable.householdId, this.householdId)))
      if (!row) throw new EngineError('No such quote in this household')
      await tx.delete(lodgingQuotesTable).where(eq(lodgingQuotesTable.id, id))
      await this.recordLodgingQuoteChange(tx, {
        before: { id: row.id, stay: row.stay, fromDate: row.fromDate, toDate: row.toDate, nightlyCents: row.nightlyCents, note: row.note, recordedOn: row.recordedOn },
        after: null,
      })
    })
  }

  private async recordLodgingQuoteChange(tx: Conn, payload: { before: LodgingQuote | null; after: LodgingQuote | null }): Promise<void> {
    await tx.insert(events).values({
      householdId: this.householdId,
      kind: 'lodging_quote_changed',
      occurredAt: this.today(),
      actorUserId: this.actorUserId,
      source: 'manual',
      payload,
    })
  }

  /** The drive from home, looked up without a trip (D55), kept where every trip from this home reads it. */
  async homeDrive(destination: TripDestination = 'wdw'): Promise<DriveEstimate | null> {
    return this.driveEstimate({ home: await this.homeLocation(), destination })
  }

  async recordHomeDrive(drive: DriveEstimate, destination: TripDestination = 'wdw'): Promise<void> {
    validateDriveEstimate(drive)
    const home = await this.homeLocation()
    if (!home) throw new EngineError('Set where home is first, under Trips.')
    if (!homeIsLocated(home)) throw new EngineError('Home has not been found on the map yet, so the drive cannot be measured. Save the address again under Trips.')
    await this.putSetting(driveSettingKey(home, destination), drive)
  }

  /**
   * "Read it" on a calendar source (D25). A feed is read by the iCal
   * parser; a PDF or a page, saved before only feeds could be, has no parser
   * and its days are typed. What was read is held for the person to look at; nothing is a day off until
   * they keep it.
   */
  async readSchoolCalendarSource(index: number, options: ReadDeps = {}): Promise<ReadOutcome> {
    const sources = await this.schoolCalendarSources()
    const source = sources[index]
    if (!source) throw new EngineError('No such calendar source.')
    const notes: string[] = []
    const fetchImpl = this.keepingRaw(options.fetchImpl ?? fetch)
    if (source.kind === 'ical') {
      try {
        const { items, shortEvents } = await fetchSchoolCalendarIcal(source.url, fetchImpl)
        if (items.length > 0) {
          // The first and last days of school set where each year runs, and a day that names a school day
          // (the end of a quarter, students return) is no day off (D59 (4), (6)).
          const split = splitSchoolYearDays(items)
          const leftOut = schoolLeftOutNote(shortEvents, split.schoolDays)
          await this.stashSchoolCalendar({
            label: source.label,
            source: 'ical',
            sourceUrl: source.url,
            schoolYear: null,
            items: split.daysOff,
            yearDays: split.yearDays,
            readOn: this.today(),
            notes: [
              `${source.label}: ${split.daysOff.length} ${split.daysOff.length === 1 ? 'day' : 'days'} off read from the feed${schoolYearDaysNote(split.yearDays)}.`,
              ...(leftOut ? [leftOut] : []),
            ],
          })
          return { ok: true, count: items.length }
        }
        notes.push(`${source.label}: nothing in the feed read as a day off.`)
      } catch (error) {
        notes.push(`${source.label}: ${(error as Error).message}`)
      }
    } else {
      notes.push(`${source.label}: a ${source.kind === 'pdf' ? 'PDF' : 'web page'} cannot be read. Type the days off, or link the district's calendar feed.`)
    }
    await this.stashSchoolCalendar(null)
    return { ok: false, notes }
  }

  async pendingSchoolCalendar(): Promise<SchoolCalendarPending | null> {
    const stored = await this.getSetting<SchoolCalendarPending | false | null>('trip_school_calendar_read', null)
    return stored && typeof stored === 'object' && Array.isArray(stored.items) ? stored : null
  }

  /** Hold a read calendar for the person to look at. A cleared hold is stored as false: a setting's value is never null. */
  async stashSchoolCalendar(pending: SchoolCalendarPending | null): Promise<void> {
    await this.putSetting('trip_school_calendar_read', pending ?? false)
  }

  /** "Keep these": the held calendar becomes days off with its source and link, and the hold is cleared. */
  async keepSchoolCalendar(): Promise<{ added: number; removed: number; yearDays: number }> {
    const pending = await this.pendingSchoolCalendar()
    if (!pending) throw new EngineError('There is nothing waiting to be kept.')
    // A hold from before D59 has its first and last days of school among the days off: split them now.
    const split = pending.yearDays ? { daysOff: pending.items, yearDays: pending.yearDays } : splitSchoolYearDays(pending.items)
    const done = await this.importSchoolCalendar({ items: split.daysOff, source: pending.source, sourceUrl: pending.sourceUrl, schoolYear: pending.schoolYear, yearDays: split.yearDays })
    await this.stashSchoolCalendar(null)
    return done
  }

  // -- DVC listings (D26): reference data, household-independent, written only here

  async dvcListings(from: CivilDate, to: CivilDate): Promise<DvcListing[]> {
    const rows = await this.db
      .select()
      .from(dvcListingsTable)
      .where(and(gte(dvcListingsTable.checkIn, from), lte(dvcListingsTable.checkIn, to)))
      .orderBy(dvcListingsTable.checkIn, dvcListingsTable.resort, dvcListingsTable.room, dvcListingsTable.nights, dvcListingsTable.source)
    return rows.map(toDvcListing)
  }

  /**
   * Keep what a broker had, one row per source, resort, room, check-in and
   * nights; the same room seen again from the same source updates its
   * price, points and the day it was seen. Recorded in the log once per
   * pull: which source, how many rooms. Never a trip line: the lodging
   * figure stays what a person typed.
   */
  async recordDvcListings(listings: ParsedListings['listings'], meta: { source: string; sourceUrl: string; seenOn: CivilDate; pullId?: string | null }): Promise<number> {
    for (const l of listings) validateDvcListing(l)
    if (listings.length === 0) return 0
    if (!meta.source.trim() || !/^https?:\/\//.test(meta.sourceUrl)) throw new EngineError('A listing needs to say where it came from.')
    await this.db.transaction(async (tx) => {
      for (const l of listings) {
        await tx
          .insert(dvcListingsTable)
          .values({ source: meta.source, resort: l.resort.trim(), room: l.room.trim(), checkIn: l.checkIn, nights: l.nights, points: l.points, priceCents: l.priceCents, sourceUrl: meta.sourceUrl, seenOn: meta.seenOn, pullId: meta.pullId ?? null })
          .onConflictDoUpdate({
            target: [dvcListingsTable.source, dvcListingsTable.resort, dvcListingsTable.room, dvcListingsTable.checkIn, dvcListingsTable.nights],
            set: { points: l.points, priceCents: l.priceCents, sourceUrl: meta.sourceUrl, seenOn: meta.seenOn, pullId: meta.pullId ?? null },
          })
      }
      const dates = listings.map((l) => l.checkIn).sort()
      await this.recordTripChange(tx, {
        dvc_listings: { source: meta.source, source_url: meta.sourceUrl, count: listings.length, from: dates[0], to: dates[dates.length - 1], seen_on: meta.seenOn },
      })
    })
    return listings.length
  }

  /**
   * "Check what DVC brokers have" (D26): the broker sources in order
   * for the trip's dates two days either side. What came back is held for the person to look at.
   */
  async checkDvcListings(tripId: Id, options: ReadDeps = {}): Promise<ReadOutcome> {
    const trip = await this.tripInHousehold(this.db, tripId)
    const window = listingWindow(trip)
    const fetchImpl = options.fetchImpl ?? fetch
    const pulled = await pullDvcListings(window, fetchImpl)
    if (pulled.source && pulled.url) {
      // The page is kept as it arrived before anything read from it is (D64 (1)).
      const pullId = pulled.body === null ? undefined : await this.landPull({ source: pulled.source.key, url: pulled.url, how: 'fetched', mediaType: mediaTypeOf(pulled.body), body: pulled.body, pulledOn: this.today() })
      await this.stashDvcPull({ source: pulled.source.key, label: pulled.source.label, url: pulled.url, from: window.from, to: window.to, listings: pulled.listings, seenOn: this.today(), notes: pulled.notes, pullId })
      return { ok: true, count: pulled.listings.length }
    }
    await this.stashDvcPull(null)
    return { ok: false, notes: pulled.notes }
  }

  async pendingDvcPull(): Promise<DvcPull | null> {
    const stored = await this.getSetting<DvcPull | false | null>('trip_dvc_pull', null)
    return stored && typeof stored === 'object' && Array.isArray(stored.listings) ? stored : null
  }

  async stashDvcPull(pull: DvcPull | null): Promise<void> {
    await this.putSetting('trip_dvc_pull', pull ?? false)
  }

  /** "Keep these": the held listings become dated facts, and the hold is cleared. */
  async keepDvcPull(): Promise<number> {
    const pull = await this.pendingDvcPull()
    if (!pull) throw new EngineError('There is nothing waiting to be kept.')
    const kept = await this.recordDvcListings(pull.listings, { source: pull.source, sourceUrl: pull.url, seenOn: pull.seenOn, pullId: pull.pullId ?? null })
    await this.stashDvcPull(null)
    return kept
  }

  // -- Ballast's own park data (D28-D29): reference data, household-independent, written only here
  //
  // Every read of reference data (here, crowd levels, lodging rates, DVC listings) says its order, on the
  // table's own key: without one Postgres hands rows back in whatever order they sit on disk, which a
  // write elsewhere can change, and a "newest wins" tie would then go to whichever row came first.

  async parkWeather(range: { from: CivilDate; to: CivilDate }, destination: TripDestination = 'wdw'): Promise<ParkWeather[]> {
    const rows = await this.db
      .select()
      .from(parkWeatherTable)
      .where(and(eq(parkWeatherTable.destination, destination), gte(parkWeatherTable.date, range.from), lte(parkWeatherTable.date, range.to)))
      .orderBy(parkWeatherTable.date, parkWeatherTable.horizon)
    return rows.map(toParkWeather)
  }

  /** Keep a pull's days, one row per date and horizon; the same horizon again for a date replaces its figures. */
  async recordParkWeather(rows: readonly ParsedWeatherDay[], meta: { destination: TripDestination; horizon: WeatherHorizon; source: string; fetchedOn: CivilDate }): Promise<number> {
    for (const r of rows) validateParkWeather({ ...r, horizon: meta.horizon, source: meta.source })
    if (rows.length === 0) return 0
    await this.db.transaction(async (tx) => {
      for (const r of rows) {
        await tx
          .insert(parkWeatherTable)
          .values({ destination: meta.destination, date: r.date, highF: r.highF, lowF: r.lowF, precipChance: r.precipChance, horizon: meta.horizon, source: meta.source, fetchedOn: meta.fetchedOn })
          .onConflictDoUpdate({
            target: [parkWeatherTable.destination, parkWeatherTable.date, parkWeatherTable.horizon],
            set: { highF: r.highF, lowF: r.lowF, precipChance: r.precipChance, source: meta.source, fetchedOn: meta.fetchedOn },
          })
      }
    })
    return rows.length
  }

  /** The forecast hour by hour, for the dates it reaches: what a park's own open hours are judged on. */
  async hourlyWeather(range: { from: CivilDate; to: CivilDate }, destination: TripDestination = 'wdw'): Promise<ParkHourlyWeather[]> {
    const t = parkWeatherHoursTable
    const rows = await this.db
      .select()
      .from(t)
      .where(and(eq(t.destination, destination), gte(t.date, range.from), lte(t.date, range.to)))
      .orderBy(t.date)
    return rows.map((r) => ({ date: r.date, tempsF: r.tempsF, rainRuns: rainRunsFrom(r.rain), chances: r.chances, fetchedOn: r.fetchedOn }))
  }

  /** Keep a forecast's hours, one row a date; a later read replaces them. */
  async recordHourlyWeather(rows: readonly HourlyWeather[], meta: { destination: TripDestination; source: string; fetchedOn: CivilDate }): Promise<number> {
    if (rows.length === 0) return 0
    await this.db.transaction(async (tx) => {
      for (const r of rows) {
        const facts = { tempsF: [...r.tempsF], rain: r.rainRuns.flat(), chances: r.chances ? [...r.chances] : null, source: meta.source, fetchedOn: meta.fetchedOn }
        await tx
          .insert(parkWeatherHoursTable)
          .values({ destination: meta.destination, date: r.date, ...facts })
          .onConflictDoUpdate({ target: [parkWeatherHoursTable.destination, parkWeatherHoursTable.date], set: facts })
      }
    })
    return rows.length
  }

  async parkHours(range: { from: CivilDate; to: CivilDate }, destination: TripDestination = 'wdw'): Promise<ParkHours[]> {
    const rows = await this.db
      .select()
      .from(parkHoursTable)
      .where(and(eq(parkHoursTable.destination, destination), gte(parkHoursTable.date, range.from), lte(parkHoursTable.date, range.to)))
      .orderBy(parkHoursTable.date, parkHoursTable.park)
    return rows.map(toParkHours)
  }

  /** Keep a park's schedule, one row per park and date; a later pull replaces the day's times. */
  async recordParkHours(rows: readonly ParsedParkHours[], meta: { destination: TripDestination; park: TripPark; source: string; fetchedOn: CivilDate }): Promise<number> {
    for (const r of rows) validateParkHours({ ...r, park: meta.park, source: meta.source })
    if (rows.length === 0) return 0
    await this.db.transaction(async (tx) => {
      for (const r of rows) {
        await tx
          .insert(parkHoursTable)
          .values({ destination: meta.destination, park: meta.park, date: r.date, opens: r.opens, closes: r.closes, earlyEntry: r.earlyEntry, extendedEvening: r.extendedEvening, source: meta.source, fetchedOn: meta.fetchedOn })
          .onConflictDoUpdate({
            target: [parkHoursTable.destination, parkHoursTable.park, parkHoursTable.date],
            set: { opens: r.opens, closes: r.closes, earlyEntry: r.earlyEntry, extendedEvening: r.extendedEvening, source: meta.source, fetchedOn: meta.fetchedOn },
          })
      }
    })
    return rows.length
  }

  /** Keep what a poll saw. The same posting (source, park, ride, its own timestamp) seen again is nothing; the count is what was new. */
  async recordWaitObservations(observations: readonly WaitObservation[]): Promise<number> {
    for (const o of observations) validateWaitObservation(o)
    if (observations.length === 0) return 0
    let inserted = 0
    await this.db.transaction(async (tx) => {
      for (const o of observations) {
        const rows = await tx
          .insert(waitObservationsTable)
          .values({ source: o.source, parkId: o.parkId, parkName: o.parkName, rideId: o.rideId, rideName: o.rideName, isOpen: o.isOpen, waitMinutes: o.waitMinutes, observedAt: new Date(o.observedAt) })
          .onConflictDoNothing({ target: [waitObservationsTable.source, waitObservationsTable.parkId, waitObservationsTable.rideId, waitObservationsTable.observedAt] })
          .returning({ id: waitObservationsTable.id })
        inserted += rows.length
      }
    })
    return inserted
  }

  /**
   * The household's own wait history, a day at a time: for each park and
   * date (the park's own clock), the mean posted wait across open rides and
   * how many postings that was. This is the one place a figure is worked
   * out in SQL: a mean over a table with a row per ride per few minutes is
   * too big to read into memory, and the shape it returns is the same one
   * the domain's summariseWaits produces from raw rows. Everything from
   * here on -- the month-day averaging and the 1-10 ranking -- is the
   * domain's (indexWaitHistory).
   */
  async waitHistory(args: { park?: string; window?: { from: string; to: string } } = {}, destination: TripDestination = 'wdw'): Promise<WaitDaySummary[]> {
    const t = waitObservationsTable
    // The park's clock is a constant of the destination, never typed, so it goes in as a literal: as a bind
    // parameter Postgres would not see the SELECT and GROUP BY expressions as the same one.
    const tz = sql.raw(`'${DESTINATIONS[destination].timezone.replace(/[^A-Za-z_/]/g, '')}'`)
    const day = sql<string>`(${t.observedAt} at time zone ${tz})::date`
    const conditions = [eq(t.isOpen, true), isNotNull(t.waitMinutes)]
    if (args.park) conditions.push(eq(t.parkName, args.park))
    if (args.window) {
      const md = sql`to_char(${t.observedAt} at time zone ${tz}, 'MM-DD')`
      // A window that wraps the new year ("12-20" to "01-05") is two stretches.
      conditions.push(args.window.from <= args.window.to ? sql`${md} between ${args.window.from} and ${args.window.to}` : sql`(${md} >= ${args.window.from} or ${md} <= ${args.window.to})`)
    }
    const rows = await this.db
      .select({ parkName: t.parkName, date: day, mean: sql<string>`avg(${t.waitMinutes})`, observations: count() })
      .from(t)
      .where(and(...conditions))
      .groupBy(t.parkName, day)
      .orderBy(t.parkName, day)
    return rows.map((r) => ({ parkName: r.parkName, date: String(r.date).slice(0, 10), meanWaitMinutes: Number(r.mean), observations: Number(r.observations) }))
  }

  /** The names Queue-Times files the four parks under, and so the names the wait history is kept under. */
  waitParkNames(): WaitParkNames {
    return QUEUE_TIMES_PARKS
  }

  /** The park ids the hours feed knows the four parks by, found once and kept (park_hours_ids). */
  async themeParkIds(destination: TripDestination = 'wdw'): Promise<ResolvedPark[] | null> {
    const stored = await this.getSetting<Record<string, ResolvedPark[]> | null>('park_hours_ids', null)
    const list = stored && typeof stored === 'object' ? stored[destination] : null
    return Array.isArray(list) && list.length > 0 ? list : null
  }

  private async keepThemeParkIds(destination: TripDestination, parks: ResolvedPark[]): Promise<void> {
    const stored = await this.getSetting<Record<string, ResolvedPark[]>>('park_hours_ids', {})
    await this.putSetting('park_hours_ids', { ...(stored && typeof stored === 'object' ? stored : {}), [destination]: parks })
  }

  /** The newest day something in the wait history was posted, for the age the calendar shows. */
  private async waitHistoryAsOf(): Promise<CivilDate | null> {
    const [row] = await this.db.select({ latest: sql<string | null>`max(${waitObservationsTable.observedAt})` }).from(waitObservationsTable)
    return row?.latest ? (new Date(row.latest).toISOString().slice(0, 10) as CivilDate) : null
  }

  /**
   * Everything "how busy" can draw on for a stretch of dates (D28): typed
   * and fetched crowd levels, the outlook, and the household's own wait
   * history indexed once. The choosing is busynessFor's.
   */
  async busynessSources(range: { from: CivilDate; to: CivilDate }, destination: TripDestination = 'wdw'): Promise<BusynessSources> {
    const [crowdLevels, measured, waits] = await Promise.all([
      this.crowdLevels(destination, range.from, range.to),
      this.readOnce(this.alreadyRead.measured, destination, () => this.measuredCrowds(destination)),
      // The whole wait history, whatever the dates: read once for a page, however many months it draws.
      this.readOnce(this.alreadyRead.waits, destination, () => this.waitSources(destination)),
    ])
    return busynessSources(crowdLevels, { outlook: crowdLevels.filter((l) => l.source === PARKY_SOURCE || l.source === OUTLOOK_SOURCE), measured, ...waits })
  }

  /** What each park measured over the past year, for the dates nothing forecasts. */
  private async measuredCrowds(destination: TripDestination): Promise<MeasuredLevels> {
    const today = this.today()
    return measuredLevels(await this.crowdLevels(destination, addDays(today, -YEAR_BACK_DAYS), today))
  }

  /**
   * The past year's measured crowd levels, for Disney's and Universal's
   * parks: a page a park and month, about ninety the first time and a few a
   * week after that, one at a time with a pause between. Kept beside the
   * outlook, since it is the same calendar.
   */
  async fillMeasuredCrowds(options: ParkFetchDeps & { pauseMs?: number; onPage?: (pages: number, of: number) => void } = {}): Promise<{ kept: number; pages: number; notes: string[] }> {
    const destination: TripDestination = 'wdw'
    const fetchImpl = this.keepingRaw(options.fetchImpl ?? fetch)
    const today = this.today()
    const done = { kept: 0, pages: 0, notes: [] as string[] }
    const c = crowdLevelsTable
    const month = sql<string>`to_char(${c.date}, 'YYYY-MM')`
    const read = await this.db
      .select({ park: c.park, month, on: sql<string>`max(${c.fetchedOn})::text` })
      .from(c)
      .where(and(eq(c.destination, destination), eq(c.source, OUTLOOK_SOURCE)))
      .groupBy(c.park, month)
    const universal = UNIVERSAL_PARKS.map((park) => ({ park, id: UNIVERSAL_PARK_IDS[park].queueTimes }))
    const parks = [...(await this.waitParks(fetchImpl, done.notes)), ...universal].map((park) => ({
      park,
      months: measuredMonthsToRead(today, new Map(read.filter((r) => r.park === park.park).map((r) => [r.month, r.on]))),
    }))
    const of = parks.reduce((sum, p) => sum + p.months.length, 0)
    for (const { park, months } of parks) {
      const rows: ParsedCrowdLevel[] = []
      for (const m of months) {
        if (done.pages > 0) await new Promise((resolve) => setTimeout(resolve, options.pauseMs ?? 1000))
        done.pages += 1
        options.onPage?.(done.pages, of)
        try {
          const got = await fetchCrowdMonth(park, m, fetchImpl)
          if (got.reason) done.notes.push(`Past crowds, ${PARK_LABELS[park.park]}: ${got.reason}`)
          rows.push(...got.rows)
        } catch (error) {
          done.notes.push(`Past crowds, ${PARK_LABELS[park.park]}: ${error instanceof Error ? error.message : String(error)}`)
          break
        }
      }
      try {
        done.kept += await this.recordCrowdLevels(rows, { destination, source: OUTLOOK_SOURCE, fetchedOn: today })
      } catch (error) {
        if (!(error instanceof EngineError)) throw error
        done.notes.push(`Past crowds, ${PARK_LABELS[park.park]}: ${error.message}`)
      }
    }
    return done
  }

  private async waitSources(destination: TripDestination): Promise<Pick<BusynessSources, 'waitHistory' | 'waitParkNames' | 'waitHistoryAsOf'>> {
    const [summaries, waitParkNames, waitHistoryAsOf] = await Promise.all([this.waitHistory({}, destination), this.waitParkNames(), this.waitHistoryAsOf()])
    return { waitHistory: indexWaitHistory(summaries), waitParkNames, waitHistoryAsOf }
  }

  /**
   * "Refresh park data" and the nightly jobs (D28-D29): the forecast, the
   * seasonal outlook, what is typical (when what is stored is a month old or
   * missing), the four parks' hours for the months ahead, and the crowd
   * outlook. Reference data, so it is stored as it arrives and the screen
   * shows the day it was fetched. Each source's failure is a line, never an
   * exception; a park the hours feed does not name is said out loud.
   * `duringDay` with the weather reads only the forecast again: a new one is
   * made every six hours, and the rest changes once a day at most.
   */
  async refreshParkData(options: ParkFetchDeps & { destination?: TripDestination; parts?: ('weather' | 'hours' | 'outlook')[]; duringDay?: boolean } = {}): Promise<ParkDataRefresh> {
    const destination = options.destination ?? 'wdw'
    const plainFetch = options.fetchImpl ?? fetch
    const fetchImpl = this.keepingRaw(plainFetch)
    const parts = options.parts ?? ['weather', 'hours', 'outlook']
    const today = this.today()
    const done: ParkDataRefresh = {
      weather: 0,
      weatherByHorizon: { forecast: 0, subseasonal: 0, normal: 0 },
      typicalKept: false,
      hours: 0,
      outlook: 0,
      notes: [],
    }
    const note = (line: string) => done.notes.push(line)
    const problemsSince = (from: number) => (done.notes.length > from ? done.notes.slice(from).join(' ') : null)
    const keptWeather = (horizon: WeatherHorizon, count: number) => {
      done.weather += count
      done.weatherByHorizon[horizon] += count
    }

    if (parts.includes('weather')) {
      // A read during the day is not kept raw: it changes every six hours, and the night's is.
      const read = options.duringDay ? plainFetch : fetchImpl
      const said = (error: unknown) => (error instanceof Error ? error.message : String(error))
      // Two sources, each on its own: one that fails never costs the other's days.
      const [runs, service] = await Promise.all([
        fetchForecast(destination, read).catch((error: unknown) => ({ days: { rows: [], reason: said(error) }, hourly: [], rainReason: null })),
        fetchWeatherServiceHours(destination, read).catch((error: unknown) => ({ rows: [], reason: said(error) })),
      ])
      if (runs.days.reason) note(`Forecast: ${runs.days.reason}`)
      else if (runs.rainReason) note(`Chance of rain: ${runs.rainReason}`)
      if (service.reason) note(`Forecast for the week ahead: ${service.reason}`)
      const best = bestForecast({ days: runs.days.rows, hourly: runs.hourly }, service.rows)
      for (const source of [WEATHER_SERVICE_SOURCE, OPEN_METEO_SOURCE]) {
        const days = best.filter((d) => d.source === source)
        keptWeather('forecast', await this.recordParkWeather(days, { destination, horizon: 'forecast', source, fetchedOn: today }))
        await this.recordHourlyWeather(days.map((d) => d.hourly), { destination, source, fetchedOn: today })
      }
    }
    if (parts.includes('weather') && !options.duringDay) {
      try {
        const got = await fetchSubseasonal(destination, fetchImpl)
        if (got.reason) note(`Seasonal outlook: ${got.reason}`)
        else keptWeather('subseasonal', await this.recordParkWeather(got.rows, { destination, horizon: 'subseasonal', source: OPEN_METEO_SOURCE, fetchedOn: today }))
      } catch (error) {
        note(`Seasonal outlook: ${(error as Error).message}`)
      }
      if (await this.normalsNeedRefresh(destination, today)) {
        try {
          const got = await fetchArchive(destination, today, fetchImpl)
          if (got.reason) note(`Typical for the date: ${got.reason}`)
          else {
            const normals = normalsForDates(normalsFromArchive(got.rows), today, addMonths(today, 18))
            if (normals.length === 0) note('Typical for the date: the archive answered, but no day in it could be averaged.')
            keptWeather('normal', await this.recordParkWeather(normals, { destination, horizon: 'normal', source: OPEN_METEO_SOURCE, fetchedOn: today }))
          }
        } catch (error) {
          note(`Typical for the date: ${(error as Error).message}`)
        }
      } else done.typicalKept = true
      await this.noteTry('weather', done.weatherByHorizon.forecast > 0, problemsSince(0))
    }

    if (parts.includes('hours')) {
      const before = done.notes.length
      try {
        let parks = await this.themeParkIds(destination)
        if (!parks) {
          const found = await fetchThemeParksChildren(destination, fetchImpl)
          if (found.missing.length > 0) {
            const line = `Park hours: the park service did not list ${found.missing.map((p) => PARK_LABELS[p]).join(', ')} under ${DESTINATIONS[destination].label}.`
            console.error(`[park-data] ${line}`)
            note(line)
          }
          if (found.rows.length > 0) {
            parks = found.rows
            await this.keepThemeParkIds(destination, parks)
          } else note(`Park hours: ${found.reason ?? 'no parks found'}`)
        }
        const universal = UNIVERSAL_PARKS.map((park) => ({ park, id: UNIVERSAL_PARK_IDS[park].themeParks }))
        for (const park of [...(parks ?? []), ...universal]) {
          try {
            const got = await fetchThemeParksHours(park.id, today, fetchImpl)
            if (got.reason) {
              note(`${PARK_LABELS[park.park]} hours: ${got.reason}`)
              continue
            }
            if (got.stopped) note(`${PARK_LABELS[park.park]} hours: ${got.stopped}`)
            const horizon = addDays(today, HOURS_DAYS_AHEAD)
            const rows = got.rows.filter((r) => compareDates(r.date, today) >= 0 && compareDates(r.date, horizon) <= 0)
            done.hours += await this.recordParkHours(rows, { destination, park: park.park, source: THEMEPARKS_SOURCE, fetchedOn: today })
          } catch (error) {
            note(`${PARK_LABELS[park.park]} hours: ${(error as Error).message}`)
          }
        }
      } catch (error) {
        note(`Park hours: ${(error as Error).message}`)
      }
      await this.noteTry('hours', done.hours > 0, problemsSince(before))
    }

    if (parts.includes('outlook')) {
      const before = done.notes.length
      let forecast = 0
      for (const park of CROWD_PARKS) {
        try {
          const got = await fetchParkyCrowds(park, fetchImpl)
          if (got.reason) note(`Crowd forecast, ${PARK_LABELS[park]}: ${got.reason}`)
          else forecast += await this.recordCrowdLevels(got.rows, { destination, source: PARKY_SOURCE, fetchedOn: today })
        } catch (error) {
          note(`Crowd forecast, ${PARK_LABELS[park]}: ${error instanceof Error ? error.message : String(error)}`)
        }
      }
      done.outlook += forecast
      await this.noteTry('forecast', forecast > 0, problemsSince(before))
      const beforeOutlook = done.notes.length
      try {
        for (const park of await this.waitParks(fetchImpl, done.notes)) {
          try {
            const got = await fetchCrowdOutlook(park, today, fetchImpl)
            if (got.reason) note(`Crowd outlook, ${PARK_LABELS[park.park]}: ${got.reason}`)
            else done.outlook += await this.recordCrowdLevels(got.rows, { destination, source: OUTLOOK_SOURCE, fetchedOn: today })
          } catch (error) {
            note(`Crowd outlook, ${PARK_LABELS[park.park]}: ${(error as Error).message}`)
          }
        }
      } catch (error) {
        note(`Crowd outlook: ${(error as Error).message}`)
      }
      await this.noteTry('outlook', done.outlook > forecast, problemsSince(beforeOutlook))
    }
    return done
  }

  /**
   * What has actually arrived from each source, for Data collection and for
   * the catch-up at start: how far it reaches and when it last came. Null
   * dates say nothing has ever arrived.
   */
  async parkDataArrived(destination: TripDestination = 'wdw'): Promise<ParkDataArrived> {
    const c = crowdLevelsTable
    const newest = async (source: string) => {
      const [row] = await this.db
        .select({ reaches: sql<string | null>`max(${c.date})::text`, fetchedOn: sql<string | null>`max(${c.fetchedOn})::text` })
        .from(c)
        .where(and(eq(c.destination, destination), eq(c.source, source)))
      return { reaches: row?.reaches ?? null, fetchedOn: row?.fetchedOn ?? null }
    }
    const w = parkWeatherTable
    const h = parkHoursTable
    const [[weather], [hours], forecast, outlook, calendar, [waits], [past]] = await Promise.all([
      this.db
        .select({
          reaches: sql<string | null>`max(${w.date})::text`,
          fetchedOn: sql<string | null>`max(${w.fetchedOn})::text`,
          rainOwed: sql<boolean>`count(*) filter (where ${w.date} >= ${this.today()}) > 0 and (count(${w.precipChance}) filter (where ${w.date} >= ${this.today()}) = 0 or not exists (select 1 from ${parkWeatherHoursTable} where ${parkWeatherHoursTable.destination} = ${destination} and ${parkWeatherHoursTable.date} >= ${this.today()}))`,
        })
        .from(w)
        .where(and(eq(w.destination, destination), eq(w.horizon, 'forecast'))),
      this.db
        .select({ reaches: sql<string | null>`max(${h.date})::text`, fetchedOn: sql<string | null>`max(${h.fetchedOn})::text` })
        .from(h)
        .where(eq(h.destination, destination)),
      newest(PARKY_SOURCE),
      newest(OUTLOOK_SOURCE),
      newest('thrill_data'),
      this.db.select({ latest: sql<string | null>`max(${waitObservationsTable.observedAt})`, postings: count() }).from(waitObservationsTable),
      this.db
        .select({ from: sql<string | null>`min(${c.date})::text`, to: sql<string | null>`max(${c.date})::text`, parks: sql<number>`count(distinct ${c.park})::int` })
        .from(c)
        .where(and(eq(c.destination, destination), eq(c.source, OUTLOOK_SOURCE), sql`${c.fetchedOn} > ${c.date}`)),
    ])
    const tried = await this.getSetting<CrowdCalendarTry | null>('crowd_calendar_try', null)
    return {
      calendarProblem: tried?.problem ? tried : null,
      weather: { reaches: weather?.reaches ?? null, fetchedOn: weather?.fetchedOn ?? null },
      rainOwed: weather?.rainOwed ?? false,
      hours: { reaches: hours?.reaches ?? null, fetchedOn: hours?.fetchedOn ?? null },
      forecast,
      outlook,
      past: { from: past?.from ?? null, to: past?.to ?? null, parks: past?.parks ?? 0 },
      calendar,
      waits: { latest: waits?.latest ? new Date(waits.latest) : null, postings: waits?.postings ?? 0 },
    }
  }

  /**
   * Every source Data collection lists, with how it is doing (`sourceHealth`).
   * One place decides, so the page's headline and its rows cannot disagree.
   */
  async dataSources(): Promise<DataSourceRow[]> {
    const today = this.today()
    const latest = async (table: typeof lodgingRatesTable | typeof resortNightPointsTable) => {
      const [reaches, arrivedOn] = table === lodgingRatesTable ? [lodgingRatesTable.periodStart, lodgingRatesTable.fetchedOn] : [resortNightPointsTable.night, resortNightPointsTable.pulledOn]
      const [row] = await this.db.select({ reaches: sql<string | null>`max(${reaches})::text`, arrivedOn: sql<string | null>`max(${arrivedOn})::text` }).from(table)
      return { reaches: row?.reaches ?? null, arrivedOn: row?.arrivedOn ?? null }
    }
    const [arrived, triedWeather, triedHours, triedForecast, triedOutlook, triedRates, triedPoints, rates, points, ratesOn, pointsOn, dvcOn, dvcRun, [dvcAnswer], crowdTry] = await Promise.all([
      this.parkDataArrived(),
      this.sourceTry('weather'),
      this.sourceTry('hours'),
      this.sourceTry('forecast'),
      this.sourceTry('outlook'),
      this.sourceTry('rates'),
      this.sourceTry('points'),
      latest(lodgingRatesTable),
      latest(resortNightPointsTable),
      this.lodgingPullOn(),
      this.pointsPullOn(),
      this.dvcAvailabilityPullOn(),
      this.lastDvcPullRun(),
      this.db.select({ pulledOn: sql<string | null>`max(${sourcePullsTable.pulledOn})::text` }).from(sourcePullsTable).where(eq(sourcePullsTable.source, DVC_API_SOURCE)),
      this.getSetting<CrowdCalendarTry | null>('crowd_calendar_try', null),
    ])
    const parks = parkDataFetchEnabled()
    const trips = tripFetchEnabled()
    const row = (key: DataSourceKey, reaches: CivilDate | null, facts: Omit<SourceFacts, 'everyDays'>): DataSourceRow => ({
      key,
      reaches,
      health: sourceHealth({ ...facts, everyDays: DATA_SOURCES[key].everyDays }, today),
    })
    const waitsOn = arrived.waits.latest ? todayIn(this.timezone, arrived.waits.latest) : null
    return [
      row('weather', arrived.weather.reaches, { on: parks, arrivedOn: arrived.weather.fetchedOn, tried: triedWeather }),
      row('hours', arrived.hours.reaches, { on: parks, arrivedOn: arrived.hours.fetchedOn, tried: triedHours }),
      row('forecast', arrived.forecast.reaches, { on: parks, arrivedOn: arrived.forecast.fetchedOn, tried: triedForecast }),
      row('outlook', arrived.outlook.reaches, { on: parks, arrivedOn: arrived.outlook.fetchedOn, tried: triedOutlook }),
      row('past', arrived.past.to, { on: parks, arrivedOn: arrived.past.to, tried: null }),
      row('calendar', arrived.calendar.reaches, {
        on: trips,
        arrivedOn: arrived.calendar.fetchedOn,
        tried: crowdTry ? { on: crowdTry.on, problem: crowdTry.problem, goodOn: crowdTry.kept > 0 ? crowdTry.on : null } : null,
      }),
      row('waits', null, { on: parks, arrivedOn: waitsOn, tried: null }),
      // The newest rate is a month's, dated by its first day; it covers the month.
      row('rates', rates.reaches?.endsWith('-01') ? addDays(addMonths(rates.reaches, 1), -1) : rates.reaches, { on: trips && ratesOn, arrivedOn: rates.arrivedOn, tried: triedRates }),
      row('points', points.reaches, { on: trips && pointsOn, arrivedOn: points.arrivedOn, tried: triedPoints }),
      row('dvc', null, {
        on: trips && dvcOn,
        arrivedOn: dvcAnswer?.pulledOn ?? null,
        tried: dvcRun ? { on: dvcRun.ranOn, problem: dvcRun.stoppedBecause, goodOn: dvcRun.stoppedBecause === null ? dvcRun.ranOn : null } : null,
      }),
    ]
  }

  private async normalsNeedRefresh(destination: TripDestination, today: CivilDate): Promise<boolean> {
    const [row] = await this.db
      .select({ latest: sql<string | null>`max(${parkWeatherTable.fetchedOn})` })
      .from(parkWeatherTable)
      .where(and(eq(parkWeatherTable.destination, destination), eq(parkWeatherTable.horizon, 'normal')))
    if (!row?.latest) return true
    return compareDates(today, String(row.latest).slice(0, 10)) >= NORMALS_REFRESH_AFTER_DAYS
  }

  /**
   * One poll of the live waits (D28): the four parks,
   * each ride's posted wait with the feed's own timestamp. A name the
   * feed does not carry is said out loud in the log. Re-polling the same
   * postings stores nothing new.
   */
  async pollWaits(options: ParkFetchDeps = {}): Promise<{ inserted: number; notes: string[] }> {
    const fetchImpl = options.fetchImpl ?? fetch
    const notes: string[] = []
    const parks = await this.waitParks(fetchImpl, notes)
    if (parks.length === 0) return { inserted: 0, notes }
    let inserted = 0
    for (const park of parks) {
      try {
        const got = await fetchQueueTimesWaits(park, fetchImpl)
        if (got.reason) {
          notes.push(`${park.name}: ${got.reason}`)
          continue
        }
        inserted += await this.recordWaitObservations(got.rows)
      } catch (error) {
        notes.push(`${park.name}: ${(error as Error).message}`)
      }
    }
    return { inserted, notes }
  }

  /**
   * The parks the wait feed knows. A full match is kept in
   * a setting (park_wait_ids) so a poll every five minutes does not ask for
   * the list every time; a name the feed did not carry is looked for again
   * on every poll, and said out loud each time.
   */
  private async waitParks(fetchImpl: typeof fetch, notes: string[]): Promise<ResolvedPark[]> {
    const names = this.waitParkNames()
    const key = JSON.stringify(names)
    const cached = await this.getSetting<{ key: string; parks: ResolvedPark[] } | null>('park_wait_ids', null)
    if (cached && typeof cached === 'object' && cached.key === key && Array.isArray(cached.parks) && cached.parks.length > 0) return cached.parks
    const found = await fetchQueueTimesParks(names, fetchImpl)
    if (found.missing.length > 0) {
      const line = `Posted waits: the wait service did not list ${found.missing.join(', ')}.`
      console.error(`[park-data] ${line}`)
      notes.push(line)
    }
    if (found.rows.length === 0) {
      notes.push(`Posted waits: ${found.reason ?? 'no parks found'}`)
      return []
    }
    if (found.missing.length === 0) await this.putSetting('park_wait_ids', { key, parks: found.rows })
    return found.rows
  }

  /**
   * The in-park page: one day of a trip with its park, hours, weather and
   * bookings, and each ride's newest posted wait at that park. The facts
   * are gathered here; which day, and what is old, is the domain's
   * (in-park.ts). Only reads, so a trip from before its days were kept
   * shows none until its own page has been opened. Null when no such trip.
   */
  async inPark(tripId: Id, asked: { date?: string; park?: string } = {}, now: Date = new Date()): Promise<{ view: InParkView; waits: LatestWait[] } | null> {
    const trip = (await this.listTrips()).find((t) => t.id === tripId)
    if (!trip) return null
    const range = { from: trip.startDate, to: trip.endDate }
    const [days, reservations, hours, weather, parkNames] = await Promise.all([
      this.daysOf(this.db, tripId),
      this.reservationsOf(this.db, tripId),
      this.parkHours(range, trip.destination),
      this.parkWeather(range, trip.destination),
      this.waitParkNames(),
    ])
    const view = inParkView({ trip, days, reservations, hours, weather, now, askedDate: asked.date, askedPark: asked.park })
    const parkName = view.park ? parkNames[view.park] : undefined
    return { view, waits: parkName ? await this.latestWaits(parkName, now) : [] }
  }

  /** Each ride's newest posting at a park, looking back far enough that a ride with nothing today is still named. */
  private async latestWaits(parkName: string, now: Date): Promise<LatestWait[]> {
    const t = waitObservationsTable
    const since = new Date(now.getTime() - WAIT_LOOK_BACK_DAYS * 86_400_000)
    const rows = await this.db
      .selectDistinctOn([t.rideId], { rideId: t.rideId, rideName: t.rideName, isOpen: t.isOpen, waitMinutes: t.waitMinutes, observedAt: t.observedAt })
      .from(t)
      .where(and(eq(t.parkName, parkName), gte(t.observedAt, since)))
      .orderBy(t.rideId, desc(t.observedAt))
    return rows.map((r) => ({ rideId: r.rideId, rideName: r.rideName, isOpen: r.isOpen, waitMinutes: r.waitMinutes, postedAt: r.observedAt.toISOString() }))
  }

  /** Whether the household is on a trip right now, by the parks' clock: then the waits are read every five minutes. */
  async onTripNow(now: Date = new Date()): Promise<boolean> {
    return (await this.listTrips()).some((t) => tripIsOn(t, now))
  }

  /** A month of the calendar (D29): the facts for it gathered here, laid out by the derivation module. */
  async calendarMonth(month: string, destination: TripDestination = 'wdw'): Promise<CalendarMonth> {
    validateMonth(month)
    const range = monthBounds(month)
    const [weather, hours, daysOff, schoolYearDays, blackouts, busyness, trips, prices] = await Promise.all([
      this.parkWeather(range, destination),
      this.parkHours(range, destination),
      // Every day off, not only this month's: where a school year runs can rest on a day months away (D59).
      this.schoolDaysOff(),
      this.schoolYearDays(),
      this.blackoutDates(),
      this.busynessSources(range, destination),
      this.calendarTrips(destination),
      destination === 'wdw' ? this.calendarPrices(range) : Promise.resolve(undefined),
    ])
    return layOutMonth({
      month,
      weather,
      hours,
      busyness,
      daysOff,
      schoolYearDays,
      holidays: federalHolidaysBetween(range.from, range.to),
      blackouts,
      today: this.today(),
      trips,
      prices,
    })
  }

  /**
   * Each day's price at the household's usual stay for the calendar (D65,
   * proposed), ranked against the coming year. Disney's rates only, so only
   * for Walt Disney World. Two years back, as Explore reads them: a
   * prediction needs the year before, and its change the year before that.
   */
  private async calendarPrices(range: { from: CivilDate; to: CivilDate }): Promise<{ stay: string; days: DayPrice[]; scaleNights: number }> {
    const today = this.today()
    const yearEnd = addDays(today, SCALE_DAYS - 1)
    const [shape, rates, quotes, catalogue] = await Promise.all([
      this.tripShape(),
      this.lodgingRates({
        from: addMonths(compareDates(range.from, today) < 0 ? range.from : today, -24),
        to: compareDates(range.to, yearEnd) > 0 ? range.to : yearEnd,
      }),
      this.lodgingQuotes(),
      this.resortCatalogue(),
    ])
    const stay = stayKey(shape.stay)
    const facts = priceFactsFor(stay, { rates, quotes }, catalogue)
    const days: CivilDate[] = []
    for (let d = range.from; compareDates(d, range.to) <= 0; d = addDays(d, 1)) days.push(d)
    // Disney's points charts shape each night (D66), the yardstick's nights too; a night 52 weeks back is read when no chart covers it.
    const pointsFrom = addDays(compareDates(range.from, today) < 0 ? range.from : today, -400)
    const pointsTo = compareDates(range.to, yearEnd) > 0 ? range.to : yearEnd
    const points = pointsIndex(await this.resortNightPoints({ from: pointsFrom, to: pointsTo }), catalogue.resorts)
    const { prices, scaleNights } = dayPrices({ days, stay: facts.stay, rates: facts.rates, quotes: facts.quotes, today, points })
    return { stay, days: prices, scaleNights }
  }

  /** The twelve-month strip above the calendar (D48), from this month on: how busy and whether we can go, a sliver a day. */
  async calendarYear(destination: TripDestination = 'wdw', startSteps?: Readonly<Record<CivilDate, number>>): Promise<YearStripMonth[]> {
    const fromMonth = monthOf(this.today())
    const [busyness, blackouts, trips] = await Promise.all([
      this.busynessSources(yearStripBounds(fromMonth), destination),
      this.blackoutDates(),
      this.calendarTrips(destination),
    ])
    return yearStrip({ fromMonth, busyness, blackouts, today: this.today(), trips, startSteps })
  }

  /** The household's trips to a destination as the calendar draws them (D54): every one not put away, with its stage. */
  private async calendarTrips(destination: TripDestination): Promise<CalendarTrip[]> {
    const trips: CalendarTrip[] = []
    for (const t of await this.listTrips()) {
      const stage = tripStage(t)
      if (t.destination !== destination || stage === 'put_away') continue
      trips.push({ id: t.id, name: t.name, startDate: t.startDate, endDate: t.endDate, stage })
    }
    return trips
  }

  private async recordSchoolCalendarChange(
    tx: Conn,
    payload: {
      added: DayOffInput[]
      removed: { date: CivilDate; label: string }[]
      source: string
      source_url: string | null
      /** First and last days of school that changed (D59), each end of a year with its date before and after. */
      year_days?: { school_year: string; which: SchoolYearBound; before: CivilDate | null; after: CivilDate | null }[]
    },
  ): Promise<void> {
    await tx.insert(events).values({
      householdId: this.householdId,
      kind: 'school_calendar_changed',
      occurredAt: this.today(),
      actorUserId: this.actorUserId,
      source: 'manual',
      payload,
    })
  }

  // -- planning plumbing

  /** A trip that can still be planned: not put away. A trip that is a plan is still planned -- the money is what froze. */
  private async tripForPlanning(tx: Conn, tripId: Id): Promise<Trip> {
    const trip = await this.tripInHousehold(tx, tripId)
    if (trip.retiredAt) throw new EngineError('This trip has been put away.')
    return trip
  }

  private async daysOf(tx: Conn, tripId: Id): Promise<TripDay[]> {
    const rows = await tx.select().from(tripDaysTable).where(eq(tripDaysTable.tripId, tripId))
    return rows.map(toTripDay).sort((a, b) => a.date.localeCompare(b.date))
  }

  private async reservationsOf(tx: Conn, tripId: Id): Promise<TripReservation[]> {
    const rows = await tx.select().from(tripReservationsTable).where(eq(tripReservationsTable.tripId, tripId))
    return sortReservations(rows.map(toReservation))
  }

  private async tasksOf(tx: Conn, tripId: Id): Promise<TripTask[]> {
    const rows = await tx.select().from(tripTasksTable).where(eq(tripTasksTable.tripId, tripId))
    return sortTasks(rows.map(toTask))
  }

  private async dayInTrip(tx: Conn, tripId: Id, dayId: Id): Promise<TripDay> {
    const [row] = await tx.select().from(tripDaysTable).where(and(eq(tripDaysTable.id, dayId), eq(tripDaysTable.tripId, tripId)))
    if (!row) throw new EngineError('No such day on this trip')
    return toTripDay(row)
  }

  private async reservationInTrip(tx: Conn, tripId: Id, reservationId: Id): Promise<TripReservation> {
    const [row] = await tx
      .select()
      .from(tripReservationsTable)
      .where(and(eq(tripReservationsTable.id, reservationId), eq(tripReservationsTable.tripId, tripId)))
    if (!row) throw new EngineError('No such reservation on this trip')
    return toReservation(row)
  }

  private async taskInTrip(tx: Conn, tripId: Id, taskId: Id): Promise<TripTask> {
    const [row] = await tx.select().from(tripTasksTable).where(and(eq(tripTasksTable.id, taskId), eq(tripTasksTable.tripId, tripId)))
    if (!row) throw new EngineError('No such to-do on this trip')
    return toTask(row)
  }

  private async setTaskDone(tripId: Id, taskId: Id, doneOn: CivilDate | null): Promise<void> {
    await this.db.transaction(async (tx) => {
      await this.tripForPlanning(tx, tripId)
      const before = await this.taskInTrip(tx, tripId, taskId)
      if (before.doneOn === doneOn) return
      const after = { ...before, doneOn }
      await tx.update(tripTasksTable).set({ doneOn }).where(eq(tripTasksTable.id, taskId))
      await this.recordTripChange(tx, { trip_id: tripId, task_id: taskId, before: taskEventShape(before), after: taskEventShape(after) })
    })
  }

  /**
   * Bring the day rows in line with the trip's dates. A person's change of
   * dates is logged with the days it added and removed; a first-time cut
   * for an old trip is not, since nobody did anything.
   */
  private async applyDayCut(tx: Conn, trip: Trip, log: boolean): Promise<void> {
    const cut = cutDays(trip, await this.daysOf(tx, trip.id))
    for (const day of cut.remove) {
      if (log) await this.recordTripChange(tx, { trip_id: trip.id, day_id: day.id, before: dayEventShape(day), after: null })
      await tx.delete(tripDaysTable).where(eq(tripDaysTable.id, day.id))
    }
    for (const k of cut.keep) {
      if (k.day.sort !== k.sort) await tx.update(tripDaysTable).set({ sort: k.sort }).where(eq(tripDaysTable.id, k.day.id))
    }
    if (cut.add.length > 0) {
      const rows = await tx
        .insert(tripDaysTable)
        .values(cut.add.map((a) => ({ tripId: trip.id, date: a.date, park: a.park, sort: a.sort })))
        .returning()
      if (log) {
        for (const row of rows) {
          const day = toTripDay(row)
          await this.recordTripChange(tx, { trip_id: trip.id, day_id: day.id, before: null, after: dayEventShape(day) })
        }
      }
    }
  }

  /**
   * A day goes to every park it has a Lightning Lane at: each day missing
   * one gets it, logged like any change of park. One in each of two parks
   * says the trip has Park Hopper, when nobody had said. Returns the days
   * changed.
   */
  private async followLightningLanes(tx: Conn, trip: Trip, booked: { hopper: TripHopper | null; left?: { date: CivilDate; park: TripPark | null } | null } = { hopper: null }): Promise<number> {
    const reservations = await this.reservationsOf(tx, trip.id)
    let changed = 0
    for (const before of await this.daysOf(tx, trip.id)) {
      const keep = before.plan.parkChosen && trip.parkHopper !== false
      const parks = parksWithLanes(before, lanedParks(before.date, reservations), keep, booked.left?.date === before.date ? booked.left.park : null)
      const [park, ...alsoParks] = parks ?? []
      if (!park) continue
      const { alsoParks: _hops, restPlanned: _rest, ...plan } = before.plan
      const after: TripDay = { ...before, park, plan: { ...plan, ...(alsoParks.length > 0 ? { alsoParks } : {}) } }
      await tx.update(tripDaysTable).set({ park, plan: after.plan }).where(eq(tripDaysTable.id, before.id))
      await this.recordTripChange(tx, { trip_id: trip.id, day_id: before.id, before: dayEventShape(before), after: dayEventShape(after) })
      if (alsoParks.length > 0 && booked.hopper?.who === 'nobody' && !booked.hopper.said) await this.sayParkHopper(tx, trip.id, true)
      changed += 1
    }
    if (changed > 0) {
      await this.followLaidOutParkDays(tx, trip)
      await this.refreshTimeline(tx, trip, 'known')
    }
    return changed
  }

  /** A trip whose to-dos were made before "Settle which park" existed gets it once; one a person took off stays off. */
  private async askToSettleParks(trip: Trip): Promise<void> {
    await this.db.transaction(async (tx) => {
      const key = (side: 'before' | 'after') => sql`${events.payload} -> ${side} ->> 'key' = ${SETTLE_PARKS_KEY}`
      const [asked] = await tx
        .select({ id: events.id })
        .from(events)
        .where(and(eq(events.householdId, this.householdId), eq(events.kind, 'trip_changed'), sql`${events.payload} ->> 'trip_id' = ${trip.id}`, or(key('before'), key('after'))))
        .limit(1)
      if (!asked) await this.refreshTimeline(tx, trip, 'settle')
    })
  }

  /**
   * The generated to-dos, merged over what is there. Each row that changes
   * is logged. After a change of days ('known') no to-do is added, so one a
   * person took off stays off; 'settle' adds only the one about parks.
   */
  private async refreshTimeline(tx: Conn, trip: Trip, scope: 'all' | 'known' | 'settle' = 'all'): Promise<void> {
    const variants = (await tx.select().from(tripVariantsTable).where(eq(tripVariantsTable.tripId, trip.id))).map(toVariant)
    const variant = planningVariant(trip, variants)
    const lines = variant ? await this.linesOf(tx, variant.id) : []
    const generated = bookingTimeline(trip, variant, this.today(), await this.daysOf(tx, trip.id), bookedStays(trip, await this.staysOf(tx, trip.id)))
    const merge = mergeTimeline(generated, await this.tasksOf(tx, trip.id))
    if (scope !== 'all') merge.add = merge.add.filter((g) => scope === 'settle' && g.key === SETTLE_PARKS_KEY)
    // A generated to-do points at the part it books or pays for, when the way has one.
    const lineFor = (category: TripLineCategory | null): Id | null => {
      if (!category) return null
      const candidates = lines.filter((l) => l.category === category)
      return (candidates.find((l) => tripLineTotalCents(l) > 0) ?? candidates[0])?.id ?? null
    }
    for (const task of merge.remove) {
      await this.recordTripChange(tx, { trip_id: trip.id, task_id: task.id, before: taskEventShape(task), after: null })
      await tx.delete(tripTasksTable).where(eq(tripTasksTable.id, task.id))
    }
    for (const { task, patch } of merge.update) {
      const after = { ...task, ...patch }
      await tx.update(tripTasksTable).set(patch).where(eq(tripTasksTable.id, task.id))
      await this.recordTripChange(tx, { trip_id: trip.id, task_id: task.id, before: taskEventShape(task), after: taskEventShape(after) })
    }
    // A to-do the timeline still owns points at the part the way now has:
    // the tickets to-do made before any way was priced finds its line.
    const wanted = new Map(generated.map((g) => [g.key, g]))
    for (const task of await this.tasksOf(tx, trip.id)) {
      if (!task.generated || task.doneOn || !task.key) continue
      const fresh = wanted.get(task.key)
      if (!fresh) continue
      const lineId = lineFor(fresh.category)
      if (lineId === task.lineId) continue
      await tx.update(tripTasksTable).set({ lineId }).where(eq(tripTasksTable.id, task.id))
      await this.recordTripChange(tx, { trip_id: trip.id, task_id: task.id, before: taskEventShape(task), after: taskEventShape({ ...task, lineId }) })
    }
    if (merge.add.length > 0) {
      const rows = await tx
        .insert(tripTasksTable)
        .values(
          merge.add.map((g, i) => ({
            tripId: trip.id,
            kind: g.kind,
            label: g.label,
            dueOn: g.dueOn,
            link: null,
            lineId: lineFor(g.category),
            sort: i,
            generated: true,
            key: g.key,
          })),
        )
        .returning()
      for (const row of rows) {
        const task = toTask(row)
        await this.recordTripChange(tx, { trip_id: trip.id, task_id: task.id, before: null, after: taskEventShape(task) })
      }
    }
  }

  // -- trip plumbing: every read is household-scoped through the trip row

  private async tripInHousehold(tx: Conn, tripId: Id): Promise<Trip> {
    const [row] = await tx
      .select()
      .from(tripsTable)
      .where(and(eq(tripsTable.id, tripId), eq(tripsTable.householdId, this.householdId)))
    if (!row) throw new EngineError('No such trip in this household')
    return toTrip(row, (await this.travelersOf(tx, [row.id])).get(row.id) ?? [])
  }

  /** A trip that may still change: not sent, not put away. */
  private async tripForWrite(tx: Conn, tripId: Id): Promise<Trip> {
    const trip = await this.tripInHousehold(tx, tripId)
    if (trip.packageId) throw new EngineError('This trip is a plan now. Change the plan instead.')
    if (trip.retiredAt) throw new EngineError('This trip has been put away.')
    return trip
  }

  private async variantInTrip(tx: Conn, tripId: Id, variantId: Id): Promise<TripVariant> {
    const [row] = await tx
      .select()
      .from(tripVariantsTable)
      .where(and(eq(tripVariantsTable.id, variantId), eq(tripVariantsTable.tripId, tripId)))
    if (!row) throw new EngineError('No such way of doing it on this trip')
    return toVariant(row)
  }

  private async lineInTrip(tx: Conn, tripId: Id, lineId: Id): Promise<TripLine> {
    const [row] = await tx
      .select({ line: tripLinesTable })
      .from(tripLinesTable)
      .innerJoin(tripVariantsTable, eq(tripLinesTable.variantId, tripVariantsTable.id))
      .where(and(eq(tripLinesTable.id, lineId), eq(tripVariantsTable.tripId, tripId)))
    if (!row) throw new EngineError('No such part on this trip')
    return toTripLine(row.line)
  }

  private async accountInHousehold(accountId: Id): Promise<ReserveAccount> {
    const account = (await this.listReserveAccounts()).find((a) => a.id === accountId)
    if (!account) throw new EngineError('No such reserve account in this household')
    return account
  }

  private async linesOf(tx: Conn, variantId: Id): Promise<TripLine[]> {
    const rows = await tx.select().from(tripLinesTable).where(eq(tripLinesTable.variantId, variantId))
    return rows.map(toTripLine).sort((a, b) => a.sort - b.sort)
  }

  private async variantsWithLines(tripId: Id): Promise<(TripVariant & { lines: TripLine[] })[]> {
    const variants = (await this.db.select().from(tripVariantsTable).where(eq(tripVariantsTable.tripId, tripId)))
      .map(toVariant)
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.name.localeCompare(b.name))
    return Promise.all(variants.map(async (v) => ({ ...v, lines: await this.linesOf(this.db, v.id) })))
  }

  /** The default parts for a way of doing it, with the person's typed figures and added parts carried over. */
  private async buildLines(tx: Conn, trip: Trip, variant: TripVariant, existing: readonly TripLine[]): Promise<DefaultLine[]> {
    const [referencePrices, drive, gas, maxDriveMinutes, vehicle, lodgingFor] = await Promise.all([
      this.referencePrices(),
      this.driveEstimate(trip),
      this.gasPrice(),
      this.maxDriveMinutes(),
      this.vehicleOfTrip(tx, trip),
      variant.choices.lodging === 'rental' ? null : this.wayLodgingFor(trip, { from: trip.startDate, to: trip.endDate }),
    ])
    const lodging = lodgingFor ? lodgingFor(trip) : null
    const fresh = defaultLines(trip, variant, { referencePrices, drive, gasPrice: gas, maxDriveMinutes, vehicle, lodging, today: this.today() })
    // Default parts carry their typed figures over by name; added parts come along as they are.
    const kept = keepTypedLines(
      existing.filter((l) => l.sort < ADDED_LINE_SORT),
      fresh,
    )
    const added = existing.filter((l) => l.sort >= ADDED_LINE_SORT)
    return [...kept, ...added]
  }

  /**
   * A way's resort nights by Ballast's own figures (D71, proposed), for any
   * dates inside the range: Disney's rates, quotes and points charts read
   * once, at the household's usual stay, and the ladder (night-cost.ts)
   * prices each night. Disney's rates are for Walt Disney World only, so a
   * trip elsewhere gets none and its room stays a figure to type.
   */
  private async wayLodgingFor(
    trip: Trip,
    range: { from: CivilDate; to: CivilDate },
  ): Promise<((window: { startDate: CivilDate; endDate: CivilDate }) => WayLodging | null) | null> {
    if (trip.destination !== 'wdw') return null
    const today = this.today()
    const from = compareDates(range.from, today) < 0 ? range.from : today
    const to = compareDates(range.to, today) > 0 ? range.to : today
    // Two years back, as the calendar reads them: a prediction needs the year before, and its change the year before that.
    const [shape, rates, quotes, catalogue] = await Promise.all([
      this.tripShape(),
      this.lodgingRates({ from: addMonths(from, -24), to }),
      this.lodgingQuotes(),
      this.resortCatalogue(),
    ])
    const stay = stayKey(shape.stay)
    const facts = priceFactsFor(stay, { rates, quotes }, catalogue)
    const points = pointsIndex(await this.resortNightPoints({ from: addDays(from, -400), to }), catalogue.resorts)
    const grid = nightGrid({ stay: facts.stay, rates: facts.rates, quotes: facts.quotes, today, points })
    const resortId = facts.stay.startsWith('resort:') ? facts.stay.slice('resort:'.length) : null
    const dvcResortId = resortId && catalogue.resorts.some((r) => r.id === resortId && r.dvc) ? resortId : null
    const words = stayWords(stay)
    return (window) => wayLodging({ window, grid, stayWords: words, dvcResortId, points })
  }

  /**
   * Make the variant's rows match the rebuilt parts. A part that is still
   * there (same category and name) keeps its row and its id, so a
   * reservation or to-do counted against it still points at it after the
   * choices change or a fetch refreshes a figure; parts that went are
   * deleted, new ones inserted.
   */
  private async replaceLines(tx: Conn, variantId: Id, lines: readonly DefaultLine[]): Promise<void> {
    const existing = await this.linesOf(tx, variantId)
    const pool = new Map<string, TripLine[]>()
    for (const l of existing) {
      const key = `${l.category}|${l.label}`
      pool.set(key, [...(pool.get(key) ?? []), l])
    }
    const values = (l: DefaultLine) => ({
      category: l.category,
      label: l.label,
      quantity: l.quantity,
      unitAmountCents: l.unitAmountCents,
      dueDate: l.dueDate,
      reserveAccountId: l.reserveAccountId,
      source: l.source,
      asOf: l.asOf,
      note: l.note,
      sort: l.sort,
      quantityTyped: l.quantityTyped,
    })
    const inserts: (ReturnType<typeof values> & { variantId: Id })[] = []
    for (const l of lines) {
      const match = pool.get(`${l.category}|${l.label}`)?.shift()
      if (match) await tx.update(tripLinesTable).set(values(l)).where(eq(tripLinesTable.id, match.id))
      else inserts.push({ variantId, ...values(l) })
    }
    for (const leftover of pool.values()) {
      for (const l of leftover) await tx.delete(tripLinesTable).where(eq(tripLinesTable.id, l.id))
    }
    if (inserts.length > 0) await tx.insert(tripLinesTable).values(inserts)
  }

  /**
   * The ways that follow the trip's days take the park days the days now lay
   * out (D70, proposed), each change logged and its parts rebuilt, keeping
   * what a person typed. A way that does not follow is left as it is.
   */
  private async followLaidOutParkDays(tx: Conn, trip: Trip): Promise<void> {
    const laidOut = laidOutParkDays(await this.daysOf(tx, trip.id))
    const variants = (await tx.select().from(tripVariantsTable).where(eq(tripVariantsTable.tripId, trip.id))).map(toVariant)
    let changed = false
    for (const before of variants) {
      const choices = withLaidOutParkDays(before.choices, trip, laidOut)
      if (choices === before.choices) continue
      const after: TripVariant = { ...before, choices }
      await tx.update(tripVariantsTable).set({ choices }).where(eq(tripVariantsTable.id, before.id))
      await this.recordTripChange(tx, { trip_id: trip.id, variant_id: before.id, before: variantEventShape(before), after: variantEventShape(after) })
      await this.replaceLines(tx, before.id, await this.buildLines(tx, trip, after, await this.linesOf(tx, before.id)))
      changed = true
    }
    if (changed) await this.refreshTimeline(tx, trip)
  }

  private async rebuildVariants(tx: Conn, trip: Trip): Promise<void> {
    const variants = (await tx.select().from(tripVariantsTable).where(eq(tripVariantsTable.tripId, trip.id))).map(toVariant)
    for (const variant of variants) {
      const existing = await this.linesOf(tx, variant.id)
      await this.replaceLines(tx, variant.id, await this.buildLines(tx, trip, variant, existing))
    }
  }

  /**
   * After a fetch: every way that drives is rebuilt, so a fuel figure that
   * came from a fetch takes the new one and a long drive gains its hotel on
   * the way. A typed fuel figure survives the rebuild untouched (D20). The
   * fuel figure's before and after is kept, as any other change is.
   */
  private async refreshFetchedLines(tripId: Id): Promise<void> {
    await this.db.transaction(async (tx) => {
      const trip = await this.tripInHousehold(tx, tripId)
      if (trip.packageId || trip.retiredAt) return
      await this.refreshFetchedLinesIn(tx, trip)
    })
  }

  /** The body of refreshFetchedLines, inside a transaction the caller holds (a vehicle's new mpg, D67). */
  private async refreshFetchedLinesIn(tx: Conn, trip: Trip): Promise<void> {
    const tripId = trip.id
    const variants = (await tx.select().from(tripVariantsTable).where(eq(tripVariantsTable.tripId, tripId))).map(toVariant)
    for (const variant of variants) {
      if (variant.choices.travel !== 'drive') continue
      const existing = await this.linesOf(tx, variant.id)
      await this.replaceLines(tx, variant.id, await this.buildLines(tx, trip, variant, existing))
      const before = existing.find((l) => l.source === 'fetched') ?? null
      const after = (await this.linesOf(tx, variant.id)).find((l) => l.source === 'fetched') ?? null
      if (after ? after.unitAmountCents !== before?.unitAmountCents || after.note !== before?.note : before !== null) {
        await this.recordTripChange(tx, {
          trip_id: tripId,
          variant_id: variant.id,
          line_id: after ? after.id : before!.id,
          before: before ? lineEventShape(before) : null,
          after: after ? lineEventShape(after) : null,
        })
      }
    }
  }

  /** The vehicle a trip drives, read where the caller reads (D67); null when it drives none of the household's. */
  private async vehicleOfTrip(tx: Conn, trip: Trip): Promise<TripVehicle | null> {
    if (trip.car?.source !== 'vehicle') return null
    return this.vehicleFor(tx, trip.car.vehicleId)
  }

  /** A vehicle of this household's, or a refusal: the foreign key alone would accept another household's, or a home. */
  private async vehicleFor(tx: Conn, vehicleId: Id): Promise<Asset> {
    const [row] = await tx
      .select()
      .from(assetsTable)
      .where(and(eq(assetsTable.id, vehicleId), eq(assetsTable.householdId, this.householdId)))
    if (!row || row.kind !== 'vehicle') throw new EngineError('Pick one of your vehicles for the car.')
    return toAsset(row)
  }

  /** Every trip of this household that drives this vehicle, plans and put-away trips included. */
  private async tripsDriving(tx: Conn, vehicleId: Id): Promise<Trip[]> {
    const rows = await tx
      .select()
      .from(tripsTable)
      .where(and(eq(tripsTable.householdId, this.householdId), eq(tripsTable.vehicleId, vehicleId)))
    const travelers = await this.travelersOf(tx, rows.map((r) => r.id))
    return rows.map((r) => toTrip(r, travelers.get(r.id) ?? []))
  }

  // -- people (D73, proposed): who goes on trips, with or without an account

  /** Each person shown by their account's first name while linked (memberFirstName), else the typed name. */
  private async peopleIn(db: Conn): Promise<Person[]> {
    const rows = await db
      .select({ person: peopleTable, email: usersTable.email, displayName: usersTable.displayName })
      .from(peopleTable)
      .leftJoin(usersTable, eq(usersTable.id, peopleTable.userId))
      .where(eq(peopleTable.householdId, this.householdId))
    return rows.map((r) => toPerson(r.person, r.email === null ? null : memberFirstName({ displayName: r.displayName, email: r.email })))
  }

  /** Each trip's people, in the order the trip lists them, with the band and Driver box on that trip. */
  private async travelersOf(db: Conn, tripIds: readonly Id[]): Promise<Map<Id, TripTraveler[]>> {
    const out = new Map<Id, TripTraveler[]>()
    if (tripIds.length === 0) return out
    const rows = await db
      .select({ on: tripPeopleTable, typedName: peopleTable.name, email: usersTable.email, displayName: usersTable.displayName })
      .from(tripPeopleTable)
      .innerJoin(peopleTable, eq(peopleTable.id, tripPeopleTable.personId))
      .leftJoin(usersTable, eq(usersTable.id, peopleTable.userId))
      .where(and(inArray(tripPeopleTable.tripId, [...tripIds]), eq(peopleTable.householdId, this.householdId)))
      .orderBy(tripPeopleTable.tripId, tripPeopleTable.position)
    for (const r of rows) {
      const account = r.email === null ? null : memberFirstName({ displayName: r.displayName, email: r.email })
      const list = out.get(r.on.tripId) ?? []
      list.push({ personId: r.on.personId, name: shownName(r.typedName, account), band: travelerBandOf(r.on.band), driver: r.on.driver })
      out.set(r.on.tripId, list)
    }
    return out
  }

  /**
   * Who is going, from the form's picks: one of our people by id, one of
   * them by name, or someone new, made here as one of our people who is not
   * usual. The band and Driver box are the trip's own.
   */
  private async travelersFor(tx: Conn, picks: readonly TripPersonPick[]): Promise<TripTraveler[]> {
    const people = await this.peopleIn(tx)
    const out: TripTraveler[] = []
    for (const pick of picks) {
      let person: Person | null
      if ('personId' in pick) {
        person = people.find((p) => p.id === pick.personId && p.retiredAt === null) ?? null
        if (!person) throw new EngineError('Pick someone from the list of our people.')
      } else {
        person = personByName(people, pick.name)
        if (!person) {
          person = await this.addPerson(tx, {
            typedName: pick.name.trim(),
            band: pick.band,
            driver: pick.driver,
            parkHopper: false,
            userId: null,
            usualPosition: null,
          })
          people.push(person)
        }
      }
      out.push({ personId: person.id, name: person.name, band: pick.band, driver: pick.driver })
    }
    validateTripTravelers(out)
    return out
  }

  /** One new person, with its event. */
  private async addPerson(
    tx: Conn,
    input: Pick<Person, 'typedName' | 'band' | 'driver' | 'parkHopper' | 'userId' | 'usualPosition'>,
    accountFirstName: string | null = null,
  ): Promise<Person> {
    validatePerson(input, shownName(input.typedName, accountFirstName))
    const [row] = await tx
      .insert(peopleTable)
      .values({
        householdId: this.householdId,
        name: input.typedName.trim(),
        band: input.band,
        driver: input.driver,
        parkHopper: input.parkHopper,
        userId: input.userId,
        usualPosition: input.usualPosition,
      })
      .returning()
    if (!row) throw new EngineError('Could not add the person')
    const person = toPerson(row, accountFirstName)
    await this.recordTripChange(tx, { person_id: person.id, before: null, after: personEventShape(person) })
    return person
  }

  /** A trip's people written again in the trip's order. */
  private async writeTripPeople(tx: Conn, tripId: Id, travelers: readonly TripTraveler[]): Promise<void> {
    await tx.delete(tripPeopleTable).where(eq(tripPeopleTable.tripId, tripId))
    if (travelers.length === 0) return
    await tx
      .insert(tripPeopleTable)
      .values(travelers.map((t, position) => ({ tripId, personId: t.personId, band: t.band, driver: t.driver, position })))
  }

  private async recordTripChange(tx: Conn, payload: Record<string, unknown>): Promise<void> {
    await tx.insert(events).values({
      householdId: this.householdId,
      kind: 'trip_changed',
      occurredAt: this.today(),
      actorUserId: this.actorUserId,
      source: 'manual',
      payload,
    })
  }


  // ---------------------------------------------------------------- the recurring list (PRD §14, D52)

  /** Every recurring item, live and ended. */
  async listRecurring(): Promise<RecurringItem[]> {
    const rows = await this.db
      .select()
      .from(recurringExpensesTable)
      .where(eq(recurringExpensesTable.householdId, this.householdId))
    return rows.map(toRecurringItem).sort((a, b) => a.name.localeCompare(b.name))
  }

  /** What a Simplifi row can be known as: live accounts, open debts, live income sources, each with its names. */
  async simplifiTargets(): Promise<SimplifiTarget[]> {
    const [accounts, debts, sources] = await Promise.all([
      this.db.select().from(reserveAccountsTable).where(eq(reserveAccountsTable.householdId, this.householdId)),
      this.db.select().from(debtsTable).where(eq(debtsTable.householdId, this.householdId)),
      this.listIncomeSources(),
    ])
    return [
      ...accounts.filter((a) => a.active).map((a) => ({ kind: 'account' as const, id: a.id, name: a.name, simplifiNames: a.simplifiNames })),
      ...debts.filter((d) => d.state === 'open').map((d) => ({ kind: 'debt' as const, id: d.id, name: d.name, simplifiNames: d.simplifiNames })),
      ...sources.filter((s) => s.state === 'active').map((s) => ({ kind: 'income' as const, id: s.id, name: `${s.person}: ${s.name}`, simplifiNames: s.simplifiNames })),
    ]
  }

  /**
   * Set the names Simplifi knows an account, debt or income source by. A name
   * another one already has is refused. An individual account's names are
   * its owner's to change, like everything else written to it.
   */
  async setSimplifiNames(kind: LinkKind, id: Id, input: readonly string[]): Promise<void> {
    const targets = await this.simplifiTargets()
    const target = targets.find((t) => t.kind === kind && t.id === id)
    if (!target) throw new EngineError('Nothing to link that name to in this household')
    if (kind === 'account') await this.assertCanWriteAccount(id)
    const cleaned = cleanSimplifiNames(input, { kind, id }, targets)
    if (!cleaned.ok) throw new EngineError(cleaned.problem)
    await this.db.transaction(async (tx) => {
      await this.writeSimplifiNames(tx, target, cleaned.names)
    })
  }

  private async writeSimplifiNames(tx: Tx, target: SimplifiTarget, names: string[]): Promise<void> {
    const where = (table: typeof reserveAccountsTable | typeof debtsTable | typeof incomeSourcesTable) =>
      and(eq(table.id, target.id), eq(table.householdId, this.householdId))
    if (target.kind === 'account') {
      await tx.update(reserveAccountsTable).set({ simplifiNames: names }).where(where(reserveAccountsTable))
    } else if (target.kind === 'debt') {
      await tx.update(debtsTable).set({ simplifiNames: names }).where(where(debtsTable))
    } else {
      await tx.update(incomeSourcesTable).set({ simplifiNames: names }).where(where(incomeSourcesTable))
    }
    await this.recordEvent(tx, 'expense_changed', {
      action: 'simplifi_names',
      target: { kind: target.kind, id: target.id },
      before: target.simplifiNames,
      after: names,
    })
  }

  /**
   * The live list with its links and checks, every figure from the domain:
   * an account's confirmed transfer from the one position (D35), a debt's
   * monthly payment, a source's take-home.
   */
  async recurringView(): Promise<RecurringView & { lastPastedOn: CivilDate | null }> {
    const today = this.today()
    const [items, targets, p, debts, sources, pasted] = await Promise.all([
      this.listRecurring(),
      this.simplifiTargets(),
      this.position(),
      this.listDebts(),
      this.listIncomeSources(),
      this.db
        .select({ on: sql<string | null>`max(${events.occurredAt})` })
        .from(events)
        .where(
          and(
            eq(events.householdId, this.householdId),
            eq(events.kind, 'expense_changed'),
            sql`${events.payload}->>'action' = 'pasted'`,
          ),
        ),
    ])
    const view = recurringView(items, targets, {
      accountPerWeekCents: new Map(p.accounts.map((a) => [a.account.id, a.bank?.perWeekCents ?? null])),
      debtPerMonthCents: new Map(debts.filter((d) => d.state !== 'paid_off').map((d) => [d.id, monthlyPaymentCents(d, today)])),
      incomePerCheck: new Map(sources.map((s) => [s.id, { cents: paycheckOf(s).netCents, frequency: s.frequency }])),
    })
    return { ...view, lastPastedOn: (pasted[0]?.on as CivilDate | null) ?? null }
  }

  /** Read a paste and hold it to be looked at; nothing is kept yet. */
  async stashSimplifiPaste(text: string): Promise<SimplifiPaste> {
    const paste = parseSimplifiRecurring(text)
    await this.putSetting('simplifi_paste', paste.rows.length > 0 || paste.problems.length > 0 ? paste : false)
    return paste
  }

  async discardSimplifiPaste(): Promise<void> {
    await this.putSetting('simplifi_paste', false)
  }

  /** The paste waiting to be looked at, with what it would change; null when there is none. */
  async pendingSimplifiPaste(): Promise<{ paste: SimplifiPaste; diff: PasteDiff } | null> {
    const held = await this.getSetting<SimplifiPaste | false>('simplifi_paste', false)
    if (!held || !Array.isArray(held.rows)) return null
    return { paste: held, diff: diffSimplifiPaste(await this.listRecurring(), held.rows) }
  }

  /**
   * Keep the paste. New rows are added, changed rows take Simplifi's fields,
   * every row takes its next date and amount; a row gone from the paste is
   * ended only when its id is in `endIds` (a person confirmed it). `links`
   * gives a new or unlinked row's name to an account, debt or income source.
   * The difference is worked out again here from what is stored, so it is
   * always against the list as it stands.
   */
  async keepSimplifiPaste(input: {
    endIds: readonly Id[]
    links?: readonly { name: string; kind: LinkKind; id: Id }[]
  }): Promise<{ added: number; changed: number; ended: number }> {
    const pending = await this.pendingSimplifiPaste()
    if (!pending) throw new EngineError('There is no paste waiting. Paste the list again.')
    const { diff } = pending
    const today = this.today()
    const endIds = new Set(input.endIds)
    const targets = await this.simplifiTargets()

    // Links first, refused before anything is written if a name is taken.
    const namesFor = new Map<string, { target: SimplifiTarget; names: string[] }>()
    for (const link of input.links ?? []) {
      const target = targets.find((t) => t.kind === link.kind && t.id === link.id)
      if (!target) throw new EngineError('Nothing to link that name to in this household')
      if (link.kind === 'account') await this.assertCanWriteAccount(link.id)
      const key = `${link.kind}:${link.id}`
      const entry = namesFor.get(key) ?? { target, names: [...target.simplifiNames] }
      entry.names.push(link.name)
      namesFor.set(key, entry)
    }
    for (const { target, names } of namesFor.values()) {
      const cleaned = cleanSimplifiNames(names, target, targets)
      if (!cleaned.ok) throw new EngineError(cleaned.problem)
      namesFor.get(`${target.kind}:${target.id}`)!.names = cleaned.names
    }

    const ended = diff.gone.filter((item) => endIds.has(item.id))
    await this.db.transaction(async (tx) => {
      for (const row of diff.added) {
        await tx.insert(recurringExpensesTable).values({ householdId: this.householdId, source: 'simplifi', ...rowColumns(row) })
      }
      for (const { item, row } of [...diff.changed, ...diff.unchanged]) {
        await tx
          .update(recurringExpensesTable)
          .set(rowColumns(row))
          .where(and(eq(recurringExpensesTable.id, item.id), eq(recurringExpensesTable.householdId, this.householdId)))
      }
      for (const item of ended) {
        await tx
          .update(recurringExpensesTable)
          .set({ endedOn: today })
          .where(and(eq(recurringExpensesTable.id, item.id), eq(recurringExpensesTable.householdId, this.householdId)))
      }
      for (const { target, names } of namesFor.values()) await this.writeSimplifiNames(tx, target, names)
      await this.recordEvent(tx, 'expense_changed', {
        action: 'pasted',
        added: diff.added.map((r) => r.name),
        changed: diff.changed.map((c) => ({
          recurring_expense_id: c.item.id,
          name: c.item.name,
          before: Object.fromEntries(c.fields.map((f) => [f, c.item[f]])),
          after: Object.fromEntries(c.fields.map((f) => [f, c.row[f]])),
        })),
        ended: ended.map((i) => ({ recurring_expense_id: i.id, name: i.name })),
      })
    })
    await this.discardSimplifiPaste()
    return { added: diff.added.length, changed: diff.changed.length, ended: ended.length }
  }

  /** Add an item Simplifi does not have ("not in Simplifi"). */
  async addRecurring(input: { name: string; amountCents: Cents; frequency: Frequency; direction?: Direction }): Promise<Id> {
    const name = input.name.trim()
    if (!name) throw new EngineError('Give it a name.')
    if (!(input.amountCents > 0)) throw new EngineError('The amount has to be above zero.')
    if (!isFrequency(input.frequency)) throw new EngineError('Say how often.')
    return this.db.transaction(async (tx) => {
      const [row] = await tx
        .insert(recurringExpensesTable)
        .values({
          householdId: this.householdId,
          source: 'manual',
          name,
          direction: input.direction ?? 'out',
          amountCents: input.amountCents,
          frequency: input.frequency,
        })
        .returning({ id: recurringExpensesTable.id })
      if (!row) throw new EngineError('Could not add it')
      await this.recordEvent(tx, 'expense_changed', { action: 'added', recurring_expense_id: row.id, name })
      return row.id
    })
  }

  /** Change an item added here. A Simplifi item is Simplifi's: change it there and paste again. */
  async updateRecurring(id: Id, patch: { name: string; amountCents: Cents; frequency: Frequency }): Promise<void> {
    const item = await this.manualRecurring(id)
    const name = patch.name.trim()
    if (!name) throw new EngineError('Give it a name.')
    if (!(patch.amountCents > 0)) throw new EngineError('The amount has to be above zero.')
    if (!isFrequency(patch.frequency)) throw new EngineError('Say how often.')
    await this.db.transaction(async (tx) => {
      await tx
        .update(recurringExpensesTable)
        .set({ name, amountCents: patch.amountCents, frequency: patch.frequency })
        .where(and(eq(recurringExpensesTable.id, id), eq(recurringExpensesTable.householdId, this.householdId)))
      await this.recordEvent(tx, 'expense_changed', {
        action: 'changed',
        recurring_expense_id: id,
        before: { name: item.name, amount_cents: item.amountCents, frequency: item.frequency },
        after: { name, amount_cents: patch.amountCents, frequency: patch.frequency },
      })
    })
  }

  /** End an item added here. Its row stays, with the day it ended. */
  async endRecurring(id: Id): Promise<void> {
    const item = await this.manualRecurring(id)
    if (item.endedOn) return
    await this.db.transaction(async (tx) => {
      await tx
        .update(recurringExpensesTable)
        .set({ endedOn: this.today() })
        .where(and(eq(recurringExpensesTable.id, id), eq(recurringExpensesTable.householdId, this.householdId)))
      await this.recordEvent(tx, 'expense_changed', { action: 'ended', recurring_expense_id: id, name: item.name })
    })
  }

  private async manualRecurring(id: Id): Promise<RecurringItem> {
    const item = (await this.listRecurring()).find((i) => i.id === id)
    if (!item) throw new EngineError('No such item in this household')
    if (item.source !== 'manual') {
      throw new EngineError(`"${item.name}" comes from Simplifi. Change it there and paste the list again.`)
    }
    return item
  }

  // ---------------------------------------------------------------- income (PRD §14, D10-D11, D52)

  /** The people signed in to this household, each with the name Income shows for them. */
  async householdMembers(): Promise<{ userId: Id; name: string }[]> {
    const rows = await this.db
      .select({ userId: usersTable.id, displayName: usersTable.displayName, email: usersTable.email })
      .from(householdMembersTable)
      .innerJoin(usersTable, eq(usersTable.id, householdMembersTable.userId))
      .where(eq(householdMembersTable.householdId, this.householdId))
    return rows
      .map((r) => ({ userId: r.userId, name: memberFirstName(r) }))
      .sort((a, b) => a.name.localeCompare(b.name))
  }

  /** Every source, a member's named from their own account, someone else's by the name typed. */
  async listIncomeSources(): Promise<IncomeSource[]> {
    const [rows, members] = await Promise.all([
      this.db.select().from(incomeSourcesTable).where(eq(incomeSourcesTable.householdId, this.householdId)),
      this.householdMembers(),
    ])
    const nameOf = new Map(members.map((m) => [m.userId, m.name]))
    return rows
      .map((r) => toIncomeSource(r, r.personUserId ? (nameOf.get(r.personUserId) ?? r.person) : r.person))
      .sort((a, b) => a.person.localeCompare(b.person) || a.name.localeCompare(b.name))
  }

  async listIncomePayments(): Promise<IncomePayment[]> {
    const rows = await this.db
      .select()
      .from(incomePaymentsTable)
      .where(eq(incomePaymentsTable.householdId, this.householdId))
    return rows.map((r) => ({
      id: r.id,
      incomeSourceId: r.incomeSourceId,
      paidOn: r.paidOn as CivilDate,
      landedCents: r.landedCents,
      pretaxEstimateCents: r.pretaxEstimateCents,
      note: r.note,
    }))
  }

  /** Every live source with its paycheck and columns, by person, and the household's take-home. */
  async householdIncome(): Promise<HouseholdIncome> {
    const [sources, payments] = await Promise.all([this.listIncomeSources(), this.listIncomePayments()])
    return householdIncome(sources, payments, this.today())
  }

  /** Add a source, or change one when `id` is given. Every change is an `income_changed` event with before and after. */
  async saveIncomeSource(input: IncomeSourceInput, id?: Id): Promise<Id> {
    const problem = incomeSourceProblem(input)
    if (problem) throw new EngineError(problem)
    if (!isFrequency(input.frequency)) throw new EngineError('Say how often pay lands.')
    if (input.personUserId !== null && !(await this.householdMembers()).some((m) => m.userId === input.personUserId)) {
      throw new EngineError('That person is not in this household. Type their name instead.')
    }
    const values = {
      personUserId: input.personUserId,
      person: input.personUserId === null ? input.person.trim() : '',
      name: input.name.trim(),
      frequency: input.frequency,
      startedOn: input.startedOn,
      annualSalaryCents: input.annualSalaryCents,
      grossPerCheckCents: input.grossPerCheckCents,
      pretaxLines: input.pretax.map(lineToJson),
      taxLines: input.taxes.map(lineToJson),
      netPerCheckCents: input.netPerCheckCents,
      spendingShareBasisPoints: input.spendingShareBasisPoints,
    }
    return this.db.transaction(async (tx) => {
      if (!id) {
        const [row] = await tx
          .insert(incomeSourcesTable)
          .values({ householdId: this.householdId, ...values })
          .returning({ id: incomeSourcesTable.id })
        if (!row) throw new EngineError('Could not add the income')
        await this.recordEvent(tx, 'income_changed', { action: 'added', income_source_id: row.id, after: values })
        return row.id
      }
      const [before] = await tx
        .select()
        .from(incomeSourcesTable)
        .where(and(eq(incomeSourcesTable.id, id), eq(incomeSourcesTable.householdId, this.householdId)))
      if (!before) throw new EngineError('No such income in this household')
      await tx.update(incomeSourcesTable).set(values).where(eq(incomeSourcesTable.id, id))
      const { householdId: _h, createdAt: _c, simplifiNames: _n, ...was } = before
      await this.recordEvent(tx, 'income_changed', { action: 'changed', income_source_id: id, before: was, after: values })
      return id
    })
  }

  /** A job that has ended. The row and its bonus log stay. */
  async endIncomeSource(id: Id): Promise<void> {
    await this.db.transaction(async (tx) => {
      const [row] = await tx
        .update(incomeSourcesTable)
        .set({ state: 'ended' })
        .where(and(eq(incomeSourcesTable.id, id), eq(incomeSourcesTable.householdId, this.householdId)))
        .returning({ id: incomeSourcesTable.id })
      if (!row) throw new EngineError('No such income in this household')
      await this.recordEvent(tx, 'income_changed', { action: 'ended', income_source_id: id })
    })
  }

  /** Log a bonus or commission payment that landed (D11). */
  async addIncomePayment(input: {
    incomeSourceId: Id
    paidOn: CivilDate
    landedCents: Cents
    pretaxEstimateCents: Cents | null
    note?: string
  }): Promise<Id> {
    if (!(input.landedCents > 0)) throw new EngineError('Say how much landed.')
    if (input.pretaxEstimateCents !== null && input.pretaxEstimateCents < 0) {
      throw new EngineError('The estimate before tax cannot be below zero.')
    }
    if (input.paidOn > this.today()) throw new EngineError('Log a payment once it has landed.')
    const source = (await this.listIncomeSources()).find((s) => s.id === input.incomeSourceId)
    if (!source) throw new EngineError('No such income in this household')
    return this.db.transaction(async (tx) => {
      const [row] = await tx
        .insert(incomePaymentsTable)
        .values({
          householdId: this.householdId,
          incomeSourceId: input.incomeSourceId,
          paidOn: input.paidOn,
          landedCents: input.landedCents,
          pretaxEstimateCents: input.pretaxEstimateCents,
          note: input.note?.trim() ?? '',
        })
        .returning({ id: incomePaymentsTable.id })
      if (!row) throw new EngineError('Could not log the payment')
      await this.recordEvent(tx, 'income_received', {
        income_payment_id: row.id,
        income_source_id: input.incomeSourceId,
        paid_on: input.paidOn,
        landed_cents: input.landedCents,
        pretax_estimate_cents: input.pretaxEstimateCents,
      })
      return row.id
    })
  }

  /** Take a payment off the log (entered by mistake). The event log keeps what it was. */
  async removeIncomePayment(id: Id): Promise<void> {
    await this.db.transaction(async (tx) => {
      const [row] = await tx
        .delete(incomePaymentsTable)
        .where(and(eq(incomePaymentsTable.id, id), eq(incomePaymentsTable.householdId, this.householdId)))
        .returning()
      if (!row) throw new EngineError('No such payment in this household')
      await this.recordEvent(tx, 'income_received', {
        removed: true,
        income_payment_id: row.id,
        income_source_id: row.incomeSourceId,
        paid_on: row.paidOn,
        landed_cents: row.landedCents,
        pretax_estimate_cents: row.pretaxEstimateCents,
      })
    })
  }

  /**
   * Record the event a write goes with, in the same transaction: a fact's row
   * is never created, changed or moved on with nothing in the log beside it
   * (the layering plan's Phase 4).
   */
  private async recordEvent(tx: Conn, kind: EventKind, payload: Record<string, unknown>): Promise<void> {
    await tx.insert(events).values({
      householdId: this.householdId,
      kind,
      occurredAt: this.today(),
      actorUserId: this.actorUserId,
      source: 'manual',
      payload,
    })
  }

  /** Settings are versioned by effective_from; a change adds a row, never edits one. */
  async putSetting(key: string, value: unknown): Promise<void> {
    await this.db
      .insert(settingsTable)
      .values({
        householdId: this.householdId,
        key,
        value,
        effectiveFrom: this.today(),
      })

  }

  // ---------------------------------------------------------------- server upkeep ("Update now")
  //
  // Each press of "Update now" and each backup the bootstrap took before a
  // migration. These are facts about the server, not the household this engine
  // is bound to, so these methods deliberately ignore householdId: both
  // spouses see the same history, and a second household on the same server
  // would too. The token is never passed in here and never stored.

  /** Written before the request goes out, so an update that kills this container still leaves a record. */
  async recordUpdateAttempt(input: { url: string; tokenSent: boolean; revisionBefore: string | null }): Promise<Id> {
    const [row] = await this.db
      .insert(updateAttemptsTable)
      .values({
        actorUserId: this.actorUserId,
        url: input.url,
        tokenSent: input.tokenSent,
        revisionBefore: input.revisionBefore,
        outcome: 'requested',
      })
      .returning({ id: updateAttemptsTable.id })
    if (!row) throw new EngineError('Could not record the update attempt')
    return row.id
  }

  async finishUpdateAttempt(id: Id, fields: AttemptFinish): Promise<void> {
    await this.db
      .update(updateAttemptsTable)
      .set({
        outcome: fields.outcome,
        httpStatus: fields.httpStatus ?? null,
        responseBody: fields.responseBody ?? null,
        error: fields.error ?? null,
        elapsedMs: fields.elapsedMs ?? null,
        ...(fields.verdict && fields.verdict !== 'pending' ? { verdict: fields.verdict, verdictAt: new Date() } : {}),
      })
      .where(eq(updateAttemptsTable.id, id))
  }

  /**
   * The newest attempts, each settled against the build running now
   * (`settleAttempt`) and the settled ones written back, so the verdict is
   * reached on the first read after the restart and never re-judged.
   */
  async updateHistory(input: {
    runningRevision: string | null
    now?: Date
    /** When this build started; a different build counts only if it started soon after the press. */
    runningSince?: Date
    limit?: number
  }): Promise<UpdateAttempt[]> {
    const now = input.now ?? new Date()
    const runningSince = input.runningSince ?? new Date(Date.now() - process.uptime() * 1000)
    const rows = await this.db
      .select()
      .from(updateAttemptsTable)
      .orderBy(desc(updateAttemptsTable.createdAt), desc(updateAttemptsTable.id))
      .limit(Math.max(1, Math.min(input.limit ?? 10, 50)))
    const attempts: UpdateAttempt[] = []
    for (const row of rows) {
      let attempt: UpdateAttempt = {
        ...row,
        outcome: row.outcome as AttemptOutcome,
        verdict: row.verdict as AttemptVerdict,
      }
      const settled = settleAttempt(attempt, input.runningRevision, now, runningSince)
      if (settled) {
        await this.db
          .update(updateAttemptsTable)
          .set({ verdict: settled.verdict, verdictAt: now, revisionAfter: settled.revisionAfter })
          .where(and(eq(updateAttemptsTable.id, row.id), eq(updateAttemptsTable.verdict, 'pending')))
        attempt = { ...attempt, ...settled, verdictAt: now }
      }
      attempts.push(attempt)
    }
    return attempts
  }

  async latestBackup(): Promise<DatabaseBackup | null> {
    const [row] = await this.db
      .select()
      .from(databaseBackupsTable)
      .orderBy(desc(databaseBackupsTable.takenAt), desc(databaseBackupsTable.id))
      .limit(1)
    return row ?? null
  }

  /** The latest backup, when it failed and this person has not said "Got it" to it. */
  async backupNotice(): Promise<BackupNotice | null> {
    const latest = await this.latestBackup()
    if (!latest || latest.ok) return null
    if (this.actorUserId) {
      const [seen] = await this.db
        .select({ backupId: backupNoticeDismissalsTable.backupId })
        .from(backupNoticeDismissalsTable)
        .where(
          and(
            eq(backupNoticeDismissalsTable.backupId, latest.id),
            eq(backupNoticeDismissalsTable.userId, this.actorUserId),
          ),
        )
      if (seen) return null
    }
    return {
      id: latest.id,
      takenAt: latest.takenAt,
      reason: latest.reason ?? 'the reason was not recorded',
      migrations: latest.migrations,
    }
  }

  async dismissBackupNotice(backupId: Id): Promise<void> {
    if (!this.actorUserId) throw new EngineError('Saying "Got it" needs someone signed in')
    await this.db
      .insert(backupNoticeDismissalsTable)
      .values({ backupId, userId: this.actorUserId })
      .onConflictDoNothing()
  }
}

/** What a person gives for an income source; the engine checks it and records it. */
export interface IncomeSourceInput {
  /** A household member, or null with `person` typed for someone outside it. */
  personUserId: Id | null
  person: string
  name: string
  frequency: Frequency
  startedOn: CivilDate | null
  annualSalaryCents: Cents | null
  grossPerCheckCents: Cents | null
  pretax: PaystubLine[]
  taxes: PaystubLine[]
  netPerCheckCents: Cents | null
  spendingShareBasisPoints: number
}

function lineToJson(line: PaystubLine): { label: string; cents: Cents | null; percent_basis_points: number | null } {
  return { label: line.label.trim(), cents: line.cents ?? null, percent_basis_points: line.percentBasisPoints ?? null }
}

function linesFromJson(raw: unknown): PaystubLine[] {
  if (!Array.isArray(raw)) return []
  return raw.map((l: { label?: unknown; cents?: unknown; percent_basis_points?: unknown }) => ({
    label: typeof l.label === 'string' ? l.label : '',
    cents: typeof l.cents === 'number' ? l.cents : null,
    percentBasisPoints: typeof l.percent_basis_points === 'number' ? l.percent_basis_points : null,
  }))
}

function toIncomeSource(r: typeof incomeSourcesTable.$inferSelect, person: string): IncomeSource {
  return {
    id: r.id,
    personUserId: r.personUserId,
    person,
    name: r.name,
    frequency: r.frequency,
    startedOn: (r.startedOn as CivilDate | null) ?? null,
    annualSalaryCents: r.annualSalaryCents,
    grossPerCheckCents: r.grossPerCheckCents,
    pretax: linesFromJson(r.pretaxLines),
    taxes: linesFromJson(r.taxLines),
    netPerCheckCents: r.netPerCheckCents,
    spendingShareBasisPoints: r.spendingShareBasisPoints,
    state: r.state === 'ended' ? 'ended' : 'active',
    simplifiNames: r.simplifiNames,
  }
}

function toRecurringItem(r: typeof recurringExpensesTable.$inferSelect): RecurringItem {
  return {
    id: r.id,
    name: r.name,
    source: r.source === 'manual' ? 'manual' : 'simplifi',
    direction: r.direction === 'in' ? 'in' : 'out',
    amountCents: r.amountCents,
    frequency: r.frequency,
    nextAmountCents: r.nextAmountCents,
    nextDate: (r.nextDate as CivilDate | null) ?? null,
    account: r.account,
    accountType: r.accountType,
    category: r.category,
    kind: r.kind,
    endedOn: (r.endedOn as CivilDate | null) ?? null,
  }
}

/** A pasted row's columns, as written on an add or over a live item. */
function rowColumns(row: SimplifiRow) {
  return {
    name: row.name,
    direction: row.direction,
    amountCents: row.amountCents,
    frequency: row.frequency,
    nextAmountCents: row.nextAmountCents,
    nextDate: row.nextDate,
    account: row.account,
    accountType: row.accountType,
    category: row.category,
    kind: row.kind,
  }
}

function toPackage(r: typeof packagesTable.$inferSelect): Package {
  return {
    id: r.id,
    householdId: r.householdId,
    name: r.name,
    state: r.state,
    module: r.module,
    detail: r.detail,
    createdAt: r.createdAt as CivilDate,
    committedAt: (r.committedAt as CivilDate | null) ?? null,
  }
}

function toReserveAccount(r: typeof reserveAccountsTable.$inferSelect): ReserveAccount {
  return {
    id: r.id,
    householdId: r.householdId,
    name: r.name,
    institutionLabel: r.institutionLabel,
    scope: r.scope,
    ownerUserId: r.ownerUserId,
    active: r.active,
  }
}

/** A debt's link as the engine keeps it (D60): a web address or nothing, refused in the form's own words. */
function debtLinkOrRefuse(raw: string | null | undefined): string | null {
  if (raw === undefined || raw === null) return null
  const link = parseDebtLink(raw)
  if (!link.ok) throw new EngineError(link.message)
  return link.url
}

function toDebt(r: typeof debtsTable.$inferSelect): Debt {
  return {
    id: r.id,
    householdId: r.householdId,
    name: r.name,
    category: r.category,
    balanceCents: r.balanceCents,
    balanceAsOf: r.balanceAsOf as CivilDate,
    aprBasisPoints: r.aprBasisPoints,
    promoRules: (r.promoRules as PromoRule[]) ?? [],
    minPaymentRule: r.minPaymentRule as MinPaymentRule,
    creditLimitCents: r.creditLimitCents,
    plannedPaymentCents: r.plannedPaymentCents,
    paymentDay: r.paymentDay,
    enteredOn: r.enteredOn as CivilDate,
    linkUrl: r.linkUrl,
    transferOffer: (r.transferOffer as TransferOffer | null) ?? null,
    fixedPayment: r.fixedPayment,
    state: r.state,
    assetId: r.assetId,
  }
}

function toAsset(r: typeof assetsTable.$inferSelect): Asset {
  return {
    id: r.id,
    householdId: r.householdId,
    name: r.name,
    kind: r.kind,
    valueCents: r.valueCents,
    valueAsOf: r.valueAsOf as CivilDate,
    sellingCostBasisPoints: r.sellingCostBasisPoints,
    state: r.state,
    cityMpg: r.cityMpg,
    highwayMpg: r.highwayMpg,
  }
}

/** A trip row with its people (D73), read from trip_people; the row's own travelers column is the raw copy and is never read. */
function toTrip(r: typeof tripsTable.$inferSelect, travelers: TripTraveler[]): Trip {
  return {
    id: r.id,
    householdId: r.householdId,
    name: r.name,
    destination: r.destination as TripDestination,
    startDate: r.startDate as CivilDate,
    endDate: r.endDate as CivilDate,
    travelers,
    home: (r.home as HomeLocation | null) ?? null,
    car: tripCarOf(r),
    chosenVariantId: r.chosenVariantId,
    packageId: r.packageId,
    sentOn: (r.sentOn as CivilDate | null) ?? null,
    createdAt: r.createdAt as CivilDate,
    retiredAt: (r.retiredAt as CivilDate | null) ?? null,
    lockedOn: r.lockedOn,
    parkDaysWanted: r.parkDaysWanted,
    parkHopper: r.parkHopper,
  }
}

/** A trip locked in keeps its dates until it is opened up again. */
function assertDatesOpen(trip: Trip): void {
  if (trip.lockedOn) throw new EngineError('This trip is locked in, so its dates stay as they are. Change them under "Change what we decided" on the trip.')
}

/** The trip's car from its typed columns (D67). The table's checks make these the only shapes. */
function tripCarOf(r: Pick<typeof tripsTable.$inferSelect, 'vehicleId' | 'carTypedMpg' | 'carSeats'>): TripCar | null {
  if (r.carSeats === null) return null
  if (r.vehicleId !== null) return { source: 'vehicle', vehicleId: r.vehicleId, seats: r.carSeats }
  if (r.carTypedMpg !== null) return { source: 'typed', mpg: r.carTypedMpg, seats: r.carSeats }
  throw new EngineError('A trip has seats but no car')
}

/** The columns a trip's car is written to (D67). */
function tripCarColumns(car: TripCar | null): { vehicleId: Id | null; carTypedMpg: number | null; carSeats: number | null } {
  if (!car) return { vehicleId: null, carTypedMpg: null, carSeats: null }
  return car.source === 'vehicle'
    ? { vehicleId: car.vehicleId, carTypedMpg: null, carSeats: car.seats }
    : { vehicleId: null, carTypedMpg: car.mpg, carSeats: car.seats }
}

function toVariant(r: typeof tripVariantsTable.$inferSelect): TripVariant {
  return {
    id: r.id,
    tripId: r.tripId,
    name: r.name,
    choices: r.choices as VariantChoices,
    createdAt: r.createdAt as CivilDate,
  }
}

function toTripLine(r: typeof tripLinesTable.$inferSelect): TripLine {
  return {
    id: r.id,
    variantId: r.variantId,
    category: r.category,
    label: r.label,
    quantity: r.quantity,
    unitAmountCents: r.unitAmountCents,
    dueDate: r.dueDate as CivilDate,
    reserveAccountId: r.reserveAccountId,
    source: r.source,
    asOf: r.asOf as CivilDate,
    note: r.note,
    sort: r.sort,
    quantityTyped: r.quantityTyped,
  }
}

/** The way the plan follows: the one that went to Plans, else the first priced. */
function planningVariant<V extends TripVariant>(trip: Trip, variants: readonly V[]): V | null {
  return variants.find((v) => v.id === trip.chosenVariantId) ?? variants[0] ?? null
}

function tidyReservation(r: Omit<TripReservation, 'id' | 'tripId'>): Omit<TripReservation, 'id' | 'tripId'> {
  return {
    date: r.date,
    time: r.time?.trim() || null,
    kind: r.kind,
    name: r.name.trim(),
    park: r.park ?? null,
    confirmation: r.confirmation?.trim() || null,
    party: r.party,
    perPersonCents: r.perPersonCents ?? null,
    lineId: r.lineId ?? null,
    note: r.note?.trim() || null,
  }
}

/** What a day goes on to once changed: what was asked for, else what it had, while that still makes sense. */
function hopsAfter(before: TripDay, patch: Partial<{ park: TripPark; plan: Partial<TripDay['plan']> }>): Pick<TripDay['plan'], 'alsoParks'> {
  const park = patch.park ?? before.park
  const kept = patch.plan?.parkChosen === false || !isThemePark(park) ? [] : (before.plan.alsoParks ?? []).filter((p) => p !== park)
  const also = patch.plan?.alsoParks ?? kept
  return also.length > 0 ? { alsoParks: also } : {}
}

function toTripDay(r: typeof tripDaysTable.$inferSelect): TripDay {
  const plan = (r.plan as Partial<TripDay['plan']> | null) ?? {}
  const listed: unknown = plan.alsoParks
  const also = Array.isArray(listed) ? TRIP_PARKS.filter((p) => listed.includes(p)).sort((a, b) => listed.indexOf(a) - listed.indexOf(b)) : []
  return {
    id: r.id,
    tripId: r.tripId,
    date: r.date as CivilDate,
    park: r.park,
    plan: { notes: typeof plan.notes === 'string' ? plan.notes : '', ropeDrop: plan.ropeDrop === true, parkChosen: plan.parkChosen === true, ...(plan.locked === true ? { locked: true } : {}), ...(plan.restPlanned === true ? { restPlanned: true } : {}), ...(also.length > 0 ? { alsoParks: also } : {}) },
    sort: r.sort,
  }
}

function toReservation(r: typeof tripReservationsTable.$inferSelect): TripReservation {
  return {
    id: r.id,
    tripId: r.tripId,
    date: r.date as CivilDate,
    time: r.time,
    kind: r.kind,
    name: r.name,
    park: r.park,
    confirmation: r.confirmation,
    party: r.party,
    perPersonCents: r.perPersonCents,
    lineId: r.lineId,
    note: r.note,
  }
}

function toTask(r: typeof tripTasksTable.$inferSelect): TripTask {
  return {
    id: r.id,
    tripId: r.tripId,
    kind: r.kind,
    label: r.label,
    dueOn: r.dueOn as CivilDate,
    doneOn: (r.doneOn as CivilDate | null) ?? null,
    link: r.link,
    lineId: r.lineId,
    sort: r.sort,
    generated: r.generated,
    key: r.key,
  }
}

function toSchoolDayOff(r: typeof schoolDaysOffTable.$inferSelect): SchoolDayOff {
  return {
    id: r.id,
    householdId: r.householdId,
    date: r.date as CivilDate,
    label: r.label,
    schoolYear: r.schoolYear,
    source: r.source,
    sourceUrl: r.sourceUrl,
    recordedOn: r.recordedOn as CivilDate,
  }
}

function toSchoolYearDay(r: typeof schoolYearDaysTable.$inferSelect): SchoolYearDay {
  return { schoolYear: r.schoolYear, which: r.which as SchoolYearBound, date: r.date as CivilDate, source: r.source, sourceUrl: r.sourceUrl }
}

function toDvcListing(r: typeof dvcListingsTable.$inferSelect): DvcListing {
  return {
    resort: r.resort,
    room: r.room,
    checkIn: r.checkIn as CivilDate,
    nights: r.nights,
    points: r.points,
    priceCents: r.priceCents,
    sourceUrl: r.sourceUrl,
    source: r.source,
    seenOn: r.seenOn as CivilDate,
  }
}

function toParkWeather(r: typeof parkWeatherTable.$inferSelect): ParkWeather {
  return {
    destination: r.destination as TripDestination,
    date: r.date as CivilDate,
    highF: r.highF,
    lowF: r.lowF,
    precipChance: r.precipChance,
    horizon: r.horizon,
    source: r.source,
    fetchedOn: r.fetchedOn as CivilDate,
  }
}

function toParkHours(r: typeof parkHoursTable.$inferSelect): ParkHours {
  return {
    destination: r.destination as TripDestination,
    park: r.park,
    date: r.date as CivilDate,
    opens: r.opens,
    closes: r.closes,
    earlyEntry: r.earlyEntry,
    extendedEvening: r.extendedEvening,
    source: r.source,
    fetchedOn: r.fetchedOn as CivilDate,
  }
}

function toCrowdLevel(r: typeof crowdLevelsTable.$inferSelect): CrowdLevel {
  return {
    destination: r.destination as TripDestination,
    date: r.date as CivilDate,
    park: r.park,
    level: r.level,
    source: r.source,
    fetchedOn: r.fetchedOn as CivilDate,
  }
}

function dayEventShape(d: TripDay) {
  return { date: d.date, park: d.park, plan: d.plan }
}

function reservationEventShape(r: TripReservation) {
  return {
    date: r.date,
    time: r.time,
    kind: r.kind,
    name: r.name,
    park: r.park,
    confirmation: r.confirmation,
    party: r.party,
    per_person_cents: r.perPersonCents,
    line_id: r.lineId,
    note: r.note,
  }
}

function taskEventShape(t: TripTask) {
  return { kind: t.kind, label: t.label, due_on: t.dueOn, done_on: t.doneOn, link: t.link, line_id: t.lineId, generated: t.generated, key: t.key }
}

/** A person row, shown by the account's first name while linked (D73). The table's checks keep the band one of three. */
function toPerson(r: typeof peopleTable.$inferSelect, accountFirstName: string | null): Person {
  return {
    id: r.id,
    name: shownName(r.name, r.userId === null ? null : accountFirstName),
    typedName: r.name,
    band: travelerBandOf(r.band),
    driver: r.driver,
    parkHopper: r.parkHopper,
    userId: r.userId,
    usualPosition: r.usualPosition,
    retiredAt: r.retiredAt,
  }
}

/** What a person's event keeps: the facts as typed, never the account's name or email. */
function personEventShape(p: Person) {
  return {
    name: p.typedName,
    band: p.band,
    driver: p.driver,
    park_hopper: p.parkHopper,
    user_id: p.userId,
    usual_position: p.usualPosition,
    retired_at: p.retiredAt,
  }
}

function tripEventShape(t: Trip) {
  return {
    name: t.name,
    destination: t.destination,
    start_date: t.startDate,
    end_date: t.endDate,
    travelers: t.travelers,
    home: t.home,
    car: t.car
      ? { vehicle_id: t.car.source === 'vehicle' ? t.car.vehicleId : null, typed_mpg: t.car.source === 'typed' ? t.car.mpg : null, seats: t.car.seats }
      : null,
  }
}

function variantEventShape(v: TripVariant) {
  return { name: v.name, choices: v.choices }
}

function lineEventShape(l: TripLine) {
  return {
    category: l.category,
    label: l.label,
    quantity: l.quantity,
    unit_amount_cents: l.unitAmountCents,
    due_date: l.dueDate,
    reserve_account_id: l.reserveAccountId,
    source: l.source,
    as_of: l.asOf,
    note: l.note,
  }
}

function assetEventShape(a: Asset) {
  return {
    name: a.name,
    kind: a.kind,
    value_cents: a.valueCents,
    value_as_of: a.valueAsOf,
    selling_cost_basis_points: a.sellingCostBasisPoints,
    state: a.state,
    city_mpg: a.cityMpg,
    highway_mpg: a.highwayMpg,
  }
}

/** The share-out's first step, as the debt step must see it: what is already going at each debt. */

function toLineItem(r: typeof lineItemsTable.$inferSelect): LineItem {
  return {
    id: r.id,
    packageId: r.packageId,
    label: r.label,
    unitAmountCents: r.unitAmountCents,
    quantity: r.quantity,
    dueDate: r.dueDate as CivilDate,
    reserveAccountId: r.reserveAccountId,
    state: r.state,
    recurrence: recurrenceOf(r.recurEvery, r.recurUnit),
    timelineStart: r.timelineStart,
    timelineStartDate: (r.timelineStartDate as CivilDate | null) ?? null,
    ...(r.feeDebtId ? { feeDebtId: r.feeDebtId } : {}),
  }
}
