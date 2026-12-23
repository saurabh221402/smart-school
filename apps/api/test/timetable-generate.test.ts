import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { as, buildSchool, buildWorld, login, startApp, type School, type TestApp, type World } from './harness';

let t: TestApp;
let w: World;
let s: School;
const tok: Record<string, string> = {};
const api = (role: keyof World['members'], branch?: string) => as(t, tok[role]!, w.members[role].membershipId, branch);
let classId: string;
let subj: Record<string, string>;
let periods: Array<{ id: string; isBreak: boolean }>;

beforeAll(async () => {
  t = await startApp();
  w = await buildWorld(t.owner);
  for (const [k, m] of Object.entries(w.members)) tok[k] = await login(t, m);
  s = await buildSchool(t, w, tok.principal!, 1);
  classId = (await t.owner.section.findUniqueOrThrow({ where: { id: s.sectionA } })).classId;
  await api('principal').post('/api/v1/academics/subjects/defaults').expect(201);
  subj = Object.fromEntries(((await api('principal').get('/api/v1/academics/subjects').expect(200)).body as Array<{ id: string; code: string }>).map((x) => [x.code, x.id]));
  await api('principal').put(`/api/v1/academics/classes/${classId}/subjects`).send({ subjects: [{ subjectId: subj.ENG }, { subjectId: subj.MATH }, { subjectId: subj.EVS }] }).expect(200);
  // The same teacher teaches Maths in both sections: the generator must not double-book them.
  for (const sectionId of [s.sectionA, s.sectionB]) await api('principal').post('/api/v1/academics/assignments').send({ sectionId, membershipId: w.members.teacher.membershipId, subjectId: subj.MATH }).expect(201);
  const bells = await api('principal').put('/api/v1/timetable/bell-schedule').send({ days: [1, 2, 3, 4, 5], periods: [{ name: 'P1', startTime: '08:00', endTime: '08:40' }, { name: 'P2', startTime: '08:40', endTime: '09:20' }, { name: 'Break', startTime: '09:20', endTime: '09:40', isBreak: true }, { name: 'P3', startTime: '09:40', endTime: '10:20' }] }).expect(200);
  periods = bells.body.periods;
}, 60_000);
afterAll(async () => t.close());

describe('FR-TTB-02 auto-generate', () => {
  it('stores lessons a week per class subject and teacher blocks', async () => {
    await api('teacher').put(`/api/v1/timetable/requirements/${classId}`).send({ subjects: [] }).expect(403);
    await api('principal').put(`/api/v1/timetable/requirements/${classId}`).send({ subjects: [{ subjectId: subj.ENG, periodsPerWeek: 6 }, { subjectId: subj.MATH, periodsPerWeek: 6 }, { subjectId: subj.EVS, periodsPerWeek: 4 }] }).expect(200);
    const req = (await api('principal').get('/api/v1/timetable/requirements').expect(200)).body;
    expect(req.periodsPerWeek).toBe(15);
    expect(req.classes[0]).toMatchObject({ total: 16 });
    expect(req.classes[0].subjects.find((x: { subjectId: string }) => x.subjectId === subj.MATH).teachers[s.sectionA]).toBe('Test teacher');
    const p1 = periods.find((x) => !x.isBreak)!.id;
    await api('principal').put(`/api/v1/timetable/availability/${w.members.teacher.membershipId}`).send({ blocked: [{ day: 1, periodId: p1 }] }).expect(200);
    const av = (await api('principal').get('/api/v1/timetable/availability').expect(200)).body;
    expect(av.teachers.find((x: { membershipId: string }) => x.membershipId === w.members.teacher.membershipId).blocked).toEqual([{ day: 1, periodId: p1 }]);
  });

  it('explains when the shared teacher cannot fit, then builds and applies a clash-free draft', async () => {
    const tooMuch = (await api('principal').post('/api/v1/timetable/generate').send({}).expect(200)).body;
    expect(tooMuch.placedCount).toBe(0);
    expect(tooMuch.problems).toEqual(expect.arrayContaining([expect.objectContaining({ kind: 'section_overfull', section: '5-A', needed: 16, available: 15 })]));
    // Two lessons fewer: 14 of 15 periods per section.
    await api('principal').put(`/api/v1/timetable/requirements/${classId}`).send({ subjects: [{ subjectId: subj.ENG, periodsPerWeek: 4 }, { subjectId: subj.MATH, periodsPerWeek: 6 }, { subjectId: subj.EVS, periodsPerWeek: 4 }] }).expect(200);
    const draft = (await api('principal').post('/api/v1/timetable/generate').send({}).expect(200)).body;
    expect(draft.problems).toEqual([]);
    expect(draft.placedCount).toBe(28);
    expect(draft.noTeacher.length).toBeGreaterThan(0); // English and EVS have no teacher yet
    const maths = draft.slots.filter((x: { teacherMembershipId: string | null }) => x.teacherMembershipId === w.members.teacher.membershipId);
    expect(new Set(maths.map((x: { day: number; periodId: string }) => `${x.day}|${x.periodId}`)).size).toBe(12);
    expect(maths.some((x: { day: number; periodId: string }) => x.day === 1 && x.periodId === periods[0]!.id)).toBe(false);
    await api('principal').post('/api/v1/timetable/apply').send({ sectionIds: draft.sectionIds, slots: draft.slots }).expect(200);
    expect(await t.owner.timetableSlot.count({ where: { sectionId: { in: [s.sectionA, s.sectionB] } } })).toBe(28);
    const again = (await api('principal').post('/api/v1/timetable/generate').send({ keepExisting: true }).expect(200)).body;
    expect(again).toMatchObject({ lessons: 0 });
  });
});
