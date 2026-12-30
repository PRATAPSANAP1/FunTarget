import { randomUUID } from 'node:crypto';
import { Prisma } from '@prisma/client';
import type { Tx } from '../lib/db.js';
import { scoreSelections, type Selection } from './rules.js';

export interface PlayerOutcome {
  userId: string;
  totalBet: number;
  reward: number;
}

export interface UnlockedAchievement {
  userId: string;
  name: string;
  description: string;
}

/**
 * Scores every CONFIRMED bet of a round and writes bets, history, statistics and achievements.
 * Runs in the transaction that declares the result, so a round is declared exactly when it is
 * settled. Rewards are not credited here: see collectReward and creditOutstandingRewards.
 */
export async function settleRound(tx: Tx, roundId: string, winningNumber: number, multipliers: number[]) {
  const bets = await tx.bet.findMany({
    where: { roundId, status: 'CONFIRMED' },
    include: { selections: { where: { cancelledAt: null } } },
  });
  if (bets.length === 0) return { outcomes: [] as PlayerOutcome[], achievements: [] as UnlockedAchievement[] };

  const players = new Map<string, { totalBet: bigint; reward: bigint }>();
  const betRewards = bets.map((bet) => {
    const reward = scoreSelections(bet.selections as Selection[], winningNumber, multipliers);
    const p = players.get(bet.userId) ?? { totalBet: 0n, reward: 0n };
    p.totalBet += bet.totalAmount;
    p.reward += reward;
    players.set(bet.userId, p);
    return { id: bet.id, reward };
  });

  // Set-based writes keep this at a handful of statements however many players there are.
  await tx.$executeRaw`
    UPDATE bets b SET reward_amount = v.reward, updated_at = now(),
      status = (CASE WHEN v.reward > 0 THEN 'WON' ELSE 'LOST' END)::"BetStatus"
    FROM (VALUES ${Prisma.join(betRewards.map((b) => Prisma.sql`(${b.id}::uuid, ${b.reward}::bigint)`))}) AS v(id, reward)
    WHERE b.id = v.id`;

  const entries = [...players.entries()].sort(([a], [b]) => (a < b ? -1 : 1));
  await tx.gameHistory.createMany({
    data: entries.map(([userId, p]) => ({ id: randomUUID(), roundId, userId, winningNumber, totalBet: p.totalBet, reward: p.reward })),
  });

  await tx.$executeRaw`
    UPDATE player_statistics s SET
      rounds_played = rounds_played + 1,
      wins = wins + (h.reward > 0)::int,
      losses = losses + (h.reward = 0)::int,
      total_bet = s.total_bet + h.total_bet,
      total_reward = s.total_reward + h.reward,
      biggest_reward = GREATEST(biggest_reward, h.reward),
      current_streak = CASE WHEN h.reward > 0 THEN current_streak + 1 ELSE 0 END,
      best_streak = GREATEST(best_streak, CASE WHEN h.reward > 0 THEN current_streak + 1 ELSE 0 END),
      updated_at = now()
    FROM game_history h WHERE h.round_id = ${roundId}::uuid AND h.user_id = s.user_id`;

  const achievements = await tx.$queryRaw<UnlockedAchievement[]>`
    WITH unlocked AS (
      INSERT INTO player_achievements (user_id, achievement_code)
      SELECT s.user_id, a.code
      FROM game_history h
      JOIN player_statistics s ON s.user_id = h.user_id
      JOIN achievements a ON a.threshold <= CASE a.metric
        WHEN 'roundsPlayed' THEN s.rounds_played
        WHEN 'wins' THEN s.wins
        WHEN 'bestStreak' THEN s.best_streak
        WHEN 'biggestReward' THEN s.biggest_reward
        WHEN 'totalReward' THEN s.total_reward
        ELSE -1 END
      WHERE h.round_id = ${roundId}::uuid
      ON CONFLICT DO NOTHING
      RETURNING user_id, achievement_code
    )
    SELECT u.user_id AS "userId", a.name, a.description FROM unlocked u JOIN achievements a ON a.code = u.achievement_code`;
  if (achievements.length) {
    await tx.notification.createMany({
      data: achievements.map((a) => ({ userId: a.userId, type: 'ACHIEVEMENT', title: `Achievement unlocked: ${a.name}`, body: a.description })),
    });
  }

  return {
    outcomes: entries.map(([userId, p]) => ({ userId, totalBet: Number(p.totalBet), reward: Number(p.reward) })),
    achievements,
  };
}

/** Credits every reward of the round that its player has not already taken. */
export async function creditOutstandingRewards(tx: Tx, roundId: string) {
  // One statement: the claim, the credit and the ledger row succeed or fail together.
  return tx.$queryRaw<{ userId: string; balance: bigint; amount: bigint }[]>`
    WITH claimed AS (
      UPDATE game_history SET collected_at = now()
      WHERE round_id = ${roundId}::uuid AND reward > 0 AND collected_at IS NULL
      RETURNING user_id, reward
    ), credited AS (
      UPDATE wallets w SET balance = w.balance + c.reward, updated_at = now()
      FROM claimed c WHERE w.user_id = c.user_id
      RETURNING w.id, w.user_id, w.balance, c.reward
    ), ledger AS (
      INSERT INTO wallet_transactions (id, wallet_id, type, amount, balance_after, reference, round_id)
      SELECT gen_random_uuid(), id, 'REWARD', reward, balance, 'reward:' || ${roundId} || ':' || user_id, ${roundId}::uuid
      FROM credited
    )
    SELECT user_id AS "userId", balance, reward AS amount FROM credited`;
}
