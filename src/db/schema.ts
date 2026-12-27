/**
 * Database schema (PRD §3).
 *
 * Six stored objects plus household/user plumbing. Only human assertions live
 * here: what was planned, what was confirmed, what the rules are. Every derived
 * figure -- accrual components, weekly rates, should-have-saved curves, drift,
 * priority scores, ladders, allocations, projections -- is computed on read by
 * the derivation module and is deliberately absent from this file (D9).
 *
 * Money is integer cents throughout (PRD §10). Dates that a human reasons about
 * as calendar dates (due dates, as-of dates) are `date` columns read as strings,
 * never timestamps, so no timezone can shift them.
 */

import { relations, sql } from 'drizzle-orm'
import {
  bigint,
  boolean,
  check,
  date,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  primaryKey,
  smallint,
  text,
  timestamp,
  uniqueIndex,
  uuid,
  type AnyPgColumn,
} from 'drizzle-orm/pg-core'

/** Integer cents. Signed, because reductions and refunds are legal. */
const cents = (name: string) => bigint(name, { mode: 'number' })

export const packageStateEnum = pgEnum('package_state', ['simulated', 'active', 'retired'])
export const lineItemStateEnum = pgEnum('line_item_state', [
  'planned',
  'accruing',
  'due',
  'retired',
])
/**
 * Who may write to a reserve account. Reads are unrestricted within the
 * household either way (PRD §2): this is ownership, not secrecy.
 */
export const accountScopeEnum = pgEnum('account_scope', ['household', 'individual'])

/**
 * How often a line item comes round again, as an interval: `recur_every` of
 * `recur_unit`. Both null is a one-off. A recurring item rolls its due date
 * forward in place when confirmed spent, rather than retiring (PRD D8).
 *
 * An interval rather than a fixed menu, because a bill every 3 weeks or an
 * inspection every 2 years is as ordinary as an annual one.
 */
export const recurrenceUnitEnum = pgEnum('recurrence_unit', ['day', 'week', 'month', 'year'])
/** Where a part's money timeline begins (PRD D30; 'typed' names a day, D33). */
export const timelineStartEnum = pgEnum('timeline_start', ['last_occurrence', 'commit', 'typed'])

export const debtCategoryEnum = pgEnum('debt_category', ['consumer', 'auto', 'mortgage'])
export const debtStateEnum = pgEnum('debt_state', ['open', 'paid_off'])
export const assetKindEnum = pgEnum('asset_kind', ['home', 'vehicle'])
export const assetStateEnum = pgEnum('asset_state', ['owned', 'sold'])

/** The closed set of event kinds (PRD §3). Growing it is a deliberate change. */
export const eventKindEnum = pgEnum('event_kind', [
  'package_committed',
  'line_item_changed',
  'balance_confirmed',
  'spend_confirmed',
  'payment_confirmed',
  'debt_balance_updated',
  'allocation_entered',
  'instruction_issued',
  'instruction_confirmed',
  // Editing (migration 0004). Each is the audit trail for a row change that
  // the accrual math or a person may later need to explain.
  'line_item_added',
  'line_item_retired',
  'package_retired',
  'debt_updated',
  'debt_removed',
  /** A check-in counted money already in the account toward its plans (PRD §5). */
  'opening_recorded',
  /**
   * A finished plan taken off the books for good (migration 0008). The row
   * goes; this event keeps what it was, so the log still explains the
   * money that went through it.
   */
  'package_deleted',
  // Equity (migration 0009, PRD §15). A value is a dated fact a person read
  // off Zillow or KBB, so every change to one is kept.
  'asset_added',
  'asset_changed',
  'asset_removed',
  /**
   * A person ended an instruction early (PRD D18, rev 28; migration 0010):
   * withdrew an open ask, or stopped a running bump or cut that day. The
   * issued and confirmed events stay as they were; this one closes the
   * window, and everything derived reads the earlier end.
   */
  'instruction_ended',
  // The trip planner (migration 0011, PRD §16). Every figure on a trip is a
  // stated fact, so every change to one is kept; the send records which way
  // of doing it became the plan.
  'trip_changed',
  'trip_sent',
  /**
   * The household's school calendar changed (migration 0013, PRD §16 D25):
   * days off typed, removed, or imported from a feed, a PDF or a page. The
   * payload says what was added and removed and where it came from.
   */
  'school_calendar_changed',
  /**
   * "Did this get spent?" snoozed until a day (migration 0017, PRD D38).
   * The payload names the part, the due date asked about and the day it
   * wakes; the latest for a part's due date decides, and "Wake it up" is one
   * that wakes today. No figure reads it: the money stays held.
   */
  'close_out_snoozed',
  // Income and the recurring list (migration 0021, PRD §14 D52).
  /** A recurring item added, changed, ended or pasted from Simplifi; or the Simplifi names of an account, debt or income source changed. */
  'expense_changed',
  /** An income source added, changed or ended. */
  'income_changed',
  /** A bonus or commission payment that landed, or one taken back off the log. */
  'income_received',
  // Rounds (migration 0023, PRD D53). A repeating part moves on by itself on
  // its date; what is spent against a round, and when it is finished, are
  // these facts, each naming the part and the round's due date.
  /** Money that went out against a round, before or after its date: { line_item_id, round_due, amount_cents }. */
  'spend_recorded',
  /** A person said a round is finished; what it still held stays in the account: { line_item_id, round_due }. */
  'round_finished',
  /** The round's target put back to its full total; the spends before stay spent: { line_item_id, round_due }. */
  'round_saved_back_up',
  /** An earlier spend, finish or save back up taken back: { event_id }. Never an edit (migration 0001). */
  'event_undone',
  /** A nightly price we were quoted, typed or removed (migration 0025, PRD D55): { before, after }. */
  'lodging_quote_changed',
  // Every money fact written with its event (migration 0027, the layering
  // plan's Phase 4): the rows that used to be created or renamed with nothing
  // in the log beside them.
  /** A reserve account created: its name, label, scope and owner. */
  'account_added',
  /** A plan created through the intake contract, as a draft: its name, module and every part as it was. */
  'package_created',
  /** A plan's name changed: { package_id, before, after }. */
  'package_renamed',
  /** A debt entered: its terms and the balance stated with it. */
  'debt_added',
  // Paid on credit (migration 0031): a plan's spend that went on a card is a
  // spend_recorded naming the card (debt_id); these are the two steps that
  // put it right, each naming the charges (spend event ids) it covered.
  /** The plans' money moved into the bills account: { from_reserve_account_id, to_reserve_account_id, charge_ids, amount_cents }. */
  'credit_moved',
  /** The card paid for what plans put on it: { debt_id, charge_ids, amount_cents }. */
  'credit_paid',
])

export const tripLineCategoryEnum = pgEnum('trip_line_category', [
  'travel',
  'lodging',
  'tickets',
  'lightning_lane',
  'dining',
  'photos',
  'souvenirs',
  'promotion',
  'contingency',
])
/** Where a trip figure came from: a person, a quote they read, or one of the two fetches (PRD D20). */
export const tripLineSourceEnum = pgEnum('trip_line_source', ['typed', 'quote', 'fetched'])

// Planning a trip (migration 0012, PRD §16 D22-D23). What a day is for, what
// kind of booking a reservation is, what kind of to-do a task is.
export const tripParkEnum = pgEnum('trip_park', [
  'magic_kingdom',
  'epcot',
  'hollywood_studios',
  'animal_kingdom',
  'water_park',
  'other',
  'rest',
  'travel',
  'universal_studios',
  'islands_of_adventure',
  'epic_universe',
  'disney_springs',
  'citywalk',
])
export const tripReservationKindEnum = pgEnum('trip_reservation_kind', [
  'dining',
  'lightning_lane',
  'experience',
  'flight',
  'lodging',
  'transport',
  'other',
])
export const tripTaskKindEnum = pgEnum('trip_task_kind', ['book', 'pay', 'buy', 'pack', 'do'])

