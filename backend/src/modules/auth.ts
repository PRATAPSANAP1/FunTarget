import { randomInt } from 'node:crypto';
import { hash, verify } from '@node-rs/argon2';
import { Router, type CookieOptions, type Response } from 'express';
import { z } from 'zod';
import { config, isProd } from '../config.js';
import { getStartingBalance } from '../game/settings.js';
import { changeBalance } from '../game/wallet.js';
import { audit } from '../lib/audit.js';
import { isUniqueViolation, prisma, transact, type Tx } from '../lib/db.js';
import { badRequest, conflict, forbidden, unauthorized } from '../lib/errors.js';
import { limiter } from '../lib/http.js';
import { logger } from '../lib/logger.js';
import { assertMailAvailable, sendPasswordReset } from './mailer.js';
import { requireSameSite } from './middleware.js';
import { hashToken, issueRefreshToken, newOpaqueToken, revokeAllSessions, revokeRefreshToken, rotateRefreshToken, signAccessToken } from './tokens.js';

const COOKIE = 'ft_refresh';
const cookieOptions: CookieOptions = { httpOnly: true, secure: isProd, sameSite: 'strict', path: '/api/v1/auth' };

// OWASP-recommended argon2id parameters (the library defaults to argon2id).
const ARGON = { memoryCost: 19_456, timeCost: 2, parallelism: 1 };
export const hashPassword = (password: string) => hash(password, ARGON);
export const verifyPassword = (hashed: string, password: string) => verify(hashed, password);
/** Verified when the account does not exist, so response time does not reveal which emails are registered. */
const dummyHash = hashPassword(newOpaqueToken());

const email = z.string().trim().toLowerCase().email('Enter a valid email address.').max(254);
export const passwordSchema = z.string().min(10, 'Use at least 10 characters.').max(128);
const username = z
  .string()
  .trim()
  .regex(/^[A-Za-z0-9_]{3,20}$/, 'Usernames are 3-20 letters, numbers or underscores.');

const registerSchema = z.object({ email, username, password: passwordSchema });
/** `email` also takes a username: the login screen has one Account box. */
const loginSchema = z.object({ email: z.string().trim().min(1, 'Enter your account.').max(254), password: z.string().min(1, 'Enter your password.').max(128) });

/** `name` must already match the username pattern: underscore is the only wildcard it can contain. */
export const findByUsername = (db: Tx | typeof prisma, name: string) => db.user.findFirst({ where: { username: { equals: name.replace(/_/g, '\\_'), mode: 'insensitive' } } });

export async function createPlayer(input: { email: string; username: string; passwordHash: string }) {
  const startingBalance = await getStartingBalance();
  return transact(async (tx) => {
    // Case-insensitive: "Ace" and "ace" would be confusable at the table.
    if (await findByUsername(tx, input.username)) {
      throw conflict('ACCOUNT_EXISTS', 'That email or username is already taken.');
    }
    const user = await tx.user.create({
      data: { ...input, profile: { create: { displayName: input.username } }, wallet: { create: {} }, statistics: { create: {} } },
    });
    if (startingBalance > 0) {
      await changeBalance(tx, { userId: user.id, amount: BigInt(startingBalance), type: 'INITIAL_GRANT', reference: `initial:${user.id}`, note: 'Welcome coins' });
    }
    return user;
  });
}

const PASSWORD_LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
/** Accounts made by an administrator: an 8-digit number and 8 capital letters. They have no real email address. */
export const newAccountId = () => `00${String(randomInt(1_000_000)).padStart(6, '0')}`;
export const newAccountPassword = () => Array.from({ length: 8 }, () => PASSWORD_LETTERS[randomInt(26)]).join('');
export const accountEmail = (id: string) => `${id}@players.invalid`;

async function startSession(res: Response, userId: string, refresh?: Awaited<ReturnType<typeof issueRefreshToken>>) {
  const r = refresh ?? (await issueRefreshToken(userId));
  res.cookie(COOKIE, r.token, cookieOptions); // no expiry date: the browser drops it when it closes
  return { accessToken: await signAccessToken(userId), expiresInSec: config.ACCESS_TOKEN_TTL_SEC };
}

