-- Locking a trip in, asked for by the household on Dec 26, 2026: the day the
-- family said "this is what we're doing", the hotel booked for each night,
-- and how many days they want in a Disney park. No row and no date means what
-- it meant before, so an earlier trip is one still being worked out.
-- The new enum values are only added here, never used, because every pending
-- migration runs in one transaction.
ALTER TYPE "public"."trip_park" ADD VALUE 'universal_studios';--> statement-breakpoint
ALTER TYPE "public"."trip_park" ADD VALUE 'islands_of_adventure';--> statement-breakpoint
ALTER TYPE "public"."trip_park" ADD VALUE 'epic_universe';--> statement-breakpoint
ALTER TYPE "public"."trip_park" ADD VALUE 'disney_springs';--> statement-breakpoint
ALTER TYPE "public"."trip_park" ADD VALUE 'citywalk';--> statement-breakpoint
CREATE TABLE "trip_stays" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"trip_id" uuid NOT NULL,
	"name" text NOT NULL,
	"check_in" date NOT NULL,
	"check_out" date NOT NULL,
	CONSTRAINT "trip_stays_named" CHECK (btrim("trip_stays"."name") <> ''),
	CONSTRAINT "trip_stays_a_night_or_more" CHECK ("trip_stays"."check_out" > "trip_stays"."check_in")
);
--> statement-breakpoint
ALTER TABLE "trips" ADD COLUMN "locked_on" date;--> statement-breakpoint
ALTER TABLE "trips" ADD COLUMN "park_days_wanted" integer;--> statement-breakpoint
ALTER TABLE "trips" ADD CONSTRAINT "trips_park_days_wanted_in_range" CHECK ("trips"."park_days_wanted" is null or "trips"."park_days_wanted" between 0 and 60);--> statement-breakpoint
ALTER TABLE "trip_stays" ADD CONSTRAINT "trip_stays_trip_id_trips_id_fk" FOREIGN KEY ("trip_id") REFERENCES "public"."trips"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "trip_stays_trip_check_in_idx" ON "trip_stays" USING btree ("trip_id","check_in");
