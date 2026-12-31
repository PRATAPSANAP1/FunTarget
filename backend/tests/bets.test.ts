import { randomUUID } from 'node:crypto';
import { beforeEach, describe, expect, it } from 'vitest';
import { cancelBets, collectRewards, confirmBet, placeBet } from '../src/game/bets.js';
import { INITIAL_GAME_CONFIG } from '../src/game/rules.js';
import { GAME_DEFAULTS_KEY, getGameDefaults } from '../src/game/settings.js';
import { settleRound } from '../src/game/settlement.js';
import { prisma, transact } from '../src/lib/db.js';
import { balanceOf, ledgerMismatches, makeRoom, openRound, player, resetData, seat } from './helpers.js';

let userId: string;
let roundId: string;
let roomId: string;

const place = (selections: [number, number][], key = randomUUID(), user = userId) =>
  placeBet({ userId: user, roundId, idempotencyKey: key, selections: selections.map(([number, amount]) => ({ number, amount })) });
const bet = async (selections: [number, number][], user = userId) => confirmBet(user, (await place(selections, randomUUID(), user)).id);

beforeEach(async () => {
  await resetData();
  roomId = (await makeRoom()).id;
  roundId = (await openRound(roomId)).id;
  userId = (await player()).id;
  await seat(roomId, userId);
});

describe('placing', () => {
  it('quotes multiplier and reward without charging, then charges on confirm', async () => {
    const quote = await place([[7, 100], [2, 50]]);
    expect(quote).toMatchObject({ status: 'PENDING', totalAmount: 150 });
    expect(quote.selections[1]).toEqual({ number: 7, amount: 100, multiplier: 9, potentialReward: 900 });
    expect(await balanceOf(userId)).toBe(10_000);
    expect((await confirmBet(userId, quote.id)).balance).toBe(9_850);
  });
  it.each([
    ['an amount the chips cannot make', [[1, 0.5]], undefined],
    ['the same number twice', [[1, 10], [1, 10]], 'DUPLICATE_NUMBER'],
    ['more than 5,000 on one number', [[1, 5_001]], 'BET_LIMIT'],
  ] as const)('rejects %s', async (_n, selections, code) => {
    await expect(place(selections as never)).rejects.toMatchObject(code ? { code } : {});
  });
  it('rejects someone who is not in the room', async () => {
    await expect(place([[1, 10]], randomUUID(), (await player()).id)).rejects.toMatchObject({ code: 'FORBIDDEN' });
  });
  it('rejects confirming another player’s bet', async () => {
    const quote = await place([[1, 10]]);
    await expect(confirmBet((await player()).id, quote.id)).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });
  it('rejects bets after the deadline even if the round row still says open', async () => {
    const quote = await place([[1, 10]]);
    await prisma.gameRound.update({ where: { id: roundId }, data: { bettingClosesAt: new Date(Date.now() - 1) } });
    await expect(place([[1, 10]])).rejects.toMatchObject({ code: 'BETTING_CLOSED' });
    await expect(confirmBet(userId, quote.id)).rejects.toMatchObject({ code: 'BETTING_CLOSED' });
    await expect(cancelBets(userId, { roundId })).rejects.toMatchObject({ code: 'BETTING_CLOSED' });
  });
  it('rejects more than the round limit', async () => {
    await prisma.gameRound.update({ where: { id: roundId }, data: { config: { ...INITIAL_GAME_CONFIG, maxBetPerRound: 1_000 } } });
    await expect(place([[1, 600], [2, 600]])).rejects.toMatchObject({ code: 'BET_LIMIT' });
  });
  it('allows 5,000 on each of several numbers but never more on one, across bets', async () => {
    await prisma.wallet.update({ where: { userId }, data: { balance: 100_000 } });
    await bet([[1, 5_000], [2, 5_000], [3, 4_000]]);
    await expect(bet([[1, 1]])).rejects.toMatchObject({ code: 'BET_LIMIT' });
    await bet([[3, 1_000]]);
    await expect(bet([[3, 1], [4, 1]])).rejects.toMatchObject({ code: 'BET_LIMIT' });
    expect(await balanceOf(userId)).toBe(85_000); // refused bets cost nothing
    await cancelBets(userId, { roundId, number: 1 });
    await bet([[1, 5_000]]);
    expect(await balanceOf(userId)).toBe(85_000); // cancelling made room for the same bet again
  });
  it('holds the number limit when bets race', async () => {
    const quotes = [];
    for (let i = 0; i < 4; i++) quotes.push(await place([[6, 2_000]]));
    await prisma.bet.updateMany({ where: { userId }, data: { status: 'PENDING' } });
    const results = await Promise.allSettled(quotes.map((q) => confirmBet(userId, q.id)));
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(2);
    expect(await balanceOf(userId)).toBe(6_000);
  });
  it('uses 5,000 for rounds and settings saved before the limit existed', async () => {
    const { maxBetPerNumber: _, ...old } = INITIAL_GAME_CONFIG;
    await prisma.gameRound.update({ where: { id: roundId }, data: { config: old } });
    await expect(place([[1, 5_001]])).rejects.toMatchObject({ code: 'BET_LIMIT' });
    await prisma.systemSetting.update({ where: { key: GAME_DEFAULTS_KEY }, data: { value: old } });
    expect((await getGameDefaults()).maxBetPerNumber).toBe(5_000);
  });
  it('applies the limit across several bets, under concurrency', async () => {
    await prisma.gameRound.update({ where: { id: roundId }, data: { config: { ...INITIAL_GAME_CONFIG, maxBetPerNumber: 100_000 } } });
    await prisma.wallet.update({ where: { userId }, data: { balance: 1_000_000 } });
    const quotes = [];
    for (let i = 0; i < 3; i++) {
      quotes.push(await place([[i, 60_000]]));
      await prisma.bet.update({ where: { id: quotes[i]!.id }, data: { status: 'PENDING' } });
    }
    await prisma.bet.updateMany({ where: { userId }, data: { status: 'PENDING' } });
    const results = await Promise.allSettled(quotes.map((q) => confirmBet(userId, q.id)));
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
  });
});

