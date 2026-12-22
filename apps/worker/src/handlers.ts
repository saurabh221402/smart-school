import type { PrismaClient } from '@smartschool/db';
import type { PgBoss } from 'pg-boss';
import type { OutboxDispatcher } from './outbox';

export interface WorkerDeps {
  dispatcher: OutboxDispatcher;
  boss: PgBoss;
  prisma: PrismaClient;
}

/**
 * Registers domain-event handlers and scheduled jobs. Each module adds its own here as it
 * ships (attendance alerts in M3, fines/reminders/reconciliation in M4, metrics in M5).
 */
export async function registerHandlers(_deps: WorkerDeps): Promise<void> {
  // M0: framework only.
}
