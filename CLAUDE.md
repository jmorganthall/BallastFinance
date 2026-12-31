# Ballast Finance — working notes

A self-hosted family reservation engine. It never moves money and holds no bank
credentials: it works out the numbers, and a human executes the transfers in
Capital One 360.

**The PRD is the source of truth and it is not in this repo.** It is a living
Claude Docs document that changes as the build teaches us things — see
[docs/prd.md](docs/prd.md) for the link and why there is deliberately no copy
here. Read it live before making a design decision; do not trust a summary,
including this file.

[docs/data-flow.md](docs/data-flow.md) maps how a figure gets from a fact to a
screen, what re-derives when, and the places that still bend the layers.

## The four rules that hold the shape

Everything else is detail. These are from PRD §10 and the abstract's data-model
principles, and they are non-negotiable.

1. **`src/domain` is the only place math lives.** Pure functions, zero I/O,
   `today` always a parameter. No arithmetic in components, in SQL, or in the
   service layer. If you find yourself computing a rate in a React component,
   the function belongs in the domain module instead.
2. **Facts are stored; derivations are computed.** No weekly rate, curve, drift
   figure, priority score or ladder is ever written to the database. If it can
   be recomputed, it is a view, not a column. Stored derivations are the root
   cause of sync glue.
3. **One write path.** Everything goes through `src/server/engine.ts`, which is
   bound to one household at construction — cross-household access is not
   something a caller must remember to avoid, it is something they cannot
   express. Packages are created only through the intake contract.
