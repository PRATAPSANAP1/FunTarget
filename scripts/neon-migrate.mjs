// Applies migrations and the reference data (rooms, settings, roles) to the Neon database in .env.local.
// Migrations need the direct connection, not the pooled one. No administrator is created here.
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseEnv } from 'node:util';

const root = fileURLToPath(new URL('..', import.meta.url));
const backend = join(root, 'backend');
const read = (file) => (existsSync(file) ? parseEnv(readFileSync(file, 'utf8')) : {});
const neon = { ...read(join(root, '.env.local')), ...process.env };
const url = neon.DATABASE_URL_UNPOOLED;
if (!url) throw new Error('DATABASE_URL_UNPOOLED is missing. Run `neon env pull` in the project root first.');
console.log(`Database: ${new URL(url).hostname}`);

const env = { ...read(join(backend, '.env')), ...process.env, DATABASE_URL: url, ADMIN_EMAIL: '', ADMIN_PASSWORD: '', ADMIN_ACCOUNT: '', ADMIN_ACCOUNT_PASSWORD: '' };
for (const args of [[join(root, 'node_modules', 'prisma', 'build', 'index.js'), 'migrate', 'deploy'], ['--import', 'tsx', 'src/seed.ts']]) {
  const { status } = spawnSync(process.execPath, args, { cwd: backend, env, stdio: 'inherit' });
  if (status !== 0) process.exit(status ?? 1);
}
