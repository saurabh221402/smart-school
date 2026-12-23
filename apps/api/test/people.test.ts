import ExcelJS from 'exceljs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { EICAR, type Providers } from '@smartschool/providers';
import { IdentityService } from '../src/modules/people/identity.service';
import { PROVIDERS } from '../src/modules/providers/providers.module';
import { as, buildWorld, fakeMobile, login, startApp, type TestApp, type World } from './harness';

let t: TestApp;
let w: World;
const tok: Record<string, string> = {};
let s5A: string, s5B: string, s6A: string, mathId: string;

const api = (role: keyof World['members'], branch?: string) => as(t, tok[role]!, w.members[role].membershipId, branch);
const guardian = (over: Record<string, unknown> = {}) => ({ name: 'Rakesh Sharma', relation: 'father', mobile: fakeMobile(), ...over });
const admit = (section: string, over: Record<string, unknown> = {}) =>
  api('principal').post('/api/v1/students').send({ firstName: 'Aarav', lastName: 'Sharma', sectionId: section, guardians: [guardian()], ...over });

beforeAll(async () => {
  t = await startApp();
  w = await buildWorld(t.owner);
  for (const [k, m] of Object.entries(w.members)) tok[k] = await login(t, m);
  await api('principal').post('/api/v1/academic-years').send({ name: '2026-27', startsOn: '2026-04-01', endsOn: '2027-03-31', isCurrent: true }).expect(201);
  await api('principal2').post('/api/v1/academic-years').send({ name: '2026-27', startsOn: '2026-04-01', endsOn: '2027-03-31', isCurrent: true }).expect(201);
  await api('principal').post('/api/v1/academics/classes/bulk').send({ classes: ['5', '6'], sections: ['A', 'B'] }).expect(201);
  await api('principal2').post('/api/v1/academics/classes/bulk').send({ classes: ['5'], sections: ['A'] }).expect(201);
  const classes = (await api('principal').get('/api/v1/academics/classes').expect(200)).body.classes;
  const c5 = classes.find((c: { name: string }) => c.name === '5');
  s5A = c5.sections.find((s: { name: string }) => s.name === 'A').id;
  s5B = c5.sections.find((s: { name: string }) => s.name === 'B').id;
  s6A = classes.find((c: { name: string }) => c.name === '6').sections[0].id;
  await api('principal').post('/api/v1/academics/subjects/defaults').expect(201);
  const subjects = (await api('principal').get('/api/v1/academics/subjects').expect(200)).body;
  mathId = subjects.find((s: { code: string }) => s.code === 'MATH').id;
  await api('principal').put(`/api/v1/academics/classes/${c5.id}/subjects`).send({ subjects: [{ subjectId: mathId }] }).expect(200);
  await api('principal').post('/api/v1/academics/assignments').send({ sectionId: s5A, membershipId: w.members.teacher.membershipId, isClassTeacher: true }).expect(201);
});
afterAll(async () => t.close());

describe('FR-ACA-01/02 academics', () => {
  it('lists classes with sections, class teacher and counts', async () => {
    const res = await api('principal').get('/api/v1/academics/classes').expect(200);
    const sec = res.body.classes[0].sections.find((s: { id: string }) => s.id === s5A);
    expect(sec.classTeacher.membershipId).toBe(w.members.teacher.membershipId);
  });

  it('keeps one class teacher per section', async () => {
    await api('principal').post('/api/v1/academics/assignments').send({ sectionId: s5A, membershipId: w.members.principal.membershipId, isClassTeacher: true }).expect(201);
    const rows = (await api('principal').get(`/api/v1/academics/sections/${s5A}/assignments`).expect(200)).body;
    expect(rows.filter((r: { isClassTeacher: boolean }) => r.isClassTeacher)).toHaveLength(1);
    await api('principal').post('/api/v1/academics/assignments').send({ sectionId: s5A, membershipId: w.members.teacher.membershipId, isClassTeacher: true }).expect(201);
  });

  it('rejects a subject teacher for a subject the class does not have', async () => {
    const subjects = (await api('principal').get('/api/v1/academics/subjects').expect(200)).body;
    const hindi = subjects.find((s: { code: string }) => s.code === 'HIN').id;
    await api('principal').post('/api/v1/academics/assignments').send({ sectionId: s5A, membershipId: w.members.teacher.membershipId, subjectId: hindi }).expect(400);
    await api('principal').post('/api/v1/academics/assignments').send({ sectionId: s5A, membershipId: w.members.teacher.membershipId, subjectId: mathId }).expect(201);
  });

  it('teachers cannot change academics', async () => {
    await api('teacher').post('/api/v1/academics/sections').send({ classId: s5A, name: 'C' }).expect(403);
  });
});