/**
 * How the system learned an actual (commercial-path seam 2). Manual entry is
 * v1's only implementation; a feed becomes a second one when ingestion arrives,
 * without changing how a confirmation is recorded.
 */
export const confirmationSourceEnum = pgEnum('confirmation_source', ['manual', 'feed'])
export const weatherHorizonEnum = pgEnum('weather_horizon', ['forecast', 'subseasonal', 'normal'])
/** How often money comes or goes (PRD §14, D52). Each is a whole number of times a year. */
export const frequencyEnum = pgEnum('frequency', [
  'weekly',
  'biweekly',
  'semimonthly',
  'monthly',
  'quarterly',
  'semiannual',
  'yearly',
])

export const households = pgTable('households', {
  id: uuid('id').primaryKey().defaultRandom(),
  name: text('name').notNull(),
  timezone: text('timezone').notNull().default('America/Chicago'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
})

/**
 * Identity lives in the IdP; this table caches what the UI needs and nothing
 * more. A user is keyed by (issuer, subject) from the ID token, so swapping or
 * adding a provider never touches tenancy (PRD §2).
 */
export const users = pgTable(
  'users',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    issuer: text('issuer').notNull(),
    subject: text('subject').notNull(),
    email: text('email').notNull(),
    displayName: text('display_name'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex('users_issuer_subject_idx').on(t.issuer, t.subject)],
)

/** Household membership is an app-domain table, never an IdP concept (PRD §2). */
export const householdMembers = pgTable(
  'household_members',
  {
    householdId: uuid('household_id')
      .notNull()
      .references(() => households.id, { onDelete: 'cascade' }),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    // No roles in v1; the column is reserved so adding them is not a migration
    // of every membership row.
    role: text('role').notNull().default('member'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex('household_members_pk').on(t.householdId, t.userId)],
)

/** Signup allowlist (PRD §2): only these emails can create a session in v1. */
export const allowedEmails = pgTable('allowed_emails', {
  email: text('email').primaryKey(),
  householdId: uuid('household_id')
    .notNull()
    .references(() => households.id, { onDelete: 'cascade' }),
})

export const reserveAccounts = pgTable(
  'reserve_accounts',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    householdId: uuid('household_id')
      .notNull()
      .references(() => households.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    institutionLabel: text('institution_label').notNull(),
    scope: accountScopeEnum('scope').notNull().default('household'),
    /** Set only for an individual account; that user alone may write to it. */
    ownerUserId: uuid('owner_user_id').references(() => users.id, { onDelete: 'restrict' }),
    active: boolean('active').notNull().default(true),
    /**
     * The names Simplifi knows this by in its recurring list (PRD D52). A
     * pasted row with one of them is linked here, and Ballast's figure is the
     * one that counts.
     */
    simplifiNames: text('simplifi_names').array().notNull().default(sql`'{}'::text[]`),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('reserve_accounts_household_idx').on(t.householdId),
    uniqueIndex('reserve_accounts_name_idx').on(t.householdId, t.name),
    // An individual account without an owner has nobody who can write to it;
    // a household account with one implies a restriction that is not enforced.
    // Both are silently wrong, so the database refuses them.
    check(
      'reserve_accounts_owner_matches_scope',
      sql`(${t.scope} = 'individual') = (${t.ownerUserId} is not null)`,
    ),
  ],
)

export const packages = pgTable(
  'packages',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    householdId: uuid('household_id')
      .notNull()
      .references(() => households.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    state: packageStateEnum('state').notNull().default('simulated'),
    /** Which planner emitted this package. "manual" is v1's only producer. */
    module: text('module').notNull().default('manual'),
    /** Module-owned richness. The core engine never reads this. */
    detail: jsonb('detail'),
    createdAt: date('created_at').notNull(),
    /** Null until committed. The start of every base accrual component. */
    committedAt: date('committed_at'),
  },
  (t) => [index('packages_household_idx').on(t.householdId, t.state)],
)

export const lineItems = pgTable(
  'line_items',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    householdId: uuid('household_id')
      .notNull()
      .references(() => households.id, { onDelete: 'cascade' }),
    packageId: uuid('package_id')
      .notNull()
      .references(() => packages.id, { onDelete: 'cascade' }),
    label: text('label').notNull(),
    unitAmountCents: cents('unit_amount_cents').notNull(),
    quantity: bigint('quantity', { mode: 'number' }).notNull().default(1),
    dueDate: date('due_date').notNull(),
    reserveAccountId: uuid('reserve_account_id')
      .notNull()
      .references(() => reserveAccounts.id, { onDelete: 'restrict' }),
    state: lineItemStateEnum('state').notNull().default('planned'),
    recurEvery: integer('recur_every'),
    recurUnit: recurrenceUnitEnum('recur_unit'),
    /**
     * 'commit' at the column level so rows from before D30 keep exactly the
     * behaviour they had; the intake and add paths set 'last_occurrence' for
     * a part that comes round again unless told otherwise.
     */
    timelineStart: timelineStartEnum('timeline_start').notNull().default('commit'),
    /**
     * The day a person gave (D33): present exactly when `timeline_start` is
     * 'typed'. A fact; the timeline that runs from it is derived.
     */
    timelineStartDate: date('timeline_start_date'),
    /**
     * The card whose annual fee this part is: the part is the fee, its one
     * stored copy, and it is changed from the card. null means: not an annual
     * fee (or its card has since been removed, which also retires the part).
     */
    feeDebtId: uuid('fee_debt_id').references((): AnyPgColumn => debts.id, { onDelete: 'set null' }),
  },
  (t) => [
    index('line_items_package_idx').on(t.packageId),
    // A card has one annual fee at a time; a fee taken off stays behind, retired.
    uniqueIndex('line_items_one_fee_per_debt')
      .on(t.feeDebtId)
      .where(sql`${t.feeDebtId} is not null and ${t.state} <> 'retired'`),
    // A one-off has no last time it came round, so its timeline starts at commit.
    check(
      'line_items_one_off_starts_at_commit',
      sql`${t.recurEvery} is not null or ${t.timelineStart} = 'commit'`,
    ),
    // A day is given exactly when the choice is 'typed'. Compared as text so
    // the migration that adds the enum value can add this in the same
    // transaction: a value added by ALTER TYPE cannot be used as the enum
    // until that transaction commits, and the migrator runs in one.
    check(
      'line_items_typed_start_has_date',
      sql`(${t.timelineStartDate} is not null) = (${t.timelineStart}::text = 'typed')`,
    ),
    // An interval is both halves or neither. Half of one -- a number with no
    // unit -- has no meaning, and the roll-forward would silently do nothing.
    check(
      'line_items_recurrence_is_whole',
      sql`(${t.recurEvery} is null) = (${t.recurUnit} is null)`,
    ),
    index('line_items_account_idx').on(t.householdId, t.reserveAccountId, t.state),
  ],
)

/**
 * A home or vehicle the household owns (PRD §15, object #9). Its value is a
 * stated fact with the date it was checked, never fetched: nothing here
 * pretends to know what a house is worth.
 */
export const assets = pgTable(
  'assets',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    householdId: uuid('household_id')
      .notNull()
      .references(() => households.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    kind: assetKindEnum('kind').notNull(),
    valueCents: cents('value_cents').notNull(),
    valueAsOf: date('value_as_of').notNull(),
    /** What selling takes off the top, basis points: 700 = 7%. */
    sellingCostBasisPoints: integer('selling_cost_basis_points').notNull(),
    state: assetStateEnum('state').notNull().default('owned'),
    /** Miles per gallon around town, as stated (D67). null means: not stated; always null on a home. */
    cityMpg: integer('city_mpg'),
    /** Miles per gallon on the highway, as stated (D67). null means: not stated; always null on a home. */
    highwayMpg: integer('highway_mpg'),
  },
  (t) => [
    index('assets_household_idx').on(t.householdId, t.state),
    check(
      'assets_mpg_only_on_a_vehicle',
      sql`${t.kind} = 'vehicle' or (${t.cityMpg} is null and ${t.highwayMpg} is null)`,
    ),
    check(
      'assets_mpg_in_range',
      sql`(${t.cityMpg} is null or ${t.cityMpg} between 1 and 200) and (${t.highwayMpg} is null or ${t.highwayMpg} between 1 and 200)`,
    ),
    check('assets_value_not_negative', sql`${t.valueCents} >= 0`),
    check(
      'assets_selling_cost_in_range',
      sql`${t.sellingCostBasisPoints} between 0 and 5000`,
    ),
  ],
)

export const debts = pgTable(
  'debts',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    householdId: uuid('household_id')
      .notNull()
      .references(() => households.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    category: debtCategoryEnum('category').notNull(),
    balanceCents: cents('balance_cents').notNull(),
    balanceAsOf: date('balance_as_of').notNull(),
    /**
     * When the stated balance above was recorded (PRD D49 (2)). The balance on
     * the row is the last one a person stated; payments marked done after this
     * moment come off it on every read, and are never written into it.
     */
    balanceRecordedAt: timestamp('balance_recorded_at', { withTimezone: true }).notNull().defaultNow(),
    /** Annual percentage rate in basis points: 2499 = 24.99%. Integers, no float drift. */
    aprBasisPoints: bigint('apr_basis_points', { mode: 'number' }).notNull(),
    /** [{rate_basis_points, applies_to: 'full'|'amount', amount_cents?, until_date}] */
    promoRules: jsonb('promo_rules').notNull().default(sql`'[]'::jsonb`),
    /** {type: 'fixed'|'percent'|'percent_with_floor', value, floor_cents?} */
    minPaymentRule: jsonb('min_payment_rule').notNull(),
    creditLimitCents: cents('credit_limit_cents'),
    /**
     * What the household actually pays each month, when that is more than
     * the card's minimum. Null means "just the minimum". A stored fact about
     * the household, not the lender: it is what decides whether a deal-rate
     * balance is on track to clear before its rate ends.
     */
    plannedPaymentCents: cents('planned_payment_cents'),
    /**
     * The day of the month the regular payment goes out, 1-31 (PRD D49 (3)).
     * Null: no payment is assumed between stated balances.
     */
    paymentDay: smallint('payment_day'),
    /**
     * The day the debt was entered in Ballast (PRD D49 (9)): where interest a
     * deal charges back is counted from when the deal has no start date.
     */
    enteredOn: date('entered_on').notNull().default(sql`current_date`),
    fixedPayment: boolean('fixed_payment').notNull().default(false),
    state: debtStateEnum('state').notNull().default('open'),
    /** The home or vehicle this debt is secured on (PRD §15). Removing the asset unlinks it. */
    assetId: uuid('asset_id').references(() => assets.id, { onDelete: 'set null' }),
    /**
     * The names Simplifi knows this by in its recurring list (PRD D52). A
     * pasted row with one of them is linked here, and Ballast's figure is the
     * one that counts.
     */
    simplifiNames: text('simplifi_names').array().notNull().default(sql`'{}'::text[]`),
    /** The lender's page for this debt, opened from Ballast (PRD D60). Only a web address is stored. */
    linkUrl: text('link_url'),
    /**
     * A standing offer to move money onto this debt (PRD D61): the rate for
     * months or until a date (none for a line of credit's own rate), the fee
     * share and its minimum, the last day to transfer, whether interest is
     * charged back. A fact a person typed; what it would save is worked out
     * on demand and never stored.
     */
    transferOffer: jsonb('transfer_offer'),
  },
  (t) => [
    index('debts_household_idx').on(t.householdId, t.state),
    check('debts_payment_day_in_month', sql`${t.paymentDay} is null or ${t.paymentDay} between 1 and 31`),
    check('debts_link_is_web', sql`${t.linkUrl} is null or ${t.linkUrl} ~ '^https?://'`),
  ],
)

/**
 * A trip the household is pricing (PRD §16, D19): a planner module's own
 * object, not core. It holds who is going and when; each way of doing it is a
 * trip_variants row with its parts in trip_lines. Once a way is sent to Plans
 * the package is the truth and the trip only records which one went, when.
 */
export const trips = pgTable(
  'trips',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    householdId: uuid('household_id')
      .notNull()
      .references(() => households.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    destination: text('destination').notNull().default('wdw'),
    startDate: date('start_date').notNull(),
    endDate: date('end_date').notNull(),
    /**
     * [{name, band: 'adult'|'child'|'infant', driver?}]: the pre-Person raw
     * copy (D73, proposed; migration 0037). Who is on a trip is trip_people
     * now; this is kept exactly as it was written and never read or written
     * again. A trip made after 0037 holds [].
     */
    travelers: jsonb('travelers').notNull().default(sql`'[]'::jsonb`),
    /** {label, latitude, longitude}: copied from the household setting when the trip is made. */
    home: jsonb('home'),
    /**
     * The household vehicle this trip drives (D67); its stated miles per gallon
     * prices the fuel. null means: the trip drives no vehicle of the
     * household's: it has no car, or keeps the mpg typed on it before D67.
     */
    vehicleId: uuid('vehicle_id').references(() => assets.id),
    /** null means: no mpg typed on this trip; only a trip made before D67 holds one, kept until a vehicle is picked. */
    carTypedMpg: integer('car_typed_mpg'),
    /** Seats in the car. null means: no car on this trip (it would fly). */
    carSeats: integer('car_seats'),
    /** The way of doing it that became the plan. No foreign key: the variant table points here. */
    chosenVariantId: uuid('chosen_variant_id'),
    packageId: uuid('package_id').references(() => packages.id, { onDelete: 'set null' }),
    sentOn: date('sent_on'),
    createdAt: date('created_at').notNull(),
    retiredAt: date('retired_at'),
    /** null means: the dates are still being chosen; a date is the day the family locked the trip in. */
    lockedOn: date('locked_on'),
    /** null means: nobody has said how many Disney park days they want. */
    parkDaysWanted: integer('park_days_wanted'),
    /** null means: nobody has said for this trip, so what the household usually buys stands in. */
    parkHopper: boolean('park_hopper'),
  },
  (t) => [
    check('trips_park_days_wanted_in_range', sql`${t.parkDaysWanted} is null or ${t.parkDaysWanted} between 0 and 60`),
    index('trips_household_idx').on(t.householdId),
    check('trips_dates_in_order', sql`${t.endDate} >= ${t.startDate}`),
    // A car is a vehicle or a typed figure, never both; seats say there is a car.
    check(
      'trips_car_is_one_thing',
      sql`(${t.vehicleId} is null or ${t.carTypedMpg} is null) and ((${t.carSeats} is null) = (${t.vehicleId} is null and ${t.carTypedMpg} is null))`,
    ),
    check('trips_car_typed_mpg_in_range', sql`${t.carTypedMpg} is null or ${t.carTypedMpg} between 1 and 200`),
    check('trips_car_seats_in_range', sql`${t.carSeats} is null or ${t.carSeats} between 1 and 15`),
  ],
)

/**
 * One of the household's people (D73, proposed; migration 0037): who goes on
 * trips, with or without an account. A person linked to a signed-in member
 * is shown by the account's first name, as Income names a member; the typed
 * name is kept as the fallback. A child with no account is normal. Who
 * usually goes is the people with a usual position, in that order. A person
 * is never deleted once on a trip; `retired_at` puts them away instead.
 */
export const people = pgTable(
  'people',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    householdId: uuid('household_id')
      .notNull()
      .references(() => households.id, { onDelete: 'cascade' }),
    /** The name as typed. Empty only while linked to an account, whose first name is shown. */
    name: text('name').notNull().default(''),
    /** Disney's band today: 'adult' from 10, 'child' 3 to 9, 'infant' under 3. A trip keeps its own. */
    band: text('band').notNull(),
    /** Usually takes a turn at the wheel. Only an adult ticket can. */
    driver: boolean('driver').notNull().default(false),
    /** Park Hopper on this person's ticket when the usual party's choice is person by person (D68). */
    parkHopper: boolean('park_hopper').notNull().default(false),
    /**
     * The signed-in member this person is. null means: no account (a child,
     * a grandparent), shown by the typed name. One person per account per household.
     */
    userId: uuid('user_id').references(() => users.id, { onDelete: 'restrict' }),
    /** Place in who usually goes, from 0. null means: not one of who usually goes. */
    usualPosition: integer('usual_position'),
    /** null means: still one of the household's people; a date, put away on it and kept for the trips they were on. */
    retiredAt: date('retired_at'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('people_household_idx').on(t.householdId),
    uniqueIndex('people_household_user_idx').on(t.householdId, t.userId),
    check('people_band', sql`${t.band} in ('adult', 'child', 'infant')`),
    check('people_driver_is_adult', sql`not ${t.driver} or ${t.band} = 'adult'`),
    check('people_hopper_has_ticket', sql`not ${t.parkHopper} or ${t.band} <> 'infant'`),
    check('people_named', sql`${t.userId} is not null or btrim(${t.name}) <> ''`),
    check('people_usual_position', sql`${t.usualPosition} is null or ${t.usualPosition} >= 0`),
    check('people_retired_not_usual', sql`${t.retiredAt} is null or ${t.usualPosition} is null`),
  ],
)

/**
 * Who is on one trip (D73, proposed): a person, with the ticket band and the
 * Driver box as they are on this trip, so a child moving to an adult ticket
 * later never changes an old trip. In the order the trip lists them.
 */
export const tripPeople = pgTable(
  'trip_people',
  {
    tripId: uuid('trip_id')
      .notNull()
      .references(() => trips.id, { onDelete: 'cascade' }),
    personId: uuid('person_id')
      .notNull()
      // No action, not restrict: checked once a household's whole cascade is done.
      .references(() => people.id),
    band: text('band').notNull(),
    driver: boolean('driver').notNull().default(false),
    position: integer('position').notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.tripId, t.personId] }),
    index('trip_people_person_idx').on(t.personId),
    check('trip_people_band', sql`${t.band} in ('adult', 'child', 'infant')`),
    check('trip_people_driver_is_adult', sql`not ${t.driver} or ${t.band} = 'adult'`),
    check('trip_people_position', sql`${t.position} >= 0`),
  ],
)

