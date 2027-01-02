import { randomUUID } from 'node:crypto';
import type { GameRoom } from '@prisma/client';
import type { Server } from 'socket.io';
import { systemLog } from '../lib/audit.js';
import { isUniqueViolation, prisma, transact } from '../lib/db.js';
import { logger } from '../lib/logger.js';
import { redis } from '../lib/redis.js';
import { commit, createSeed, decryptSeed, encryptSeed } from './fairness.js';
import { onlineInRoom, SEAT_TTL_MS, seatedInRoom } from './presence.js';
import { payoutFor, type GameConfig } from './rules.js';
import { settleRound } from './settlement.js';
import { resolveRoomConfig } from './settings.js';
import { comingResult, numberClosesAt, publicRound, type RoundWithResult } from './state.js';

const LOCK_TTL_MS = 5_000;
const FOLLOWER_POLL_MS = 1_000;
const WAITING_POLL_MS = 500;
/** How soon the players hear that an administrator started the game, or changed the number during the spin. */
const CHOICE_POLL_MS = 250;

// Extend/release only when we still own the lock.
const RENEW = `if redis.call('get', KEYS[1]) == ARGV[1] then return redis.call('pexpire', KEYS[1], ARGV[2]) else return 0 end`;
const RELEASE = `if redis.call('get', KEYS[1]) == ARGV[1] then return redis.call('del', KEYS[1]) else return 0 end`;

export const roomChannel = (roomId: string) => `room:${roomId}`;
export const userChannel = (userId: string) => `user:${userId}`;

const cfgOf = (r: RoundWithResult) => r.config as unknown as GameConfig;
const at = (msFromNow: number) => new Date(Date.now() + msFromNow);
/** A phase is timed from the end of the one before, so database delays do not add up and the cycle keeps its length. After an interruption it starts from now. */
const after = (previousEnd: Date | null, ms: number) => {
  const now = Date.now();
  const end = previousEnd?.getTime() ?? 0;
  return new Date((now - end < 1_000 ? end : now) + ms);
};

/**
 * Drives the rounds of one room.
 *
 * Every backend instance has a runner per room, but only the holder of the room's Redis lock acts.
 * The lock is an optimisation; correctness comes from Postgres. Each transition is a conditional
 * UPDATE on the expected status, so if two instances ever both believed they were leading,
 * one of them would update zero rows and reload.
 */
class RoomRunner {
  private readonly token = randomUUID();
  private readonly lockKey: string;
  private timer?: NodeJS.Timeout;
  private stopped = false;
  private leading = false;
  private lockCheckedAt = 0;
  private round: RoundWithResult | null = null;
  private previousRoundEnd: Date | null = null;
  private lastTimerSecond = -1;
  private lastPlayers = '';
  private lastPlayersAt = 0;
  private lastSweepAt = 0;
  private running: Promise<void> = Promise.resolve();

  constructor(
    public room: GameRoom,
    private readonly io: Server,
  ) {
    this.lockKey = `lock:room:${room.id}`;
  }

  start() {
    this.schedule(0);
  }

  async stop() {
    this.stopped = true;
    clearTimeout(this.timer);
    await this.running;
    if (this.leading) await redis.eval(RELEASE, 1, this.lockKey, this.token).catch(() => {});
  }

  private schedule(delay: number) {
    if (this.stopped) return;
    this.timer = setTimeout(() => {
      this.running = this.tick()
        .catch((err) => {
          logger.error({ err, roomId: this.room.id }, 'round engine tick failed');
          systemLog('engine.tick_failed', { roomId: this.room.id, message: String((err as Error).message).slice(0, 300) });
          this.round = null; // reload from the database: it is the source of truth
          return 1_000;
        })
        .then((next) => this.schedule(next));
    }, delay);
  }

  private async lead(): Promise<boolean> {
    const now = Date.now();
    if (this.leading && now - this.lockCheckedAt < LOCK_TTL_MS / 3) return true;
    const held = this.leading && (await redis.eval(RENEW, 1, this.lockKey, this.token, LOCK_TTL_MS)) === 1;
    const won = held || (await redis.set(this.lockKey, this.token, 'PX', LOCK_TTL_MS, 'NX')) === 'OK';
    if (won && !this.leading) this.round = null;
    this.leading = won;
    this.lockCheckedAt = now;
    return won;
  }

