import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { as, buildSchool, buildWorld, fakeMobile, isoDay, login, startApp, type School, type TestApp, type World } from './harness';

let t: TestApp;
let w: World;
let s: School;
const tok: Record<string, string> = {};
const api = (role: keyof World['members'], branch?: string) => as(t, tok[role]!, w.members[role].membershipId, branch);
let periods: Array<{ id: string; name: string }>;
let otherTeacher: string; // membership id of a second teacher
let monday: string;
let mondayOffset: number;
let leaveId: string;
let subj: Record<string, string>;

beforeAll(async () => {
  t = await startApp();
  w = await buildWorld(t.owner);
  for (const [k, m] of Object.entries(w.members)) tok[k] = await login(t, m);
  s = await buildSchool(t, w, tok.principal!, 2);
  const teacherUser = await t.owner.user.findUniqueOrThrow({ where: { id: w.members.teacher.userId } });
  await t.owner.staff.create({ data: { organizationId: w.orgId, branchId: w.branch1, userId: teacherUser.id, membershipId: w.members.teacher.membershipId, employeeCode: 'T-001', name: teacherUser.name, mobile: teacherUser.mobile ?? fakeMobile() } });
  const st = await api('principal').post('/api/v1/staff').send({ name: 'Ravi Shukla', mobile: fakeMobile(), designation: 'TGT', role: 'teacher', sendInvite: false }).expect(201);
  otherTeacher = (await t.owner.staff.findUniqueOrThrow({ where: { id: st.body.id } })).membershipId!;
  const classId = (await t.owner.section.findUniqueOrThrow({ where: { id: s.sectionA } })).classId;
  await api('principal').post('/api/v1/academics/subjects/defaults').expect(201);
  subj = Object.fromEntries(((await api('principal').get('/api/v1/academics/subjects').expect(200)).body as Array<{ id: string; code: string }>).map((x) => [x.code, x.id]));
  await api('principal').put(`/api/v1/academics/classes/${classId}/subjects`).send({ subjects: [{ subjectId: subj.ENG }, { subjectId: subj.MATH }] }).expect(200);
  const bells = await api('principal').put('/api/v1/timetable/bell-schedule').send({ days: [1, 2, 3, 4, 5, 6], periods: [{ name: 'P1', startTime: '08:00', endTime: '08:40' }, { name: 'P2', startTime: '08:40', endTime: '09:20' }] }).expect(200);
  periods = bells.body.periods;
  for (const p of periods) await api('principal').put(`/api/v1/timetable/sections/${s.sectionA}/slots`).send({ day: 1, periodId: p.id, subjectId: subj.MATH, teacherMembershipId: w.members.teacher.membershipId }).expect(200);
  await api('principal').put(`/api/v1/timetable/sections/${s.sectionB}/slots`).send({ day: 1, periodId: periods[1]!.id, subjectId: subj.ENG, teacherMembershipId: otherTeacher }).expect(200);
  // Next Monday (ISO weekday 1) at least 2 days ahead.
  mondayOffset = [...Array(10).keys()].map((i) => i + 2).find((i) => new Date(`${isoDay(i)}T00:00:00Z`).getUTCDay() === 1)!;
  monday = isoDay(mondayOffset);
}, 60_000);
afterAll(async () => t.close());

describe('FR-STF-02 staff attendance', () => {
  it('flags a check-in outside the geofence instead of blocking it', async () => {
    await api('teacher').put('/api/v1/staff-attendance/geofence').send({ latitude: 28.5921, longitude: 77.046 }).expect(403);
    await api('principal').put('/api/v1/staff-attendance/geofence').send({ latitude: 28.5921, longitude: 77.046 }).expect(200);
    const r = await api('teacher').post('/api/v1/staff-attendance/check-in').send({ latitude: 28.6021, longitude: 77.046 }).expect(200);
    expect(r.body).toMatchObject({ status: 'present', outsideGeofence: true });
    expect(r.body.distanceM).toBeGreaterThan(1000);
    expect(await t.owner.actionItem.count({ where: { organizationId: w.orgId, type: 'checkin_outside' } })).toBe(1);
    const again = await api('teacher').post('/api/v1/staff-attendance/check-in').send({}).expect(200);
    expect(again.body.checkInAt).toBe(r.body.checkInAt);
    await api('teacher').post('/api/v1/staff-attendance/check-out').expect(200);
    expect((await api('teacher').get('/api/v1/staff-attendance/me').expect(200)).body.today.checkOutAt).not.toBeNull();
  });

  it('admin marks in bulk and imports a biometric CSV', async () => {
    const day = await api('principal').get(`/api/v1/staff-attendance?date=${isoDay(-1)}`).expect(200);
    const ids = day.body.staff.map((x: { staffId: string }) => x.staffId);
    await api('teacher').put('/api/v1/staff-attendance').send({ date: isoDay(-1), entries: [{ staffId: ids[0], status: 'absent' }] }).expect(403);
    const marked = await api('principal').put('/api/v1/staff-attendance').send({ date: isoDay(-1), entries: ids.map((id: string) => ({ staffId: id, status: 'present' })) }).expect(200);
    expect(marked.body.staff.every((x: { status: string }) => x.status === 'present')).toBe(true);
    const csv = `employee_code,date,in,out\nT-001,${isoDay(-2)},08:02,14:30\nNOPE,${isoDay(-2)},08:00,14:00\n`;
    const imp = await api('principal').post('/api/v1/staff-attendance/import').attach('file', Buffer.from(csv), 'device.csv').expect(201);
    expect(imp.body).toMatchObject({ imported: 1, errors: [{ line: 3, reason: 'unknown_employee' }] });
  });
});

