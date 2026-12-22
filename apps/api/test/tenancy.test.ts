import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { IdentityService } from '../src/modules/people/identity.service';
import { as, buildWorld, fakeMobile, login, startApp, type TestApp, type World } from './harness';

let t: TestApp;
let w: World;
let other: World;
const tok: Record<string, string> = {};

beforeAll(async () => {
  t = await startApp();
  w = await buildWorld(t.owner);
  other = await buildWorld(t.owner);
  for (const [k, m] of Object.entries(w.members)) tok[k] = await login(t, m);
  tok.otherOwner = await login(t, other.members.owner);
});
afterAll(async () => t.close());

const api = (role: keyof World['members'], branch?: string) => as(t, tok[role]!, w.members[role].membershipId, branch);

describe('membership and permission checks (PRD 11.5, 10.3 #2)', () => {
  it('requires a membership header for tenant routes', async () => {
    const res = await as(t, tok.owner!).get('/api/v1/branches').expect(403);
    expect(res.body.error.code).toBe('MEMBERSHIP_REQUIRED');
  });

  it("rejects using someone else's membership id", async () => {
    const res = await as(t, tok.teacher!, w.members.principal.membershipId).get('/api/v1/branches').expect(403);
    expect(res.body.error.code).toBe('MEMBERSHIP_REQUIRED');
  });

  it('returns 403 FORBIDDEN when the role lacks the permission', async () => {
    const res = await api('teacher').post('/api/v1/holidays').send({ date: '2026-12-25', name: 'Christmas' }).expect(403);
    expect(res.body.error.code).toBe('FORBIDDEN');
    await api('parent').get('/api/v1/settings/fields').expect(200);
    await api('parent').get('/api/v1/audit').expect(403);
  });
});

describe('tenant isolation (M1 exit criteria)', () => {
  it('owner sees only own organization branches', async () => {
    const res = await api('owner').get('/api/v1/branches').expect(200);
    expect(res.body.map((b: { id: string }) => b.id).sort()).toEqual([w.branch1, w.branch2].sort());
  });

  it("another organization's owner gets 404 for this organization's branch", async () => {
    const res = await as(t, tok.otherOwner!, other.members.owner.membershipId)
      .patch(`/api/v1/branches/${w.branch1}`)
      .send({ name: 'Hijacked' })
      .expect(404);
    expect(res.body.error.code).toBe('NOT_FOUND');
  });

  it("branch A principal gets 404 for branch B of the same organization", async () => {
    await api('principal').patch(`/api/v1/branches/${w.branch2}`).send({ name: 'Nope' }).expect(404);
    await api('principal').patch(`/api/v1/branches/${w.branch1}`).send({ name: 'Main campus (renamed)' }).expect(200);
  });

  it('owner cannot pick a branch of another organization via X-Branch-Id', async () => {
    await api('owner', other.branch1).get('/api/v1/academic-years').expect(404);
  });

  it('malformed ids are 404, not 400 or 500', async () => {
    await api('owner').patch('/api/v1/branches/not-a-uuid').send({ name: 'Valid name' }).expect(404);
  });
});

describe('FR-TEN-01 branches', () => {
  it('rejects institution_type other than school', async () => {
    const res = await api('owner').post('/api/v1/branches').send({ code: 'COL', name: 'College', institutionType: 'college' }).expect(422);
    expect(res.body.error.code).toBe('INSTITUTION_TYPE_NOT_SUPPORTED');
  });

  it('creates, then archives a branch which becomes read-only', async () => {
    const created = await api('owner').post('/api/v1/branches').send({ code: 'NORTH', name: 'North campus' }).expect(201);
    await api('owner').post(`/api/v1/branches/${created.body.id}/archive`).expect(200);
    const res = await api('owner').patch(`/api/v1/branches/${created.body.id}`).send({ name: 'Valid name' }).expect(404);
    expect(res.body.error.code).toBe('NOT_FOUND'); // archived branches drop out of the allowed set
  });

  it('rejects duplicate branch codes', async () => {
    await api('owner').post('/api/v1/branches').send({ code: 'MAIN', name: 'Dup' }).expect(409);
  });
});