describe('FR-ADM-04 / FR-STU-01 admission', () => {
  it('generates admission numbers from the branch pattern, unique under concurrency', async () => {
    const results = await Promise.all(Array.from({ length: 8 }, () => admit(s5B)));
    const nos = results.map((r) => r.body.admissionNo);
    expect(results.every((r) => r.status === 201)).toBe(true);
    expect(new Set(nos).size).toBe(8);
    expect(nos[0]).toMatch(/^MAIN\/2026\/\d{4}$/);
  });

  it('assigns roll numbers in order and rejects duplicate admission numbers', async () => {
    const a = await admit(s6A, { admissionNo: 'X-1' }).expect(201);
    const b = await admit(s6A, { admissionNo: 'X-2' }).expect(201);
    expect(b.body.rollNo).toBe(a.body.rollNo + 1);
    const dup = await admit(s6A, { admissionNo: 'X-1' }).expect(409);
    expect(dup.body.error.code).toBe('DUPLICATE_ADMISSION_NO');
  });

  it('never stores a full Aadhaar number', async () => {
    await admit(s5A, { aadhaarLast4: '123456789012' }).expect(400);
    await admit(s5A, { aadhaarLast4: '9012' }).expect(201);
  });

  it('encrypts medical notes at rest', async () => {
    const res = await admit(s5A, { medicalNotes: 'Peanut allergy' }).expect(201);
    const raw = await t.owner.student.findUniqueOrThrow({ where: { id: res.body.id } });
    expect(raw.medicalNotesEnc).not.toContain('Peanut');
    const profile = await api('principal').get(`/api/v1/students/${res.body.id}`).expect(200);
    expect(profile.body.medicalNotes).toBe('Peanut allergy');
    expect(profile.body.completeness).toBeGreaterThan(0);
  });
});

describe('FR-STU-02 guardians and FR-AUTH-01 one account', () => {
  it('reuses the guardian and account for siblings and across branches', async () => {
    const mobile = fakeMobile();
    const a = await admit(s5A, { firstName: 'Riya', guardians: [guardian({ mobile, name: 'Meena Rao', relation: 'mother' })] }).expect(201);
    const b = await admit(s6A, { firstName: 'Kabir', guardians: [guardian({ mobile, name: 'Meena Rao', relation: 'mother' })] }).expect(201);
    const c = await api('principal2').post('/api/v1/students').send({ firstName: 'Ira', sectionId: (await t.owner.section.findFirstOrThrow({ where: { branchId: w.branch2 } })).id, guardians: [guardian({ mobile, name: 'Meena Rao', relation: 'mother' })] }).expect(201);
    const users = await t.owner.user.findMany({ where: { mobile } });
    expect(users).toHaveLength(1);
    const guardians = await t.owner.guardian.findMany({ where: { mobile } });
    expect(guardians).toHaveLength(1);
    const links = await t.owner.studentGuardian.count({ where: { guardianId: guardians[0]!.id } });
    expect(links).toBe(3);
    // ADR 0010: one organization-wide parent membership covers children in every branch.
    const memberships = await t.owner.membership.findMany({ where: { userId: users[0]!.id, organizationId: w.orgId } });
    expect(memberships).toHaveLength(1);
    expect(memberships[0]!.branchId).toBeNull();
    void [a, b, c];
  });

  it('links a staff member who is also a parent to the same account', async () => {
    await admit(s5A, { firstName: 'Tara', guardians: [guardian({ mobile: w.members.teacher.mobile, name: 'Test teacher' })] }).expect(201);
    expect(await t.owner.user.count({ where: { mobile: w.members.teacher.mobile } })).toBe(1);
  });

  it('keeps at least one guardian', async () => {
    const s = await admit(s5A).expect(201);
    const p = await api('principal').get(`/api/v1/students/${s.body.id}`).expect(200);
    await api('principal').delete(`/api/v1/students/${s.body.id}/guardians/${p.body.guardians[0].linkId}`).expect(400);
  });
});

