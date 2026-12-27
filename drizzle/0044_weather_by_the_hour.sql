CREATE TABLE "park_weather_hours" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"destination" text DEFAULT 'wdw' NOT NULL,
	"date" date NOT NULL,
	"temps_f" integer[] NOT NULL,
	"rain" integer[] NOT NULL,
	"source" text NOT NULL,
	"fetched_on" date NOT NULL,
	CONSTRAINT "park_weather_hours_a_day" CHECK (cardinality("park_weather_hours"."temps_f") = 24),
	CONSTRAINT "park_weather_hours_whole_runs" CHECK (cardinality("park_weather_hours"."rain") % 24 = 0)
);
--> statement-breakpoint
CREATE UNIQUE INDEX "park_weather_hours_key_idx" ON "park_weather_hours" USING btree ("destination","date");
