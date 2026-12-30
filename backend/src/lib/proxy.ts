import { createHash, timingSafeEqual } from 'node:crypto';
import type { IncomingMessage } from 'node:http';
import { isIP } from 'node:net';
import type { NextFunction, Request, Response } from 'express';
import { config } from '../config.js';
import { forbidden } from './errors.js';

const digest = (v: string) => createHash('sha256').update(v).digest();

/** True when no PROXY_SECRET is set, or the request carries it (it came through our Cloudflare Worker). */
export function fromProxy(req: IncomingMessage): boolean {
  if (!config.PROXY_SECRET) return true;
  const sent = req.headers['x-proxy-secret'];
  return typeof sent === 'string' && timingSafeEqual(digest(sent), digest(config.PROXY_SECRET));
}

/** Blocks callers who go around the Worker, and takes the visitor's address from it for rate limits and audit. */
export function requireProxy(req: Request, _res: Response, next: NextFunction) {
  if (!config.PROXY_SECRET) return next();
  if (!fromProxy(req)) throw forbidden('Direct access is not allowed.');
  const ip = req.headers['x-client-ip'];
  if (typeof ip === 'string' && isIP(ip)) Object.defineProperty(req, 'ip', { value: ip, configurable: true });
  next();
}
