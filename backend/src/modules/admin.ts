import { randomInt } from 'node:crypto';
import type { Prisma } from '@prisma/client';
import { Router, type Request } from 'express';
import type { Server } from 'socket.io';
import { z } from 'zod';
import { userChannel } from '../game/engine.js';
import { countInRoom, countOnline } from '../game/presence.js';
import { gameConfigSchema, roomConfigSchema, type GameConfig } from '../game/rules.js';
import { GAME_DEFAULTS_KEY, getGameDefaults, getStartingBalance, resolveRoomConfig, STARTING_BALANCE_KEY } from '../game/settings.js';
import { numberClosesAt, publicRound, startClosesAt, wasStarted } from '../game/state.js';
import { changeBalance } from '../game/wallet.js';
import { audit } from '../lib/audit.js';
import { isUniqueViolation, prisma, transact } from '../lib/db.js';
import { AppError, badRequest, conflict, notFound } from '../lib/errors.js';
import { pageSchema, paginate, sendPage, uuid } from '../lib/http.js';
import { redis } from '../lib/redis.js';
import { requireAuth, requirePermission } from './middleware.js';
import { transactionTypes } from './players.js';
import { accountEmail, createPlayer, hashPassword, newAccountId, newAccountPassword } from './auth.js';
import { revokeAllSessions } from './tokens.js';
import { setNewPin } from './transfers.js';

const ACCESS_CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const newAccessCode = () => Array.from({ length: 6 }, () => ACCESS_CODE_ALPHABET[randomInt(ACCESS_CODE_ALPHABET.length)]).join('');

const json = (v: unknown) => JSON.parse(JSON.stringify(v)) as Prisma.InputJsonValue;
const actor = (req: Request) => ({ category: 'ADMIN' as const, actorId: req.userId, ip: req.ip });

