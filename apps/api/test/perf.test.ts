import { randomUUID } from 'node:crypto';
import ExcelJS from 'exceljs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { as, buildWorld, login, startApp, type TestApp, type World } from './harness';

/** M2 exit criteria: Excel import speed (FR-ONB-03) and search latency (FR-STU-04). */
let t: TestApp;
let w: World;
let api: ReturnType<typeof as>;
const FIRST = ['Aarav', 'Vivaan', 'Aditya', 'Ananya', 'Diya', 'Ishaan', 'Kavya', 'Riya', 'Arjun', 'Saanvi', 'Reyansh', 'Myra', 'Krishna', 'Anika', 'Atharv', 'Pari'];
const LAST = ['Sharma', 'Verma', 'Gupta', 'Singh', 'Kumar', 'Agarwal', 'Patel', 'Reddy', 'Nair', 'Iyer', 'Joshi', 'Mehta', 'Chauhan', 'Yadav'];
const CLASSES = ['Nursery', 'LKG', 'UKG', '1', '2', '3', '4', '5', '6', '7', '8', '9', '10', '11', '12'];

beforeAll(async () => {
  t = await startApp();
  w = await buildWorld(t.owner);
  const token = await login(t, w.members.principal);
  api = as(t, token, w.members.principal.membershipId);
  await api.post('/api/v1/academic-years').send({ name: '2026-27', startsOn: '2026-04-01', endsOn: '2027-03-31', isCurrent: true }).expect(201);
  await api.post('/api/v1/academics/classes/bulk').send({ classes: CLASSES, sections: ['A', 'B', 'C', 'D'] }).expect(201);
}, 60_000);
afterAll(async () => t.close());

describe('M2 exit criteria', () => {
  it('imports 2,000 students with guardians from Excel in under 60 seconds (FR-ONB-03)', async () => {
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet('Students');
    ws.addRow(['Admission No', 'First Name', 'Last Name', 'Date of Birth', 'Gender', 'Class', 'Section', 'Father Name', 'Father Mobile', 'Mother Name', 'Mother Mobile', 'Primary Contact']);
    const base = 6100000000 + Math.floor(Math.random() * 800000) * 10;
    for (let i = 0; i < 2000; i++) {
      const last = LAST[i % LAST.length]!;
      ws.addRow([`PERF-${i + 1}`, FIRST[i % FIRST.length], last, `${String((i % 28) + 1).padStart(2, '0')}-0${(i % 9) + 1}-2015`, i % 2 ? 'M' : 'F', CLASSES[i % 15], 'ABCD'[i % 4], `Father ${last}`, String(base + i * 2), `Mother ${last}`, String(base + i * 2 + 1), 'Father']);
    }
    const file = Buffer.from(await wb.xlsx.writeBuffer());
    const started = Date.now();
    const v = await api.post('/api/v1/imports?kind=students').attach('file', file, 'school.xlsx').expect(201);
    expect(v.body.validRows).toBe(2000);
    const c = await api.post(`/api/v1/imports/${v.body.id}/confirm`).expect(200);
    const seconds = (Date.now() - started) / 1000;
    expect(c.body.importedRows).toBe(2000);
    console.info(`[perf] 2,000-student import: ${seconds.toFixed(1)} s`);
    expect(seconds).toBeLessThan(60);
  }, 120_000);

  it('searches 5,000 students in under 300 ms (FR-STU-04)', async () => {
    const year = await t.owner.academicYear.findFirstOrThrow({ where: { branchId: w.branch1, isCurrent: true } });
    const sections = await t.owner.section.findMany({ where: { academicYearId: year.id } });
    const extra = Array.from({ length: 3000 }, (_, i) => {
      const id = randomUUID();
      const first = FIRST[(i * 7) % FIRST.length]!;
      const last = LAST[(i * 3) % LAST.length]!;
      return { id, first, last, admissionNo: `BULK-${i}`, sectionId: sections[i % sections.length]!.id };
    });
    await t.owner.student.createMany({
      data: extra.map((s) => ({ id: s.id, organizationId: w.orgId, branchId: w.branch1, admissionNo: s.admissionNo, firstName: s.first, lastName: s.last, searchText: `${s.first} ${s.last} ${s.admissionNo}`.toLowerCase() })),
    });
    await t.owner.enrolment.createMany({
      data: extra.map((s, i) => ({ organizationId: w.orgId, branchId: w.branch1, studentId: s.id, academicYearId: year.id, sectionId: s.sectionId, rollNo: 100 + i })),
    });
    expect(await t.owner.student.count({ where: { branchId: w.branch1 } })).toBeGreaterThanOrEqual(5000);
    await api.get('/api/v1/search?q=warmup').expect(200);
    const timings: number[] = [];
    for (const q of ['kavya', 'PERF-1999', 'reddy', 'bulk-2999', 'ish']) {
      const started = performance.now();
      const res = await api.get(`/api/v1/search?q=${encodeURIComponent(q)}`).expect(200);
      timings.push(performance.now() - started);
      expect(res.body.students.length).toBeGreaterThan(0);
    }
    const worst = Math.max(...timings);
    console.info(`[perf] search over 5,000 students: worst ${worst.toFixed(0)} ms`);
    expect(worst).toBeLessThan(300);
  }, 120_000);
});
