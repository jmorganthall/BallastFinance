-- D69 (proposed, the household's Trips review of Nov 28, 2026): a count the
-- person set on a trip's part is theirs. One ticket line typed as the whole
-- party's total, or a stay typed as one figure, kept its figure through a
-- rebuild but took the defaults' count, so other weeks (and any rebuild, such
-- as a gas-price fetch) multiplied it. The flag says the count is typed.
ALTER TABLE "trip_lines" ADD COLUMN "quantity_typed" boolean DEFAULT false NOT NULL;--> statement-breakpoint
-- Every count a person has changed so far is in the trip change log: a line
-- edit records the part before and after. Mark those parts.
UPDATE "trip_lines" SET "quantity_typed" = true
WHERE "id" IN (
	SELECT ("payload"->>'line_id')::uuid
	FROM "events"
	WHERE "kind"::text = 'trip_changed'
		AND "payload"->>'line_id' IS NOT NULL
		AND jsonb_typeof("payload"->'before') = 'object'
		AND jsonb_typeof("payload"->'after') = 'object'
		AND ("payload"->'before'->>'quantity') IS DISTINCT FROM ("payload"->'after'->>'quantity')
);
