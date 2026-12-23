import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { IamService } from '../src/common/auth/iam.service';
import { AuthService } from '../src/modules/auth/auth.service';
import { as, buildWorld, fakeMobile, login, startApp, type TestApp, type World } from './harness';

let t: TestApp;
let w: World;
const tok: Record<string, string> = {};
const api = (role: keyof World['members'], branch?: string) => as(t, tok[role]!, w.members[role].membershipId, branch);
let owner: ReturnType<typeof as>;
let orgId: string;
let branchId: string;
const mobile = fakeMobile();
const schoolName = `Bright Future ${randomUUID().slice(0, 6)}`;

beforeAll(async () => {
  t = await startApp();
  w = await buildWorld(t.owner);
  for (const [k, m] of Object.entries(w.members)) tok[k] = await login(t, m);
}, 60_000);
afterAll(async () => t.close());

const pay = async (checkoutUrl: string) => {
  const orderId = new URL(checkoutUrl).searchParams.get('order')!;
  await t.http().post('/api/v1/webhooks/mock-gateway/simulate').send({ orderId, outcome: 'success' }).expect(200);
};

describe('FR-ONB-01 self-serve signup', () => {
  const form = { schoolName, city: 'Jaipur', state: 'Rajasthan', board: 'CBSE', students: 420, adminName: 'Kiran Rathore', mobile, password: 'Bright-Future-2027' };
  it('verifies the mobile by OTP, then creates a Growth trial with the owner signed in', async () => {
    await t.http().post('/api/v1/public/signup/otp').send({ mobile }).expect(202);
    const code = t.app.get(AuthService).devOtps.get(mobile)!;
    await t.http().post('/api/v1/public/signup').send({ ...form, code: code === '000000' ? '111111' : '000000' }).expect(401);
    await t.http().post('/api/v1/public/signup/otp').send({ mobile }).expect(202);
    const fresh = t.app.get(AuthService).devOtps.get(mobile)!;
    const r = await t.http().post('/api/v1/public/signup').send({ ...form, code: fresh }).expect(201);
    expect(r.headers['set-cookie']?.[0]).toContain('HttpOnly');
    const m = r.body.memberships[0];
    expect(m).toMatchObject({ role: 'owner', organizationName: schoolName });
    owner = as(t, r.body.accessToken, m.id);
    const org = await t.owner.organization.findFirstOrThrow({ where: { name: schoolName } });
    orgId = org.id;
    expect(org).toMatchObject({ planKey: 'growth', planStatus: 'trial', state: 'Rajasthan' });
    branchId = (await t.owner.branch.findFirstOrThrow({ where: { organizationId: orgId } })).id;
    expect((await t.owner.creditLedger.aggregate({ where: { branchId }, _sum: { delta: true } }))._sum.delta).toBe(500);
    await t.http().post('/api/v1/public/signup/otp').send({ mobile }).expect(409);
  });

  it('shows the trial on the billing page; only the owner can open it', async () => {
    const r = await owner.get('/api/v1/billing').set('x-branch-id', branchId).expect(200);
    expect(r.body.stage).toEqual({ kind: 'trial', daysLeft: 30 });
    expect(r.body.plans.map((p: { key: string }) => p.key)).toEqual(expect.arrayContaining(['starter', 'growth', 'premium']));
    await api('principal').get('/api/v1/billing').expect(403);
  });
});

