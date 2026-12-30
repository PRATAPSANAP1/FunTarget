import type { GameRoom } from '@prisma/client';
import { prisma } from '../lib/db.js';
import { gameConfigSchema, INITIAL_GAME_CONFIG, INITIAL_STARTING_BALANCE, type GameConfig } from './rules.js';

export const GAME_DEFAULTS_KEY = 'game.defaults';
export const STARTING_BALANCE_KEY = 'players.startingBalance';

export async function getGameDefaults(): Promise<GameConfig> {
  const row = await prisma.systemSetting.findUnique({ where: { key: GAME_DEFAULTS_KEY } });
  return row ? gameConfigSchema.parse({ maxBetPerNumber: INITIAL_GAME_CONFIG.maxBetPerNumber, bonusChance: INITIAL_GAME_CONFIG.bonusChance, ...(row.value as object) }) : INITIAL_GAME_CONFIG;
}

export async function getStartingBalance(): Promise<number> {
  const row = await prisma.systemSetting.findUnique({ where: { key: STARTING_BALANCE_KEY } });
  return typeof row?.value === 'number' ? row.value : INITIAL_STARTING_BALANCE;
}

export async function resolveRoomConfig(room: Pick<GameRoom, 'config'>): Promise<GameConfig> {
  return gameConfigSchema.parse({ ...(await getGameDefaults()), ...(room.config as object) });
}
