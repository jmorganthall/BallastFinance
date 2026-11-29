-- D73 (proposed): a Person is first-class. Who goes on trips is one of the
-- household's people, with or without an account; who usually goes is the
-- people with a usual position, in order; each trip lists its people with the
-- ticket band and Driver box as they are on that trip.
CREATE TABLE "people" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"household_id" uuid NOT NULL,
	"name" text DEFAULT '' NOT NULL,
	"band" text NOT NULL,
	"driver" boolean DEFAULT false NOT NULL,
	"park_hopper" boolean DEFAULT false NOT NULL,
	"user_id" uuid,
	"usual_position" integer,
	"retired_at" date,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "people_band" CHECK ("people"."band" in ('adult', 'child', 'infant')),
	CONSTRAINT "people_driver_is_adult" CHECK (not "people"."driver" or "people"."band" = 'adult'),
	CONSTRAINT "people_hopper_has_ticket" CHECK (not "people"."park_hopper" or "people"."band" <> 'infant'),
	CONSTRAINT "people_named" CHECK ("people"."user_id" is not null or btrim("people"."name") <> ''),
	CONSTRAINT "people_usual_position" CHECK ("people"."usual_position" is null or "people"."usual_position" >= 0),
	CONSTRAINT "people_retired_not_usual" CHECK ("people"."retired_at" is null or "people"."usual_position" is null)
);
--> statement-breakpoint
CREATE TABLE "trip_people" (
	"trip_id" uuid NOT NULL,
	"person_id" uuid NOT NULL,
	"band" text NOT NULL,
	"driver" boolean DEFAULT false NOT NULL,
	"position" integer NOT NULL,
	CONSTRAINT "trip_people_trip_id_person_id_pk" PRIMARY KEY("trip_id","person_id"),
	CONSTRAINT "trip_people_band" CHECK ("trip_people"."band" in ('adult', 'child', 'infant')),
	CONSTRAINT "trip_people_driver_is_adult" CHECK (not "trip_people"."driver" or "trip_people"."band" = 'adult'),
	CONSTRAINT "trip_people_position" CHECK ("trip_people"."position" >= 0)
);
--> statement-breakpoint
ALTER TABLE "people" ADD CONSTRAINT "people_household_id_households_id_fk" FOREIGN KEY ("household_id") REFERENCES "public"."households"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "people" ADD CONSTRAINT "people_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "trip_people" ADD CONSTRAINT "trip_people_trip_id_trips_id_fk" FOREIGN KEY ("trip_id") REFERENCES "public"."trips"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "trip_people" ADD CONSTRAINT "trip_people_person_id_people_id_fk" FOREIGN KEY ("person_id") REFERENCES "public"."people"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "people_household_idx" ON "people" USING btree ("household_id");--> statement-breakpoint
CREATE UNIQUE INDEX "people_household_user_idx" ON "people" USING btree ("household_id","user_id");--> statement-breakpoint
CREATE INDEX "trip_people_person_idx" ON "trip_people" USING btree ("person_id");--> statement-breakpoint

-- Moving what is there (never destroying it). The 'trip_party' setting and
-- each trip's "travelers" jsonb stay exactly as they were, as the pre-Person
-- raw copy; the app stops reading them. Done here in SQL, as 0034 and 0036
-- move their data, by one function per household that does nothing once the
-- household has any person, so it can only ever run once for each.
--
-- 1. Each person in the latest 'trip_party' becomes a usual person, in order,
--    with their band, Driver box (adult only) and Park Hopper box (not under
--    3), read the way the app read them before D73. A person is linked to a
--    signed-in member only when exactly one member's first name matches the
--    typed name, ignoring case; two or none leaves them unlinked. The first
--    name is memberFirstName (src/domain/income.ts) said in SQL: the display
--    name's first word, else the email before the @, else the email.
-- 2. Each trip's travellers are matched to people by name, trimmed and
--    ignoring case. The second "Sam" on one trip is a second person called
--    Sam, so a trip never loses a head. A name with no person becomes one who
--    is not usual, unlinked, with the band and Driver box of the newest trip
--    they were on. Each trip's people keep the band and Driver box written on
--    that trip, in its order.
-- 3. Every person made and every trip's people are recorded as trip_changed
--    events, so the log explains each row.
CREATE FUNCTION pg_temp.move_people_0037(h uuid) RETURNS void LANGUAGE plpgsql AS $move$
DECLARE
	party jsonb;
	el jsonb;
	t record;
	typed text;
	lname text;
	b text;
	drives boolean;
	hops boolean;
	pos integer := 0;
	nth integer;
	pid uuid;
	member uuid;
	-- The people made so far, by lower-cased name, in the order each name was met.
	met jsonb := '{}'::jsonb;
	-- How often each name has come up on the trip being moved.
	seen jsonb;
	listed jsonb;
