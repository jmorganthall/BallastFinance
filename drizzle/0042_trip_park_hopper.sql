-- Whether a trip has Park Hopper, said on the parks page itself, asked for by
-- the household on Dec 27, 2026. Null until somebody says; what the household
-- usually buys stands in until then.
ALTER TABLE "trips" ADD COLUMN "park_hopper" boolean;