describe('FR-TEN-02 academic years', () => {
  it('keeps exactly one current year and locks closed years', async () => {
    const y1 = await api('principal').post('/api/v1/academic-years').send({ name: '2026-27', startsOn: '2026-04-01', endsOn: '2027-03-31', isCurrent: true }).expect(201);
    const y2 = await api('principal').post('/api/v1/academic-years').send({ name: '2027-28', startsOn: '2027-04-01', endsOn: '2028-03-31' }).expect(201);
    await api('principal').post(`/api/v1/academic-years/${y2.body.id}/set-current`).expect(200);
    const list = await api('principal').get('/api/v1/academic-years').expect(200);
    expect(list.body.filter((y: { isCurrent: boolean }) => y.isCurrent).map((y: { id: string }) => y.id)).toEqual([y2.body.id]);
    await api('principal').post(`/api/v1/academic-years/${y1.body.id}/close`).expect(200);
    const res = await api('principal').post(`/api/v1/academic-years/${y1.body.id}/set-current`).expect(409);
    expect(res.body.error.code).toBe('ACADEMIC_YEAR_CLOSED');
  });

  it('requires a branch for owner (org-wide membership)', async () => {
    await api('owner').get('/api/v1/academic-years').expect(400);
    await api('owner', w.branch1).get('/api/v1/academic-years').expect(200);
  });

  it('validates dates', async () => {
    await api('principal').post('/api/v1/academic-years').send({ name: '2028-29', startsOn: '2029-04-01', endsOn: '2028-03-31' }).expect(400);
  });
});

describe('FR-TEN-04 holidays and FR-AUD-01 audit', () => {
  it('creates and lists holidays; the action is audited and visible to the principal', async () => {
    await api('principal').post('/api/v1/holidays').send({ date: '2026-10-20', name: 'Diwali' }).expect(201);
    const list = await api('principal').get('/api/v1/holidays?from=2026-10-01&to=2026-10-31').expect(200);
    expect(list.body.map((h: { name: string }) => h.name)).toContain('Diwali');
    const audit = await api('principal').get('/api/v1/audit?entityType=holiday').expect(200);
    expect(audit.body.data[0]).toMatchObject({ action: 'holiday.create', actorUserId: w.members.principal.userId });
    const otherBranch = await api('principal2').get('/api/v1/audit?entityType=holiday').expect(200);
    expect(otherBranch.body.data).toEqual([]);
  });
});

describe('FR-TEN-05 module entitlements', () => {
  it('cannot switch on a module that is not in the plan (402)', async () => {
    const starter = await buildWorld(t.owner, { plan: 'starter' });
    const token = await login(t, starter.members.principal);
    const res = await as(t, token, starter.members.principal.membershipId).put('/api/v1/modules/exams').send({ enabled: true }).expect(402);
    expect(res.body.error.code).toBe('MODULE_NOT_IN_PLAN');
  });

  it('switches an optional module off and on, and refuses core modules', async () => {
    await api('principal').put('/api/v1/modules/homework').send({ enabled: false }).expect(200);
    const mods = await api('principal').get('/api/v1/modules').expect(200);
    expect(mods.body.find((m: { key: string }) => m.key === 'homework').enabled).toBe(false);
    await api('principal').put('/api/v1/modules/homework').send({ enabled: true }).expect(200);
    await api('principal').put('/api/v1/modules/fees').send({ enabled: false }).expect(400);
  });
});

