-- Players can send points to each other. The points leave the sender at once and wait until the receiver takes or refuses them.
ALTER TYPE "TransactionType" ADD VALUE 'TRANSFER_OUT';
ALTER TYPE "TransactionType" ADD VALUE 'TRANSFER_IN';
ALTER TYPE "TransactionType" ADD VALUE 'TRANSFER_REFUND';

-- NULL until an administrator gives the player a PIN. Without one a player cannot send points.
ALTER TABLE "users" ADD COLUMN "pin_hash" TEXT;

CREATE TYPE "TransferStatus" AS ENUM ('PENDING', 'RECEIVED', 'REJECTED', 'CANCELLED');

CREATE TABLE "point_transfers" (
    "id" UUID NOT NULL,
    "from_user_id" UUID NOT NULL,
    "to_user_id" UUID NOT NULL,
    "amount" BIGINT NOT NULL,
    "status" "TransferStatus" NOT NULL DEFAULT 'PENDING',
    "idempotency_key" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "settled_at" TIMESTAMPTZ(3),

    CONSTRAINT "point_transfers_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "point_transfers_valid" CHECK ("amount" > 0 AND "from_user_id" <> "to_user_id")
);

CREATE UNIQUE INDEX "point_transfers_from_user_id_idempotency_key_key" ON "point_transfers"("from_user_id", "idempotency_key");
CREATE INDEX "point_transfers_from_user_id_status_idx" ON "point_transfers"("from_user_id", "status");
CREATE INDEX "point_transfers_to_user_id_status_idx" ON "point_transfers"("to_user_id", "status");
ALTER TABLE "point_transfers" ADD CONSTRAINT "point_transfers_from_user_id_fkey" FOREIGN KEY ("from_user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "point_transfers" ADD CONSTRAINT "point_transfers_to_user_id_fkey" FOREIGN KEY ("to_user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
