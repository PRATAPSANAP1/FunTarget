-- Betting now closes when the clock shows 10, not 20. The seconds go to betting, so a round is as long as before.
UPDATE "system_settings"
SET "value" = "value" || jsonb_build_object('bettingMs', ("value"->>'bettingMs')::int + ("value"->>'lockMs')::int - 10000, 'lockMs', 10000)
WHERE "key" = 'game.defaults' AND ("value"->>'lockMs')::int > 10000;
