import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { as, buildSchool, buildWorld, isoDay, login, startApp, type School, type TestApp, type World } from './harness';

let t: TestApp;
let w: World;
let s: School;
const tok: Record<string, string> = {};
const api = (role: keyof World['members']) => as(t, tok[role]!, w.members[role].membershipId);
const key = () => randomUUID();
let heads: Record<string, string> = {};
let structureId: string;

const fees = async (studentId: string) => (await api('accountant').get(`/api/v1/fees/students/${studentId}`).expect(200)).body;

beforeAll(async () => {
  t = await startApp();
  w = await buildWorld(t.owner);
  for (const [k, m] of Object.entries(w.members)) tok[k] = await login(t, m);
  s = await buildSchool(t, w, tok.principal!, 4, w.members.parent.mobile);
  await api('accountant').post('/api/v1/fees/heads/defaults').expect(201);
  const list = (await api('accountant').get('/api/v1/fees/heads').expect(200)).body as Array<{ id: string; code: string }>;
  heads = Object.fromEntries(list.map((h) => [h.code, h.id]));
  const classId = (await t.owner.section.findUniqueOrThrow({ where: { id: s.sectionA } })).classId;
  const res = await api('accountant').post('/api/v1/fees/structures').send({
    name: 'Class 5 fees', classIds: [classId], plan: 'custom',
    installments: [
      { name: 'Term 1', dueOn: isoDay(-20), lines: [{ headId: heads.TUITION, amount: 100_000 }, { headId: heads.ANNUAL, amount: 50_000 }] },
      { name: 'Term 2', dueOn: isoDay(40), lines: [{ headId: heads.TUITION, amount: 100_000 }] },
    ],
  }).expect(201);
  structureId = res.body.ids[0];
}, 60_000);
afterAll(async () => t.close());

describe('FR-FEE-01..03 structures and invoices', () => {
  it('assigns to every active student of the class with gap-free invoice numbers', async () => {
    const r = await api('accountant').post(`/api/v1/fees/structures/${structureId}/assign`).send({}).expect(200);
    expect(r.body).toMatchObject({ assigned: 5, invoices: 10 }); // class 5: four in A, one in B
    const again = await api('accountant').post(`/api/v1/fees/structures/${structureId}/assign`).send({}).expect(200);
    expect(again.body.assigned).toBe(0);
    const invoices = await t.owner.invoice.findMany({ where: { structureId }, orderBy: { number: 'asc' } });
    const seq = invoices.map((i) => Number(i.number.split('/').pop()));
    expect(seq).toEqual(Array.from({ length: 10 }, (_, i) => seq[0]! + i));
    const f = await fees(s.students[0]!.id);
    expect(f.invoices.map((i: { status: string }) => i.status)).toEqual(['overdue', 'due']);
    expect(f.totals).toMatchObject({ due: 250_000, overdue: 150_000 });
  });

  it('teachers cannot see fees; parents see only their own child', async () => {
    await api('teacher').get(`/api/v1/fees/students/${s.students[0]!.id}`).expect(403);
    await api('parent').get(`/api/v1/fees/students/${s.students[0]!.id}`).expect(200);
    await api('parent').get(`/api/v1/fees/students/${s.students[1]!.id}`).expect(404);
  });

  it('structure changes apply to future unpaid installments only', async () => {
    const r = await api('accountant').put(`/api/v1/fees/structures/${structureId}`).send({
      applyTo: 'future_unpaid',
      installments: [
        { name: 'Term 1', dueOn: isoDay(-20), lines: [{ headId: heads.TUITION, amount: 100_000 }, { headId: heads.ANNUAL, amount: 50_000 }] },
        { name: 'Term 2', dueOn: isoDay(40), lines: [{ headId: heads.TUITION, amount: 110_000 }] },
      ],
    }).expect(200);
    expect(r.body.updatedInvoices).toBe(5);
    const f = await fees(s.students[3]!.id);
    expect(f.invoices.map((i: { total: number }) => i.total)).toEqual([150_000, 110_000]);
  });
});