export const tripVariants = pgTable(
  'trip_variants',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tripId: uuid('trip_id')
      .notNull()
      .references(() => trips.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    /** {travel, lodging, lightningLane, dining, parkDays, promotion?} */
    choices: jsonb('choices').notNull(),
    createdAt: date('created_at').notNull(),
  },
  (t) => [index('trip_variants_trip_idx').on(t.tripId)],
)

/**
 * One part of one way of doing the trip: a stated figure with its date and
 * where it came from. Quantity x figure is computed on read, never stored.
 */
export const tripLines = pgTable(
  'trip_lines',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    variantId: uuid('variant_id')
      .notNull()
      .references(() => tripVariants.id, { onDelete: 'cascade' }),
    category: tripLineCategoryEnum('category').notNull(),
    label: text('label').notNull(),
    quantity: integer('quantity').notNull().default(1),
    /** Negative only for a deal. */
    unitAmountCents: cents('unit_amount_cents').notNull(),
    dueDate: date('due_date').notNull(),
    reserveAccountId: uuid('reserve_account_id').references(() => reserveAccounts.id, { onDelete: 'set null' }),
    source: tripLineSourceEnum('source').notNull().default('typed'),
    asOf: date('as_of').notNull(),
    note: text('note'),
    sort: integer('sort').notNull().default(0),
    /** The person set how many (D69, proposed): a rebuild keeps the count with the figure. */
    quantityTyped: boolean('quantity_typed').notNull().default(false),
  },
  (t) => [
    index('trip_lines_variant_idx').on(t.variantId),
    check('trip_lines_quantity_not_negative', sql`${t.quantity} >= 0`),
    check(
      'trip_lines_sign_matches_category',
      sql`(${t.category} = 'promotion' and ${t.unitAmountCents} <= 0) or (${t.category} <> 'promotion' and ${t.unitAmountCents} >= 0)`,
    ),
  ],
)

