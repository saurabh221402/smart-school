import { randomUUID } from 'node:crypto';
import { todayIn } from '@smartschool/contracts';
import { createPrismaClient, type PrismaClient } from '@smartschool/db';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { billingDaily } from './jobs/billing';

let owner: PrismaClient;
let app: PrismaClient;
const DAY = 86_400_000;
const today = todayIn('Asia/Kolkata');
const role = async () => (await owner.role.findFirstOrThrow({ where: { key: 'owner', organizationId: null } })).id;

async function school(opts: { status: 'trial' | 'active'; trialEndsOn?: Date | null }) {
  const org = await owner.organization.create({ data: { name: `Billing ${randomUUID().slice(0, 6)}`, state: 'Delhi', planKey: 'growth', planStatus: opts.status, trialEndsOn: opts.trialEndsOn ?? null } });
  const branch = await owner.branch.create({ data: { organizationId: org.id, code: 'M', name: 'Main' } });
  const user = await owner.user.create({ data: { name: 'Owner', mobile: `+9160007${String(Math.floor(Math.random() * 1e5)).padStart(5, '0')}` } });
  await owner.membership.create({ data: { userId: user.id, organizationId: org.id, roleId: await role() } });
  return { org, branch };
}

beforeAll(async () => {
  owner = createPrismaClient(process.env.TEST_DATABASE_URL!);
  app = createPrismaClient(process.env.TEST_DATABASE_APP_URL!);
});
afterAll(async () => {
  await owner.$disconnect();
  await app.$disconnect();
});

describe('FR-BIL-03 trials', () => {
  it('reminds on day 20 once and moves expired trials to read-only, then off', async () => {
    const day20 = await school({ status: 'trial', trialEndsOn: new Date(today.getTime() + 10 * DAY) });
    const expired = await school({ status: 'trial', trialEndsOn: new Date(today.getTime() - 2 * DAY) });
    const gone = await school({ status: 'trial', trialEndsOn: new Date(today.getTime() - 20 * DAY) });
    await billingDaily(app, 'https://app.example.in');
    await billingDaily(app, 'https://app.example.in');
    expect(await owner.message.count({ where: { organizationId: day20.org.id, templateKey: 'trial_reminder', channel: 'whatsapp' } })).toBe(1);
    expect((await owner.organization.findUniqueOrThrow({ where: { id: expired.org.id } })).planStatus).toBe('read_only');
    expect((await owner.organization.findUniqueOrThrow({ where: { id: gone.org.id } })).planStatus).toBe('cancelled');
  });
});

describe('FR-BIL-02/05 renewals and proration', () => {
  it('issues one renewal invoice 15 days ahead and puts an unpaid period into grace', async () => {
    const s = await school({ status: 'active' });
    const sub = await owner.subscription.create({ data: { organizationId: s.org.id, planKey: 'growth', periodStart: new Date(today.getTime() - 355 * DAY), periodEnd: new Date(today.getTime() + 10 * DAY), billedStudents: 150 } });
    await billingDaily(app, 'https://app.example.in');
    await billingDaily(app, 'https://app.example.in');
    const inv = await owner.platformInvoice.findMany({ where: { organizationId: s.org.id, kind: 'renewal' } });
    expect(inv).toHaveLength(1);
    expect(Number(inv[0]!.subtotal)).toBe(150 * 17_900);
    expect(await owner.message.count({ where: { organizationId: s.org.id, templateKey: 'subscription_invoice', channel: 'whatsapp' } })).toBe(1);
    await owner.subscription.update({ where: { id: sub.id }, data: { periodEnd: new Date(today.getTime() - 3 * DAY) } });
    await billingDaily(app, 'https://app.example.in');
    expect((await owner.organization.findUniqueOrThrow({ where: { id: s.org.id } })).planStatus).toBe('past_due');
    await owner.subscription.update({ where: { id: sub.id }, data: { graceUntil: new Date(today.getTime() - DAY) } });
    await billingDaily(app, 'https://app.example.in');
    expect((await owner.organization.findUniqueOrThrow({ where: { id: s.org.id } })).planStatus).toBe('read_only');
  });

  it('bills extra students pro-rata on the first of the month', async () => {
    const s = await school({ status: 'active' });
    const firstOfMonth = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth() + 1, 1, 6));
    await owner.subscription.create({ data: { organizationId: s.org.id, planKey: 'growth', periodStart: new Date(firstOfMonth.getTime() - 100 * DAY), periodEnd: new Date(firstOfMonth.getTime() + 180 * DAY), billedStudents: 20 } });
    await owner.student.createMany({ data: Array.from({ length: 25 }, (_, i) => ({ organizationId: s.org.id, branchId: s.branch.id, admissionNo: `P-${i}`, firstName: `S${i}` })) });
    await billingDaily(app, 'https://app.example.in', firstOfMonth);
    const inv = await owner.platformInvoice.findFirstOrThrow({ where: { organizationId: s.org.id, kind: 'proration' } });
    expect(inv.effect).toMatchObject({ extraStudents: 5 });
  });
});
