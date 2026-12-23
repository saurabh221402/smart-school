import { isoDate, localTime, resolveSetting, todayIn } from '@smartschool/contracts';
import { enqueueMessages, openAction, type PrismaClient, reports, settingLayers, withContext } from '@smartschool/db';
import type { Language } from '@smartschool/contracts';

const rupees = (paise: number) => `₹${Math.round(paise / 100).toLocaleString('en-IN')}`;

/** FR-COM-07: open complaints past the 48-hour SLA go to the principal (once). */
export async function escalateTickets(prisma: PrismaClient, now = new Date()): Promise<number> {
  const due = await withContext(prisma, { kind: 'platform' }, (tx) => tx.ticket.findMany({ where: { status: { in: ['open', 'in_progress'] }, escalatedAt: null, slaDueAt: { lt: now } }, take: 500 }));
  for (const t of due) {
    await withContext(prisma, { kind: 'tenant', organizationId: t.organizationId, branchId: t.branchId }, async (tx) => {
      await tx.ticket.update({ where: { id: t.id }, data: { escalatedAt: now, assignedRole: 'principal' } });
      await tx.ticketEvent.create({ data: { organizationId: t.organizationId, ticketId: t.id, kind: 'escalation', internal: true, body: 'SLA 48h passed' } });
      await openAction(tx, { organizationId: t.organizationId, branchId: t.branchId, type: 'ticket_escalated', entityType: 'ticket', entityId: t.id, dedupeKey: `ticket_esc:${t.id}`, assigneeRole: 'principal', payload: { number: t.number, subject: t.subject } });
      const branch = await tx.branch.findUniqueOrThrow({ where: { id: t.branchId } });
      const principals = await tx.membership.findMany({ where: { branchId: t.branchId, status: 'active', role: { key: 'principal' } }, include: { user: true } });
      await enqueueMessages(tx, {
        organizationId: t.organizationId, branchId: t.branchId, templateKey: 'ticket_escalated', channels: ['in_app', 'whatsapp'],
        params: { school: branch.name, number: String(t.number), subject: t.subject },
        recipients: principals.map((m) => ({ key: m.userId, userId: m.userId, mobile: m.user.mobile, language: m.user.preferredLanguage })), idempotencyPrefix: `ticket_esc:${t.id}`,
      });
    });
  }
  return due.length;
}

/**
 * FR-DSH-04: owners (whole organization) and principals (their branch) get one summary a day at
 * the chosen time: collection, attendance, absentees and pending approvals. Opt-out per person.
 */
export async function dailyDigest(prisma: PrismaClient, appUrl: string, now = new Date()): Promise<number> {
  const orgs = await withContext(prisma, { kind: 'platform' }, (tx) => tx.organization.findMany({ where: { archivedAt: null, planStatus: { in: ['trial', 'active', 'past_due'] } }, select: { id: true, name: true } }));
  let queued = 0;
  for (const org of orgs) {
    queued += await withContext(prisma, { kind: 'tenant', organizationId: org.id }, async (tx) => {
      const branches = await tx.branch.findMany({ where: { organizationId: org.id, archivedAt: null }, select: { id: true, name: true, timezone: true } });
      if (!branches.length) return 0;
      const tz = branches[0]!.timezone;
      const layers = await settingLayers(tx, org.id, null);
      if (localTime(tz, now) < (resolveSetting('dashboard.digestAt', layers) as string)) return 0;
      const today = todayIn(tz, now);
      const date = isoDate(today);
      const optedOut = new Set((await withContext(prisma, { kind: 'platform' }, (ptx) => ptx.userPreference.findMany({ where: { key: 'digest' } }))).filter((p) => p.value === false).map((p) => p.userId));
      const summary = async (branchIds: string[]) => {
        const s = { organizationId: org.id, branchIds };
        const [col, att, pending] = await Promise.all([reports.feeCollection(tx, s, today, today), reports.attendanceSummary(tx, s, today), reports.pendingActions(tx, s)]);
        const present = att.reduce((t, a) => t + a.present + a.late + a.halfDay, 0);
        const absent = att.reduce((t, a) => t + a.absent, 0);
        const marked = present + absent + att.reduce((t, a) => t + a.onLeave, 0);
        return { collected: rupees(col.reduce((t, c) => t + c.total, 0)), attendance: marked ? `${Math.round((present / marked) * 100)}%` : '–', absent: String(absent), pending: String(pending.reduce((t, x) => t + x.count, 0)) };
      };
      let n = 0;
      const send = async (members: Array<{ userId: string; user: { mobile: string | null; email: string | null; preferredLanguage: Language } }>, params: Record<string, string>, branchId: string | null, scopeKey: string) => {
        const recipients = members.filter((m) => !optedOut.has(m.userId)).map((m) => ({ key: m.userId, userId: m.userId, mobile: m.user.mobile, email: m.user.email, language: m.user.preferredLanguage }));
        if (!recipients.length) return;
        n += await enqueueMessages(tx, { organizationId: org.id, branchId, templateKey: 'daily_digest', channels: ['whatsapp', 'email'], params, recipients, idempotencyPrefix: `digest:${date}:${scopeKey}` });
      };
      const owners = await tx.membership.findMany({ where: { organizationId: org.id, status: 'active', branchId: null, role: { key: 'owner' } }, include: { user: true } });
      if (owners.length) await send(owners, { school: org.name, date: date.split('-').reverse().join('-'), link: `${appUrl}/home`, ...(await summary(branches.map((b) => b.id))) }, null, 'org');
      for (const b of branches) {
        const principals = await tx.membership.findMany({ where: { branchId: b.id, status: 'active', role: { key: 'principal' } }, include: { user: true } });
        if (principals.length) await send(principals, { school: b.name, date: date.split('-').reverse().join('-'), link: `${appUrl}/home`, ...(await summary([b.id])) }, b.id, b.id);
      }
      return n;
    });
  }
  return queued;
}
