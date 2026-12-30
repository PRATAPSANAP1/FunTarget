// Local PostgreSQL and Redis without Docker or a system install. Data lives in .dev/.
// Not for production: use RDS and a managed Redis there (docs/DEPLOYMENT.md).
import EmbeddedPostgres from 'embedded-postgres';
import { spawn, spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createConnection } from 'node:net';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const dev = join(root, '.dev');
const envFile = join(root, 'backend', '.env');
const PG_PORT = 55432;
const REDIS_PORT = 56379;

const secret = (bytes = 32) => randomBytes(bytes).toString('hex');

function ensureEnv() {
  if (existsSync(envFile)) return;
  let env = readFileSync(join(root, 'backend', '.env.example'), 'utf8');
  const set = (key, value) => (env = env.replace(new RegExp(`^${key}=.*$`, 'm'), () => `${key}=${value}`));
  set('DATABASE_URL', `postgresql://funtarget:${secret(12)}@localhost:${PG_PORT}/funtarget?connection_limit=15`);
  set('REDIS_URL', `redis://localhost:${REDIS_PORT}`);
  set('JWT_SECRET', secret());
  set('SEED_ENCRYPTION_KEY', secret());
  set('RATE_LIMIT_SCALE', '50'); // local test runs all come from one address
  set('ADMIN_EMAIL', 'admin@funtarget.local');
  set('ADMIN_PASSWORD', secret(8));
  writeFileSync(envFile, env);
  console.log('Created backend/.env with random local secrets (admin login is in that file).');
}

const listening = (port) =>
  new Promise((resolve) => {
    const s = createConnection({ port, host: '127.0.0.1' });
    s.once('connect', () => (s.destroy(), resolve(true)));
    s.once('error', () => resolve(false));
  });

const pidAlive = (file) => {
  try {
    process.kill(Number(readFileSync(file, 'utf8').split(/\r?\n/)[0]), 0);
    return true;
  } catch {
    return false;
  }
};

/** True if our own server is already up. Never adopts a server that belongs to something else. */
async function alreadyRunning(name, port, pidFile) {
  if (!(await listening(port))) return false;
  if (pidAlive(pidFile)) return true;
  throw new Error(`Port ${port} is used by another program, so ${name} was not started. Free the port, or change it here and in backend/.env.`);
}

function findRedis() {
  if (process.env.REDIS_SERVER) return process.env.REDIS_SERVER;
  const bundled = join(dev, 'redis', 'Redis-8.12.2-Windows-x64-msys2', 'redis-server.exe');
  if (existsSync(bundled)) return bundled;
  if (spawnSync('redis-server', ['--version']).status === 0) return 'redis-server';
  throw new Error('redis-server not found. Install Redis, or set REDIS_SERVER to its path (see README).');
}

export async function startServices() {
  mkdirSync(dev, { recursive: true });
  ensureEnv();
  const url = new URL(readFileSync(envFile, 'utf8').match(/^DATABASE_URL=(.*)$/m)[1].trim());
  const stops = [];

  const databaseDir = join(dev, 'postgres');
  if (!(await alreadyRunning('PostgreSQL', PG_PORT, join(databaseDir, 'postmaster.pid')))) {
    const pg = new EmbeddedPostgres({
      databaseDir,
      user: url.username,
      password: url.password,
      port: PG_PORT,
      persistent: true,
      initdbFlags: ['--encoding=UTF8', '--locale=C'],
      onLog: () => {},
      onError: (e) => e && console.error('[postgres]', String(e)),
    });
    const fresh = !existsSync(join(databaseDir, 'PG_VERSION'));
    if (fresh) await pg.initialise();
    await pg.start();
    if (fresh) {
      await pg.createDatabase('funtarget');
    }
    stops.push(() => pg.stop());
  }
  const redisPid = join(dev, 'redis.pid');
  if (!(await alreadyRunning('Redis', REDIS_PORT, redisPid))) {
    const redis = spawn(findRedis(), ['--port', String(REDIS_PORT), '--bind', '127.0.0.1', '--save', '', '--appendonly', 'no'], { cwd: dev, stdio: 'ignore' });
    writeFileSync(redisPid, String(redis.pid));
    stops.push(() => redis.kill());
    for (let i = 0; i < 50 && !(await listening(REDIS_PORT)); i++) await new Promise((r) => setTimeout(r, 100));
  }
  console.log(`PostgreSQL ready on ${PG_PORT}, Redis ready on ${REDIS_PORT}.`);
  return async () => {
    for (const stop of stops.reverse()) await stop();
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const stop = await startServices();
  const quit = () => stop().finally(() => process.exit(0));
  process.on('SIGINT', quit);
  process.on('SIGTERM', quit);
  setInterval(() => {}, 1 << 30);
}
