-- An administrator may choose a round's number before the wheel spins. NULL means random.
ALTER TABLE "game_rounds" ADD COLUMN "admin_number" INTEGER CHECK ("admin_number" BETWEEN 0 AND 9);
-- Shown to players with the result.
ALTER TABLE "game_results" ADD COLUMN "chosen_by_admin" BOOLEAN NOT NULL DEFAULT false;

CREATE OR REPLACE FUNCTION protect_game_result() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW."round_id" <> OLD."round_id" OR NEW."winning_number" <> OLD."winning_number" OR NEW."final_angle" <> OLD."final_angle"
     OR NEW."chosen_by_admin" <> OLD."chosen_by_admin"
     OR (OLD."revealed_seed" IS NOT NULL AND NEW."revealed_seed" IS DISTINCT FROM OLD."revealed_seed") THEN
    RAISE EXCEPTION 'a declared result cannot be changed';
  END IF;
  RETURN NEW;
END $$;
