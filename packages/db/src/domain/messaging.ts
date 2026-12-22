import { MESSAGE_TEMPLATES, type TemplateKey } from '@smartschool/contracts';
import type { Prisma } from '../../generated/prisma/client';
import type { Tx } from '../context';

export interface Recipient {
  userId?: string | null;
  mobile?: string | null;
  email?: string | null;
  language: 'en' | 'hi';
  /** Stable key for idempotency, e.g. guardian id or user id. */
  key: string;
}

export interface EnqueueInput {
  organizationId: string;
  branchId: string | null;
  templateKey: TemplateKey;
  params: Record<string, string>;
  recipients: Recipient[];
  channels?: Array<'whatsapp' | 'sms' | 'email' | 'in_app'>;
  /** Same prefix + recipient key + channel never sends twice (PRD 13 idempotency). */
  idempotencyPrefix: string;
  noticeId?: string | null;
  quietHours?: { start: string; end: string };
  timeZone?: string;
  now?: Date;
}

const minutes = (hhmm: string) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5));

/** Next send time outside quiet hours (FR-FEE-09: 21:00–08:00 by default), in the branch timezone. */
export function nextSendTime(now: Date, quiet: { start: string; end: string }, timeZone = 'Asia/Kolkata'): Date {
  const parts = new Intl.DateTimeFormat('en-GB', { timeZone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(now);
  const h = Number(parts.find((p) => p.type === 'hour')!.value);
  const m = Number(parts.find((p) => p.type === 'minute')!.value);
  const cur = h * 60 + m;
  const start = minutes(quiet.start);
  const end = minutes(quiet.end);
  const inQuiet = start > end ? cur >= start || cur < end : cur >= start && cur < end;
  if (!inQuiet) return now;
  const wait = (end - cur + 1440) % 1440;
  return new Date(now.getTime() + wait * 60_000 - now.getSeconds() * 1000);
}

/**
 * Queues messages in the same transaction as the business change (FR-COM-02). The worker sends
 * them, charges credits and falls back to SMS. Returns the number of messages queued.
 */
export async function enqueueMessages(tx: Tx, input: EnqueueInput): Promise<number> {
  const template = MESSAGE_TEMPLATES[input.templateKey];
  const channels = input.channels ?? ['whatsapp'];
  const now = input.now ?? new Date();
  const availableAt = template.quietHours && input.quietHours ? nextSendTime(now, input.quietHours, input.timeZone) : now;
  const rows: Prisma.MessageCreateManyInput[] = [];
  for (const r of input.recipients) {
    for (const channel of channels) {
      const to = channel === 'email' ? r.email : channel === 'in_app' ? r.userId : r.mobile;
      if (!to) continue;
      rows.push({
        organizationId: input.organizationId,
        branchId: input.branchId,
        recipientUserId: r.userId ?? null,
        to,
        channel,
        templateKey: input.templateKey,
        language: r.language,
        payload: input.params,
        critical: template.critical,
        noticeId: input.noticeId ?? null,
        idempotencyKey: `${input.idempotencyPrefix}:${r.key}:${channel}`,
        availableAt,
        status: channel === 'in_app' ? 'delivered' : 'queued',
        deliveredAt: channel === 'in_app' ? now : null,
      });
    }
  }
  let count = 0;
  for (let i = 0; i < rows.length; i += 1000) {
    const res = await tx.message.createMany({ data: rows.slice(i, i + 1000), skipDuplicates: true });
    count += res.count;
  }
  return count;
}

/** Guardians of students who receive messages, as recipients in their preferred language. */
export async function guardianRecipients(tx: Tx, studentIds: string[]): Promise<Map<string, Recipient[]>> {
  const links = await tx.studentGuardian.findMany({
    where: { studentId: { in: studentIds }, receivesMessages: true },
    include: { guardian: true },
  });
  const out = new Map<string, Recipient[]>();
  for (const l of links) {
    const list = out.get(l.studentId) ?? [];
    list.push({ key: l.guardianId, userId: l.guardian.userId, mobile: l.guardian.mobile, email: l.guardian.email, language: l.guardian.preferredLanguage });
    out.set(l.studentId, list);
  }
  return out;
}

export async function creditBalance(tx: Tx, branchId: string): Promise<number> {
  const res = await tx.creditLedger.aggregate({ where: { branchId }, _sum: { delta: true } });
  return res._sum.delta ?? 0;
}