describe('FR-STF-03 staff leave', () => {
  it('applies within balance, refuses overlaps and over-quota requests', async () => {
    const types = (await api('teacher').get('/api/v1/leave/types').expect(200)).body as Array<{ id: string; code: string; yearlyQuota: number }>;
    expect(types.map((x) => x.code)).toEqual(['CL', 'EL', 'LWP', 'SL']);
    const cl = types.find((x) => x.code === 'CL')!;
    const r = await api('teacher').post('/api/v1/leave/requests').send({ leaveTypeId: cl.id, fromDate: monday, toDate: isoDay(mondayOffset + 1), reason: 'Family function' }).expect(201);
    expect(r.body.days).toBe(2);
    leaveId = r.body.id;
    await api('teacher').post('/api/v1/leave/requests').send({ leaveTypeId: cl.id, fromDate: isoDay(mondayOffset + 1), toDate: isoDay(mondayOffset + 1), reason: 'Overlap' }).expect(409);
    const big = await api('teacher').post('/api/v1/leave/requests').send({ leaveTypeId: cl.id, fromDate: isoDay(mondayOffset + 7), toDate: isoDay(mondayOffset + 20), reason: 'Long trip' }).expect(422);
    expect(big.body.error.code).toBe('LEAVE_BALANCE_EXCEEDED');
    const me = await api('teacher').get('/api/v1/leave/me').expect(200);
    expect(me.body.balances.find((b: { code: string }) => b.code === 'CL')).toMatchObject({ quota: 12, pending: 2, available: 10 });
    expect(await t.owner.actionItem.count({ where: { entityId: leaveId, type: 'staff_leave', status: 'open' } })).toBe(1);
  });

  it('principal approves: days on leave, teacher told, substitutes needed for timetabled days', async () => {
    await api('teacher').post(`/api/v1/leave/requests/${leaveId}/decision`).send({ decision: 'approve' }).expect(403);
    const r = await api('principal').post(`/api/v1/leave/requests/${leaveId}/decision`).send({ decision: 'approve', comment: 'OK' }).expect(200);
    expect(r.body).toMatchObject({ status: 'approved', substituteDays: 1 });
    expect(await t.owner.staffAttendance.count({ where: { source: 'leave', status: 'on_leave', branchId: w.branch1 } })).toBe(2);
    expect(await t.owner.actionItem.count({ where: { organizationId: w.orgId, type: 'needs_substitute', status: 'open' } })).toBe(1);
    expect(await t.owner.message.count({ where: { organizationId: w.orgId, templateKey: 'staff_leave_decision' } })).toBeGreaterThan(0);
    const me = await api('teacher').get('/api/v1/leave/me').expect(200);
    expect(me.body.balances.find((b: { code: string }) => b.code === 'CL')).toMatchObject({ used: 2, pending: 0, available: 10 });
  });
});

describe('FR-STF-04 substitutes', () => {
  it('lists uncovered periods with free teachers and never double-books', async () => {
    const board = await api('principal').get(`/api/v1/substitutions?date=${monday}`).expect(200);
    expect(board.body.periods.map((x: { period: string }) => x.period)).toEqual(['P1', 'P2']);
    const [p1, p2] = board.body.periods;
    expect(p1.candidates.map((c: { membershipId: string }) => c.membershipId)).toContain(otherTeacher);
    expect(p2.candidates.map((c: { membershipId: string }) => c.membershipId)).not.toContain(otherTeacher); // teaches 5-B in P2
    const clash = await api('principal').post('/api/v1/substitutions').send({ date: monday, slotId: p2.slotId, substituteMembershipId: otherTeacher }).expect(409);
    expect(clash.body.error.code).toBe('TIMETABLE_CLASH');
    await api('principal').post('/api/v1/substitutions').send({ date: monday, slotId: p1.slotId, substituteMembershipId: otherTeacher }).expect(201);
    await api('principal').post('/api/v1/substitutions').send({ date: monday, slotId: p1.slotId, substituteMembershipId: w.members.principal.membershipId }).expect(409);
    expect(await t.owner.message.count({ where: { organizationId: w.orgId, templateKey: 'substitute_assigned' } })).toBeGreaterThan(0);
  });

  it('closes the needs-substitute item once every period is covered; the substitute sees it on their day', async () => {
    const board = await api('principal').get(`/api/v1/substitutions?date=${monday}`).expect(200);
    const p2 = board.body.periods[1];
    await api('principal').post('/api/v1/substitutions').send({ date: monday, slotId: p2.slotId, substituteMembershipId: w.members.principal.membershipId }).expect(201);
    expect(await t.owner.actionItem.count({ where: { organizationId: w.orgId, type: 'needs_substitute', status: 'open' } })).toBe(0);
    const principalDay = await api('principal').get(`/api/v1/timetable/me?date=${monday}`).expect(200);
    expect(principalDay.body.substitutions).toEqual([expect.objectContaining({ section: '5-A' })]);
  });
});
