import { creditCost, MESSAGE_TEMPLATES, type TemplateKey } from '@smartschool/contracts';
import { creditBalance, openAction, type PrismaClient, withContext } from '@smartschool/db';
import { messages, t } from '@smartschool/i18n';
import type { Providers } from '@smartschool/providers';
import type { Language } from '@smartschool/contracts';

interface Claimed {
  id: string;
  organizationId: string;
  branchId: string | null;
  to: string;
  channel: 'whatsapp' | 'sms' | 'email' | 'in_app';
  templateKey: string;
  language: Language;
  payload: Record<string, string>;
  critical: boolean;
  attempts: number;
  idempotencyKey: string;
  recipientUserId: string | null;
  noticeId: string | null;
}

/** Named WhatsApp template parameters = the placeholders of the English message, in order. */
const placeholderCache = new Map<string, string[]>();
export function templateParams(templateKey: string, payload: Record<string, string>): Record<string, string> {
  let names = placeholderCache.get(templateKey);
  if (!names) {
    const text = (messages.en.messages as Record<string, string>)[templateKey] ?? '';
    names = [...new Set([...text.matchAll(/\{(\w+)\}/g)].map((m) => m[1]!))];
    placeholderCache.set(templateKey, names);
  }
  return Object.fromEntries(names.map((n) => [n, payload[n] ?? '']));
}

type Log = { info: (o: object, m: string) => void; error: (o: object, m: string) => void };
const BATCH = 200;
const MAX_ATTEMPTS = 3;
const LEASE_SEC = 120;

/**
 * Sends queued messages (FR-COM-02/03): charges credits per branch, lets only critical messages
 * through at zero balance (as overage), retries provider errors and logs cost on every message.
 */
export class MessageDispatcher {
  constructor(
    private readonly prisma: PrismaClient,
    private readonly providers: Providers,
    private readonly log: Log,
    private readonly opts: { fallbackMinutes?: number; lowCreditPct?: number } = {},
  ) {}

  async tick(): Promise<number> {
    const batch = await withContext(this.prisma, { kind: 'platform' }, (tx) =>
      tx.$queryRaw<Claimed[]>`
        UPDATE messages SET attempts = attempts + 1, available_at = now() + make_interval(secs => ${LEASE_SEC})
        WHERE id IN (
          SELECT id FROM messages WHERE status = 'queued' AND available_at <= now()
          ORDER BY critical DESC, created_at LIMIT ${BATCH} FOR UPDATE SKIP LOCKED)
        RETURNING id, organization_id AS "organizationId", branch_id AS "branchId", "to", channel::text AS channel,
                  template_key AS "templateKey", language::text AS language, payload, critical, attempts,
                  idempotency_key AS "idempotencyKey", recipient_user_id AS "recipientUserId", notice_id AS "noticeId"`,
    );
    if (batch.length === 0) return 0;

    const balances = new Map<string, number>();
    for (const branchId of new Set(batch.map((m) => m.branchId).filter((b): b is string => !!b))) {
      balances.set(branchId, await withContext(this.prisma, { kind: 'platform' }, (tx) => creditBalance(tx, branchId)));
    }
    for (const m of batch) await this.send(m, balances);
    for (const [branchId, balance] of balances) await this.checkLowCredits(batch.find((m) => m.branchId === branchId)!.organizationId, branchId, balance);
    return batch.length;
  }

  private text(m: Claimed): string {
    return t(m.language, `messages.${m.templateKey}`, m.payload);
  }

  private async send(m: Claimed, balances: Map<string, number>): Promise<void> {
    const template = MESSAGE_TEMPLATES[m.templateKey as TemplateKey] ?? { category: 'utility', critical: false };
    const text = this.text(m);
    const cost = creditCost(m.channel, template.category, text.length);
    const balance = m.branchId ? (balances.get(m.branchId) ?? 0) : Infinity;
    const ctx = { kind: 'tenant' as const, organizationId: m.organizationId, branchId: m.branchId };

    if (cost > 0 && balance < cost && !m.critical) {
      await withContext(this.prisma, ctx, (tx) => tx.message.update({ where: { id: m.id }, data: { status: 'skipped', error: 'no_credits' } }));
      return;
    }
    if (m.channel === 'in_app') {
      await this.push(m, text);
      return;
    }
    try {
      const res =
        m.channel === 'whatsapp'
          ? await this.providers.whatsapp.sendTemplate({ to: m.to, templateKey: m.templateKey, language: m.language, params: templateParams(m.templateKey, m.payload), category: template.category })
          : m.channel === 'sms'
            ? await this.providers.sms.send({ to: m.to, text, templateKey: m.templateKey })
            : await this.providers.email.send({ to: m.to, subject: m.payload.title ?? t(m.language, 'app.name'), text, html: `<p>${text.replace(/[<>&]/g, '')}</p>` });
      if (res.status === 'failed') throw new Error(res.error ?? 'provider failed');
      await withContext(this.prisma, ctx, async (tx) => {
        await tx.message.update({
          where: { id: m.id },
          data: {
            status: res.status === 'delivered' ? 'delivered' : 'sent',
            provider: m.channel === 'whatsapp' ? this.providers.whatsapp.key : m.channel === 'sms' ? this.providers.sms.key : this.providers.email.key,
            providerRef: res.providerRef,
            costCredits: cost,
            sentAt: new Date(),
            deliveredAt: res.status === 'delivered' ? new Date() : null,
            error: null,
          },
        });
        if (cost > 0 && m.branchId) {
          await tx.creditLedger.create({ data: { organizationId: m.organizationId, branchId: m.branchId, delta: -cost, reason: balance >= cost ? 'message' : 'overage', ref: m.id } });
        }
      });
      if (m.branchId) balances.set(m.branchId, balance - cost);
    } catch (err) {
      const error = err instanceof Error ? err.message.slice(0, 300) : 'error';
      const final = m.attempts >= MAX_ATTEMPTS;
      await withContext(this.prisma, ctx, (tx) =>
        tx.message.update({ where: { id: m.id }, data: { status: final ? 'failed' : 'queued', error, availableAt: new Date(Date.now() + 2 ** m.attempts * 30_000) } }),
      );
      this.log.error({ messageId: m.id, error }, 'message send failed');
    }
  }