BEGIN
	IF EXISTS (SELECT 1 FROM "people" WHERE "household_id" = h) THEN
		RETURN;
	END IF;

	SELECT s."value" INTO party
	FROM "settings" s
	WHERE s."household_id" = h AND s."key" = 'trip_party'
	ORDER BY s."effective_from" DESC, s."recorded_at" DESC
	LIMIT 1;

	IF party IS NOT NULL AND jsonb_typeof(party) = 'array' THEN
		FOR el IN SELECT x.v FROM jsonb_array_elements(party) WITH ORDINALITY AS x(v, ord) ORDER BY x.ord LOOP
			typed := regexp_replace(coalesce(el->>'name', ''), '^\s+|\s+$', '', 'g');
			b := el->>'band';
			lname := lower(typed);
			-- The setting was validated (a name, a band, no name twice); a row that is not is left in the raw copy.
			CONTINUE WHEN typed = '' OR b IS NULL OR b NOT IN ('adult', 'child', 'infant') OR met ? lname;
			drives := b = 'adult' AND coalesce(el->>'driver', '') = 'true';
			hops := b <> 'infant' AND coalesce(el->>'parkHopper', '') = 'true';
			SELECT CASE WHEN count(*) = 1 THEN min(m."user_id"::text)::uuid END INTO member
			FROM "household_members" m
			JOIN "users" u ON u."id" = m."user_id"
			WHERE m."household_id" = h
				AND lower(coalesce(
					nullif((regexp_split_to_array(regexp_replace(coalesce(u."display_name", ''), '^\s+|\s+$', '', 'g'), '\s+'))[1], ''),
					nullif(split_part(u."email", '@', 1), ''),
					u."email"
				)) = lname;
			INSERT INTO "people" ("household_id", "name", "band", "driver", "park_hopper", "user_id", "usual_position")
			VALUES (h, typed, b, drives, hops, member, pos)
			RETURNING "id" INTO pid;
			INSERT INTO "events" ("household_id", "kind", "occurred_at", "source", "payload")
			VALUES (h, 'trip_changed', current_date, 'manual', jsonb_build_object(
				'person_id', pid,
				'before', NULL,
				'after', jsonb_build_object('name', typed, 'band', b, 'driver', drives, 'park_hopper', hops, 'user_id', member, 'usual_position', pos, 'retired_at', NULL),
				'moved_from', 'trip_party'
			));
			met := jsonb_set(met, ARRAY[lname], jsonb_build_array(pid));
			pos := pos + 1;
		END LOOP;
	END IF;

	-- Newest trip first, so a person first met on trips takes the band of their latest one.
	FOR t IN
		SELECT tr."id", tr."travelers"
		FROM "trips" tr
		WHERE tr."household_id" = h AND jsonb_typeof(tr."travelers") = 'array'
		ORDER BY tr."start_date" DESC, tr."created_at" DESC, tr."id"
	LOOP
		seen := '{}'::jsonb;
		listed := '[]'::jsonb;
		pos := 0;
		FOR el IN SELECT x.v FROM jsonb_array_elements(t."travelers") WITH ORDINALITY AS x(v, ord) ORDER BY x.ord LOOP
			typed := regexp_replace(coalesce(el->>'name', ''), '^\s+|\s+$', '', 'g');
			b := el->>'band';
			lname := lower(typed);
			CONTINUE WHEN typed = '' OR b IS NULL OR b NOT IN ('adult', 'child', 'infant');
			drives := b = 'adult' AND coalesce(el->>'driver', '') = 'true';
			nth := coalesce((seen->>lname)::integer, 0) + 1;
			seen := jsonb_set(seen, ARRAY[lname], to_jsonb(nth));
			IF jsonb_array_length(coalesce(met->lname, '[]'::jsonb)) >= nth THEN
				pid := (met->lname->>(nth - 1))::uuid;
			ELSE
				INSERT INTO "people" ("household_id", "name", "band", "driver")
				VALUES (h, typed, b, drives)
				RETURNING "id" INTO pid;
				INSERT INTO "events" ("household_id", "kind", "occurred_at", "source", "payload")
				VALUES (h, 'trip_changed', current_date, 'manual', jsonb_build_object(
					'person_id', pid,
					'before', NULL,
					'after', jsonb_build_object('name', typed, 'band', b, 'driver', drives, 'park_hopper', false, 'user_id', NULL, 'usual_position', NULL, 'retired_at', NULL),
					'moved_from', 'trips'
				));
				met := jsonb_set(met, ARRAY[lname], coalesce(met->lname, '[]'::jsonb) || jsonb_build_array(pid));
			END IF;
			INSERT INTO "trip_people" ("trip_id", "person_id", "band", "driver", "position")
			VALUES (t."id", pid, b, drives, pos);
			listed := listed || jsonb_build_array(jsonb_build_object('person_id', pid, 'band', b, 'driver', drives));
			pos := pos + 1;
		END LOOP;
		IF pos > 0 THEN
			INSERT INTO "events" ("household_id", "kind", "occurred_at", "source", "payload")
			VALUES (h, 'trip_changed', current_date, 'manual', jsonb_build_object(
				'trip_id', t."id",
				'people', listed,
				'moved_from', 'travelers'
			));
		END IF;
	END LOOP;
END
$move$;--> statement-breakpoint
SELECT pg_temp.move_people_0037("id") FROM "households";--> statement-breakpoint
DROP FUNCTION pg_temp.move_people_0037(uuid);
