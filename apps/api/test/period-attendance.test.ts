import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { as, buildSchool, buildWorld, fakeMobile, isoDay, login, startApp, type Member, type School, type TestApp, type World } from './harness';

let t: TestApp;
let w: World;
let s: School;
const tok: Record<string, string> = {};
const api = (role: keyof World['members'], branch?: string) => as(t, tok[role]!, w.members[role].membershipId, branch);
let teacher2: Member;
let t2: ReturnType<typeof as>;
let p1: string;
let p2: string;
const today = isoDay();
const weekday = ((new Date(`${today}T00:00:00Z`).getUTCDay() + 6) % 7) + 1;

beforeAll(async () => {
  t = await startApp();
  w = await buildWorld(t.owner);
  for (const [k, m] of Object.entries(w.members)) tok[k] = await login(t, m);
  s = await buildSchool(t, w, tok.principal!, 3);
  // A subject teacher who is not the class teacher.
  const ref = await t.owner.user.findUniqueOrThrow({ where: { id: w.members.teacher.userId } });
  const role = await t.owner.role.findFirstOrThrow({ where: { organizationId: null, key: 'teacher' } });
  const user = await t.owner.user.create({ data: { name: 'Subject teacher', mobile: fakeMobile(), email: `t2.${randomUUID().slice(0, 8)}@test.smartschool.in`, passwordHash: ref.passwordHash } });
  const m = await t.owner.membership.create({ data: { userId: user.id, organizationId: w.orgId, branchId: w.branch1, roleId: role.id } });
  teacher2 = { userId: user.id, membershipId: m.id, mobile: user.mobile!, email: user.email! };
  t2 = as(t, await login(t, teacher2), teacher2.membershipId);
  const classId = (await t.owner.section.findUniqueOrThrow({ where: { id: s.sectionA } })).classId;
  await api('principal').post('/api/v1/academics/subjects/defaults').expect(201);
  const subj = Object.fromEntries(((await api('principal').get('/api/v1/academics/subjects').expect(200)).body as Array<{ id: string; code: string }>).map((x) => [x.code, x.id]));
  await api('principal').put(`/api/v1/academics/classes/${classId}/subjects`).send({ subjects: [{ subjectId: subj.ENG }, { subjectId: subj.MATH }] }).expect(200);
  await api('principal').post('/api/v1/academics/assignments').send({ sectionId: s.sectionA, membershipId: teacher2.membershipId, subjectId: subj.MATH }).expect(201);
  const bells = await api('principal').put('/api/v1/timetable/bell-schedule').send({ days: [weekday], periods: [{ name: 'P1', startTime: '08:00', endTime: '08:40' }, { name: 'Break', startTime: '08:40', endTime: '09:00', isBreak: true }, { name: 'P2', startTime: '09:00', endTime: '09:40' }] }).expect(200);
  p1 = bells.body.periods[0].id;
  p2 = bells.body.periods[2].id;
  await api('principal').put(`/api/v1/timetable/sections/${s.sectionA}/slots`).send({ day: weekday, periodId: p1, subjectId: subj.MATH, teacherMembershipId: teacher2.membershipId }).expect(200);
  await api('principal').put(`/api/v1/timetable/sections/${s.sectionA}/slots`).send({ day: weekday, periodId: p2, subjectId: subj.ENG, teacherMembershipId: w.members.teacher.membershipId }).expect(200);
}, 60_000);
afterAll(async () => t.close());

describe('FR-ATT-00 period-wise attendance', () => {
  it('daily mode refuses parts; switching applies from a date', async () => {
    await api('teacher').get(`/api/v1/attendance/sections/${s.sectionA}?slot=p:${p1}`).expect(409);
    await api('principal').put('/api/v1/settings/branch/attendance.mode').send({ value: 'period_wise' }).expect(200);
    await api('principal').put('/api/v1/settings/branch/attendance.modeFrom').send({ value: today }).expect(200);
    const roster = (await api('teacher').get(`/api/v1/attendance/sections/${s.sectionA}`).expect(200)).body;
    expect(roster).toMatchObject({ mode: 'period_wise', editable: false });
    expect(roster.parts.map((x: { label: string; subject: string; canMark: boolean }) => [x.label, x.subject, x.canMark])).toEqual([['P1', 'Mathematics', true], ['P2', 'English', true]]);
    await api('teacher').put(`/api/v1/attendance/sections/${s.sectionA}`).send({ absent: [] }).expect(409);
  });

  it('a subject teacher marks their period; the day is derived and parents are alerted once', async () => {
    const mine = (await t2.get('/api/v1/attendance/my-periods').expect(200)).body;
    expect(mine.periods).toEqual([expect.objectContaining({ sectionId: s.sectionA, slot: `p:${p1}`, period: 'P1', subject: 'Mathematics', marked: false })]);
    const list = (await t2.get('/api/v1/attendance/sections').expect(200)).body;
    expect(list.sections.map((x: { sectionId: string }) => x.sectionId)).toContain(s.sectionA);
    const [a, b] = s.students;
    const r = await t2.put(`/api/v1/attendance/sections/${s.sectionA}?slot=p:${p1}`).send({ absent: [a!.id], late: [b!.id] }).expect(200);
    expect(r.body.notified).toBeGreaterThan(0);
    await t2.put(`/api/v1/attendance/sections/${s.sectionA}?slot=p:${p2}`).send({ absent: [] }).expect(404); // not their period
    const day = (await api('teacher').get(`/api/v1/attendance/sections/${s.sectionA}`).expect(200)).body;
    expect(day.students.find((x: { id: string }) => x.id === a!.id).status).toBe('absent');
    expect(day.students.find((x: { id: string }) => x.id === b!.id).status).toBe('late');
    expect(day.parts.find((x: { slot: string }) => x.slot === `p:${p1}`).marked).toBe(true);
    // The class teacher marks P2: present in 1 of 2 periods meets the 50% rule.
    const r2 = await api('teacher').put(`/api/v1/attendance/sections/${s.sectionA}?slot=p:${p2}`).send({ absent: [] }).expect(200);
    expect(r2.body.notified).toBe(0);
    const after = (await api('teacher').get(`/api/v1/attendance/sections/${s.sectionA}`).expect(200)).body;
    expect(after.students.find((x: { id: string }) => x.id === a!.id).status).toBe('present');
    expect(await t.owner.message.count({ where: { organizationId: w.orgId, templateKey: 'absence_alert' } })).toBe(r.body.notified);
    const daily = (await api('principal').get(`/api/v1/attendance/sections?date=${today}`).expect(200)).body;
    expect(daily.sections.find((x: { sectionId: string }) => x.sectionId === s.sectionA)).toMatchObject({ marked: true });
  });

  it('a later start date leaves the day in daily mode', async () => {
    await api('principal').put('/api/v1/settings/branch/attendance.modeFrom').send({ value: isoDay(1) }).expect(200);
    expect((await api('principal').get(`/api/v1/attendance/sections/${s.sectionB}`).expect(200)).body.mode).toBe('daily');
  });
});