  /** In-app channel: web push to every installed device of the user (free, no credits). */
  private async push(m: Claimed, text: string) {
    const ctx = { kind: 'tenant' as const, organizationId: m.organizationId, branchId: m.branchId };
    const subs = m.recipientUserId ? await withContext(this.prisma, { kind: 'platform' }, (tx) => tx.pushSubscription.findMany({ where: { userId: m.recipientUserId! } })) : [];
    let sent = 0;
    for (const sub of subs) {
      const r = await this.providers.push.send(
        { endpoint: sub.endpoint, keys: sub.keys as { p256dh: string; auth: string } },
        { title: m.payload.title ?? t(m.language, 'app.name'), body: (m.payload.body ?? text).slice(0, 180), url: m.noticeId ? '/notices' : '/home', tag: m.noticeId ?? m.templateKey },
      );
      if (r === 'gone') await withContext(this.prisma, { kind: 'platform' }, (tx) => tx.pushSubscription.delete({ where: { id: sub.id } }));
      if (r === 'sent') sent++;
    }
    await withContext(this.prisma, ctx, (tx) => tx.message.update({ where: { id: m.id }, data: { status: 'delivered', deliveredAt: new Date(), sentAt: new Date(), provider: sent ? this.providers.push.key : null, costCredits: 0 } }));
  }

  /** SMS fallback for WhatsApp not delivered in time (FR-ATT-03) or failed outright. */
  async fallback(): Promise<number> {
    const minutes = this.opts.fallbackMinutes ?? 10;
    return withContext(this.prisma, { kind: 'platform' }, async (tx) => {
      const rows = await tx.$queryRaw<Array<{ id: string; organizationId: string; branchId: string | null; to: string; templateKey: string; language: Language; payload: object; critical: boolean; idempotencyKey: string; recipientUserId: string | null; noticeId: string | null }>>`
        SELECT m.id, m.organization_id AS "organizationId", m.branch_id AS "branchId", m."to", m.template_key AS "templateKey",
               m.language::text AS language, m.payload, m.critical, m.idempotency_key AS "idempotencyKey",
               m.recipient_user_id AS "recipientUserId", m.notice_id AS "noticeId"
        FROM messages m
        WHERE m.channel = 'whatsapp'
          AND ((m.status = 'sent' AND m.sent_at < now() - make_interval(mins => ${minutes})) OR m.status = 'failed')
          AND m.created_at > now() - interval '1 day'
          AND NOT EXISTS (SELECT 1 FROM messages f WHERE f.fallback_of_id = m.id)
        LIMIT 500`;
      for (const r of rows) {
        await tx.message.createMany({
          data: [{
            organizationId: r.organizationId, branchId: r.branchId, recipientUserId: r.recipientUserId, to: r.to, channel: 'sms',
            templateKey: r.templateKey, language: r.language, payload: r.payload, critical: r.critical, fallbackOfId: r.id,
            noticeId: r.noticeId, idempotencyKey: `${r.idempotencyKey}:sms-fallback`,
          }],
          skipDuplicates: true,
        });
      }
      return rows.length;
    });
  }

  /** FR-COM-03: alert the office at 10% of the yearly allowance. */
  private async checkLowCredits(organizationId: string, branchId: string, balance: number) {
    const pct = this.opts.lowCreditPct ?? 10;
    await withContext(this.prisma, { kind: 'tenant', organizationId, branchId }, async (tx) => {
      const since = new Date(Date.now() - 365 * 24 * 3600_000);
      const allowance = await tx.creditLedger.aggregate({ where: { branchId, reason: { in: ['allowance', 'purchase'] }, createdAt: { gte: since } }, _sum: { delta: true } });
      const total = allowance._sum.delta ?? 0;
      if (total > 0 && balance <= (total * pct) / 100) {
        await openAction(tx, {
          organizationId, branchId, type: 'low_credits', entityType: 'branch', entityId: branchId,
          dedupeKey: `low_credits:${branchId}:${new Date().toISOString().slice(0, 10)}`, assigneeRole: 'branch_admin', payload: { balance, allowance: total },
        });
      }
    });
  }
}
