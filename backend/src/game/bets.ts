import type { Bet, BetSelection, GameRound } from '@prisma/client';
import { isUniqueViolation, transact, type Tx } from '../lib/db.js';
import { badRequest, conflict, forbidden, notFound } from '../lib/errors.js';
import { isChipAmount, numberLimit, rewardFor, type GameConfig } from './rules.js';
import { changeBalance } from './wallet.js';

type BetWithSelections = Bet & { selections: BetSelection[] };

export function betView(bet: BetWithSelections, multipliers: number[]) {
  const selections = bet.selections
    .filter((s) => !s.cancelledAt)
    .sort((a, b) => a.number - b.number)
    .map((s) => ({
      number: s.number,
      amount: Number(s.amount),
      multiplier: multipliers[s.number]!,
      potentialReward: Number(rewardFor(s.amount, multipliers[s.number]!)),
    }));
  return {
    id: bet.id,
    roundId: bet.roundId,
    status: bet.status,
    totalAmount: Number(bet.totalAmount),
    rewardAmount: Number(bet.rewardAmount),
    selections,
    confirmedAt: bet.confirmedAt,
    createdAt: bet.createdAt,
  };
}

const configOf = (round: Pick<GameRound, 'config'>) => round.config as unknown as GameConfig;

const overNumberLimit = (cfg: GameConfig) => badRequest('BET_LIMIT', `The limit is ${numberLimit(cfg).toLocaleString('en')} coins on one number.`);

/**
 * Takes a shared lock on the round and checks betting is open. The engine's lock transition
 * UPDATEs this row, so it waits for in-flight bets, and no bet can slip in after it commits.
 */
async function lockOpenRound(tx: Tx, roundId: string): Promise<GameRound> {
  await tx.$queryRaw`SELECT id FROM game_rounds WHERE id = ${roundId}::uuid FOR SHARE`;
  const round = await tx.gameRound.findUnique({ where: { id: roundId } });
  if (!round) throw notFound('Round');
  if (round.status !== 'BETTING_OPEN' || !round.bettingClosesAt || round.bettingClosesAt.getTime() <= Date.now()) {
    throw conflict('BETTING_CLOSED', 'Betting is closed for this round.');
  }
  return round;
}

/** A win must be taken before the next bet. */
async function requireWinTaken(tx: Tx, userId: string) {
  const waiting = await tx.gameHistory.findFirst({ where: { userId, reward: { gt: 0 }, collectedAt: null }, select: { roundId: true } });
  if (waiting) throw conflict('WIN_NOT_TAKEN', 'Please press Take to collect your win first.');
}

export interface PlaceInput {
  userId: string;
  roundId: string;
  selections: { number: number; amount: number }[];
  idempotencyKey: string;
}

/** Stores a PENDING bet and returns the server's quote. Coins move only on confirmBet. */
export async function placeBet(input: PlaceInput) {
  const { userId, roundId, selections, idempotencyKey } = input;
  const existing = async (tx: Tx) => {
    const bet = await tx.bet.findUnique({
      where: { userId_idempotencyKey: { userId, idempotencyKey } },
      include: { selections: true, round: true },
    });
    if (!bet) return null;
    if (bet.roundId !== roundId) throw conflict('IDEMPOTENCY_REUSED', 'This request key was already used for another round.');
    return betView(bet, configOf(bet.round).multipliers);
  };
  try {
    return await transact(async (tx) => {
      const duplicate = await existing(tx);
      if (duplicate) return duplicate;

      const round = await lockOpenRound(tx, roundId);
      const cfg = configOf(round);
      const member = await tx.roomMember.findUnique({ where: { roomId_userId: { roomId: round.roomId, userId } } });
      if (!member || member.leftAt) throw forbidden('Join the room before placing selections.');
      await requireWinTaken(tx, userId);

      if (new Set(selections.map((s) => s.number)).size !== selections.length) {
        throw badRequest('DUPLICATE_NUMBER', 'Each number can appear only once.');
      }
      if (selections.some((s) => !isChipAmount(s.amount, cfg.chips))) {
        throw badRequest('INVALID_CHIP_AMOUNT', 'That amount cannot be made from the available chips.');
      }
      if (selections.some((s) => s.amount > numberLimit(cfg))) throw overNumberLimit(cfg);
      const total = selections.reduce((sum, s) => sum + s.amount, 0);
      if (total > cfg.maxBetPerRound) {
        throw badRequest('BET_LIMIT', `The limit is ${cfg.maxBetPerRound} coins per round.`);
      }
      // A newer quote replaces any unconfirmed one.
      await tx.bet.updateMany({ where: { roundId, userId, status: 'PENDING' }, data: { status: 'CANCELLED' } });
      const bet = await tx.bet.create({
        data: { roundId, userId, idempotencyKey, totalAmount: total, selections: { create: selections } },
        include: { selections: true },
      });
      return betView(bet, cfg.multipliers);
    });
  } catch (err) {
    if (!isUniqueViolation(err)) throw err;
    // Two copies of the same request raced; the loser returns the winner's bet.
    const bet = await transact(existing);
    if (!bet) throw err;
    return bet;
  }
}

