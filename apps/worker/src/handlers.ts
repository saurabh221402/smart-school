import path from 'node:path';
import { createProviders } from '@smartschool/providers';
import { deliverNotice, type PrismaClient } from '@smartschool/db';
import type { PgBoss } from 'pg-boss';
import { attendanceNotMarked } from './jobs/attendance-not-marked';
import { applyFines, reconcileSettlements, sendFeeReminders } from './jobs/fees';
import { homeworkDigest } from './jobs/homework';
import { billingDaily } from './jobs/billing';
import { exportOrganization } from './jobs/export';
import { dailyDigest, escalateTickets } from './jobs/engagement';
import { transportHousekeeping } from './jobs/transport';
import { aiHousekeeping } from './jobs/ai';
import { libraryOverdue } from './jobs/library';
import { enquiryFollowUps } from './jobs/admissions';
import { answerParent } from './ai/parent-assistant';
import { renderPlatformInvoice } from './billing/invoice';
import { computeMetrics } from './jobs/metrics';
import { logger } from './logger';
import { generateReportCards } from './report-cards/generate';
import { chromiumRenderer } from './report-cards/pdf';
import { MessageDispatcher } from './messages';
import type { OutboxDispatcher } from './outbox';
import type { Language } from '@smartschool/contracts';

export interface WorkerDeps {
  dispatcher: OutboxDispatcher;
  boss: PgBoss;
  prisma: PrismaClient;
}

/** Background loops started by the worker in addition to the outbox dispatcher. */
export interface Loops {
  messages: MessageDispatcher;
}

/**
 * Registers domain-event handlers and scheduled jobs. Each module adds its own as it ships.
 */
