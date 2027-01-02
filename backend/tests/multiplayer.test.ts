import { randomUUID } from 'node:crypto';
import type { Socket } from 'socket.io-client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { collectRewards } from '../src/game/bets.js';
import { commit, decryptSeed, deriveResult } from '../src/game/fairness.js';
import { prisma } from '../src/lib/db.js';
import { startServer } from '../src/server.js';
import { admin, balanceOf, call, client, FAST, ledgerMismatches, makeRoom, once, player, resetData } from './helpers.js';

let servers: Awaited<ReturnType<typeof startServer>>[] = [];
let sockets: Socket[] = [];
const boot = async () => {
  const s = await startServer(0);
  servers.push(s);
  return s;
};
const open = (port: number, token: string) => {
  const s = client(port, token);
  sockets.push(s);
  return s;
};
const bet = async (s: Socket, roundId: string, number: number, amount: number) => {
  const quote = await call(s, 'bet:place', { roundId, selections: [{ number, amount }], idempotencyKey: randomUUID() });
  return call(s, 'bet:confirm', { betId: quote.id });
};

beforeEach(async () => {
  await resetData();
});
afterEach(async () => {
  sockets.forEach((s) => s.disconnect());
  await Promise.all(servers.map((s) => s.stop()));
  servers = [];
  sockets = [];
});

