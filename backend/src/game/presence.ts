import { redis } from '../lib/redis.js';

/** A player counts as online for this long after their last heartbeat (clients send one every 10s). */
export const ONLINE_MS = 25_000;
/** After this long without a heartbeat the engine frees the player's seat. */
export const SEAT_TTL_MS = 60_000;

const ONLINE = 'presence:online';
const roomKey = (roomId: string) => `presence:room:${roomId}`;

export async function touch(userId: string, roomId?: string) {
  const now = Date.now();
  const p = redis.pipeline().zadd(ONLINE, now, userId);
  if (roomId) p.zadd(roomKey(roomId), now, userId);
  await p.exec();
}

export async function leaveRoomPresence(userId: string, roomId: string) {
  await redis.zrem(roomKey(roomId), userId);
}

export async function goOffline(userId: string) {
  await redis.zrem(ONLINE, userId);
}

export const onlineInRoom = (roomId: string) => redis.zrangebyscore(roomKey(roomId), Date.now() - ONLINE_MS, '+inf');
export const countInRoom = (roomId: string) => redis.zcount(roomKey(roomId), Date.now() - ONLINE_MS, '+inf');
export const countOnline = () => redis.zcount(ONLINE, Date.now() - ONLINE_MS, '+inf');

/** Everyone whose seat is still held, including players in the reconnect grace period. */
export async function seatedInRoom(roomId: string): Promise<string[]> {
  const cutoff = Date.now() - SEAT_TTL_MS;
  await redis.zremrangebyscore(roomKey(roomId), '-inf', cutoff);
  await redis.zremrangebyscore(ONLINE, '-inf', cutoff);
  return redis.zrange(roomKey(roomId), 0, -1);
}