describe('scope: who sees which students (PRD 6.3)', () => {
  let in5A: string, in5B: string, parentChild: string;
  beforeAll(async () => {
    in5A = (await admit(s5A, { firstName: 'Scoped' })).body.id;
    in5B = (await admit(s5B, { firstName: 'Hidden' })).body.id;
    parentChild = (await admit(s5B, { firstName: 'Own', guardians: [guardian({ mobile: w.members.parent.mobile, name: 'Test parent' })] })).body.id;
  });

  it('teacher (scope A) sees only assigned sections and masked phones', async () => {
    await api('teacher').get(`/api/v1/students/${in5A}`).expect(200);
    await api('teacher').get(`/api/v1/students/${in5B}`).expect(404);
    const list = await api('teacher').get('/api/v1/students?limit=200').expect(200);
    const ids = list.body.data.map((s: { id: string }) => s.id);
    expect(ids).toContain(in5A);
    expect(ids).not.toContain(in5B);
    const p = await api('teacher').get(`/api/v1/students/${in5A}`).expect(200);
    expect(p.body.guardians[0].mobile).toMatch(/^\*+\d{4}$/);
  });

  it('parent (scope S) sees only own children', async () => {
    await api('parent').get(`/api/v1/students/${parentChild}`).expect(200);
    await api('parent').get(`/api/v1/students/${in5A}`).expect(404);
    const list = await api('parent').get('/api/v1/students').expect(200);
    expect(list.body.data.map((s: { id: string }) => s.id)).toEqual([parentChild]);
  });

  it('principal of another branch gets 404', async () => {
    await api('principal2').get(`/api/v1/students/${in5A}`).expect(404);
  });

  it('accountant sees the branch but cannot edit students', async () => {
    await api('accountant').get(`/api/v1/students/${in5B}`).expect(200);
    await api('accountant').patch(`/api/v1/students/${in5B}`).send({ firstName: 'X' }).expect(403);
  });
});

describe('FR-STU-04 search', () => {
  it('finds by name, admission number, guardian mobile and roll number', async () => {
    const mobile = fakeMobile();
    const s = await admit(s6A, { firstName: 'Zubin', lastName: 'Irani', admissionNo: 'SRCH-77', guardians: [guardian({ mobile })] }).expect(201);
    for (const q of ['zubin', 'SRCH-77', mobile.slice(-10), 'Irani']) {
      const res = await api('principal').get(`/api/v1/search?q=${encodeURIComponent(q)}`).expect(200);
      expect(res.body.students.map((x: { id: string }) => x.id)).toContain(s.body.id);
    }
    const roll = await api('principal').get(`/api/v1/search?q=${s.body.rollNo}`).expect(200);
    expect(roll.body.students.length).toBeGreaterThan(0);
  });

  it('respects scope: the parent search finds nothing outside own children', async () => {
    const res = await api('parent').get('/api/v1/search?q=zubin').expect(200);
    expect(res.body.students).toEqual([]);
  });
});

