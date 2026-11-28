# A trip's car comes from a vehicle

Asked for by the household on Nov 28, 2026: "Car, miles per gallon - This
field should pull from the existing object in debts that tracks vehicles.
That should have a field for city vs highway MPG". Not yet a PRD decision;
proposed as D67 against PRD rev 121.

## What was wrong

- A trip's car was a loose JSON blob on the trip (`trips.car`, `{mpg,
  seats}`) with miles per gallon typed on each trip. The household already
  keeps its vehicles as first-class facts under What could we buy?
  (`assets`, kind `vehicle`), so the same car was described twice, and a
  better figure on one trip never reached the next.
- One figure could not say whether it was around town or on the highway,
  and the drive to a resort is nearly all highway.

## Decision (D67, proposed)

1. **Miles per gallon is a fact about the vehicle**, stated city and
   highway apart: `assets.city_mpg` and `assets.highway_mpg`, whole numbers
   from 1 to 200, each null when not stated. A home never has them (a
   database check, and the engine). Changing a vehicle to a home drops
   them; the `asset_changed` event keeps what they were.
2. **A trip's car is one of the household's vehicles**, by id
   (`trips.vehicle_id`, a foreign key), with its seats on the trip
   (`trips.car_seats`, 1 to 15, default 5). The picker offers no car, every
   vehicle the household owns with its figures, and the vehicle the trip
   drives even if it has since been sold. A home, or another household's
   vehicle, is refused.
3. **The drive is priced at the highway figure.** A trip to a resort is
   almost entirely interstate. When only the city figure is stated, the
   city figure is used: it is the lower one, so it can only overstate the
   fuel, which matches the household rule of rather a few cents more than
   not enough. With neither stated, the fuel line waits and says where to
   add one. The fuel line's note names the figure and the vehicle
   ("2204 miles at 27 mpg highway (Minivan), gas 3.05/gal"). This is
   derived (`tripFuelEconomy`), never stored.
4. **A better figure on the vehicle reprices every open trip that drives
   it**, in the same transaction, the same way a new gas price does: only
   fetched lines move, and a figure a person typed over the fuel line is
   never overwritten. Trips already sent to Plans are left alone.
5. **A vehicle a trip drives stays a vehicle.** Removing it copies the
   figure the trip was priced at onto the trip (point 6), so no fuel figure
   moves; a vehicle with no figure leaves the trip with no car.
6. **A figure already typed on a trip is kept.** Migration 0034 copies
   each trip's `car.mpg` into `trips.car_typed_mpg` and its seats into
   `car_seats`, then drops the JSON column. No vehicle is guessed for an
   older trip. Such a trip goes on pricing exactly as before, and its car
   picker offers "Keep the 25 mpg typed on this trip" until a vehicle is
   picked. A check keeps a trip from naming both a vehicle and a typed
   figure, and seats are set exactly when there is a car.

## What changes on screen

- What could we buy?: a vehicle's card shows its miles per gallon, and the
  add and edit forms have two boxes, City mpg and Highway mpg. A
  home has none.
- The trip forms: "Car" is a picker of the household's vehicles, with
  seats beside it. Miles per gallon is no longer typed on a trip.

## Assumptions

- Highway, not a blend: the household's trips are long drives to Florida.
  A short, mostly-city trip would be under-priced a little by highway; the
  household can type over the fuel line, as always.
- No switch: the choice of figure is not a setting. If the household wants
  a city/highway blend later, it belongs on the trip screen, not in the
  environment.

## Data shape

| Table | Column | Type | Null means |
| --- | --- | --- | --- |
| assets | city_mpg | integer, 1–200 | not stated; always null on a home |
| assets | highway_mpg | integer, 1–200 | not stated; always null on a home |
| trips | vehicle_id | uuid → assets.id | no vehicle picked |
| trips | car_typed_mpg | integer, 1–200 | not typed before D67 (or a vehicle is picked) |
| trips | car_seats | integer, 1–15 | no car on the trip |

Every write goes through the engine and records its event: `asset_changed`
carries `city_mpg` and `highway_mpg`; `trip_changed` carries
`car: {vehicle_id, typed_mpg, seats}`.