describe('FR-TEN-06 settings', () => {
  it('branch overrides organization; invalid values are rejected; changes are audited', async () => {
    await api('owner').put('/api/v1/settings/organization/attendance.notMarkedReminderAt').send({ value: '11:00' }).expect(200);
    await api('principal').put('/api/v1/settings/branch/attendance.notMarkedReminderAt').send({ value: '09:45' }).expect(200);
    const b1 = await api('principal').get('/api/v1/settings').expect(200);
    expect(b1.body.find((s: { key: string }) => s.key === 'attendance.notMarkedReminderAt')).toMatchObject({ value: '09:45', source: 'branch' });
    const b2 = await api('principal2').get('/api/v1/settings').expect(200);
    expect(b2.body.find((s: { key: string }) => s.key === 'attendance.notMarkedReminderAt')).toMatchObject({ value: '11:00', source: 'organization' });
    await api('principal').put('/api/v1/settings/branch/attendance.notMarkedReminderAt').send({ value: '25:00' }).expect(400);
    await api('principal').put('/api/v1/settings/organization/attendance.notMarkedReminderAt').send({ value: '10:00' }).expect(403);
    const audit = await t.owner.auditLog.count({ where: { organizationId: w.orgId, action: 'setting.update' } });
    expect(audit).toBeGreaterThanOrEqual(2);
  });

  it('FR-TEN-07 field configuration', async () => {
    await api('principal').put('/api/v1/settings/fields').send({ form: 'student', field: 'apaarId', mode: 'required' }).expect(200);
    const res = await api('principal').get('/api/v1/settings/fields').expect(200);
    expect(res.body.student.apaarId).toBe('required');
    await api('principal').put('/api/v1/settings/fields').send({ form: 'student', field: 'firstName', mode: 'hidden' }).expect(400);
  });
});

describe('FR-PLT-01 platform console', () => {
  it('is closed to school users and open to platform admins', async () => {
    await api('owner').get('/api/v1/platform/organizations').expect(403);
    await t.owner.user.update({ where: { id: w.members.owner.userId }, data: { isPlatformAdmin: true } });
    const token = await login(t, w.members.owner);
    const res = await as(t, token).get('/api/v1/platform/organizations?q=School').expect(200);
    expect(res.body.length).toBeGreaterThan(0);
    await t.owner.user.update({ where: { id: w.members.owner.userId }, data: { isPlatformAdmin: false } });
  });

  it('onboards a pilot school: trial org, branch with credits, owner invited and able to sign in', async () => {
    await t.owner.user.update({ where: { id: w.members.owner.userId }, data: { isPlatformAdmin: true } });
    const token = await login(t, w.members.owner);
    const mobile = fakeMobile();
    const body = { name: 'Sunrise Public School', estimatedStudents: 400, branch: { name: 'Sunrise – Sector 12', code: 's12', board: 'CBSE', city: 'Noida', state: 'Uttar Pradesh' }, owner: { name: 'Meera Joshi', mobile, language: 'hi' } };
    await api('owner').post('/api/v1/platform/organizations').send(body).expect(403);
    const res = await as(t, token).post('/api/v1/platform/organizations').send(body).expect(201);
    await t.owner.user.update({ where: { id: w.members.owner.userId }, data: { isPlatformAdmin: false } });
    expect(res.body).toMatchObject({ invited: true });
    const org = await t.owner.organization.findUniqueOrThrow({ where: { id: res.body.id } });
    expect(org.planStatus).toBe('trial');
    expect(org.trialEndsOn).not.toBeNull();
    const branch = await t.owner.branch.findUniqueOrThrow({ where: { id: res.body.branchId } });
    expect(branch.code).toBe('S12');
    const credits = await t.owner.creditLedger.aggregate({ where: { branchId: branch.id }, _sum: { delta: true } });
    expect(credits._sum.delta).toBe(res.body.credits);
    const invite = t.app.get(IdentityService).devInvites.get(mobile)!;
    const accepted = await t.http().post(`/api/v1/invitations/${invite}/accept`).send({ password: 'Strong-Pass-2026' }).expect(200);
    expect(accepted.body.memberships[0]).toMatchObject({ role: 'owner', organizationName: 'Sunrise Public School' });
    expect(await t.owner.auditLog.count({ where: { action: 'platform.organization.create', entityId: org.id } })).toBe(1);
  });
});
