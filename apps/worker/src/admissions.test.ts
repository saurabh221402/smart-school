import { randomUUID } from 'node:crypto';
import { createPrismaClient, type PrismaClient } from '@smartschool/db';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { enquiryFollowUps } from './jobs/admissions';

let owner: PrismaClient;
let app: PrismaClient;
const orgId = randomUUID();
const branchId = randomUUID();

beforeAll(async () => {
  owner = createPrismaClient(process.env.TEST_DATABASE_URL!);
  app = createPrismaClient(process.env.TEST_DATABASE_APP_URL!);
  await owner.organization.create({ data: { id: orgId, name: 'CRM School', planStatus: 'active' } });
  await owner.branch.create({ data: { id: branchId, organizationId: orgId, code: 'C', name: 'CRM Main' } });
  const past = new Date(Date.now() - 60_000);
  await owner.enquiry.createMany({
    data: [
      { organizationId: orgId, branchId, childName: 'Due', classSought: '1', guardianName: 'G', mobile: '+916000111111', nextFollowUpAt: past },
      { organizationId: orgId, branchId, childName: 'Later', classSought: '1', guardianName: 'G', mobile: '+916000111112', nextFollowUpAt: new Date(Date.now() + 86_400_000) },
      { organizationId: orgId, branchId, childName: 'Lost', classSought: '1', guardianName: 'G', mobile: '+916000111113', nextFollowUpAt: past, stage: 'lost' },
    ],
  });
});
afterAll(async () => {
  await owner.$disconnect();
  await app.$disconnect();
});

describe('FR-ADM-02 follow-up reminders', () => {
  it('puts due follow-ups in the inbox once', async () => {
    await enquiryFollowUps(app);
    await enquiryFollowUps(app);
    const items = await owner.actionItem.findMany({ where: { organizationId: orgId, type: 'enquiry_follow_up' } });
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ assigneeRole: 'branch_admin', payload: { child: 'Due', cls: '1' } });
  });
});