  /** Performs whatever is due and returns how long to wait before looking again. */
  private async tick(): Promise<number> {
    if (!(await this.lead())) return FOLLOWER_POLL_MS;
    await this.maintainPlayers();

    if (!this.round) this.lastTimerSecond = -1;
    this.round ??= await this.loadOrCreate();
    if (this.round) await this.followStart(this.round);
    const round = this.round;
    if (!round) return FOLLOWER_POLL_MS; // room not open and nothing left to finish

    const now = Date.now();
    switch (round.status) {
      case 'WAITING':
        return this.waiting(round);
      case 'BETTING_OPEN':
        if (now >= round.bettingClosesAt!.getTime()) return this.lockBetting(round);
        return Math.min(CHOICE_POLL_MS, this.emitTimer(round));
      case 'BETTING_LOCKED':
        if (now >= round.spinStartsAt!.getTime()) return this.spin(round);
        break;
      case 'SPINNING':
        if (now >= round.spinEndsAt!.getTime()) return this.declare(round);
        if (now < numberClosesAt(round) + 2 * CHOICE_POLL_MS) return this.followChoice(round);
        break;
      case 'RESULT_DECLARED':
        if (now >= round.completesAt!.getTime()) return this.complete(round);
        break;
      case 'COMPLETED':
        this.round = null;
        return 0;
    }
    return this.emitTimer(round);
  }

  private deadline(r: RoundWithResult): number | null {
    const d = { BETTING_OPEN: r.bettingClosesAt, BETTING_LOCKED: r.spinStartsAt, SPINNING: r.spinEndsAt, RESULT_DECLARED: r.completesAt };
    return d[r.status as keyof typeof d]?.getTime() ?? null;
  }

  private emitTimer(round: RoundWithResult): number {
    const now = Date.now();
    const endsAt = this.deadline(round);
    const remainingMs = endsAt === null ? null : Math.max(0, endsAt - now);
    const second = remainingMs === null ? Math.floor(now / 1000) : Math.ceil(remainingMs / 1000);
    if (second !== this.lastTimerSecond) {
      this.lastTimerSecond = second;
      // Carries id and status so a client that missed an event notices and asks for a snapshot.
      this.io.to(roomChannel(this.room.id)).emit('game:timer', { roundId: round.id, status: round.status, endsAt, remainingMs, serverTime: now });
    }
    if (remainingMs === null) return WAITING_POLL_MS;
    return Math.max(1, Math.min(remainingMs, remainingMs % 1000 || 1000));
  }

  private async loadOrCreate(): Promise<RoundWithResult | null> {
    const last = await prisma.gameRound.findFirst({
      where: { roomId: this.room.id },
      orderBy: { roundNumber: 'desc' },
      include: { result: true },
    });
    if (last && last.status !== 'COMPLETED') {
      const due = this.deadline(last);
      if (due !== null && Date.now() - due > 3_000) {
        systemLog('engine.round_recovered', { roomId: this.room.id, roundId: last.id, status: last.status, lateMs: Date.now() - due });
      }
      return last;
    }
    if (this.room.status !== 'OPEN') return null;
    return this.createRound((last?.roundNumber ?? 0) + 1);
  }

  private async createRound(roundNumber: number): Promise<RoundWithResult | null> {
    const id = randomUUID();
    const seed = createSeed();
    const config = await resolveRoomConfig(this.room);
    try {
      return await prisma.gameRound.create({
        data: { id, roomId: this.room.id, roundNumber, config, commitment: commit(seed, id), encryptedSeed: encryptSeed(seed, id) },
        include: { result: true },
      });
    } catch (err) {
      if (isUniqueViolation(err)) return null; // another instance created it; reload next tick
      throw err;
    }
  }

