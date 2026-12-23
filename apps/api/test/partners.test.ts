import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Db } from '../src/common/db/db.service';
import { AuthService } from '../src/modules/auth/auth.service';
import { as, buildWorld, fakeMobile, login, startApp, type TestApp, type World } from './harness';

let t: TestApp;
let w: World;
let platform: ReturnType<typeof as>;
let partnerId: string;
const code = `PARTNER${randomUUID().slice(0, 6).toUpperCase()}`;

async function signup(name: string, referralCode?: string) {
  const mobile = fakeMobile();
  await t.http().post('/api/v1/public/signup/otp').send({ mobile }).expect(202);
  const otp = t.app.get(AuthService).devOtps.get(mobile)!;
  const r = await t.http().post('/api/v1/public/signup').send({ schoolName: name, city: 'Kanpur', state: 'Uttar Pradesh', board: 'CBSE', students: 300, adminName: 'Asha Verma', mobile, password: 'Kanpur-School-2027', code: otp, ...(referralCode ? { referralCode } : {}) });
  return r;
}

beforeAll(async () => {
  t = await startApp();
  w = await buildWorld(t.owner);
  await t.owner.user.update({ where: { id: w.members.owner.userId }, data: { isPlatformAdmin: true } });
  platform = as(t, await login(t, w.members.owner));
}, 60_000);
afterAll(async () => t.close());

describe('FR-BIL-09 referral and partner codes', () => {
  it('the platform creates a partner and a partner code', async () => {
    const p = await platform.post('/api/v1/platform/billing/partners').send({ name: 'Lucknow EdTech Associates', kind: 'reseller', commissionBp: 1500 }).expect(201);
    partnerId = p.body.id;
    await platform.put('/api/v1/platform/billing/coupons').send({ code, percentOff: 10, partnerId }).expect(200);
    await platform.put('/api/v1/platform/billing/coupons').send({ code: 'BAD-PARTNER', percentOff: 10, partnerId: randomUUID() }).expect(404);
  });

  it('attributes a school that signs up with the code, and refuses an unknown code', async () => {
    expect((await signup(`Bad Code School ${randomUUID().slice(0, 4)}`, 'NOPE')).status).toBe(400);
    const r = await signup(`Referred School ${randomUUID().slice(0, 4)}`, code);
    expect(r.status).toBe(201);
    const orgId = (await t.owner.membership.findUniqueOrThrow({ where: { id: r.body.memberships[0].id } })).organizationId;
    expect(await t.owner.partnerReferral.findUnique({ where: { orgId } })).toMatchObject({ partnerId, code });
    const owner = as(t, r.body.accessToken, r.body.memberships[0].id);
    // Paying with the partner code earns the partner 15% of the discounted, pre-GST amount.
    const c = await owner.post('/api/v1/billing/checkout').set('idempotency-key', randomUUID()).send({ kind: 'subscription', planKey: 'growth', coupon: code }).expect(201);
    const orderId = new URL(c.body.checkoutUrl).searchParams.get('order')!;
    await t.http().post('/api/v1/webhooks/mock-gateway/simulate').send({ orderId, outcome: 'success' }).expect(200);
    await t.http().post('/api/v1/webhooks/mock-gateway/simulate').send({ orderId, outcome: 'success' }).expect(200);
    const inv = await t.owner.platformInvoice.findFirstOrThrow({ where: { organizationId: orgId, status: 'paid' } });
    const comm = await t.owner.partnerCommission.findMany({ where: { partnerId } });
    expect(comm).toHaveLength(1);
    expect(Number(comm[0]!.amount)).toBe(Math.floor((Number(inv.subtotal - inv.discount) * 1500) / 10_000));
  });

  it('shows the payout report and records the payout once', async () => {
    const list = (await platform.get('/api/v1/platform/billing/partners').expect(200)).body;
    const p = list.find((x: { id: string }) => x.id === partnerId);
    expect(p).toMatchObject({ schools: 1, paid: 0, codes: [{ code, percentOff: 10, active: true }] });
    expect(p.due).toBeGreaterThan(0);
    const st = (await platform.get(`/api/v1/platform/billing/partners/${partnerId}/statement`).expect(200)).body;
    expect(st.rows[0]).toMatchObject({ status: 'due', invoice: expect.stringMatching(/^SS\//) });
    await platform.post(`/api/v1/platform/billing/partners/${partnerId}/payout`).send({ reference: 'NEFT UTR 998877' }).expect(200);
    await platform.post(`/api/v1/platform/billing/partners/${partnerId}/payout`).send({ reference: 'again' }).expect(409);
    const after = (await platform.get('/api/v1/platform/billing/partners').expect(200)).body.find((x: { id: string }) => x.id === partnerId);
    expect(after).toMatchObject({ due: 0, paid: p.due });
  });

  it('keeps partner data away from schools', async () => {
    await as(t, await login(t, w.members.principal), w.members.principal.membershipId).get('/api/v1/platform/billing/partners').expect(403);
    const rows = await t.app.get(Db).run({ kind: 'tenant', organizationId: w.orgId, branchId: w.branch1 }, (tx) => tx.partnerCommission.count());
    expect(rows).toBe(0);
  });
});
