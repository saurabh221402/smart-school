import path from 'node:path';
import { config } from 'dotenv';
import { createPrismaClient } from '@smartschool/db';
import { createErrorReporter } from '@smartschool/providers';
import { PgBoss } from 'pg-boss';
import { logger } from './logger';
import { OutboxDispatcher } from './outbox';
import { registerHandlers } from './handlers';

config({ path: path.resolve(__dirname, '../../../.env'), quiet: true });

const required = (k: string) => {
  const v = process.env[k];
  if (!v) throw new Error(`Missing env ${k}`);
  return v;
};

/**
 * Worker process (PRD 11.2): outbox delivery + scheduled jobs. Business data is accessed
 * as the RLS-bound app role; pg-boss keeps its own `pgboss` schema (ADR 0005).
 */
async function main(): Promise<void> {
  const prisma = createPrismaClient(required('DATABASE_APP_URL'));
  const errors = createErrorReporter(process.env, 'worker');
  const boss = new PgBoss({ connectionString: required('DATABASE_URL'), schema: 'pgboss' });
  boss.on('error', (err) => {
    logger.error({ err: err.message }, 'pg-boss error');
    errors.capture(err, { source: 'pg-boss' });
  });
  await boss.start();

  const dispatcher = new OutboxDispatcher(prisma, logger, (err, tags) => errors.capture(err, tags));
  const loops = await registerHandlers({ dispatcher, boss, prisma });

  let stopping = false;
  const loop = async () => {
    while (!stopping) {
      try {
        const n = (await dispatcher.tick()) + (await loops.messages.tick());
        if (n === 0) await new Promise((r) => setTimeout(r, 1000));
      } catch (err) {
        logger.error({ err: err instanceof Error ? err.message : err }, 'outbox tick failed');
        errors.capture(err, { source: 'outbox-loop' });
        await new Promise((r) => setTimeout(r, 5000));
      }
    }
  };
  const running = loop();
  logger.info({}, 'worker started');

  const shutdown = async () => {
    stopping = true;
    await running;
    await boss.stop();
    await errors.flush();
    await prisma.$disconnect();
    process.exit(0);
  };
  process.on('SIGTERM', () => void shutdown());
  process.on('SIGINT', () => void shutdown());
}

main().catch((err: unknown) => {
  logger.fatal({ err: err instanceof Error ? err.message : err }, 'worker failed to start');
  process.exit(1);
});