// A result or seed is never written here. An administrator can only choose the number and picture of a round that has not spun yet.
export function adminRouter(io: Server) {
  const r = Router();
  r.use(requireAuth);

  r.get('/dashboard', requirePermission('dashboard.read'), async (_req, res) => {
    const dayAgo = new Date(Date.now() - 86_400_000);
    const timed = async (fn: () => Promise<unknown>) => {
      const start = performance.now();
      try {
        await fn();
        return { ok: true, latencyMs: Math.round((performance.now() - start) * 10) / 10 };
      } catch {
        return { ok: false, latencyMs: null };
      }
    };
    const [users, activePlayers, online, activeRooms, completedRounds, coins, database, cache] = await Promise.all([
      prisma.user.count(),
      prisma.user.count({ where: { lastSeenAt: { gte: dayAgo } } }),
      countOnline(),
      prisma.gameRoom.count({ where: { status: 'OPEN' } }),
      prisma.gameRound.count({ where: { status: 'COMPLETED' } }),
      prisma.walletTransaction.groupBy({ by: ['type'], where: { type: { in: ['INITIAL_GRANT', 'ADMIN_GRANT', 'REWARD'] } }, _sum: { amount: true } }),
      timed(() => prisma.$queryRaw`SELECT 1`),
      timed(() => redis.ping()),
    ]);
    const sum = (t: string) => Number(coins.find((c) => c.type === t)?._sum.amount ?? 0);
    res.json({
      data: {
        totalUsers: users,
        activePlayers24h: activePlayers,
        onlineUsers: online,
        activeRooms,
        completedRounds,
        coinsDistributed: { total: sum('INITIAL_GRANT') + sum('ADMIN_GRANT') + sum('REWARD'), welcome: sum('INITIAL_GRANT'), grants: sum('ADMIN_GRANT'), rewards: sum('REWARD') },
        health: { database, redis: cache, uptimeSec: Math.round(process.uptime()), memoryMb: Math.round(process.memoryUsage().rss / 1048576) },
      },
    });
  });

  // ---- Players ----
  const userListSchema = pageSchema.extend({ search: z.string().trim().max(100).optional(), status: z.enum(['ACTIVE', 'SUSPENDED']).optional() });

  r.get('/users', requirePermission('users.read'), async (req, res) => {
    const q = userListSchema.parse(req.query);
    const contains = q.search ? { contains: q.search.replace(/[\\%_]/g, '\\$&'), mode: 'insensitive' as const } : undefined;
    const where: Prisma.UserWhereInput = {
      status: q.status,
      OR: contains && [{ username: contains }, { email: contains }, { profile: { displayName: contains } }],
    };
    const [rows, total] = await Promise.all([
      prisma.user.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        select: { id: true, email: true, username: true, status: true, createdAt: true, lastSeenAt: true, wallet: { select: { balance: true } }, admin: { select: { role: { select: { name: true } } } } },
        ...paginate(q),
      }),
      prisma.user.count({ where }),
    ]);
    sendPage(res, q, total, rows.map(({ wallet, admin, ...u }) => ({ ...u, balance: wallet?.balance ?? 0, adminRole: admin?.role.name ?? null })));
  });

  r.get('/users/:id', requirePermission('users.read'), async (req, res) => {
    const user = await prisma.user.findUnique({
      where: { id: uuid.parse(req.params.id) },
      omit: { passwordHash: true, pinHash: true },
      include: { profile: true, wallet: true, statistics: true, memberships: { where: { leftAt: null }, include: { room: { select: { id: true, name: true } } } } },
    });
    if (!user) throw notFound('Player');
    res.json({ data: user });
  });

  r.get('/users/:id/transactions', requirePermission('users.read'), async (req, res) => {
    const q = pageSchema.parse(req.query);
    const where = { wallet: { userId: uuid.parse(req.params.id) } };
    const [rows, total] = await Promise.all([
      prisma.walletTransaction.findMany({ where, orderBy: { createdAt: 'desc' }, ...paginate(q) }),
      prisma.walletTransaction.count({ where }),
    ]);
    sendPage(res, q, total, rows);
  });

  r.patch('/users/:id/status', requirePermission('users.write'), async (req, res) => {
    const id = uuid.parse(req.params.id);
    const body = z.object({ status: z.enum(['ACTIVE', 'SUSPENDED']), reason: z.string().trim().min(3, 'Give a reason.').max(300) }).parse(req.body);
    if (id === req.userId) throw badRequest('SELF_ACTION', 'You cannot change your own account status.');
    await transact(async (tx) => {
      const { count } = await tx.user.updateMany({ where: { id }, data: { status: body.status } });
      if (!count) throw notFound('Player');
      await audit({ ...actor(req), action: `user.${body.status === 'SUSPENDED' ? 'suspended' : 'reactivated'}`, targetType: 'user', targetId: id, details: { reason: body.reason } }, tx);
    });
    if (body.status === 'SUSPENDED') {
      await revokeAllSessions(id);
      io.in(userChannel(id)).disconnectSockets(true);
    }
    res.json({ data: { id, status: body.status } });
  });

  /** Replaces the PIN for sending points and returns it this once. */
  r.post('/users/:id/pin', requirePermission('users.write'), async (req, res) => {
    const id = uuid.parse(req.params.id);
    if (!(await prisma.user.findUnique({ where: { id }, select: { id: true } }))) throw notFound('Player');
    const pin = await setNewPin(id);
    await audit({ ...actor(req), action: 'user.pin_changed', targetType: 'user', targetId: id });
    res.status(201).json({ data: { pin } });
  });

  /** Makes an account and returns its password and PIN this once: only the hashes are stored. */
  r.post('/users', requirePermission('users.write'), async (req, res) => {
    const password = newAccountPassword();
    const passwordHash = await hashPassword(password);
    for (let attempt = 1; ; attempt++) {
      const account = newAccountId();
      try {
        const user = await createPlayer({ email: accountEmail(account), username: account, passwordHash });
        await audit({ ...actor(req), action: 'user.created', targetType: 'user', targetId: user.id, details: { account } });
        res.status(201).json({ data: { id: user.id, account, password, pin: await setNewPin(user.id) } });
        return;
      } catch (err) {
        const taken = isUniqueViolation(err) || (err instanceof AppError && err.code === 'ACCOUNT_EXISTS');
        if (!taken || attempt === 10) throw err;
      }
    }
  });

  // ---- Wallet ----
  r.post('/users/:id/coins', requirePermission('wallet.grant'), async (req, res) => {
    const id = uuid.parse(req.params.id);
    const body = z
      .object({
        amount: z.number().int().min(-1_000_000_000).max(1_000_000_000).refine((v) => v !== 0, 'Enter an amount.'),
        reason: z.string().trim().max(300).optional(),
        idempotencyKey: z.string().min(8).max(100),
      })
      .parse(req.body);
    const reference = `admin:${req.userId}:${body.idempotencyKey}`;
    try {
      const balance = await transact(async (tx) => {
        const after = await changeBalance(tx, { userId: id, amount: BigInt(body.amount), type: body.amount > 0 ? 'ADMIN_GRANT' : 'ADMIN_DEDUCTION', reference, note: body.reason });
        await tx.notification.create({
          data: {
            userId: id,
            type: 'WALLET',
            title: body.amount > 0 ? 'Coins added' : 'Coins removed',
            body: `${Math.abs(body.amount).toLocaleString('en')} virtual coins were ${body.amount > 0 ? 'added to' : 'removed from'} your wallet by an administrator.`,
          },
        });
        await audit({ ...actor(req), action: 'wallet.adjusted', targetType: 'user', targetId: id, details: { amount: body.amount, reason: body.reason, balanceAfter: Number(after), reference } }, tx);
        return Number(after);
      });
      io.to(userChannel(id)).emit('wallet:update', { balance, reason: 'ADMIN', amount: body.amount });
      res.json({ data: { balance } });
    } catch (err) {
      if (!isUniqueViolation(err)) throw err;
      const wallet = await prisma.wallet.findUniqueOrThrow({ where: { userId: id } });
      res.json({ data: { balance: wallet.balance, duplicate: true } });
    }
  });

  r.get('/transactions', requirePermission('users.read'), async (req, res) => {
    const q = pageSchema.extend({ type: z.enum(transactionTypes).optional() }).parse(req.query);
    const where = { type: q.type };
    const [rows, total] = await Promise.all([
      prisma.walletTransaction.findMany({ where, orderBy: { createdAt: 'desc' }, include: { wallet: { select: { user: { select: { id: true, username: true } } } } }, ...paginate(q) }),
      prisma.walletTransaction.count({ where }),
    ]);
    sendPage(res, q, total, rows.map(({ wallet, ...t }) => ({ ...t, user: wallet.user })));
  });

  // ---- Rooms ----
  const roomBody = z.object({
    name: z.string().trim().min(3).max(40),
    description: z.string().trim().max(200),
    category: z.enum(['BEGINNER', 'STANDARD', 'ADVANCED', 'PRIVATE']),
    status: z.enum(['OPEN', 'DISABLED', 'CLOSED']),
    capacity: z.number().int().min(1).max(5000),
    config: roomConfigSchema,
  });

  r.get('/rooms', requirePermission('dashboard.read'), async (_req, res) => {
    const rooms = await prisma.gameRoom.findMany({
      orderBy: { createdAt: 'asc' },
      include: { rounds: { orderBy: { roundNumber: 'desc' }, take: 1, include: { result: true } }, _count: { select: { members: { where: { leftAt: null } } } } },
    });
    res.json({
      data: await Promise.all(
        rooms.map(async ({ rounds, _count, ...room }) => ({ ...room, seatsTaken: _count.members, activePlayers: await countInRoom(room.id), round: rounds[0] ? publicRound(rounds[0]) : null })),
      ),
    });
  });

  r.post('/rooms', requirePermission('rooms.write'), async (req, res) => {
    const body = roomBody.extend({ description: roomBody.shape.description.default(''), status: roomBody.shape.status.default('OPEN'), config: roomConfigSchema.default({}) }).parse(req.body);
    try {
      const room = await transact(async (tx) => {
        const created = await tx.gameRoom.create({ data: { ...body, accessCode: body.category === 'PRIVATE' ? newAccessCode() : null } });
        await audit({ ...actor(req), action: 'room.created', targetType: 'room', targetId: created.id, details: json(body) }, tx);
        return created;
      });
      res.status(201).json({ data: room });
    } catch (err) {
      if (isUniqueViolation(err)) throw conflict('ROOM_NAME_TAKEN', 'A room with that name already exists.');
      throw err;
    }
  });

  r.patch('/rooms/:id', requirePermission('rooms.write'), async (req, res) => {
    const id = uuid.parse(req.params.id);
    const body = roomBody.partial().strict().parse(req.body);
    try {
      const room = await transact(async (tx) => {
        const before = await tx.gameRoom.findUnique({ where: { id } });
        if (!before) throw notFound('Room');
        const accessCode = body.category === undefined ? undefined : body.category === 'PRIVATE' ? (before.accessCode ?? newAccessCode()) : null;
        const after = await tx.gameRoom.update({ where: { id }, data: { ...body, accessCode } });
        await audit({ ...actor(req), action: 'room.updated', targetType: 'room', targetId: id, details: json(body) }, tx);
        return after;
      });
      res.json({ data: room });
    } catch (err) {
      if (isUniqueViolation(err)) throw conflict('ROOM_NAME_TAKEN', 'A room with that name already exists.');
      throw err;
    }
  });

  // ---- Number control ----
  r.get('/control', requirePermission('rounds.control'), async (_req, res) => {
    const rooms = await prisma.gameRoom.findMany({
      where: { status: 'OPEN' },
      orderBy: { createdAt: 'asc' },
      include: { rounds: { orderBy: { roundNumber: 'desc' }, take: 1, include: { result: true } } },
    });
    const ids = rooms.flatMap((x) => x.rounds.map((round) => round.id));
    const picks = await prisma.$queryRaw<{ roundId: string; number: number; players: number; coins: bigint }[]>`
      SELECT b.round_id AS "roundId", s.number, count(DISTINCT b.user_id)::int AS players, sum(s.amount)::bigint AS coins
      FROM bets b JOIN bet_selections s ON s.bet_id = b.id
      WHERE b.round_id = ANY(${ids}::uuid[]) AND b.status IN ('CONFIRMED', 'WON', 'LOST') AND s.cancelled_at IS NULL
      GROUP BY b.round_id, s.number`;
    const now = Date.now();
    res.json({
      data: await Promise.all(
        rooms.map(async ({ id, name, rounds: [round] }) => ({
          id,
          name,
          activePlayers: await countInRoom(id),
          round: round && {
            id: round.id,
            roundNumber: round.roundNumber,
            status: round.status,
            closesInMs: round.status === 'BETTING_OPEN' ? Math.max(0, round.bettingClosesAt!.getTime() - now) : null,
            canStart: startClosesAt(round, round.config as unknown as GameConfig, now) !== null,
            started: wasStarted(round),
            adminNumber: round.adminNumber,
            winningNumber: publicRound(round).result?.winningNumber ?? null,
            /** How long the number of the turning wheel can still be changed. */
            numberClosesInMs: round.status === 'SPINNING' ? Math.max(0, numberClosesAt(round) - now) : null,
            adminPicture: round.adminPicture,
            picture: publicRound(round).result?.picture ?? null,
            bonusChance: publicRound(round).bonusChance,
            multipliers: publicRound(round).multipliers,
            numbers: Array.from({ length: 10 }, (_, number) => {
              const p = picks.find((x) => x.roundId === round.id && x.number === number);
              return { number, players: p?.players ?? 0, coins: Number(p?.coins ?? 0) };
            }),
          },
        })),
      ),
    });
  });

  /** Starts the game: betting opens, or starts again with the bets kept, and the table's clock goes to 59. Rounds also start without this. */
  r.post('/control/:roundId/start', requirePermission('rounds.control'), async (req, res) => {
    const id = uuid.parse(req.params.roundId);
    const bettingClosesAt = await transact(async (tx) => {
      const round = await tx.gameRound.findUnique({ where: { id }, include: { room: true } });
      if (!round) throw notFound('Round');
      const waiting = round.status === 'WAITING';
      const config = waiting ? await resolveRoomConfig(round.room) : (round.config as unknown as GameConfig);
      const now = Date.now();
      const closesAt = round.room.status === 'OPEN' ? startClosesAt(round, config, now) : null;
      // Conditional on what was read, so two presses or the engine closing the betting cannot both win.
      const { count } = closesAt
        ? await tx.gameRound.updateMany({
            where: { id, status: round.status, bettingClosesAt: round.bettingClosesAt },
            data: { bettingClosesAt: closesAt, ...(waiting && { status: 'BETTING_OPEN' as const, config, bettingOpensAt: new Date(now) }) },
          })
        : { count: 0 };
      if (!count) throw conflict('CANNOT_START', 'The game can be started once per round, while betting is open.');
      await audit({ ...actor(req), action: 'round.started', targetType: 'round', targetId: id, details: { from: round.status } }, tx);
      return closesAt!;
    });
    res.json({ data: { id, bettingClosesAt: bettingClosesAt.getTime() } });
  });

  /** Chooses the number, the centre picture or both for this one round. Null gives it back to chance; what is left out stays as it is. */
  r.patch('/control/:roundId', requirePermission('rounds.control'), async (req, res) => {
    const id = uuid.parse(req.params.roundId);
    const { number, picture } = z
      .object({ number: z.number().int().min(0).max(9).nullable().optional(), picture: z.number().int().min(1).max(4).nullable().optional() })
      .strict()
      .refine((b) => b.number !== undefined || b.picture !== undefined, 'Choose a number or a picture.')
      .parse(req.body);
    await transact(async (tx) => {
      // Conditional on the status, like every round change, so a choice can never land too late.
      const data = { adminNumber: number, adminPicture: picture };
      let { count } = await tx.gameRound.updateMany({ where: { id, status: { in: ['WAITING', 'BETTING_OPEN', 'BETTING_LOCKED'] } }, data });
      if (!count && picture === undefined) {
        // The number alone can also be changed while the wheel turns at full speed.
        const round = await tx.gameRound.findUnique({ where: { id } });
        if (round && Date.now() < numberClosesAt(round)) ({ count } = await tx.gameRound.updateMany({ where: { id, status: 'SPINNING' }, data }));
      }
      if (!count) throw conflict('ROUND_STARTED', picture === undefined ? 'The wheel is already slowing down. Choose for the next round.' : 'The wheel is already spinning. Choose the picture for the next round.');
      await audit({ ...actor(req), action: number === undefined ? 'round.picture_chosen' : 'round.number_chosen', targetType: 'round', targetId: id, details: { number, picture } }, tx);
    });
    res.json({ data: { id, adminNumber: number, adminPicture: picture } });
  });

  // ---- Rounds (read only) ----
  r.get('/games', requirePermission('dashboard.read'), async (req, res) => {
    const q = pageSchema.extend({ roomId: uuid.optional() }).parse(req.query);
    const where = { roomId: q.roomId, status: { not: 'WAITING' as const } };
    const [rows, total] = await Promise.all([
      prisma.gameRound.findMany({ where, orderBy: { createdAt: 'desc' }, include: { result: true, room: { select: { name: true } } }, ...paginate(q) }),
      prisma.gameRound.count({ where }),
    ]);
    const totals = await prisma.bet.groupBy({
      by: ['roundId'],
      where: { roundId: { in: rows.map((x) => x.id) }, status: { in: ['CONFIRMED', 'WON', 'LOST'] } },
      _sum: { totalAmount: true, rewardAmount: true },
      _count: true,
    });
    const byRound = new Map(totals.map((t) => [t.roundId, t]));
    sendPage(res, q, total, rows.map((round) => {
      const t = byRound.get(round.id);
      return { ...publicRound(round), roomName: round.room.name, createdAt: round.createdAt, bets: t?._count ?? 0, totalBet: t?._sum.totalAmount ?? 0, totalReward: t?._sum.rewardAmount ?? 0 };
    }));
  });

  // ---- Settings ----
  r.get('/settings', requirePermission('dashboard.read'), async (_req, res) => {
    res.json({ data: { game: await getGameDefaults(), startingBalance: await getStartingBalance() } });
  });

  r.patch('/settings', requirePermission('settings.write'), async (req, res) => {
    const body = z.object({ game: gameConfigSchema.optional(), startingBalance: z.number().int().min(0).max(1_000_000_000).optional() }).strict().parse(req.body);
    await transact(async (tx) => {
      const save = async (key: string, value: Prisma.InputJsonValue) => {
        const before = await tx.systemSetting.findUnique({ where: { key } });
        await tx.systemSetting.upsert({ where: { key }, create: { key, value, updatedBy: req.userId }, update: { value, updatedBy: req.userId } });
        await audit({ ...actor(req), action: 'settings.updated', targetType: 'setting', targetId: key, details: json({ before: before?.value ?? null, after: value }) }, tx);
      };
      if (body.game) await save(GAME_DEFAULTS_KEY, body.game);
      if (body.startingBalance !== undefined) await save(STARTING_BALANCE_KEY, body.startingBalance);
    });
    res.json({ data: { game: await getGameDefaults(), startingBalance: await getStartingBalance() } });
  });

  // ---- Reports ----
  const buckets = { daily: ['day', 14], weekly: ['week', 12], monthly: ['month', 12] } as const;

  r.get('/reports', requirePermission('reports.read'), async (req, res) => {
    const { period } = z.object({ period: z.enum(['daily', 'weekly', 'monthly']).default('daily') }).parse(req.query);
    const [unit, count] = buckets[period];
    const step = `1 ${unit}`;
    const data = await prisma.$queryRaw`
      WITH p AS (
        SELECT g AS start, g + ${step}::interval AS stop
        FROM generate_series(date_trunc(${unit}, now()) - ${count - 1} * ${step}::interval, date_trunc(${unit}, now()), ${step}::interval) g
      )
      SELECT to_char(p.start, 'YYYY-MM-DD') AS period,
        (SELECT count(*)::int FROM users u WHERE u.created_at >= p.start AND u.created_at < p.stop) AS "newUsers",
        (SELECT count(*)::int FROM game_rounds r WHERE r.completed_at >= p.start AND r.completed_at < p.stop) AS rounds,
        h.players, h."totalBet", h."totalReward"
      FROM p CROSS JOIN LATERAL (
        SELECT count(DISTINCT user_id)::int AS players, coalesce(sum(total_bet), 0)::bigint AS "totalBet", coalesce(sum(reward), 0)::bigint AS "totalReward"
        FROM game_history WHERE created_at >= p.start AND created_at < p.stop
      ) h ORDER BY p.start`;
    res.json({ data });
  });

  r.get('/reports/players', requirePermission('reports.read'), async (req, res) => {
    const q = pageSchema.parse(req.query);
    const where = { roundsPlayed: { gt: 0 } };
    const [rows, total] = await Promise.all([
      prisma.playerStatistics.findMany({ where, orderBy: [{ roundsPlayed: 'desc' }, { userId: 'asc' }], include: { user: { select: { username: true, lastSeenAt: true } } }, ...paginate(q) }),
      prisma.playerStatistics.count({ where }),
    ]);
    sendPage(res, q, total, rows.map(({ user, ...s }) => ({ ...s, ...user })));
  });

  r.get('/reports/logs', requirePermission('reports.read'), async (req, res) => {
    const q = pageSchema.extend({ category: z.enum(['ADMIN', 'SECURITY', 'SYSTEM']).optional() }).parse(req.query);
    const where = { category: q.category };
    const [rows, total] = await Promise.all([
      prisma.auditLog.findMany({ where, orderBy: { createdAt: 'desc' }, ...paginate(q) }),
      prisma.auditLog.count({ where }),
    ]);
    const actors = await prisma.user.findMany({ where: { id: { in: rows.flatMap((x) => (x.actorId ? [x.actorId] : [])) } }, select: { id: true, username: true } });
    const names = new Map(actors.map((a) => [a.id, a.username]));
    sendPage(res, q, total, rows.map((x) => ({ ...x, actor: x.actorId ? (names.get(x.actorId) ?? null) : null })));
  });

  return r;
}

