import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { as, buildSchool, buildWorld, isoDay, login, startApp, type School, type TestApp, type World } from './harness';

let t: TestApp;
let w: World;
let s: School;
const tok: Record<string, string> = {};
const api = (role: keyof World['members'], branch?: string) => as(t, tok[role]!, w.members[role].membershipId, branch);
let subj: Record<string, string>;
let periods: Array<{ id: string; isBreak: boolean }>;
const PDF = Buffer.from('%PDF-1.4\n%test\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF');
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);

beforeAll(async () => {
  t = await startApp();
  w = await buildWorld(t.owner);
  for (const [k, m] of Object.entries(w.members)) tok[k] = await login(t, m);
  s = await buildSchool(t, w, tok.principal!, 2, w.members.parent.mobile);
  const classId = (await t.owner.section.findUniqueOrThrow({ where: { id: s.sectionA } })).classId;
  await api('principal').post('/api/v1/academics/subjects/defaults').expect(201);
  const subjects = (await api('principal').get('/api/v1/academics/subjects').expect(200)).body as Array<{ id: string; code: string }>;
  subj = Object.fromEntries(subjects.map((x) => [x.code, x.id]));
  await api('principal').put(`/api/v1/academics/classes/${classId}/subjects`).send({ subjects: [{ subjectId: subj.ENG }, { subjectId: subj.MATH }] }).expect(200);
  await api('principal').post('/api/v1/academics/assignments').send({ sectionId: s.sectionA, membershipId: w.members.teacher.membershipId, subjectId: subj.MATH }).expect(201);
}, 60_000);
afterAll(async () => t.close());

describe('FR-TTB-01 timetable', () => {
  it('saves a bell schedule and refuses overlapping periods', async () => {
    await api('teacher').put('/api/v1/timetable/bell-schedule').send({ days: [1, 2, 3, 4, 5, 6], periods: [{ name: 'P1', startTime: '08:00', endTime: '08:40' }] }).expect(403);
    await api('principal').put('/api/v1/timetable/bell-schedule').send({ days: [1, 2, 3, 4, 5, 6], periods: [{ name: 'P1', startTime: '08:00', endTime: '08:40' }, { name: 'P2', startTime: '08:30', endTime: '09:10' }] }).expect(400);
    const r = await api('principal').put('/api/v1/timetable/bell-schedule').send({
      days: [1, 2, 3, 4, 5, 6],
      periods: [{ name: 'P1', startTime: '08:00', endTime: '08:40' }, { name: 'P2', startTime: '08:40', endTime: '09:20' }, { name: 'Break', startTime: '09:20', endTime: '09:40', isBreak: true }, { name: 'P3', startTime: '09:40', endTime: '10:20' }],
    }).expect(200);
    periods = r.body.periods;
    expect(periods).toHaveLength(4);
  });

  it('places lessons and refuses a teacher or room clash and break periods', async () => {
    const p1 = periods[0]!.id;
    await api('principal').put(`/api/v1/timetable/sections/${s.sectionA}/slots`).send({ day: 1, periodId: p1, subjectId: subj.MATH, teacherMembershipId: w.members.teacher.membershipId, room: 'R-12' }).expect(200);
    const clash = await api('principal').put(`/api/v1/timetable/sections/${s.sectionB}/slots`).send({ day: 1, periodId: p1, subjectId: subj.ENG, teacherMembershipId: w.members.teacher.membershipId }).expect(409);
    expect(clash.body.error).toMatchObject({ code: 'TIMETABLE_CLASH', details: { kind: 'teacher', with: '5-A' } });
    const room = await api('principal').put(`/api/v1/timetable/sections/${s.sectionB}/slots`).send({ day: 1, periodId: p1, subjectId: subj.ENG, room: 'r-12' }).expect(409);
    expect(room.body.error.details.kind).toBe('room');
    await api('principal').put(`/api/v1/timetable/sections/${s.sectionB}/slots`).send({ day: 1, periodId: periods[2]!.id, subjectId: subj.ENG }).expect(400);
    await api('principal').put(`/api/v1/timetable/sections/${s.sectionB}/slots`).send({ day: 1, periodId: periods[1]!.id, subjectId: subj.ENG, teacherMembershipId: w.members.teacher.membershipId }).expect(200);
    const grid = await api('teacher').get(`/api/v1/timetable/sections/${s.sectionA}`).expect(200);
    expect(grid.body.slots).toEqual([expect.objectContaining({ day: 1, subject: 'Mathematics', room: 'R-12' })]);
    expect(grid.body.subjects.find((x: { code: string }) => x.code === 'MATH').teachers).toHaveLength(1);
  });

  it("derives the teacher's own week and shows a child's timetable to the parent", async () => {
    const me = await api('teacher').get('/api/v1/timetable/me').expect(200);
    expect(me.body.slots.map((x: { section: string; subject: string }) => `${x.section} ${x.subject}`).sort()).toEqual(['5-A Mathematics', '5-B English']);
    const kid = await api('parent').get(`/api/v1/timetable/students/${s.students[0]!.id}`).expect(200);
    expect(kid.body.slots).toHaveLength(1);
    await api('parent').get(`/api/v1/timetable/sections/${s.sectionA}`).expect(403);
  });

  it('clears a cell', async () => {
    await api('principal').put(`/api/v1/timetable/sections/${s.sectionB}/slots`).send({ day: 1, periodId: periods[1]!.id, subjectId: null, teacherMembershipId: null }).expect(200);
    expect(await t.owner.timetableSlot.count({ where: { sectionId: s.sectionB } })).toBe(0);
  });
});

