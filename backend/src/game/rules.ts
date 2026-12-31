import { z } from 'zod';

/** Segment order, clockwise from the pointer when the wheel is at 0 degrees. */
export const WHEEL_ORDER = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9] as const;
const SEGMENT_DEGREES = 360 / WHEEL_ORDER.length;

/** Counter-clockwise wheel rotation, in degrees, that puts `winningNumber` under the pointer. */
export function finalAngleFor(winningNumber: number): number {
  const index = WHEEL_ORDER.indexOf(winningNumber as (typeof WHEEL_ORDER)[number]);
  if (index < 0) throw new Error(`No wheel segment for ${winningNumber}`);
  return index * SEGMENT_DEGREES;
}

const multiplier = z
  .number()
  .min(1)
  .max(1000)
  .refine((v) => Math.abs(v * 100 - Math.round(v * 100)) < 1e-6, 'Multipliers can have at most 2 decimals.');

export const gameConfigSchema = z.object({
  bettingMs: z.number().int().min(1000).max(600_000),
  lockMs: z.number().int().min(200).max(30_000),
  spinMs: z.number().int().min(500).max(30_000),
  resultMs: z.number().int().min(500).max(60_000),
  minPlayers: z.number().int().min(1).max(1000),
  chips: z
    .array(z.number().int().min(1).max(1_000_000))
    .min(1)
    .max(12)
    .refine((c) => new Set(c).size === c.length, 'Chip values must be different from each other.')
    .transform((c) => [...c].sort((a, b) => a - b)),
  /** Reward multiplier for each number 0-9. The reward includes the original selection amount. */
  multipliers: z.array(multiplier).length(10),
  maxBetPerRound: z.number().int().min(1).max(1_000_000_000),
  /** Most coins one player may have on one number in a round. */
  maxBetPerNumber: z.number().int().min(1).max(1_000_000_000),
  /** Percent of random rounds in which the ball stops on the double bonus picture. */
  bonusChance: z.number().int().min(0).max(100),
});

export type GameConfig = z.infer<typeof gameConfigSchema>;

export const roomConfigSchema = gameConfigSchema.partial();

/** First-boot values only. The live values are in system_settings and editable by admins. */
export const INITIAL_GAME_CONFIG: GameConfig = {
  // One minute in all. The table's clock shows 0 when the wheel starts, 52 when it stops and 10 when betting closes.
  bettingMs: 35_000,
  lockMs: 10_000,
  spinMs: 8_000,
  resultMs: 7_000, // the winner's Take button blinks from 52 until betting opens on 45
  minPlayers: 1,
  chips: [1, 5, 10, 50, 100, 500, 1000, 5000],
  multipliers: Array(10).fill(9),
  maxBetPerRound: 100_000,
  maxBetPerNumber: 5_000,
  bonusChance: 10,
};

/** Rounds and settings saved before the per-number limit existed do not have one. */
export const numberLimit = (cfg: Partial<GameConfig>) => cfg.maxBetPerNumber ?? INITIAL_GAME_CONFIG.maxBetPerNumber;

/** Rounds and settings saved before the pictures counted do not have a chance. */
export const bonusChance = (cfg: Partial<GameConfig>) => cfg.bonusChance ?? INITIAL_GAME_CONFIG.bonusChance;

/** The centre ball's pictures: 1 coins, 2 wooden chest, 3 double bonus, 4 silver chest. */
export const BONUS_PICTURE = 3;
const BONUS_FACTOR = 2;

/** What each number pays when the ball stops on this picture. */
export const payoutFor = (multipliers: number[], picture: number | null) => (picture === BONUS_PICTURE ? multipliers.map((m) => m * BONUS_FACTOR) : multipliers);

export const INITIAL_STARTING_BALANCE = 50_000;

/** Whole-coin reward, rounded down. Works in hundredths so 1.1 * 10 is exactly 11. */
export function rewardFor(amount: bigint, multiplierValue: number): bigint {
  return (amount * BigInt(Math.round(multiplierValue * 100))) / 100n;
}

export interface Selection {
  number: number;
  amount: bigint;
}

export function scoreSelections(selections: Selection[], winningNumber: number, multipliers: number[]): bigint {
  let reward = 0n;
  for (const s of selections) {
    if (s.number === winningNumber) reward += rewardFor(s.amount, multipliers[winningNumber]!);
  }
  return reward;
}

const gcd = (a: number, b: number): number => (b ? gcd(b, a % b) : a);

/** Whether an amount could have been built from the available chips. */
export function isChipAmount(amount: number, chips: number[]): boolean {
  return amount >= Math.min(...chips) && amount % chips.reduce(gcd) === 0;
}