  /** If an administrator started the game, takes over the new time and tells the players. */
  private async followStart(round: RoundWithResult) {
    if (round.status !== 'WAITING' && round.status !== 'BETTING_OPEN') return;
    const now = await prisma.gameRound.findUniqueOrThrow({ where: { id: round.id }, include: { result: true } });
    if (now.status !== 'BETTING_OPEN' || now.bettingClosesAt?.getTime() === round.bettingClosesAt?.getTime()) return;
    this.round = now;
    this.lastTimerSecond = -1; // the next game:timer carries the new time
    if (round.status === 'WAITING') this.emit('game:round-start', now);
  }

  /** Conditionally moves the round on. Returns null, and drops local state, if someone else already did. */
  private async advance(round: RoundWithResult, data: Parameters<typeof prisma.gameRound.updateMany>[0]['data'], tx = prisma as Parameters<Parameters<typeof transact>[0]>[0]) {
    // The closing time is compared too: an administrator may have started the countdown again a moment ago.
    const { count } = await tx.gameRound.updateMany({ where: { id: round.id, status: round.status, bettingClosesAt: round.bettingClosesAt }, data });
    if (count === 0) return null;
    return tx.gameRound.findUniqueOrThrow({ where: { id: round.id }, include: { result: true } });
  }

  private emit(event: string, round: RoundWithResult, extra: object = {}) {
    this.lastTimerSecond = -1;
    this.io.to(roomChannel(this.room.id)).emit(event, { round: publicRound(round), serverTime: Date.now(), ...extra });
  }

  private async waiting(round: RoundWithResult): Promise<number> {
    if (this.room.status !== 'OPEN') return FOLLOWER_POLL_MS;
    const online = await onlineInRoom(this.room.id);
    // Config edited while idle: apply it now rather than one round late. Nobody can have bet yet.
    const config = await resolveRoomConfig(this.room);
    if (online.length < config.minPlayers) return this.emitTimer(round);
    this.round = await this.advance(round, { status: 'BETTING_OPEN', config, bettingOpensAt: after(this.previousRoundEnd, 0), bettingClosesAt: after(this.previousRoundEnd, config.bettingMs) });
    if (this.round) this.emit('game:round-start', this.round);
    return 0;
  }

  private async lockBetting(round: RoundWithResult): Promise<number> {
    this.round = await transact(async (tx) => {
      // The UPDATE waits for bets holding a shared lock on the round, so nothing is half-placed.
      const next = await this.advance(round, { status: 'BETTING_LOCKED', spinStartsAt: after(round.bettingClosesAt, cfgOf(round).lockMs) }, tx);
      if (next) await tx.bet.updateMany({ where: { roundId: round.id, status: 'PENDING' }, data: { status: 'CANCELLED' } });
      return next;
    });
    if (this.round) this.emit('game:betting-closed', this.round);
    return 0;
  }

  private async spin(round: RoundWithResult): Promise<number> {
    this.round = await this.advance(round, { status: 'SPINNING', spinEndsAt: after(round.spinStartsAt, cfgOf(round).spinMs), spinStartsAt: after(round.spinStartsAt, 0) });
    if (this.round) this.emit('game:spin', this.round);
    return 0;
  }

  /** While the wheel turns at full speed: if an administrator changed the number, tells the players' wheels where to stop now. */
  private async followChoice(round: RoundWithResult): Promise<number> {
    const { adminNumber } = await prisma.gameRound.findUniqueOrThrow({ where: { id: round.id }, select: { adminNumber: true } });
    if (adminNumber !== round.adminNumber) {
      this.round = { ...round, adminNumber };
      this.emit('game:spin', this.round);
    }
    return Math.min(CHOICE_POLL_MS, this.emitTimer(this.round!));
  }

