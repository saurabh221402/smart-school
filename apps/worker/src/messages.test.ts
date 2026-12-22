import { randomUUID } from 'node:crypto';
import { todayIn } from '@smartschool/contracts';
import { createPrismaClient, type PrismaClient } from '@smartschool/db';
import { createProviders } from '@smartschool/providers';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { attendanceNotMarked } from './jobs/attendance-not-marked';
import { MessageDispatcher } from './messages';

let owner: PrismaClient;
let app: PrismaClient;
const silent = { info: () => {}, error: () => {} };
const orgId = randomUUID();
const branchId = randomUUID();
const providers = createProviders({});

async function queue(n: number, opts: { template?: string; to?: string; critical?: boolean } = {}) {
  const ids: string[] = [];
  for (let i = 0; i < n; i++) {
    const id = randomUUID();
    ids.push(id);
    await owner.message.create({
      data: { id, organizationId: orgId, branchId, to: opts.to ?? '+916000111222', channel: 'whatsapp', templateKey: opts.template ?? 'absence_alert', payload: { student: 'A', date: '01-01-2027', school: 'S' }, critical: opts.critical ?? false, idempotencyKey: id },
    });
  }
  return ids;
}

beforeAll(async () => {
  owner = createPrismaClient(process.env.TEST_DATABASE_URL!);
  app = createPrismaClient(process.env.TEST_DATABASE_APP_URL!);
  await owner.organization.create({ data: { id: orgId, name: 'Msg school' } });
  await owner.branch.create({ data: { id: branchId, organizationId: orgId, code: 'M', name: 'Msg branch' } });
});
afterAll(async () => {
  await owner.$disconnect();
  await app.$disconnect();
});

describe('message dispatcher (FR-COM-02/03)', () => {
  it('sends, logs provider and cost, and charges credits', async () => {
    await owner.creditLedger.create({ data: { organizationId: orgId, branchId, delta: 3, reason: 'allowance' } });
    const ids = await queue(2);
    const d = new MessageDispatcher(app, providers, silent);
    while ((await d.tick()) > 0);
    const sent = await owner.message.findMany({ where: { id: { in: ids } } });
    expect(sent.every((m) => m.status === 'delivered' && m.costCredits === 1 && m.provider === 'mock')).toBe(true);
    const bal = await owner.creditLedger.aggregate({ where: { branchId }, _sum: { delta: true } });
    expect(bal._sum.delta).toBe(1);
  });

  it('at zero balance skips normal messages but sends critical ones as overage', async () => {
    const d = new MessageDispatcher(app, providers, silent);
    await queue(1); // uses the last credit
    while ((await d.tick()) > 0);
    const normal = await queue(1);
    const critical = await queue(1, { template: 'emergency', critical: true });
    while ((await d.tick()) > 0);
    expect((await owner.message.findUniqueOrThrow({ where: { id: normal[0]! } })).status).toBe('skipped');
    expect((await owner.message.findUniqueOrThrow({ where: { id: critical[0]! } })).status).toBe('delivered');
    expect(await owner.creditLedger.count({ where: { branchId, reason: 'overage' } })).toBe(1);
  });

  it('raises a low-credit inbox item for the office (10% of allowance)', async () => {
    expect(await owner.actionItem.count({ where: { organizationId: orgId, type: 'low_credits' } })).toBe(1);
  });

  it('falls back to SMS when WhatsApp is not delivered in time', async () => {
    await owner.creditLedger.create({ data: { organizationId: orgId, branchId, delta: 10, reason: 'purchase' } });
    const [id] = await queue(1, { to: '+916000110000' }); // mock: never delivered
    const d = new MessageDispatcher(app, providers, silent, { fallbackMinutes: 0 });
    while ((await d.tick()) > 0);
    expect((await owner.message.findUniqueOrThrow({ where: { id: id! } })).status).toBe('sent');
    await new Promise((r) => setTimeout(r, 50));
    expect(await d.fallback()).toBeGreaterThanOrEqual(1);
    await d.fallback(); // idempotent
    const sms = await owner.message.findMany({ where: { fallbackOfId: id! } });
    expect(sms).toHaveLength(1);
    expect(sms[0]!.channel).toBe('sms');
    while ((await d.tick()) > 0);
    expect((await owner.message.findUniqueOrThrow({ where: { id: sms[0]!.id } })).status).toBe('delivered');
  });
});

describe('FR-ATT-07 attendance not marked', () => {
  it('reminds the class teacher once and puts it in the principal inbox, only after the reminder time', async () => {
    const today = todayIn('Asia/Kolkata');
    const yearId = randomUUID();
    await owner.academicYear.create({ data: { id: yearId, organizationId: orgId, branchId, name: '2099-00', startsOn: new Date(today.getTime() - 30 * 864e5), endsOn: new Date(today.getTime() + 300 * 864e5), isCurrent: true } });
    await owner.setting.create({ data: { scope: 'branch', organizationId: orgId, branchId, key: 'attendance.weeklyOffDays', value: [] } });
    const classId = randomUUID();
    const sectionId = randomUUID();
    await owner.class.create({ data: { id: classId, organizationId: orgId, branchId, academicYearId: yearId, name: '3', order: 5 } });
    await owner.section.create({ data: { id: sectionId, organizationId: orgId, branchId, academicYearId: yearId, classId, name: 'A' } });
    const role = await owner.role.findFirstOrThrow({ where: { key: 'teacher', organizationId: null } });
    const user = await owner.user.create({ data: { name: 'Teacher T', mobile: `+91600022${String(Math.floor(Math.random() * 1e4)).padStart(4, '0')}` } });
    const m = await owner.membership.create({ data: { userId: user.id, organizationId: orgId, branchId, roleId: role.id } });
    await owner.teacherAssignment.create({ data: { organizationId: orgId, branchId, membershipId: m.id, sectionId, isClassTeacher: true } });
    const student = await owner.student.create({ data: { organizationId: orgId, branchId, admissionNo: 'NM-1', firstName: 'S' } });
    await owner.enrolment.create({ data: { organizationId: orgId, branchId, studentId: student.id, academicYearId: yearId, sectionId } });

    const early = new Date(`${today.toISOString().slice(0, 10)}T03:30:00Z`); // 09:00 IST
    const late = new Date(`${today.toISOString().slice(0, 10)}T05:30:00Z`); // 11:00 IST
    await attendanceNotMarked(app, early);
    expect(await owner.actionItem.count({ where: { organizationId: orgId, type: 'attendance_not_marked' } })).toBe(0);
    await attendanceNotMarked(app, late);
    await attendanceNotMarked(app, late);
    expect(await owner.message.count({ where: { organizationId: orgId, templateKey: 'attendance_not_marked' } })).toBe(1);
    const items = await owner.actionItem.findMany({ where: { organizationId: orgId, type: 'attendance_not_marked' } });
    expect(items.map((i) => i.assigneeRole ?? 'teacher').sort()).toEqual(['principal', 'teacher']);
  });
});
