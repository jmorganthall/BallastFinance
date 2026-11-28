ALTER TABLE "assets" ADD COLUMN "city_mpg" integer;--> statement-breakpoint
ALTER TABLE "assets" ADD COLUMN "highway_mpg" integer;--> statement-breakpoint
ALTER TABLE "trips" ADD COLUMN "vehicle_id" uuid;--> statement-breakpoint
ALTER TABLE "trips" ADD COLUMN "car_typed_mpg" integer;--> statement-breakpoint
ALTER TABLE "trips" ADD COLUMN "car_seats" integer;--> statement-breakpoint
ALTER TABLE "trips" ADD CONSTRAINT "trips_vehicle_id_assets_id_fk" FOREIGN KEY ("vehicle_id") REFERENCES "public"."assets"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "assets" ADD CONSTRAINT "assets_mpg_only_on_a_vehicle" CHECK ("assets"."kind" = 'vehicle' or ("assets"."city_mpg" is null and "assets"."highway_mpg" is null));--> statement-breakpoint
ALTER TABLE "assets" ADD CONSTRAINT "assets_mpg_in_range" CHECK (("assets"."city_mpg" is null or "assets"."city_mpg" between 1 and 200) and ("assets"."highway_mpg" is null or "assets"."highway_mpg" between 1 and 200));--> statement-breakpoint
-- D67: a trip's car moves out of the untyped json into typed columns. A trip
-- made before vehicles carried miles per gallon keeps its typed figure and its
-- seats exactly; the trip_changed events keep every earlier value. Nothing is
-- guessed: no vehicle is picked for an old trip, the household picks it.
UPDATE "trips"
SET "car_typed_mpg" = round(("car"->>'mpg')::numeric)::integer,
    "car_seats" = coalesce(round(("car"->>'seats')::numeric)::integer, 5)
WHERE "car" IS NOT NULL AND jsonb_typeof("car") = 'object' AND "car" ? 'mpg';--> statement-breakpoint
ALTER TABLE "trips" ADD CONSTRAINT "trips_car_is_one_thing" CHECK (("trips"."vehicle_id" is null or "trips"."car_typed_mpg" is null) and (("trips"."car_seats" is null) = ("trips"."vehicle_id" is null and "trips"."car_typed_mpg" is null)));--> statement-breakpoint
ALTER TABLE "trips" ADD CONSTRAINT "trips_car_typed_mpg_in_range" CHECK ("trips"."car_typed_mpg" is null or "trips"."car_typed_mpg" between 1 and 200);--> statement-breakpoint
ALTER TABLE "trips" ADD CONSTRAINT "trips_car_seats_in_range" CHECK ("trips"."car_seats" is null or "trips"."car_seats" between 1 and 15);--> statement-breakpoint
ALTER TABLE "trips" DROP COLUMN "car";
