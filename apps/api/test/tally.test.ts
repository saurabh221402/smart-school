import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { IamService } from '../src/common/auth/iam.service';
import { as, buildSchool, buildWorld, isoDay, login, startApp, type School, type TestApp, type World } from './harness';

let t: TestApp;
let w: World;
let s: School;
const tok: Record<string, string> = {};
const api = (role: keyof World['members'], branch?: string) => as(t, tok[role]!, w.members[role].membershipId, branch);

beforeAll(async () => {
  t = await startApp();
  w = await buildWorld(t.owner);
  for (const [k, m] of Object.entries(w.members)) tok[k] = await login(t, m);
  s = await buildSchool(t, w, tok.principal!, 2);
  await api('accountant').post('/api/v1/fees/heads/defaults').expect(201);
  const heads = Object.fromEntries(((await api('accountant').get('/api/v1/fees/heads').expect(200)).body as Array<{ id: string; code: string }>).map((h) => [h.code, h.id]));
  const classId = (await t.owner.section.findUniqueOrThrow({ where: { id: s.sectionA } })).classId;
  const st = await api('accountant').post('/api/v1/fees/structures').send({ name: 'Class 5', classIds: [classId], plan: 'annual', installments: [{ name: 'Year', dueOn: isoDay(10), lines: [{ headId: heads.TUITION, amount: 200_000 }, { headId: heads.LAB, amount: 100_000 }] }] }).expect(201);
  await api('accountant').post(`/api/v1/fees/structures/${st.body.ids[0]}/assign`).send({}).expect(200);
  await api('accountant').post('/api/v1/fees/collect').set('idempotency-key', randomUUID()).send({ studentId: s.students[0]!.id, amount: 150_000, mode: 'cash' }).expect(201);
  await api('accountant').post('/api/v1/fees/collect').set('idempotency-key', randomUUID()).send({ studentId: s.students[1]!.id, amount: 300_000, mode: 'upi', reference: 'UTR123' }).expect(201);
}, 60_000);
afterAll(async () => t.close());

describe('FR-FEE-13 Tally export', () => {
  it('is an add-on; ledger names are configurable per head', async () => {
    await api('accountant').get('/api/v1/tally/settings').expect(402);
    await t.owner.branchModule.create({ data: { organizationId: w.orgId, branchId: w.branch1, moduleKey: 'tally', enabled: true, source: 'addon' } });
    t.app.get(IamService).invalidate();
    const cfg = (await api('accountant').get('/api/v1/tally/settings').expect(200)).body;
    expect(cfg).toMatchObject({ cashLedger: 'Cash', bankLedger: 'Bank Account' });
    expect(cfg.heads.find((h: { code: string }) => h.code === 'TUITION').ledger).toBe('Tuition fee');
    const saved = (await api('accountant').put('/api/v1/tally/settings').send({ ...cfg, heads: undefined, company: 'Green Valley School', headLedgers: { TUITION: 'Tuition Fees Received' } }).expect(200)).body;
    expect(saved.heads.find((h: { code: string }) => h.code === 'TUITION').ledger).toBe('Tuition Fees Received');
    await api('teacher').get('/api/v1/tally/settings').expect(403);
  });

  it('exports the day as balanced receipt vouchers that Tally can import', async () => {
    const sum = (await api('accountant').get('/api/v1/tally/summary').expect(200)).body;
    expect(sum.total).toBe(450_000);
    const res = await api('accountant').get('/api/v1/tally/vouchers.xml').expect(200);
    expect(res.headers['content-type']).toContain('application/xml');
    const xml = res.text;
    expect(xml.match(/<VOUCHER /g)).toHaveLength(2);
    expect(xml).toContain('<SVCURRENTCOMPANY>Green Valley School</SVCURRENTCOMPANY>');
    // Cash ₹1,500 split 2:1 over tuition and lab; UPI goes to the bank ledger.
    expect(xml).toContain('<LEDGERNAME>Cash</LEDGERNAME><ISDEEMEDPOSITIVE>Yes</ISDEEMEDPOSITIVE><AMOUNT>-1500.00</AMOUNT>');
    expect(xml).toContain('<LEDGERNAME>Tuition Fees Received</LEDGERNAME><ISDEEMEDPOSITIVE>No</ISDEEMEDPOSITIVE><AMOUNT>1000.00</AMOUNT>');
    expect(xml).toContain('<LEDGERNAME>Bank Account</LEDGERNAME><ISDEEMEDPOSITIVE>Yes</ISDEEMEDPOSITIVE><AMOUNT>-3000.00</AMOUNT>');
    // Every voucher balances.
    for (const v of xml.split('<VOUCHER ').slice(1)) {
      const amounts = [...v.matchAll(/<AMOUNT>(-?[\d.]+)<\/AMOUNT>/g)].map((m) => Math.round(Number(m[1]) * 100));
      expect(amounts.reduce((a, b) => a + b, 0)).toBe(0);
    }
    const masters = await api('accountant').get('/api/v1/tally/masters.xml').expect(200);
    expect(masters.text).toContain('<LEDGER NAME="Tuition Fees Received" ACTION="Create">');
    await api('accountant').get(`/api/v1/tally/vouchers.xml?from=${isoDay(-200)}&to=${isoDay()}`).expect(400);
  });
});
