import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { as, buildSchool, buildWorld, isoDay, login, startApp, type School, type TestApp, type World } from './harness';

let t: TestApp;
let w: World;
let s: School;
const tok: Record<string, string> = {};
const api = (role: keyof World['members'], branch?: string) => as(t, tok[role]!, w.members[role].membershipId, branch);

beforeAll(async () => {
  t = await startApp();
  w = await buildWorld(t.owner, { plan: 'premium' });
  for (const [k, m] of Object.entries(w.members)) tok[k] = await login(t, m);
  s = await buildSchool(t, w, tok.principal!, 3, w.members.parent.mobile);
  // Student 0 is absent on 5 of 6 days: below the chronic threshold.
  const year = await t.owner.academicYear.findFirstOrThrow({ where: { branchId: w.branch1, isCurrent: true } });
  for (let d = 1; d <= 6; d++) {
    const date = new Date(`${isoDay(-d)}T00:00:00Z`);
    const session = await t.owner.attendanceSession.create({ data: { organizationId: w.orgId, branchId: w.branch1, academicYearId: year.id, sectionId: s.sectionA, date, markedBy: w.members.teacher.membershipId, markedAt: new Date(date.getTime() + 3 * 3600_000) } });
    await t.owner.attendanceMark.createMany({ data: s.students.map((st, i) => ({ organizationId: w.orgId, sessionId: session.id, studentId: st.id, status: i === 0 && d <= 5 ? ('absent' as const) : ('present' as const) })) });
  }
}, 60_000);
afterAll(async () => t.close());

describe('FR-DSH-05 branch comparison (Premium)', () => {
  it('owner compares branches over a range; others cannot', async () => {
    const r = await api('owner').get(`/api/v1/analytics/branches?from=${isoDay(-30)}&to=${isoDay(0)}`).expect(200);
    expect(r.body.branches).toHaveLength(2);
    expect(r.body.branches[0]).toEqual(expect.objectContaining({ collected: expect.any(Number), admissions: expect.any(Number) }));
    await api('principal').get(`/api/v1/analytics/branches?from=${isoDay(-30)}&to=${isoDay(0)}`).expect(403);
    await api('owner').get(`/api/v1/analytics/branches/xlsx?from=${isoDay(-30)}&to=${isoDay(0)}`).expect(200).expect('content-type', /spreadsheetml/);
    await api('owner').get(`/api/v1/analytics/branches?from=${isoDay(0)}&to=${isoDay(-30)}`).expect(400);
  });
});

describe('FR-DSH-07 chairman analytics', () => {
  it('returns trends, funnel and teacher activity by role', async () => {
    const r = await api('principal').get('/api/v1/analytics/chairman?period=weeks').expect(200);
    expect(r.body).toEqual(expect.objectContaining({ period: 'weeks', funnel: expect.any(Array), ageing: expect.any(Object) }));
    expect(r.body.teachers.find((x: { membershipId: string }) => x.membershipId === w.members.teacher.membershipId)).toMatchObject({ attendanceMarked: 6 });
    await api('teacher').get('/api/v1/analytics/chairman').expect(403);
  });
});

describe('FR-DSH-06 student progress', () => {
  it('flags low attendance; each role sees only its parts', async () => {
    const r = await api('principal').get(`/api/v1/analytics/students/${s.students[0]!.id}`).expect(200);
    expect(r.body.attendance.pct).toBeLessThan(75);
    expect(r.body.flags.map((f: { kind: string }) => f.kind)).toContain('attendance_low');
    expect(r.body.fees).toBeDefined();
    const teacher = await api('teacher').get(`/api/v1/analytics/students/${s.students[0]!.id}`).expect(200);
    expect(teacher.body.attendance).toBeDefined();
    expect(teacher.body.fees).toBeUndefined();
    const parent = await api('parent').get(`/api/v1/analytics/students/${s.students[0]!.id}`).expect(200);
    expect(parent.body.student.id).toBe(s.students[0]!.id);
    await api('parent').get(`/api/v1/analytics/students/${s.students[1]!.id}`).expect(404);
  });

  it('section view lists students by risk', async () => {
    const r = await api('teacher').get(`/api/v1/analytics/sections/${s.sectionA}/risk`).expect(200);
    expect(r.body.students[0].id).toBe(s.students[0]!.id);
    expect(r.body.students[0].risk).toBeGreaterThan(0);
    await api('teacher').get(`/api/v1/analytics/sections/${s.sectionB}/risk`).expect(404);
  });
});

describe('FR-AUTH-08 student login', () => {
  let username: string;
  let password: string;
  it('is off by default; the school enables it per class and creates a username login', async () => {
    await api('principal').post(`/api/v1/students/${s.students[1]!.id}/login`).send({}).expect(409);
    await api('principal').put('/api/v1/settings/branch/students.login.enabled').send({ value: true }).expect(200);
    await api('principal').put('/api/v1/settings/branch/students.login.classes').send({ value: ['5'] }).expect(200);
    const r = await api('principal').post(`/api/v1/students/${s.students[1]!.id}/login`).send({}).expect(201);
    username = r.body.username;
    password = r.body.password;
    expect(username).toMatch(/^kid\d+/);
    expect(password.length).toBeGreaterThanOrEqual(8);
  });

  it('the student signs in and sees only their own data; parents see the last sign-in', async () => {
    const res = await t.http().post('/api/v1/auth/login').send({ identifier: username, password }).expect(200);
    const membership = res.body.memberships.find((m: { role: string }) => m.role === 'student');
    const me = as(t, res.body.accessToken, membership.id);
    await me.get(`/api/v1/homework/students/${s.students[1]!.id}`).expect(200);
    await me.get(`/api/v1/homework/students/${s.students[2]!.id}`).expect(404);
    await me.get('/api/v1/staff-attendance').expect(403);
    const st = await api('principal').get(`/api/v1/students/${s.students[1]!.id}/login`).expect(200);
    expect(st.body).toMatchObject({ allowed: true, hasLogin: true, username });
    expect(st.body.lastLoginAt).not.toBeNull();
  });

  it('turning it off blocks the student immediately', async () => {
    await api('principal').put('/api/v1/settings/branch/students.login.enabled').send({ value: false }).expect(200);
    const res = await t.http().post('/api/v1/auth/login').send({ identifier: username, password }).expect(200);
    const membership = res.body.memberships.find((m: { role: string }) => m.role === 'student');
    const blocked = await as(t, res.body.accessToken, membership.id).get(`/api/v1/homework/students/${s.students[1]!.id}`).expect(403);
    expect(blocked.body.error.details.reason).toBe('student_login_disabled');
  });
});
