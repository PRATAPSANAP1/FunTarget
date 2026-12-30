import { Prisma, PrismaClient } from '@prisma/client';

// Coins are BIGINT in Postgres. A CHECK constraint caps balances below Number.MAX_SAFE_INTEGER,
// so converting to a JSON number is always exact.
(BigInt.prototype as unknown as { toJSON: () => number }).toJSON = function () {
  return Number(this);
};

export const prisma = new PrismaClient();
export type Tx = Prisma.TransactionClient;

const RETRYABLE = new Set(['P2034']); // write conflict / deadlock

function isRetryable(err: unknown): boolean {
  if (!(err instanceof Prisma.PrismaClientKnownRequestError)) return false;
  if (RETRYABLE.has(err.code)) return true;
  // Raw queries surface the Postgres SQLSTATE: 40P01 deadlock, 40001 serialization failure.
  const pg = (err.meta as { code?: string } | undefined)?.code;
  return pg === '40P01' || pg === '40001';
}

/** Runs a transaction, retrying a few times if Postgres picked it as a deadlock victim. */
export async function transact<T>(fn: (tx: Tx) => Promise<T>): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await prisma.$transaction(fn, { maxWait: 10_000, timeout: 15_000 });
    } catch (err) {
      if (attempt >= 4 || !isRetryable(err)) throw err;
      await new Promise((r) => setTimeout(r, 20 * attempt + Math.floor(Math.random() * 30)));
    }
  }
}

export function isUniqueViolation(err: unknown): boolean {
  return err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002';
}
