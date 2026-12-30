import { config, isProd } from './config.js';
import { prisma } from './lib/db.js';
import { logger } from './lib/logger.js';
import { redis, redisSub } from './lib/redis.js';
import { startServer } from './server.js';

if (isProd && !config.SMTP_URL) logger.warn('SMTP_URL is not set: password reset will return 503');

const server = await startServer(config.PORT);
logger.info(`FUN TARGET backend listening on port ${server.port}`);

let stopping = false;
async function shutdown(signal: string) {
  if (stopping) return;
  stopping = true;
  logger.info({ signal }, 'shutting down');
  setTimeout(() => process.exit(1), 10_000).unref();
  // Releases room locks first, so another instance takes over within a second.
  await server.stop();
  await prisma.$disconnect();
  redis.disconnect();
  redisSub.disconnect();
  process.exit(0);
}
process.on('SIGTERM', () => void shutdown('SIGTERM'));
process.on('SIGINT', () => void shutdown('SIGINT'));
