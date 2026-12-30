import { existsSync, readFileSync } from 'node:fs';

/** TEST_* variables win (CI); otherwise the local backend/.env server is reused with separate databases. */
function base() {
  const file = new URL('../.env', import.meta.url);
  const env = existsSync(file) ? readFileSync(file, 'utf8') : '';
  const read = (key: string) => env.match(new RegExp(`^${key}=(.*)$`, 'm'))?.[1]?.trim();
  const db = process.env.TEST_DATABASE_URL ?? read('DATABASE_URL');
  const redis = process.env.TEST_REDIS_URL ?? read('REDIS_URL');
  if (!db || !redis) throw new Error('Set TEST_DATABASE_URL and TEST_REDIS_URL, or run `npm run services` first.');
  return { db, redis };
}

export const WORKERS = 4;

export function databaseUrl(worker: number | 'template') {
  const url = new URL(base().db);
  url.pathname = `/funtarget_test_${worker}`;
  url.search = '?connection_limit=10';
  return url.toString();
}
export const adminUrl = () => base().db;

export function workerEnv(worker: number) {
  const redis = new URL(base().redis);
  redis.pathname = `/${worker}`;
  return {
    NODE_ENV: 'test',
    LOG_LEVEL: 'silent',
    DATABASE_URL: databaseUrl(worker),
    REDIS_URL: redis.toString(),
    JWT_SECRET: 'test-only-secret-test-only-secret-000',
    SEED_ENCRYPTION_KEY: '0'.repeat(63) + '1',
    CORS_ORIGINS: 'http://localhost:5173',
    RATE_LIMIT_SCALE: '1000',
  };
}
