import type { GameResult, GameRound } from '@prisma/client';
import { prisma } from '../lib/db.js';
import { notFound } from '../lib/errors.js';
import { roundBets } from './bets.js';
import { decryptSeed, derivePicture, deriveResult } from './fairness.js';
import { bonusChance, finalAngleFor, numberLimit, WHEEL_ORDER, type GameConfig } from './rules.js';

const ms = (d: Date | null) => d?.getTime() ?? null;

export type RoundWithResult = GameRound & { result: GameResult | null };

/** Where the wheel stops as things stand: the administrator's choice, or else the seed's. It is stored, for good, when the wheel stops. */
export function comingResult(round: GameRound) {
  const seed = decryptSeed(round.encryptedSeed, round.id);
  const winningNumber = round.adminNumber ?? deriveResult(seed, round.id);
  return {
    winningNumber,
    finalAngle: finalAngleFor(winningNumber),
    chosenByAdmin: round.adminNumber !== null,
    picture: round.adminPicture ?? derivePicture(seed, round.id, bonusChance(round.config as unknown as GameConfig)),
    pictureByAdmin: round.adminPicture !== null,
  };
}

/** An administrator may change the number of a turning wheel until this moment, in ms. Then it starts to slow down, and there is no time left to reach another number without a jerk. */
export const numberClosesAt = (round: GameRound) => (round.spinEndsAt?.getTime() ?? 0) - (round.config as unknown as GameConfig).spinMs / 2;

/** Everything about a round that any player may see at this moment. */
export function publicRound(round: RoundWithResult) {
  const cfg = round.config as unknown as GameConfig;
  const result = round.result ?? (round.status === 'SPINNING' ? comingResult(round) : null);
  return {
    id: round.id,
    roomId: round.roomId,
    roundNumber: round.roundNumber,
    status: round.status,
    commitment: round.commitment,
    chips: cfg.chips,
    multipliers: cfg.multipliers,
    maxBetPerRound: cfg.maxBetPerRound,
    maxBetPerNumber: numberLimit(cfg),
    minPlayers: cfg.minPlayers,
    bonusChance: bonusChance(cfg),
    /** Lengths of the phases, so the table can count down to the next spin at any moment. */
    timings: { bettingMs: cfg.bettingMs, lockMs: cfg.lockMs, spinMs: cfg.spinMs, resultMs: cfg.resultMs },
    bettingOpensAt: ms(round.bettingOpensAt),
    bettingClosesAt: ms(round.bettingClosesAt),
    spinStartsAt: ms(round.spinStartsAt),
    spinEndsAt: ms(round.spinEndsAt),
    completesAt: ms(round.completesAt),
    // Nothing is told before betting has closed and the wheel turns.
    result: result && { winningNumber: result.winningNumber, finalAngle: result.finalAngle, chosenByAdmin: result.chosenByAdmin, picture: result.picture, pictureByAdmin: result.pictureByAdmin },
    revealedSeed: round.result?.revealedSeed ?? null,
  };
}

export type PublicRound = ReturnType<typeof publicRound>;

export async function recentResults(roomId: string, take = 10) {
  const rows = await prisma.gameRound.findMany({
    where: { roomId, status: { in: ['RESULT_DECLARED', 'COMPLETED'] } },
    orderBy: { roundNumber: 'desc' },
    take,
    select: { id: true, roundNumber: true, result: { select: { winningNumber: true, picture: true } } },
  });
  return rows.map((r) => ({ roundId: r.id, roundNumber: r.roundNumber, winningNumber: r.result!.winningNumber, picture: r.result!.picture }));
}

export const latestRound = (roomId: string) =>
  prisma.gameRound.findFirst({ where: { roomId }, orderBy: { roundNumber: 'desc' }, include: { result: true } });

/** Full private snapshot for one player: used on join and to recover after a reconnect. */
export async function playerState(roomId: string, userId: string) {
  const [room, round, recent, wallet, pending] = await Promise.all([
    prisma.gameRoom.findUnique({ where: { id: roomId } }),
    latestRound(roomId),
    recentResults(roomId),
    prisma.wallet.findUniqueOrThrow({ where: { userId } }),
    // Every reward not taken yet, newest first, whichever room it was won in.
    prisma.gameHistory.findMany({
      where: { userId, reward: { gt: 0 }, collectedAt: null },
      orderBy: { createdAt: 'desc' },
      select: { roundId: true, reward: true },
    }),
  ]);
  if (!room) throw notFound('Room');
  return {
    serverTime: Date.now(),
    room: { id: room.id, name: room.name, category: room.category, status: room.status, capacity: room.capacity },
    round: round && publicRound(round),
    recentResults: recent,
    wheelOrder: WHEEL_ORDER,
    balance: Number(wallet.balance),
    pendingReward: pending[0] ? { roundId: pending[0].roundId, amount: pending.reduce((sum, p) => sum + Number(p.reward), 0) } : null,
    myBets: round ? await roundBets(prisma, userId, round) : [],
  };
}
