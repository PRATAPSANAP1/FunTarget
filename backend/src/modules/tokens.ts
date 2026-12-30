import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { jwtVerify, SignJWT } from 'jose';
import { config } from '../config.js';
import { audit } from '../lib/audit.js';
import { prisma, transact } from '../lib/db.js';
import { unauthorized } from '../lib/errors.js';

const secret = new TextEncoder().encode(config.JWT_SECRET);
const ISSUER = 'fun-target';
/** Two tabs may present the same cookie at once; within this window that is not treated as theft. */
const ROTATION_GRACE_MS = 10_000;

export const hashToken = (token: string) => createHash('sha256').update(token).digest('hex');
export const newOpaqueToken = () => randomBytes(32).toString('base64url');

export function signAccessToken(userId: string) {
  return new SignJWT({})
    .setProtectedHeader({ alg: 'HS256' })
    .setSubject(userId)
    .setIssuer(ISSUER)
    .setAudience('api')
    .setIssuedAt()
    .setExpirationTime(`${config.ACCESS_TOKEN_TTL_SEC}s`)
    .sign(secret);
}

export async function verifyAccessToken(token: string): Promise<{ userId: string; expiresAt: number }> {
  try {
    const { payload } = await jwtVerify(token, secret, { issuer: ISSUER, audience: 'api', algorithms: ['HS256'] });
    return { userId: payload.sub!, expiresAt: payload.exp! * 1000 };
  } catch {
    throw unauthorized('Your session has expired. Please sign in again.');
  }
}

export async function issueRefreshToken(userId: string, familyId: string = randomUUID()) {
  const token = newOpaqueToken();
  const expiresAt = new Date(Date.now() + config.REFRESH_TOKEN_TTL_DAYS * 86_400_000);
  await prisma.refreshToken.create({ data: { userId, familyId, tokenHash: hashToken(token), expiresAt } });
  return { token, expiresAt };
}

/** Exchanges a refresh token for a new one. Reusing an already rotated token revokes the whole family. */
export async function rotateRefreshToken(token: string) {
  const row = await prisma.refreshToken.findUnique({ where: { tokenHash: hashToken(token) }, include: { user: true } });
  if (!row || row.revokedAt || row.expiresAt < new Date() || row.user.status !== 'ACTIVE') throw unauthorized();

  const rotated = await transact((tx) => tx.refreshToken.updateMany({ where: { id: row.id, rotatedAt: null, revokedAt: null }, data: { rotatedAt: new Date() } }));
  if (rotated.count === 0) {
    const fresh = await prisma.refreshToken.findUniqueOrThrow({ where: { id: row.id } });
    if (fresh.revokedAt || !fresh.rotatedAt || Date.now() - fresh.rotatedAt.getTime() > ROTATION_GRACE_MS) {
      await prisma.refreshToken.updateMany({ where: { familyId: row.familyId, revokedAt: null }, data: { revokedAt: new Date() } });
      await audit({ category: 'SECURITY', action: 'auth.refresh_reuse', actorId: row.userId });
      throw unauthorized();
    }
  }
  return { userId: row.userId, refresh: await issueRefreshToken(row.userId, row.familyId) };
}

export async function revokeRefreshToken(token: string) {
  const row = await prisma.refreshToken.findUnique({ where: { tokenHash: hashToken(token) } });
  if (row) await prisma.refreshToken.updateMany({ where: { familyId: row.familyId, revokedAt: null }, data: { revokedAt: new Date() } });
}

export async function revokeAllSessions(userId: string) {
  await prisma.refreshToken.updateMany({ where: { userId, revokedAt: null }, data: { revokedAt: new Date() } });
}
