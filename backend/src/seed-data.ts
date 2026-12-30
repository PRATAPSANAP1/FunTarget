import type { Prisma } from '@prisma/client';
import { INITIAL_GAME_CONFIG, INITIAL_STARTING_BALANCE } from './game/rules.js';
import { GAME_DEFAULTS_KEY, STARTING_BALANCE_KEY } from './game/settings.js';
import { prisma } from './lib/db.js';
import { PERMISSIONS } from './modules/middleware.js';

const achievements = [
  ['first-round', 'First Spin', 'Play your first round.', 'sparkles', 'roundsPlayed', 1],
  ['rounds-50', 'Regular', 'Play 50 rounds.', 'repeat', 'roundsPlayed', 50],
  ['rounds-500', 'Wheel Veteran', 'Play 500 rounds.', 'medal', 'roundsPlayed', 500],
  ['first-win', 'On Target', 'Win your first round.', 'target', 'wins', 1],
  ['wins-25', 'Sharp Eye', 'Win 25 rounds.', 'eye', 'wins', 25],
  ['streak-3', 'Hot Hand', 'Win 3 rounds in a row.', 'flame', 'bestStreak', 3],
  ['reward-5000', 'Big Hit', 'Collect 5,000 coins in one round.', 'gem', 'biggestReward', 5000],
  ['total-100000', 'Gold Vault', 'Collect 100,000 coins in total.', 'vault', 'totalReward', 100000],
] as const;

/** Reference data. Safe to run on every deploy: existing rows, including admin edits, are left alone. */
export async function seedReferenceData() {
  const setting = (key: string, value: Prisma.InputJsonValue) => prisma.systemSetting.upsert({ where: { key }, create: { key, value }, update: {} });
  await setting(GAME_DEFAULTS_KEY, INITIAL_GAME_CONFIG);
  await setting(STARTING_BALANCE_KEY, INITIAL_STARTING_BALANCE);

  for (const [code, name, description, icon, metric, threshold] of achievements) {
    const data = { name, description, icon, metric, threshold };
    await prisma.achievement.upsert({ where: { code }, create: { code, ...data }, update: data });
  }

  const roles: [string, string[]][] = [
    ['SUPER_ADMIN', [...PERMISSIONS]],
    ['SUPPORT', ['dashboard.read', 'users.read', 'users.write', 'reports.read']],
  ];
  for (const [name, permissions] of roles) {
    await prisma.adminRole.upsert({ where: { name }, create: { name, permissions }, update: { permissions } });
  }

  if ((await prisma.gameRoom.count()) === 0) {
    await prisma.gameRoom.createMany({
      data: [
        { name: 'First Spin', category: 'BEGINNER', description: 'Small chips and a relaxed pace.', config: { chips: [1, 5, 10, 50, 100], maxBetPerRound: 1000, bettingMs: 40_000 } },
        { name: 'Gold Wheel', category: 'STANDARD', description: 'The classic table with every chip.' },
        { name: 'High Tower', category: 'ADVANCED', description: 'Big chips and a short countdown.', config: { chips: [100, 500, 1000, 5000], bettingMs: 20_000 } },
      ],
    });
  }
}
