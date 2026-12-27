-- How much each theme park matters on a trip, asked for by the household on
-- Dec 27, 2026: a must do, one they would like, or one to skip. The park
-- plan reads it. No row means one they would like, so a trip from before
-- this plans as it did.
CREATE TABLE "trip_park_priorities" (
	"trip_id" uuid NOT NULL,
	"park" "trip_park" NOT NULL,
	"priority" text NOT NULL,
	CONSTRAINT "trip_park_priorities_trip_id_park_pk" PRIMARY KEY("trip_id","park"),
	CONSTRAINT "trip_park_priorities_park" CHECK ("trip_park_priorities"."park" in ('magic_kingdom', 'epcot', 'hollywood_studios', 'animal_kingdom')),
	CONSTRAINT "trip_park_priorities_priority" CHECK ("trip_park_priorities"."priority" in ('must_do', 'would_like', 'skip'))
);
--> statement-breakpoint
ALTER TABLE "trip_park_priorities" ADD CONSTRAINT "trip_park_priorities_trip_id_trips_id_fk" FOREIGN KEY ("trip_id") REFERENCES "public"."trips"("id") ON DELETE cascade ON UPDATE no action;