  private async declare(round: RoundWithResult): Promise<number> {
    const settled = await transact(async (tx) => {
      const next = await this.advance(round, { status: 'RESULT_DECLARED', completesAt: after(round.spinEndsAt, cfgOf(round).resultMs) }, tx);
      if (!next) return null;
      // Read from the row just updated, so an administrator's choice is either in it or was refused. From here on the database lets nobody change it.
      const result = next.result ?? (await tx.gameResult.create({ data: { roundId: round.id, ...comingResult(next) } }));
      return { next: { ...next, result }, ...(await settleRound(tx, round.id, result.winningNumber, payoutFor(cfgOf(round).multipliers, result.picture))) };
    });
    this.round = settled?.next ?? null;
    if (!settled) return 0;

    const { winningNumber } = settled.next.result;
    this.emit('game:result', settled.next, { winningNumber });
    for (const o of settled.outcomes) {
      this.io.to(userChannel(o.userId)).emit('player:notification', {
        type: o.reward > 0 ? 'WIN' : 'LOSS',
        roundId: round.id,
        winningNumber,
        totalBet: o.totalBet,
        reward: o.reward,
      });
    }
    for (const a of settled.achievements) {
      this.io.to(userChannel(a.userId)).emit('player:notification', { type: 'ACHIEVEMENT', title: a.name, body: a.description });
    }
    return 0;
  }

  private async complete(round: RoundWithResult): Promise<number> {
    const done = await transact(async (tx) => {
      const next = await this.advance(round, { status: 'COMPLETED', completedAt: at(0) }, tx);
      if (!next) return null;
      const revealedSeed = decryptSeed(round.encryptedSeed, round.id);
      const result = await tx.gameResult.update({ where: { roundId: round.id }, data: { revealedSeed, revealedAt: new Date() } });
      return { ...next, result };
    });
    this.round = null;
    this.previousRoundEnd = round.completesAt;
    if (!done) return 0;

    this.emit('game:round-completed', done);
    return 0;
  }

  /** Publishes the player list when it changes and frees seats of players who never came back. */
  private async maintainPlayers() {
    const now = Date.now();
    if (now - this.lastPlayersAt < 1_000) return;
    this.lastPlayersAt = now;
    const online = (await onlineInRoom(this.room.id)).sort();
    const key = online.join();
    if (key !== this.lastPlayers) {
      this.lastPlayers = key;
      this.io.to(roomChannel(this.room.id)).emit('room:players', await playerList(this.room.id, online));
    }
    if (now - this.lastSweepAt > 10_000) {
      this.lastSweepAt = now;
      const seated = await seatedInRoom(this.room.id);
      await prisma.roomMember.updateMany({
        where: { roomId: this.room.id, leftAt: null, joinedAt: { lt: at(-SEAT_TTL_MS) }, userId: { notIn: seated } },
        data: { leftAt: new Date() },
      });
    }
  }
}

/** Public facts only: no balances or selections. */
export async function playerList(roomId: string, online?: string[]) {
  const ids = online ?? (await onlineInRoom(roomId));
  const profiles = await prisma.playerProfile.findMany({
    where: { userId: { in: ids } },
    select: { userId: true, displayName: true, avatar: true },
    orderBy: { displayName: 'asc' },
    take: 100,
  });
  return { roomId, count: ids.length, players: profiles };
}

export class GameEngine {
  private readonly runners = new Map<string, RoomRunner>();
  private timer?: NodeJS.Timeout;
  private stopped = false;

  constructor(private readonly io: Server) {}

  async start() {
    await this.refreshRooms();
    systemLog('engine.started', { rooms: this.runners.size, pid: process.pid });
  }

  private async refreshRooms() {
    try {
      // Non-open rooms keep a runner so a round in progress always finishes.
      const rooms = await prisma.gameRoom.findMany({
        where: { OR: [{ status: 'OPEN' }, { rounds: { some: { status: { notIn: ['WAITING', 'COMPLETED'] } } } }] },
      });
      const wanted = new Set(rooms.map((r) => r.id));
      for (const room of rooms) {
        const runner = this.runners.get(room.id);
        if (runner) runner.room = room;
        else if (!this.stopped) {
          const created = new RoomRunner(room, this.io);
          this.runners.set(room.id, created);
          created.start();
        }
      }
      for (const [id, runner] of this.runners) {
        if (!wanted.has(id)) {
          this.runners.delete(id);
          await runner.stop();
        }
      }
    } catch (err) {
      logger.error({ err }, 'could not refresh rooms');
    }
    if (!this.stopped) this.timer = setTimeout(() => void this.refreshRooms(), 2_000);
  }

  async stop() {
    this.stopped = true;
    clearTimeout(this.timer);
    await Promise.all([...this.runners.values()].map((r) => r.stop()));
    this.runners.clear();
  }
}
