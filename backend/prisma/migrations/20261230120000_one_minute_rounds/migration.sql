-- Every room plays one-minute rounds: the wheel turns for 8 seconds, the result shows for 5,
-- betting is open for 27 and closes 20 seconds before the next spin. New databases get this from the seed.
UPDATE "system_settings"
SET "value" = "value" || '{"bettingMs": 27000, "lockMs": 20000, "spinMs": 8000, "resultMs": 5000}'::jsonb
WHERE "key" = 'game.defaults';

UPDATE "game_rooms" SET "config" = "config" - 'bettingMs' - 'lockMs' - 'spinMs' - 'resultMs';

UPDATE "game_rooms" SET "description" = 'Small chips and small limits.' WHERE "description" = 'Small chips and a relaxed pace.';
UPDATE "game_rooms" SET "description" = 'Big chips only.' WHERE "description" = 'Big chips and a short countdown.';