/**
 * One date of a trip (PRD §16 D22): which park, or a rest or travel day, and
 * the day's notes. One row per date from the first day to the last, cut
 * again when the dates change. The planning tables are the module's own
 * facts; the core never reads them and the weekly math never sees them.
 */
export const tripDays = pgTable(
  'trip_days',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tripId: uuid('trip_id')
      .notNull()
      .references(() => trips.id, { onDelete: 'cascade' }),
    date: date('date').notNull(),
    park: tripParkEnum('park').notNull().default('rest'),
    /** {notes, ropeDrop, parkChosen, locked, restPlanned, alsoParks} -- locked is a day a person said stays as it is, absent when not; alsoParks is where the day goes on to with Park Hopper, absent when nowhere; parkChosen (D32) is absent on rows from before it and reads as false, as restPlanned does unless the plan set a rest day. */
    plan: jsonb('plan').notNull().default(sql`'{"notes":"","ropeDrop":false}'::jsonb`),
    sort: integer('sort').notNull().default(0),
  },
  (t) => [uniqueIndex('trip_days_trip_date_idx').on(t.tripId, t.date)],
)

/**
 * A hotel booked for part of a trip, said when the trip is locked in; a trip
 * may have several. Whose hotel it is comes from the resort list by name and
 * is never stored.
 */
export const tripStays = pgTable(
  'trip_stays',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tripId: uuid('trip_id')
      .notNull()
      .references(() => trips.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    checkIn: date('check_in').notNull(),
    /** The morning they leave, so its night is not in the stay. */
    checkOut: date('check_out').notNull(),
  },
  (t) => [
    uniqueIndex('trip_stays_trip_check_in_idx').on(t.tripId, t.checkIn),
    check('trip_stays_named', sql`btrim(${t.name}) <> ''`),
    check('trip_stays_a_night_or_more', sql`${t.checkOut} > ${t.checkIn}`),
  ],
)

/**
 * How much each theme park matters to the family on this trip: a must do,
 * one they would like, or one to skip. A park with no row is one they would
 * like. The park plan reads it; what the plan proposes is never stored.
 */
export const tripParkPriorities = pgTable(
  'trip_park_priorities',
  {
    tripId: uuid('trip_id')
      .notNull()
      .references(() => trips.id, { onDelete: 'cascade' }),
    park: tripParkEnum('park').notNull(),
    priority: text('priority').notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.tripId, t.park] }),
    check('trip_park_priorities_park', sql`${t.park}::text in ('magic_kingdom', 'epcot', 'hollywood_studios', 'animal_kingdom', 'universal_studios', 'islands_of_adventure', 'epic_universe')`),
    check('trip_park_priorities_priority', sql`${t.priority} in ('must_do', 'would_like', 'skip')`),
  ],
)

