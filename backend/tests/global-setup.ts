import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { PrismaClient } from '@prisma/client';
import { adminUrl, databaseUrl, WORKERS } from './test-env.js';

export default async function setup() {
  const admin = new PrismaClient({ datasourceUrl: adminUrl() });
  // Migrate one template once, then clone it per worker. Only funtarget_test_* databases are touched.
  await admin.$executeRawUnsafe('DROP DATABASE IF EXISTS funtarget_test_template WITH (FORCE)');
  await admin.$executeRawUnsafe('CREATE DATABASE funtarget_test_template');
  const prismaCli = createRequire(import.meta.url).resolve('prisma/build/index.js');
  execFileSync(process.execPath, [prismaCli, 'migrate', 'deploy'], { env: { ...process.env, DATABASE_URL: databaseUrl('template') }, stdio: 'pipe' });
  for (let i = 1; i <= WORKERS; i++) {
    await admin.$executeRawUnsafe(`DROP DATABASE IF EXISTS funtarget_test_${i} WITH (FORCE)`);
    await admin.$executeRawUnsafe(`CREATE DATABASE funtarget_test_${i} TEMPLATE funtarget_test_template`);
  }
  await admin.$disconnect();
}
