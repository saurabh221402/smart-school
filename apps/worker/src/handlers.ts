import type { PrismaClient } from '@smartschool/db';
import type { PgBoss } from 'pg-boss';
import { createProviders } from '@smartschool/providers';
import { logger } from './logger';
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
export async function registerHandlers({ dispatcher }: WorkerDeps): Promise<void> {
  const providers = createProviders(process.env, (m) => logger.info({}, m));
  const appUrl = process.env.WEB_ORIGIN ?? 'http://localhost:3000';

  // FR-ONB-02 / FR-AUTH-07: parents are activated on first OTP login; this tells them how.
  dispatcher.on('parent.invite', async (event) => {
    const p = event.payload as { mobile: string; name: string; language: 'en' | 'hi'; school: string };
    await providers.whatsapp.sendTemplate({
      to: p.mobile,
      templateKey: 'parent_welcome',
      language: p.language,
      category: 'utility',
      params: { name: p.name, school: p.school, link: `${appUrl}/login` },
    });
  });
}
