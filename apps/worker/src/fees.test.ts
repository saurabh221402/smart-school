import { randomUUID } from 'node:crypto';
import { todayIn } from '@smartschool/contracts';
import { createPrismaClient, type PrismaClient } from '@smartschool/db';
import { MockPaymentGateway } from '@smartschool/providers';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { applyFines, reconcileSettlements } from './jobs/fees';

let owner: PrismaClient;
let app: PrismaClient;
const orgId = randomUUID();
const branchId = randomUUID();
const studentId = randomUUID();

beforeAll(async () => {
  owner = createPrismaClient(process.env.TEST_DATABASE_URL!);
  app = createPrismaClient(process.env.TEST_DATABASE_APP_URL!);
  await owner.organization.create({ data: { id: orgId, name: 'Fee jobs school' } });
  await owner.branch.create({ data: { id: branchId, organizationId: orgId, code: 'F', name: 'F' } });
  const yearId = randomUUID();
  await owner.academicYear.create({ data: { id: yearId, organizationId: orgId, branchId, name: '2026-27', startsOn: new Date('2026-04-01'), endsOn: new Date('2027-03-31'), isCurrent: true } });
  await owner.student.create({ data: { id: studentId, organizationId: orgId, branchId, admissionNo: 'F-1', firstName: 'F' } });
});
afterAll(async () => {
  await owner.$disconnect();
  await app.$disconnect();
});

describe('FR-FEE-05 daily fines', () => {
  it('charges per-day fines after grace, capped, and leaves waived fines alone', async () => {
    const today = todayIn('Asia/Kolkata');
    const dueOn = new Date(today.getTime() - 15 * 864e5);
    const yearId = (await owner.academicYear.findFirstOrThrow({ where: { branchId } })).id;
    const mk = (fineWaived: boolean) =>
      owner.invoice.create({
        data: { organizationId: orgId, branchId, academicYearId: yearId, studentId, number: `I-${randomUUID().slice(0, 6)}`, title: 'Q', dueOn, subtotal: 100_000n, total: 100_000n, balance: 100_000n, fineWaived, lines: { create: [{ organizationId: orgId, name: 'Tuition', amount: 100_000n }] } },
      });
    const a = await mk(false);
    const b = await mk(true);
    await owner.fineRule.create({ data: { organizationId: orgId, branchId, type: 'per_day', amount: 1_000n, graceDays: 5, cap: 8_000n } });
    await applyFines(app);
    const fa = await owner.invoice.findUniqueOrThrow({ where: { id: a.id } });
    expect(Number(fa.fine)).toBe(8_000); // 10 days late × ₹10, capped at ₹80
    expect(Number(fa.total)).toBe(108_000);
    expect(fa.status).toBe('overdue');
    const fb = await owner.invoice.findUniqueOrThrow({ where: { id: b.id } });
    expect(Number(fb.total)).toBe(100_000);
  });
});

describe('FR-FEE-07 reconciliation', () => {
  it('matches settlements to payments and flags unsettled ones', async () => {
    const gw = new MockPaymentGateway('s', 'http://x');
    const payId = `pay_${randomUUID().slice(0, 8)}`;
    await owner.payment.create({ data: { organizationId: orgId, branchId, studentId, amount: 50_000n, mode: 'online', status: 'success', idempotencyKey: randomUUID(), gatewayPaymentId: payId, gatewayOrderId: `o_${payId}` } });
    const body = JSON.stringify({ type: 'payment.captured', orderId: `o_${payId}`, paymentId: payId, amountPaise: 50_000, method: 'upi' });
    gw.verifyWebhook(Buffer.from(body), { 'x-mock-signature': gw.sign(body) });
    const stale = await owner.payment.create({ data: { organizationId: orgId, branchId, studentId, amount: 10_000n, mode: 'online', status: 'success', idempotencyKey: randomUUID(), gatewayPaymentId: `pay_${randomUUID().slice(0, 8)}` } });
    await owner.$executeRaw`UPDATE payments SET updated_at = now() - interval '5 days' WHERE id = ${stale.id}::uuid`;
    const r = await reconcileSettlements(app, gw);
    expect(r.matched).toBeGreaterThanOrEqual(1);
    expect((await owner.payment.findFirstOrThrow({ where: { gatewayPaymentId: payId } })).settledAt).not.toBeNull();
    expect(await owner.actionItem.count({ where: { organizationId: orgId, type: 'reconciliation_mismatch', entityId: stale.id } })).toBe(1);
  });
});
