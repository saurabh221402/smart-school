import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AuthService } from '../src/modules/auth/auth.service';
import { as, buildWorld, login, PASSWORD, startApp, type TestApp, type World } from './harness';

let t: TestApp;
let w: World;
beforeAll(async () => {
  t = await startApp();
  w = await buildWorld(t.owner);
});
afterAll(async () => t.close());

const cookieOf = (res: { headers: Record<string, unknown> }) =>
  ((res.headers['set-cookie'] as string[] | undefined) ?? []).find((c) => c.startsWith('ss_rt='))?.split(';')[0];

describe('FR-AUTH-02 password login', () => {
  it('logs in by email and by mobile, returns memberships and a refresh cookie', async () => {
    const byEmail = await t.http().post('/api/v1/auth/login').send({ identifier: w.members.principal.email, password: PASSWORD }).expect(200);
    expect(byEmail.body.accessToken).toBeTruthy();
    expect(byEmail.body.memberships).toHaveLength(1);
    expect(byEmail.body.memberships[0].role).toBe('principal');
    const cookie = (byEmail.headers['set-cookie'] as unknown as string[]).find((c) => c.startsWith('ss_rt='))!;
    expect(cookie).toMatch(/HttpOnly/i);
    const local = w.members.principal.mobile.slice(3);
    await t.http().post('/api/v1/auth/login').send({ identifier: local, password: PASSWORD }).expect(200);
  });

  it('rejects a wrong password with a generic error', async () => {
    const res = await t.http().post('/api/v1/auth/login').send({ identifier: w.members.principal.email, password: 'wrong-password' }).expect(401);
    expect(res.body.error.code).toBe('INVALID_CREDENTIALS');
    const unknown = await t.http().post('/api/v1/auth/login').send({ identifier: 'nobody@test.in', password: 'x' }).expect(401);
    expect(unknown.body.error.code).toBe('INVALID_CREDENTIALS');
  });

  it('records login in the audit log (FR-AUD-01)', async () => {
    const logs = await t.owner.auditLog.findMany({ where: { entityId: w.members.principal.userId, action: 'auth.login.password' } });
    expect(logs.length).toBeGreaterThan(0);
  });
});

describe('FR-AUTH-02 OTP login', () => {
  it('sends and verifies a 6-digit OTP, stored only as a hash', async () => {
    const mobile = w.members.parent.mobile;
    await t.http().post('/api/v1/auth/otp/request').send({ mobile, purpose: 'login' }).expect(202);
    const code = t.app.get(AuthService).devOtps.get(mobile)!;
    expect(code).toMatch(/^\d{6}$/);
    const stored = await t.owner.otpChallenge.findFirst({ where: { target: mobile }, orderBy: { createdAt: 'desc' } });
    expect(stored!.codeHash).not.toContain(code);
    const res = await t.http().post('/api/v1/auth/otp/verify').send({ mobile, code, purpose: 'login' }).expect(200);
    expect(res.body.memberships[0].role).toBe('parent');
  });

  it('allows only 3 attempts', async () => {
    const mobile = w.members.teacher.mobile;
    await t.http().post('/api/v1/auth/otp/request').send({ mobile, purpose: 'login' }).expect(202);
    const code = t.app.get(AuthService).devOtps.get(mobile)!;
    const wrong = code === '000000' ? '111111' : '000000';
    const r1 = await t.http().post('/api/v1/auth/otp/verify').send({ mobile, code: wrong, purpose: 'login' }).expect(401);
    expect(r1.body.error.code).toBe('OTP_INVALID');
    await t.http().post('/api/v1/auth/otp/verify').send({ mobile, code: wrong, purpose: 'login' });
    const r3 = await t.http().post('/api/v1/auth/otp/verify').send({ mobile, code: wrong, purpose: 'login' }).expect(429);
    expect(r3.body.error.code).toBe('OTP_ATTEMPTS_EXCEEDED');
    const r4 = await t.http().post('/api/v1/auth/otp/verify').send({ mobile, code, purpose: 'login' });
    expect(r4.body.error.code).toBe('OTP_ATTEMPTS_EXCEEDED');
  });

  it('limits sends to 5 per hour', async () => {
    const mobile = w.members.accountant.mobile;
    for (let i = 0; i < 5; i++) await t.http().post('/api/v1/auth/otp/request').send({ mobile, purpose: 'login' }).expect(202);
    const res = await t.http().post('/api/v1/auth/otp/request').send({ mobile, purpose: 'login' }).expect(429);
    expect(res.body.error.code).toBe('RATE_LIMITED');
  });

  it('does not reveal whether a number is registered', async () => {
    await t.http().post('/api/v1/auth/otp/request').send({ mobile: '+919999999998', purpose: 'login' }).expect(202);
  });

  it('rejects an invalid Indian mobile', async () => {
    const res = await t.http().post('/api/v1/auth/otp/request').send({ mobile: '12345', purpose: 'login' }).expect(400);
    expect(res.body.error.code).toBe('VALIDATION_FAILED');
  });
});

