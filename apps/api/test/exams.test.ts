import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { as, buildSchool, buildWorld, isoDay, login, startApp, type School, type TestApp, type World } from './harness';

let t: TestApp;
let w: World;
let s: School;
const tok: Record<string, string> = {};
const api = (role: keyof World['members'], branch?: string) => as(t, tok[role]!, w.members[role].membershipId, branch);
let classId: string;
let subj: Record<string, string>;
let schemeId: string;
let term1: { id: string; exams: Array<{ id: string; name: string; weightage: number; maxMarks: number }> };
let hy: string; // Half-yearly exam id

beforeAll(async () => {
  t = await startApp();
  w = await buildWorld(t.owner);
  for (const [k, m] of Object.entries(w.members)) tok[k] = await login(t, m);
  s = await buildSchool(t, w, tok.principal!, 3, w.members.parent.mobile);
  classId = (await t.owner.section.findUniqueOrThrow({ where: { id: s.sectionA } })).classId;
  await api('principal').post('/api/v1/academics/subjects/defaults').expect(201);
  const subjects = (await api('principal').get('/api/v1/academics/subjects').expect(200)).body as Array<{ id: string; code: string }>;
  subj = Object.fromEntries(subjects.map((x) => [x.code, x.id]));
  await api('principal').put(`/api/v1/academics/classes/${classId}/subjects`).send({ subjects: [{ subjectId: subj.ENG }, { subjectId: subj.MATH }, { subjectId: subj.ART }] }).expect(200);
  await api('principal').post('/api/v1/academics/assignments').send({ sectionId: s.sectionA, membershipId: w.members.teacher.membershipId, subjectId: subj.MATH }).expect(201);
}, 60_000);
afterAll(async () => t.close());

describe('FR-EXM-01 assessment structure', () => {
  it('copies a CBSE preset for a class and prepares the date-sheet rows', async () => {
    const presets = await api('principal').get('/api/v1/exams/presets').expect(200);
    expect(presets.body.map((x: { key: string }) => x.key)).toContain('cbse_1_8');
    await api('teacher').post('/api/v1/exams/schemes').send({ preset: 'cbse_1_8', classIds: [classId] }).expect(403);
    const r = await api('principal').post('/api/v1/exams/schemes').send({ preset: 'cbse_1_8', classIds: [classId] }).expect(201);
    schemeId = r.body.id;
    await api('principal').post('/api/v1/exams/schemes').send({ preset: 'cbse_1_8', classIds: [classId] }).expect(409);
    const list = await api('principal').get('/api/v1/exams/schemes').expect(200);
    const scheme = list.body.schemes.find((x: { id: string }) => x.id === schemeId);
    expect(scheme.terms).toHaveLength(2);
    expect(scheme.gradeScale.name).toBe('CBSE 8-point');
    term1 = scheme.terms[0];
    hy = term1.exams.find((e) => e.name === 'Half-yearly')!.id;
    // 2 scholastic subjects × 8 exams; co-scholastic ART is graded, not examined
    expect(await t.owner.examSubject.count({ where: { exam: { schemeId } } })).toBe(16);
  });

  it('edits weightages but refuses totals other than 100', async () => {
    const terms = (await api('principal').get('/api/v1/exams/schemes').expect(200)).body.schemes[0].terms as Array<{ id: string; name: string; weightage: number; exams: Array<{ id: string; name: string; weightage: number; maxMarks: number }> }>;
    const bad = terms.map((x) => ({ ...x, exams: x.exams.map((e) => ({ id: e.id, name: e.name, weightage: e.weightage + 1, maxMarks: e.maxMarks })) }));
    await api('principal').patch(`/api/v1/exams/schemes/${schemeId}`).send({ terms: bad }).expect(400);
    const ok = terms.map((x, i) => ({ id: x.id, name: x.name, weightage: i === 0 ? 40 : 60, exams: x.exams.map((e) => ({ id: e.id, name: e.name, weightage: e.weightage, maxMarks: e.maxMarks })) }));
    await api('principal').patch(`/api/v1/exams/schemes/${schemeId}`).send({ terms: ok, blocks: ['self_assessment'] }).expect(200);
    expect((await t.owner.term.findUniqueOrThrow({ where: { id: terms[0]!.id } })).weightage).toBe(40);
    expect(await t.owner.auditLog.count({ where: { action: 'exams.scheme.update', entityId: schemeId } })).toBe(1);
  });
});