describe('FR-STU-05 documents', () => {
  const png = Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d4944415478da63f8ffff3f0005fe02fea7d6a4a10000000049454e44ae426082', 'hex');
  it('stores privately and serves through an expiring signed URL', async () => {
    const s = await admit(s5A).expect(201);
    const up = await api('principal').post(`/api/v1/students/${s.body.id}/documents?type=photo`).attach('file', png, 'photo.png').expect(201);
    expect(up.body.mime).toBe('image/png');
    const { body } = await api('principal').get(`/api/v1/students/${s.body.id}/documents/${up.body.id}/url`).expect(200);
    const url = new URL(body.url);
    expect(body.expiresIn).toBe(600);
    await t.http().get(url.pathname + url.search).expect(200).expect('content-type', /image\/png/);
    await t.http().get(url.pathname + url.search.replace(/sig=[^&]+/, 'sig=forged')).expect(404);
  });

  it('rejects files that are not PDF/JPG/PNG by content, and files over 10 MB', async () => {
    const s = await admit(s5A).expect(201);
    await api('principal').post(`/api/v1/students/${s.body.id}/documents?type=other`).attach('file', Buffer.from('MZ fake exe'), 'x.pdf').expect(400);
    const big = Buffer.concat([Buffer.from('%PDF-1.7\n'), Buffer.alloc(10 * 1024 * 1024 + 10)]);
    await api('principal').post(`/api/v1/students/${s.body.id}/documents?type=other`).attach('file', big, 'big.pdf').expect((r) => expect([400, 413]).toContain(r.status));
  });

  it('PRD-10.3-7 scans uploads: a virus is refused, a clean file is recorded clean, and uploads stop when the scanner is down', async () => {
    const s = await admit(s5A).expect(201);
    const infected = await api('principal').post(`/api/v1/students/${s.body.id}/documents?type=other`).attach('file', Buffer.from(`%PDF-1.4\n${EICAR}\n`), 'x.pdf').expect(400);
    expect(infected.body.error.details.fields[0]).toMatchObject({ path: 'file', message: 'errors.fileInfected' });
    const ok = await api('principal').post(`/api/v1/students/${s.body.id}/documents?type=other`).attach('file', png, 'ok.png').expect(201);
    expect((await t.owner.file.findUniqueOrThrow({ where: { id: ok.body.fileId } })).scanStatus).toBe('clean');
    const providers = t.app.get<Providers>(PROVIDERS);
    const real = providers.scanner;
    providers.scanner = { key: 'clamd', scan: () => Promise.reject(new Error('down')) };
    try {
      await api('principal').post(`/api/v1/students/${s.body.id}/documents?type=other`).attach('file', png, 'ok.png').expect(503);
    } finally {
      providers.scanner = real;
    }
  });
});

describe('FR-STU-06 leaving and FR-TEN-07 field config', () => {
  it('marks a student as left: hidden from the active list, history kept', async () => {
    const s = await admit(s6A, { firstName: 'Leaver' }).expect(201);
    await api('principal').post(`/api/v1/students/${s.body.id}/leave`).send({ leftOn: '2026-12-01', reason: 'Family relocated' }).expect(200);
    const active = await api('principal').get(`/api/v1/students?sectionId=${s6A}&limit=200`).expect(200);
    expect(active.body.data.map((x: { id: string }) => x.id)).not.toContain(s.body.id);
    const profile = await api('principal').get(`/api/v1/students/${s.body.id}`).expect(200);
    expect(profile.body.status).toBe('left');
    expect(profile.body.enrolments[0].status).toBe('left');
  });

  it('enforces branch-required fields and drops hidden ones', async () => {
    await api('principal').put('/api/v1/settings/fields').send({ form: 'student', field: 'apaarId', mode: 'required' }).expect(200);
    const res = await admit(s5A).expect(400);
    expect(res.body.error.details.fields[0].path).toBe('apaarId');
    await admit(s5A, { apaarId: '123456789012' }).expect(201);
    await api('principal').put('/api/v1/settings/fields').send({ form: 'student', field: 'apaarId', mode: 'optional' }).expect(200);
    await api('principal').put('/api/v1/settings/fields').send({ form: 'student', field: 'religion', mode: 'hidden' }).expect(200);
    const s = await admit(s5A, { religion: 'Hindu' }).expect(201);
    expect((await t.owner.student.findUniqueOrThrow({ where: { id: s.body.id } })).religion).toBeNull();
    await api('principal').put('/api/v1/settings/fields').send({ form: 'student', field: 'religion', mode: 'optional' }).expect(200);
  });
});