export const authRouter = Router();
const credentialLimit = limiter('auth', 20, 15 * 60);

authRouter.post('/register', credentialLimit, async (req, res) => {
  const body = registerSchema.parse(req.body);
  try {
    const user = await createPlayer({ email: body.email, username: body.username, passwordHash: await hashPassword(body.password) });
    res.status(201).json({ data: await startSession(res, user.id) });
  } catch (err) {
    if (isUniqueViolation(err)) throw conflict('ACCOUNT_EXISTS', 'That email or username is already taken.');
    throw err;
  }
});

authRouter.post('/login', credentialLimit, async (req, res) => {
  const body = loginSchema.parse(req.body);
  const user = username.safeParse(body.email).success ? await findByUsername(prisma, body.email) : await prisma.user.findUnique({ where: { email: body.email.toLowerCase() } });
  const ok = await verifyPassword(user?.passwordHash ?? (await dummyHash), body.password);
  if (!user || !ok) {
    if (user) await audit({ category: 'SECURITY', action: 'auth.login_failed', actorId: user.id, ip: req.ip });
    throw unauthorized('Account or password is incorrect.');
  }
  if (user.status !== 'ACTIVE') throw forbidden('This account is suspended.');
  res.json({ data: await startSession(res, user.id) });
});

authRouter.post('/refresh', limiter('refresh', 120, 15 * 60), requireSameSite, async (req, res) => {
  const token = req.cookies[COOKIE];
  if (typeof token !== 'string') throw unauthorized();
  try {
    const { userId, refresh } = await rotateRefreshToken(token);
    res.json({ data: await startSession(res, userId, refresh) });
  } catch (err) {
    res.clearCookie(COOKIE, cookieOptions);
    throw err;
  }
});

authRouter.post('/logout', requireSameSite, async (req, res) => {
  const token = req.cookies[COOKIE];
  if (typeof token === 'string') await revokeRefreshToken(token);
  res.clearCookie(COOKIE, cookieOptions);
  res.json({ data: { ok: true } });
});

authRouter.post('/forgot-password', limiter('forgot', 5, 15 * 60), async (req, res) => {
  const body = z.object({ email }).parse(req.body);
  assertMailAvailable();
  const user = await prisma.user.findUnique({ where: { email: body.email } });
  if (user?.status === 'ACTIVE') {
    const token = newOpaqueToken();
    await prisma.passwordResetToken.create({ data: { userId: user.id, tokenHash: hashToken(token), expiresAt: new Date(Date.now() + 30 * 60_000) } });
    // Not awaited: a slower response would reveal that the account exists.
    sendPasswordReset(user.email, token).catch((err) => logger.error({ err }, 'could not send reset email'));
  }
  res.json({ data: { message: 'If that email has an account, a reset link is on its way.' } });
});

authRouter.post('/reset-password', credentialLimit, async (req, res) => {
  const body = z.object({ token: z.string().min(20).max(200), password: passwordSchema }).parse(req.body);
  const passwordHash = await hashPassword(body.password);
  const userId = await transact(async (tx) => {
    const tokenHash = hashToken(body.token);
    const used = await tx.passwordResetToken.updateMany({ where: { tokenHash, usedAt: null, expiresAt: { gt: new Date() } }, data: { usedAt: new Date() } });
    if (used.count === 0) throw badRequest('RESET_LINK_INVALID', 'This reset link has expired or was already used.');
    const row = await tx.passwordResetToken.findUniqueOrThrow({ where: { tokenHash } });
    await tx.passwordResetToken.updateMany({ where: { userId: row.userId, usedAt: null }, data: { usedAt: new Date() } });
    await tx.user.update({ where: { id: row.userId }, data: { passwordHash } });
    return row.userId;
  });
  await revokeAllSessions(userId);
  await audit({ category: 'SECURITY', action: 'auth.password_reset', actorId: userId, ip: req.ip });
  res.json({ data: { ok: true } });
});
