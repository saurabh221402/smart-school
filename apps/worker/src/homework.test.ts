import { randomUUID } from 'node:crypto';
import { todayIn } from '@smartschool/contracts';
import { createPrismaClient, type PrismaClient } from '@smartschool/db';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { homeworkDigest } from './jobs/homework';

let owner: PrismaClient;
let app: PrismaClient;
const orgId = randomUUID();
const branchId = randomUUID();
let sectionId: string;
let subjectId: string;

beforeAll(async () => {
  owner = createPrismaClient(process.env.TEST_DATABASE_URL!);
  app = createPrismaClient(process.env.TEST_DATABASE_APP_URL!);
  await owner.organization.create({ data: { id: orgId, name: 'HW school' } });
  await owner.branch.create({ data: { id: branchId, organizationId: orgId, code: 'HW', name: 'HW' } });
  await owner.setting.create({ data: { organizationId: orgId, branchId, scope: 'branch', key: 'homework.digestAt', value: '00:00' } });
  const year = await owner.academicYear.create({ data: { organizationId: orgId, branchId, name: '2026-27', startsOn: new Date('2026-04-01'), endsOn: new Date('2027-03-31'), isCurrent: true } });
  const cls = await owner.class.create({ data: { organizationId: orgId, branchId, academicYearId: year.id, name: '3', order: 5 } });
  sectionId = (await owner.section.create({ data: { organizationId: orgId, branchId, academicYearId: year.id, classId: cls.id, name: 'A' } })).id;
  subjectId = (await owner.subject.create({ data: { organizationId: orgId, branchId, code: 'ENG', name: 'English' } })).id;
  for (const name of ['Ira', 'Dev']) {
    const st = await owner.student.create({ data: { organizationId: orgId, branchId, admissionNo: `HW-${name}`, firstName: name } });
    await owner.enrolment.create({ data: { organizationId: orgId, branchId, studentId: st.id, academicYearId: year.id, sectionId } });
    const g = await owner.guardian.create({ data: { organizationId: orgId, name: `Parent of ${name}`, mobile: `+9160009${Math.floor(Math.random() * 1e5).toString().padStart(5, '0')}` } });
    await owner.studentGuardian.create({ data: { organizationId: orgId, studentId: st.id, guardianId: g.id, relation: 'mother', isPrimary: true } });
  }
});
afterAll(async () => {
  await owner.$disconnect();
  await app.$disconnect();
});

describe('FR-HW-01 daily digest', () => {
  it('sends one message per child for all of today\'s homework, once', async () => {
    const today = todayIn('Asia/Kolkata');
    for (const title of ['Read page 4', 'Spellings']) {
      await owner.homework.create({ data: { organizationId: orgId, branchId, sectionId, subjectId, title, assignedOn: today, dueOn: today, createdBy: randomUUID() } });
    }
    await homeworkDigest(app, 'https://app.example.in');
    const msgs = await owner.message.findMany({ where: { organizationId: orgId, templateKey: 'homework_digest', channel: 'whatsapp' } });
    expect(msgs).toHaveLength(2);
    expect((msgs[0]!.payload as { count: string }).count).toBe('2');
    expect(await homeworkDigest(app, 'https://app.example.in')).toBe(0);
    expect(await owner.homework.count({ where: { branchId, digestedAt: null } })).toBe(0);
  });
});