describe('FR-STF-01 staff and FR-AUTH-07 invitations', () => {
  it('creates staff with an invitation the person can accept', async () => {
    const mobile = fakeMobile();
    const res = await api('principal').post('/api/v1/staff').send({ name: 'Kavita Joshi', mobile, designation: 'PRT', role: 'teacher' }).expect(201);
    expect(res.body.employeeCode).toMatch(/^EMP-\d{4}$/);
    const token = t.app.get(IdentityService).devInvites.get(mobile)!;
    const info = await t.http().get(`/api/v1/invitations/${token}`).expect(200);
    expect(info.body).toMatchObject({ name: 'Kavita Joshi', role: 'teacher', status: 'pending' });
    await t.http().post(`/api/v1/invitations/${token}/accept`).send({ password: 'password123' }).expect(400);
    const accepted = await t.http().post(`/api/v1/invitations/${token}/accept`).send({ password: 'Strong-Pass-2026' }).expect(200);
    expect(accepted.body.memberships[0].role).toBe('teacher');
    await t.http().post(`/api/v1/invitations/${token}/accept`).send({ password: 'Strong-Pass-2026' }).expect(404);
  });

  it('encrypts bank details; only payroll.manage sees the full number', async () => {
    const res = await api('principal').post('/api/v1/staff').send({ name: 'Mohan Lal', mobile: fakeMobile(), type: 'non_teaching', role: 'staff', sendInvite: false }).expect(201);
    await api('principal').put(`/api/v1/staff/${res.body.id}/bank`).send({ accountName: 'Mohan Lal', accountNumber: '123456789012', ifsc: 'SBIN0001234' }).expect(200);
    const raw = await t.owner.staff.findUniqueOrThrow({ where: { id: res.body.id } });
    expect(raw.bankDetailsEnc).not.toContain('123456789012');
    const asPrincipal = await api('principal').get(`/api/v1/staff/${res.body.id}`).expect(200);
    expect(asPrincipal.body.bank).toMatchObject({ accountNumber: '••••9012', masked: true });
    const asAccountant = await api('accountant').get(`/api/v1/staff/${res.body.id}`).expect(200);
    expect(asAccountant.body.bank).toMatchObject({ accountNumber: '123456789012', masked: false });
    const audit = await t.owner.auditLog.findFirstOrThrow({ where: { entityId: res.body.id, action: 'staff.bank_details' } });
    expect(JSON.stringify(audit.after)).not.toContain('123456789012');
  });

  it('teachers cannot see the staff directory', async () => {
    await api('teacher').get('/api/v1/staff').expect(403);
  });
});

async function studentSheet(rows: Array<Record<string, string>>): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('Students');
  const headers = ['Admission No', 'First Name', 'Last Name', 'Date of Birth', 'Gender', 'Class', 'Section', 'Aadhaar Last 4', 'Father Name', 'Father Mobile', 'Mother Name', 'Mother Mobile', 'Primary Contact'];
  ws.addRow(headers);
  for (const r of rows) ws.addRow(headers.map((h) => r[h] ?? ''));
  return Buffer.from(await wb.xlsx.writeBuffer());
}

