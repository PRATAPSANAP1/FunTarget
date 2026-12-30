import { randomUUID } from 'node:crypto';
import type { Server } from 'socket.io';
import request from 'supertest';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { prisma } from '../src/lib/db.js';
import { hashToken } from '../src/modules/tokens.js';
import { admin, balanceOf, ledgerMismatches, makeRoom, openRound, player, resetData, seat } from './helpers.js';

// REST only: these routes just need something that accepts emits.
const io = { to: () => ({ emit: () => true }), in: () => ({ disconnectSockets: () => {} }) } as unknown as Server;
let api: ReturnType<typeof request>;
const auth = (t: string) => ({ Authorization: `Bearer ${t}` });
const XRW = { 'X-Requested-With': 'fun-target' };
const creds = { email: 'Ace@Test.local', username: 'Ace_1', password: 'correct horse battery' };
const cookieOf = (res: request.Response) => (res.headers['set-cookie'] as unknown as string[])[0]!.split(';')[0]!;

beforeAll(() => {
  api = request(createApp(io));
});
beforeEach(resetData);

describe('authentication', () => {
  it('registers with starting coins and an httpOnly cookie', async () => {
    const res = await api.post('/api/v1/auth/register').send(creds).expect(201);
    expect(res.headers['set-cookie']![0]).toMatch(/HttpOnly/);
    expect(res.headers['set-cookie']![0]).toMatch(/SameSite=Strict/);
    const me = await api.get('/api/v1/users/me').set(auth(res.body.data.accessToken)).expect(200);
    expect(me.body.data).toMatchObject({ email: 'ace@test.local', balance: 10_000, admin: null });
    expect(JSON.stringify(me.body)).not.toContain('argon2');
  });
  it('rejects duplicates, ignoring case', async () => {
    await api.post('/api/v1/auth/register').send(creds).expect(201);
    await api.post('/api/v1/auth/register').send({ ...creds, email: 'b@test.local', username: 'ACE_1' }).expect(409);
    await api.post('/api/v1/auth/register').send({ ...creds, username: 'Other' }).expect(409);
  });
  it('validates input', async () => {
    const res = await api.post('/api/v1/auth/register').send({ ...creds, password: 'short' }).expect(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
  });
  it('signs in with a username in any case, and treats wildcards as text', async () => {
    await api.post('/api/v1/auth/register').send(creds).expect(201);
    await api.post('/api/v1/auth/login').send({ email: 'aCE_1', password: creds.password }).expect(200);
    for (const email of ['AceX1', 'Ace%', '%']) await api.post('/api/v1/auth/login').send({ email, password: creds.password }).expect(401);
  });

  it('gives the same answer for a wrong password and an unknown email', async () => {
    await api.post('/api/v1/auth/register').send(creds);
    const a = await api.post('/api/v1/auth/login').send({ email: creds.email, password: 'wrong password' }).expect(401);
    const b = await api.post('/api/v1/auth/login').send({ email: 'no@test.local', password: 'wrong password' }).expect(401);
    expect(a.body).toEqual(b.body);
  });
  it('rotates refresh tokens and revokes the family when an old one is replayed', async () => {
    const first = cookieOf(await api.post('/api/v1/auth/register').send(creds));
    const second = cookieOf(await api.post('/api/v1/auth/refresh').set(XRW).set('Cookie', first).expect(200));
    expect(second).not.toBe(first);
    await prisma.refreshToken.updateMany({ where: { rotatedAt: { not: null } }, data: { rotatedAt: new Date(Date.now() - 60_000) } });
    await api.post('/api/v1/auth/refresh').set(XRW).set('Cookie', first).expect(401);
    await api.post('/api/v1/auth/refresh').set(XRW).set('Cookie', second).expect(401);
  });
  it('blocks cross-site use of the refresh cookie', async () => {
    const cookie = cookieOf(await api.post('/api/v1/auth/register').send(creds));
    await api.post('/api/v1/auth/refresh').set('Cookie', cookie).expect(403);
    await api.post('/api/v1/auth/refresh').set(XRW).set('Origin', 'https://evil.example').set('Cookie', cookie).expect(403);
  });
  it('logout revokes the session', async () => {
    const cookie = cookieOf(await api.post('/api/v1/auth/register').send(creds));
    await api.post('/api/v1/auth/logout').set(XRW).set('Cookie', cookie).expect(200);
    await api.post('/api/v1/auth/refresh').set(XRW).set('Cookie', cookie).expect(401);
  });
  it('resets a password once and ends old sessions', async () => {
    const cookie = cookieOf(await api.post('/api/v1/auth/register').send(creds));
    const user = await prisma.user.findFirstOrThrow();
    const token = 'a-reset-token-for-this-test';
    await prisma.passwordResetToken.create({ data: { userId: user.id, tokenHash: hashToken(token), expiresAt: new Date(Date.now() + 60_000) } });
    const password = 'a brand new password';
    await api.post('/api/v1/auth/reset-password').send({ token, password }).expect(200);
    await api.post('/api/v1/auth/reset-password').send({ token, password }).expect(400);
    await api.post('/api/v1/auth/refresh').set(XRW).set('Cookie', cookie).expect(401);
    await api.post('/api/v1/auth/login').send({ email: creds.email, password }).expect(200);
  });
  it('forgot-password does not reveal whether an account exists', async () => {
    await api.post('/api/v1/auth/register').send(creds);
    const a = await api.post('/api/v1/auth/forgot-password').send({ email: creds.email }).expect(200);
    const b = await api.post('/api/v1/auth/forgot-password').send({ email: 'no@test.local' }).expect(200);
    expect(a.body).toEqual(b.body);
  });
  it('rejects missing and forged tokens', async () => {
    await api.get('/api/v1/wallet').expect(401);
    await api.get('/api/v1/wallet').set(auth('eyJhbGciOiJub25lIn0.eyJzdWIiOiJ4In0.')).expect(401);
  });
});

describe('rooms', () => {
  it('joins, reports the seat and leaves', async () => {
    const room = await makeRoom();
    const p = await player();
    const res = await api.post(`/api/v1/rooms/${room.id}/join`).set(auth(p.token)).expect(200);
    expect(res.body.data).toMatchObject({ room: { id: room.id }, balance: 10_000 });
    expect((await api.get('/api/v1/game/current').set(auth(p.token))).body.data.room.id).toBe(room.id);
    await api.post(`/api/v1/rooms/${room.id}/leave`).set(auth(p.token)).expect(200);
    expect((await api.get('/api/v1/game/current').set(auth(p.token))).body.data).toBeNull();
  });
  it('never exceeds capacity when players race for seats', async () => {
    const room = await makeRoom({}, { capacity: 3 });
    const players = await Promise.all(Array.from({ length: 8 }, () => player()));
    const codes = await Promise.all(players.map(async (p) => (await api.post(`/api/v1/rooms/${room.id}/join`).set(auth(p.token))).status));
    expect(codes.filter((c) => c === 200)).toHaveLength(3);
    expect(codes.filter((c) => c === 409)).toHaveLength(5);
  });
  it('protects private rooms and never leaks the code', async () => {
    const room = await makeRoom({}, { category: 'PRIVATE', accessCode: 'GOLD77' });
    const p = await player();
    const denied = await api.post(`/api/v1/rooms/${room.id}/join`).set(auth(p.token)).send({ accessCode: 'NOPE' }).expect(403);
    expect(denied.body.error.code).toBe('ACCESS_CODE_REQUIRED');
    await api.post(`/api/v1/rooms/${room.id}/join`).set(auth(p.token)).send({ accessCode: 'gold77' }).expect(200);
    expect((await api.get('/api/v1/rooms')).text).not.toContain('GOLD77');
  });
});

describe('point transfers', () => {
  const setup = async () => {
    const [a, b, boss] = [await player(), await player(), await admin()];
    const names = await Promise.all([a, b].map(async (p) => (await prisma.user.findUniqueOrThrow({ where: { id: p.id } })).username));
    const pin: string = (await api.post(`/api/v1/admin/users/${a.id}/pin`).set(auth(boss.token)).expect(201)).body.data.pin;
    const send = (over: object = {}, token = a.token) => api.post('/api/v1/transfers').set(auth(token)).send({ to: names[1], pin, amount: 300, idempotencyKey: randomUUID(), ...over });
    const end = (what: string, token: string, ids: string[]) => api.post(`/api/v1/transfers/${what}`).set(auth(token)).send({ ids });
    const list = async (token: string) => (await api.get('/api/v1/transfers').set(auth(token)).expect(200)).body.data;
    return { a, b, boss, names, pin, send, end, list };
  };
  it('holds the points until the receiver takes them, once', async () => {
    const { a, b, names, send, end, list } = await setup();
    const key = randomUUID();
    await send({ idempotencyKey: key }).expect(201);
    await send({ idempotencyKey: key }).expect(201); // the same request again
    expect([await balanceOf(a.id), await balanceOf(b.id)]).toEqual([9_700, 10_000]);
    const [t] = (await list(b.token)).receivables;
    expect(t).toMatchObject({ account: names[0], amount: 300 });
    expect((await list(a.token)).transferables).toMatchObject([{ id: t.id, account: names[1], amount: 300 }]);
    await Promise.all([...Array.from({ length: 4 }, () => end('receive', b.token, [t.id])), end('reject', b.token, [t.id]), end('cancel', a.token, [t.id])]);
    expect((await balanceOf(a.id)) + (await balanceOf(b.id))).toBe(20_000);
    expect(await list(b.token)).toMatchObject({ receivables: [] });
    expect(await ledgerMismatches()).toEqual([]);
  });
  it('gives the points back when rejected or cancelled, and only the right player can do each', async () => {
    const { a, b, send, end, list } = await setup();
    await send().expect(201);
    await send({ amount: 50 }).expect(201);
    const [second, first] = (await list(b.token)).receivables;
    expect((await end('receive', a.token, [first.id])).body.data.settled).toBe(0); // the sender cannot take them back this way
    expect((await end('cancel', b.token, [first.id])).body.data.settled).toBe(0);
    expect((await end('receive', (await player()).token, [first.id])).body.data.settled).toBe(0);
    await end('reject', b.token, [first.id]).expect(200);
    expect(await balanceOf(a.id)).toBe(9_950);
    await end('cancel', a.token, [second.id]).expect(200);
    expect([await balanceOf(a.id), await balanceOf(b.id)]).toEqual([10_000, 10_000]);
    expect(await ledgerMismatches()).toEqual([]);
  });
  it('refuses bad amounts, accounts and players without a PIN', async () => {
    const { a, b, names, send } = await setup();
    const code = async (over: object, token?: string) => (await send(over, token).expect(400)).body.error.code;
    expect(await code({ amount: 10_001 })).toBe('INSUFFICIENT_BALANCE');
    expect(await code({ amount: -5 })).toBe('VALIDATION_ERROR');
    expect(await code({ amount: 1.5 })).toBe('VALIDATION_ERROR');
    expect(await code({ to: 'nobody_here' })).toBe('UNKNOWN_ACCOUNT');
    expect(await code({ to: names[0] })).toBe('OWN_ACCOUNT');
    expect(await code({ to: names[0] }, b.token)).toBe('NO_PIN');
    expect(await balanceOf(a.id)).toBe(10_000);
    // Two at once cannot spend the same points.
    const codes = (await Promise.all([send({ amount: 7_000 }), send({ amount: 7_000 })])).map((r) => r.status).sort();
    expect(codes).toEqual([201, 400]);
  });
  it('locks the PIN after five wrong tries, until an administrator gives a new one', async () => {
    const { a, b, boss, pin, send } = await setup();
    const wrong = pin === '0000' ? '1111' : '0000';
    for (let i = 0; i < 5; i++) expect((await send({ pin: wrong }).expect(400)).body.error.code).toBe('WRONG_PIN');
    expect((await send().expect(429)).body.error.code).toBe('PIN_LOCKED');
    await api.post(`/api/v1/admin/users/${a.id}/pin`).set(auth(b.token)).expect(403);
    const fresh = (await api.post(`/api/v1/admin/users/${a.id}/pin`).set(auth(boss.token)).expect(201)).body.data.pin;
    await send({ pin: fresh }).expect(201);
    expect(JSON.stringify((await api.get(`/api/v1/admin/users/${a.id}`).set(auth(boss.token))).body)).not.toContain('argon2');
  });
});

describe('bets over REST', () => {
  it('places, repeats safely, lists and cancels', async () => {
    const room = await makeRoom();
    const round = await openRound(room.id);
    const p = await player();
    await seat(room.id, p.id);
    const body = { roundId: round.id, selections: [{ number: 4, amount: 500 }], idempotencyKey: randomUUID() };
    const a = await api.post('/api/v1/bets').set(auth(p.token)).send(body).expect(201);
    const b = await api.post('/api/v1/bets').set(auth(p.token)).send(body).expect(201);
    expect(b.body.data.bet.id).toBe(a.body.data.bet.id);
    expect(b.body.data.balance).toBe(9_500);
    expect((await api.get('/api/v1/bets/my-bets').set(auth(p.token))).body.meta.total).toBe(1);
    await api.delete(`/api/v1/bets/${a.body.data.bet.id}`).set(auth((await player()).token)).expect(404);
    const c = await api.delete(`/api/v1/bets/${a.body.data.bet.id}`).set(auth(p.token)).expect(200);
    expect(c.body.data).toMatchObject({ balance: 10_000, refunded: 500 });
    const tx = await api.get('/api/v1/wallet/transactions?pageSize=2').set(auth(p.token)).expect(200);
    expect(tx.body.meta).toMatchObject({ total: 3, pages: 2 });
  });
  it('does not expose a result or seed while betting is open', async () => {
    const round = await openRound((await makeRoom()).id);
    const res = await api.get(`/api/v1/game/rounds/${round.id}`).expect(200);
    expect(res.body.data).toMatchObject({ result: null, revealedSeed: null, commitment: round.commitment });
    expect(res.text).not.toContain(round.encryptedSeed);
  });
});

describe('admin permissions', () => {
  const paths = ['dashboard', 'users', 'rooms', 'games', 'reports', 'reports/players', 'reports/logs', 'settings', 'transactions', 'control'];
  it('blocks players from every admin route and lets the super admin in', async () => {
    const p = await player();
    const a = await admin();
    for (const path of paths) {
      await api.get(`/api/v1/admin/${path}`).expect(401);
      await api.get(`/api/v1/admin/${path}`).set(auth(p.token)).expect(403);
      await api.get(`/api/v1/admin/${path}`).set(auth(a.token)).expect(200);
    }
  });
  it('limits support staff to their role', async () => {
    const s = await admin('SUPPORT');
    const p = await player();
    await api.get('/api/v1/admin/users').set(auth(s.token)).expect(200);
    await api.post(`/api/v1/admin/users/${p.id}/coins`).set(auth(s.token)).send({ amount: 5, reason: 'test', idempotencyKey: randomUUID() }).expect(403);
    await api.post('/api/v1/admin/rooms').set(auth(s.token)).send({}).expect(403);
  });
  it('grants coins once per key, with ledger and audit rows', async () => {
    const a = await admin();
    const p = await player();
    const body = { amount: 250, reason: 'testing', idempotencyKey: randomUUID() };
    await api.post(`/api/v1/admin/users/${p.id}/coins`).set(auth(a.token)).send(body).expect(200);
    await api.post(`/api/v1/admin/users/${p.id}/coins`).set(auth(a.token)).send(body).expect(200);
    expect(await balanceOf(p.id)).toBe(10_250);
    await api.post(`/api/v1/admin/users/${p.id}/coins`).set(auth(a.token)).send({ amount: -50, idempotencyKey: randomUUID() }).expect(200); // no reason needed
    expect(await balanceOf(p.id)).toBe(10_200);
    expect(await prisma.auditLog.count({ where: { action: 'wallet.adjusted', targetId: p.id } })).toBe(2);
    await api.post(`/api/v1/admin/users/${p.id}/coins`).set(auth(a.token)).send({ ...body, amount: -99_999, idempotencyKey: randomUUID() }).expect(400);
  });
  it('suspension takes effect on the very next request', async () => {
    const a = await admin();
    const p = await player();
    await api.patch(`/api/v1/admin/users/${p.id}/status`).set(auth(a.token)).send({ status: 'SUSPENDED', reason: 'abuse' }).expect(200);
    await api.get('/api/v1/wallet').set(auth(p.token)).expect(403);
    await api.patch(`/api/v1/admin/users/${p.id}/status`).set(auth(a.token)).send({ status: 'ACTIVE', reason: 'appeal' }).expect(200);
    await api.get('/api/v1/wallet').set(auth(p.token)).expect(200);
  });
  it('creates rooms, edits settings and audits both', async () => {
    const a = await admin();
    const made = await api.post('/api/v1/admin/rooms').set(auth(a.token)).send({ name: 'Secret', category: 'PRIVATE', capacity: 5 }).expect(201);
    expect(made.body.data.accessCode).toMatch(/^[A-Z2-9]{6}$/);
    await api.post('/api/v1/admin/rooms').set(auth(a.token)).send({ name: 'Secret', category: 'STANDARD', capacity: 5 }).expect(409);
    const { game } = (await api.get('/api/v1/admin/settings').set(auth(a.token))).body.data;
    await api.patch('/api/v1/admin/settings').set(auth(a.token)).send({ game: { ...game, chips: [2, 4] }, startingBalance: 77 }).expect(200);
    await api.patch('/api/v1/admin/settings').set(auth(a.token)).send({ game: { ...game, multipliers: [9] } }).expect(400);
    const res = await api.post('/api/v1/auth/register').send(creds);
    expect((await api.get('/api/v1/wallet').set(auth(res.body.data.accessToken))).body.data.balance).toBe(77);
    expect(await prisma.auditLog.count({ where: { category: 'ADMIN' } })).toBe(3);
  });
  it('makes a player account that can sign in', async () => {
    const a = await admin();
    const { account, password, pin } = (await api.post('/api/v1/admin/users').set(auth(a.token)).expect(201)).body.data;
    expect(account).toMatch(/^00\d{6}$/);
    expect(password).toMatch(/^[A-Z]{8}$/);
    expect(pin).toMatch(/^\d{4}$/);
    await api.post('/api/v1/auth/login').send({ email: account, password }).expect(200);
    await api.post('/api/v1/admin/users').set(auth((await player()).token)).expect(403);
  });
  it('counts players per number and takes a choice only before the spin', async () => {
    const a = await admin();
    const room = await makeRoom();
    const round = await openRound(room.id);
    for (const amounts of [[100, 100], [500]]) {
      const p = await player();
      await seat(room.id, p.id);
      for (const amount of amounts) await api.post('/api/v1/bets').set(auth(p.token)).send({ roundId: round.id, selections: [{ number: 4, amount }], idempotencyKey: randomUUID() }).expect(201);
    }
    const choose = (number: unknown, token = a.token) => api.patch(`/api/v1/admin/control/${round.id}`).set(auth(token)).send({ number });
    await choose(4, (await admin('SUPPORT')).token).expect(403);
    await choose(4, (await player()).token).expect(403);
    await choose(10).expect(400);
    await choose(4).expect(200);
    const show = (picture: unknown) => api.patch(`/api/v1/admin/control/${round.id}`).set(auth(a.token)).send({ picture });
    await show(5).expect(400);
    await show(3).expect(200);
    await api.patch(`/api/v1/admin/control/${round.id}`).set(auth(a.token)).send({}).expect(400);
    const seen = (await api.get('/api/v1/admin/control').set(auth(a.token)).expect(200)).body.data.find((x: any) => x.id === room.id);
    expect(seen.round).toMatchObject({ adminNumber: 4, winningNumber: null, adminPicture: 3, picture: null });
    expect(seen.round.numbers[4]).toEqual({ number: 4, players: 2, coins: 700 });
    expect(seen.round.numbers[5]).toEqual({ number: 5, players: 0, coins: 0 });
    await choose(null).expect(200);
    await prisma.gameRound.update({ where: { id: round.id }, data: { status: 'SPINNING' } });
    await choose(4).expect(409);
    await show(3).expect(409);
    expect(await prisma.auditLog.count({ where: { action: 'round.number_chosen' } })).toBe(2);
  });
  it('has no route that can rewrite a round or result', async () => {
    const a = await admin();
    const round = await openRound((await makeRoom()).id);
    for (const m of ['post', 'put', 'patch', 'delete'] as const) {
      await api[m](`/api/v1/admin/games/${round.id}`).set(auth(a.token)).send({ winningNumber: 1 }).expect(404);
    }
  });
});
