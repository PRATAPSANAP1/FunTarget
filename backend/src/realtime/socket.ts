import type { Server as HttpServer } from 'node:http';
import { createAdapter } from '@socket.io/redis-adapter';
import { Server, type Socket } from 'socket.io';
import { z } from 'zod';
import { config } from '../config.js';
import { cancelBets, collectRewards, confirmBet, placeBet } from '../game/bets.js';
import { playerList, roomChannel, userChannel } from '../game/engine.js';
import { goOffline, touch } from '../game/presence.js';
import { assertMember, joinRoom, leaveRoom } from '../game/rooms.js';
import { playerState } from '../game/state.js';
import { prisma } from '../lib/db.js';
import { AppError, unauthorized } from '../lib/errors.js';
import { toErrorBody, uuid } from '../lib/http.js';
import { logger } from '../lib/logger.js';
import { fromProxy } from '../lib/proxy.js';
import { redis, redisSub } from '../lib/redis.js';
import { activeUserFromToken } from '../modules/middleware.js';
import { cancelSchema, joinSchema, placeSchema } from '../modules/play.js';

type Ack = (reply: { ok: true; data: unknown } | { ok: false; error: { code: string; message: string } }) => void;

interface SocketData {
  userId: string;
  roomId?: string;
  expiry?: NodeJS.Timeout;
}
type AppSocket = Socket<Record<string, never>, Record<string, never>, Record<string, never>, SocketData>;

/** Fixed-window counter shared by all instances. */
async function allow(userId: string, event: string, limit: number, windowSec: number) {
  const key = `rl:ws:${event}:${userId}:${Math.floor(Date.now() / (windowSec * 1000))}`;
  const [[, count]] = (await redis.multi().incr(key).expire(key, windowSec).exec()) as [[null, number], unknown];
  if (count > limit * config.RATE_LIMIT_SCALE) throw new AppError(429, 'RATE_LIMITED', 'Too many requests. Please slow down.');
}

export function createSocketServer(http: HttpServer) {
  const io = new Server(http, {
    path: '/socket.io',
    cors: { origin: config.CORS_ORIGINS, credentials: true },
    allowRequest: (req, done) => done(null, fromProxy(req)),
    adapter: createAdapter(redis, redisSub),
    maxHttpBufferSize: 16 * 1024,
    pingInterval: 15_000,
    pingTimeout: 10_000,
  });

  const authenticate = async (socket: AppSocket, token: unknown) => {
    if (typeof token !== 'string') throw unauthorized();
    const { userId, expiresAt } = await activeUserFromToken(token);
    if (socket.data.userId && socket.data.userId !== userId) throw unauthorized();
    socket.data.userId = userId;
    // A socket never outlives its access token; clients send auth:refresh before then.
    clearTimeout(socket.data.expiry);
    socket.data.expiry = setTimeout(() => socket.disconnect(true), Math.min(expiresAt - Date.now(), 2 ** 31 - 1));
  };

  io.use((socket, next) => {
    authenticate(socket as unknown as AppSocket, socket.handshake.auth.token).then(
      () => next(),
      (err) => next(Object.assign(new Error('unauthorized'), { data: toErrorBody(err).body })),
    );
  });

  io.on('connection', (raw) => {
    const socket = raw as unknown as AppSocket;
    const { userId } = socket.data;
    void socket.join(userChannel(userId));
    void touch(userId).catch(() => {});
    void prisma.user.update({ where: { id: userId }, data: { lastSeenAt: new Date() } }).catch(() => {});

    /** Registers a validated, rate-limited handler that always answers through the ack callback. */
    const on = <S extends z.ZodType>(event: string, schema: S, limit: [count: number, windowSec: number], handler: (body: z.infer<S>) => Promise<unknown>) => {
      raw.on(event, async (...args: unknown[]) => {
        const last = args.at(-1);
        const ack: Ack = typeof last === 'function' ? (last as Ack) : () => {};
        try {
          await allow(userId, event, ...limit);
          const body = schema.parse(typeof args[0] === 'function' || args[0] === undefined ? {} : args[0]);
          ack({ ok: true, data: await handler(body) });
        } catch (err) {
          const { status, body } = toErrorBody(err);
          if (status >= 500) logger.error({ err, event }, 'socket handler failed');
          ack({ ok: false, error: { code: body.code, message: body.message } });
        }
      });
    };

    const inRoom = () => {
      if (!socket.data.roomId) throw new AppError(403, 'NOT_IN_ROOM', 'Join a room first.');
      return socket.data.roomId;
    };

    on('auth:refresh', z.object({ token: z.string() }), [20, 60], async ({ token }) => {
      await authenticate(socket, token);
    });

    on('room:join', joinSchema, [30, 60], async ({ roomId, accessCode }) => {
      await joinRoom(userId, roomId, accessCode);
      if (socket.data.roomId && socket.data.roomId !== roomId) await socket.leave(roomChannel(socket.data.roomId));
      socket.data.roomId = roomId;
      await socket.join(roomChannel(roomId));
      const [state, players] = await Promise.all([playerState(roomId, userId), playerList(roomId)]);
      raw.emit('room:state', state);
      raw.emit('room:players', players);
      return state;
    });

    on('room:leave', z.object({}), [30, 60], async () => {
      const roomId = socket.data.roomId;
      if (!roomId) return;
      await socket.leave(roomChannel(roomId));
      socket.data.roomId = undefined;
      await leaveRoom(userId, roomId);
    });

    on('game:request-state', z.object({}), [60, 60], async () => {
      const roomId = inRoom();
      await assertMember(userId, roomId);
      const state = await playerState(roomId, userId);
      raw.emit('room:state', state);
      return state;
    });

    // Balance changes go to all of this player's own connections and nobody else's.
    const walletUpdate = (balance: number, reason: string, roundId?: string) => io.to(userChannel(userId)).emit('wallet:update', { balance, reason, roundId });

    on('bet:place', placeSchema, [60, 60], (body) => placeBet({ userId, ...body }));

    on('bet:confirm', z.object({ betId: uuid }), [60, 60], async ({ betId }) => {
      const result = await confirmBet(userId, betId);
      walletUpdate(result.balance, 'BET', result.bet.roundId);
      return result;
    });

    on('bet:cancel', cancelSchema, [60, 60], async (body) => {
      const result = await cancelBets(userId, body);
      if (result.refunded > 0) walletUpdate(result.balance, 'BET_REFUND', body.roundId);
      return result;
    });

    on('reward:collect', z.object({}), [60, 60], async () => {
      const result = await collectRewards(userId);
      if (result.collected > 0) io.to(userChannel(userId)).emit('wallet:update', { balance: result.balance, reason: 'REWARD', amount: result.collected });
      return result;
    });

    on('player:heartbeat', z.object({}), [30, 60], async () => {
      await touch(userId, socket.data.roomId);
      return { serverTime: Date.now() };
    });

    raw.on('disconnect', async () => {
      clearTimeout(socket.data.expiry);
      // The room seat is kept for the reconnect grace period; only global presence drops now.
      const others = await io.in(userChannel(userId)).fetchSockets().catch(() => []);
      if (others.length === 0) await goOffline(userId).catch(() => {});
    });
  });

  return io;
}
