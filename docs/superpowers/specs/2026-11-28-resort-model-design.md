# Resorts as a fact, and the raw layer

Asked for by the household on Nov 28, 2026. Not yet a PRD decision; proposed
as D64 against PRD rev 121. This is the first of two steps toward a price
the household can trust for any week: this step gives every price a resort
to be about and a raw page to come from; the next gives each week's price a
label saying how sure it is.

## What was wrong

- A price was about a string. A quote typed as "Pop Century" never met
  Disney's rate for "Pop Century Resort", so Explore fell back to the tier
  average or said nothing. Universal had nowhere to go at all.
- A pasted or fetched page was read and thrown away. Only the parsed rows
  were kept, so a better parser, or a fixed name match, could never read
  the same page again, and a newer capture overwrote what the older one
  said.

## Decision (D64, proposed)

1. **Three layers, everywhere Ballast reads from outside** (the household's
   medallion rule, Nov 28: "keep a medallion data model across everything
   so that we can always change our abstraction or presentation layer
   without changing the underlying raw data").
   - Raw: `source_pulls`. Each page or paste exactly as it arrived, with
     its source, address, how it came in, its media type, its SHA-256 and
     the day. Append-only: the app role has no update or delete, and a
     trigger refuses anyone else. The same body from the same source is
     one row.
   - Facts: the resort list and its aliases and perks; the rates, quotes
     and listings, each keeping the source's own spelling of the resort
     and the pull it came from.
   - Derived: which resort a name means, a stay's canonical key, and every
     price label and prediction. Never stored.
2. **A resort is a first-class fact** with a stable id, its destination
   (`wdw` or `uor`), its brand, the owner's name for it, its tier and
   whether it is a DVC resort.
3. **Each brand has its own tier ladder**, as each sells it, never compared
   across brands. Disney: value, moderate, deluxe, campground (DVC villas
   are deluxe with `dvc` set, matching the three tiers Disney's published
   averages cover). Universal: value (Value Inns and Suites), prime_value
   (Prime Value Hotels), signature (Signature Collection).
4. **Names are matched, never guessed.** Normalised exact match on the
   resort's own name, then an alias kept for that source, then an alias for
   any source. A name nothing matches stays unmatched and is listed. Two
   resorts sharing a normalised name is a catalogue error and throws. A
   wrong guess would price one resort at another's rate.
5. **Perks are dated observations.** Express Unlimited is kept at the three
   Signature hotels a source said include it, with what it covers and the
   day it was read. It is checked again like any dated fact.

7. **Disney's rates may be fetched, not only pasted** (added Nov 28, on
   the household's ask: "we need an automated way to pull resortings.com
   data"). The prices-by-month page is read once a week and on demand, but
   only while the household has switched the weekly read on, on the trip
   screen (off by default; the household asked for a screen switch, not an
   environment setting, Nov 28). A fetched page is
   landed raw, read by the same parser, and held for a person to keep
   exactly like a paste (D55 (5) stands: nothing becomes a rate on its own).
   A page whose every rate is already kept at the same figure and date is
   kept raw and not held again, so the household is asked only when a price
   moved. resortings.com's terms (Nov 10, 2026) bar extracting its price
   data into a dataset without a written license; the household said on
   Nov 28 that it has contacted resortings and owns compliance, and it
   decides when the switch goes on.

8. **The calendar shows what a night costs, $ to $$$$$ (D65, proposed;
   asked for Nov 28: "I don't see pricing on the calendar at all as $
   through $$$$$").** Each future day carries the ladder's figure for a
   night at the household's usual stay, and its step: where that figure
   falls among every priced night from today through the next 365 days for
   the same stay, in fifths, a tie counting half. One yardstick for every
   month, so a cheap January and a dear December are told apart. Below 60
   priced nights in that year, or with every night the same, no step is
   shown, only the figure on a tap: a step against a thin year means
   nothing. A predicted night's signs are faint, as a long-range forecast's
   are; the tap says the figure, how sure it is and where it came from.
   Derived, never stored. Known limit: resortings.com publishes averages
   for a four-night midweek stay, by month (by resort) and by a few check-in
   weeks (all resorts), so a resort's step moves month to month, not night
   to night, and weekends are not yet priced above midweek (item 9, D66, shapes
   each night by Disney's points charts once those are kept).
9. **Disney's points charts shape each night (D66, proposed; the
   household's decision, Nov 28: "That's exactly what we do! We have
   ranges, point by point specifics, and look backs. We should be able to
   use these to get something intelligent about predictions looking
   forward." and "Ballast should grab them or read them.").** D20 ("Nothing Disney
   sells is fetched") is about the prices Disney sells; these are free
   charts Disney publishes for anyone to read, and the owner decided
   Ballast reads them.
   - **Which charts.** Disney's own addresses, from its public "Points
     Charts for Resorts" page, Walt Disney World only, 2026 and 2027: the
     twelve DVC resort charts each year and the four Disney Collection
     Exchange tier charts (Deluxe, Moderate, Value, Fort Wilderness) for
     Disney's own hotels. A seed list in code (`POINT_CHART_ADDRESSES`),
     never another site's copy.
   - **Fetched like resortings.com.** Only while the household switches
     the monthly read on, on the trip screen (setting `dvc_points_pull`,
     off by default); monthly by the `points-charts` cron
     (`POINTS_CHARTS_CRON`, the first at 4:15 AM) and by "Read it now".
     `TRIP_FETCH=off` still stops it. The app's User-Agent, no origin or
     referer.
   - **Raw.** Each PDF lands in `source_pulls` as the base64 text of its
     bytes (`application/pdf`, migration 0033), append-only like every
     pull. A file whose bytes were already pulled is not read or held again.
   - **Read with positions, checked, held.** The text and where it sits
     (unpdf, `src/server/pdf-items.ts`), parsed in
     `src/domain/point-charts.ts`. A DVC chart's dates belong to the block
     of rows they sit beside. Checks: every WEEKLY is 5 × SUN—THU + 2 ×
     FRI—SAT, every day of the year falls in exactly one block, every row
     the same width; a collection chart has every day of its year once.
     A chart with any failed check cannot be kept. The read is held in
     setting `points_chart_pull` and shown per chart: the chart's resort
     name, the Ballast resort it matched (or not matched), its year, the
     nights it covers and its checks. A person keeps it.
   - **Facts.** `resort_night_points`: per resort and night, the points per
     column, the chart's own name for the resort, its year, and the pull
     it was read from. The newest pull wins a night.
   - **Derived: the shape.** A night priced from Disney's month or week
     rate, or predicted from one, is the figure × the night's points ÷ the
     mean points of the Sun–Thu nights of the same month (for a week's
     rate, the same week's Sun–Thu nights), on column 0, the cheapest
     standard room. A tier or "all" uses the mean of that ratio over its
     Walt Disney World resorts that have points. A night no chart covers
     reads the night 52 weeks earlier once, and says so. A shaped night is
     Predicted, never Disney's list price, and its basis names the chart's
     year. A quote is never shaped. Never stored.
   - **Known limits.** Column 0 is the cheapest room, so a resort's
     pricier rooms are assumed to move with it. Points say how nights
     compare, not what Disney charges in cash for a room it sells; the
     average they shape is still Disney's own.

## What changes in the app now

- Explore prices a stay against every rate and quote for the same resort,
  whatever each source called it (`priceFactsFor`). An unknown name still
  matches only itself, as before.
- The resortings paste and the DVC listing fetch land raw before anything
  is held, and the rates and listings they produce name the pull.
- Nothing on screen changes yet.

## The seed (migration 0032)

- 32 Walt Disney World resorts: the 31 resortings.com prices on its
  prices-by-month page (page updated Nov 11, 2026, read Nov 28, 2026), plus
  the Fort Wilderness cabins, which that page leaves out.
- Universal Orlando's 11 hotels in its three groups, from Orlando Informer
  (Oct 2, 2025) and CrowdLevels (Aug 28, 2026), which agree, Cabana Bay
  included in Value.
- Express Unlimited at Portofino Bay, Hard Rock and Royal Pacific
  (CrowdLevels, observed Nov 28, 2026): Universal Studios Florida and
  Islands of Adventure only, not Epic Universe or Volcano Bay.

## Assumptions to confirm

- The Fort Wilderness campsites sit on their own `campground` tier rather
  than value or moderate. Not checked against Disney's own grouping.
- Swan, Dolphin, Swan Reserve and the Disney Springs hotels are left out:
  Disney does not set their rates and resortings.com does not list them.
- Disney Lakeshore Lodge is seeded as a deluxe DVC resort. resortings.com
  lists it with no December figure yet.

## The next step (not in this change)

- Each week's price gets a label: **Definite** (a quote or a lookup for
  those nights), **Disney list price** (Disney's published rate),
  **Predicted** (from history and the list price), or **Unknown**, with the
  basis it rests on. A Definite figure that differs from the prediction
  feeds the prediction; it never becomes one.
- Rooms, under resorts.
- Crowds, weather and school calendars land raw too. (Done in the third
  change: `Engine.keepingRaw` wraps the fetch for crowd calendars, the
  park data refresh and the school calendar source. The 5-minute live wait
  poll is left out on purpose; their facts do not yet name their pull.)

## Guard rails

The archguard ratchet now runs in Ballast's test suite (counts in
`.archguard-baseline.json`). This change adds no new weak shapes.
