import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes } from 'node:crypto';
import { config } from '../config.js';
import { BONUS_PICTURE } from './rules.js';

/*
 * Commit–reveal fairness.
 *
 *   seed       = 32 bytes from the OS CSPRNG, as hex
 *   commitment = SHA-256(`${seed}:${roundId}`)          published before betting opens
 *   result     = HMAC-SHA-256(seed, `${roundId}:${n}`)  first uint32, rejection-sampled into 0..9
 *   picture    = HMAC-SHA-256(seed, `${roundId}:picture`)  first uint32 as a percentage: below the room's
 *                bonusChance it is the double bonus, and the rest is shared equally by the other three
 *
 * This decides every round except those where an administrator chose the number (GameRound.adminNumber) or the picture (adminPicture).
 * Those are marked chosenByAdmin or pictureByAdmin and shown to players as such, because the seed does not prove them.
 */

const LIMIT = Math.floor(0x1_0000_0000 / 10) * 10;

export const createSeed = () => randomBytes(32).toString('hex');

export const commit = (seed: string, roundId: string) => createHash('sha256').update(`${seed}:${roundId}`).digest('hex');

export function deriveResult(seed: string, roundId: string): number {
  for (let n = 0; ; n++) {
    const value = createHmac('sha256', seed).update(`${roundId}:${n}`).digest().readUInt32BE(0);
    // Values at or above the largest multiple of 10 would bias low digits, so redraw.
    if (value < LIMIT) return value % 10;
  }
}

export function derivePicture(seed: string, roundId: string, bonusChance: number): number {
  const percent = (createHmac('sha256', seed).update(`${roundId}:picture`).digest().readUInt32BE(0) / 0x1_0000_0000) * 100;
  if (percent < bonusChance) return BONUS_PICTURE;
  return [1, 2, 4][Math.min(2, Math.floor(((percent - bonusChance) / (100 - bonusChance)) * 3))]!;
}

const key = Buffer.from(config.SEED_ENCRYPTION_KEY, 'hex');

export function encryptSeed(seed: string, roundId: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv).setAAD(Buffer.from(roundId));
  const body = Buffer.concat([cipher.update(seed, 'utf8'), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), body]).toString('base64');
}

export function decryptSeed(encrypted: string, roundId: string): string {
  const raw = Buffer.from(encrypted, 'base64');
  const decipher = createDecipheriv('aes-256-gcm', key, raw.subarray(0, 12)).setAAD(Buffer.from(roundId));
  decipher.setAuthTag(raw.subarray(12, 28));
  return decipher.update(raw.subarray(28), undefined, 'utf8') + decipher.final('utf8');
}
