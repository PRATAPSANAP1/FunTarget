import cookieParser from 'cookie-parser';
import cors from 'cors';
import express from 'express';
import helmet from 'helmet';
import type { Server } from 'socket.io';
import { config } from './config.js';
import { prisma } from './lib/db.js';
import { notFound } from './lib/errors.js';
import { errorHandler, limiter } from './lib/http.js';
import { requireProxy } from './lib/proxy.js';
import { redis } from './lib/redis.js';
import { adminRouter } from './modules/admin.js';
import { authRouter } from './modules/auth.js';
import { betsRouter, gameRouter, roomsRouter } from './modules/play.js';
import { leaderboardRouter, usersRouter, walletRouter } from './modules/players.js';
import { transfersRouter } from './modules/transfers.js';

export function createApp(io: Server) {
  const app = express();
  app.set('trust proxy', config.TRUST_PROXY);
  app.disable('x-powered-by');
  app.use(helmet());
  app.use(cors({ origin: config.CORS_ORIGINS, credentials: true }));

  // Liveness says the process runs; readiness is what the load balancer should check.
  app.get('/healthz', (_req, res) => void res.json({ ok: true }));
  app.get('/readyz', async (_req, res) => {
    try {
      await Promise.all([prisma.$queryRaw`SELECT 1`, redis.ping()]);
      res.json({ ok: true });
    } catch {
      res.status(503).json({ ok: false });
    }
  });

  const api = express.Router();
  api.use(requireProxy);
  api.use(limiter('api', 600, 60));
  api.use(express.json({ limit: '32kb' }), cookieParser());
  api.use((_req, res, next) => {
    res.set('Cache-Control', 'no-store');
    next();
  });
  api.use('/auth', authRouter);
  api.use('/users', usersRouter);
  api.use('/wallet', walletRouter);
  api.use('/transfers', transfersRouter(io));
  api.use('/rooms', roomsRouter);
  api.use('/game', gameRouter);
  api.use('/bets', betsRouter);
  api.use('/leaderboard', leaderboardRouter);
  api.use('/admin', adminRouter(io));
  app.use('/api/v1', api);

  app.use(() => {
    throw notFound('Route');
  });
  app.use(errorHandler);
  return app;
}
