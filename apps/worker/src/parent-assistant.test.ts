import { randomUUID } from 'node:crypto';
import { isoDate, todayIn } from '@smartschool/contracts';
import { createPrismaClient, type PrismaClient, routeParentQuestion, withContext } from '@smartschool/db';
import { createProviders } from '@smartschool/providers';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { answerParent } from './ai/parent-assistant';
import { aiHousekeeping } from './jobs/ai';

let owner: PrismaClient;
let app: PrismaClient;
const orgId = randomUUID();
const branchId = randomUUID();
const mobile = `+9160009${String(Math.floor(Math.random() * 1e5)).padStart(5, '0')}`;
let guardianId: string;
let studentId: string;
const providers = createProviders({});
const today = todayIn();

beforeAll(async () => {
  owner = createPrismaClient(process.env.TEST_DATABASE_URL!);
  app = createPrismaClient(process.env.TEST_DATABASE_APP_URL!);
  await owner.organization.create({ data: { id: orgId, name: 'Assistant School', planStatus: 'active' } });
  await owner.branch.create({ data: { id: branchId, organizationId: orgId, code: 'A', name: 'Assistant Main' } });
  const year = await owner.academicYear.create({ data: { organizationId: orgId, branchId, name: '2026-27', startsOn: new Date(Date.now() - 200 * 864e5), endsOn: new Date(Date.now() + 160 * 864e5), isCurrent: true } });
  const cls = await owner.class.create({ data: { organizationId: orgId, branchId, academicYearId: year.id, name: '4', order: 6 } });
  const section = await owner.section.create({ data: { organizationId: orgId, branchId, academicYearId: year.id, classId: cls.id, name: 'A' } });
  const subject = await owner.subject.create({ data: { organizationId: orgId, branchId, code: 'SCI', name: 'Science' } });
  const student = await owner.student.create({ data: { organizationId: orgId, branchId, admissionNo: 'A/1', firstName: 'Riya' } });
  studentId = student.id;
  await owner.enrolment.create({ data: { organizationId: orgId, branchId, studentId, academicYearId: year.id, sectionId: section.id } });
  const user = await owner.user.create({ data: { name: 'Meena Sharma', mobile } });
  guardianId = (await owner.guardian.create({ data: { organizationId: orgId, userId: user.id, name: 'Meena Sharma', mobile } })).id;
  await owner.studentGuardian.create({ data: { organizationId: orgId, studentId, guardianId, relation: 'mother', isPrimary: true } });
  await owner.homework.create({ data: { organizationId: orgId, branchId, sectionId: section.id, subjectId: subject.id, title: 'Draw the water cycle', assignedOn: today, dueOn: new Date(today.getTime() + 2 * 864e5), createdBy: randomUUID() } });
  await owner.invoice.create({ data: { organizationId: orgId, branchId, academicYearId: year.id, studentId, number: 'INV/A/1', title: 'Term 2', dueOn: new Date(today.getTime() - 5 * 864e5), subtotal: 450000n, total: 450000n, balance: 450000n, status: 'overdue' } });
});
afterAll(async () => {
  await owner.$disconnect();
  await app.$disconnect();
});

describe('FR-AI-04 parent WhatsApp assistant', () => {
  it('routes only when the school has AI and the assistant on, and only for registered numbers', async () => {
    const route = (from: string) => withContext(app, { kind: 'platform' }, (tx) => routeParentQuestion(tx, from, 'What is the homework today?'));
    expect(await route(mobile.slice(1))).toEqual([]);
    await owner.branchModule.create({ data: { organizationId: orgId, branchId, moduleKey: 'ai', enabled: true, source: 'addon' } });
    expect(await route(mobile.slice(1))).toEqual([]); // assistant still off
    await owner.setting.create({ data: { organizationId: orgId, branchId, scope: 'branch', key: 'ai.whatsappAssistant', value: true } });
    expect(await route(mobile.slice(1))).toEqual([orgId]);
    expect(await route('919999999999')).toEqual([]);
    expect(await owner.outbox.count({ where: { organizationId: orgId, eventType: 'parent.question' } })).toBe(1);
  });

  it("answers from the parent's own child's homework and fees, with the pay link", async () => {
    const ctx = { kind: 'tenant' as const, organizationId: orgId, branchId };
    const hw = await withContext(app, ctx, (tx) => answerParent(tx, providers, 'https://app.test', { organizationId: orgId, mobile, text: 'What is the homework today?', guardianId }));
    expect(hw).toMatchObject({ escalated: false, tools: ['child_homework'] });
    expect(hw!.reply).toContain('Draw the water cycle');
    expect(hw!.reply).toContain(isoDate(today));
    const fees = await withContext(app, ctx, (tx) => answerParent(tx, providers, 'https://app.test', { organizationId: orgId, mobile, text: 'How much fee is due?', guardianId }));
    expect(fees!.reply).toContain(`https://app.test/pay?student=${studentId}`);
  });

  it('hands other questions to the office inbox and tells the parent', async () => {
    const ctx = { kind: 'tenant' as const, organizationId: orgId, branchId };
    const r = await withContext(app, ctx, (tx) => answerParent(tx, providers, 'https://app.test', { organizationId: orgId, mobile, text: 'My son was bullied in the bus', guardianId }));
    expect(r).toMatchObject({ escalated: true });
    expect(r!.reply).toContain('passed your question');
    const item = await owner.actionItem.findFirstOrThrow({ where: { organizationId: orgId, type: 'parent_question' } });
    expect(item.payload).toMatchObject({ question: 'My son was bullied in the bus' });
    // A number that is not this guardian's gets nothing.
    expect(await withContext(app, ctx, (tx) => answerParent(tx, providers, 'https://app.test', { organizationId: orgId, mobile: '+919999999999', text: 'fees?', guardianId }))).toBeNull();
  });

  it('ADR-0015 clears question text after 90 days but keeps the usage row', async () => {
    const old = await owner.aiUsage.create({ data: { organizationId: orgId, branchId, purpose: 'ask', question: 'old question', tools: [], inputTokens: 1, outputTokens: 1, model: 'mock', outcome: 'ok', createdAt: new Date(Date.now() - 91 * 864e5) } });
    const fresh = await owner.aiUsage.create({ data: { organizationId: orgId, branchId, purpose: 'ask', question: 'new question', tools: [], inputTokens: 1, outputTokens: 1, model: 'mock', outcome: 'ok' } });
    expect(await aiHousekeeping(owner)).toBeGreaterThanOrEqual(1);
    expect((await owner.aiUsage.findUniqueOrThrow({ where: { id: old.id } })).question).toBeNull();
    expect((await owner.aiUsage.findUniqueOrThrow({ where: { id: fresh.id } })).question).toBe('new question');
  });
});
