import { annualQuote, isoDate, proration, RENEWAL_GRACE_DAYS, TRIAL_REMINDER_DAYS, TRIAL_DAYS, todayIn, totals, trialStage } from '@smartschool/contracts';
import { createPlatformInvoice, enqueueMessages, type InvoiceEffect, type PrismaClient, sellerInfo, type Tx, withContext } from '@smartschool/db';

const DAY = 86_400_000;
const n = (v: unknown) => Number(v ?? 0);
const rupees = (paise: number) => `₹${(paise / 100).toLocaleString('en-IN', { maximumFractionDigits: 0 })}`;

async function notifyOwners(tx: Tx, organizationId: string, templateKey: 'trial_reminder' | 'subscription_invoice', params: Record<string, string>, idem: string) {
  const owners = await tx.membership.findMany({ where: { organizationId, status: 'active', role: { key: 'owner' } }, include: { user: true } });
  return enqueueMessages(tx, {
    organizationId, branchId: null, templateKey, params, channels: ['whatsapp', 'email', 'in_app'],
    recipients: owners.map((o) => ({ key: o.userId, userId: o.userId, mobile: o.user.mobile, email: o.user.email, language: o.user.preferredLanguage })),
    idempotencyPrefix: idem,
  });
}

/**
 * FR-BIL-02/03/05 once a day: trial reminders (days 20, 27, 30), trial expiry → read-only →
 * cancelled, renewal invoices 15 days ahead, grace then read-only for unpaid renewals, and
 * mid-year proration invoices when active students exceed the billed count by 5%.
 */
