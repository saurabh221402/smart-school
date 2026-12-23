import { randomUUID } from 'node:crypto';
import { createPrismaClient, type PrismaClient } from '@smartschool/db';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { libraryOverdue } from './jobs/library';

let owner: PrismaClient;
let app: PrismaClient;
const orgId = randomUUID();
const branchId = randomUUID();
let loanId: string;

beforeAll(async () => {
  owner = createPrismaClient(process.env.TEST_DATABASE_URL!);
  app = createPrismaClient(process.env.TEST_DATABASE_APP_URL!);
  await owner.organization.create({ data: { id: orgId, name: 'Library School', planStatus: 'active' } });
  await owner.branch.create({ data: { id: branchId, organizationId: orgId, code: 'L', name: 'Library Main' } });
  const user = await owner.user.create({ data: { name: 'Parent', mobile: `+9160007${String(Math.floor(Math.random() * 1e5)).padStart(5, '0')}` } });
  const guardian = await owner.guardian.create({ data: { organizationId: orgId, userId: user.id, name: 'Parent', mobile: user.mobile! } });
  const student = await owner.student.create({ data: { organizationId: orgId, branchId, admissionNo: 'L/1', firstName: 'Ira' } });
  await owner.studentGuardian.create({ data: { organizationId: orgId, studentId: student.id, guardianId: guardian.id, relation: 'mother', isPrimary: true } });
  const book = await owner.book.create({ data: { organizationId: orgId, branchId, title: 'Malgudi Days', copies: { create: [{ organizationId: orgId, branchId, accessionNo: 'A1', status: 'issued' }] } }, include: { copies: true } });
  const day = (d: number) => new Date(Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth(), new Date().getUTCDate() + d));
  loanId = (await owner.bookLoan.create({ data: { organizationId: orgId, branchId, copyId: book.copies[0]!.id, studentId: student.id, issuedOn: day(-20), dueOn: day(-6), issuedBy: randomUUID() } })).id;
});
afterAll(async () => {
  await owner.$disconnect();
  await app.$disconnect();
});

describe('FR-LIB-01 overdue reminders', () => {
  it('reminds guardians once, then waits a week', async () => {
    const now = new Date();
    expect(await libraryOverdue(app, 'https://app.test', now)).toBeGreaterThanOrEqual(1);
    expect(await owner.message.count({ where: { organizationId: orgId, templateKey: 'library_overdue' } })).toBe(2); // in-app + WhatsApp
    expect(await libraryOverdue(app, 'https://app.test', new Date(now.getTime() + 3 * 86_400_000))).toBe(0);
    expect((await owner.bookLoan.findUniqueOrThrow({ where: { id: loanId } })).remindedAt).not.toBeNull();
    await libraryOverdue(app, 'https://app.test', new Date(now.getTime() + 8 * 86_400_000));
    expect(await owner.message.count({ where: { organizationId: orgId, templateKey: 'library_overdue' } })).toBe(4);
  });
});
