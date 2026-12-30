import { Router } from 'express';
import { z } from 'zod';
import { currentRoomId } from '../game/rooms.js';
import { audit } from '../lib/audit.js';
import { prisma } from '../lib/db.js';
import { badRequest } from '../lib/errors.js';
import { limiter, pageSchema, paginate, sendPage, uuid } from '../lib/http.js';
import { cached } from '../lib/redis.js';
import { hashPassword, passwordSchema, verifyPassword } from './auth.js';
import { requireAuth } from './middleware.js';
import { revokeAllSessions } from './tokens.js';

export const AVATARS = ['crown', 'gem', 'flame', 'star', 'rocket', 'zap', 'ghost', 'trophy'] as const;

async function me(userId: string) {
  const u = await prisma.user.findUniqueOrThrow({
    where: { id: userId },
    include: { profile: true, wallet: true, statistics: true, admin: { include: { role: true } } },
  });
  return {
    id: u.id,
    email: u.email,
    username: u.username,
    displayName: u.profile!.displayName,
    avatar: u.profile!.avatar,
    bio: u.profile!.bio,
    createdAt: u.createdAt,
    balance: u.wallet!.balance,
    statistics: u.statistics,
    admin: u.admin && { role: u.admin.role.name, permissions: u.admin.role.permissions },
    currentRoomId: await currentRoomId(userId),
  };
}

export const usersRouter = Router();
usersRouter.use(requireAuth);

usersRouter.get('/me', async (req, res) => {
  res.json({ data: await me(req.userId) });
});

usersRouter.patch('/me', async (req, res) => {
  const body = z
    .object({ displayName: z.string().trim().min(2).max(24), avatar: z.enum(AVATARS), bio: z.string().trim().max(160) })
    .partial()
    .strict()
    .parse(req.body);
  await prisma.playerProfile.update({ where: { userId: req.userId }, data: body });
  res.json({ data: await me(req.userId) });
});

usersRouter.post('/me/password', limiter('password', 10, 15 * 60), async (req, res) => {
  const body = z.object({ currentPassword: z.string().max(128), newPassword: passwordSchema }).parse(req.body);
  const user = await prisma.user.findUniqueOrThrow({ where: { id: req.userId } });
  if (!(await verifyPassword(user.passwordHash, body.currentPassword))) throw badRequest('WRONG_PASSWORD', 'Your current password is not right.');
  await prisma.user.update({ where: { id: user.id }, data: { passwordHash: await hashPassword(body.newPassword) } });
  await revokeAllSessions(user.id);
  await audit({ category: 'SECURITY', action: 'auth.password_changed', actorId: user.id, ip: req.ip });
  res.json({ data: { ok: true } });
});

usersRouter.get('/me/achievements', async (req, res) => {
  const rows = await prisma.achievement.findMany({ include: { players: { where: { userId: req.userId } } }, orderBy: [{ metric: 'asc' }, { threshold: 'asc' }] });
  res.json({ data: rows.map(({ players, ...a }) => ({ ...a, unlockedAt: players[0]?.unlockedAt ?? null })) });
});

usersRouter.get('/me/notifications', async (req, res) => {
  const q = pageSchema.parse(req.query);
  const where = { userId: req.userId };
  const [rows, total] = await Promise.all([
    prisma.notification.findMany({ where, orderBy: { createdAt: 'desc' }, ...paginate(q) }),
    prisma.notification.count({ where }),
  ]);
  sendPage(res, q, total, rows);
});

usersRouter.post('/me/notifications/read', async (req, res) => {
  const { count } = await prisma.notification.updateMany({ where: { userId: req.userId, readAt: null }, data: { readAt: new Date() } });
  res.json({ data: { updated: count } });
});