export async function billingDaily(prisma: PrismaClient, appUrl: string, now = new Date()) {
  const today = todayIn('Asia/Kolkata', now);
  const iso = isoDate(today);
  const out = { reminders: 0, readOnly: 0, cancelled: 0, renewals: 0, pastDue: 0, prorations: 0 };
  return withContext(prisma, { kind: 'platform' }, async (tx) => {
    const seller = await sellerInfo(tx);
    const orgs = await tx.organization.findMany({ where: { archivedAt: null, isDemo: false, planStatus: { in: ['trial', 'read_only', 'active', 'past_due'] } } });
    for (const org of orgs) {
      const link = `${appUrl}/billing`;
      if (org.planStatus === 'trial' || org.planStatus === 'read_only') {
        const stage = trialStage(org.planStatus, org.trialEndsOn ? isoDate(org.trialEndsOn) : null, iso);
        if (stage.kind === 'trial') {
          const day = TRIAL_DAYS - stage.daysLeft;
          if ((TRIAL_REMINDER_DAYS as readonly number[]).includes(day)) {
            out.reminders += await notifyOwners(tx, org.id, 'trial_reminder', { school: org.name, days: String(stage.daysLeft), link }, `trial:${org.id}:${day}`);
          }
        } else if (stage.kind === 'read_only' && org.planStatus !== 'read_only') {
          await tx.organization.update({ where: { id: org.id }, data: { planStatus: 'read_only' } });
          out.readOnly++;
        } else if (stage.kind === 'cancelled') {
          await tx.organization.update({ where: { id: org.id }, data: { planStatus: 'cancelled' } });
          out.cancelled++;
        }
        continue;
      }
      const sub = await tx.subscription.findUnique({ where: { organizationId: org.id } });
      if (!sub?.periodEnd) continue;
      const plan = await tx.plan.findUnique({ where: { key: sub.planKey } });
      if (!plan) continue;
      // Renewal invoice 15 days before the period ends (once).
      const daysToEnd = Math.round((sub.periodEnd.getTime() - today.getTime()) / DAY);
      if (daysToEnd <= 15 && daysToEnd >= -RENEWAL_GRACE_DAYS) {
        const open = await tx.platformInvoice.findFirst({ where: { organizationId: org.id, kind: 'renewal', periodStart: new Date(sub.periodEnd.getTime() + DAY) } });
        if (!open) {
          const branches = await tx.branch.findMany({ where: { organizationId: org.id, archivedAt: null }, select: { id: true, name: true } });
          const counts = await tx.student.groupBy({ by: ['branchId'], where: { organizationId: org.id, status: 'active' }, _count: { _all: true } });
          const rows = branches.map((b) => ({ ...b, students: counts.find((c) => c.branchId === b.id)?._count._all ?? 0 }));
          const quote = annualQuote({ plan: { key: plan.key, name: plan.name, pricePerStudent: n(plan.pricePerStudent), minStudents: plan.minStudents, maxStudents: plan.maxStudents }, branches: rows, discountPct: sub.discountPct, sellerState: seller.state, buyerState: org.state });
          const start = new Date(sub.periodEnd.getTime() + DAY);
          const end = new Date(Date.UTC(start.getUTCFullYear() + 1, start.getUTCMonth(), start.getUTCDate()) - DAY);
          const effect: InvoiceEffect = { plan: plan.key, students: Object.fromEntries(rows.map((b) => [b.id, Math.max(b.students, plan.minStudents)])), periodStart: isoDate(start), periodEnd: isoDate(end), discountPct: sub.discountPct, coupon: null };
          const inv = await createPlatformInvoice(tx, { organizationId: org.id, kind: 'renewal', quote, effect, periodStart: start, periodEnd: end, dueOn: sub.periodEnd, today });
          await notifyOwners(tx, org.id, 'subscription_invoice', { school: org.name, number: inv.number, amount: rupees(quote.total), link }, `invoice:${inv.id}`);
          out.renewals++;
        }
      }
      // Unpaid after the period: grace (past_due), then read-only (FR-BIL-05).
      if (daysToEnd < 0) {
        const graceUntil = sub.graceUntil ?? new Date(sub.periodEnd.getTime() + RENEWAL_GRACE_DAYS * DAY);
        if (!sub.graceUntil) await tx.subscription.update({ where: { id: sub.id }, data: { graceUntil } });
        const status = graceUntil < today ? 'read_only' : 'past_due';
        if (org.planStatus !== status) {
          await tx.organization.update({ where: { id: org.id }, data: { planStatus: status, ...(status === 'read_only' ? { trialEndsOn: new Date(graceUntil.getTime()) } : {}) } });
          out.pastDue++;
        }
        continue;
      }
      // Proration on the first day of the month.
      if (today.getUTCDate() === 1) {
        const active = await tx.student.count({ where: { organizationId: org.id, status: 'active' } });
        const p = proration({ billed: sub.billedStudents, active, pricePerStudent: n(plan.pricePerStudent), today: iso, periodEnd: isoDate(sub.periodEnd) });
        const already = await tx.platformInvoice.findFirst({ where: { organizationId: org.id, kind: 'proration', issuedAt: { gte: new Date(today.getTime() - 20 * DAY) } } });
        if (p.amount > 0 && !already) {
          const quote = totals([{ description: `${plan.name} — ${p.extra} additional students × ${p.months} months`, quantity: p.extra, unitPrice: Math.round((n(plan.pricePerStudent) * p.months) / 12), amount: p.amount }], sub.discountPct, seller.state, org.state);
          const inv = await createPlatformInvoice(tx, { organizationId: org.id, kind: 'proration', quote, effect: { extraStudents: p.extra }, dueOn: new Date(today.getTime() + 15 * DAY), today });
          await notifyOwners(tx, org.id, 'subscription_invoice', { school: org.name, number: inv.number, amount: rupees(quote.total), link }, `invoice:${inv.id}`);
          out.prorations++;
        }
      }
    }
    await snapshot(tx, today);
    return out;
  });
}

/** FR-BIL-08 daily revenue snapshot (counts and amounts only). */
async function snapshot(tx: Tx, today: Date) {
  const orgs = await tx.organization.groupBy({ by: ['planStatus'], where: { isDemo: false, archivedAt: null }, _count: { _all: true } });
  const subs = await tx.subscription.findMany({ where: { periodEnd: { gte: today } }, include: { items: true } });
  const arr = subs.reduce((t, s) => t + Math.round(s.items.filter((i) => i.kind === 'plan').reduce((a, i) => a + i.quantity * n(i.unitPrice), 0) * (1 - s.discountPct / 100)), 0);
  const values: Record<string, number> = { arr, mrr: Math.round(arr / 12) };
  for (const o of orgs) values[`orgs_${o.planStatus}`] = o._count._all;
  for (const [key, value] of Object.entries(values)) {
    await tx.platformMetric.upsert({ where: { date_key: { date: today, key } }, create: { date: today, key, value }, update: { value } });
  }
}
