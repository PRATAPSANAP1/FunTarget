// Multiplayer load simulation: real sockets against two separate backend processes sharing one
// PostgreSQL database and Redis. Uses its own database, never the development data.
//   npm run loadtest            100 players, 4 rooms, 3 rounds
//   CLIENTS=300 ROUNDS=5 npm run loadtest
import { execFileSync, spawn, type ChildProcess } from 'node:child_process';
import { createRequire } from 'node:module';
import { PrismaClient } from '@prisma/client';
import type { Socket } from 'socket.io-client';
import { databaseUrl, workerEnv } from '../tests/test-env.js';

const CLIENTS = Number(process.env.CLIENTS ?? 100);
const ROOMS = Number(process.env.ROOMS ?? 4);
const ROUNDS = Number(process.env.ROUNDS ?? 3);
const DB = 9;
const PORTS = [4101, 4102];

const root = new PrismaClient();
await root.$executeRawUnsafe(`DROP DATABASE IF EXISTS funtarget_test_${DB} WITH (FORCE)`);
await root.$executeRawUnsafe(`CREATE DATABASE funtarget_test_${DB}`);
await root.$disconnect();
const env = { ...process.env, ...workerEnv(DB), LOG_LEVEL: 'error' };
Object.assign(process.env, env);
execFileSync(process.execPath, [createRequire(import.meta.url).resolve('prisma/build/index.js'), 'migrate', 'deploy'], { env: { ...env, DATABASE_URL: databaseUrl(DB) }, stdio: 'pipe' });

const { player, makeRoom, resetData, client, call, ledgerMismatches } = await import('../tests/helpers.js');
const { prisma } = await import('../src/lib/db.js');
const { redis, redisSub } = await import('../src/lib/redis.js');

const servers: ChildProcess[] = [];
const sockets: Socket[] = [];
const finish = async (code: number) => {
  sockets.forEach((s) => s.disconnect());
  servers.forEach((s) => s.kill());
  await prisma.$disconnect();
  redis.disconnect();
  redisSub.disconnect();
  process.exit(code);
};

await resetData();
const rooms = await Promise.all(Array.from({ length: ROOMS }, () => makeRoom({ bettingMs: 6000, lockMs: 500, spinMs: 2000, resultMs: 1500 }, { capacity: CLIENTS })));
const players: Awaited<ReturnType<typeof player>>[] = [];
for (let i = 0; i < CLIENTS; i += 10) players.push(...(await Promise.all(Array.from({ length: Math.min(10, CLIENTS - i) }, () => player()))));

for (const PORT of PORTS) {
  servers.push(spawn(process.execPath, ['--import', 'tsx', 'src/index.ts'], { env: { ...env, PORT: String(PORT) }, stdio: ['ignore', 'inherit', 'inherit'] }));
}
for (const port of PORTS) {
  for (let i = 0; ; i++) {
    if ((await fetch(`http://127.0.0.1:${port}/readyz`).catch(() => null))?.ok) break;
    if (i > 150) throw new Error(`backend on ${port} did not start`);
    await new Promise((r) => setTimeout(r, 100));
  }
}

const latency: Record<string, number[]> = { join: [], place: [], confirm: [], cancel: [], take: [], delivery: [] };
const errors = new Map<string, number>();
const results = new Map<string, Set<number>>(); // round -> winning numbers seen by clients
let resultEvents = 0;
const timed = async <T>(name: string, fn: () => Promise<T>) => {
  const t = performance.now();
  try {
    return await fn();
  } catch (err) {
    const key = `${name}: ${(err as { code?: string }).code ?? (err as Error).message}`;
    errors.set(key, (errors.get(key) ?? 0) + 1);
    return null;
  } finally {
    latency[name]!.push(performance.now() - t);
  }
};
const rand = (n: number) => Math.floor(Math.random() * n); // simulated player behaviour only

async function simulate(i: number) {
  const s = client(PORTS[i % PORTS.length]!, players[i]!.token);
  sockets.push(s);
  let done = 0;
  const finished = new Promise<void>((resolve) => {
    s.on('game:round-start', async (e) => {
      latency.delivery!.push(Date.now() - e.serverTime);
      await new Promise((r) => setTimeout(r, rand(4000)));
      await timed('take', () => call(s, 'reward:collect')); // no bets are taken while a win waits
      for (let b = 0; b < 1 + rand(3); b++) {
        const selections = [...new Set([rand(10), rand(10), rand(10)])].map((number) => ({ number, amount: [1, 5, 10, 50][rand(4)]! }));
        const quote: any = await timed('place', () => call(s, 'bet:place', { roundId: e.round.id, selections, idempotencyKey: crypto.randomUUID() }));
        if (quote) await timed('confirm', () => call(s, 'bet:confirm', { betId: quote.id }));
        if (rand(5) === 0) await timed('cancel', () => call(s, 'bet:cancel', { roundId: e.round.id, number: selections[0]!.number }));
      }
    });
    s.on('game:result', (e) => {
      latency.delivery!.push(Date.now() - e.serverTime);
      resultEvents++;
      results.set(e.round.id, (results.get(e.round.id) ?? new Set()).add(e.winningNumber));
    });
    s.on('game:round-completed', () => ++done >= ROUNDS && resolve());
  });
  const beat = setInterval(() => s.emit('player:heartbeat'), 10_000);
  await timed('join', () => call(s, 'room:join', { roomId: rooms[i % ROOMS]!.id }));
  await finished;
  s.off('game:round-start'); // no bets while leaving
  await timed('take', () => call(s, 'reward:collect'));
  clearInterval(beat);
  s.disconnect();
}

console.log(`${CLIENTS} players, ${ROOMS} rooms, ${ROUNDS} rounds, ${PORTS.length} backend processes`);
const deadline = setTimeout(() => (console.error('FAILED: timed out'), void finish(1)), ROUNDS * 14_000 + 25_000);
const started = Date.now();
await Promise.all(players.map((_, i) => simulate(i)));
clearTimeout(deadline);

const pct = (xs: number[], p: number) => [...xs].sort((a, b) => a - b)[Math.min(xs.length - 1, Math.floor(xs.length * p))] ?? 0;
console.log(`\nfinished in ${((Date.now() - started) / 1000).toFixed(1)}s`);
console.table(Object.fromEntries(Object.entries(latency).map(([k, v]) => [k, { count: v.length, 'p50 ms': Math.round(pct(v, 0.5)), 'p95 ms': Math.round(pct(v, 0.95)), 'p99 ms': Math.round(pct(v, 0.99)), 'max ms': Math.round(pct(v, 1)) }])));

const checks = {
  'no failed requests': errors.size === 0,
  'every client received every result': resultEvents >= CLIENTS * ROUNDS,
  'all clients saw the same result per round': [...results.values()].every((s) => s.size === 1),
  'every balance equals its ledger': (await ledgerMismatches()).length === 0,
  'no confirmed bet left unsettled in finished rounds': (await prisma.bet.count({ where: { status: 'CONFIRMED', round: { status: 'COMPLETED' } } })) === 0,
  'every reward was paid on Take': (await prisma.gameHistory.count({ where: { reward: { gt: 0 }, collectedAt: null, round: { status: 'COMPLETED' } } })) === 0,
};
if (errors.size) console.log('errors:', Object.fromEntries(errors));
for (const [name, ok] of Object.entries(checks)) console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}`);
await finish(Object.values(checks).every(Boolean) ? 0 : 1);
