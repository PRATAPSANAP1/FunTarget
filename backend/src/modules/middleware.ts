import type { NextFunction, Request, Response } from 'express';
import { config } from '../config.js';
import { prisma } from '../lib/db.js';
import { forbidden, unauthorized } from '../lib/errors.js';
import { verifyAccessToken } from './tokens.js';

export const PERMISSIONS = ['dashboard.read', 'users.read', 'users.write', 'wallet.grant', 'rooms.write', 'rounds.control', 'settings.write', 'reports.read'] as const;
export type Permission = (typeof PERMISSIONS)[number];

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      userId: string;
    }
  }
}

/** Looks the account up on every call so a suspension takes effect immediately. */
export async function activeUserFromToken(token: string) {
  const { userId, expiresAt } = await verifyAccessToken(token);
  const user = await prisma.user.findUnique({ where: { id: userId }, select: { status: true } });
  if (!user) throw unauthorized();
  if (user.status !== 'ACTIVE') throw forbidden('This account is suspended.');
  return { userId, expiresAt };
}

export async function requireAuth(req: Request, _res: Response, next: NextFunction) {
  const [scheme, token] = (req.headers.authorization ?? '').split(' ');
  if (scheme !== 'Bearer' || !token) throw unauthorized();
  req.userId = (await activeUserFromToken(token)).userId;
  next();
}

export function requirePermission(permission: Permission) {
  return async (req: Request, _res: Response, next: NextFunction) => {
    const admin = await prisma.adminUser.findUnique({ where: { userId: req.userId }, include: { role: true } });
    if (!admin?.role.permissions.includes(permission)) throw forbidden();
    next();
  };
}

/**
 * CSRF guard for the cookie-authenticated endpoints. A cross-site form cannot set a custom header,
 * and a cross-site fetch that tries is stopped by the CORS allowlist. The cookie is SameSite=Strict too.
 */
export function requireSameSite(req: Request, _res: Response, next: NextFunction) {
  const origin = req.headers.origin;
  if (req.headers['x-requested-with'] !== 'fun-target' || (origin && !config.CORS_ORIGINS.includes(origin))) {
    throw forbidden('Cross-site request blocked.');
  }
  next();
}