describe('FR-EXM-02 date sheet', () => {
  it('refuses two papers of the class at the same time, saves and publishes to parents', async () => {
    const day = isoDay(10);
    const clash = { classId, items: [{ subjectId: subj.ENG, maxMarks: 80, date: day, startTime: '09:00', durationMin: 180 }, { subjectId: subj.MATH, maxMarks: 80, date: day, startTime: '11:00', durationMin: 120 }] };
    const r = await api('principal').put(`/api/v1/exams/${hy}/date-sheet`).send(clash).expect(409);
    expect(r.body.error.code).toBe('EXAM_SCHEDULE_CLASH');
    const ok = { classId, items: [{ subjectId: subj.ENG, maxMarks: 80, date: day, startTime: '09:00', durationMin: 180 }, { subjectId: subj.MATH, maxMarks: 80, date: isoDay(11), startTime: '09:00', durationMin: 180 }] };
    const saved = await api('principal').put(`/api/v1/exams/${hy}/date-sheet`).send(ok).expect(200);
    expect(saved.body.items.map((i: { date: string }) => i.date)).toEqual([day, isoDay(11)]);
    const pub = await api('principal').post(`/api/v1/exams/${hy}/date-sheet/publish`).expect(200);
    expect(pub.body.notified).toBeGreaterThan(0);
    const parentView = await api('parent').get(`/api/v1/results/students/${s.students[0]!.id}`).expect(200);
    expect(parentView.body.schedule.map((x: { subject: string }) => x.subject)).toEqual(['English', 'Mathematics']);
  });
});

describe('FR-EXM-03 marks entry', () => {
  let mathHy: string;
  it('teacher sees only own section-subject sheets', async () => {
    const r = await api('teacher').get(`/api/v1/exams/${hy}/sheets`).expect(200);
    expect(r.body.sheets).toHaveLength(1);
    expect(r.body.sheets[0]).toMatchObject({ subject: 'Mathematics', sectionName: 'A', maxMarks: 80, students: 3 });
    mathHy = r.body.sheets[0].examSubjectId;
    const engHy = (await t.owner.examSubject.findFirstOrThrow({ where: { examId: hy, subjectId: subj.ENG } })).id;
    await api('teacher').get(`/api/v1/exams/marks?examSubjectId=${engHy}&sectionId=${s.sectionA}`).expect(404);
    await api('teacher').get(`/api/v1/exams/marks?examSubjectId=${mathHy}&sectionId=${s.sectionB}`).expect(404);
  });

  it('rejects marks above max, saves drafts, submits only when complete and then locks', async () => {
    const [a, b, c] = s.students.map((x) => x.id);
    const above = await api('teacher').put('/api/v1/exams/marks').send({ examSubjectId: mathHy, sectionId: s.sectionA, marks: [{ studentId: a, value: 81, code: null }] }).expect(422);
    expect(above.body.error.code).toBe('MARKS_ABOVE_MAX');
    await api('teacher').put('/api/v1/exams/marks').send({ examSubjectId: mathHy, sectionId: s.sectionA, marks: [{ studentId: a, value: 72, code: null }, { studentId: b, value: 40.5, code: null }] }).expect(200);
    const inc = await api('teacher').put('/api/v1/exams/marks').send({ examSubjectId: mathHy, sectionId: s.sectionA, marks: [], submit: true }).expect(400);
    expect(inc.body.error.details).toMatchObject({ reason: 'incomplete', missing: 1 });
    const done = await api('teacher').put('/api/v1/exams/marks').send({ examSubjectId: mathHy, sectionId: s.sectionA, marks: [{ studentId: c, value: null, code: 'AB' }], submit: true }).expect(200);
    expect(done.body.status).toBe('submitted');
    expect(done.body.students.map((x: { value: number | null; code: string | null }) => x.value ?? x.code)).toEqual([72, 40.5, 'AB']);
    const locked = await api('teacher').put('/api/v1/exams/marks').send({ examSubjectId: mathHy, sectionId: s.sectionA, marks: [{ studentId: a, value: 70, code: null }] }).expect(409);
    expect(locked.body.error.code).toBe('MARKS_LOCKED');
  });

  it('principal unlocks (audited) and the teacher corrects', async () => {
    await api('teacher').post('/api/v1/exams/marks/unlock').send({ examSubjectId: mathHy, sectionId: s.sectionA, reason: 'Re-check' }).expect(403);
    await api('principal').post('/api/v1/exams/marks/unlock').send({ examSubjectId: mathHy, sectionId: s.sectionA, reason: 'Re-check paper 2' }).expect(200);
    expect(await t.owner.auditLog.count({ where: { action: 'marks.unlock' } })).toBe(1);
    await api('teacher').put('/api/v1/exams/marks').send({ examSubjectId: mathHy, sectionId: s.sectionA, marks: [{ studentId: s.students[0]!.id, value: 76, code: null }], submit: true }).expect(200);
  });

  it('principal enters English for the whole class', async () => {
    const engHy = (await t.owner.examSubject.findFirstOrThrow({ where: { examId: hy, subjectId: subj.ENG } })).id;
    await api('principal').put('/api/v1/exams/marks').send({ examSubjectId: engHy, sectionId: s.sectionA, marks: s.students.map((x, i) => ({ studentId: x.id, value: [64, 40, 20][i]!, code: null })), submit: true }).expect(200);
  });
});

