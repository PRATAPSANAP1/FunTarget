import { Router } from 'express';
import { z } from 'zod';
import { cancelBets, collectReward, confirmBet, placeBet } from '../game/bets.js';
import { currentRoomId, getRoom, joinRoom, leaveRoom, listRooms } from '../game/rooms.js';
import { playerState, publicRound } from '../game/state.js';
import { prisma } from '../lib/db.js';
import { notFound } from '../lib/errors.js';
import { limiter, pageSchema, paginate, sendPage, uuid } from '../lib/http.js';
import { cached } from '../lib/redis.js';
import { requireAuth } from './middleware.js';

export const joinSchema = z.object({ roomId: uuid, accessCode: z.string().max(20).optional() });
export const placeSchema = z.object({
  roundId: uuid,
  selections: z
    .array(z.object({ number: z.number().int().min(0).max(9), amount: z.number().int().positive().max(1_000_000_000) }))
    .min(1, 'Choose at least one number.')
    .max(10),
  idempotencyKey: z.string().min(8).max(100),
});
export const cancelSchema = z.object({ roundId: uuid, betId: uuid.optional(), number: z.number().int().min(0).max(9).optional() });

export const roomsRouter = Router();

roomsRouter.get('/', async (_req, res) => {
  res.json({ data: await listRooms() });
});
roomsRouter.get('/:roomId', async (req, res) => {
  res.json({ data: await getRoom(uuid.parse(req.params.roomId)) });
});
roomsRouter.post('/:roomId/join', requireAuth, limiter('join', 60, 60), async (req, res) => {
  const { roomId, accessCode } = joinSchema.parse({ ...req.body, roomId: req.params.roomId });
  await joinRoom(req.userId, roomId, accessCode);
  res.json({ data: await playerState(roomId, req.userId) });
});
roomsRouter.post('/:roomId/leave', requireAuth, async (req, res) => {
  await leaveRoom(req.userId, uuid.parse(req.params.roomId));
  res.json({ data: { ok: true } });
});

export const gameRouter = Router();

gameRouter.get('/current', requireAuth, async (req, res) => {
  const roomId = await currentRoomId(req.userId);
  res.json({ data: roomId ? await playerState(roomId, req.userId) : null });
});

gameRouter.get('/history', requireAuth, async (req, res) => {
  const q = pageSchema.extend({ outcome: z.enum(['won', 'lost']).optional(), roomId: uuid.optional() }).parse(req.query);
  const where = {
    userId: req.userId,
    reward: q.outcome === 'won' ? { gt: 0 } : q.outcome === 'lost' ? 0 : undefined,
    round: q.roomId ? { roomId: q.roomId } : undefined,
  };
  const [rows, total] = await Promise.all([
    prisma.gameHistory.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      include: { round: { select: { roundNumber: true, room: { select: { name: true } } } } },
      ...paginate(q),
    }),
    prisma.gameHistory.count({ where }),
  ]);
  sendPage(res, q, total, rows.map(({ round, userId: _u, ...h }) => ({ ...h, roundNumber: round.roundNumber, roomName: round.room.name })));
});

/** Latest declared results across all public rooms, for the home page. */
gameRouter.get('/results', async (_req, res) => {
  const data = await cached('results', 3, () =>
    prisma.gameRound
      .findMany({
        where: { status: { in: ['RESULT_DECLARED', 'COMPLETED'] }, room: { category: { not: 'PRIVATE' }, status: { not: 'CLOSED' } } },
        orderBy: { spinEndsAt: 'desc' },
        take: 12,
        include: { result: true, room: { select: { name: true } } },
      })
      .then((rows) => rows.map((r) => ({ roundId: r.id, roundNumber: r.roundNumber, roomName: r.room.name, winningNumber: r.result!.winningNumber, at: r.spinEndsAt }))),
  );
  res.json({ data });
});

/** Public so anyone can verify a finished round against its commitment. */
gameRouter.get('/rounds/:roundId', async (req, res) => {
  const round = await prisma.gameRound.findUnique({
    where: { id: uuid.parse(req.params.roundId) },
    include: { result: true, room: { select: { name: true } } },
  });
  if (!round) throw notFound('Round');
  res.json({ data: { ...publicRound(round), roomName: round.room.name } });
});
gameRouter.post('/rounds/:roundId/collect', requireAuth, async (req, res) => {
  res.json({ data: await collectReward(req.userId, uuid.parse(req.params.roundId)) });
});

export const betsRouter = Router();
betsRouter.use(requireAuth);
const betLimit = limiter('bets', 120, 60);

/** Places and confirms in one call. Repeating it with the same idempotencyKey never charges twice. */
betsRouter.post('/', betLimit, async (req, res) => {
  const quote = await placeBet({ userId: req.userId, ...placeSchema.parse(req.body) });
  res.status(201).json({ data: await confirmBet(req.userId, quote.id) });
});

betsRouter.delete('/:betId', betLimit, async (req, res) => {
  const betId = uuid.parse(req.params.betId);
  const { number } = z.object({ number: z.coerce.number().int().min(0).max(9).optional() }).parse(req.query);
  const bet = await prisma.bet.findUnique({ where: { id: betId } });
  if (!bet || bet.userId !== req.userId) throw notFound('Bet');
  res.json({ data: await cancelBets(req.userId, { roundId: bet.roundId, betId, number }) });
});

betsRouter.get('/my-bets', async (req, res) => {
  const q = pageSchema.extend({ roundId: uuid.optional(), status: z.enum(['PENDING', 'CONFIRMED', 'CANCELLED', 'WON', 'LOST']).optional() }).parse(req.query);
  const where = { userId: req.userId, roundId: q.roundId, status: q.status };
  const [rows, total] = await Promise.all([
    prisma.bet.findMany({ where, orderBy: { createdAt: 'desc' }, include: { selections: true }, omit: { idempotencyKey: true }, ...paginate(q) }),
    prisma.bet.count({ where }),
  ]);
  sendPage(res, q, total, rows);
});
