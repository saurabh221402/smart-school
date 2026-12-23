import { randomUUID } from 'node:crypto';
import { createPrismaClient, type PrismaClient } from '@smartschool/db';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { dailyDigest, escalateTickets } from './jobs/engagement';

let owner: PrismaClient;
let app: PrismaClient;
const orgId = randomUUID();
const branchId = randomUUID();
const mobile = () => `+9160006${String(Math.floor(Math.random() * 1e5)).padStart(5, '0')}`;

beforeAll(async () => {
  owner = createPrismaClient(process.env.TEST_DATABASE_URL!);
  app = createPrismaClient(process.env.TEST_DATABASE_APP_URL!);
  await owner.organization.create({ data: { id: orgId, name: 'Digest School', planStatus: 'active' } });
  await owner.branch.create({ data: { id: branchId, organizationId: orgId, code: 'D', name: 'Digest Main' } });
  await owner.setting.create({ data: { organizationId: orgId, scope: 'organization', key: 'dashboard.digestAt', value: '00:00' } });
  for (const key of ['owner', 'principal']) {
    const role = await owner.role.findFirstOrThrow({ where: { key, organizationId: null } });
    const user = await owner.user.create({ data: { name: key, mobile: mobile(), email: `${key}.${randomUUID().slice(0, 6)}@x.in` } });
    await owner.membership.create({ data: { userId: user.id, organizationId: orgId, branchId: key === 'owner' ? null : branchId, roleId: role.id } });
  }
});
afterAll(async () => {
  await owner.$disconnect();
  await app.$disconnect();
});

describe('FR-COM-07 escalation', () => {
  it('escalates tickets past the 48-hour SLA once and tells the principal', async () => {
    const raiser = await owner.user.create({ data: { name: 'Parent', mobile: mobile() } });
    const t = await owner.ticket.create({ data: { organizationId: orgId, branchId, number: 1, raisedBy: raiser.id, category: 'fees', subject: 'Receipt missing', description: 'x', slaDueAt: new Date(Date.now() - 3600_000) } });
    expect(await escalateTickets(app)).toBeGreaterThanOrEqual(1);
    await escalateTickets(app);
    expect(await owner.ticket.findUniqueOrThrow({ where: { id: t.id } })).toMatchObject({ assignedRole: 'principal' });
    expect(await owner.actionItem.count({ where: { entityId: t.id, type: 'ticket_escalated' } })).toBe(1);
    expect(await owner.message.count({ where: { organizationId: orgId, templateKey: 'ticket_escalated', channel: 'in_app' } })).toBe(1);
  });
});

describe('FR-DSH-04 daily digest', () => {
  it('sends one summary per person per day to the owner and the principal', async () => {
    await dailyDigest(app, 'https://app.example.in');
    await dailyDigest(app, 'https://app.example.in');
    const msgs = await owner.message.findMany({ where: { organizationId: orgId, templateKey: 'daily_digest', channel: 'whatsapp' } });
    expect(msgs).toHaveLength(2);
    expect((msgs[0]!.payload as { collected: string }).collected).toBe('₹0');
  });
});
