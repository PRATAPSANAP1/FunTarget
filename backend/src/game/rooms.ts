import { transact } from '../lib/db.js';
import { prisma } from '../lib/db.js';
import { AppError, conflict, forbidden, notFound } from '../lib/errors.js';
import { cached } from '../lib/redis.js';
import { countInRoom, leaveRoomPresence, touch } from './presence.js';
import { resolveRoomConfig } from './settings.js';
import { latestRound, publicRound, recentResults } from './state.js';

/** Seats the player, leaving any other room first: a player is in at most one room. */
export async function joinRoom(userId: string, roomId: string, accessCode?: string) {
  const left = await transact(async (tx) => {
    // Serialises joins to this room so capacity cannot be exceeded by a race.
    await tx.$queryRaw`SELECT id FROM game_rooms WHERE id = ${roomId}::uuid FOR NO KEY UPDATE`;
    const room = await tx.gameRoom.findUnique({ where: { id: roomId } });
    if (!room) throw notFound('Room');
    if (room.status !== 'OPEN') throw conflict('ROOM_UNAVAILABLE', 'This room is not open right now.');

    const membership = await tx.roomMember.findUnique({ where: { roomId_userId: { roomId, userId } } });
    if (!membership || membership.leftAt) {
      if (room.accessCode && !membership && room.accessCode !== accessCode?.trim().toUpperCase()) {
        throw new AppError(403, 'ACCESS_CODE_REQUIRED', accessCode ? 'That access code is not right.' : 'This room needs an access code.');
      }
      const seated = await tx.roomMember.count({ where: { roomId, leftAt: null } });
      if (seated >= room.capacity) throw conflict('ROOM_FULL', 'This room is full.');
    }
    const others = await tx.roomMember.findMany({ where: { userId, leftAt: null, roomId: { not: roomId } } });
    await tx.roomMember.updateMany({ where: { userId, leftAt: null, roomId: { not: roomId } }, data: { leftAt: new Date() } });
    await tx.roomMember.upsert({
      where: { roomId_userId: { roomId, userId } },
      create: { roomId, userId },
      update: membership?.leftAt ? { leftAt: null, joinedAt: new Date() } : {},
    });
    return others.map((m) => m.roomId);
  });
  await Promise.all(left.map((id) => leaveRoomPresence(userId, id)));
  await touch(userId, roomId);
}

/** Confirmed selections stay in play after leaving; rewards wait for the player to come back and press Take. */
export async function leaveRoom(userId: string, roomId: string) {
  await prisma.roomMember.updateMany({ where: { roomId, userId, leftAt: null }, data: { leftAt: new Date() } });
  await leaveRoomPresence(userId, roomId);
}

export async function assertMember(userId: string, roomId: string) {
  const m = await prisma.roomMember.findUnique({ where: { roomId_userId: { roomId, userId } } });
  if (!m || m.leftAt) throw forbidden('Join the room first.');
}

export async function currentRoomId(userId: string) {
  const m = await prisma.roomMember.findFirst({ where: { userId, leftAt: null }, orderBy: { joinedAt: 'desc' } });
  return m?.roomId ?? null;
}

async function roomSummary(room: Awaited<ReturnType<typeof prisma.gameRoom.findMany>>[number]) {
  const [players, seated, round, recent, cfg] = await Promise.all([
    countInRoom(room.id),
    prisma.roomMember.count({ where: { roomId: room.id, leftAt: null } }),
    latestRound(room.id),
    recentResults(room.id),
    resolveRoomConfig(room),
  ]);
  return {
    id: room.id,
    name: room.name,
    description: room.description,
    category: room.category,
    status: room.status,
    capacity: room.capacity,
    requiresCode: room.accessCode !== null,
    activePlayers: players,
    seatsTaken: seated,
    round: round && publicRound(round),
    recentResults: recent,
    chips: cfg.chips,
    multipliers: cfg.multipliers,
    bettingMs: cfg.bettingMs,
  };
}

/** Lobby data is identical for everyone, so it is briefly cached instead of rebuilt per viewer. */
export const listRooms = () =>
  cached('lobby', 2, async () => {
    const rooms = await prisma.gameRoom.findMany({ where: { status: { not: 'CLOSED' } }, orderBy: [{ category: 'asc' }, { name: 'asc' }] });
    return Promise.all(rooms.map(roomSummary));
  });

export async function getRoom(roomId: string) {
  const room = await prisma.gameRoom.findUnique({ where: { id: roomId } });
  if (!room) throw notFound('Room');
  return roomSummary(room);
}