describe('FR-EXM-04 co-scholastic and remarks', () => {
  it('class teacher grades co-scholastic areas and writes remarks; only enabled blocks', async () => {
    const h = await api('teacher').get(`/api/v1/exams/terms/${term1.id}/holistic?sectionId=${s.sectionA}`).expect(200);
    expect(h.body.subjects.map((x: { name: string }) => x.name)).toEqual(['Art Education']);
    expect(h.body.blocks).toEqual(['teacher', 'self_assessment']);
    await api('teacher').put(`/api/v1/exams/terms/${term1.id}/co-scholastic`).send({ sectionId: s.sectionA, grades: [{ studentId: s.students[0]!.id, subjectId: subj.ART, grade: 'A' }] }).expect(200);
    await api('teacher').put(`/api/v1/exams/terms/${term1.id}/remarks`).send({ sectionId: s.sectionA, remarks: [{ studentId: s.students[0]!.id, kind: 'teacher', text: 'Curious and hard-working.' }] }).expect(200);
    await api('teacher').put(`/api/v1/exams/terms/${term1.id}/remarks`).send({ sectionId: s.sectionA, remarks: [{ studentId: s.students[0]!.id, kind: 'peer_feedback', text: 'x' }] }).expect(400);
    await api('teacher').get(`/api/v1/exams/terms/${term1.id}/holistic?sectionId=${s.sectionB}`).expect(404);
  });
});

