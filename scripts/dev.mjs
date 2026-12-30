// One command for local development: services, migrations, seed, backend and frontend.
import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { root, startServices } from './services.mjs';

const stopServices = await startServices();
const backend = join(root, 'backend');
const fileEnv = Object.fromEntries(
  readFileSync(join(backend, '.env'), 'utf8').split(/\r?\n/).filter((l) => /^[A-Z_]+=/.test(l)).map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1)]),
);
const env = { ...fileEnv, ...process.env };
const bin = (...p) => join(root, 'node_modules', ...p);
const node = (args, cwd) => spawn(process.execPath, args, { cwd, env, stdio: 'inherit' });
const run = (args, cwd) => new Promise((resolve, reject) => node(args, cwd).on('exit', (c) => (c === 0 ? resolve() : reject(new Error(`${args[0]} failed`)))));

await run([bin('prisma', 'build', 'index.js'), 'migrate', 'deploy'], backend);
await run(['--import', 'tsx', 'src/seed.ts'], backend);

const children = [node([bin('tsx', 'dist', 'cli.mjs'), 'watch', 'src/index.ts'], backend), node([bin('vite', 'bin', 'vite.js')], join(root, 'frontend'))];
let quitting = false;
const quit = async (code = 0) => {
  if (quitting) return;
  quitting = true;
  children.forEach((c) => c.kill());
  await stopServices();
  process.exit(code);
};
children.forEach((c) => c.on('exit', () => quit(1)));
process.on('SIGINT', () => quit());
process.on('SIGTERM', () => quit());
console.log('\nOpen http://localhost:5173. The admin login is ADMIN_EMAIL and ADMIN_PASSWORD in backend/.env.\n');