/**
 * Something booked for the trip, with its confirmation (D22). A cost per
 * person is a fact; what it comes to is computed, and when it points at a
 * part of the trip it is already counted there, never added twice.
 */
export const tripReservations = pgTable(
  'trip_reservations',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tripId: uuid('trip_id')
      .notNull()
      .references(() => trips.id, { onDelete: 'cascade' }),
    date: date('date').notNull(),
    /** "HH:MM", or null for an all-day booking. */
    time: text('time'),
    kind: tripReservationKindEnum('kind').notNull(),
    name: text('name').notNull(),
    park: tripParkEnum('park'),
    confirmation: text('confirmation'),
    party: integer('party').notNull().default(1),
    perPersonCents: cents('per_person_cents'),
    lineId: uuid('line_id').references(() => tripLines.id, { onDelete: 'set null' }),
    note: text('note'),
  },
  (t) => [
    index('trip_reservations_trip_idx').on(t.tripId, t.date),
    check('trip_reservations_party_not_negative', sql`${t.party} >= 0`),
    check('trip_reservations_cost_not_negative', sql`${t.perPersonCents} is null or ${t.perPersonCents} >= 0`),
  ],
)

/**
 * A to-do on the way to the trip (D22): what to book, pay, buy, pack or do,
 * and when. The timeline generates most of them, with a stable key so a
 * rebuild finds its own rows; a person's edit makes one theirs (generated
 * false) and the timeline leaves it alone from then on.
 */
export const tripTasks = pgTable(
  'trip_tasks',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tripId: uuid('trip_id')
      .notNull()
      .references(() => trips.id, { onDelete: 'cascade' }),
    kind: tripTaskKindEnum('kind').notNull().default('do'),
    label: text('label').notNull(),
    dueOn: date('due_on').notNull(),
    doneOn: date('done_on'),
    link: text('link'),
    lineId: uuid('line_id').references(() => tripLines.id, { onDelete: 'set null' }),
    sort: integer('sort').notNull().default(0),
    generated: boolean('generated').notNull().default(false),
    key: text('key'),
  },
  (t) => [index('trip_tasks_trip_idx').on(t.tripId, t.dueOn)],
)

/**
 * How busy a park is on a date, 1 quiet to 10 packed (D23): a fetched fact
 * with its source and the day it was fetched, or one a person typed.
 * Reference data shared across households, still written only through the
 * engine.
 */
export const crowdLevels = pgTable(
  'crowd_levels',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    destination: text('destination').notNull().default('wdw'),
    date: date('date').notNull(),
    park: tripParkEnum('park').notNull(),
    level: integer('level').notNull(),
    source: text('source').notNull(),
    fetchedOn: date('fetched_on').notNull(),
  },
  (t) => [
    uniqueIndex('crowd_levels_key_idx').on(t.destination, t.date, t.park, t.source),
    check('crowd_levels_level_range', sql`${t.level} between 1 and 10`),
  ],
)

/**
 * A day students do not attend school (D25): the household's own fact, with
 * where it came from -- typed, or an iCal feed ("read:<model>": an AI reader since removed)
 * -- and a school-year label. Long weekends and school days missed are
 * computed from these; nothing derived is stored.
 */
export const schoolDaysOff = pgTable(
  'school_days_off',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    householdId: uuid('household_id')
      .notNull()
      .references(() => households.id, { onDelete: 'cascade' }),
    date: date('date').notNull(),
    label: text('label').notNull(),
    schoolYear: text('school_year').notNull(),
    source: text('source').notNull(),
    sourceUrl: text('source_url'),
    recordedOn: date('recorded_on').notNull(),
  },
  (t) => [uniqueIndex('school_days_off_key_idx').on(t.householdId, t.date, t.label)],
)

/**
 * A school year's first or last day of school (D59): the household's own
 * fact, typed or found in a school calendar's feed, one row for each end of
 * each year. A feed never replaces a typed day. Which days are school is
 * derived from these and the days off; nothing derived is stored.
 */
export const schoolYearDays = pgTable(
  'school_year_days',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    householdId: uuid('household_id')
      .notNull()
      .references(() => households.id, { onDelete: 'cascade' }),
    schoolYear: text('school_year').notNull(),
    which: text('which').notNull(),
    date: date('date').notNull(),
    source: text('source').notNull(),
    sourceUrl: text('source_url'),
    recordedOn: date('recorded_on').notNull(),
  },
  (t) => [
    uniqueIndex('school_year_days_key_idx').on(t.householdId, t.schoolYear, t.which),
    check('school_year_days_which', sql`${t.which} in ('first', 'last')`),
  ],
)

/**
 * The raw layer (D64 (1), proposed): each page fetched or text pasted,
 * exactly as it arrived, before a parser read it. Append-only: migration
 * 0032 revokes UPDATE and DELETE and adds a trigger, as for events. The
 * same body from the same source is one row. Reference data shared across
 * households like the rates read from it; written only through the engine.
 */
export const sourcePulls = pgTable(
  'source_pulls',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    source: text('source').notNull(),
    url: text('url').notNull(),
    how: text('how').notNull(),
    mediaType: text('media_type').notNull(),
    body: text('body').notNull(),
    sha256: text('sha256').notNull(),
    pulledOn: date('pulled_on').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('source_pulls_body_idx').on(t.source, t.sha256),
    check('source_pulls_how', sql`${t.how} in ('fetched', 'pasted')`),
    check('source_pulls_media_type', sql`${t.mediaType} in ('text/html', 'text/plain', 'application/json', 'application/pdf')`),
    check('source_pulls_sha256', sql`${t.sha256} ~ '^[0-9a-f]{64}$'`),
  ],
)

/**
 * A resort, at Walt Disney World or Universal Orlando (D64 (2), proposed):
 * what a rate, a quote, a DVC listing and a perk are about. Reference data,
 * seeded by migration 0032 from the owners' own lists and changed only by
 * a migration. The tier is on its brand's own ladder (src/domain/resort.ts);
 * which resort a source's name means is worked out from the name and
 * resort_aliases, never stored on the rate or listing.
 */
export const resorts = pgTable(
  'resorts',
  {
    id: text('id').primaryKey(),
    destination: text('destination').notNull(),
    brand: text('brand').notNull(),
    name: text('name').notNull(),
    tier: text('tier').notNull(),
    dvc: boolean('dvc').notNull().default(false),
  },
  (t) => [
    uniqueIndex('resorts_name_idx').on(t.name),
    check('resorts_destination_brand', sql`(${t.destination} = 'wdw' and ${t.brand} = 'disney') or (${t.destination} = 'uor' and ${t.brand} = 'universal')`),
    check(
      'resorts_tier_on_ladder',
      sql`(${t.brand} = 'disney' and ${t.tier} in ('value', 'moderate', 'deluxe', 'campground')) or (${t.brand} = 'universal' and ${t.tier} in ('value', 'prime_value', 'signature'))`,
    ),
    check('resorts_dvc_is_disney', sql`not ${t.dvc} or ${t.brand} = 'disney'`),
  ],
)

/**
 * Another spelling of a resort's name as one source writes it, for names
 * the normalised match cannot place on its own (src/domain/resort.ts).
 * `source` is a source's key, or 'any' for every source.
 */
export const resortAliases = pgTable(
  'resort_aliases',
  {
    source: text('source').notNull(),
    alias: text('alias').notNull(),
    resortId: text('resort_id')
      .notNull()
      .references(() => resorts.id),
  },
  (t) => [primaryKey({ columns: [t.source, t.alias] })],
)