describe('FR-FEE-06 counter collection', () => {
  it('needs an idempotency key', async () => {
    const r = await api('accountant').post('/api/v1/fees/collect').send({ studentId: s.students[0]!.id, amount: 1000, mode: 'cash' }).expect(400);
    expect(r.body.error.code).toBe('IDEMPOTENCY_KEY_REQUIRED');
  });

  it('collects a partial payment oldest-first, issues a receipt and queues the WhatsApp receipt; replays safely', async () => {
    const k = key();
    const body = { studentId: s.students[0]!.id, amount: 70_000, mode: 'cash' };
    const r1 = await api('accountant').post('/api/v1/fees/collect').set('idempotency-key', k).send(body).expect(201);
    expect(r1.body.receiptNumber).toMatch(/^RCPT\/MAIN\/\d{4}-\d{2}\/00001$/);
    const r2 = await api('accountant').post('/api/v1/fees/collect').set('idempotency-key', k).send(body).expect(201);
    expect(r2.body).toMatchObject({ receiptNumber: r1.body.receiptNumber, replayed: true });
    const f = await fees(s.students[0]!.id);
    expect(f.invoices[0]).toMatchObject({ paid: 70_000, balance: 80_000, status: 'overdue' });
    expect(f.invoices[1]).toMatchObject({ paid: 0 });
    expect(await t.owner.message.count({ where: { organizationId: w.orgId, templateKey: 'payment_receipt' } })).toBe(1);
    const verify = await t.http().get(`/api/v1/receipts/verify/${r1.body.verifyToken}`).expect(200);
    expect(verify.body).toMatchObject({ number: r1.body.receiptNumber, payment: { amount: 70_000 } });
    expect(verify.body.payment.amountInWords).toBe('Seven Hundred Rupees Only');
  });

  it('rejects more than is due and principals cannot be bypassed by teachers', async () => {
    const r = await api('accountant').post('/api/v1/fees/collect').set('idempotency-key', key()).send({ studentId: s.students[1]!.id, amount: 10_000_000, mode: 'cash' }).expect(422);
    expect(r.body.error.code).toBe('AMOUNT_EXCEEDS_DUE');
    await api('teacher').post('/api/v1/fees/collect').set('idempotency-key', key()).send({ studentId: s.students[1]!.id, amount: 100, mode: 'cash' }).expect(403);
  });

  it('a bounced cheque reopens the dues and adds the bounce charge', async () => {
    const st = s.students[2]!.id;
    const r = await api('accountant').post('/api/v1/fees/collect').set('idempotency-key', key()).send({ studentId: st, amount: 150_000, mode: 'cheque', cheque: { number: '123456', bank: 'SBI', date: isoDay(0) } }).expect(201);
    expect((await fees(st)).invoices[0].status).toBe('paid');
    await api('accountant').put(`/api/v1/fees/payments/${r.body.paymentId}/cheque`).send({ status: 'bounced' }).expect(200);
    const f = await fees(st);
    expect(f.invoices[0]).toMatchObject({ paid: 0, total: 200_000 });
    expect(f.payments[0]).toMatchObject({ status: 'bounced', receipt: { cancelled: true } });
  });
});

describe('FR-FEE-04 concessions', () => {
  it('applies only after the principal approves, from the inbox', async () => {
    const st = s.students[3]!.id;
    const c = await api('accountant').post('/api/v1/fees/concessions').send({ studentId: st, type: 'sibling', mode: 'percent', value: 1000, headIds: [heads.TUITION], reason: 'Second child' }).expect(201);
    expect(c.body).toMatchObject({ status: 'pending', approvalLevel: 'principal', estimatedAmount: 21_000 });
    expect((await fees(st)).totals.concession).toBe(0);
    const inbox = await api('principal').get('/api/v1/inbox').expect(200);
    expect(inbox.body.some((i: { entityId: string }) => i.entityId === c.body.id)).toBe(true);
    await api('accountant').post(`/api/v1/fees/concessions/${c.body.id}/decision`).send({ decision: 'approve' }).expect(403);
    await api('principal').post(`/api/v1/fees/concessions/${c.body.id}/decision`).send({ decision: 'approve' }).expect(200);
    expect((await fees(st)).totals.concession).toBe(21_000);
  });

  it('large concessions need the owner', async () => {
    const c = await api('accountant').post('/api/v1/fees/concessions').send({ studentId: s.students[1]!.id, type: 'need_based', mode: 'fixed', value: 3_000_000, headIds: [], reason: 'Hardship' }).expect(201);
    expect(c.body.approvalLevel).toBe('principal'); // capped by what is due (₹2,600 < ₹25,000 limit)
    const big = await api('accountant').post('/api/v1/fees/concessions').send({ studentId: s.students[1]!.id, type: 'merit', mode: 'percent', value: 10_000, headIds: [], reason: 'Topper' }).expect(201);
    expect(big.body.approvalLevel).toBe('principal');
    await t.owner.concession.update({ where: { id: big.body.id }, data: { approvalLevel: 'owner' } });
    const r = await api('principal').post(`/api/v1/fees/concessions/${big.body.id}/decision`).send({ decision: 'approve' }).expect(403);
    expect(r.body.error.code).toBe('FORBIDDEN');
    await api('owner', ).post(`/api/v1/fees/concessions/${big.body.id}/decision`).set('x-branch-id', w.branch1).send({ decision: 'reject' }).expect(200);
  });
});