describe('duplicates and races', () => {
  it('returns one bet for simultaneous copies of a request', async () => {
    const key = randomUUID();
    const copies = await Promise.all(Array.from({ length: 8 }, () => place([[5, 100]], key)));
    expect(new Set(copies.map((c) => c.id)).size).toBe(1);
  });
  it('charges once however often confirm is repeated', async () => {
    const { id } = await place([[5, 100]]);
    await Promise.all(Array.from({ length: 8 }, () => confirmBet(userId, id)));
    expect(await balanceOf(userId)).toBe(9_900);
  });
  it('never overspends when bets race', async () => {
    const quotes = [];
    for (let i = 0; i < 5; i++) quotes.push(await place([[i, 3_000]]));
    await prisma.bet.updateMany({ where: { userId }, data: { status: 'PENDING' } });
    const results = await Promise.allSettled(quotes.map((q) => confirmBet(userId, q.id)));
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(3);
    expect(await balanceOf(userId)).toBe(1_000);
    expect(await ledgerMismatches()).toEqual([]);
  });
});

describe('cancelling', () => {
  it('refunds one number, then the rest', async () => {
    await bet([[1, 100], [2, 200]]);
    await bet([[2, 50]]);
    expect(await cancelBets(userId, { roundId, number: 2 })).toMatchObject({ refunded: 250, balance: 9_900 });
    expect(await cancelBets(userId, { roundId })).toMatchObject({ refunded: 100, balance: 10_000, bets: [] });
    expect(await ledgerMismatches()).toEqual([]);
  });
  it('refunds once when cancels race', async () => {
    await bet([[1, 100]]);
    await Promise.all(Array.from({ length: 6 }, () => cancelBets(userId, { roundId })));
    expect(await balanceOf(userId)).toBe(10_000);
  });
});