describe('FR-EXM-05/06 report cards and publishing', () => {
  it('previews computed results from marks', async () => {
    const r = await api('principal').get(`/api/v1/results/terms/${term1.id}/sections/${s.sectionA}/preview`).expect(200);
    const first = r.body.students[0];
    // Only Half-yearly entered: weights renormalise to it. Math 76/80 = 95, English 64/80 = 80
    expect(first.subjects.map((x: { code: string; percent: number; grade: string }) => [x.code, x.percent, x.grade])).toEqual([['ENG', 80, 'B1'], ['MATH', 95, 'A1']]);
    expect(first).toMatchObject({ percent: 87.5, grade: 'A2', remarks: { teacher: 'Curious and hard-working.' }, coScholastic: [{ name: 'Art Education', grade: 'A' }] });
    expect(first.attendance.total).toBeGreaterThanOrEqual(0);
    expect(r.body.students[2].subjects.find((x: { code: string }) => x.code === 'MATH').percent).toBe(0); // absent
  });

  it('queues generation through the outbox', async () => {
    const r = await api('principal').post(`/api/v1/results/terms/${term1.id}/sections/${s.sectionA}/generate`).expect(202);
    expect(await t.owner.outbox.count({ where: { eventType: 'report_cards.generate', payload: { path: ['runId'], equals: r.body.runId } } })).toBe(1);
    const again = await api('principal').post(`/api/v1/results/terms/${term1.id}/sections/${s.sectionA}/generate`).expect(202);
    expect(again.body.runId).toBe(r.body.runId);
    const ov = await api('principal').get(`/api/v1/results/terms/${term1.id}`).expect(200);
    expect(ov.body.classes[0].sections[0]).toMatchObject({ name: 'A', sheetsSubmitted: 2, run: { status: 'queued' } });
  });

  it('publishes only with every report card ready; parents see results, dues can hold them', async () => {
    const r = await api('principal').post(`/api/v1/results/terms/${term1.id}/publish`).send({ classId }).expect(409);
    expect(r.body.error.details.reason).toBe('report_cards_missing');
    // Stand in for the worker: one stored PDF per student in the class.
    const studs = await t.owner.enrolment.findMany({ where: { section: { classId } } });
    for (const e of studs) {
      const file = await t.owner.file.create({ data: { organizationId: w.orgId, bucketKey: `${w.orgId}/report-cards/${randomUUID()}.pdf`, mime: 'application/pdf', size: 10, checksum: 'x' } });
      await t.owner.reportCard.create({ data: { organizationId: w.orgId, branchId: w.branch1, termId: term1.id, studentId: e.studentId, sectionId: e.sectionId, fileId: file.id, data: { percent: 87.5 } } });
    }
    // Student 1 has an overdue invoice: held when the school chooses.
    const inv = await t.owner.invoice.findFirst({ where: { studentId: s.students[1]!.id } });
    if (inv) await t.owner.invoice.update({ where: { id: inv.id }, data: { status: 'overdue' } });
    else {
      const year = await t.owner.academicYear.findFirstOrThrow({ where: { branchId: w.branch1, isCurrent: true } });
      await t.owner.invoice.create({ data: { organizationId: w.orgId, branchId: w.branch1, academicYearId: year.id, studentId: s.students[1]!.id, title: 'Test dues', number: `INV/T/${randomUUID().slice(0, 6)}`, dueOn: new Date(isoDay(-5)), subtotal: 1000n, total: 1000n, balance: 1000n, status: 'overdue' } });
    }
    await api('teacher').post(`/api/v1/results/terms/${term1.id}/publish`).send({ classId }).expect(403);
    const pub = await api('principal').post(`/api/v1/results/terms/${term1.id}/publish`).send({ classId, holdForDues: true }).expect(200);
    expect(pub.body).toMatchObject({ published: true, students: 4, withheld: 1 });
    const view = await api('parent').get(`/api/v1/results/students/${s.students[0]!.id}`).expect(200);
    expect(view.body.terms[0]).toMatchObject({ name: 'Term 1', status: 'published' });
    const url = await api('parent').get(`/api/v1/results/report-cards/${view.body.terms[0].reportCardId}/url`).expect(200);
    expect(url.body.url).toContain('/files/');
    expect(await t.owner.message.count({ where: { templateKey: 'results_published', organizationId: w.orgId } })).toBeGreaterThan(0);
    await api('principal').post(`/api/v1/results/terms/${term1.id}/sections/${s.sectionA}/generate`).expect(409);
  });

  it('unpublishes within 24 hours only', async () => {
    await api('principal').post(`/api/v1/results/terms/${term1.id}/unpublish`).send({ classId }).expect(200);
    expect((await api('parent').get(`/api/v1/results/students/${s.students[0]!.id}`).expect(200)).body.terms[0].reportCardId).toBeNull();
    await api('principal').post(`/api/v1/results/terms/${term1.id}/publish`).send({ classId }).expect(200);
    await t.owner.resultPublication.updateMany({ where: { termId: term1.id }, data: { publishedAt: new Date(Date.now() - 25 * 3600_000) } });
    const late = await api('principal').post(`/api/v1/results/terms/${term1.id}/unpublish`).send({ classId }).expect(409);
    expect(late.body.error.code).toBe('UNPUBLISH_WINDOW_CLOSED');
  });
});

describe('FR-EXM-07 analysis', () => {
  it('subject averages, toppers, grade distribution and Excel export', async () => {
    const r = await api('principal').get(`/api/v1/results/terms/${term1.id}/analysis?classId=${classId}`).expect(200);
    expect(r.body.toppers[0]).toMatchObject({ percent: 87.5, grade: 'A2', section: 'A' });
    expect(r.body.subjects.find((x: { name: string }) => x.name === 'Mathematics').bySection.find((x: { name: string }) => x.name === 'A').average).toBeGreaterThan(0);
    expect(r.body.gradeDistribution.reduce((n: number, g: { count: number }) => n + g.count, 0)).toBe(3);
    await api('parent').get(`/api/v1/results/terms/${term1.id}/analysis?classId=${classId}`).expect(403);
    await api('principal').get(`/api/v1/results/terms/${term1.id}/analysis/xlsx?classId=${classId}`).expect(200).expect('content-type', /spreadsheetml/);
  });
});