describe('FR-BIL-02/04/05 subscribe, pay, invoice', () => {
  it('quotes at least 150 students per branch with GST', async () => {
    await owner.put('/api/v1/billing/profile').send({ legalName: 'Bright Future Education Society', state: 'Rajasthan' }).expect(200);
    const q = await owner.post('/api/v1/billing/quote').send({ kind: 'subscription', planKey: 'growth' }).expect(200);
    expect(q.body.subtotal).toBe(150 * 17_900);
    expect(q.body.igst).toBe(Math.round(150 * 17_900 * 0.18)); // seller in Delhi by default → IGST
    expect(q.body.total).toBe(q.body.subtotal + q.body.igst);
  });

  it('applies a founding-customer coupon created by the platform', async () => {
    await api('owner').put('/api/v1/platform/billing/coupons').send({ code: 'FOUNDING20', percentOff: 20 }).expect(403);
    await t.owner.user.update({ where: { id: w.members.owner.userId }, data: { isPlatformAdmin: true } });
    const platform = as(t, await login(t, w.members.owner));
    await platform.put('/api/v1/platform/billing/coupons').send({ code: 'founding20', percentOff: 20, maxUses: 20 }).expect(200);
    await t.owner.user.update({ where: { id: w.members.owner.userId }, data: { isPlatformAdmin: false } });
    const q = await owner.post('/api/v1/billing/quote').send({ kind: 'subscription', planKey: 'growth', coupon: 'founding20' }).expect(200);
    expect(q.body.discount).toBe(Math.round(150 * 17_900 * 0.2));
    await owner.post('/api/v1/billing/quote').send({ kind: 'subscription', planKey: 'growth', coupon: 'NOPE' }).expect(400);
  });

  it('pays through the gateway webhook: plan active, period set, credits granted, invoice numbered', async () => {
    const key = randomUUID();
    const r = await owner.post('/api/v1/billing/checkout').set('idempotency-key', key).send({ kind: 'subscription', planKey: 'growth', coupon: 'FOUNDING20' }).expect(201);
    expect(r.body.number).toMatch(/^SS\/\d{4}-\d{2}\/\d{5}$/);
    const again = await owner.post('/api/v1/billing/checkout').set('idempotency-key', key).send({ kind: 'subscription', planKey: 'growth' }).expect(201);
    expect(again.body.invoiceId).toBe(r.body.invoiceId);
    await owner.post('/api/v1/billing/checkout').send({ kind: 'subscription' }).expect(400);
    await pay(r.body.checkoutUrl);
    const org = await t.owner.organization.findUniqueOrThrow({ where: { id: orgId } });
    expect(org).toMatchObject({ planStatus: 'active', trialEndsOn: null });
    const sub = await t.owner.subscription.findUniqueOrThrow({ where: { organizationId: orgId } });
    expect(sub).toMatchObject({ planKey: 'growth', billedStudents: 150, discountPct: 20, couponCode: 'FOUNDING20' });
    expect((await t.owner.creditLedger.aggregate({ where: { branchId }, _sum: { delta: true } }))._sum.delta).toBe(500 + 40 * 150);
    expect(await t.owner.outbox.count({ where: { eventType: 'platform_invoice.render', organizationId: orgId } })).toBe(1);
    expect((await owner.get(`/api/v1/billing/invoices/${r.body.invoiceId}`).expect(200)).body.status).toBe('paid');
    expect((await t.owner.coupon.findUniqueOrThrow({ where: { code: 'FOUNDING20' } })).uses).toBe(1);
    // Replay of the same webhook does nothing more.
    await pay(r.body.checkoutUrl);
    expect(await t.owner.creditLedger.count({ where: { branchId, reason: 'allowance' } })).toBe(2);
  });

  it('FR-BIL-06 buys a credit pack and FR-BIL-07 an add-on module', async () => {
    const c = await owner.post('/api/v1/billing/checkout').set('idempotency-key', randomUUID()).send({ kind: 'credits', addonKey: 'credits_5k', branchId }).expect(201);
    await pay(c.body.checkoutUrl);
    expect(await t.owner.creditLedger.count({ where: { branchId, reason: 'purchase', delta: 5000 } })).toBe(1);
    const a = await owner.post('/api/v1/billing/checkout').set('idempotency-key', randomUUID()).send({ kind: 'addon', addonKey: 'admissions_crm', branchId }).expect(201);
    await pay(a.body.checkoutUrl);
    expect(await t.owner.branchModule.findFirst({ where: { branchId, moduleKey: 'admissions_crm', enabled: true, source: 'addon' } })).not.toBeNull();
  });
});

describe('FR-BIL-03 read-only after the trial', () => {
  it('blocks changes but keeps reading and paying', async () => {
    await t.owner.organization.update({ where: { id: w.orgId }, data: { planStatus: 'trial', trialEndsOn: new Date(Date.now() - 3 * 86_400_000) } });
    t.app.get(IamService).invalidate();
    const r = await api('principal').post('/api/v1/notices').send({ title: 'Hello', body: 'World', audience: { kind: 'all' } }).expect(403);
    expect(r.body.error.details.reason).toBe('read_only');
    await api('principal').get('/api/v1/students').expect(200);
    await api('owner', w.branch1).post('/api/v1/billing/quote').send({ kind: 'subscription', planKey: 'growth' }).expect(200);
    await t.owner.organization.update({ where: { id: w.orgId }, data: { trialEndsOn: new Date(Date.now() - 20 * 86_400_000) } });
    t.app.get(IamService).invalidate();
    const off = await api('principal').get('/api/v1/students').expect(403);
    expect(off.body.error.details.reason).toBe('organization_inactive');
    await t.owner.organization.update({ where: { id: w.orgId }, data: { planStatus: 'active', trialEndsOn: null } });
    t.app.get(IamService).invalidate();
  });
});

describe('FR-BIL-01/08 platform catalogue and revenue', () => {
  it('platform admin edits prices without a deploy and sees revenue', async () => {
    await t.owner.user.update({ where: { id: w.members.owner.userId }, data: { isPlatformAdmin: true } });
    const platform = as(t, await login(t, w.members.owner));
    const cat = await platform.get('/api/v1/platform/billing/catalogue').expect(200);
    const growth = cat.body.plans.find((p: { key: string }) => p.key === 'growth');
    await platform.put('/api/v1/platform/billing/plans/growth').send({ ...growth, pricePerStudent: 18_900 }).expect(200);
    expect(Number((await t.owner.plan.findUniqueOrThrow({ where: { key: 'growth' } })).pricePerStudent)).toBe(18_900);
    await platform.put('/api/v1/platform/billing/plans/growth').send({ ...growth }).expect(200);
    const rev = await platform.get('/api/v1/platform/billing/revenue').expect(200);
    expect(rev.body.arr).toBeGreaterThan(0);
    expect(rev.body.mrr).toBe(Math.round(rev.body.arr / 12));
    await t.owner.user.update({ where: { id: w.members.owner.userId }, data: { isPlatformAdmin: false } });
  });
});
