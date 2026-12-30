import { randomInt, randomUUID } from 'node:crypto';
import type { TransferStatus } from '@prisma/client';
import { Router } from 'express';
import type { Server } from 'socket.io';
import { z } from 'zod';
import { userChannel } from '../game/engine.js';
import { changeBalance } from '../game/wallet.js';
import { isUniqueViolation, prisma, transact } from '../lib/db.js';
import { AppError, badRequest } from '../lib/errors.js';
import { limiter, uuid } from '../lib/http.js';
import { redis } from '../lib/redis.js';
import { findByUsername, hashPassword, verifyPassword } from './auth.js';
import { requireAuth } from './middleware.js';

const MAX_TRIES = 5;
const LOCK_SEC = 15 * 60;
const triesKey = (userId: string) => `pin:tries:${userId}`;

/** Gives the player a new PIN and returns it this once: only the hash is stored. */
export async function setNewPin(userId: string) {
  const pin = String(randomInt(10_000)).padStart(4, '0');
  await prisma.user.update({ where: { id: userId }, data: { pinHash: await hashPassword(pin) } });
  await redis.del(triesKey(userId));
  return pin;
}

async function checkPin(userId: string, pin: string) {
  const { pinHash } = await prisma.user.findUniqueOrThrow({ where: { id: userId }, select: { pinHash: true } });
  if (!pinHash) throw badRequest('NO_PIN', 'You have no PIN yet. Ask the administrator for one.');
  // Counted before the check, so many guesses sent at once cannot get past the limit.
  const key = triesKey(userId);
  const tries = await redis.incr(key);
  if (tries === 1 || (await redis.ttl(key)) < 0) await redis.expire(key, LOCK_SEC);
  if (tries > MAX_TRIES) throw new AppError(429, 'PIN_LOCKED', 'Too many wrong PINs. Try again in 15 minutes.');
  if (!(await verifyPassword(pinHash, pin))) throw badRequest('WRONG_PIN', 'The PIN is not right.');
  await redis.del(key);
}

const other = { select: { username: true } } as const;

/** Transfers still waiting, both ways, and the balance. */
async function waiting(userId: string) {
  const [receivables, transferables, wallet] = await Promise.all([
    prisma.pointTransfer.findMany({ where: { toUserId: userId, status: 'PENDING' }, orderBy: { createdAt: 'desc' }, take: 200, include: { from: other } }),
    prisma.pointTransfer.findMany({ where: { fromUserId: userId, status: 'PENDING' }, orderBy: { createdAt: 'desc' }, take: 200, include: { to: other } }),
    prisma.wallet.findUniqueOrThrow({ where: { userId } }),
  ]);
  return {
    balance: wallet.balance,
    receivables: receivables.map((t) => ({ id: t.id, account: t.from.username, amount: t.amount, createdAt: t.createdAt })),
    transferables: transferables.map((t) => ({ id: t.id, account: t.to.username, amount: t.amount, createdAt: t.createdAt })),
  };
}

async function send(userId: string, body: { to: string; amount: number; idempotencyKey: string }) {
  const to = await findByUsername(prisma, body.to);
  if (!to || to.status !== 'ACTIVE') throw badRequest('UNKNOWN_ACCOUNT', 'There is no such account.');
  if (to.id === userId) throw badRequest('OWN_ACCOUNT', 'You cannot send points to yourself.');
  const id = randomUUID();
  const amount = BigInt(body.amount);
  try {
    const balance = await transact(async (tx) => {
      await tx.pointTransfer.create({ data: { id, fromUserId: userId, toUserId: to.id, amount, idempotencyKey: body.idempotencyKey } });
      return changeBalance(tx, { userId, amount: -amount, type: 'TRANSFER_OUT', reference: `transfer:${id}:out`, note: `To ${to.username}` });
    });
    return new Map([[userId, balance]]);
  } catch (err) {
    if (isUniqueViolation(err)) return new Map<string, bigint>(); // the same request again: already sent
    throw err;
  }
}

/** Ends waiting transfers. Received points go to the receiver, all others back to the sender. Returns the changed balances. */
async function settle(userId: string, ids: string[], side: 'from' | 'to', status: Exclude<TransferStatus, 'PENDING'>) {
  return transact(async (tx) => {
    const balances = new Map<string, bigint>();
    let settled = 0;
    const mine = side === 'to' ? { toUserId: userId } : { fromUserId: userId };
    const rows = await tx.pointTransfer.findMany({ where: { id: { in: ids }, ...mine }, orderBy: { id: 'asc' }, include: { from: other, to: other } });
    for (const t of rows) {
      // Leaving PENDING is the guard: only one of Receive, Reject and cancel can win.
      const { count } = await tx.pointTransfer.updateMany({ where: { id: t.id, status: 'PENDING' }, data: { status, settledAt: new Date() } });
      if (!count) continue;
      settled++;
      const paid = status === 'RECEIVED' ? t.toUserId : t.fromUserId;
      balances.set(paid, await changeBalance(tx, {
        userId: paid,
        amount: t.amount,
        type: status === 'RECEIVED' ? 'TRANSFER_IN' : 'TRANSFER_REFUND',
        reference: `transfer:${t.id}:end`,
        note: status === 'RECEIVED' ? `From ${t.from.username}` : `Not received by ${t.to.username}`,
      }));
    }
    return { balances, settled };
  });
}

export function transfersRouter(io: Server) {
  const r = Router();
  r.use(requireAuth);
  // A player may be at a table on another device: its score follows.
  const announce = (balances: Map<string, bigint>) => balances.forEach((balance, id) => io.to(userChannel(id)).emit('wallet:update', { balance: Number(balance), reason: 'TRANSFER' }));

  r.get('/', async (req, res) => {
    res.json({ data: await waiting(req.userId) });
  });

  r.post('/', limiter('transfer', 30, 60), async (req, res) => {
    const body = z
      .object({
        to: z.string().trim().min(1, 'Enter an account.').max(20),
        pin: z.string().regex(/^\d{4}$/, 'The PIN has 4 digits.'),
        amount: z.number().int('Enter a whole number.').min(1, 'Enter an amount.').max(1_000_000_000),
        idempotencyKey: z.string().min(8).max(100),
      })
      .parse(req.body);
    await checkPin(req.userId, body.pin);
    announce(await send(req.userId, body));
    res.status(201).json({ data: await waiting(req.userId) });
  });

  const idsSchema = z.object({ ids: z.array(uuid).min(1, 'Select a transfer first.').max(200) });
  const end = (path: string, side: 'from' | 'to', status: Exclude<TransferStatus, 'PENDING'>) =>
    r.post(path, async (req, res) => {
      const { balances, settled } = await settle(req.userId, idsSchema.parse(req.body).ids, side, status);
      announce(balances);
      res.json({ data: { ...(await waiting(req.userId)), settled } });
    });
  end('/receive', 'to', 'RECEIVED');
  end('/reject', 'to', 'REJECTED');
  end('/cancel', 'from', 'CANCELLED');
  return r;
}