describe('FR-ONB-03 Excel import', () => {
  it('downloads a template', async () => {
    const res = await api('principal').get('/api/v1/imports/templates/students').buffer(true).parse((r, cb) => {
      const chunks: Buffer[] = [];
      r.on('data', (c: Buffer) => chunks.push(c));
      r.on('end', () => cb(null, Buffer.concat(chunks)));
    }).expect(200);
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(res.body as ArrayBuffer);
    expect(wb.worksheets.map((s) => s.name)).toEqual(['Students', 'Instructions']);
  });

  it('validates per row and cell, imports valid rows only, and can be undone', async () => {
    const m = () => fakeMobile().slice(3);
    const file = await studentSheet([
      { 'Admission No': 'IMP-1', 'First Name': 'Anaya', 'Last Name': 'Kapoor', 'Date of Birth': '05-03-2016', Gender: 'F', Class: 'Class V', Section: 'A', 'Father Name': 'Raj Kapoor', 'Father Mobile': m(), 'Primary Contact': 'Father' },
      { 'Admission No': 'IMP-2', 'First Name': 'Vihaan', Class: '6', Section: 'A', 'Mother Name': 'Sita Rao', 'Mother Mobile': m() },
      { 'Admission No': 'IMP-1', 'First Name': 'Dup', Class: '5', Section: 'A', 'Father Name': 'X Y', 'Father Mobile': m() },
      { 'Admission No': 'IMP-3', 'First Name': 'Bad', Class: '9', Section: 'Z', 'Father Name': 'X Y', 'Father Mobile': '12345' },
      { 'Admission No': 'IMP-4', 'First Name': 'Aadhaar', Class: '5', Section: 'B', 'Aadhaar Last 4': '123412341234', 'Father Name': 'X Y', 'Father Mobile': m() },
      { 'Admission No': 'IMP-5', 'First Name': 'NoDob', 'Date of Birth': '31-02-2016', Class: '5', Section: 'B', 'Father Name': 'X Y', 'Father Mobile': m() },
    ]);
    const v = await api('principal').post('/api/v1/imports?kind=students').attach('file', file, 'students.xlsx').expect(201);
    expect(v.body).toMatchObject({ totalRows: 6, validRows: 2, status: 'validated' });
    const codes = v.body.errors.map((e: { row: number; column: string; code: string }) => `${e.row}:${e.column}:${e.code}`);
    expect(codes).toEqual(expect.arrayContaining(['4:Admission No:duplicate', '5:Class:unknownClass', '5:Father Mobile:invalidMobile', '6:Aadhaar Last 4:invalid', '7:Date of Birth:invalidDate']));

    const c = await api('principal').post(`/api/v1/imports/${v.body.id}/confirm`).expect(200);
    expect(c.body).toMatchObject({ status: 'imported', importedRows: 2, canUndo: true });
    expect(await t.owner.student.count({ where: { branchId: w.branch1, admissionNo: { in: ['IMP-1', 'IMP-2'] } } })).toBe(2);
    await api('principal').post(`/api/v1/imports/${v.body.id}/confirm`).expect(409);

    const u = await api('principal').post(`/api/v1/imports/${v.body.id}/undo`).expect(200);
    expect(u.body.status).toBe('undone');
    expect(await t.owner.student.count({ where: { branchId: w.branch1, admissionNo: { in: ['IMP-1', 'IMP-2'] } } })).toBe(0);
  });

  it('refuses undo after 24 hours', async () => {
    const file = await studentSheet([{ 'Admission No': 'OLD-1', 'First Name': 'Old', Class: '5', Section: 'A', 'Father Name': 'X Y', 'Father Mobile': fakeMobile().slice(3) }]);
    const v = await api('principal').post('/api/v1/imports?kind=students').attach('file', file, 'old.xlsx').expect(201);
    await api('principal').post(`/api/v1/imports/${v.body.id}/confirm`).expect(200);
    await t.owner.import.update({ where: { id: v.body.id }, data: { importedAt: new Date(Date.now() - 25 * 3600_000) } });
    await api('principal').post(`/api/v1/imports/${v.body.id}/undo`).expect(409);
  });

  it('reports missing required columns', async () => {
    const wb = new ExcelJS.Workbook();
    wb.addWorksheet('S').addRow(['Name only']);
    const v = await api('principal').post('/api/v1/imports?kind=students').attach('file', Buffer.from(await wb.xlsx.writeBuffer()), 'bad.xlsx').expect(201);
    expect(v.body.errors.map((e: { code: string }) => e.code)).toContain('missingColumn');
  });

  it('imports staff from CSV', async () => {
    const csv = `Name,Mobile,Role,Type,Joining Date\nGeeta Nair,${fakeMobile().slice(3)},teacher,Teaching,01-04-2024\nRam Prasad,${fakeMobile().slice(3)},staff,Non-teaching,\n`;
    const v = await api('principal').post('/api/v1/imports?kind=staff').attach('file', Buffer.from(csv), 'staff.csv').expect(201);
    expect(v.body.validRows).toBe(2);
    await api('principal').post(`/api/v1/imports/${v.body.id}/confirm`).expect(200);
    const list = await api('principal').get('/api/v1/staff?q=Geeta').expect(200);
    expect(list.body[0]).toMatchObject({ name: 'Geeta Nair', role: 'teacher' });
  });
});
