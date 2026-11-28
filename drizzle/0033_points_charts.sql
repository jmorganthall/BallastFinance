-- D66 (proposed, the household's decision of Nov 28, 2026): Ballast reads
-- Disney's free, public Disney Vacation Club points charts and uses them to
-- shape Disney's month and week averages night by night. The charts are
-- PDFs, kept raw like every other pull (base64 text of the bytes, still
-- append-only), and the points read from them are facts per resort and night.
CREATE TABLE "resort_night_points" (
	"resort_id" text NOT NULL,
	"night" date NOT NULL,
	"source" text NOT NULL,
	"chart_kind" text NOT NULL,
	"source_name" text NOT NULL,
	"chart_year" integer NOT NULL,
	"points" integer[] NOT NULL,
	"pull_id" uuid NOT NULL,
	"pulled_on" date NOT NULL,
	CONSTRAINT "resort_night_points_resort_id_night_pk" PRIMARY KEY("resort_id","night"),
	CONSTRAINT "resort_night_points_kind" CHECK ("resort_night_points"."chart_kind" in ('dvc', 'collection')),
	CONSTRAINT "resort_night_points_year" CHECK ("resort_night_points"."chart_year" between 2000 and 2100),
	CONSTRAINT "resort_night_points_points" CHECK (cardinality("resort_night_points"."points") between 1 and 40 and array_position("resort_night_points"."points", null) is null and 0 < all("resort_night_points"."points") and 1000 > all("resort_night_points"."points"))
);
--> statement-breakpoint
ALTER TABLE "source_pulls" DROP CONSTRAINT "source_pulls_media_type";--> statement-breakpoint
ALTER TABLE "resort_night_points" ADD CONSTRAINT "resort_night_points_resort_id_resorts_id_fk" FOREIGN KEY ("resort_id") REFERENCES "public"."resorts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "resort_night_points" ADD CONSTRAINT "resort_night_points_pull_id_source_pulls_id_fk" FOREIGN KEY ("pull_id") REFERENCES "public"."source_pulls"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "source_pulls" ADD CONSTRAINT "source_pulls_media_type" CHECK ("source_pulls"."media_type" in ('text/html', 'text/plain', 'application/json', 'application/pdf'));
--> statement-breakpoint

-- The charts' own spellings the normalised match cannot place on its own
-- (read from Disney's chart titles as the household saw them, Nov 28, 2026,
-- and the names Disney uses elsewhere for the same buildings). A chart name
-- matched through none of these is shown as not matched and is not kept.
INSERT INTO resort_aliases (source, alias, resort_id) VALUES
  ('dvc_points', 'Disney''s Fort Wilderness Resort & Campground', 'wdw-fort-wilderness-campsites'),
  ('dvc_points', 'Disney''s Fort Wilderness Resort Campsites', 'wdw-fort-wilderness-campsites'),
  ('dvc_points', 'The Campsites at Disney''s Fort Wilderness Resort & Campground', 'wdw-fort-wilderness-campsites'),
  ('dvc_points', 'The Cabins at Disney''s Fort Wilderness Resort & Campground', 'wdw-fort-wilderness-cabins'),
  ('dvc_points', 'The Villas at Disney''s Grand Floridian Resort', 'wdw-grand-floridian-villas'),
  ('dvc_points', 'Disney''s Grand Floridian Resort', 'wdw-grand-floridian'),
  ('dvc_points', 'Disney''s Saratoga Springs Resort', 'wdw-saratoga-springs'),
  ('dvc_points', 'Boulder Ridge Villas', 'wdw-boulder-ridge-villas'),
  ('dvc_points', 'Copper Creek Villas & Cabins', 'wdw-copper-creek-villas'),
  ('dvc_points', 'Copper Creek Villas & Cabins at Disney''s Wilderness Lodge', 'wdw-copper-creek-villas'),
  ('dvc_points', 'Disney''s Animal Kingdom Villas Jambo House', 'wdw-animal-kingdom-jambo'),
  ('dvc_points', 'Disney''s Animal Kingdom Villas Kidani Village', 'wdw-animal-kingdom-kidani'),
  ('dvc_points', 'Disney''s Port Orleans French Quarter', 'wdw-port-orleans-french-quarter'),
  ('dvc_points', 'Disney''s Port Orleans Riverside', 'wdw-port-orleans-riverside')
ON CONFLICT DO NOTHING;
