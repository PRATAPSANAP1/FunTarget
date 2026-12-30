-- The centre ball stops on one of four pictures. Picture 3 (double bonus) doubles every reward.
ALTER TABLE "game_rounds" ADD COLUMN "admin_picture" INTEGER CHECK ("admin_picture" BETWEEN 1 AND 4);
-- NULL for rounds played before pictures counted.
ALTER TABLE "game_results" ADD COLUMN "picture" INTEGER CHECK ("picture" BETWEEN 1 AND 4);
ALTER TABLE "game_results" ADD COLUMN "picture_by_admin" BOOLEAN NOT NULL DEFAULT false;

CREATE OR REPLACE FUNCTION protect_game_result() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW."round_id" <> OLD."round_id" OR NEW."winning_number" <> OLD."winning_number" OR NEW."final_angle" <> OLD."final_angle"
     OR NEW."chosen_by_admin" <> OLD."chosen_by_admin"
     OR NEW."picture" IS DISTINCT FROM OLD."picture" OR NEW."picture_by_admin" <> OLD."picture_by_admin"
     OR (OLD."revealed_seed" IS NOT NULL AND NEW."revealed_seed" IS DISTINCT FROM OLD."revealed_seed") THEN
    RAISE EXCEPTION 'a declared result cannot be changed';
  END IF;
  RETURN NEW;
END $$;

-- The result now shows until the clock reads 45, and betting is open from there to 20.
UPDATE "system_settings" SET "value" = "value" || '{"bettingMs": 25000, "resultMs": 7000, "bonusChance": 10}'::jsonb WHERE "key" = 'game.defaults';
-- New players start with 50,000 coins. Existing balances do not change.
UPDATE "system_settings" SET "value" = '50000'::jsonb WHERE "key" = 'players.startingBalance';
-- Only Gold Wheel stays. Rooms with played rounds cannot be deleted, so these are closed, which hides them from players.
UPDATE "game_rooms" SET "status" = 'CLOSED' WHERE "name" IN ('First Spin', 'High Tower');