describe('FR-AUTH-04 sessions', () => {
  it('rotates the refresh token, and reuse revokes the whole family', async () => {
    const res = await t.http().post('/api/v1/auth/login').send({ identifier: w.members.owner.email, password: PASSWORD }).expect(200);
    const first = cookieOf(res)!;
    const r2 = await t.http().post('/api/v1/auth/refresh').set('cookie', first).expect(200);
    const second = cookieOf(r2)!;
    expect(second).not.toBe(first);
    const reuse = await t.http().post('/api/v1/auth/refresh').set('cookie', first).expect(401);
    expect(reuse.body.error.code).toBe('TOKEN_REUSED');
    const afterReuse = await t.http().post('/api/v1/auth/refresh').set('cookie', second).expect(401);
    expect(afterReuse.body.error.code).toBe('TOKEN_REUSED');
  });

  it('log out of all devices revokes every refresh token', async () => {
    const a = await t.http().post('/api/v1/auth/login').send({ identifier: w.members.owner.email, password: PASSWORD }).expect(200);
    const b = await t.http().post('/api/v1/auth/login').send({ identifier: w.members.owner.email, password: PASSWORD }).expect(200);
    await as(t, a.body.accessToken).post('/api/v1/auth/logout-all').expect(204);
    await t.http().post('/api/v1/auth/refresh').set('cookie', cookieOf(b)!).expect(401);
  });

  it('rejects a tampered access token', async () => {
    const token = await login(t, w.members.owner);
    const bad = token.slice(0, -2) + (token.endsWith('a') ? 'bb' : 'aa');
    await as(t, bad).get('/api/v1/auth/me').expect(401);
  });

  it('/auth/me lists the user memberships (FR-AUTH-03 context switch)', async () => {
    const token = await login(t, w.members.owner);
    const me = await as(t, token).get('/api/v1/auth/me').expect(200);
    expect(me.body.memberships[0]).toMatchObject({ role: 'owner', organizationId: w.orgId, branchId: null });
  });
});

describe('FR-AUTH-05 password reset', () => {
  it('rejects a common password and resets with OTP, invalidating sessions', async () => {
    const m = w.members.principal2;
    const login1 = await t.http().post('/api/v1/auth/login').send({ identifier: m.email, password: PASSWORD }).expect(200);
    await t.http().post('/api/v1/auth/otp/request').send({ mobile: m.mobile, purpose: 'reset' }).expect(202);
    const code = t.app.get(AuthService).devOtps.get(m.mobile)!;
    const weak = await t.http().post('/api/v1/auth/password/reset').send({ mobile: m.mobile, code, newPassword: 'password123' }).expect(400);
    expect(weak.body.error.code).toBe('VALIDATION_FAILED');
    await t.http().post('/api/v1/auth/password/reset').send({ mobile: m.mobile, code, newPassword: 'A-much-better-pass-9' }).expect(204);
    await t.http().post('/api/v1/auth/refresh').set('cookie', cookieOf(login1)!).expect(401);
    await t.http().post('/api/v1/auth/login').send({ identifier: m.email, password: 'A-much-better-pass-9' }).expect(200);
  });
});