4. **Every money figure comes from the one position** (PRD D35, §5 "The one
   position"). `position()` in `src/domain/position.ts`, read through
   `Engine.position()`, is the only place a weekly amount, a status, what an
   account likely holds, what a part counts, a to-do or "All caught up" is
   worked out. A screen, the digest or a to-do that needs a figure reads it
   from there and never re-derives it; two screens disagreeing about the same
   account is the bug D35 exists to end.

## Layout

| Path | What lives there |
| --- | --- |
| `src/domain/` | The engine's math. Pure, tested hardest, no imports from `server` or `db`. `position.ts` is the one position (D35, D40): money today, the run-forward, the level weekly amount and the one-time move, the status words, each part's tick and parts counted automatically, the surplus move between accounts, the derived to-dos, the plan chart. `ledger.ts` is the middle layer: `ledgerOf` puts the household's events in order once (counts, transfers, moves, spends, rounds, snoozes, instructions, debt payments and history) and every reader of those reads it, through `Engine.ledger()`. `rounds.ts` works out a part's open rounds (D53): which are past and still open, what each still needs after its spends, the round saving now, and the name suffix. `rollup.ts` only lists plans with their totals; `plan-order.ts` orders the plans list (D41). `trip.ts` is the first planner module: it prices a trip and emits a package through the intake contract. `trip-plan.ts` plans it: the day cut, the booking timeline and its merge, the week comparison, the day plan, reservation money, and the parsers for the crowd calendars and the geocoder. `trip-when.ts` proposes dates: federal holidays, long weekends, the candidate windows and their score, the iCal reader, the DVC listing parser. `school-year.ts` is where each school year runs (D59): its first and last day of school, which days are school (`isSchoolDay` in trip-when reads it) and which the calendar shades (`outOfSchool`), and the first and last days a feed names. `trip-shape.ts` is the family's trip shape (D55): park days, the easy stretch, the split-drive rules and the "Plan this" layout. `trip-party.ts` is the usual party and its extras (D68, proposed): each person's ticket band, Park Hopper for the whole party (`hopsFor`, with person by person underneath), Memory Maker, and Lightning Lane park by park, kept as the `trip_add_ons` setting; the people themselves are `person.ts` (D73, proposed): validation, who usually goes, the account choices and how a name typed on a trip finds one of our people. `explore.ts` ranks the best times to go in that shape, with no trip, and shades the year strip; `measureWindows` is its shaping and measuring, shared with the explorer. `trip-option.ts` is the trip explorer's options (D68, proposed): the search read from the address (`explorerSearchFrom`), each window at each resort kept, the whole trip by car part by part (sleeping, fuel, tolls, tickets, Park Hopper, Lightning Lane by park, Memory Maker, food, souvenirs, each with its own certainty), ranked on sleeping between options with the same park days (`exploreOptions`), and the chips under the screen with what each costs (`narrowingChips`). `night-cost.ts` is what a night costs (D55 (5)): the trust ladder, a window's price, and the resortings.com parser, `priceFactsFor`, which meets a stay and its facts by resort, and `nightGrid`, which prices each night of a stay once per request so the many windows a ranking prices share their nights (D68, proposed). `resort.ts` is the resort as a fact (D64, proposed): the two tier ladders, the name match and the canonical stay key, and where each resort is and how it reaches the parks (`placeResorts`, `narrowResorts`, D68, proposed). `source-pull.ts` is the raw layer's rules: a pull, its media type and its limits. `park-data.ts` is Ballast's own park data: the weather blend by horizon, the normals, `busynessFor`, the wait-history ranking, the calendar month, and the parsers for Open-Meteo, ThemeParks.wiki, the crowd outlook and Queue-Times. `park-hours-weather.ts` is the high and the chance of rain while a park is open. `in-park.ts` is a trip's day in the park: which day and park, and whether each wait, the hours and the weather are current, old or missing. `park-day-plan.ts` proposes which park on which day: the fit score with its plain constants, the day-by-day choice under each-park-once, how much each park matters, the day a Lightning Lane holds, every park against the plan, the diff "Use this plan" would write. `park-advice.ts` is what Ballast would do on its own, its advice around the picks, and Park Hopper days. `park-settle.ts` says whether the parks are settled before Lightning Lane booking opens, and what the plan is missing.  `annual-fee.ts` is a card's annual fee, read off its part in the fees plan. `debt-transfer.ts` is "Is a transfer worth it?" (D61): `transferCheck` and the offer's words. `recurring.ts` reads the Simplifi paste and links its rows; `income.ts` works a paystub down to take-home (D52) |
| `src/db/` | Drizzle schema and the connection. Facts only |
| `src/server/` | The service layer, session bridge, server actions, scheduled jobs. `market-rate.ts`, `trip-fetch.ts` and `park-fetch.ts` are the only outbound data calls (Parky's crowd forecast, FRED CSVs, the OSRM router, Nominatim for the home address, Thrill Data's crowd calendar, resortings.com's prices-by-month page (only while the household switches it on, on the trip screen), Disney's free DVC points-chart PDFs (likewise, monthly; `pdf-items.ts` reads their text with positions), a district's iCal feed, a DVC broker's public page, the National Weather Service, Open-Meteo, ThemeParks.wiki, Queue-Times' waits and crowd calendar, SupaPark's dining and Lightning Lane figures; public, key-free, each switchable off by env, every request with the app's own User-Agent and **never an `origin` or `referer` header**, and never an endpoint a site's own front end uses privately). `self-update.ts` is the one call to the household's own Watchtower on the LAN ("Update now"), off unless `WATCHTOWER_URL` is set; `db-backup.ts` runs `pg_dump` for the bootstrap.  Nothing calls a language model, and no trip or park data needs a key |
| `src/app/` | Screens. They render; they do not calculate |
| `drizzle/` | Migrations. `0001` is the append-only enforcement — read it before touching events |
| `scripts/` | Bootstrap, seed, backup, quickstart, and the Disney demo for checking against the spreadsheet |
| `docker/` | Container entrypoint. Bootstrap runs before the server, then `exec`s it as PID 1 |

## Things that will bite you

- **Money is integer cents; rates are basis points.** Never a float. `2499` is
  24.99%. These numbers decide where real money goes.
- **Rounding direction is deliberate and differs by context.** Accruals round
  **up** (a household rule: "rather have a few cents more than not enough"), so
  an instruction never under-funds. Allocations use **largest-remainder**
  apportionment, because they divide money that actually exists and rounding
  every share up would hand out more than was put in.
- **Dates are calendar dates, not instants.** `CivilDate` strings, `date`
  columns, and no timezone in the arithmetic. The only timezone-aware function
  is `todayIn()`.
- **The week boundary is the household's transfer day** (PRD D31, rev 44),
  the weekday the Capital One recurring transfer runs: setting
  `transfer_weekday` (0 Sunday – 6 Saturday), default Saturday until a person
  picks a day under Settings ("Our transfer runs on"). A "week" in the accrual
  math is one such transfer. The one definition of the count is
  `transferWeeksBetween` in `src/domain/dates.ts`; every function that counts
  weeks takes the day as `transferWeekday` beside `today` (a field on an args
  object, or the last positional parameter), defaulting to Saturday only so
  pure tests can leave it out. The engine always passes the household's:
  `PositionInput.transferWeekday` from `positionInput()`, and
  `engine.transferWeekday()` wherever a screen or the digest calls a domain
  function directly. Nothing derived is stored, so changing the day
  re-derives every figure. The digest is sent on the transfer day:
  `DIGEST_CRON` names a time of day and `buildWeeklyDigestIfDue` skips a
  household whose day it is not. A bump or cut from before D35 ends on the
  n-th transfer day (`nthTransferDayAfter`), and a stopped one is counted on
  the household's day too. Any place that still assumes Saturday is a bug.
- **Events are append-only**, enforced by a revoked privilege *and* a trigger
  that fires regardless of role. Never add an UPDATE or DELETE against `events`;
  record a correcting event instead.
- **Every write to a money fact records its event in the same transaction**
  (the layering plan's Phase 4, migration 0027). Creating an account, a plan
  or a debt is `account_added`, `package_created` (the draft as made) or
  `debt_added` (its terms and the balance stated with it, which opens its
  history; a debt entered before it opens with its row's balance while
  nothing has changed it since, else with an `entered` line and no figure,
  because migration 0018 and older payments rewrote those balances); a new plan name is `package_renamed`; every edit to a part is a
  `line_item_changed`, a new label or recurrence beside equal money
  snapshots; a part moved on by its rounds is one with `reason: 'rounds'`;
  the zero a clearing payment writes is a `debt_balance_updated` with
  `cleared_by_payment` (the history lists the payment, not a second
  balance). Use `recordEvent(tx, kind, payload)` (or the module's own
  `recordTripChange`, `recordSchoolCalendarChange`,
  `recordLodgingQuoteChange`). `layers.test.ts` fails on an engine method
  that writes any household table without one; a helper that writes for a
  caller is excused only by name in `WRITES_FOR_A_CALLER`, with a reason,
  and every caller up its chain must record. Settings append: a change is a new
  row, two on one day are two, and the latest written is the setting.
- **A page reads one moment** (docs/data-flow.md). A page that reads more
  than one figure does it inside `engine.reading((e) => ...)`, an engine
  bound to one read-only, repeatable-read transaction (a write inside it
  fails); This week, Plans, a plan's page, Debts, a debt's page, Share out,
  Find, the trips calendar and the digest do. Reference data grows (waits,
  points charts), so a large read that parts of a page share goes through
  `readOnce`, which keeps it for that snapshot only. Nothing under `src/app` or `src/components` imports
  `@/db/client` or `@/db/schema` (`layers.test.ts`); the export is
  `Engine.exportAll`, every table the household owns and the whole log.
- **The app connects as a restricted role** (`ballast_app`); migrations run as
  the owner. Giving the app the owner's credentials silently undoes the
  append-only guarantee. The bootstrap sets that role's password from
  `APP_DB_PASSWORD` on every start.
- **The database client connects lazily.** Importing `src/db/client` must never
  open a connection or throw — `next build` collects page data without any
  credentials, and a placeholder URL in a Dockerfile is exactly the thing that
  later gets copied into a deployment.
- **PRD §6 "Order of operations and cash flow" is binding.** Every step of a
  share-out sees balances as they will be after the earlier steps, and every
  figure that appears in more than one place has one definition in `src/domain`
  (`monthlyPaymentCents`, `promoCliff`, `projectPayoff`). The effective APR is
  for ranking only; never project with a blended rate.
- **Nothing is done until a human confirms it.** An issued instruction the user
  ignored must never change a weekly number or a balance.
- **The one position (D35) is how every account is judged.** Money today is
  the last count plus the transfers since (at the amount in force that day,
  from the transfer after the day it was confirmed), plus moves marked done
  since, minus spends since; never counted, it starts from the first commit
  and its stated openings. Each account runs forward to its furthest due date
  (and past it when the bank transfer is below the repeating parts'
  run-rate, until the day it would run dry). The weekly amount is the
  smallest level transfer that meets every date, never below the run-rate; a
  date four transfers away or fewer that it cannot meet is a one-time move,
  so the transfer never spikes. The status is judged on the transfer
  *confirmed* at the bank (`set_weekly_transfer` confirmed), never on an ask
  not yet done: `on_track`, `short` (a current bill cannot be paid, with the
  first date), `running_down` (PRD D39, rev 70: every current bill is paid
  but the transfer is below what the repeating bills cost a year,
  `runRatePerWeekCents`, so the money runs out on a later round; calm amber,
  its to-do is a `keep_up` transfer change, and it blocks "All caught up")
  or `unconfirmed`.
  **Each account is one pile, and the tick is what it must hold today**
  (PRD D40, rev 73). Every amount a part needs by a date is a `Slot`
  (`requirementsFor` returns them: the current round, a later round within
  the horizon, the share of the round running at the horizon). `slotTicks`
  takes off each slot the transfers that land on or before it and are not
  already spoken for, soonest first, a surplus carried on; the ticks add up
  to `mustHoldCents`, the least the account must hold today on its bank
  transfer (on the ask, with its move, while unconfirmed).
  `countTowardParts` fills every slot to its tick soonest first, then every
  current round to its total soonest first; money held for a later round is
  in no part's count. Parts are `on_track` / `short` (and `ready_to_spend`);
  Catching up is retired. An account is `short` when a current round is
  below its tick, and `running_down` when only a later round runs out,
  inside the horizon or past it. A part is Short exactly when its account is
  Short and its count is below its `tickCents`, so a bar at or past its tick
  is never Short. Nothing is counted by hand and there is no reshuffle; no
  reshuffle inside one account could lower the weekly amount anyway.
  **Between accounts there is no lending, ever.** An account On track on
  its own confirmed transfer, at or above its run-rate, with `extraCents`,
  is asked to move it into a Short one (`move_between` to-do, the smaller of
  the extra and `missingTodayCents`) before any new money; the Short
  account's own asks are worked out as if the move were made, and
  `position.fixes` carries what fixes each Short account for the plan
  chart. To-dos (`position.todos`) are derived, not issued ahead: marking one
  done records the instruction and its confirmation together
  (`confirmTransfer`, `confirmMoveIn`, and `confirmMoveBetween`, which
  records the move out and the move in in one transaction and needs write
  access to both accounts; "Done" on a share-out's move into or out of an
  `individual` account is its owner's alone, like any funding). The invariants in
  `src/domain/__tests__/position.test.ts` pin the rest: the ticks add up to
  the least the account must hold; a part is Short exactly when it is below
  its tick on a Short account; a Short account always has a Short part and a
  fix, a Running down one none; a surplus move never exceeds the lender's
  extra or what the Short account is missing, and leaves the lender On
  track; lowering never makes an account Short; extra never exceeds money
  today. There is no drift, no
  should-hold, no catch-up bump or ease-off offer and no rate component on
  screen any more.
- **A repeating plan moves on by itself, and money goes out a bit at a time**
  (PRD D53, rev 106). Each time a part comes round is a round, named by its
  due date. On the date the round stays open and the next starts saving at
  once, from that date, answered or not; `roundsOf` in `src/domain/rounds.ts`
  works out the open rounds from the part and its events, never stored. The
  stored `due_date` is the oldest open round, kept there by
  `Engine.settleRounds`. In the position the round saving now is the part's
  own id and a round still open past its date is a part of its own under
  `roundKey(lineItemId, dueDate)`, with `PartPosition.round` saying which
  (`round.lineItemId` is what a form posts). `totalCents` is what the round
  still needs: the total less the spends since the last "Save back up"; a
  later round in the run-forward needs the full total. A spend
  (`spend_recorded`, migration 0023) can be recorded any time, comes out of
  the money like any spend, and finishes the round once the spends reach its
  total; more is allowed. `round_finished` closes it now, and what it held
  stays in the pile. `round_saved_back_up` (only for a round still ahead of
  its date) puts the target back. `event_undone` takes any of the three back
  (`Engine.roundEvents` leaves undone ones out everywhere; a spend undone
  after a count gives nothing back, since the count saw the money). A round
  finished before its date moves the part on at once, saving from that day,
  but the run-forward measures the part from the finished round's date
  (`round.measuredFrom`) until it passes, so finishing early never asks for
  more a week than waiting: invariant 9 in `position.test.ts`. A plan's bar,
  chart and Saving since follow `roundsAhead`; its status and shortfall count
  every open round. While two rounds of a part are open, both names carry
  `roundSuffix` ("(2026)", "(Oct 2026)", "(Oct 24)"). "Yes, spent" is
  retired: the card says "Record spend" and "Finish it", and the plan's page
  has "Money went out for this" (a choice of round when more than one is
  open) and "What went out" with an Undo on each.
- **"Did this get spent?" can be snoozed, and a part waiting to be spent is
  Ready to spend** (PRD D38, rev 64). A snooze is a `close_out_snoozed` event
  (migration 0017) with the part, the due date asked about and the day it
  wakes; the latest for the part's current due date decides, and "Wake it up"
  / undo is one that wakes today (`Engine.snoozeCloseOut`). The rules and
  words are in `src/domain/closeout.ts` (`resolveSnoozeUntil`,
  `snoozeDays`, at most `SNOOZE_MAX_MONTHS` 6). Nothing about a snooze reaches
  the position: the part still goes out today, so its money stays held.
  `CloseOutPrompt.snoozedUntil` says it is asleep; This week and the digest
  show only `awakeCloseOuts`, the plan's page shows both. Either spouse may
  snooze: it moves no money. `ready_to_spend` is a fourth `PartStatus`: on or
  past its due date with every cent counted. It is the best status, so a plan
  reads it only when every part does; a past-due part not all there is
  Short, snoozed or not (invariant 6 in `position.test.ts`). It is drawn in
  `--color-accent`, and the plans list carries a `Zzz` mark while a part is
  snoozed. **Money and to-do dates are said as a distance from today**
  (`humanDistance` in `src/domain/next-due.ts`: days under 14, weeks under
  60 days, months under two years) through `When` in `src/components/ui.tsx`,
  with the date on hover or tap (`Hint` now opens on a tap too, via
  `src/components/tip.tsx`). A date inside a to-do sentence is a
  `SentencePart` with `date`, whose `text` keeps the date for the digest.
  Trip and park-calendar dates stay dates. **A plan card is read at a glance**
  (D38 (5), rev 66; D40): `ProgressBar` draws the fill and the white tick
  with a chequered flag above it -- what the account must hold for it
  today; one line "$X of $Y, due in N"; and, when Short, a line under the
  bar saying which account runs short, when, and the fix This week asks for
  (`shortReasons`), not only on a tap. The plan chart (`planChart`) runs
  from today: what will happen on the transfer set up now, and, while Short,
  a dashed line for after the fix; the even-pace steady line is not drawn.
- **Plan cards say the weekly cost and how short, and the list sorts**
  (PRD D41, rev 74). A live card shows "$X a week", the plan's
  `steadyPerWeekCents`, a figure for comparing plans and never the transfer
  (its tooltip names the account whose transfer it is). A Short part or plan
  says "+ $Y to make up" (`MakeUp` in `progress-bar.tsx`): `shortByCents` on
  `PartPosition` (tick less counted while Short, 0 otherwise) and
  `PlanPosition` (its parts' added up), above zero exactly when Short --
  invariant 7 in `position.test.ts`. `barOf` draws the fill and the tick to
  a fraction of a percent and gives `savedPercent`, rounded down, printed
  small beside "$X of $Y". Every card says "Next due: <part>, in N" ("Next
  out" is retired). The order is `src/domain/plan-order.ts`: Next due ·
  Per week · Total · Most short, each reversible, in the address
  (`?sort=&dir=`), never a setting; live, then drafts, then done; a draft
  falls back to Next due under the two figures it lacks.
- **Smart saving is the headline, and a plan shows why it lands on time**
  (PRD D50, rev 96). This week opens with `SmartSavingCard`
  (`src/components/smart-saving.tsx`), every figure from `smartSaving` in
  `position.ts`: W the accounts' `neededPerWeekCents` against their
  `steadyPerWeekCents` (each plan saving on its own; parts on or past their
  date left out of on its own). The headline is the difference a month,
  `lessPerMonthCents` (× 52 ÷ 12, rounded down so it never claims more), in
  the on-track green, with it a week and a year under it, then the two bars,
  then "$W a week covers all N plans" and each account's own weekly figure
  (`SmartSaving.accounts`, adding up to W, with "the bank moves $Y" beside
  one whose confirmed transfer differs). When W is as much or more, or
  while any account with a plan is Short, unconfirmed or asked for a
  one-time move (`coversOnItsOwn` false), the weekly figure leads, the
  accounts are listed under it, and nothing is claimed. `planChart` also returns `onItsOwn`
  (each part's `evenPaceCents` from its Saving since, on the chart's own
  dates) and `story` (`PlanStory`, D50 (10), rev 98): what is below its
  own pace and where that money is (`heldBy`: other plans in the same
  account holding more than their own pace, due sooner or later, each up
  to its excess, worked out account by account and never netted across
  accounts; the rest still to come), the stretches of transfers ahead
  (`phases`, read off the run-forward transfer by transfer: `filling` when
  money comes here, `waiting` for two transfers or more that bring under
  `PHASE_MIN_RISE_CENTS` ($1), each naming the other plans the same
  transfers pay, and `rolledOff`, the ones the stretch before paid and this
  one does not, three named and `othersMore` / `rolledOffMore` counting the
  rest), the day it is full (`full`), and the day. The plan's page
  draws the dashed "Saving it on its own" line with the space below it
  shaded and numbered badges over the stretches (`StretchBadge`); that line
  is `--color-chart-pace`, a blue validated with the dataviz skill's
  validator on both card surfaces beside the ink line and the green
  after-the-fix line, so it is never read as the plan's own line. On a
  plan of more than one part, a numbered green pin (`DuePin`) stands on
  the axis where each part is due (`dueMarks` from `dueMarksOf`: soonest
  first, parts due the same day on one pin, none already past; empty for
  one part, whose date is the chart's end), and hover or a tap says
  "<part> · $X · <date>" through `Tip` (`above`, `plain`). The pins are
  HTML over the SVG so the words open on a phone; and
  `PlanStory` (`src/components/plan-story.tsx`) says "Where the money is
  today" and "What happens next" with the same numbers (the first stretch "Now to <end>", since it
  always starts with the next transfer, each later one "In N · start to
  end", and one line: where the money is focused while nothing
  comes here, or which plans are covered so money starts coming here, about
  $X a transfer, to $Y), then "On track:
  all $X due in N" only when `story.onTrack` (the plan On track, every
  account it is in On track on a confirmed transfer, and all of it there
  on the day). The chart scrolls sideways inside its card on a phone. It
  is a comparison and never a target: nothing judges a plan
  by it, and no screen says "behind", "lent" or "guaranteed". This brings
  back the line D40 (5) took off the chart, with that job and that name.
- **One to-do list, and an open ask is money on its way** (PRD D56, rev
  110). This week, the digest and the share-out read one household view,
  `householdView` in `src/domain/household-view.ts` through `Engine.view()`:
  the position's to-dos, the debts' that block, the asks still open (a
  share-out's, as `HouseholdTodo` with `from: 'ask'`), then the debts'
  housekeeping, with `caughtUp`, `blockingCount`, `optionalCount`,
  `moneyToDo`, `needsAttention` and the `headline`. No screen adds, drops,
  counts or orders to-dos itself. An ask still open (`onItsWayOf` in
  `instructions.ts`: every open one-time move into an account but a
  left-over, less every open move out; every open "Pay $X toward" a debt)
  changes no balance and no status, but every to-do is worked out as if it
  arrives: `PositionInput.onItsWay` goes through the same `pendingCents`
  path as the move between accounts (a Short account takes only what it
  would still miss, a lender lends only what it has to spare both on the
  facts and with its asks done), and `DebtView.missAfterAsks` sizes "Raise
  the monthly payment" and the share-out's debt shortfall.
  `AccountPosition.onItsWayCents` says how much, and the "Fix on This week"
  line names it. An open ask blocks "All caught up" exactly when its account
  or debt is not On track; the rest are optional. Invariant 10 in
  `position.test.ts`: with random open asks every balance and status is
  unchanged and the to-dos equal the to-dos as if the asks were done.
  Migration 0026 ended every ask from before D35 still open. A screen, a
  component and the digest may not import the calculations behind a money
  figure (`src/__tests__/layers.test.ts`); a figure a screen needs belongs
  in the domain (`planRows`, `PlanChart.endsShortCents`,
  `PartPosition.datePassed`, `DebtView.payoff`, `currentDeal`,
  `dealEndMark`, `dueWithinTransfers`, `accountsToCheckIn`).
- **Done says what it recorded, and can be undone** (PRD D62, rev 121; the
  savings to-dos only: the debts' to-dos and the paid on credit ones have no
  Undo yet). A to-do card's box starts empty with no hint; "Record" takes
  what was typed, and "Done: it's $X" (its own small form, so Enter never
  sends it) records exactly its figure (`doneAmountFromForm` in
  `src/domain/done.ts`). The form posts the to-do's `todoKey` and the newest
  press on its accounts the page knew of (`newestPressOn`).
  `Engine.markTodoDone` records nothing when the to-do has left the list or a
  newer press has touched its accounts ("already", naming the press; a move
  done in part leaves its to-do in the list, so the key alone is not
  enough). It reads the lists before and after inside the recording
  transaction, one press at a time per household (`onePressAtATime`, an
  advisory lock), so a double tap never counts a move twice, and returns the
  group and the to-dos the press brought, which This week marks New. Every
  instruction one press records carries one `group_id`; `donePressesOf`
  reads the last `DONE_LATELY_DAYS` (7) of presses for "Done lately", with
  who pressed and `undoable`: until the household's next transfer day, and
  never once an account it touched was counted since. `Engine.undoDone`
  writes an `event_undone` naming each `instruction_id`; `ledgerOf` then
  drops every event of that instruction before anything reads the log, so an
  undone Done is no figure and no open ask (the ledger test pins "as if
  never recorded"). Either spouse may undo; an individual account's is its
  owner's. Nobody is notified: the to-do leaves the list for both at once.
- **A move marked done is money the account holds until the next count**
  (PRD D34, rev 47). Which moves and spends came after the last count is the
  order the events were recorded (`recorded_at`, then id), answered only by
  the ledger (`ledgerOf` in `src/domain/ledger.ts`, read in one snapshot by
  `Engine.positionInput`): an instruction's first confirmation is the one
  that counts, and a spend is in the account recorded on it
  (`reserve_account_id`; one recorded before spends carried it is in the
  account its part was in when it was recorded, read from the part's own
  `line_item_changed` moves, `package_deleted` or `package_created` by
  `partAccountHistory`); `doneMoveOf` decides whether a confirmation is a
  move on the ledger (any move into a reserve account or out of it since
  D35; never a "left over" ask, a transfer change or a bump). There is no
  second since-count ledger: the words come from the position's own
  breakdown, `AccountMoneyToday` (the count, transfers, `movesInCents`,
  `movesOutCents`, openings and spends since), said in one sentence by
  `moneySinceParts` / `moneySinceSentence` through `MoneySince`
  (`src/components/money-since.tsx`) on check-in and This week and in the
  account card's tooltip, so a spend can never change the number without
  changing the words. `money.countOwed` (money went out since the
  count: a move out or a spend marked done; money coming in, a move in or a
  transfer, never asks, PRD D58, rev 112) is the one answer to "ask what
  this account holds": This week asks "Update what these accounts hold" and
  the digest says the same once nothing else that moves money is left to
  do, through the ordinary `confirmBalancesAction` (with `back=home`). A
  count is a figure someone checked (PRD D57 (1), rev 111): on This week and
  the check-in alike each box is empty with the likely balance as a grey
  hint, and `CountField`'s "It's $X" records exactly the figure it showed (each
  button submits its own small form, `ItsForms`, so Enter in a box records
  what was typed, never a button's figure); a count below zero is refused
  by `Engine.confirmBalance`;
  what a form records is `countsFromForm` in `src/domain/check-in.ts`
  (typed, or the button's figure for its account, an empty box nothing).
  A plan's page says "Costs in all $X" and, once spends have lowered this
  round, "· $Y still to have ready", the bar's figure (`planCost`, D57 (2)). The last count is
  `money.from === 'count'` and `money.on`; the check-in nudge reads it
  there. An ask still open is money on its way (D56 (2)), never money
  there: see the D56 entry below. "Record spend" left blank records what the round
  still holds (D53), read by the engine, never a figure the form posted. The to-do
  sentence marks the account the money goes to, and the screen sets it in
  bold and the accent colour.
- **A debt's balance is the last one stated, less the payments since**
  (PRD D49 (1)-(2)). `debts.balance_cents` / `balance_as_of` are the last
  balance a person stated (a statement, the edit form, or the zero a payment
  that clears it writes), and `balance_recorded_at` (migration 0018) is when.
  `Engine.listDebts` takes off every payment recorded after that moment
  (`balanceAfterPayments` in `src/domain/debt.ts`): a `payment_confirmed`
  from the payment form, or "Done" on a `debt_payment` to-do (its actual
  amount, else the amount asked; one per instruction). The comparison runs in
  SQL so the timestamps keep their precision. A payment never moves
  `balance_as_of`: only a statement says when the balance was last checked.
  Never write a payment into the row. With a `payment_day` (D49 (3),
  migration 0019) the balance a screen reads is `likelyDebtBalance`: each
  payment day since the statement charges a month's interest at the rate in
  force and takes the regular payment (planned, else the minimum), the way an
  account assumes its confirmed transfer runs. A payment on the form is the
  regular one and replaces that month's assumed payment; a to-do's payment is
  a share-out's extra and comes off on top. `Debt.statedBalanceCents` carries
  the stated figure beside it ("likely" on Debts).
- **A percentage minimum is interest plus that share** (PRD D51, rev 101).
  `min_payment_rule` is stored as before; `percent` means the month's
  interest (`monthInterestCents`: each live deal's part at its deal rate,
  the rest at the full rate, so 0% adds none) plus the share of the balance
  before that interest, `percent_with_floor` never below the floor, either
  never more than everything owed. So `minimumPaymentCents` and
  `monthlyPaymentCents` take `today`; inside a month of the projection or
  the likely balance the interest is the month's own. A flat percentage
  with no interest is not offered. "Work it out from a statement" on the
  debt form is `shareFromStatement`, snapped to a whole or half percent
  within 0.1 point, and stores nothing.
- **One status per debt** (PRD D49 (4)-(7)). `debtStatuses` in
  `src/domain/debt-status.ts`, read through `Engine.debtStatuses()`, is the
  only place a debt's status, its words (`debtStatusLabel`,
  `debtStatusLine`) and its to-dos are worked out; Debts, This week, the
  digest, the share-out's warning and its "cover what is short" reasons all
  read it. A deal the payments will not clear is "Misses its 0%" ("Misses its
  deal" off 0%), calm amber, and red "Short" inside `promo_lead_weeks`; the
  figures are `promoCliff`'s. Its to-do raises the monthly payment
  (`raise_debt_payment`, Done records `plannedPaymentCents`) and blocks "All
  caught up" (`householdCaughtUp`). A stated balance older than
  `BALANCE_STALE_AFTER_DAYS` (30) is an `update_debt_balance` to-do:
  housekeeping, never blocking. "Done" on a pay-a-debt to-do carries a box
  for what was actually paid.
- **A missed deal can charge its interest back** (PRD D49 (9)-(10)).
  `PromoRule.chargedBack` (absent: nobody has said, taken as yes, and a
  one-time `check_deal_terms` to-do asks) and `PromoRule.startDate` (absent:
  `debts.entered_on`, migration 0020) live in the `promo_rules` JSON. In
  `simulateMonths` a deal rolls off before the first payment that lands
  after its end -- the cliff's count of payments, so the projection and
  `promoCliff` agree -- and, unpaid and charged back, adds the full rate on
  each month's deal balance since its start (`chargedBackInterestCents`).
  "Interest left to pay" on Debts is `projectPayoff`'s total, with a bar
  against the costliest (`shareOfLargest`). The fine print sits in a
  collapsed "More about this deal" on the debt's form.
- **Each debt has its own page, `/debts/[id]`** (PRD D49 (11)), opened from
  its name on Debts: its status and deal; the balance from today to payoff
  with the deal's end marked (`payoffSchedule`, the projection's own months
  through `simulateMonths`' `onMonth`); a what-if by GET (`debtWhatIf`,
  extra a month or once, nothing stored); each payment split into paydown
  and interest (`paymentSplits`, years past 36 months) with a table view;
  and the history from the event log (`Engine.debtHistory`). The charts are
  `src/components/debt-charts.tsx`, inline SVG like the plan chart, in
  `--color-chart-paydown` / `--color-chart-interest`, a pair validated with
  the dataviz skill's validator on both card surfaces (the dark values sit
  in the dark lightness band, so they are not the accent and caution
  tokens). `debt_updated` now records `planned_payment_cents` too, so a
  raised payment shows in the history. **A debt can link to its lender**
  (PRD D60, rev 115): `debts.link_url` (migration 0029), typed on the debt's
  form ("Link to the lender's site"), recorded with the terms on
  `debt_added` / `debt_updated` (`link_url`, "link" in the history). Only a
  web address is kept: `parseDebtLink` in `src/domain/debt-form.ts` takes
  "chase.com" as https and refuses anything that is not http(s), and a
  CHECK refuses it in the database too. Debts shows `debtLinkSite`
  ("chase.com ↗") beside the name and the debt's page "Open chase.com ↗",
  each in a new tab with `rel="noopener noreferrer"`; Ballast never fetches
  it.
- **Balances over time, `/balances`** (asked for by the household on Dec 24,
  2026; not yet in the PRD). Every account count (`balance_confirmed`, kept
  per account in `Ledger.countHistory`) and every balance stated for a debt
  (the `stated` entries of `Ledger.debtHistory`) is a point; payments between
  statements are not, so the line only joins figures someone checked.
  `balanceHistory` in `src/domain/balance-history.ts`, read through
  `Engine.balanceHistory()`, keeps one point a day (the later recorded),
  and adds the totals held and owed: each line's latest figure on each day
  any line moved, each line from its own first point, never guessed
  backwards (`allCountedFrom` says when a total first counts every line).
  The chart is `src/components/balance-history-chart.tsx`, stepped inline SVG
  flat to today. The line is picked by GET (`?show=owed|held|account:<id>|debt:<id>`,
  `balanceSeriesFor`). Nothing is stored.
- **Debt over time, three cards across Debts, above the payoff order** (asked
  for by the household on Dec 31, 2026; not yet in the PRD;
  `src/components/debt-over-time-cards.tsx`, laid out by its own width), so a payoff that is charged back up reads
  as no progress: Total Debt, Total Debt Without Mortgage, and Consumer Debt
  (every debt whose kind is `consumer`, "Credit card or loan"; paid off ones as
  their zero). `debtOverTime` in `src/domain/debt-over-time.ts`, read through
  `Engine.debtOverTime()`, puts a point on every day a counted debt has
  something recorded, and today: each debt's figure from
  `Ledger.debtBalanceSteps` (the last balance stated by then, the zero a
  clearing payment writes included, less the payments recorded after it, plus
  plan charges after it less their payments; as the balance today is worked
  out but with no payment-day assumption). A line starts on the first day every
  debt it counts has a balance (before that the total only rose as debts were
  entered), never guessed backwards. Each line comes cut to 3, 6, 12 months and all
  (`debtLineWithin`: the range opens with where the line stood on its first
  day); each card picks its range by a link (`?all=|no_mortgage=|consumer=`,
  `debtRangeFrom`, default 6). Nothing is stored.
- **A debt can carry a standing transfer offer, worked out only when asked**
  (PRD D61, design `docs/superpowers/specs/2026-11-12-transfer-offers-design.md`).
  `debts.transfer_offer` (migration 0030, `TransferOffer` in `debt.ts`) is a
  fact typed on the debt's form and recorded with the terms on `debt_added` /
  `debt_updated` ("transfer offer" in the history): a rate for `months` or
  until `untilDate`, or neither for a line of credit, whose rate is then its
  own APR (no `rateBasisPoints`); `feeBasisPoints`, `feeMinCents`,
  `transferBy`, `chargedBack`. Only `consumer` debts carry one
  (`validateTransferOffer`, run by the form and the engine). `transferCheck`
  in `src/domain/debt-transfer.ts` is the whole calculation, read by
  `/debts/transfer` (`?debt=<id>`, or Try a card's boxes with `card=1`,
  `parseTryCard`; `amount` and `limit` are tried, never stored). Its rules:
  sources are `consumer`, not on a live deal, dearer than the offer, filled
  highest rate first; a target whose offer ends must hold nothing (a 0% card
  holds only 0% money); the fee rounds up; both sides run on each debt's own
  payment, and what the moved debts stop paying goes to the target as a fixed
  extra; the amount recommended is the one that saves the most after the fee
  in steps of at least $100, never one that leaves a debt never paid off while
  another clears everything, and every amount is compared over ten years when
  none does. Nothing is suggested on its own: no to-do, no status, nothing on
  This week. Debts lists every debt with an offer under "Transfer offers"
  (an empty 0% card is under Paid off), with "Try a card" at the top. Ballast
  records no transfer: a person makes it at the bank and updates both debts.
- **A plan's spend can go on a card, and This week asks for one move and one
  payment** (paid on credit, asked for by the household on Nov 27, 2026;
  design `docs/superpowers/specs/2026-11-27-paid-on-credit-design.md`; not
  yet in the PRD). "It went on a card" on a plan's "Money went out" form adds
  `debt_id` (a `consumer` debt) to the `spend_recorded`: it is still a spend
  (off the round and off the account at once), and also a charge. The
  `bills_account` setting (`BillsAccount`, zod-parsed in `credit.ts`: one of
  Ballast's accounts or a named one; none means "the account you pay bills
  from") is where the money goes. `creditTodos` derives one "Move $X from
  <account> into <bills>" per plans' account (every charge not moved, unless
  the account is the bills account) and, once nothing on a card waits to be
  moved, one "Pay $X to <card>" per card; both always block and count as
  money to do (`HouseholdTodo` `from: 'credit'`). "Done" records
  `credit_moved` / `credit_paid` (migration 0031) naming the charges the
  to-do listed, at the to-do's amount, refused if what is open changed. The
  ledger keeps a count from giving back a charge's money still in the
  account (not moved, or moved in and not paid). A debt's `balanceCents`
  (payoff order, statuses, share-out) leaves out what plans put on it until
  paid; `onCardFromPlansCents` holds it and `cardBalanceCents` is what the
  screens show. A charge cannot be undone once moved or paid.
- **A card's annual fee is a part of one plan, edited only on the card**
  (asked for by the household on Dec 26, 2026; not yet in the PRD). The only
  stored copy of a fee is its yearly line item: `line_items.fee_debt_id`
  (migration 0038, one live fee a card) names the `consumer` debt, in the
  plan with `module: 'annual_fees'`, "Credit Card Annual Fees". The first fee
  makes that plan, live, in the account picked then; it is found by its
  module, so renaming it is fine, and later fees join the account it uses.
  `annualFeesOf` in `src/domain/annual-fee.ts` reads each card's fee off the
  parts. Set, change or clear it on the debt's form (`Engine.updateDebt`); renaming the card renames the part,
  removing the card or the fee retires it, and `updateLineItem` /
  `retireLineItem` refuse an amount, name, date or removal typed on the plan.
  A past date typed means last year's charge and rolls a year on. On the day
  the close-out card asks "It was charged" or "It was waived"
  (`CloseOutPrompt.annualFee`): charged is `recordAnnualFeeCharged`, a spend
  on that card that finishes the round whatever the amount, and the paid on
  credit to-dos above take it from there. While that question is open the fee's date
  cannot change. Ending the plan ends every card's fee.
- **Edit on Debts is the row; the debt's page is everything** (asked for by
  the household on Dec 26, 2026; not yet in the PRD). "Edit" on a row turns
  what the row shows into boxes in place (`debt-row-form.tsx`: name, balance,
  rate, per month, link, and the annual fee when it has one). `parseDebtRow`
  lays them over the stored debt and runs the full form's validator, and only
  those terms are written. The debt's own page is a view edited in place:
  "Edit" (`?edit=1`) puts the full form where its figures stand, with "Remove
  this debt" under it, and "I paid" sits with the figures. A paid-off
  debt has no row in the payoff order, so its Edit goes straight there. Both balance boxes
  start from the whole card (`cardBalanceCents`), and the balance is stated
  only when it was changed or "The statement agrees today" is ticked.
- **A share-out's percentages can be changed for that one share-out** (asked
  for by the household on Dec 26, 2026; not yet in the PRD). `SplitEditor`
  (`allocate/split-editor.tsx`) has them in boxes; `checkSplit` in
  `src/domain/allocation.ts` reads them and gives each amount as it is typed,
  the plan's own once they add up to 100%. Then the address takes them
  (`percent_debt=60`) and the server works out the debts and the fun money's
  halves again; "Use this split" waits for that, and the engine's event keeps
  the percentages used. Which debts get what is said under the debt row
  (`DebtShare`). "Remove this" (`removeFromSplit`) sets a part to 0 and gives
  its share to the others in the proportions they have; "Put it back"
  (`putBackInSplit`) is the part at its usual percentage. The fun money goes
  in two halves, or all at once for that share-out (`FunMoneyRelease`,
  `fun=once` in the address, `fun_money_release` on the event). The usual split (`allocation_split`) changes only in
  Settings.
- **Account scope restricts writes, never reads.** Both spouses see every
  reserve account and every balance, so a household total is never a partial
  picture. An `individual` account can only be renamed, funded, or
  balance-confirmed by its owner (`canWriteAccount` in `src/domain/types.ts`).
  There is deliberately no `canReadAccount`.
- **Home and car values are typed, never fetched** (PRD §15, D13). Zillow and
  KBB do not license their values to an app like this. The mortgage rate is the
  one outbound data call (`src/server/market-rate.ts`, FRED's public CSV), and
  what it returns is refused unless it reads as a plausible rate.
- **A trip is a planner module, not core** (PRD §16, D19). `trips`,
  `trip_variants` and `trip_lines` are the module's own facts; the core never
  reads them, and the trip never touches weekly math. "Add to Plans" goes
  through `createPackageFromIntake` like the manual builder, with
  `module: 'trip'`, and after that the trip is read-only: the plan is the
  truth. Nothing Disney sells is fetched (D20), except
  Lightning Lane prices to read beside a park day (Josh, Dec 28, 2026; see
  below); every cost is a dated,
  sourced figure a person stated, and a typed figure is never overwritten by
  the drive or gas-price fetch. The cushion and the price tag are computed,
  never stored.
- **A trip's car is one of the household's vehicles** (D67, proposed in
  `docs/superpowers/specs/2026-11-28-trip-car-from-vehicle-design.md`;
  migration 0034). Miles per gallon lives on the vehicle, city and highway
  apart (`assets.city_mpg` / `highway_mpg`, null on a home, 1 to 200), typed
  on the Vehicles page. A trip stores `vehicle_id` and `car_seats`; the
  drive is priced at the vehicle's highway figure, or its city figure when
  only that is stated (`tripFuelEconomy`). A better figure on the vehicle
  reprices every open trip that drives it, in the same transaction. A trip
  that had miles per gallon typed on it before D67 keeps it in
  `car_typed_mpg` until a vehicle is picked; removing a vehicle copies the
  figure it priced at onto its trips, so no fuel figure moves. A vehicle a
  trip drives cannot become a home.
- **Vehicles have their own page, `/vehicles`** (asked for by the household on
  Dec 27, 2026; not yet in the PRD). Each car with its loan and its trips, both
  picked there: `vehiclesView` in `src/domain/vehicles.ts` through
  `Engine.vehicles()`, over the links that already existed (`debts.asset_id`,
  `trips.vehicle_id`) and with `assetEquity`'s figures, so nothing new is
  stored and no figure differs from What could we buy?. A car loan's page
  ("The vehicle") and a trip ("Pick its car") open it with `?loan=` or
  `?trip=`. Vehicles are added and changed only here; What could we buy? adds
  and changes homes and still shows both. A trip's car can be picked while it
  is being worked out and not over (`canPickCar`); picked from here it keeps
  the seats it had (`Engine.setTripVehicle`). A home or vehicle form lands
  back on its page through `back` (`backFrom` in `actions.ts`).
- **A trip is planned here, not only priced** (PRD §16, D22–D24, rev 37).
  `trip_days`, `trip_reservations` and `trip_tasks` are the module's own
  planning facts (migration 0012); every edit is a `trip_changed` event with
  `day_id` / `reservation_id` / `task_id`. Once a trip is a plan its *money*
  is read-only, but its days, reservations and to-dos go on being planned.
  The booking timeline is regenerated with stable keys and never touches a
  to-do a person edited (`generated = false`) or ticked. `crowd_levels` is
  household-independent reference data (1 quiet – 10 packed, per date and
  park, with source and fetched-on), still written only through the engine;
  a read saves itself (D70), a typed level
  always shows over a fetched one, and one older than 30 days is flagged.
  TouringPlans is subscriber-only and never fetched. Home is an **address**
  (D24): saving geocodes it once through Nominatim (one request a second,
  cached), stores the address as typed with the point and the resolved name,
  and a failed lookup keeps the address with no point, so the drive waits.
  `HomeLocation.latitude/longitude` are therefore nullable; use
  `homeIsLocated()` before measuring a drive. The crowd site and
  Nominatim are unreachable from the build sandbox: the parsers are tested on
  fixtures, Thrill Data's copied from the live page the household's server
  fetched. Undercover Tourist answers an honest User-Agent with 403 and is no
  longer tried.
- **The When section proposes dates** (PRD §16, D25–D26, rev 38). Every
  window of the trip's length across a horizon (`trip_horizon_months`, 12)
  plus every long weekend a federal holiday or a day off school makes, each
  scored and the top ten shown with reasons. The formula is documented at the
  top of `src/domain/trip-when.ts`: quiet, then cheap, then no school missed
  (`trip_week_weights`, 3/2/1), each part normalised across the candidates,
  each weight picked on screen as A lot / Some / A little / Not at all (3 to
  0, `importanceOf`) and said back as each part's share of the score
  (`weightsSentence`: "Quiet parks count for 50% of how a week is judged, a
  cheap stay 33%, and missing no school 17%"), never as bare numbers,
  price among candidates of the same length, a blackout excludes. Federal
  holidays are computed with the observed-day rules. `school_days_off`
  (migration 0013) is the household's own calendar — typed or imported from an
  iCal feed — and every change to it is a
  `school_calendar_changed` event; a school year is taken to run from its
  first listed day off to its last, and with no calendar at all every
  weekday counts as school. **Each school year has a first and a last day**
  (PRD D59, rev 113): `school_year_days` (migration 0028, one row an end of a
  year, typed or `ical`), and `schoolYearSpans` in
  `src/domain/school-year.ts` runs a year from its stated first day to its
  last, an end nobody stated still the first or last listed day off. A first
  day belongs to the year it starts (`schoolYearOfBound`: a July 28 start is
  that year's), a last day to the year it ends; a first day is July to
  October, a last April to July. The calendar shades every day out of school
  (`outOfSchool`: weekends, days off, every day outside a known year, so
  summer; a federal holiday alone stays unshaded), and ranking, Explore and
  school days missed read the same spans. A feed event titled as the first or
  last day of school for students (`schoolYearBoundOf`; never a teachers'
  day; "1st Day of School" too) is split out of the days off
  (`splitSchoolYearDays`), held with them and kept by the same import; a
  feed never replaces a typed day. **A school's feed lists more than days
  off** (D59 (6), rev 114, found on Baldwin County's real feed, the fixture
  `src/domain/__tests__/fixtures/bcbe-2026-27.ics`): `parseSchoolIcal`
  keeps all-day events and timed ones of `SCHOOL_DAY_MINUTES` (8 hours) or
  more, leaving out board meetings and graduations, and `namesSchoolDay`
  sets apart an all-day event that is a school day (the end of a quarter or
  semester, students return, e-learning, early release); the held pull says
  what it left out (`schoolLeftOutNote`). `parseIcal` itself still reads
  every event. 
  `Engine.setSchoolYearDays` takes either end or both (null takes one back)
  and checks the pair together; the /trips form sends only what changed
  (`first_day_was`). Every change is a `school_calendar_changed` with
  `year_days`. `dvc_listings` is household-independent
  reference data like `crowd_levels`: what a broker had on a date, shown
  beside the lodging line and never the line itself, never in money math.
  The school and listings pulls are held in a setting and shown before
  they are kept.
- **Ballast collects its own park data, and the calendar comes first**
  (PRD §16, D28–D29, rev 41). `park_weather` (per date and horizon:
  forecast / subseasonal / normal), `park_hours` (per park and date, "HH:MM"
  on the park's own clock, never converted) and `wait_observations` (one
  row per posting, unique on source + park + ride + the feed's own
  timestamp, so a re-poll is a no-op) are household-independent reference
  data like `crowd_levels` (migration 0014), written only through the
  engine, each row with a source and fetched-on; the crowd outlook is
  stored in `crowd_levels` under source `queue_times`. Adapters in
  `src/server/park-fetch.ts`: the National Weather Service (the week ahead),
  Open-Meteo (forecast after that, seasonal, archive),
  ThemeParks.wiki (park ids resolved once from the destination's children
  by name and kept in setting `park_hours_ids`; a name not found is an
  error in the log), Queue-Times (its live waits, and its public crowd
  calendar as the outlook: `parseQueueTimesCalendar`, a page a park and
  month, about three months ahead, a percent read as tens). **Nothing here
  waits on a person**: no key, no address, no park name to type. Every
  adapter was run against the real service on 2026-12-27, which found that
  the park names first shipped for Queue-Times were guesses that matched
  nothing (no wait had ever been stored), that ThemeParks.wiki's plain
  schedule stops at about thirty days (`fetchThemeParksHours` now asks month
  by month until one is empty) and that early entry arrives as a
  `TICKETED_EVENT`. Check a new adapter live before trusting a fixture.
  At start `catchUpParkData` (scheduler.ts) fetches whatever today's jobs
  have not, and Data collection (`Engine.dataSources`) says how far each
  source reaches. **Queue-Times' data must appear with "Powered by Queue-Times.com"
  linking to https://queue-times.com/en-US** wherever it is shown. **No
  request sets `origin` or `referer`.** Busyness is derived, never stored:
  `busynessFor` (a typed level, else that day's one source, below; the order
  is at the top of `park-data.ts`), and `weekComparison`/
  `dayPlan`/`bestWeeks`/the calendar all read through it. One exception to
  "no arithmetic in SQL", stated in `Engine.waitHistory`: the per-park,
  per-day mean wait is summed in SQL because a row per ride per five
  minutes is too big to read; its shape matches the domain's
  `summariseWaits`, and the ranking stays in the domain. "Refresh park data"
  also checks the crowd calendar (Thrill Data's year page,
  `/resort/wdw/<year>`, one `cal-cell lN` per day for the whole resort, read as park `other` at level 2N − 1; it answered a cloud address with a
  Cloudflare check on 2026-12-27, which Ballast does not try to pass)
  for the month shown and the next,
  through `Engine.checkCrowds`, and saves what came back, as "Check
  how busy" on a trip does. Jobs
  (`PARK_WEATHER_CRON`, `PARK_HOURS_CRON`, `WAIT_POLL_CRON`, all off with
  `PARK_DATA_FETCH=off`, each off with its cron set to `off`) run once
  through the first household's engine, not per household. The calendar
  (`ParkCalendar`, on `/trips/calendar` and at the top of a trip's When section) is
  server-rendered with `?month=` and `?day=` links and colours busyness
  with the green-to-red scale `--color-busy-1..5` in `globals.css` (below);
  the number is printed too.
- **Rain and heat are judged while a park is open** (asked for by the
  household on Dec 27, 2026; not yet in the PRD). `src/domain/park-hours-weather.ts`
  documents it at the top. `park_weather_hours` (migration 0044) keeps the
  forecast by the hour, about 15 days: temperatures averaged over all 154
  forecast runs (`FORECAST_MODELS`: American, European, European AI and
  Canadian, one request), and the rain in each hour of each, kept run by run because hourly
  chances cannot be added up. A chance of rain is always the share of runs with
  at least 0.03 inch between two times (`MEASURABLE_RAIN`, which says why it is
  not the gauge's 0.01) (`rainChanceBetween`): midnight to midnight for the day's own
  figure in `park_weather`, a park's open hours for the park advice.
  `weatherAtParks` is the one lookup the plan, moves, swaps and hops read, so
  two parks on one day can differ; on a day with several parks each has an
  equal share of the time (`hopLegs`). Past the hourly forecast, or where a
  park's hours are not posted, it is the whole day's and `over: 'day'` says
  so; the card prints a park's own figures only for `park_hours`. A day off
  is wet only when every open park would be. Open-Meteo's own daily chance,
  `precipitation_probability_max`, is the wettest single hour and is never
  read (18% here beside AccuWeather's 65%, reported Dec 27, 2026). One run
  alone is never read: it said 81 for a day the average put at 66. For the days
  the National Weather Service covers (about a week) its own hourly
  temperatures and chance are used instead (`bestForecast`,
  `park_weather_hours.chances`, source `weather_gov`): on Dec 27, 2026 it was
  far nearer AccuWeather than any average for those days. A
  read that fails keeps the last good forecast. `PARK_FORECAST_CRON` reads the
  forecast again at 9:15 AM, 3:15 PM and 9:15 PM, because a new one is made
  every six hours; those reads are not kept raw, the night's is. AccuWeather
  can still differ a lot on rain past a week (it went from 65% to 5% for one
  day overnight); Ballast never fetches it.
- **A trip's day card shows the day's weather** (asked for by the household
  on Dec 26, 2026; not yet in the PRD). `DayView.weather` is `blendWeather`
  for the date, from the same one read of `park_weather` the park plan uses;
  `WeatherWords` in `park-calendar.tsx` says it on the card and in the
  calendar's tapped day alike: high and low, the chance of rain only where
  the horizon has one, which horizon, and its age. Typical and outlook rows
  carry no rain. Giving typical days one would also feed the park plan's
  `RAIN_THRESHOLD_PERCENT`, so decide that first.
- **The calendar reads at a glance** (PRD D48, rev 88). No legend and no
  symbols: a cell's background (`--color-noschool`) is a day with no school
  (`CalendarCell.noSchool`, `outOfSchool` in `school-year.ts`: a weekend, a
  day off school, or a day outside every known school year, so summer, D59;
  a federal holiday alone is a school day), black stripes (`--color-cantgo`) a day we cannot
  go, the busy bar on a card-coloured track with its number, the high and
  low faded unless forecast; the rest is in the tooltip and the tapped day's
  detail (beside the month on a wide screen). Above it, `yearStrip` (the
  next twelve months, a sliver a day, through `Engine.calendarYear`).
  A page full of figures holds a `data-wide` element, which lifts the
  shell's `max-w-2xl` to `100rem` beside the sidebar (`has-[[data-wide]]` in
  `(app)/layout.tsx`; the footer follows through `group/shell`): Trips and a
  trip, Debts and a debt, Plans and a plan, Recurring, What could we buy and
  Income. Each lays itself out as it widens instead of stretching one column:
  Debts puts its two questions side by side over a table that never scrolls
  sideways (it is an `@container`: a column appears when the table itself
  has room, `@2xl` for rate, interest and Edit, `@4xl` for the payoff date,
  never by the window's width, which beside the sidebar says nothing about
  the table's); Plans is a card grid; a plan has its chart beside its story and
  its parts two to a row; a debt and Recurring flow into two newspaper
  columns (`columns-2`, each card `break-inside-avoid`, so the phone order is
  kept). Charts stop growing at the width one column drew them
  (`max-w-[52rem]` the plan chart, `max-w-[40rem]` a debt's), so their words
  never swell. This week, Check in, Share out, Settings and a new plan stay
  one column: they read and act top to bottom. Dark mode sets
  `color-scheme: dark`, so native scrollbars and pickers are dark too. The `@theme` block is `static` because colours
  read as `var(--color-busy-${step})` from code are invisible to Tailwind's
  scan, and light mode silently lost busy steps 2-5 without it.
- **A tapped day says each park, and the calendar shows our trips** (PRD
  D54, rev 108). `CalendarCell.parks` is `busynessFor` for each of
  `THEME_PARKS`, listed in the day's detail with that park's hours; the
  grid, tooltip and year strip still show the one figure, the parks'
  average. Per-park levels come from Thrill Data's park pages, found only
  through the links on the resort page (`thrillDataParkLinks`: Thrill
  Data's own site, "crowd-calendar" in the path, the asked year preferred)
  and read by `parseThrillDataCrowd(text, month, park)`, which never falls
  back to the general reader for a park page. No park address is guessed;
  a resort page with no such links, or a park page that fails, is a note with the read. `pullCrowdCalendar` reads each address once a pull.
  Trips not put away (`tripStage` in `src/domain/trip.ts`: `working`,
  `plan` once sent to Plans, `put_away`) come in through
  `Engine.calendarTrips` as `CalendarCell.trips` (plans first, with
  `starts`/`ends`) and `YearStripDay.trip`: a band across the top of the
  days, solid accent for a plan, accent stripes with an outline while
  being worked out, so the stage never rests on colour alone. Nothing is
  stored.
- **Explore ranks the best times to go before there is a trip, in the
  family's shape** (PRD D55, rev 109; D42's first slice). Length is park
  days, never nights: setting `trip_shape` (`Engine.tripShape`, 3-4 park
  days, 2 adult drivers, an easy stretch of 2 hours a driver unless typed,
  split when free, where we stay), and `?parks=2-6` on `/trips` searches
  another length without saving it. `shapeWindow` in
  `src/domain/trip-shape.ts` lays each window out by the rules at its top:
  a travel day each side; on the way down an evening leg, a night on the
  road and a quick park day when the full travel day would cost school and
  the morning leg is easy (needed), an evening leg and a travel-day arrival
  when the drive is over one stretch and it is free (preferred), always
  over two stretches; home split only by preference on a trip of
  `HOME_SPLIT_MIN_PARK_DAYS` or more. Leaving in the evening costs no
  school. `explore` in `src/domain/explore.ts` scores every first park day
  and length with `scoresOf` (shared with the per-trip list): busy over park
  days only, school over travel and park days, price within the same
  number of park days, and an unknown price at the midpoint with "no price
  yet" (it used to rank as the cheapest). The top ten never overlap. The
  year strip shades each day by the best window leaving it
  (`YearStripDay.start`, five rank steps on `--color-busy-1..5`; equal
  scores share a step) and the month numbers the top ten. The drive from
  home is the same `driveSettingKey` setting a trip reads, kept without a
  trip by `Engine.recordHomeDrive`. "Plan this" opens the New trip form
  with `?layout=` (one letter a day, `shapeCode` / `layoutFromCode`), and
  `createTrip` lays the days out (travel, and `rest` for park days so "Use
  this plan" picks the parks). Nothing about Explore is stored.
- **The trip explorer prices the whole trip and ranks on what moves**
  (D68, proposed). An option is one window in the family's shape at one
  resort the search keeps; `exploreOptions` in `src/domain/trip-option.ts`
  prices each on that resort's `nightGrid` and adds the parts that don't
  change with the resort: fuel at the car's highway figure
  (`explorerVehicle`: the newest trip's car while it is owned, else the
  only one), tickets by band, Park Hopper on the tickets `hopsFor` says,
  Lightning Lane each park once per four park days with the days left over
  at the dearest parks (never under what the plan could spend), Memory
  Maker, food and souvenirs at the usual figures. Usual figures are
  Predicted; a part with no figure (tolls) is left out of the total and
  named. Ranking weighs sleeping only, against options with the same park
  days, as Explore does; the option's label is sleeping's. The search lives
  in the address (`explorerSearchFrom`, at most `EXPLORER_MAX_MONTHS` out),
  the whole trip fits inside its dates, and Universal resorts are left out
  until there is park data and a price source for them. Nothing is stored.
  The screen (`src/app/(app)/trips/explorer.tsx`, "Trip explorer" on
  `/trips#explorer`) opens unrestricted: every Disney resort is priced
  once, `exploreOptions` narrows inside and keeps each resort's cheapest
  trip (`bestByResort`), and `narrowingChips` shows each area, tier and way
  to the parks with what the cheapest trip costs with it on against now,
  from those same figures. "Make this a trip" opens the New trip form with
  the dates, layout and a name that says the resort (`optionTripHref`);
  trips don't carry a resort yet.
- **Find is dates first, then the details** (D71 proposed; Josh, Nov 29:
  "find ideal trip windows and then drill down into details like resort,
  lightning lane, travel"). `/trips` is Google Flights in form: one search
  bar, Best or Cheapest (`sort`), dropdown chips for area, tier, way and
  "Lightning Lane and extras", and `windowChoices`: one row per set of
  dates (first park day and park days), with the cheapest resort that fits
  and how many do. Best ranks by the dates' best score, Cheapest by the
  whole trip. A row opens `/trips/window` (`focus`, `park` and `pd` in the
  address), where `exploreOptions` measures only those dates and lists
  every resort kept (`focused`), cheapest first, then Lightning Lane park
  by park, Park Hopper and Memory Maker, the drive and the rest. A search's
  add-ons (`ll`, `hop`, `mm`, `AddOnChange`) lay over the household's usual
  ones (`withAddOns`) for that search only; nothing is saved, and the
  usual stays under Preferences. Best times to go left Find; the Calendar
  keeps its own ranking.
- **Every pick on Find narrows what the prices mean** (D71 proposed; Josh,
  Nov 29: "the possibilities refine and the price shown on that day ... no
  longer reflects every possibility but the possibilities based on your
  selections"). Area, tier and way take several ticks and an Apply (a
  form sends the key once per tick, so pages read the address through
  `flatParams`); each choice shows the cheapest trip with it alone in its
  row (`fromCents`). People (`adults`, `kids`, `under3`, Google Flights'
  passenger count) prices `partyFor`: the usual party band by band, or two
  adults when it is empty. Parks (`parks=mk,ep`) prices Lightning Lane at
  those parks only and reads how busy at them alone (`measureWindows`).
  Drive (`stop=straight|up|both`) sets both legs over the family's shape
  (`driveLegs`, `shapeWindow`'s `legs`). The date grid (`byStart`,
  `findGrid`) is each day you could leave with the cheapest trip under
  every pick, three months at a time on the park calendar (Josh, Nov 29:
  the view that "showed Price, Crowd Levels, and School days was super
  helpful"): each month is `Engine.calendarMonth`, so a day reads how busy
  (bar and number), school as the background and stripes for days we
  cannot go, as on the Calendar tab, and the cheapest third of the
  search's prices (`startLevels`) is bold green text, never a background.
  `month=` in the address (`findMonths`) picks the first month shown;
  Earlier and Later page three at a time inside the search's dates and
  never change them, and the search bar drops it so a new search starts
  at its own first month.
- **DVC availability comes from the keyholdervacations calendar API, asked
  plainly** (D72 proposed; Josh, Nov 29: "just use the API"). The call is
  the one in Josh's PowerShell script (`dvcCalendarUrl`), made by
  `askDvcApi` (src/server/dvc-api.ts) with Ballast's own User-Agent and
  JSON only. Never add the script's origin or referer headers, or anything
  else that poses as the rental site: if a plain request is refused, the
  refusal is the answer. Asked from the test on Data collection
  (`Engine.testDvcApi`) and the weekly pull below, once switched on; every JSON answer is kept raw under
  `dvc_availability` before `parseDvcAvailability` reads it. Room type
  (`DvcRoomType`, read from the SKU by `parseDvcSku`) and the resort code
  (`DVC_RESORTS`) are first-class: a SKU naming a room type or resort
  Ballast does not know is listed by name, never read as a guess or "UNK".
  `DvcRoomKind` (studio, 1-3 bedroom, cabin) is what the Room filter will
  offer.
  Points against price (Josh, Nov 29: points with a price per point is "a
  really good cost test"): `dvcPointCostRows` divides each rental by its
  points and prices the points at the household's "DVC rental, per point"
  figure (Trips > Settings), `dvcPerPointSpread` gives the low, typical and
  high price a point.
  The API's `endDate` is the check-out morning, not the last night (tested
  Nov 29: start equal to end lists no rooms; one night and two nights
  priced 18 and 34 points for the same studio, and a seven-night ask summed
  to its nights). So `DvcCalendarQuery` takes `firstNight` and `lastNight`
  and `dvcCalendarUrl` sends `lastNight + 1`; `dvcStayOfUrl` reads the
  nights back from a kept answer's address. Points and rental prices are
  totals for the whole stay, never a night.
  Room codes first seen in the API's answer (2BRL, 2BRLS, STUS, DSTU, TST,
  PENT, BUN, TH, INN, HOT; `DVC_ROOM_TYPES_READ`) are read, with words that
  are Ballast's reading and shown beside the code. `DVC_ROOM_KIND_OF` gives a
  room a Room-filter kind only where the code spells its size (STU, 2BR);
  the rest stay null until data confirms them. `dvcOpennessByResort` is the
  share of a resort's rooms not at "none" for the nights asked: a Predicted
  sign of how busy the resort is (Josh, Nov 29), never a room held.
  On Find (`src/domain/dvc-find.ts`; Josh approved Nov 29): beside a DVC
  resort's option (`Resort.dvc`), "DVC rental about $X" is its resort nights'
  chart points (column 0) at the "DVC rental, per point" figure, and "DVC
  rooms: 6 of 13 open ..." is `dvcOpennessByResort` at that resort from the
  newest kept answer covering at least half the nights (`dvcKeptAnswers`).
  Both are Predicted, set after ranking (`TripOption.dvc`), never in a
  total or a rank; a night with no chart points shows no rental. API codes
  meet catalogue resorts only through `DVC_CODE_RESORT`; a code without an
  entry is skipped. The pull (setting `dvc_availability_weekly_pull`,
  off by default, switched in the DVC section of Data collection;
  `DVC_AVAILABILITY_CRON`, Monday 5 AM, or "Pull now"; `TRIP_FETCH=off`
  still stops it) is D74's: its shape, horizon and background run are
  there.
- **A person is first-class** (D73 proposed; Josh, Nov 29, migration
  0037). `people` is the household's people: a typed name, a ticket band,
  Driver (an adult ticket only, held by a check), Park Hopper, an optional
  account (`user_id`, one person per account in a household), and
  `usual_position` (null means they don't usually go; who usually goes is
  the people with one, in order). `retired_at` puts someone away; nothing
  deletes a person. A linked person is shown by the account's first name
  (`memberFirstName`); the typed name is kept for when the account comes
  off, and no email is stored or offered. `trip_people` is each trip's
  people with that trip's own band and Driver box, so changing a person
  never changes a trip. A name typed on a trip reuses one of our people by
  shown or typed name, ignoring case, refuses a name two people answer to,
  and otherwise makes someone new who is not usual (`travelersFor`). Find's
  `partyFor` stand-ins stay unnamed. Changes are logged as `trip_changed`
  with `person_id`. The move was SQL in the migration, like 0034 and 0036:
  each person in the newest `trip_party` became a usual person, linked only
  when exactly one member's first name matches ignoring case; each trip's
  names, newest trip first, were matched to people by name (the nth "Gran"
  on a trip is the nth person called Gran), and a name with no person became
  one. `trips.travelers` and the `trip_party` setting are the pre-Person raw
  copy, kept untouched and never read. Code: `src/domain/person.ts`.
- **The DVC pull covers the Trips horizon, a month at a time only if a
  month says each night** (D74 proposed; Josh, Nov 29: "pull wide
  swatches, a month at a time, covering the next 6 to 12 months in a few
  minutes, gently throttled"). A month-wide ask answers one
  availabilityLevel per room for the whole month unless the answer also
  lists the nights, which nobody had checked. So:
  (1) `dvcNightDetail` (dvc-availability.ts) walks a kept answer's `data`
  (bounded depth and size) for keys that are dates or arrays of entries
  naming a night (date, night, day, checkIn ...) beside a level or price,
  and says whether it lists nights, how many dates and where (SKUs and
  dates shortened to <SKU> and <date>). Detection only; it reads no level.
  Always run on the raw body at view time (`latestDvcAvailability`'s
  `nightDetail`, `Engine.dvcMonthWideNightDetail`), never stored.
  (2) "Test a month" on Data collection asks the 31 nights from the first
  of next month (`dvcMonthTestQuery`), kept raw like the test, and the card
  says "Lists each night: yes (N dates, at ...)" or "no, one level per room
  for the whole stay".
  (3) `dvcPullPlan(today, horizonMonths, listsNights)` covers the Trips
  horizon (`trip_horizon_months`, 12 when unset) from the coming Sunday.
  When the newest kept answer of 28 nights or more (by when it was kept)
  lists each night, it asks calendar months, consecutive, the first from
  that Sunday to its month's end, 5 seconds apart; otherwise 7-night blocks
  across the whole horizon (53 for 12 months), 3 seconds apart. Never more
  than 60 requests. One at a time, a block kept in the last 6 days skipped,
  the first refusal stops it; `DvcPullRun` keeps its `shape` and
  `finishedAt` (a run kept before D74 reads as a week run with no time).
  (4) "Pull now", shown while the switch is on, starts the same pull in the
  background (`src/server/dvc-pull-runner.ts`: the action answers at once;
  an in-memory guard per household, also used by Monday's schedule, means
  never two at once; a restart forgets it, as the pull stopped with the
  process). The card says a pull is running, and once done when it finished
  and what it did, or why it could not finish.
  (5) Find's hint: an answer that asked nights outside the window (a month
  read for a week) gives one level for all its nights, so a "partial" room
  is said apart ("2 more free only some nights of the 31 asked") and never
  counted open; only a room open for the whole stay asked counts. This
  holds even when the answer lists nights, until a later change reads them.
- **Room type is first-class** (D75 proposed; Josh, Nov 29: room type is a
  "huge impact to cost", and "the find view defaults to best or cheapest
  until the user refines selection"). Code: `src/domain/room.ts`.
  (1) Kinds: standard (studio or standard room), 1, 2, 3 bedroom, cabin.
  A hotel has one standard room sleeping 4 (resortings.com's rate is that
  room). A DVC room type sleeps the fewest it sleeps anywhere
  (`DVC_ROOM_SLEEPS`: a Duo or Tower studio 2, a studio 4), so a room is
  never said to fit a party it may not. A party's size is `headCount`'s
  guests (under-3s not counted).
  (2) Which chart column a DVC room is comes from the API, never the chart's
  column labels: each kept answer gives a SKU's points for a stay, and the
  column whose nights sum to it gets a vote. Matched when one column has the
  most votes and at least half the answers that could vote; a tie is
  unsure, too few is no match, no chart for the nights is not charted
  (`dvcRoomMap`). Derived on each read, never stored; the Data collection
  page lists it (Room map) for Josh to check.
  (3) Find's Room picker (`room=`): no pick is each resort's cheapest room
  that sleeps the party, smallest kind first; a pick keeps that kind only. A
  resort with no room that fits is left out and counted ("N resorts have no
  room that sleeps everyone"). At a DVC resort with no matched room yet, a
  studio at column 0 stands in, as Find priced before rooms.
  (4) A DVC option's rental and night shaping use the cheapest of its
  room's matched columns over the nights (`cheapestColumn`).
  (5) Cash: a standard room is resortings.com's rate as it stands. A bigger
  DVC room's night is the studio's night times the room's points over the
  studio's that night (the cheapest of each's matched columns; the studio
  is one that sleeps 4, never a Duo), always Predicted (`roomCashGrid`).
  With no studio matched there, or no chart for a night, that night has no
  figure, so the option's sleeping is Unknown; a hotel has no bigger room.
- **Trips is a set of tabs, one job each** (PRD §16, D69 proposed). One
  page grew past a thousand lines, so `src/app/(app)/trips/` holds a page
  per job under `TripsHeader` (`shared.tsx`): Find (`/trips`, the explorer,
  and `/trips/window` for one set of dates), Calendar, Our trips, New trip (`/trips/new`, the
  form "Make this a trip" and a tapped day open), Preferences (who goes,
  how we like to go, weeks we cannot go), Settings (home, school calendar,
  usual figures) and Data collection (how each source is
  doing, and the prices we were quoted). Server actions land back on the tab that holds the form
  through `TRIPS_PAGE_OF` in `actions.ts`, keyed by the section's anchor.
- **Trip data runs itself; only a big price move waits** (D70 proposed).
  Overnight: weather, outlook and hours. Weekly (`CROWD_CALENDAR_CRON`,
  Sunday 4 AM): `Engine.pullAndKeepCrowds` reads the crowd calendars for
  the next twelve months a month at a time and keeps them with no hold,
  stopping at the first month no source has. Weekly resortings.com
  (`pullLodgingPage`) and the monthly points charts save themselves too.
  Raw pages are always kept (D64 (1)), so any of it can be
  read again. `WAIT_POLL_CRON` reads the waits every half
  hour from 7 AM to 11 PM to build the history behind how busy a day
  usually is. D70 also said waits are never shown live; the in-park page
  below reverses that, for that page only.
- **Data collection asks one question a source at most, and nothing waits
  to be kept** (Josh, Dec 27, 2026: confirming hundreds of data points is
  "very nonsensical"). The only question is resortings.com's: `settleRates`
  saves every rate but those that moved more than `RATE_SWING_LIMIT` (a
  fifth) from the kept one, which wait together in `trip_lodging_pull` for
  "Use the new ones" (`useMovedRates`) or "Keep the old ones"
  (`declineMovedRates`, kept in `trip_lodging_declined` so the same figure is
  not asked about again). Three protections, never to be dropped: what a
  person typed is a source of its own and wins; an older read never replaces
  a newer one; and an empty, unreadable or broken read (`crowdReadProblem`: a
  page gone flat) changes nothing. `settleWaitingData`, at start, saves what
  was waiting from before this. The page is one folded row a source from
  `Engine.dataSources`, judged by `sourceHealth` in
  `src/domain/data-health.ts` (up to date, late, not answering, nothing yet,
  off) on what arrived and the last try (`data_try_<source>`), with
  `dataHeadline` over them. Queue-Times' own forecast and Thrill Data stand
  apart as `BACKUP_SOURCES`: a day turns to them only when Parky and last year
  have nothing, so neither failing makes the headline. "Check now" asks every source but the points
  charts and the DVC calendar, which have their own buttons.
- **The in-park page shows waits, and never an old one as current** (asked
  for by the household on Dec 26, 2026; not yet in the PRD). `/trips/[id]/today`
  is one day of a trip on a phone: the park, its hours, the weather, what is
  booked and each ride's newest posted wait. `src/domain/in-park.ts` holds the
  rules, on the parks' clock: a wait posted within `WAIT_CURRENT_MINUTES` (15)
  is current, one from earlier today is old and listed apart as "Was 45 min",
  one from another day shows no figure. Hours and a forecast fetched before
  yesterday are marked old, and a "normal" says it is not a forecast. The day
  is today while the trip is on, else a preview of its first park day; waits
  are always now's, and the page says so on any other day. Nothing is stored.
  `wait-list.tsx` runs `waitBoard` again every half minute in the browser on
  the server's clock, so a page left open goes old by itself. While a trip is
  on (`tripIsOn`) `TRIP_WAIT_POLL_CRON` reads the feed every five minutes; it,
  the half-hourly poll and "Check now" all ask through `checkWaits`
  (`src/server/wait-check.ts`), at most once a minute. No other screen shows a
  wait.
- **A night's price comes from the most trusted fact that covers it,
  never an average** (PRD D55 (5)). `nightCosts` in
  `src/domain/night-cost.ts`: a quote we typed for those nights
  (`lodging_quotes`, household facts, each change a
  `lodging_quote_changed` event, migration 0025), then Disney's rate for
  the week, then the month (`lodging_rates`, reference data with no
  household, unique on source + stay + period + start, written only
  through the engine); the newest wins within a level. A night Disney has not priced is predicted (level 5, D64 (6), proposed): Disney's rate a year earlier, moved by the year-on-year change the stored rates show (none assumed below `MIN_YEAR_PAIRS` months) and by how our quotes ran against Disney's rate; a quote never becomes a prediction. Every price says how sure it is: Definite (a quote), Disney list price, Predicted or Unknown (`certaintyOf`, `WindowLodging.certainty`), derived, never stored. `stay` is "all",
  "tier:value|moderate|deluxe" or a resort's name (`stayKey`), matched by
  resort through `priceFactsFor` (D64, proposed: two spellings of one
  resort meet; an unknown name still matches only itself), and the
  family's choice lives in `trip_shape`. A window's price
  is known only when every resort night is (`windowLodging`), plus each
  night on the road at `midway_hotel_per_night`; only these change with the
  dates, so tickets and food stay out of the ranking. A window says its
  weakest level; a tap says the source, a figure older than 180 days, and a
  lower level more than 25% away. The rates are resortings.com's
  prices-by-month page (Disney's own average a night for a four-night
  midweek stay, dated by the month the page says Disney published them),
  pasted and read by `parseResortingsPrices`, saved (`settleRates`), credited with a link wherever
  they show. With the weekly read switched on on the trip screen (setting
  `resortings_weekly_pull`, off by default; `Engine.lodgingPullOn`) the same
  page is also fetched (D64 (7), proposed): `Engine.pullLodgingPage`, weekly
  by the `lodging-prices` cron (`LODGING_PRICES_CRON`, Monday 4:30 AM) and
  by "Read it now". `TRIP_FETCH=off` still stops it on a machine that
  should not reach the internet. It is landed raw, read by the same parser and
  held the same way; a page whose every rate is already kept at the same
  figure and date changes nothing. resortings.com's terms (Nov 10, 2026)
  bar extracting its price data into a dataset without its written license;
  the household owns that license and turning the switch on. Its robots.txt
  allows the page. Its by-week page is a later step; dvcrequest.com's
  terms are read first. Disney's free, public points charts now shape
  each night (D66, proposed, the owner's decision; D20 is about prices
  Disney sells, not these charts): the 2026 and 2027 Walt Disney World DVC
  and Disney Collection charts in `POINT_CHART_ADDRESSES`, fetched only
  while the trip screen's monthly switch is on (setting `dvc_points_pull`,
  `Engine.pointsPullOn`), by the `points-charts` cron
  (`POINTS_CHARTS_CRON`, the 1st at 4:15 AM) and "Read it now"
  (`Engine.pullPointCharts`); `TRIP_FETCH=off` still stops it. Each PDF
  lands raw as base64 (`application/pdf`, migration 0033), is read with
  positions (`src/server/pdf-items.ts`, unpdf) by `parseDvcChart` /
  `parseCollectionChart` (`src/domain/point-charts.ts`, with their weekly
  and coverage checks; a failed check cannot be kept), saved at once; one that failed a check waits in setting
  `points_chart_pull` and is read again; saved charts become
  `resort_night_points` (per resort and night, points per column, the
  chart's name and pull). A night at levels 3-5 is shaped: figure ×
  points ÷ the Sun–Thu mean of its month (or its week), column 0; a tier
  or "all" averages its resorts' shapes; no chart means the night 52
  weeks back, once. A shaped night is Predicted, its basis names the
  chart; a quote is never shaped. Levels 6-7 ($ a point) are still later.
- **A resort is a fact, and every page Ballast reads is kept raw first**
  (D64, proposed in `docs/superpowers/specs/2026-11-28-resort-model-design.md`;
  migration 0032). Three layers, so a better parser or match never changes
  what was received:
  - **Raw:** `source_pulls`, each page fetched or pasted exactly as it
    arrived, append-only (the app role cannot update or delete it, and a
    trigger refuses anyone who tries), one row per source and body
    fingerprint (`Engine.landPull`). The resortings paste and the DVC
    listing fetch land here before anything read from them is held.
  - **Facts:** `resorts` (43: Disney's 32 including the Fort Wilderness
    cabins, Universal's 11), `resort_aliases`, `resort_perks` (Express
    Unlimited at the three Signature hotels that include it, dated),
    `resort_areas` and `resort_transport` (D68, proposed, migration 0035:
    Disney's area for each Disney resort, none for Universal, which groups
    by price only; each way to a park without the bus, with its transfers,
    from the owner's own page and dated; buses are never stored). Rates
    and listings keep the source's own resort name and `pull_id`, the
    pull they were read from. Each brand has its own tier ladder
    (`src/domain/resort.ts`); a tier is never compared across brands.
  - **Derived:** which resort a name means (`resolveResort`: normalised
    exact name, then an alias for that source, then for any; never
    fuzzy, and two resorts sharing a name throws), the stay's canonical
    key (`canonicalStay`), and every price label built on them. Never a
    column.
  Crowds, weather, park hours and school calendars land raw too: the
  fetch their readers use is wrapped in `Engine.keepingRaw`, which keeps
  every text answer (`isKeptAsText`: text, JSON, XML) under its host
  (`sourceOfUrl`) before it is read, and passes the answer on untouched.
  Error statuses, PDFs and pictures are not kept; a body the raw layer
  refuses (empty, too large) is logged and the read goes on. The live
  wait poll (every 5 minutes) is deliberately not wrapped: its answers
  change every poll, so nearly every one would be a new row. Crowd,
  weather and school facts do not yet carry the `pull_id` they came from;
  the raw page is found by host, address and day.
- **Data law: the archguard ratchet** (`scripts/archguard.mjs`,
  `archguard.config.json`, `.archguard-baseline.json`, run by
  `src/__tests__/archguard.test.ts`). It counts known weak data shapes
  (casts instead of parsing, untyped JSON columns, nullable columns that
  don't say what null means, shapes defined outside the domain, I/O in the
  domain) and fails when any count rises. Fix the new one, or record a
  decision that allows it. When counts fall, run
  `node scripts/archguard.mjs --lower-baseline` and commit the baseline. A
  nullable column needs a `null means:` comment within three lines above it.
- **Which park, which day is a derivation, and "Use this plan" is the only
  write** (PRD D32, rev 45). `src/domain/park-day-plan.ts` documents the fit
  at its top: the busyness level (`MISSING_BUSYNESS` 5.5 when nothing is
  known, said in the reasons), plus `(1 − PARK_COVER[park]) × RAIN_WEIGHT`
  on a day at or above `RAIN_THRESHOLD_PERCENT` (50), minus
  `HEAT_EARLY_BONUS` (1) for the park that opens earliest on a day at or
  above `HEAT_THRESHOLD_F` (92), minus `LATE_CLOSE_BONUS` (0.5) for a close
  at or after `LATE_CLOSE_HOUR` (21); a park whose hours say it is closed is
  unavailable, and no hours row means unknown, not closed. `planParkDays`
  takes the lowest total fit over the days open to it, day by day never
  taking a park while another has been used less (the days a person chose
  or a Lightning Lane holds count), ties to the earlier day's quieter park; a greedy pass was tried
  and rejected because it leaves a wet day whatever park is left. Which
  days are open to the plan: a theme-park day or a rest day nobody chose
  and that is not yet gone; never a travel day, a water-park day or
  "somewhere else". "Set by hand" is `trip_days.plan.parkChosen` (in the
  plan JSON, no migration; absent on older rows and read as false): the
  form sets it when the park a person picks differs from what the day was
  (`park_was`), and "Let the plan choose" clears it. `Engine.parkDayPlan`
  gathers the facts and `applyParkDayPlan` derives the proposal again,
  refuses when it differs from what the page showed, and writes each
  changed day through `updateTripDay` (one `trip_changed` event per day,
  `parkChosen` false so a later plan may move it). Nothing about the
  proposal is stored. On screen the number is "fit", never "score", and a
  hand-set day is "your pick". The busyness colours are the green-to-red
  scale `--color-busy-1..5` in `globals.css`: two levels a step
  (`busynessStep`), light green for quiet down to deep red for packed in
  the light theme and, with the lightness anchor flipped, deep green up to
  bright red on a dark card. The order is carried by lightness so it holds
  for colour-blind readers, and the number is always printed beside the
  colour. Before touching it, run the dataviz skill's validator in
  `--ordinal` mode against both card surfaces (`#ffffff`, `#192028`):
  monotone lightness, gaps of at least 0.06, the end nearest the card at
  2:1 or better must all pass; its "single hue" check fails by design,
  because the PRD asks for green to red.
- **Parks are settled before Lightning Lane booking opens** (asked for by the
  household on Dec 27, 2026; not yet in the PRD). `/trips/[id]/parks`
  ("What are you doing each day?", `Engine.parkSettleView`, reads only) asks how much
  each park matters and shows all four on every day. How much is a fact per
  trip, `trip_park_priorities` (migration 0039: `must_do`, `would_like`,
  `skip`; no row is `would_like`; each change a `trip_changed` with
  `park_priorities`). In `planParkDays` skip is never proposed, and the plan
  with the most days at must-do parks wins before the fit is looked at, so a
  must do says whether and the fit says which day. `compareParkDays` prices
  each other park by choosing the whole trip again with that day held there
  (same rules, so never better than the plan). A `lightning_lane`
  reservation that names a theme park locks its day (`lockedPark`):
  `followLightningLanes` sets the day to that park when the reservation is
  written or the dates move, and `updateTripDay` refuses another park until
  the reservation changes. A day can hold several, each its own reservation
  with its own park, pass (`LIGHTNING_LANE_PURCHASES`: Multi, Single or
  Premier, kept in the name) and cost: every park with one is on the day
  (`lanedParks`, `parksWithLanes`), the day stays held while any is left, and
  two parks say the trip has Park Hopper. No mix is refused: a person records
  what they bought. `lightningLaneWindow` is the one answer to when booking opens: 7
  days before check-in at the first Disney hotel of a locked-in trip, else 7
  days before the trip's first day at a Disney resort or on rented DVC
  points, else 3 days before the first park day (checked Dec 27, 2026). The
  timeline's `settle_parks` to-do comes 3 days before that and is there only
  while a day needs a park; a change of days never brings back a to-do a
  person took off (`refreshTimeline`'s scope). `planGaps` says on the page
  what data is missing or old. "Settled" is never stored. **Old data is said
  loudly, at the very top** (the household, Dec 27, 2026): `dataAlarm` takes
  the oldest weather, hours or crowd figure the page shows for a day still to
  come, large past `OLD_DATA_AFTER_DAYS` (7), solid red past
  `VERY_OLD_DATA_AFTER_DAYS` (30) or when a day a feed must cover has nothing
  from it. A typed level, typical weather and last year's crowds never count.
- **The parks page speaks in two voices, and a day can hold more than one
  park** (asked for by the household on Dec 27, 2026; not yet in the PRD).
  `src/domain/park-advice.ts`: "If I was planning this trip" is
  `planOnMyOwn`, the plan with every pick and Lightning Lane left out, so it
  stays put while a person picks (data, dates, hotels and how much each park
  matters still move it). "Going by what you've picked so far" on each open
  day is the ordinary `planParkDays`, with `differs` saying in a sentence why
  it is not the first. A day left without a park says the park days are used
  up, never that it is a worse day: picks use them whatever the crowds say.
  When it beats a picked day by `BETTER_DAY_LEVELS` (2) or more the advice is
  to move that park here (`ParkMove`, `Engine.moveDayPark`), each pick once. The person's own picks are solid accent; anything
  Ballast would do is dashed. A day's first park is `trip_days.park`; any
  after it are `trip_days.plan.alsoParks` (plan JSON, no migration), always
  read through `dayParks(day)`. More than one needs Park Hopper, which is
  asked on the parks page for that trip (`trips.park_hopper`, migration 0042,
  null until somebody says; `Engine.setTripParkHopper`). `tripHopper` reads
  it: what was said for the trip; else a price typed on the trip's Park
  Hopper line is everyone; else the usual add-ons through `hopsFor` for the
  people going. While nobody has said, "+ Add" is offered anyway, and adding a
  second park records the yes in the same transaction (`mayAddParks`); every
  day says how to add one. `checkHops` refuses a second park after a no, and any
  Universal park: Disney's Park Hopper covers Disney's four parks only. A
  day with two parks is one park day and both parks count as visited; a
  Lightning Lane is held by any of the day's parks. Handing a day back
  clears the later parks. With Park Hopper both kinds of advice answer "Park
  hop?" on every day at a Disney park (`recommendHops`): must dos get the days
  and a would-like park with none is fitted in by a hop, each on its best day;
  else a park open 90 minutes or more later, or that opens that much sooner,
  or is two levels quieter. The park that closes first is the one to start at
  (`HopAdvice.when`, `ParkPick` `first`), so the hop can come before the park
  picked: Animal Kingdom at 8 am, then EPCOT. Else it says
  to stay put, or that it is too soon to say. "Yes, do both" takes a day's
  park and its hop in one press (`dayWithBoth`). Taking Park Hopper off changes no day:
  `hopsWithoutHopper` says so under "What this plan is missing".
  Every day card shows all seven parks in one row format (`ParkRow`, facts
  from `ParkDayComparison.parks` and `.universal`), under Disney, Universal
  and No park, travel days too; a trip with nothing at Universal
  (`goesToUniversal`) has its parks folded away. Only what a person picked is
  marked as picked; a day an earlier plan set says so in words.
  `ticketedPark` reads a dated Universal ticket off an experience or other
  reservation that names the park: that day is planned there, and a Universal
  park with a pick or a ticket on one day is never proposed for another.
- **A day can be locked in, undone, or swapped with another** (asked for by the
  household on Dec 27, 2026; not yet in the PRD). `trip_days.plan.locked`
  (plan JSON, absent means no) is the lock icon on a day: its parks cannot
  change and it cannot be undone until it is unlocked (`changeTripDay`
  refuses), and no swap, move or hop is suggested for it. A booked Lightning
  Lane shows the same closed lock and is undone by its booking;
  `ParkDayComparison.held` says which. A dated Universal ticket does not hold
  a day, only the lock does. The undo icon is `clearTripDay`: back to
  unselected, not to the park an earlier plan set. `swapsAmong` in
  `park-advice.ts` compares every pair of picked, unlocked days, rest days and
  Universal days too, each day costed as the average of its parks'
  `scoreParkDay`: `worth` when better by `BETTER_DAY_LEVELS` with nothing
  booked against it; that much quieter with a catch (rain, an early close, a
  booking, a hotel at the other resort) is "Worth a look", the catch said.
  `swapDayParks` and `moveDayPark` write both days in one transaction. The
  icons are `parks/day-controls.tsx`, each named for a screen reader.
- **One icon at the far left says how a day's pick compares** (asked for by
  the household on Dec 27, 2026; not yet in the PRD). In "If I was planning
  this trip" (`OnMyOwnDay.sign`): a green check where they picked the park
  Ballast would, a hop besides or not, and nothing more is said; an amber
  mark and "You: <pick>" where it differs and can still be changed; the pick
  alone where the day is held or gone; nothing before a pick.
- **A tap on the parks page saves without moving the page** (asked for by the
  household on Dec 27, 2026; not yet in the PRD). Its forms are `StayForm`
  inside `StayPut` (`src/components/stay-put.tsx`): the action answers with
  what went wrong or null (`stayHere` in `actions.ts`) and never redirects,
  what was tapped stays at the same height on the screen however much changed
  above it, and "Saved" or the problem shows at the bottom of the screen. A
  new form on that page is a `StayForm`, never a plain form with a redirect.
- **Disney Springs and CityWalk say "usually quiet", never a level** (asked for
  by the household on Dec 27, 2026, by day and not by hour; not yet in the
  PRD). Nobody publishes crowds for either by date, so `usualCrowd` in
  `src/domain/usual-crowds.ts` is a pattern by weekday and season from two
  guides that cite no data. It has a park's row, with the colour of its word
  and "usually" to mark it, and no number: nobody publishes one. It
  is not comparable with a park's 1 to 10: no plan, swap or score reads it.
- **Locking a trip in is how a person says "this is what we're doing"** (asked
  for by the household on Dec 26, 2026; not yet in the PRD).
  `/trips/[id]/lock` takes the dates and every hotel; `Engine.lockInTrip`
  writes them together (`trips.locked_on`, `trip_stays`, migration 0040) or
  refuses with every problem at once (`checkStays` in
  `src/domain/trip-stay.ts`: nights that overlap or fall outside the trip). A
  night with no hotel is allowed and said. While locked, `updateTrip` and
  `shiftTrip` refuse a change of dates (`assertDatesOpen`); it is changed on
  the same page or opened up again (`unlockTrip`, which keeps the hotels but
  nothing reads them: `bookedStays`). A trip already in Plans can be locked in
  and its hotels changed, never its dates. The stage is `locked`
  (`tripStage`), drawn solid. Prices still follow the variant's one lodging
  choice, never the hotels. Then `/trips/[id]/parks` plans each day: beside
  Disney's parks a day can be a Universal park, Disney Springs, CityWalk, a
  rest day or a water park (`trip_park`). `trips.park_days_wanted` (null: the
  usual trip's most park days once locked in, `parkDaysAsked`) caps the park
  days, and `planParkDays` leaves the busiest and wettest off: Rest on a wet
  day, else Rest and Disney Springs in turn, CityWalk after a night at a
  Universal hotel. `plan.restPlanned` marks a rest day the plan set, so it is
  decided but still the plan's to move. A night at a Universal hotel
  is one of Universal's parks: see the next entry.
- **A trip's page leads with the question that is live** (asked for by the
  household on Dec 31, 2026; not yet in the PRD). `tripStep` in
  `src/domain/trip-next.ts`: `choosing` (when, how, what it costs),
  `planning` (a day is undecided), `ready` (every day is decided), `on`,
  `over`, by the parks' date; never stored. A trip is being gone on once it is
  locked in, sent to Plans, or has a Lightning Lane, flight or room booked.
  From then on the page opens with `NextUp` (today and tomorrow, or the first
  two days once ready or within `NEXT_DAYS_WITHIN` days: where to go with its
  hours, what is booked, which hotel, directions) and what was decided, and
  there is no How: the priced ways sit folded inside Money (`#ways`) and the
  other dates fold away last. `PARTS` and `FOLDED` in the page hold the order.
  A priced way is a comparison, never what was booked: hotels are
  `trip_stays`, Lightning Lanes are reservations, parks are the days.
  "Directions" is a plain map link carrying a place's name; Ballast asks no
  map service.
- **On any one day every park's crowd level comes from one source** (asked
  for by the household on Dec 27, 2026; not yet in the PRD). A forecast for
  Disney's parks beside last year's level for Universal's is two scales, and
  no comparison. `busynessFor` gives each date the source that answers for
  the most of the seven `CROWD_PARKS`, ties to the higher in the order: Parky,
  Queue-Times' forecast, our own waits, a crowd calendar, last year. A park
  that source does not know stays blank; only a typed level sits over it. In
  practice that is Parky for 30 days and last year for all seven after that,
  so Queue-Times' own forecast (Disney only) shows only until the past year
  has been read. **Parky** (`fetchParkyCrowds`, source `parky`, no key, seven
  requests a night against a limit of 30 a minute) asks for one visible link
  on every page showing its levels or anything worked out from them: it is in
  `trips/layout.tsx`, so a crowd level shown outside Trips needs its own. Its
  terms bar reading its web pages, only the API is allowed, and the API stops
  at 30 days.
- **Past what anyone forecasts, a park goes by the same weekday last year**
  (asked for by the household on Dec 27, 2026; not yet in the PRD).
  Queue-Times forecasts Disney's parks about three months out and does not
  forecast Universal's, but its calendar keeps how busy every park at both
  resorts turned out to be. `Engine.fillMeasuredCrowds` reads the past `MEASURED_MONTHS` (13) a page a park and month, one
  a second: about 90 pages the first night, then only a month just ended or
  the one running, once a week. They are ordinary `queue_times` rows; one
  fetched after its date is what happened (`measuredLevels`), one before is
  the outlook. `sameDayLastYear` in `park-data.ts` is the last source
  `busynessFor` turns to, source `last_year`, and every screen that shows it says "last
  year" and never calls it a forecast. `sameDayBack` goes 52 weeks back, but
  follows Easter; a day in a park's first year (`PARK_OPENED`, Epic Universe)
  is read off the resort's other parks. Checked against 2026: 12 to 18 points
  in 100 off, against 17 to 25 for a park's plain average. A level is against
  that park's own usual, so it says which day suits a park, not which park
  has fewer people. `planUniversalDays` gives a night at a Universal hotel the
  best of Universal's three parks by the same fit (`scoreParkDay`), or
  CityWalk when all are skipped or closed, no level is known, or the best is
  at `UNIVERSAL_PACKED_LEVEL` (9) or more and is not a must do. It says a
  Universal ticket is needed and never uses up a Disney park day. How much
  each matters is in `trip_park_priorities` too (migration 0041), asked only
  on a trip with Universal days. `src/server/crowd-run.ts` runs it and Thrill
  Data's calendar in the background, one run at a time for the whole server:
  at every start (so an update brings its data in about two minutes; what is
  read is skipped), nightly, on Sunday for Thrill Data, and from the button on
  Data collection, which follows along (`CrowdRun`, `crowdRunWords`). Each
  Thrill Data address is asked once a run, a second apart (`politely`). How
  the last try went is kept (`crowd_calendar_try`), and Data collection says
  why when it brought nothing.
- **No `loading.tsx` over a page that saves a form.** Next 15.5 then saves it
  and now and then shows a blank page, or never leaves the old one (seen Dec
  27, 2026, on a trip's pages, Preferences, Data collection and Find; it does
  not happen every time, so press a few times against `next build` before
  trusting a try). On Trips only Calendar and `/trips/window` have one, both
  exporting `trips/working-it-out.tsx`; one in `trips/` itself would cover
  `/trips/[id]` too. Find has a form, so its page wraps itself in a
  `Suspense` with the same screen. `src/__tests__/trips-loading.test.ts`
  holds it.
- **Dining comes after the parks, and never says a table is open** (asked for
  by the household on Dec 27, 2026; not yet in the PRD). `/trips/[id]/dining`
  (`Engine.diningView`, reads only; `src/domain/dining.ts`) shows each day its
  parks' restaurants: how hard each is to book, at which hours tables other
  people gave up came back, the day Disney opens booking (`diningOpensOn`: a
  Disney hotel's first ten nights open together 60 days before check-in), and
  a link to Disney. A Park Hopper day lists each of its parks, in the order of
  `dayParks`. The
  figures are SupaPark's two public, key-free tools (`supaParkDiningUrls`, ten
  addresses, a second apart), kept raw and parsed at view time, never a table
  of their own: looked at nightly (`DINING_CRON`), read every
  `DINING_READ_EVERY_DAYS` (3) and only while a trip is coming up, or by "Read
  it now". They describe the last month or two. **SupaPark's name, a link and
  the date read must appear wherever a figure shows** (its data licence). A
  table booked is an ordinary `dining` reservation. Universal is not covered,
  and the page says so. `SUPAPARK_KEY` is optional and nothing needs it: with
  the household's own free key (`sp_`) a press of "Watch for a table" adds a
  watch to their SupaPark account (`watchForTable`), and SupaPark sends the
  alert. It is read from the environment for that one call, never stored,
  shown or logged. Open times and odds need SupaPark's Gold plan and are not
  built.
- **Lightning Lane prices and sellout times are shown, never used** (asked for
  by the household on Dec 28, 2026, which changes D20 for these prices alone;
  not yet in the PRD). `src/domain/lightning-lane-figures.ts`: under each
  Disney park of a day on the parks page (`lane-figures.tsx`), what Multi Pass
  and each Single Pass ride cost, and when each ride's Lightning Lane ran out.
  Recent history (30 days of prices, seven of sellouts) is always said with
  its days and never as a forecast; a price for the date itself, on sale about
  ten days ahead, is said apart. No trip total, plan
  or advice reads any of it. SupaPark's public tools again, kept raw and parsed
  at view time, asked once a night (`LIGHTNING_LANE_CRON`) while a Disney World
  trip is coming up. Each request is a fixed address and each answer is
  checked against a zod shape; one that does not fit gives no figure, and the
  page says so. **`get_multi_pass_price` is not used**: on Dec 28, 2026 it gave
  Single Pass prices, over MCP as well, and the last date it knew for any date
  past it. The dated prices are SupaPark's published downloads (`data.json` for
  Multi Pass, a CSV for Single Pass, which has no JSON); the usual Multi Pass
  price is a ride's history (`MULTI_PASS_RIDE`). The credit and the
  date read show with every figure, as for dining. SupaPark has nothing on
  Premier Pass or Universal's Express.
- **There is no AI reader any more** (removed Dec 27, 2026 at Josh's
  request; it was PRD §16, D27). It wanted `READER_API_KEY` in the
  environment, which nobody had asked for. A district's PDF or web page is
  typed by hand; only an iCal feed is read. A fact stored earlier with source
  `read:<model>` still shows. Do not add a key or a model call to read trip
  data.
- **A part's steady line starts where the person said: "Saving since"**
  (PRD D30, rev 42; D33, rev 46; D35). `line_items.timeline_start`
  (migration 0015) is `'last_occurrence'` for a new part that comes round
  again and `'commit'` for a one-off (a CHECK enforces the latter); the
  column default is `'commit'`. D33 adds `'typed'` with `timeline_start_date`
  beside it (migration 0016; a CHECK makes the date present exactly when the
  choice is typed, written as a text comparison because the migrator applies
  every pending file in one transaction and a value `ALTER TYPE ... ADD VALUE`
  adds cannot be used as the enum until that commits). Where the line starts
  is `steadyLineStart` in `src/domain/position.ts`: the last occurrence, the
  day the plan started (or the part was added), or the typed day, and the
  spend date after a spend; a count never moves it. `PartPosition.savingSince`
  and `PlanPosition.savingSince` (the earliest of its parts: the plan's
  heading and where its chart starts) are computed, never stored. A typed day
  must be on or before today and before the due date (`resolveTimelineStart`
  in `src/domain/types.ts`, one set of plain words for the intake, the engine
  and the forms). The setting is a fact on the part and not part of
  `LineItemSnapshot`; `updateLineItem` records a change of kind or day on a
  `line_item_changed` event with equal money snapshots and
  `timeline_start: { before, after }` beside them, each side a
  `TimelineStartRecord`. On screen the question is "Saving since" with three
  answers (`SavingSinceFields`, at commit and on the part's edit form).
- **Income and the recurring list are intake for now** (PRD §14, D52, rev
  102). What the figures are used for (the In/Out gap, what is left over,
  anything feeding Share out) is not decided yet, so nothing reads them but
  their own two screens. `src/domain/recurring.ts`: `parseSimplifiRecurring`
  reads Simplifi's recurring page pasted as text (name, `Next:`, account,
  account type, category, kind, amount, frequency; Simplifi's "Yearly" is
  never read, because it does not match amount x frequency), `diffSimplifiPaste`
  says what a paste changes, and `recurringView` links each row and checks it.
  A paste is held in setting `simplifi_paste` and shown before it is kept
  (`Engine.keepSimplifiPaste`); a row gone from Simplifi is ended only when a
  person ticks it, and a paste never touches an item added by hand. Simplifi's
  fields are read-only: the name is the key to the next paste. A reserve
  account, a debt and an income source carry `simplifi_names` (migration
  0021, "Known in Simplifi as"); a row with one of them is linked, the figure
  is Ballast's (the confirmed transfer from the position, `monthlyPaymentCents`,
  the take-home), and a difference is flagged, never corrected. A debt is
  compared on Simplifi's usual amount, never its Next amount (Simplifi assumes
  a card is paid in full). `src/domain/income.ts` follows the household's
  income sheet: the deductions taken out before taxes (dollars, or a percent
  of the check rounded to the cent as payroll does) and the take-home off
  the stub are typed; the taxes are what is left between them, one
  `TAXES_LABEL` line with `taxRateBasisPoints` (PRD D52, rev 103; a source
  saved earlier with its tax lines typed and no take-home still works down
  from them, and its form fills the take-home in so a save converts it).
  Every column is the year divided down and rounded down, and the bonus log's yearly figure is
  the estimates before tax / days since the job started x 365. There is no
  tax engine (D10). Every change is an `expense_changed`, `income_changed` or
  `income_received` event. Whose income is a household member
  (`person_user_id`, migration 0022, named from their own account by
  `memberFirstName`) or a name typed for someone outside the household. A
  paystub line without an amount is dropped, and one that comes to $0 is not
  shown. The income forms keep what was typed when the engine refuses
  (`IncomeFormState`): an error never costs a person their input.
- **The footer says when it last asked, and "Check for updates" asks now.**
  `updateStatus` in `src/server/version.ts` answers every page from one
  check an hour (`CHECK_EVERY_MS`), so a build published since can read "Up
  to date" for most of an hour. `checkForUpdatesNow` (the footer's
  `CheckForUpdates`, through `checkForUpdatesAction`, which writes nothing)
  asks the registry now and waits for the answer, joining a check already
  running and answering from the last one within `FORCED_CHECK_GAP_MS` (10
  seconds) so it cannot hammer the registry; `lastUpdateCheckWords` is the
  footer's "checked 5 minutes ago". Shown only for a published build with
  the check on.
- **"Update now" goes through Watchtower, and a migration is backed up first**
  (design `docs/superpowers/specs/2026-10-29-update-now-design.md`, modelled on
  PathBrain). `src/server/self-update.ts`: with `WATCHTOWER_URL` set and the
  container on the published image at the update check's tag
  (`selfUpdateOffered`, from `BALLAST_IMAGE`; unset is assumed published), the
  footer's notice has `UpdateNow`, which calls `updateNowAction`:
  `POST {url}/v1/update?image=<repo>` with `Authorization: Bearer
  WATCHTOWER_TOKEN`, so only Ballast is updated. The token is read from the
  environment for that one call and is never stored, shown or logged. A
  successful update kills this container mid-request, so a cut connection is
  `dropped` (started: the browser sees a bare network `TypeError`; an error Next.js answers with a `digest` is a failed press, never "updating") and the page polls the public `/api/version` until a
  different revision answers, giving up after 4 minutes (45 seconds once Watchtower has
  answered, since it answers only after its work is done); refused, unknown host
  or connect timeout is `unreachable`, a non-2xx `rejected`. "Test connection"
  only ever GETs Watchtower's root. Every press is an `update_attempts` row
  written before the request and settled on read by `settleAttempt`
  (`updated` only when a different build started within ten minutes of the press, so a later pull by hand never reads as the button working; `no_change` ten minutes on; `failed`), on the first page the new build serves (the footer) and on Settings,
  because Watchtower answers 200 for a container outside its scope. The
  bootstrap, when a migration is waiting on a database already migrated
  (`pendingMigrations`, drizzle's own rule), takes `takeBackup` in
  `src/server/db-backup.ts` first: `pg_dump` gzipped to `/backups`
  (`BALLAST_BACKUP_DIR`), refused unless that is a mount point, kept only if it
  holds the events table, capped at 2 minutes, named so `backup.sh`'s prune
  covers it. **A failed backup never stops a start** (the household's call):
  the `database_backups` row is written after the migrations and the footer
  says so until each person presses Got it (`backup_notice_dismissals`). The
  three tables (migration 0024) belong to no household and are not events;
  only the engine writes them, except the backup row, which the bootstrap
  writes as it does the seed.
- **An update must stop fast, download little and never strand a tab.**
  Watchtower answers only once this container has stopped, and Next.js stops
  only once every request is answered, the press included; left alone each
  waited for the other until Docker killed the app at ten seconds. So
  `callWatchtower` stops waiting on SIGTERM, and `src/server/shutdown.ts`
  (from `instrumentation.ts`) closes the connections browsers keep open once
  nothing is being answered, with a 5-second cap. Never await Watchtower, or
  anything that waits for this container, past SIGTERM; `after()` holds the
  stop too. The Dockerfile keeps `node_modules` and the system packages in
  layers above the app, and `GIT_SHA` last, so an update without new
  dependencies downloads about 2 MB, not 28: nothing above the app may read
  the revision. A tab from the old build has buttons the new server does not
  know: `NewerBuildNotice` offers a reload (never by itself, a form may be
  half filled) and `src/app/error.tsx` says the press was not saved. The
  footer is in its own `Suspense`, because a fresh container's first page
  waits there for the registry.
- **After an update a card says "Ballast is now on build abc1234"**, once per
  browser (`NowRunning`, noted in localStorage; a browser that never noted a
  build goes by an update recorded in the last day, `buildReplaced`). "What
  changed" lists the merged titles from GitHub's public compare
  (`src/server/build-changes.ts`), asked only on the press and never with
  `BALLAST_UPDATE_CHECK=off`. So a pull request's title is something the
  household reads: write it in plain words.
- **Nothing is seeded but the household and the allowlist.** Account names
  belong to a family's real bank, not to the software. The trip planner's
  usual figures are a constant in `src/domain/trip.ts`, laid over by a
  household setting, not a seed.

## Working on it

```bash
npm test            # 1610 tests. Database tests skip when DATABASE_URL is unset (the pending-migrations test needs DATABASE_MIGRATION_URL, the owner)
npm run typecheck
npm run demo        # the Disney scenario, for checking against the sheet
npm run bootstrap   # migrate + set the app role's password + seed, as the container does
npm run seed        # just the household, allowlist and reserve accounts
```

`./scripts/quickstart.sh` brings the whole stack up in Docker from nothing. The
container runs `scripts/bootstrap.ts` on every start, so there are no manual
first-run steps and no `ALTER ROLE` buried in a runbook.

Database tests need a live PostgreSQL 16 and run against it for real — the
acceptance criteria are about what the app produces, not what a pure function
returns.

Before changing any money figure, read the invariants in
`src/domain/__tests__/position.test.ts` (D35). They are a randomised property
test over generated households -- accounts, parts, counts, transfers, transfer
days -- asserting that W is the smallest level transfer that works, that a
part is Short exactly when its own date is on or after its account's short
day and a Short account always has a fix, that lowering never makes an
account Short, and that "All caught up" means nothing is Short. They caught
real bugs while the position was being built (and D40's: a later round once
made a part due this week read Short); run them with more seeds
(`SEED`/`RUNS` in a scratch copy) after any change to `position.ts`.

## Plain language is a product requirement

PRD §9 carries a binding dictionary: UI copy says "weekly set-aside", not
"accrual"; a part, plan or account is "On track" or "Short" (D35, D40;
"Catching up" is retired), an account also "Running down" (D39) -- never
"behind" as a status, and never "drift"; "did this get spent?", not
"close-out"; "payoff order", not "priority score". The internal vocabulary
belongs in tooltips. If a non-technical reader needs a translation, the screen
has failed.