describe('FR-FEE-07 online payment', () => {
  let paymentId: string;
  let orderId: string;
  it('parent starts a payment for an amount computed on the server', async () => {
    const f = await (await api('parent').get(`/api/v1/fees/students/${s.students[0]!.id}`).expect(200)).body;
    const open = f.invoices.filter((i: { balance: number }) => i.balance > 0).map((i: { id: string }) => i.id);
    const r = await api('parent').post('/api/v1/fees/pay').set('idempotency-key', key()).send({ studentId: s.students[0]!.id, invoiceIds: open }).expect(201);
    expect(r.body.amount).toBe(80_000 + 110_000);
    paymentId = r.body.paymentId;
    orderId = new URL(r.body.checkoutUrl).searchParams.get('order')!;
    const st = await api('parent').get(`/api/v1/fees/payments/${paymentId}/status`).expect(200);
    expect(st.body.status).toBe('pending');
    await api('parent').post('/api/v1/fees/pay').set('idempotency-key', key()).send({ studentId: s.students[1]!.id, invoiceIds: open }).expect(404);
  });

  it('a webhook with a bad signature is refused', async () => {
    const body = JSON.stringify({ type: 'payment.captured', orderId, paymentId: 'pay_x', amountPaise: 190_000, method: 'upi' });
    await t.http().post('/api/v1/webhooks/payments/mock').set('content-type', 'application/json').set('x-mock-signature', 'deadbeef').send(body).expect(403);
    expect((await api('parent').get(`/api/v1/fees/payments/${paymentId}/status`).expect(200)).body.status).toBe('pending');
  });

  it('marks paid only on the verified webhook, once, even after a failed attempt on the same order', async () => {
    await t.http().post('/api/v1/webhooks/mock-gateway/simulate').send({ orderId, outcome: 'failure' }).expect(200);
    expect((await api('parent').get(`/api/v1/fees/payments/${paymentId}/status`).expect(200)).body.status).toBe('failed');
    await t.http().post('/api/v1/webhooks/mock-gateway/simulate').send({ orderId, outcome: 'success' }).expect(200);
    await t.http().post('/api/v1/webhooks/mock-gateway/simulate').send({ orderId, outcome: 'success' }).expect(200);
    const st = await api('parent').get(`/api/v1/fees/payments/${paymentId}/status`).expect(200);
    expect(st.body).toMatchObject({ status: 'success', receipt: { number: expect.stringMatching(/^RCPT\//) } });
    const f = await fees(s.students[0]!.id);
    expect(f.totals.due).toBe(0);
    expect(await t.owner.paymentAllocation.count({ where: { paymentId } })).toBe(2);
  });
});

describe('FR-ATT-03 WhatsApp delivery webhook', () => {
  it('is not exposed when the provider has no webhooks (mock)', async () => {
    await t.http().post('/api/v1/webhooks/whatsapp').set('content-type', 'application/json').send('{}').expect(404);
    await t.http().get('/api/v1/webhooks/whatsapp?hub.mode=subscribe&hub.verify_token=x&hub.challenge=1').expect(403);
  });
});

describe('FR-FEE-09 reminders and FR-FEE-12 reports', () => {
  it('queues manual overdue reminders once a day per student', async () => {
    const r1 = await api('accountant').post('/api/v1/fees/reminders').send({ scope: 'overdue' }).expect(200);
    expect(r1.body.queued).toBeGreaterThan(0);
    const r2 = await api('accountant').post('/api/v1/fees/reminders').send({ scope: 'overdue' }).expect(200);
    expect(r2.body.queued).toBe(0);
  });

  it('collection, outstanding, defaulters with ageing, concessions and Excel', async () => {
    const c = await api('accountant').get(`/api/v1/fees/reports/collection?from=${isoDay(-1)}&to=${isoDay(0)}`).expect(200);
    expect(c.body.total).toBe(70_000 + 190_000);
    expect(c.body.byMode.map((m: { key: string }) => m.key).sort()).toEqual(['cash', 'online']);
    const o = await api('accountant').get('/api/v1/fees/reports/outstanding').expect(200);
    expect(o.body[0].className).toBe('5');
    const d = await api('accountant').get('/api/v1/fees/reports/defaulters').expect(200);
    expect(d.body.summary.find((b: { bucket: string }) => b.bucket === '0_30').students).toBeGreaterThan(0);
    await api('accountant').get('/api/v1/fees/reports/concessions').expect(200);
    await api('accountant').get('/api/v1/fees/reports/defaulters/xlsx').expect(200).expect('content-type', /spreadsheetml/);
  });
});

describe('FR-CRT-01 certificates', () => {
  it('issues bonafide and fee certificates with serial numbers and a public check', async () => {
    const b = await api('principal').post('/api/v1/certificates').send({ studentId: s.students[0]!.id, type: 'bonafide' }).expect(201);
    expect(b.body.serialNo).toMatch(/^BC\/MAIN\/\d{4}-\d{2}\/0001$/);
    const f = await api('principal').post('/api/v1/certificates').send({ studentId: s.students[0]!.id, type: 'fee' }).expect(201);
    expect(f.body.data).toMatchObject({ totalPaid: 260_000 });
    expect(f.body.data.tuitionPaid).toBeGreaterThan(0);
    const v = await t.http().get(`/api/v1/certificates/verify/${b.body.verifyToken}`).expect(200);
    expect(v.body).toMatchObject({ type: 'bonafide', serialNo: b.body.serialNo });
  });

  it('transfer certificate only for students who left with dues cleared', async () => {
    const st = s.students[2]!.id;
    await api('principal').post('/api/v1/certificates').send({ studentId: st, type: 'transfer' }).expect(400);
    await api('principal').post(`/api/v1/students/${st}/leave`).send({ leftOn: isoDay(0), reason: 'Relocation' }).expect(200);
    const r = await api('principal').post('/api/v1/certificates').send({ studentId: st, type: 'transfer' }).expect(400);
    expect(r.body.error.details.reason).toBe('dues_pending');
  });
});

describe('FR-FEE-11 day close', () => {
  it('shows totals by mode, records the cash difference and then locks the day', async () => {
    const totals = await api('accountant').get('/api/v1/fees/day-close').expect(200);
    expect(totals.body.cashExpected).toBe(70_000);
    const closed = await api('accountant').post('/api/v1/fees/day-close').send({ date: isoDay(0), cashCounted: 69_000, note: 'short by 10' }).expect(201);
    expect(closed.body.closed.difference).toBe(-1_000);
    const r = await api('accountant').post('/api/v1/fees/collect').set('idempotency-key', key()).send({ studentId: s.students[1]!.id, amount: 100, mode: 'cash' }).expect(409);
    expect(r.body.error.code).toBe('DAY_CLOSED');
    const receipt = await t.owner.receipt.findFirstOrThrow({ where: { organizationId: w.orgId, cancelledAt: null, payment: { mode: 'cash' } } });
    await api('accountant').post(`/api/v1/fees/receipts/${receipt.id}/cancel`).send({ reason: 'Wrong student' }).expect(409);
    await api('principal').post(`/api/v1/fees/receipts/${receipt.id}/cancel`).send({ reason: 'Wrong student' }).expect(200);
  });
});
