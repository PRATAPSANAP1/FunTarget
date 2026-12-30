import type { AuditCategory, Prisma } from '@prisma/client';
import { logger } from './logger.js';
import { prisma, type Tx } from './db.js';

interface AuditEntry {
  category: AuditCategory;
  action: string;
  actorId?: string;
  targetType?: string;
  targetId?: string;
  details?: Prisma.InputJsonValue;
  ip?: string;
}

/** Pass the surrounding transaction so an admin change can never commit without its audit row. */
export async function audit(entry: AuditEntry, tx: Tx = prisma) {
  await tx.auditLog.create({ data: entry });
}

/** For background code, where failing to log must not break the game loop. */
export function systemLog(action: string, details: Prisma.InputJsonValue = {}) {
  logger.warn({ action, details }, 'system event');
  audit({ category: 'SYSTEM', action, details }).catch((err) => logger.error({ err }, 'could not write system log'));
}