describe('FR-HW-01/02 homework', () => {
  let hwId: string;
  it('teacher posts homework with an attachment only for a section and subject they teach', async () => {
    await api('teacher').post('/api/v1/homework').field('sectionId', s.sectionB).field('subjectId', subj.MATH!).field('title', 'Fractions').field('dueOn', isoDay(2)).expect(404);
    await api('teacher').post('/api/v1/homework').field('sectionId', s.sectionA).field('subjectId', subj.MATH!).field('title', 'Fractions').field('dueOn', isoDay(-1)).expect(400);
    const r = await api('teacher').post('/api/v1/homework').field('sectionId', s.sectionA).field('subjectId', subj.MATH!).field('title', 'Fractions worksheet').field('details', 'Q1–10').field('dueOn', isoDay(2)).attach('files', PDF, 'sheet.pdf').expect(201);
    hwId = r.body.id;
    await api('teacher').post('/api/v1/homework').field('sectionId', s.sectionA).field('subjectId', subj.MATH!).field('title', 'Bad file').field('dueOn', isoDay(2)).attach('files', Buffer.from('MZ fake exe'), 'x.pdf').expect(400);
    const list = await api('teacher').get('/api/v1/homework').expect(200);
    expect(list.body[0]).toMatchObject({ title: 'Fractions worksheet', section: '5-A', subject: 'Mathematics', attachments: 1, submitted: 0, students: 2, mine: true });
  });

  it('parent sees it, opens the attachment and submits a photo; not for another child', async () => {
    const mine = await api('parent').get(`/api/v1/homework/students/${s.students[0]!.id}`).expect(200);
    expect(mine.body[0]).toMatchObject({ title: 'Fractions worksheet', submission: null });
    const files = await api('parent').get(`/api/v1/homework/${hwId}/files`).expect(200);
    expect(files.body[0].url).toContain('/files/');
    await api('parent').post(`/api/v1/homework/${hwId}/submissions/${s.students[1]!.id}`).attach('files', PNG, 'work.png').expect(404);
    await api('parent').post(`/api/v1/homework/${hwId}/submissions/${s.students[0]!.id}`).expect(400);
    await api('parent').post(`/api/v1/homework/${hwId}/submissions/${s.students[0]!.id}`).field('note', 'Done').attach('files', PNG, 'work.png').expect(201);
  });

  it('teacher sees submitted / not submitted and marks checked with a remark', async () => {
    const r = await api('teacher').get(`/api/v1/homework/${hwId}/submissions`).expect(200);
    const done = r.body.students.find((x: { studentId: string }) => x.studentId === s.students[0]!.id);
    expect(done.submission).toMatchObject({ status: 'submitted', files: 1, note: 'Done' });
    expect(r.body.students.find((x: { studentId: string }) => x.studentId === s.students[1]!.id).submission).toBeNull();
    await api('teacher').patch(`/api/v1/homework/submissions/${done.submission.id}`).send({ status: 'checked', remark: 'Well done' }).expect(200);
    const parentView = await api('parent').get(`/api/v1/homework/students/${s.students[0]!.id}`).expect(200);
    expect(parentView.body[0].submission).toMatchObject({ status: 'checked', remark: 'Well done' });
    await api('parent').post(`/api/v1/homework/${hwId}/submissions/${s.students[0]!.id}`).attach('files', PNG, 'again.png').expect(409);
  });
});