/**
 * A perk a resort's guests get, as a source said it on a date (D64 (2)):
 * an observation with its source, not a promise.
 */
export const resortPerks = pgTable(
  'resort_perks',
  {
    resortId: text('resort_id')
      .notNull()
      .references(() => resorts.id),
    perk: text('perk').notNull(),
    detail: text('detail').notNull(),
    source: text('source').notNull(),
    sourceUrl: text('source_url').notNull(),
    observedOn: date('observed_on').notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.resortId, t.perk, t.source] }),
    check('resort_perks_perk', sql`${t.perk} in ('express_unlimited')`),
  ],
)

/**
 * The area Disney groups a resort in (D68, proposed), as a source said it
 * on a date. One area per resort; Universal groups its hotels by price
 * only, so a Universal hotel has no row (the domain refuses one).
 */
export const resortAreas = pgTable(
  'resort_areas',
  {
    resortId: text('resort_id')
      .primaryKey()
      .references(() => resorts.id),
    area: text('area').notNull(),
    source: text('source').notNull(),
    sourceUrl: text('source_url').notNull(),
    observedOn: date('observed_on').notNull(),
  },
  (t) => [
    check(
      'resort_areas_area',
      sql`${t.area} in ('magic_kingdom', 'epcot', 'animal_kingdom', 'disney_springs', 'espn')`,
    ),
  ],
)

/**
 * One way from a resort to one park without the bus (D68, proposed), as a
 * source said it on a date. Buses and shuttles are never stored: every
 * resort has them.
 */
export const resortTransport = pgTable(
  'resort_transport',
  {
    resortId: text('resort_id')
      .notNull()
      .references(() => resorts.id),
    mode: text('mode').notNull(),
    place: text('place').notNull(),
    /** Changes on the way: 0 is direct, 1 is e.g. the monorail to Epcot through the Ticket and Transportation Center. */
    transfers: integer('transfers').notNull().default(0),
    source: text('source').notNull(),
    sourceUrl: text('source_url').notNull(),
    observedOn: date('observed_on').notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.resortId, t.mode, t.place, t.source] }),
    check('resort_transport_transfers', sql`${t.transfers} between 0 and 2`),
    check('resort_transport_mode', sql`${t.mode} in ('monorail', 'skyliner', 'boat', 'walk')`),
    check(
      'resort_transport_place',
      sql`${t.place} in ('magic_kingdom', 'epcot', 'hollywood_studios', 'animal_kingdom', 'disney_springs', 'universal_studios', 'islands_of_adventure', 'epic_universe', 'volcano_bay', 'citywalk')`,
    ),
  ],
)

/**
 * A DVC room a broker had on a date (D26): resort, room, check-in, nights,
 * points and price, as their public page listed it, with the source and the
 * day it was read. Reference data shared across households like crowd
 * levels, still written only through the engine; shown beside the lodging
 * line, never the line itself, and never used in money math.
 */
export const dvcListings = pgTable(
  'dvc_listings',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    source: text('source').notNull(),
    resort: text('resort').notNull(),
    room: text('room').notNull(),
    checkIn: date('check_in').notNull(),
    nights: integer('nights').notNull(),
    points: integer('points'),
    priceCents: cents('price_cents'),
    sourceUrl: text('source_url').notNull(),
    seenOn: date('seen_on').notNull(),
    /** The raw page this row was last read from (D64 (1)). */
    /** null means: kept before 0032, or read by the AI reader since removed, which did not hand the page back. */
    pullId: uuid('pull_id').references(() => sourcePulls.id),
  },
  (t) => [
    uniqueIndex('dvc_listings_key_idx').on(t.source, t.resort, t.room, t.checkIn, t.nights),
    check('dvc_listings_nights_range', sql`${t.nights} between 1 and 60`),
    check('dvc_listings_price_not_negative', sql`${t.priceCents} is null or ${t.priceCents} >= 0`),
  ],
)

/**
 * Disney's published nightly rate for a stay over a week or a month (D55
 * (5)), as a public page reproduced it: resortings.com, captured on
 * observed_on. `stay` is "all", "tier:value|moderate|deluxe" or a resort's
 * name; a week starts on its check-in date, a month on its first day.
 * Reference data shared across households like crowd levels, written only
 * through the engine, shown before it is kept; the night's figure is
 * derived (night-cost.ts), never stored.
 */
export const lodgingRates = pgTable(
  'lodging_rates',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    source: text('source').notNull(),
    stay: text('stay').notNull(),
    period: text('period').notNull(),
    periodStart: date('period_start').notNull(),
    nightlyCents: cents('nightly_cents').notNull(),
    observedOn: date('observed_on').notNull(),
    fetchedOn: date('fetched_on').notNull(),
    sourceUrl: text('source_url').notNull(),
    /** The raw page or paste this rate was last read from (D64 (1)). */
    /** null means: kept before raw pages were kept (migration 0032). */
    pullId: uuid('pull_id').references(() => sourcePulls.id),
  },
  (t) => [
    uniqueIndex('lodging_rates_key_idx').on(t.source, t.stay, t.period, t.periodStart),
    check('lodging_rates_period', sql`${t.period} in ('week', 'month')`),
    check('lodging_rates_price_positive', sql`${t.nightlyCents} > 0`),
  ],
)

/**
 * Disney Vacation Club points for one resort's night (D66, proposed), as
 * Disney's free, public points chart gives it: one number per room column,
 * column 0 the cheapest standard room. The night is the one that starts on
 * `night`. Facts read from a kept pull (`pull_id`), with the chart's own
 * name for the resort beside the resort it was matched to; the newest pull
 * wins a night. Reference data with no household, written only through the
 * engine after a person keeps the read; what a night costs is derived from
 * it (night-cost.ts), never stored.
 */
export const resortNightPoints = pgTable(
  'resort_night_points',
  {
    resortId: text('resort_id')
      .notNull()
      .references(() => resorts.id),
    night: date('night').notNull(),
    source: text('source').notNull(),
    chartKind: text('chart_kind').notNull(),
    /** The resort's name as the chart writes it. */
    sourceName: text('source_name').notNull(),
    chartYear: integer('chart_year').notNull(),
    points: integer('points').array().notNull(),
    pullId: uuid('pull_id')
      .notNull()
      .references(() => sourcePulls.id),
    pulledOn: date('pulled_on').notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.resortId, t.night] }),
    check('resort_night_points_kind', sql`${t.chartKind} in ('dvc', 'collection')`),
    check('resort_night_points_year', sql`${t.chartYear} between 2000 and 2100`),
    check('resort_night_points_points', sql`cardinality(${t.points}) between 1 and 40 and array_position(${t.points}, null) is null and 0 < all(${t.points}) and 1000 > all(${t.points})`),
  ],
)

/**
 * A nightly price the household was quoted for a stay over some nights
 * (D55 (5)), the most trusted figure for those nights. `to_date` is the
 * last night. Every change is a lodging_quote_changed event.
 */
export const lodgingQuotes = pgTable(
  'lodging_quotes',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    householdId: uuid('household_id')
      .notNull()
      .references(() => households.id, { onDelete: 'cascade' }),
    stay: text('stay').notNull(),
    fromDate: date('from_date').notNull(),
    toDate: date('to_date').notNull(),
    nightlyCents: cents('nightly_cents').notNull(),
    note: text('note').notNull().default(''),
    recordedOn: date('recorded_on').notNull(),
  },
  (t) => [
    index('lodging_quotes_household_idx').on(t.householdId),
    check('lodging_quotes_nights_in_order', sql`${t.toDate} >= ${t.fromDate}`),
    check('lodging_quotes_price_positive', sql`${t.nightlyCents} > 0`),
  ],
)