export async function registerHandlers({ dispatcher, boss, prisma }: WorkerDeps): Promise<Loops> {
  // Same file root as the API (relative paths resolve from the repository root).
  const storageDir = path.resolve(__dirname, '../../..', process.env.STORAGE_LOCAL_DIR ?? '.data/files');
  const providers = createProviders({ ...process.env, STORAGE_LOCAL_DIR: storageDir }, (m) => logger.info({}, m));
  const appUrl = process.env.WEB_ORIGIN ?? 'http://localhost:3000';

  // FR-ONB-02 / FR-AUTH-07: parents are activated on first OTP login; this tells them how.
  dispatcher.on('parent.invite', async (event) => {
    const p = event.payload as { mobile: string; name: string; language: Language; school: string; guardianId?: string };
    await providers.whatsapp.sendTemplate({
      to: p.mobile, templateKey: 'parent_welcome', language: p.language, category: 'utility',
      params: { name: p.name, school: p.school, link: `${appUrl}/login` },
    });
  });

  // FR-AI-04 parent WhatsApp assistant: answer from the parent's own children's data, or escalate.
  dispatcher.on('parent.question', async (event, tx) => {
    const p = event.payload as { mobile: string; text: string; guardianId: string };
    const r = await answerParent(tx, providers, appUrl, { organizationId: event.organizationId, ...p });
    if (r && providers.whatsapp.sendText) await providers.whatsapp.sendText(p.mobile, r.reply);
  });

  // FR-COM-01 scheduled notices: the outbox event becomes available at the scheduled time.
  dispatcher.on('notice.scheduled', async (event, tx) => {
    const { noticeId, audience } = event.payload as { noticeId: string; audience: 'guardians' | 'staff' | 'both' };
    const notice = await tx.notice.findUnique({ where: { id: noticeId } });
    if (!notice || notice.status !== 'scheduled') return;
    await deliverNotice(tx, noticeId, audience);
  });

  const messages = new MessageDispatcher(prisma, providers, logger);

  // FR-ATT-07 every 5 minutes; SMS fallback every minute.
  for (const q of ['attendance-not-marked', 'messages-fallback', 'fees-fines', 'fees-reminders', 'fees-reconcile', 'metrics']) await boss.createQueue(q);
  // FR-RPT-03 read model: nightly at 00:45 IST plus hourly refresh of today's numbers.
  await boss.schedule('metrics', '45 * * * *', null, { tz: 'Asia/Kolkata' });
  await boss.work('metrics', async () => logger.info({ written: await computeMetrics(prisma) }, 'metrics computed'));
  // FR-FEE-05 fines at 00:30, FR-FEE-09 reminders at 09:30, FR-FEE-07 reconciliation at 06:00 (IST).
  await boss.schedule('fees-fines', '30 0 * * *', null, { tz: 'Asia/Kolkata' });
  await boss.schedule('fees-reminders', '30 9 * * *', null, { tz: 'Asia/Kolkata' });
  await boss.schedule('fees-reconcile', '0 6 * * *', null, { tz: 'Asia/Kolkata' });
  await boss.work('fees-fines', async () => logger.info({ invoices: await applyFines(prisma) }, 'fines applied'));
  await boss.work('fees-reminders', async () => logger.info({ messages: await sendFeeReminders(prisma, appUrl) }, 'fee reminders queued'));
  await boss.work('fees-reconcile', async () => logger.info(await reconcileSettlements(prisma, providers.payments), 'settlements reconciled'));
  await boss.schedule('attendance-not-marked', '*/5 * * * *', null, { tz: 'Asia/Kolkata' });
  await boss.schedule('messages-fallback', '* * * * *');
  await boss.work('attendance-not-marked', async () => {
    const n = await attendanceNotMarked(prisma);
    if (n) logger.info({ sections: n }, 'attendance not marked reminders');
  });
  await boss.work('messages-fallback', async () => {
    await messages.fallback();
  });

  // FR-HW-01: daily homework digest at each branch's chosen time.
  await boss.createQueue('homework-digest');
  await boss.schedule('homework-digest', '*/15 * * * *', null, { tz: 'Asia/Kolkata' });
  await boss.work('homework-digest', async () => {
    const n = await homeworkDigest(prisma, appUrl);
    if (n) logger.info({ messages: n }, 'homework digest queued');
  });

  // FR-BIL-02..08: trials, renewals, grace, proration and revenue snapshot at 06:15 IST.
  await boss.createQueue('billing-daily');
  await boss.schedule('billing-daily', '15 6 * * *', null, { tz: 'Asia/Kolkata' });
  await boss.work('billing-daily', async () => logger.info(await billingDaily(prisma, appUrl), 'billing daily'));
  // FR-BIL-04: GST invoice PDF after payment.
  await boss.createQueue('platform-invoice');
  dispatcher.on('platform_invoice.render', async (event) => {
    await boss.send('platform-invoice', event.payload as object, { singletonKey: (event.payload as { invoiceId: string }).invoiceId, retryLimit: 2 });
  });
  await boss.work<{ invoiceId: string }>('platform-invoice', async (jobs) => {
    for (const job of jobs) await renderPlatformInvoice(prisma, providers.files, job.data.invoiceId, chromiumRenderer);
  });

  // FR-COM-07 SLA escalation hourly; FR-DSH-04 daily summary checked every 15 minutes.
  for (const q of ['tickets-escalate', 'daily-digest']) await boss.createQueue(q);
  await boss.schedule('tickets-escalate', '5 * * * *', null, { tz: 'Asia/Kolkata' });
  await boss.work('tickets-escalate', async () => { const n = await escalateTickets(prisma); if (n) logger.info({ tickets: n }, 'tickets escalated'); });
  await boss.schedule('daily-digest', '*/15 * * * *', null, { tz: 'Asia/Kolkata' });
  await boss.work('daily-digest', async () => { const n = await dailyDigest(prisma, appUrl); if (n) logger.info({ messages: n }, 'daily digest queued'); });

  // FR-TRN-02: close forgotten trips (stops tracking) and drop location history past 30 days.
  await boss.createQueue('transport-housekeeping');
  await boss.schedule('transport-housekeeping', '*/30 * * * *', null, { tz: 'Asia/Kolkata' });
  await boss.work('transport-housekeeping', async () => { const r = await transportHousekeeping(prisma); if (r.closed || r.purged) logger.info(r, 'transport housekeeping'); });

  // ADR 0015: clear AI question text after 90 days.
  await boss.createQueue('ai-housekeeping');
  await boss.schedule('ai-housekeeping', '20 3 * * *', null, { tz: 'Asia/Kolkata' });
  await boss.work('ai-housekeeping', async () => { const n = await aiHousekeeping(prisma); if (n) logger.info({ cleared: n }, 'ai housekeeping'); });

  // FR-LIB-01: overdue library books, once and then weekly, at 10:00.
  await boss.createQueue('library-overdue');
  await boss.schedule('library-overdue', '0 10 * * *', null, { tz: 'Asia/Kolkata' });
  await boss.work('library-overdue', async () => { const n = await libraryOverdue(prisma, appUrl); if (n) logger.info({ messages: n }, 'library overdue reminders'); });

  // FR-ADM-02: due enquiry follow-ups into the owner's inbox, every 15 minutes.
  await boss.createQueue('enquiry-follow-ups');
  await boss.schedule('enquiry-follow-ups', '*/15 * * * *', null, { tz: 'Asia/Kolkata' });
  await boss.work('enquiry-follow-ups', async () => { await enquiryFollowUps(prisma); });

  // FR-AUD-02: organization data export (zip of CSVs and files).
  await boss.createQueue('organization-export');
  dispatcher.on('organization.export', async (event) => {
    await boss.send('organization-export', event.payload as object, { singletonKey: (event.payload as { exportId: string }).exportId, retryLimit: 1 });
  });
  await boss.work<{ exportId: string }>('organization-export', async (jobs) => {
    for (const job of jobs) await exportOrganization(prisma, providers.files, job.data.exportId);
  });

  // FR-EXM-05: report card PDFs run outside the outbox transaction (Chromium can take seconds).
  await boss.createQueue('report-cards');
  dispatcher.on('report_cards.generate', async (event) => {
    await boss.send('report-cards', event.payload as object, { singletonKey: (event.payload as { runId: string }).runId, retryLimit: 1 });
  });
  await boss.work<{ runId: string }>('report-cards', async (jobs) => {
    for (const job of jobs) {
      const r = await generateReportCards(prisma, providers.files, job.data.runId, chromiumRenderer);
      logger.info({ runId: job.data.runId, done: r.done }, 'report cards generated');
    }
  });
  return { messages };
}
