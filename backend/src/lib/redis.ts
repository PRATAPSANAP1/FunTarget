import { Redis } from 'ioredis';
import { config } from '../config.js';
import { logger } from './logger.js';

function connect(name: string): Redis {
  const client = new Redis(config.REDIS_URL, { maxRetriesPerRequest: 3 });
  client.on('error', (err) => logger.error({ err: err.message, client: name }, 'redis error'));
  return client;
}

export const redis = connect('main');
export const redisSub = connect('sub');

/** Read-through JSON cache for expensive shared reads (leaderboards, lobby, dashboards). */
export async function cached<T>(key: string, ttlSec: number, load: () => Promise<T>): Promise<T> {
  const hit = await redis.get(`cache:${key}`);
  if (hit) return JSON.parse(hit) as T;
  const json = JSON.stringify(await load());
  await redis.set(`cache:${key}`, json, 'EX', ttlSec);
  return JSON.parse(json) as T;
}