/** Coins staked and returned per day, for the dashboard chart. Days without play are included as zero. */
usersRouter.get('/me/activity', async (req, res) => {
  const { days } = z.object({ days: z.coerce.number().int().min(7).max(90).default(14) }).parse(req.query);
  const rows = await prisma.$queryRaw`
    SELECT to_char(d, 'YYYY-MM-DD') AS day, count(h.id)::int AS rounds,
      count(h.id) FILTER (WHERE h.reward > 0)::int AS wins,
      coalesce(sum(h.total_bet), 0)::bigint AS "totalBet", coalesce(sum(h.reward), 0)::bigint AS "totalReward"
    FROM generate_series(date_trunc('day', now()) - ${days - 1} * interval '1 day', date_trunc('day', now()), interval '1 day') d
    LEFT JOIN game_history h ON h.user_id = ${req.userId}::uuid AND h.created_at >= d AND h.created_at < d + interval '1 day'
    GROUP BY d ORDER BY d`;
  res.json({ data: rows });
});

export const walletRouter = Router();
walletRouter.use(requireAuth);

walletRouter.get('/', async (req, res) => {
  const wallet = await prisma.wallet.findUniqueOrThrow({ where: { userId: req.userId } });
  res.json({ data: { balance: wallet.balance, updatedAt: wallet.updatedAt } });
});

export const transactionTypes = ['INITIAL_GRANT', 'BET', 'BET_REFUND', 'REWARD', 'ADMIN_GRANT', 'ADMIN_DEDUCTION', 'TRANSFER_OUT', 'TRANSFER_IN', 'TRANSFER_REFUND'] as const;

walletRouter.get('/transactions', async (req, res) => {
  const q = pageSchema.extend({ type: z.enum(transactionTypes).optional(), roundId: uuid.optional() }).parse(req.query);
  const where = { wallet: { userId: req.userId }, type: q.type, roundId: q.roundId };
  const [rows, total] = await Promise.all([
    prisma.walletTransaction.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      include: { round: { select: { roundNumber: true, room: { select: { name: true } } } } },
      ...paginate(q),
    }),
    prisma.walletTransaction.count({ where }),
  ]);
  sendPage(res, q, total, rows.map(({ round, walletId: _w, ...t }) => ({ ...t, roundNumber: round?.roundNumber ?? null, roomName: round?.room.name ?? null })));
});

export const leaderboardRouter = Router();
leaderboardRouter.get('/', async (req, res) => {
  const q = z
    .object({
      period: z.enum(['daily', 'weekly', 'monthly', 'all']).default('all'),
      limit: z.coerce.number().int().min(1).max(100).default(20),
    })
    .parse(req.query);
  const days = { daily: 1, weekly: 7, monthly: 30, all: null }[q.period];
  const data = await cached(`leaderboard:${q.period}:${q.limit}`, 15, () =>
    days === null
      ? prisma.$queryRaw`
          SELECT p.user_id AS "userId", p.display_name AS "displayName", p.avatar, s.rounds_played AS rounds, s.wins, s.total_reward AS "totalReward"
          FROM player_statistics s JOIN player_profiles p ON p.user_id = s.user_id JOIN users u ON u.id = s.user_id
          WHERE s.rounds_played > 0 AND u.status = 'ACTIVE'
          ORDER BY s.total_reward DESC, s.wins DESC, p.user_id LIMIT ${q.limit}`
      : prisma.$queryRaw`
          SELECT p.user_id AS "userId", p.display_name AS "displayName", p.avatar, count(*)::int AS rounds,
            count(*) FILTER (WHERE h.reward > 0)::int AS wins, sum(h.reward)::bigint AS "totalReward"
          FROM game_history h JOIN player_profiles p ON p.user_id = h.user_id JOIN users u ON u.id = h.user_id
          WHERE h.created_at > now() - ${days} * interval '1 day' AND u.status = 'ACTIVE'
          GROUP BY p.user_id ORDER BY 6 DESC, 5 DESC, 1 LIMIT ${q.limit}`,
  );
  res.json({ data });
});