describe('round over sockets', () => {
  it('refuses unauthenticated connections', async () => {
    const { port } = await boot();
    const err = await once<Error>(open(port, 'nope'), 'connect_error');
    expect(err.message).toBe('unauthorized');
  });

  it('stops on the number an administrator chose, says so, and is random again next round', async () => {
    const room = await makeRoom();
    const { port } = await boot();
    const a = await player();
    const s = open(port, a.token);
    const started = once(s, 'game:round-start');
    await call(s, 'room:join', { roomId: room.id });
    const { round } = await started;
    const seed = await prisma.gameRound.findUniqueOrThrow({ where: { id: round.id } });
    const chosen = (deriveResult(decryptSeed(seed.encryptedSeed, round.id), round.id) + 1) % 10; // never the random one
    await bet(s, round.id, chosen, 100);
    const [result, next] = [once(s, 'game:result'), once(s, 'game:result', (e: any) => e.round.id !== round.id)];
    await prisma.gameRound.update({ where: { id: round.id }, data: { adminNumber: chosen } });
    expect((await result).round.result).toMatchObject({ winningNumber: chosen, chosenByAdmin: true });
    expect((await next).round.result.chosenByAdmin).toBe(false);
    await call(s, 'reward:collect');
    expect(await balanceOf(a.id)).toBe(9_900 + 100 * round.multipliers[chosen]);
    expect(await ledgerMismatches()).toEqual([]);
  });

  it('lets an administrator change the number while the wheel turns, until it slows down', async () => {
    const room = await makeRoom({ ...FAST, spinMs: 3_000 });
    const { port } = await boot();
    const [a, boss] = [await player(), await admin()];
    const s = open(port, a.token);
    const started = once(s, 'game:round-start');
    await call(s, 'room:join', { roomId: room.id });
    const { round } = await started;
    await bet(s, round.id, 7, 100);
    const choose = (body: object) =>
      fetch(`http://localhost:${port}/api/v1/admin/control/${round.id}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${boss.token}` }, body: JSON.stringify(body) }).then((r) => r.status);
    const spin = once(s, 'game:spin');
    expect(await choose({ number: 2 })).toBe(200);
    expect((await spin).round.result).toMatchObject({ winningNumber: 2, chosenByAdmin: true });
    expect(await prisma.gameResult.count({ where: { roundId: round.id } })).toBe(0); // not stored before the wheel stops

    const [turned, result] = [once(s, 'game:spin'), once(s, 'game:result')];
    expect(await choose({ picture: 3 })).toBe(409); // only the number
    expect(await choose({ number: 7 })).toBe(200);
    const { round: now } = await turned;
    expect(now.result).toMatchObject({ winningNumber: 7, finalAngle: 7 * 36, chosenByAdmin: true });
    expect(now.spinEndsAt).toBe((await spin).round.spinEndsAt); // the spin gets no longer
    await new Promise((r) => setTimeout(r, now.spinEndsAt - 1_400 - Date.now()));
    expect(await choose({ number: 5 })).toBe(409); // slowing down
    expect(await result).toMatchObject({ winningNumber: 7, round: { result: { winningNumber: 7, chosenByAdmin: true } } });
    await expect(prisma.gameResult.update({ where: { roundId: round.id }, data: { winningNumber: 5 } })).rejects.toThrow(/cannot be changed/);
    expect(await prisma.auditLog.count({ where: { action: 'round.number_chosen', targetId: round.id } })).toBe(2);
    await call(s, 'reward:collect');
    expect(await balanceOf(a.id)).toBe(9_900 + 100 * round.multipliers[7]);
    expect(await ledgerMismatches()).toEqual([]);
  });

  it('starts the countdown again when an administrator starts the game, once per round, and keeps the bets', async () => {
    const config = { ...FAST, bettingMs: 3_000, spinMs: 1_500, resultMs: 1_500 };
    const room = await makeRoom(config);
    const { port } = await boot();
    const [a, boss] = [await player(), await admin()];
    const start = (id: string, token = boss.token) =>
      fetch(`http://localhost:${port}/api/v1/admin/control/${id}/start`, { method: 'POST', headers: { Authorization: `Bearer ${token}` } }).then((r) => r.status);
    const s = open(port, a.token);
    const started = once(s, 'game:round-start');
    await call(s, 'room:join', { roomId: room.id });
    const { round } = await started;
    await bet(s, round.id, 7, 100);
    expect(await start(round.id, a.token)).toBe(403);

    const moved = once(s, 'game:timer', (t: any) => t.roundId === round.id && t.endsAt > round.bettingClosesAt);
    const closed = once(s, 'game:betting-closed');
    const next = once(s, 'game:round-start', (e: any) => e.round.id !== round.id);
    const pressed = Date.now();
    expect((await Promise.all([start(round.id), start(round.id)])).sort()).toEqual([200, 409]);
    const { endsAt } = await moved;
    expect(Math.abs(endsAt - (pressed + 3_000 + 1_500 + 1_500 - 1_000))).toBeLessThan(500);
    const late = await closed;
    expect(late.serverTime).toBeGreaterThanOrEqual(endsAt);
    expect(late.round.spinStartsAt).toBe(endsAt + config.lockMs!);
    expect(await start(round.id)).toBe(409); // betting has closed
    expect(await prisma.bet.count({ where: { roundId: round.id, status: 'CONFIRMED' } })).toBe(1);
    const { round: following } = await next; // by itself, with the usual length
    expect(following.bettingClosesAt - following.bettingOpensAt).toBeLessThan(3_500);
    expect(await ledgerMismatches()).toEqual([]);
  }, 30_000);

  it('opens betting in a room that waits for players when an administrator starts the game', async () => {
    const room = await makeRoom({ ...FAST, minPlayers: 2 });
    const { port } = await boot();
    const [a, boss] = [await player(), await admin()];
    const s = open(port, a.token);
    await call(s, 'room:join', { roomId: room.id });
    const { roundId } = await once(s, 'game:timer', (t: any) => t.status === 'WAITING');
    const started = once(s, 'game:round-start');
    const reply = await fetch(`http://localhost:${port}/api/v1/admin/control/${roundId}/start`, { method: 'POST', headers: { Authorization: `Bearer ${boss.token}` } });
    expect(reply.status).toBe(200);
    expect((await started).round).toMatchObject({ id: roundId, status: 'BETTING_OPEN' });
    await once(s, 'game:result');
  });

  it('pays double when an administrator chose the double bonus picture', async () => {
    const room = await makeRoom();
    const { port } = await boot();
    const a = await player();
    const s = open(port, a.token);
    const started = once(s, 'game:round-start');
    await call(s, 'room:join', { roomId: room.id });
    const { round } = await started;
    await prisma.gameRound.update({ where: { id: round.id }, data: { adminNumber: 3, adminPicture: 3 } });
    await bet(s, round.id, 3, 1);
    const [win, result, completed] = [once(s, 'player:notification', (n: any) => n.type === 'WIN'), once(s, 'game:result'), once(s, 'game:round-completed')];
    expect((await result).round.result).toMatchObject({ picture: 3, pictureByAdmin: true });
    expect((await win).reward).toBe(18);
    await completed;
    expect(await balanceOf(a.id)).toBe(9_999); // nothing is paid before Take
    await call(s, 'reward:collect');
    expect(await balanceOf(a.id)).toBe(10_017);
    expect(await ledgerMismatches()).toEqual([]);
    await expect(prisma.gameResult.update({ where: { roundId: round.id }, data: { picture: 1 } })).rejects.toThrow(/cannot be changed/);
  });

  it('runs every state in order, shares one result and pays privately', async () => {
    const room = await makeRoom();
    const { port } = await boot();
    const [a, b] = [await player(), await player()];
    const [sa, sb] = [open(port, a.token), open(port, b.token)];
    const seen: string[] = [];
    const privateToB: unknown[] = [];
    for (const [event, name] of [['game:round-start', 'BETTING_OPEN'], ['game:betting-closed', 'BETTING_LOCKED'], ['game:spin', 'SPINNING'], ['game:result', 'RESULT_DECLARED'], ['game:round-completed', 'COMPLETED']] as const) {
      sa.on(event, (e) => {
        expect(e.round.status).toBe(name);
        seen.push(name);
      });
    }
    sb.on('wallet:update', (w) => privateToB.push(w));
    const startA = once(sa, 'game:round-start');
    const startB = once(sb, 'game:round-start');
    const timers = [once(sa, 'game:timer', (t: any) => t.status === 'BETTING_OPEN'), once(sb, 'game:timer', (t: any) => t.status === 'BETTING_OPEN')];
    const events = ['game:betting-closed', 'game:spin', 'game:result', 'game:round-completed'].map((e) => once(sa, e));
    const resultB = once(sb, 'game:result');
    await Promise.all([call(sa, 'room:join', { roomId: room.id }), call(sb, 'room:join', { roomId: room.id })]);

    const [ra, rb] = await Promise.all([startA, startB]);
    expect(ra.round.id).toBe(rb.round.id);
    expect(ra.round.result).toBeNull();
    const [ta, tb] = await Promise.all(timers);
    expect(ta.endsAt).toBe(tb.endsAt);

    for (let n = 0; n < 10; n++) await bet(sa, ra.round.id, n, 10); // covers all numbers: certain win of 90
    expect(await balanceOf(a.id)).toBe(9_900);

    const [closed, spin, result, completed] = await Promise.all(events);
    expect(closed.round.result).toBeNull();
    await expect(bet(sa, ra.round.id, 1, 10)).rejects.toMatchObject({ code: expect.stringMatching(/BETTING_CLOSED/) });
    expect((await resultB).winningNumber).toBe(result.winningNumber);
    expect(spin.round.result.winningNumber).toBe(result.winningNumber);
    expect(spin.round.result.finalAngle).toBe(result.winningNumber * 36);
    expect(seen.slice(0, 5)).toEqual(['BETTING_OPEN', 'BETTING_LOCKED', 'SPINNING', 'RESULT_DECLARED', 'COMPLETED']);

    const { revealedSeed, commitment, id } = completed.round;
    expect(commitment).toBe(ra.round.commitment);
    expect(commit(revealedSeed, id)).toBe(commitment);
    expect(deriveResult(revealedSeed, id)).toBe(result.winningNumber);

    expect(await call(sa, 'reward:collect')).toEqual({ collected: 90, balance: 9_990 });
    expect(privateToB).toEqual([]);
    expect(JSON.stringify(result)).not.toContain('balance');
  });

  it('keeps an untaken reward through later rounds and a reconnect, takes no bet meanwhile, and Take pays it once', async () => {
    const room = await makeRoom();
    const { port } = await boot();
    const p = await player();
    const s = open(port, p.token);
    let start = once(s, 'game:round-start');
    await call(s, 'room:join', { roomId: room.id });
    let won = '';
    for (let i = 0; i < 2; i++) {
      const { round } = await start;
      const done = once(s, 'game:round-completed');
      if (i === 0) start = once(s, 'game:round-start', (e: any) => e.round.id !== round.id);
      const placed = call(s, 'bet:place', { roundId: round.id, selections: Array.from({ length: 10 }, (_, number) => ({ number, amount: 10 })), idempotencyKey: randomUUID() }).then((q) => call(s, 'bet:confirm', { betId: q.id }));
      if (i === 0) {
        won = round.id;
        await placed;
      } else await expect(placed).rejects.toMatchObject({ code: 'WIN_NOT_TAKEN' });
      await done;
    }
    expect(await balanceOf(p.id)).toBe(9_900);
    s.disconnect();
    const again = open(port, p.token);
    expect(await call(again, 'room:join', { roomId: room.id })).toMatchObject({ balance: 9_900, pendingReward: { roundId: won, amount: 90 } });
    const update = once(again, 'wallet:update');
    expect(await call(again, 'reward:collect')).toEqual({ collected: 90, balance: 9_990 });
    expect(await update).toMatchObject({ reason: 'REWARD', amount: 90 });
    expect(await call(again, 'reward:collect')).toEqual({ collected: 0, balance: 9_990 });
    expect((await call(again, 'game:request-state')).pendingReward).toBeNull();
    expect(await ledgerMismatches()).toEqual([]);
  });

  it('restores bets, balance and round after a reconnect', async () => {
    const room = await makeRoom({ ...FAST, bettingMs: 5000 });
    const { port } = await boot();
    const p = await player();
    const s1 = open(port, p.token);
    const start = once(s1, 'game:round-start');
    await call(s1, 'room:join', { roomId: room.id });
    const { round } = await start;
    await bet(s1, round.id, 6, 500);
    s1.disconnect();
    const s2 = open(port, p.token);
    const state = await call(s2, 'room:join', { roomId: room.id });
    expect(state).toMatchObject({ balance: 9_500, round: { id: round.id, status: 'BETTING_OPEN' } });
    expect(state.myBets[0].selections).toMatchObject([{ number: 6, amount: 500 }]);
  });

  it('waits while nobody is in the room', async () => {
    const room = await makeRoom();
    await boot();
    await new Promise((r) => setTimeout(r, 1500));
    expect(await prisma.gameRound.findMany({ where: { roomId: room.id }, select: { status: true } })).toEqual([{ status: 'WAITING' }]);
  });
});

