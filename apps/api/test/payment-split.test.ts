import { randomUUID } from 'node:crypto';
import type { MockPaymentGateway, Providers } from '@smartschool/providers';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PROVIDERS } from '../src/modules/providers/providers.module';
import { as, buildSchool, buildWorld, isoDay, login, startApp, type School, type TestApp, type World } from './harness';

let t: TestApp;
let w: World;
let s: School;
const tok: Record<string, string> = {};
const api = (role: keyof World['members'], branch?: string) => as(t, tok[role]!, w.members[role].membershipId, branch);
let invoiceId: string;

beforeAll(async () => {
  t = await startApp();
  w = await buildWorld(t.owner);
  for (const [k, m] of Object.entries(w.members)) tok[k] = await login(t, m);
  s = await buildSchool(t, w, tok.principal!, 1, w.members.parent.mobile);
  await api('accountant').post('/api/v1/fees/heads/defaults').expect(201);
  const heads = Object.fromEntries(((await api('accountant').get('/api/v1/fees/heads').expect(200)).body as Array<{ id: string; code: string }>).map((h) => [h.code, h.id]));
  const classId = (await t.owner.section.findUniqueOrThrow({ where: { id: s.sectionA } })).classId;
  const st = await api('accountant').post('/api/v1/fees/structures').send({ name: 'Fees', classIds: [classId], plan: 'annual', installments: [{ name: 'Year', dueOn: isoDay(10), lines: [{ headId: heads.TUITION, amount: 500_000 }] }] }).expect(201);
  await api('accountant').post(`/api/v1/fees/structures/${st.body.ids[0]}/assign`).send({}).expect(200);
  invoiceId = (await t.owner.invoice.findFirstOrThrow({ where: { studentId: s.students[0]!.id } })).id;
}, 60_000);
afterAll(async () => t.close());

describe('FR-FEE-14 payment split by branch', () => {
  it('only the owner sets a branch linked account, validated and audited', async () => {
    await api('principal').put(`/api/v1/branches/${w.branch1}/payment-account`).send({ accountId: 'acc_Main1234567890' }).expect(403);
    await api('owner', w.branch1).put(`/api/v1/branches/${w.branch1}/payment-account`).send({ accountId: 'bank-123' }).expect(400);
    const r = await api('owner', w.branch1).put(`/api/v1/branches/${w.branch1}/payment-account`).send({ accountId: 'acc_Main1234567890' }).expect(200);
    expect(r.body.paymentAccountId).toBe('acc_Main1234567890');
    expect(await t.owner.auditLog.count({ where: { organizationId: w.orgId, action: 'branch.payment_account' } })).toBe(1);
  });

  it('routes the online payment to the branch account and reports settlement per branch', async () => {
    const res = await api('parent').post('/api/v1/fees/pay').set('idempotency-key', randomUUID()).send({ studentId: s.students[0]!.id, invoiceIds: [invoiceId] }).expect(201);
    const orderId = new URL(res.body.checkoutUrl).searchParams.get('order')!;
    const gateway = t.app.get<Providers>(PROVIDERS).payments as MockPaymentGateway;
    expect(gateway.orders.get(orderId)).toMatchObject({ amountPaise: 500_000, linkedAccountId: 'acc_Main1234567890' });
    await t.http().post('/api/v1/webhooks/mock-gateway/simulate').send({ orderId, outcome: 'success' }).expect(200);
    const rep = (await api('owner').get(`/api/v1/fees/reports/settlement?from=${isoDay(-1)}&to=${isoDay()}`).expect(200)).body;
    expect(rep.branches.find((b: { branchId: string }) => b.branchId === w.branch1)).toMatchObject({ settlesTo: 'acc_Main1234567890', payments: 1, gross: 500_000 });
    expect(rep.branches.find((b: { branchId: string }) => b.branchId === w.branch2)).toMatchObject({ settlesTo: null, payments: 0 });
    await api('teacher').get(`/api/v1/fees/reports/settlement?from=${isoDay(-1)}&to=${isoDay()}`).expect(403);
  });
});
