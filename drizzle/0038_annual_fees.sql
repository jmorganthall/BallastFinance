-- A card's annual fee (asked for by the household on Dec 26, 2026): a part of
-- the one annual fees plan, linked to its card. The part is the fee's only
-- stored copy, so the card and the plan can never disagree. One live fee a
-- card; removing a card retires the part first and leaves it with no link.
ALTER TABLE "line_items" ADD COLUMN "fee_debt_id" uuid;--> statement-breakpoint
ALTER TABLE "line_items" ADD CONSTRAINT "line_items_fee_debt_id_debts_id_fk" FOREIGN KEY ("fee_debt_id") REFERENCES "public"."debts"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "line_items_one_fee_per_debt" ON "line_items" USING btree ("fee_debt_id") WHERE "line_items"."fee_debt_id" is not null and "line_items"."state" <> 'retired';