describe('settlement', () => {
  const settle = async (winner: number) => {
    await prisma.gameRound.update({ where: { id: roundId }, data: { status: 'RESULT_DECLARED' } });
    return transact((tx) => settleRound(tx, roundId, winner, Array(10).fill(9)));
  };

  it('scores each player independently and updates statistics', async () => {
    const other = (await player()).id;
    await seat(roomId, other);
    await bet([[7, 100], [1, 10]]);
    await bet([[3, 500]], other);
    const { outcomes } = await settle(7);
    expect(outcomes).toHaveLength(2);
    expect(outcomes.find((o) => o.userId === userId)).toMatchObject({ totalBet: 110, reward: 900 });
    expect(await prisma.playerStatistics.findUnique({ where: { userId } })).toMatchObject({ roundsPlayed: 1, wins: 1, losses: 0, currentStreak: 1, totalReward: 900n });
    expect(await prisma.playerStatistics.findUnique({ where: { userId: other } })).toMatchObject({ roundsPlayed: 1, wins: 0, losses: 1 });
    expect(await prisma.playerAchievement.count({ where: { userId } })).toBe(2);
  });
  it('is a no-op the second time', async () => {
    await bet([[7, 100]]);
    await settle(7);
    expect((await settle(7)).outcomes).toEqual([]);
  });
  it('ignores cancelled selections', async () => {
    await bet([[7, 100], [1, 10]]);
    await cancelBets(userId, { roundId, number: 7 });
    expect((await settle(7)).outcomes).toMatchObject([{ totalBet: 10, reward: 0 }]);
  });
  it('takes no new bet until a win is taken', async () => {
    const other = (await player()).id;
    await seat(roomId, other);
    await bet([[7, 100]]);
    await bet([[3, 100]], other);
    const waiting = await place([[1, 10]]); // quoted before the win, confirmed after it
    await settle(7);
    await prisma.gameRound.update({ where: { id: roundId }, data: { status: 'COMPLETED' } });
    roundId = (await openRound(roomId, 60_000, {}, 2)).id;
    await prisma.bet.update({ where: { id: waiting.id }, data: { roundId, status: 'PENDING' } });
    await expect(place([[1, 10]])).rejects.toMatchObject({ code: 'WIN_NOT_TAKEN' });
    await expect(confirmBet(userId, waiting.id)).rejects.toMatchObject({ code: 'WIN_NOT_TAKEN' });
    expect(await balanceOf(userId)).toBe(9_900);
    await bet([[1, 10]], other); // a loser may bet at once
    await collectRewards(userId);
    await bet([[1, 10]]);
    expect(await balanceOf(userId)).toBe(10_790);
  });
  it('credits a reward only on Take, and once when Takes race', async () => {
    await bet([[7, 100]]);
    await settle(7);
    expect(await balanceOf(userId)).toBe(9_900);
    await Promise.all(Array.from({ length: 6 }, () => collectRewards(userId)));
    expect(await balanceOf(userId)).toBe(10_800);
    expect(await prisma.walletTransaction.count({ where: { type: 'REWARD' } })).toBe(1);
    expect(await ledgerMismatches()).toEqual([]);
  });
});

describe('database guards', () => {
  it('refuses to alter a result, the ledger, a commitment or a negative balance', async () => {
    await prisma.gameResult.create({ data: { roundId, winningNumber: 4, finalAngle: 144 } });
    await expect(prisma.gameResult.update({ where: { roundId }, data: { winningNumber: 5 } })).rejects.toThrow();
    await expect(prisma.gameResult.delete({ where: { roundId } })).rejects.toThrow();
    await expect(prisma.gameResult.create({ data: { roundId, winningNumber: 5, finalAngle: 180 } })).rejects.toThrow();
    await expect(prisma.walletTransaction.deleteMany({})).rejects.toThrow();
    await expect(prisma.gameRound.update({ where: { id: roundId }, data: { commitment: 'x' } })).rejects.toThrow();
    await expect(prisma.wallet.update({ where: { userId }, data: { balance: -1 } })).rejects.toThrow();
  });
});
