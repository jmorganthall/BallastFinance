-- The chance of rain kept with a forecast was the day's wettest single hour,
-- not the day's. It is taken off the days still ahead, and the start that
-- follows sees no chance of rain and reads the day's own (`rainOwed`). The
-- highs and lows stay, and the raw answers stay in source_pulls.
UPDATE park_weather SET precip_chance = NULL WHERE horizon = 'forecast' AND date >= current_date - 1;
