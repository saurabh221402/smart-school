import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AuthService } from '../src/modules/auth/auth.service';
import { as, buildSchool, buildWorld, login, PASSWORD, startApp, type TestApp, type World } from './harness';

let t: TestApp;
let w: World;
const tok: Record<string, string> = {};
const api = (role: keyof World['members'], branch?: string) => as(t, tok[role]!, w.members[role].membershipId, branch);
const lastCode = (mobile: string) => t.app.get(AuthService).devOtps.get(mobile)!;

beforeAll(async () => {
  t = await startApp();
  w = await buildWorld(t.owner);
  for (const [k, m] of Object.entries(w.members)) tok[k] = await login(t, m);
  await buildSchool(t, w, tok.principal!, 1, w.members.parent.mobile);
}, 60_000);
afterAll(async () => t.close());

describe('FR-AUTH-06 two-factor sign-in', () => {
  it('an accountant turns it on with a code; then password + code are both needed', async () => {
    const me = as(t, tok.accountant!);
    await me.put('/api/v1/auth/2fa').send({ enabled: true, code: '123456' }).expect(401);
    await me.post('/api/v1/auth/2fa/code').expect(200);
    await me.put('/api/v1/auth/2fa').send({ enabled: true, code: lastCode(w.members.accountant.mobile) }).expect(200);
    const step1 = await t.http().post('/api/v1/auth/login').send({ identifier: w.members.accountant.email, password: PASSWORD }).expect(200);
    expect(step1.body).toMatchObject({ twoFactorRequired: true });
    expect(step1.body.accessToken).toBeUndefined();
    expect(step1.headers['set-cookie']).toBeUndefined();
    await t.http().post('/api/v1/auth/2fa/verify').send({ challenge: step1.body.challenge, code: '000000' === lastCode(w.members.accountant.mobile) ? '111111' : '000000' }).expect(401);
    const step2 = await t.http().post('/api/v1/auth/2fa/verify').send({ challenge: step1.body.challenge, code: lastCode(w.members.accountant.mobile) }).expect(200);
    expect(step2.body.accessToken).toBeTruthy();
    await t.http().post('/api/v1/auth/otp/request').send({ mobile: w.members.accountant.mobile, purpose: 'login' }).expect(202);
    const otpOnly = await t.http().post('/api/v1/auth/otp/verify').send({ mobile: w.members.accountant.mobile, code: lastCode(w.members.accountant.mobile), purpose: 'login' }).expect(403);
    expect(otpOnly.body.error.details.reason).toBe('password_and_code_required');
  });

  it('teachers cannot turn it on; platform admins always have it and cannot turn it off', async () => {
    await as(t, tok.teacher!).post('/api/v1/auth/2fa/code').expect(200);
    const r = await as(t, tok.teacher!).put('/api/v1/auth/2fa').send({ enabled: true, code: lastCode(w.members.teacher.mobile) }).expect(403);
    expect(r.body.error.details.reason).toBe('role_not_eligible');
    await t.owner.user.update({ where: { id: w.members.owner.userId }, data: { isPlatformAdmin: true } });
    const step1 = await t.http().post('/api/v1/auth/login').send({ identifier: w.members.owner.email, password: PASSWORD }).expect(200);
    expect(step1.body.twoFactorRequired).toBe(true);
    const platformToken = await login(t, w.members.owner);
    await as(t, platformToken).post('/api/v1/auth/2fa/code').expect(200);
    await as(t, platformToken).put('/api/v1/auth/2fa').send({ enabled: false, code: lastCode(w.members.owner.mobile) }).expect(403);
    tok.platform = platformToken;
  });
});

describe('FR-PLT-01 impersonation', () => {
  it('is time-limited, reason-bound and audited with both identities', async () => {
    const platform = as(t, tok.platform!);
    const members = await platform.get(`/api/v1/platform/organizations/${w.orgId}/members`).expect(200);
    expect(members.body.find((m: { userId: string }) => m.userId === w.members.principal.userId).mobile).toMatch(/^••••••\d{4}$/);
    await platform.post('/api/v1/platform/impersonate').send({ userId: w.members.principal.userId, reason: 'short' }).expect(400);
    await api('principal').post('/api/v1/platform/impersonate').send({ userId: w.members.teacher.userId, reason: 'Support ticket 4411 — fee screen' }).expect(403);
    const r = await platform.post('/api/v1/platform/impersonate').send({ userId: w.members.principal.userId, reason: 'Support ticket 4411 — fee screen' }).expect(200);
    expect(r.body.user.impersonatedBy).toBeTruthy();
    const imp = as(t, r.body.accessToken, w.members.principal.membershipId);
    await imp.get('/api/v1/students').expect(200);
    await imp.put('/api/v1/settings/branch/attendance.weeklyOffDays').send({ value: [0] }).expect(200);
    expect(await t.owner.auditLog.count({ where: { action: 'platform.impersonate', entityId: w.members.principal.userId } })).toBe(1);
    const rows = await t.owner.auditLog.findMany({ where: { organizationId: w.orgId, impersonatorId: w.members.owner.userId } });
    expect(rows.length).toBeGreaterThan(0);
    await imp.get('/api/v1/me/data').expect(403);
    await imp.post('/api/v1/auth/2fa/code').expect(403);
    await as(t, r.body.accessToken).post('/api/v1/platform/impersonate').send({ userId: w.members.teacher.userId, reason: 'Support ticket 4411 — chaining' }).expect(403);
  });
});

describe('FR-AUD-02 export and personal data', () => {
  it('owner requests a full export (one at a time); a parent downloads their own data', async () => {
    await api('principal').post('/api/v1/exports').expect(403);
    const r = await api('owner').post('/api/v1/exports').expect(202);
    const again = await api('owner').post('/api/v1/exports').expect(202);
    expect(again.body.id).toBe(r.body.id);
    expect(await t.owner.outbox.count({ where: { eventType: 'organization.export', organizationId: w.orgId } })).toBe(1);
    expect((await api('owner').get('/api/v1/exports').expect(200)).body[0]).toMatchObject({ status: 'queued', ready: false });
    const mine = await as(t, tok.parent!).get('/api/v1/me/data').expect(200);
    expect(mine.body.user.mobile).toBe(w.members.parent.mobile);
    expect(mine.body.organizations[0].guardianProfiles[0].children[0].firstName).toBe('Kid0');
  });
});

describe('FR-AUD-03 breach tooling', () => {
  it('counts affected people per school and notifies owners and principals', async () => {
    const platform = as(t, tok.platform!);
    const impact = await platform.get(`/api/v1/platform/breach/impact?organizationIds=${w.orgId}`).expect(200);
    expect(impact.body.organizations[0]).toMatchObject({ organizationId: w.orgId, students: expect.any(Number) });
    expect(impact.body.totals.students).toBeGreaterThan(0);
    await api('owner').post('/api/v1/platform/breach/notify').send({ organizationIds: [w.orgId], summary: 'Unauthorised access to a backup was detected and contained.' }).expect(403);
    const n = await platform.post('/api/v1/platform/breach/notify').send({ organizationIds: [w.orgId], summary: 'Unauthorised access to a backup was detected and contained.' }).expect(200);
    expect(n.body.queued).toBeGreaterThan(0);
    expect(await t.owner.auditLog.count({ where: { action: 'platform.breach.notify', entityId: w.orgId } })).toBe(1);
  });
});
