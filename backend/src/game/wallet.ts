import type { TransactionType } from '@prisma/client';
import type { Tx } from '../lib/db.js';
import { badRequest, notFound } from '../lib/errors.js';

interface WalletChange {
  userId: string;
  /** Positive to credit, negative to debit. */
  amount: bigint;
  type: TransactionType;
  /** Unique across the whole ledger: reusing one aborts the transaction instead of paying twice. */
  reference: string;
  roundId?: string;
  betId?: string;
  note?: string;
}

/** The only per-player path that changes a balance. Must run inside a transaction. */
export async function changeBalance(tx: Tx, c: WalletChange): Promise<bigint> {
  // One conditional UPDATE both checks and applies, so concurrent requests cannot overspend.
  const rows = await tx.$queryRaw<{ id: string; balance: bigint }[]>`
    UPDATE wallets SET balance = balance + ${c.amount}, updated_at = now()
    WHERE user_id = ${c.userId}::uuid AND balance + ${c.amount} >= 0
    RETURNING id, balance`;
  const wallet = rows[0];
  if (!wallet) {
    if (await tx.wallet.findUnique({ where: { userId: c.userId } })) {
      throw badRequest('INSUFFICIENT_BALANCE', 'You do not have enough coins for this.');
    }
    throw notFound('Wallet');
  }
  await tx.walletTransaction.create({
    data: {
      walletId: wallet.id,
      type: c.type,
      amount: c.amount,
      balanceAfter: wallet.balance,
      reference: c.reference,
      roundId: c.roundId,
      betId: c.betId,
      note: c.note,
    },
  });
  return wallet.balance;
}
