import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { as, buildSchool, buildWorld, isoDay, login, startApp, type School, type TestApp, type World } from './harness';

let t: TestApp;
let w: World;
let s: School;
const tok: Record<string, string> = {};
const api = (role: keyof World['members'], branch?: string) => as(t, tok[role]!, w.members[role].membershipId, branch);
const next = { name: '2099-00', startsOn: isoDay(275), endsOn: isoDay(640) };

beforeAll(async () => {
  t = await startApp();
  w = await buildWorld(t.owner);
  for (const [k, m] of Object.entries(w.members)) tok[k] = await login(t, m);
  s = await buildSchool(t, w, tok.principal!, 3, w.members.parent.mobile);
  await api('principal').post('/api/v1/academics/classes/bulk').send({ classes: ['6'], sections: ['A'] }).expect(201);
  const six = (await api('principal').get('/api/v1/academics/classes').expect(200)).body.classes.find((c: { name: string }) => c.name === '6');
  await api('principal').post('/api/v1/students').send({ firstName: 'Senior', sectionId: six.sections[0].id, guardians: [{ name: 'P S', relation: 'father', mobile: '+916009990001' }] }).expect(201);
  await api('accountant').post('/api/v1/fees/heads/defaults').expect(201);
  const heads = (await api('accountant').get('/api/v1/fees/heads').expect(200)).body as Array<{ id: string; code: string }>;
  const classId = (await t.owner.section.findUniqueOrThrow({ where: { id: s.sectionA } })).classId;
  const st = await api('accountant').post('/api/v1/fees/structures').send({ name: 'Class 5 fees', classIds: [classId], plan: 'custom', installments: [{ name: 'Q1', dueOn: isoDay(-5), lines: [{ headId: heads.find((h) => h.code === 'TUITION')!.id, amount: 30_000 }] }] }).expect(201);
  await api('accountant').post(`/api/v1/fees/structures/${st.body.ids[0]}/assign`).send({}).expect(200);
}, 60_000);
afterAll(async () => t.close());

describe('FR-TEN-03 year rollover', () => {
  it('previews counts without changing anything', async () => {
    await api('teacher').post('/api/v1/academics/rollover/preview').send({ ...next, detainedStudentIds: [] }).expect(403);
    const r = await api('principal').post('/api/v1/academics/rollover/preview').send({ ...next, detainedStudentIds: [s.students[2]!.id] }).expect(200);
    expect(r.body).toMatchObject({ classes: 2, promoted: 3, detained: 1, passedOut: 1, feeStructures: 1, arrears: { invoices: 4 } });
    expect(r.body.perClass.find((c: { className: string }) => c.className === '5').promotedTo).toBe('6');
    expect(await t.owner.academicYear.count({ where: { branchId: w.branch1, name: next.name } })).toBe(0);
  });

  it('runs in one transaction: promotes, keeps the detained, passes out the last class, keeps dues payable', async () => {
    const r = await api('principal').post('/api/v1/academics/rollover').send({ ...next, detainedStudentIds: [s.students[2]!.id] }).expect(201);
    expect(r.body).toMatchObject({ promoted: 3, detained: 1, passedOut: 1 });
    const years = await t.owner.academicYear.findMany({ where: { branchId: w.branch1 }, orderBy: { startsOn: 'asc' } });
    expect(years.map((y) => [y.isCurrent, y.status])).toEqual([[false, 'closed'], [true, 'open']]);
    const promoted = await t.owner.enrolment.findFirstOrThrow({ where: { studentId: s.students[0]!.id, academicYearId: r.body.yearId }, include: { section: { include: { class: true } } } });
    expect(`${promoted.section.class.name}-${promoted.section.name}`).toBe('6-A');
    const kept = await t.owner.enrolment.findFirstOrThrow({ where: { studentId: s.students[2]!.id, academicYearId: r.body.yearId }, include: { section: { include: { class: true } } } });
    expect(kept.section.class.name).toBe('5');
    const senior = await t.owner.student.findFirstOrThrow({ where: { firstName: 'Senior', organizationId: w.orgId } });
    expect(senior.status).toBe('passed_out');
    expect(await t.owner.feeStructure.count({ where: { academicYearId: r.body.yearId } })).toBe(1);
    const fees = await api('accountant').get(`/api/v1/fees/students/${s.students[0]!.id}`).expect(200);
    expect(fees.body.totals.due).toBe(30_000);
    await api('principal').post('/api/v1/academics/rollover').send({ ...next, detainedStudentIds: [] }).expect(400); // the new year is now current
  });
});