/** Deducts the coins. Safe to repeat: a bet that is already confirmed is returned unchanged. */
export async function confirmBet(userId: string, betId: string) {
  return transact(async (tx) => {
    const found = await tx.bet.findUnique({ where: { id: betId } });
    if (!found || found.userId !== userId) throw notFound('Bet');
    if (found.status === 'PENDING') await lockOpenRound(tx, found.roundId);
    await tx.$queryRaw`SELECT id FROM bets WHERE id = ${betId}::uuid FOR NO KEY UPDATE`;
    const bet = await tx.bet.findUniqueOrThrow({ where: { id: betId }, include: { selections: true, round: true } });
    const cfg = configOf(bet.round);

    if (bet.status === 'CANCELLED') throw conflict('BET_CANCELLED', 'This selection was cancelled.');
    if (bet.status !== 'PENDING') {
      const wallet = await tx.wallet.findUniqueOrThrow({ where: { userId } });
      return { bet: betView(bet, cfg.multipliers), balance: Number(wallet.balance) };
    }
    await requireWinTaken(tx, userId);

    const balance = await changeBalance(tx, {
      userId,
      amount: -bet.totalAmount,
      type: 'BET',
      reference: `bet:${bet.id}`,
      roundId: bet.roundId,
      betId: bet.id,
    });
    // Checked after the debit because that holds the wallet row lock, which serialises this player's bets.
    const placed = await tx.bet.aggregate({
      where: { roundId: bet.roundId, userId, status: 'CONFIRMED' },
      _sum: { totalAmount: true },
    });
    if ((placed._sum.totalAmount ?? 0n) + bet.totalAmount > BigInt(cfg.maxBetPerRound)) {
      throw badRequest('BET_LIMIT', `The limit is ${cfg.maxBetPerRound} coins per round.`);
    }
    const onNumbers = await tx.betSelection.groupBy({
      by: ['number'],
      where: { cancelledAt: null, bet: { roundId: bet.roundId, userId, status: 'CONFIRMED' } },
      _sum: { amount: true },
    });
    const already = new Map(onNumbers.map((n) => [n.number, n._sum.amount ?? 0n]));
    if (bet.selections.some((s) => (already.get(s.number) ?? 0n) + s.amount > BigInt(numberLimit(cfg)))) throw overNumberLimit(cfg);
    const confirmed = await tx.bet.update({
      where: { id: betId },
      data: { status: 'CONFIRMED', confirmedAt: new Date() },
      include: { selections: true },
    });
    return { bet: betView(confirmed, cfg.multipliers), balance: Number(balance) };
  });
}

/**
 * Cancels this player's selections in an open round and refunds confirmed coins.
 * Narrow it with `betId` and/or `number`; with neither, everything in the round is cancelled.
 */
export async function cancelBets(userId: string, scope: { roundId: string; betId?: string; number?: number }) {
  return transact(async (tx) => {
    const round = await lockOpenRound(tx, scope.roundId);
    await tx.$queryRaw`
      SELECT id FROM bets WHERE round_id = ${scope.roundId}::uuid AND user_id = ${userId}::uuid ORDER BY id FOR NO KEY UPDATE`;
    const bets = await tx.bet.findMany({
      where: { roundId: scope.roundId, userId, status: { in: ['PENDING', 'CONFIRMED'] }, id: scope.betId },
      include: { selections: true },
      orderBy: { id: 'asc' },
    });

    let refunded = 0n;
    for (const bet of bets) {
      const active = bet.selections.filter((s) => !s.cancelledAt);
      const removed = active.filter((s) => scope.number === undefined || s.number === scope.number);
      if (removed.length === 0) continue;
      const amount = removed.reduce((sum, s) => sum + s.amount, 0n);
      await tx.betSelection.updateMany({ where: { id: { in: removed.map((s) => s.id) } }, data: { cancelledAt: new Date() } });
      await tx.bet.update({
        where: { id: bet.id },
        data: { totalAmount: bet.totalAmount - amount, status: removed.length === active.length ? 'CANCELLED' : bet.status },
      });
      if (bet.status === 'CONFIRMED') {
        refunded += amount;
        await changeBalance(tx, {
          userId,
          amount,
          type: 'BET_REFUND',
          reference: `refund:${bet.id}:${removed.map((s) => s.number).sort().join('')}`,
          roundId: bet.roundId,
          betId: bet.id,
        });
      }
    }
    const wallet = await tx.wallet.findUniqueOrThrow({ where: { userId } });
    return {
      bets: await roundBets(tx, userId, round),
      balance: Number(wallet.balance),
      refunded: Number(refunded),
    };
  });
}

/** A player's live bets in one round. */
export async function roundBets(tx: Tx, userId: string, round: Pick<GameRound, 'id' | 'config'>) {
  const bets = await tx.bet.findMany({
    where: { roundId: round.id, userId, status: { not: 'CANCELLED' } },
    include: { selections: true },
    orderBy: { createdAt: 'asc' },
  });
  return bets.map((b) => betView(b, configOf(round).multipliers));
}

/** The Take button: credits every reward the player has not taken yet, from any round. Nothing else credits a reward. */
export async function collectRewards(userId: string) {
  return transact(async (tx) => {
    // Claiming the history rows is the guard: only one caller can flip collected_at.
    const claimed = await tx.$queryRaw<{ roundId: string; reward: bigint }[]>`
      UPDATE game_history SET collected_at = now()
      WHERE user_id = ${userId}::uuid AND reward > 0 AND collected_at IS NULL
      RETURNING round_id AS "roundId", reward`;
    let collected = 0n;
    for (const { roundId, reward } of claimed) {
      await changeBalance(tx, { userId, amount: reward, type: 'REWARD', reference: `reward:${roundId}:${userId}`, roundId });
      collected += reward;
    }
    const wallet = await tx.wallet.findUniqueOrThrow({ where: { userId } });
    return { collected: Number(collected), balance: Number(wallet.balance) };
  });
}
