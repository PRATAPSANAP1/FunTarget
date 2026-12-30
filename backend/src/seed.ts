import { prisma } from './lib/db.js';
import { redis, redisSub } from './lib/redis.js';
import { accountEmail, createPlayer, hashPassword, passwordSchema } from './modules/auth.js';
import { seedReferenceData } from './seed-data.js';

await seedReferenceData();

const { ADMIN_EMAIL, ADMIN_PASSWORD, ADMIN_ACCOUNT, ADMIN_ACCOUNT_PASSWORD } = process.env;
if (ADMIN_EMAIL && ADMIN_PASSWORD) {
  const email = ADMIN_EMAIL.trim().toLowerCase();
  const role = await prisma.adminRole.findUniqueOrThrow({ where: { name: 'SUPER_ADMIN' } });
  const user =
    (await prisma.user.findUnique({ where: { email } })) ??
    (await createPlayer({ email, username: 'admin', passwordHash: await hashPassword(passwordSchema.parse(ADMIN_PASSWORD)) }));
  await prisma.adminUser.upsert({ where: { userId: user.id }, create: { userId: user.id, roleId: role.id }, update: {} });
  console.log(`Administrator ready: ${email}`);
} else {
  console.log('ADMIN_EMAIL / ADMIN_PASSWORD not set: no administrator created.');
}

// A second administrator who signs in with an account number instead of an email.
if (ADMIN_ACCOUNT && ADMIN_ACCOUNT_PASSWORD) {
  const role = await prisma.adminRole.findUniqueOrThrow({ where: { name: 'SUPER_ADMIN' } });
  const email = accountEmail(ADMIN_ACCOUNT);
  const user =
    (await prisma.user.findUnique({ where: { email } })) ??
    (await createPlayer({ email, username: ADMIN_ACCOUNT, passwordHash: await hashPassword(ADMIN_ACCOUNT_PASSWORD) }));
  await prisma.adminUser.upsert({ where: { userId: user.id }, create: { userId: user.id, roleId: role.id }, update: {} });
  console.log(`Administrator ready: ${ADMIN_ACCOUNT}`);
}

await prisma.$disconnect();
redis.disconnect();
redisSub.disconnect();
