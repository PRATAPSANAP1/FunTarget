import { randomUUID } from 'node:crypto';
import { io as connect, type Socket } from 'socket.io-client';
import { prisma } from '../src/lib/db.js';
import { redis } from '../src/lib/redis.js';
import { createPlayer } from '../src/modules/auth.js';
import { signAccessToken } from '../src/modules/tokens.js';
import { seedReferenceData } from '../src/seed-data.js';
import { INITIAL_GAME_CONFIG, type GameConfig } from '../src/game/rules.js';
import { STARTING_BALANCE_KEY } from '../src/game/settings.js';
import { commit, createSeed, encryptSeed } from '../src/game/fairness.js';

export async function resetData() {
  await redis.flushdb();
  // TRUNCATE skips the append-only row triggers.
  await prisma.$executeRaw`TRUNCATE users, game_rooms, audit_logs, system_settings, achievements, admin_roles CASCADE`;
  await seedReferenceData();
  await prisma.systemSetting.update({ where: { key: STARTING_BALANCE_KEY }, data: { value: 10_000 } }); // round numbers for the tests
  await prisma.gameRoom.updateMany({ data: { status: 'CLOSED' } });
}

let n = 0;
export async function player(balance = 10_000) {
  const name = `p${++n}_${randomUUID().slice(0, 6)}`;
  const user = await createPlayer({ email: `${name}@test.local`, username: name, passwordHash: 'unused' });
  if (balance !== 10_000) await prisma.wallet.update({ where: { userId: user.id }, data: { balance } });
  return { id: user.id, token: await signAccessToken(user.id) };
}

export async function admin(role = 'SUPER_ADMIN') {
  const p = await player();
  const r = await prisma.adminRole.findUniqueOrThrow({ where: { name: role } });
  await prisma.adminUser.create({ data: { userId: p.id, roleId: r.id } });
  return p;
}

export const FAST: Partial<GameConfig> = { bettingMs: 1500, lockMs: 200, spinMs: 500, resultMs: 600, bonusChance: 0 };

export const makeRoom = (config: Partial<GameConfig> = FAST, extra: object = {}) =>
  prisma.gameRoom.create({ data: { name: `Room ${randomUUID().slice(0, 8)}`, category: 'STANDARD', config, ...extra } });

/** A round opened directly in the database, for tests that do not need the engine. */
export async function openRound(roomId: string, bettingMs = 60_000, config: Partial<GameConfig> = {}, roundNumber = 1) {
  const id = randomUUID();
  const seed = createSeed();
  return prisma.gameRound.create({
    data: {
      id, roomId, roundNumber, status: 'BETTING_OPEN', config: { ...INITIAL_GAME_CONFIG, ...config },
      commitment: commit(seed, id), encryptedSeed: encryptSeed(seed, id),
      bettingOpensAt: new Date(), bettingClosesAt: new Date(Date.now() + bettingMs),
    },
  });
}

export const seat = (roomId: string, userId: string) => prisma.roomMember.create({ data: { roomId, userId } });
export const balanceOf = async (userId: string) => Number((await prisma.wallet.findUniqueOrThrow({ where: { userId } })).balance);

/** The core money invariant: every balance equals the sum of its ledger. */
export async function ledgerMismatches() {
  return prisma.$queryRaw<unknown[]>`
    SELECT w.user_id, w.balance, sum(t.amount) FROM wallets w JOIN wallet_transactions t ON t.wallet_id = w.id
    GROUP BY w.id HAVING w.balance <> sum(t.amount)`;
}

export function client(port: number, token: string) {
  const socket = connect(`http://127.0.0.1:${port}`, { auth: { token }, transports: ['websocket'], reconnection: false, forceNew: true });
  return socket;
}

export async function call<T = any>(socket: Socket, event: string, body: object = {}): Promise<T> {
  const reply = await socket.timeout(10_000).emitWithAck(event, body);
  if (!reply.ok) throw Object.assign(new Error(reply.error.message), { code: reply.error.code });
  return reply.data;
}

export const once = <T = any>(socket: Socket, event: string, match: (v: T) => boolean = () => true, ms = 12_000) =>
  new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`timed out waiting for ${event}`)), ms);
    const handler = (v: T) => {
      if (!match(v)) return;
      clearTimeout(timer);
      socket.off(event, handler);
      resolve(v);
    };
    socket.on(event, handler);
  });