describe('recovery and coordination', () => {
  it('finishes an interrupted round after a server restart', async () => {
    const room = await makeRoom({ ...FAST, bettingMs: 2500 });
    const first = await boot();
    const p = await player();
    const s = open(first.port, p.token);
    const start = once(s, 'game:round-start');
    await call(s, 'room:join', { roomId: room.id });
    const { round } = await start;
    for (let n = 0; n < 10; n++) await bet(s, round.id, n, 100);
    await first.stop();
    servers = [];
    await new Promise((r) => setTimeout(r, 2000)); // betting deadline passes while everything is down
    expect((await prisma.gameRound.findUniqueOrThrow({ where: { id: round.id } })).status).toBe('BETTING_OPEN');

    await boot();
    await expect.poll(async () => (await prisma.gameRound.findUniqueOrThrow({ where: { id: round.id } })).status, { timeout: 10_000 }).toBe('COMPLETED');
    expect(await collectRewards(p.id)).toEqual({ collected: 900, balance: 9_900 });
    expect(await ledgerMismatches()).toEqual([]);
  });

  it('two instances share rooms: one result per round, events reach both, failover works', async () => {
    const room = await makeRoom();
    const [one, two] = [await boot(), await boot()];
    const [a, b] = [await player(), await player()];
    const [sa, sb] = [open(one.port, a.token), open(two.port, b.token)];
    const ra = once(sa, 'game:result');
    const rb = once(sb, 'game:result');
    await Promise.all([call(sa, 'room:join', { roomId: room.id }), call(sb, 'room:join', { roomId: room.id })]);
    const [x, y] = await Promise.all([ra, rb]);
    expect(x.round.id).toBe(y.round.id);
    expect(x.winningNumber).toBe(y.winningNumber);

    const next = once(sb, 'game:result', (r: any) => r.round.id !== x.round.id);
    await one.stop();
    servers = [two];
    await next;
    const rounds = await prisma.gameRound.findMany({ where: { roomId: room.id }, orderBy: { roundNumber: 'asc' }, include: { result: true } });
    expect(rounds.map((r) => r.roundNumber)).toEqual(rounds.map((_, i) => i + 1));
    expect(await prisma.gameResult.count()).toBe(rounds.filter((r) => r.result).length);
  });
});
