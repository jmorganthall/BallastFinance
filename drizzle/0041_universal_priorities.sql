-- How much each of Universal's parks matters on a trip, beside Disney's
-- four, asked for by the household on Dec 26, 2026: the day plan recommends
-- a Universal park now that there is a crowd level for each.
ALTER TABLE "trip_park_priorities" DROP CONSTRAINT "trip_park_priorities_park";
--> statement-breakpoint
ALTER TABLE "trip_park_priorities" ADD CONSTRAINT "trip_park_priorities_park" CHECK ("trip_park_priorities"."park"::text in ('magic_kingdom', 'epcot', 'hollywood_studios', 'animal_kingdom', 'universal_studios', 'islands_of_adventure', 'epic_universe'));