/**
 * A day's weather at a destination (D28): the high and low in whole degrees
 * Fahrenheit, the chance of rain when the horizon says, and which horizon it
 * is -- the forecast (to 16 days), the 6-week outlook, or what is typical
 * for the date (ten years of archive averaged per month-day in the domain).
 * Reference data shared across households, written only through the engine,
 * each row with its source and the day it was fetched.
 */
export const parkWeather = pgTable(
  'park_weather',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    destination: text('destination').notNull().default('wdw'),
    date: date('date').notNull(),
    highF: integer('high_f').notNull(),
    lowF: integer('low_f').notNull(),
    precipChance: integer('precip_chance'),
    horizon: weatherHorizonEnum('horizon').notNull(),
    source: text('source').notNull(),
    fetchedOn: date('fetched_on').notNull(),
  },
  (t) => [
    uniqueIndex('park_weather_key_idx').on(t.destination, t.date, t.horizon),
    check('park_weather_precip_range', sql`${t.precipChance} is null or ${t.precipChance} between 0 and 100`),
  ],
)

/**
 * The forecast hour by hour, one row a date it reaches (about 15 days): the
 * temperature at each hour from midnight, and the rain in each hour of every
 * forecast run, in thousandths of an inch, the runs end to end (24 a run,
 * none when the rain read failed). The chance of rain while a park is open
 * is worked out from the runs on read, except on the days the National
 * Weather Service gives its own, hour by hour (`chances`). Reference data
 * like the weather.
 */
export const parkWeatherHours = pgTable(
  'park_weather_hours',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    destination: text('destination').notNull().default('wdw'),
    date: date('date').notNull(),
    tempsF: integer('temps_f').array().notNull(),
    rain: integer('rain').array().notNull(),
    // null means: no forecaster gave a chance for the date, so it is worked out from the runs.
    chances: integer('chances').array(),
    source: text('source').notNull(),
    fetchedOn: date('fetched_on').notNull(),
  },
  (t) => [
    uniqueIndex('park_weather_hours_key_idx').on(t.destination, t.date),
    check('park_weather_hours_a_day', sql`cardinality(${t.tempsF}) = 24`),
    check('park_weather_hours_whole_runs', sql`cardinality(${t.rain}) % 24 = 0`),
    check('park_weather_hours_chances_a_day', sql`${t.chances} is null or cardinality(${t.chances}) = 24`),
  ],
)

/**
 * A park's hours on a date (D28), on the park's own clock as "HH:MM": when
 * it opens and closes, when early entry starts and extended evening ends
 * when the day has them. Reference data like the weather.
 */
export const parkHours = pgTable(
  'park_hours',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    destination: text('destination').notNull().default('wdw'),
    park: tripParkEnum('park').notNull(),
    date: date('date').notNull(),
    opens: text('opens').notNull(),
    closes: text('closes').notNull(),
    earlyEntry: text('early_entry'),
    extendedEvening: text('extended_evening'),
    source: text('source').notNull(),
    fetchedOn: date('fetched_on').notNull(),
  },
  (t) => [uniqueIndex('park_hours_key_idx').on(t.destination, t.park, t.date)],
)

/**
 * A posted wait, as a public wait-times feed had it (D28): which park and
 * ride, whether it was open, the minutes posted, and the feed's own
 * timestamp. Polled every few minutes; the same posting seen twice is one
 * row. The household's own history of these is what the busyness scale
 * ranks, computed on read and never stored.
 */
export const waitObservations = pgTable(
  'wait_observations',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    source: text('source').notNull(),
    parkId: text('park_id').notNull(),
    parkName: text('park_name').notNull(),
    rideId: text('ride_id').notNull(),
    rideName: text('ride_name').notNull(),
    isOpen: boolean('is_open').notNull(),
    waitMinutes: integer('wait_minutes'),
    observedAt: timestamp('observed_at', { withTimezone: true }).notNull(),
    ingestedAt: timestamp('ingested_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('wait_observations_key_idx').on(t.source, t.parkId, t.rideId, t.observedAt),
    index('wait_observations_park_time_idx').on(t.parkName, t.observedAt),
    check('wait_observations_minutes_range', sql`${t.waitMinutes} is null or ${t.waitMinutes} between 0 and 1440`),
  ],
)

/**
 * The recurring list (PRD §14 object #8, D52): what comes round again, as
 * Simplifi lists it or as a person added it. A Simplifi row's fields are
 * Simplifi's and never edited here; its name is what ties it to the next
 * paste. Ending an item sets `ended_on`; the row stays.
 */
export const recurringExpenses = pgTable(
  'recurring_expenses',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    householdId: uuid('household_id')
      .notNull()
      .references(() => households.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    /** 'simplifi' (from a paste) or 'manual' (added here: "not in Simplifi"). */
    source: text('source').notNull(),
    /** 'out' or 'in': Simplifi lists paychecks among its recurring items. */
    direction: text('direction').notNull().default('out'),
    /** The usual amount, positive. */
    amountCents: cents('amount_cents').notNull(),
    frequency: frequencyEnum('frequency').notNull(),
    nextAmountCents: cents('next_amount_cents'),
    nextDate: date('next_date'),
    /** Simplifi's account, its type, its category and kind (Bill, Subscription, Transfer, Income). */
    account: text('account').notNull().default(''),
    accountType: text('account_type').notNull().default(''),
    category: text('category').notNull().default(''),
    kind: text('kind').notNull().default(''),
    endedOn: date('ended_on'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('recurring_expenses_household_idx').on(t.householdId),
    check('recurring_expenses_source', sql`${t.source} in ('simplifi', 'manual')`),
    check('recurring_expenses_direction', sql`${t.direction} in ('out', 'in')`),
    check('recurring_expenses_amount_not_negative', sql`${t.amountCents} >= 0`),
  ],
)

/**
 * Where income comes from (PRD §14 object #7, D10, D52): one job's pay, as
 * its paystub states it. Every line is a figure read off a real stub; the
 * take-home and every column are worked out, never stored.
 */
export const incomeSources = pgTable(
  'income_sources',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    householdId: uuid('household_id')
      .notNull()
      .references(() => households.id, { onDelete: 'cascade' }),
    /**
     * Whose income: someone in the household (`person_user_id`, migration
     * 0022), or a name typed for someone outside it (`person`, empty when a
     * member is chosen). The member's own name is read from users, never copied.
     */
    personUserId: uuid('person_user_id').references(() => users.id, { onDelete: 'restrict' }),
    person: text('person').notNull().default(''),
    name: text('name').notNull(),
    frequency: frequencyEnum('frequency').notNull(),
    /** The day the job started: the bonus figure is per day since. */
    startedOn: date('started_on'),
    annualSalaryCents: cents('annual_salary_cents'),
    /** As the stub says, when it differs from the salary divided down. */
    grossPerCheckCents: cents('gross_per_check_cents'),
    /** [{label, cents?, percent_basis_points?}] taken out before taxes. */
    pretaxLines: jsonb('pretax_lines').notNull().default(sql`'[]'::jsonb`),
    /** [{label, cents?, percent_basis_points?}] taxes and withholding. */
    taxLines: jsonb('tax_lines').notNull().default(sql`'[]'::jsonb`),
    /** Take-home per check, for a source given only that way. */
    netPerCheckCents: cents('net_per_check_cents'),
    /** Of each bonus, the share that goes to spending: basis points, 2000 = 20%. */
    spendingShareBasisPoints: integer('spending_share_basis_points').notNull().default(2000),
    state: text('state').notNull().default('active'),
    simplifiNames: text('simplifi_names').array().notNull().default(sql`'{}'::text[]`),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('income_sources_household_idx').on(t.householdId),
    check('income_sources_state', sql`${t.state} in ('active', 'ended')`),
    check('income_sources_whose', sql`${t.personUserId} is not null or btrim(${t.person}) <> ''`),
    check(
      'income_sources_has_pay',
      sql`${t.annualSalaryCents} is not null or ${t.grossPerCheckCents} is not null or ${t.netPerCheckCents} is not null`,
    ),
    check('income_sources_share_in_range', sql`${t.spendingShareBasisPoints} between 0 and 10000`),
  ],
)

