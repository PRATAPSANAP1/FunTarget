import type { NextFunction, Request, Response } from 'express';
import { rateLimit } from 'express-rate-limit';
import { RedisStore } from 'rate-limit-redis';
import { z, ZodError } from 'zod';
import { config } from '../config.js';
import { AppError } from './errors.js';
import { logger } from './logger.js';
import { redis } from './redis.js';

export const pageSchema = z.object({
  page: z.coerce.number().int().min(1).max(100_000).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
});

export const uuid = z.string().uuid();

export function paginate(q: { page: number; pageSize: number }) {
  return { skip: (q.page - 1) * q.pageSize, take: q.pageSize };
}

export function sendPage(res: Response, q: { page: number; pageSize: number }, total: number, data: unknown) {
  res.json({ data, meta: { page: q.page, pageSize: q.pageSize, total, pages: Math.ceil(total / q.pageSize) } });
}

export function limiter(name: string, limit: number, windowSec: number) {
  return rateLimit({
    windowMs: windowSec * 1000,
    limit: Math.ceil(limit * config.RATE_LIMIT_SCALE),
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    store: new RedisStore({
      prefix: `rl:${name}:`,
      sendCommand: (cmd: string, ...args: string[]) => redis.call(cmd, ...args) as Promise<never>,
    }),
    handler: (_req, _res, next) => next(new AppError(429, 'RATE_LIMITED', 'Too many requests. Please wait and try again.')),
  });
}

export function toErrorBody(err: unknown): { status: number; body: { code: string; message: string; details?: unknown } } {
  if (err instanceof AppError) {
    return { status: err.status, body: { code: err.code, message: err.message, ...(err.details ? { details: err.details } : {}) } };
  }
  if (err instanceof ZodError) {
    return {
      status: 400,
      body: {
        code: 'VALIDATION_ERROR',
        message: err.issues[0]?.message ?? 'Invalid input.',
        details: err.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
      },
    };
  }
  const status = (err as { status?: number })?.status;
  if (status && status >= 400 && status < 500) {
    return { status, body: { code: 'BAD_REQUEST', message: 'The request could not be read.' } };
  }
  return { status: 500, body: { code: 'INTERNAL_ERROR', message: 'Something went wrong on our side. Please try again.' } };
}

export function errorHandler(err: unknown, req: Request, res: Response, _next: NextFunction) {
  const { status, body } = toErrorBody(err);
  if (status >= 500) logger.error({ err, path: req.path, method: req.method }, 'request failed');
  res.status(status).json({ error: body });
}