/** A bonus or commission payment that landed (PRD D11): the log the bonus figure is worked out from. */
export const incomePayments = pgTable(
  'income_payments',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    householdId: uuid('household_id')
      .notNull()
      .references(() => households.id, { onDelete: 'cascade' }),
    incomeSourceId: uuid('income_source_id')
      .notNull()
      .references(() => incomeSources.id, { onDelete: 'restrict' }),
    paidOn: date('paid_on').notNull(),
    landedCents: cents('landed_cents').notNull(),
    pretaxEstimateCents: cents('pretax_estimate_cents'),
    note: text('note').notNull().default(''),
  },
  (t) => [
    index('income_payments_source_idx').on(t.householdId, t.incomeSourceId),
    check('income_payments_landed_not_negative', sql`${t.landedCents} >= 0`),
  ],
)

/**
 * The append-only event log (PRD §3). Current state is a fold over these, and
 * the audit trail is free. Append-only is enforced at the database role as well
 * as in code (PRD §10) -- see the migration that revokes UPDATE and DELETE.
 */
export const events = pgTable(
  'events',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    householdId: uuid('household_id')
      .notNull()
      .references(() => households.id, { onDelete: 'cascade' }),
    kind: eventKindEnum('kind').notNull(),
    occurredAt: date('occurred_at').notNull(),
    recordedAt: timestamp('recorded_at', { withTimezone: true }).notNull().defaultNow(),
    actorUserId: uuid('actor_user_id').references(() => users.id, { onDelete: 'set null' }),
    /** How this actual reached the system. v1 only ever writes 'manual'. */
    source: confirmationSourceEnum('source').notNull().default('manual'),
    payload: jsonb('payload').notNull(),
  },
  (t) => [
    index('events_household_kind_idx').on(t.householdId, t.kind, t.occurredAt),
    index('events_occurred_idx').on(t.householdId, t.occurredAt),
  ],
)

/** The family's rules, versioned by effective_from so history stays readable. */
export const settings = pgTable(
  'settings',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    householdId: uuid('household_id')
      .notNull()
      .references(() => households.id, { onDelete: 'cascade' }),
    key: text('key').notNull(),
    value: jsonb('value').notNull(),
    effectiveFrom: date('effective_from').notNull(),
    /**
     * When this row was written (migration 0027). A change is a new row, never
     * an edit: two changes on one day are two rows, and the later one is the
     * setting.
     */
    recordedAt: timestamp('recorded_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('settings_key_idx').on(t.householdId, t.key, t.effectiveFrom)],
)

// ---------------------------------------------------------------- server upkeep
//
// Facts about the server, not about a household's money: each press of
// "Update now" and each backup taken before a migration. They belong to no
// household and are not events -- an attempt's outcome is filled in after the
// container it was made from has gone. Written only through the engine, except
// the backup row, which the bootstrap writes before the app is up.

/** One press of "Update now": recorded before the request, settled after. */
export const updateAttempts = pgTable(
  'update_attempts',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    actorUserId: uuid('actor_user_id').references(() => users.id, { onDelete: 'set null' }),
    /** The address called. Never the token. */
    url: text('url').notNull(),
    tokenSent: boolean('token_sent').notNull(),
    revisionBefore: text('revision_before'),
    outcome: text('outcome').notNull(),
    httpStatus: integer('http_status'),
    responseBody: text('response_body'),
    error: text('error'),
    elapsedMs: integer('elapsed_ms'),
    verdict: text('verdict').notNull().default('pending'),
    verdictAt: timestamp('verdict_at', { withTimezone: true }),
    revisionAfter: text('revision_after'),
  },
  (t) => [
    index('update_attempts_created_idx').on(t.createdAt),
    check(
      'update_attempts_outcome',
      sql`${t.outcome} in ('requested', 'accepted', 'dropped', 'rejected', 'unreachable')`,
    ),
    check('update_attempts_verdict', sql`${t.verdict} in ('pending', 'updated', 'no_change', 'failed')`),
  ],
)

/** A backup taken (or not) by the bootstrap because a migration was waiting. */
export const databaseBackups = pgTable(
  'database_backups',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    takenAt: timestamp('taken_at', { withTimezone: true }).notNull().defaultNow(),
    /** The build that took it, which is the build that then migrated. */
    revision: text('revision'),
    /** The migrations that were waiting. */
    migrations: text('migrations').array().notNull(),
    ok: boolean('ok').notNull(),
    file: text('file'),
    bytes: bigint('bytes', { mode: 'number' }),
    elapsedMs: integer('elapsed_ms').notNull(),
    reason: text('reason'),
  },
  (t) => [
    index('database_backups_taken_idx').on(t.takenAt),
    check('database_backups_ok_file', sql`${t.ok} = (${t.file} is not null)`),
  ],
)

/** "Got it" on the missing-backup notice, per person. */
export const backupNoticeDismissals = pgTable(
  'backup_notice_dismissals',
  {
    backupId: uuid('backup_id')
      .notNull()
      .references(() => databaseBackups.id, { onDelete: 'cascade' }),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    dismissedAt: timestamp('dismissed_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.backupId, t.userId] })],
)

export const householdsRelations = relations(households, ({ many }) => ({
  members: many(householdMembers),
  reserveAccounts: many(reserveAccounts),
  packages: many(packages),
  debts: many(debts),
  assets: many(assets),
  trips: many(trips),
}))

export const tripsRelations = relations(trips, ({ one, many }) => ({
  household: one(households, { fields: [trips.householdId], references: [households.id] }),
  variants: many(tripVariants),
  days: many(tripDays),
  reservations: many(tripReservations),
  tasks: many(tripTasks),
}))

export const tripDaysRelations = relations(tripDays, ({ one }) => ({
  trip: one(trips, { fields: [tripDays.tripId], references: [trips.id] }),
}))

export const tripReservationsRelations = relations(tripReservations, ({ one }) => ({
  trip: one(trips, { fields: [tripReservations.tripId], references: [trips.id] }),
  line: one(tripLines, { fields: [tripReservations.lineId], references: [tripLines.id] }),
}))

export const tripTasksRelations = relations(tripTasks, ({ one }) => ({
  trip: one(trips, { fields: [tripTasks.tripId], references: [trips.id] }),
  line: one(tripLines, { fields: [tripTasks.lineId], references: [tripLines.id] }),
}))

export const tripVariantsRelations = relations(tripVariants, ({ one, many }) => ({
  trip: one(trips, { fields: [tripVariants.tripId], references: [trips.id] }),
  lines: many(tripLines),
}))

export const tripLinesRelations = relations(tripLines, ({ one }) => ({
  variant: one(tripVariants, { fields: [tripLines.variantId], references: [tripVariants.id] }),
}))

export const packagesRelations = relations(packages, ({ one, many }) => ({
  household: one(households, {
    fields: [packages.householdId],
    references: [households.id],
  }),
  lineItems: many(lineItems),
}))

export const lineItemsRelations = relations(lineItems, ({ one }) => ({
  package: one(packages, { fields: [lineItems.packageId], references: [packages.id] }),
  reserveAccount: one(reserveAccounts, {
    fields: [lineItems.reserveAccountId],
    references: [reserveAccounts.id],
  }),
}))
