import ExcelJS from 'exceljs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { as, buildSchool, buildWorld, login, startApp, type School, type TestApp, type World } from './harness';

let t: TestApp;
let w: World;
let s: School;
const tok: Record<string, string> = {};
const api = (role: keyof World['members'], branch?: string) => as(t, tok[role]!, w.members[role].membershipId, branch);

beforeAll(async () => {
  t = await startApp();
  w = await buildWorld(t.owner);
  for (const [k, m] of Object.entries(w.members)) tok[k] = await login(t, m);
  s = await buildSchool(t, w, tok.principal!, 2);
}, 60_000);
afterAll(async () => t.close());

describe('FR-RPT-02 UDISE+ export', () => {
  it('reports which mandatory fields are missing', async () => {
    const cov = (await api('principal').get('/api/v1/students/udise').expect(200)).body;
    expect(cov.students).toBe(3);
    expect(cov.complete).toBe(0);
    const fields = cov.byField.map((f: { field: string }) => f.field);
    expect(fields).toEqual(expect.arrayContaining(['Date of Birth (DD/MM/YYYY)', 'Mother Tongue', 'CWSN', 'Pincode']));
    await api('teacher').get('/api/v1/students/udise').expect(403);
  });

  it('fills government fields per student; a complete student drops off the list', async () => {
    const id = s.students[0]!.id;
    // Profile data the school already keeps, plus a mother on file.
    await api('principal').patch(`/api/v1/students/${id}`).send({ dob: '2016-06-10', gender: 'female', category: 'OBC', religion: 'Hindu', address: { line1: '4 Civil Lines', city: 'Kanpur', state: 'Uttar Pradesh', pincode: '208001' } }).expect(200);
    await api('principal').post(`/api/v1/students/${id}/guardians`).send({ name: 'Meena Devi', relation: 'mother', mobile: '9876500099' }).expect(201);
    await api('principal').put(`/api/v1/students/${id}/udise`).send({ motherTongue: 'Hindi', bpl: false, ews: false, cwsn: false }).expect(200);
    const cov = (await api('principal').get('/api/v1/students/udise').expect(200)).body;
    const row = cov.incomplete.find((r: { id: string }) => r.id === id);
    expect(row).toBeUndefined();
    expect(cov.complete).toBe(1);
    expect(await t.owner.auditLog.count({ where: { organizationId: w.orgId, action: 'student.udise' } })).toBe(1);
    await api('principal').put(`/api/v1/students/${id}/udise`).send({ heightCm: 999 }).expect(400);
  });

  it('downloads the SDMS-style sheet with a missing-fields column, audited', async () => {
    const res = await api('principal').get('/api/v1/students/udise/xlsx').buffer(true).parse((r, cb) => { const chunks: Buffer[] = []; r.on('data', (c: Buffer) => chunks.push(c)); r.on('end', () => cb(null, Buffer.concat(chunks))); }).expect(200);
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(res.body as ArrayBuffer);
    const ws = wb.getWorksheet('UDISE+ students')!;
    expect(ws.getRow(1).getCell(1).value).toBe('Student Name *');
    expect(ws.rowCount).toBe(4);
    expect(String(ws.getRow(1).getCell(ws.getRow(1).cellCount).value)).toBe('Missing (mandatory)');
    expect(await t.owner.auditLog.count({ where: { organizationId: w.orgId, action: 'export.udise' } })).toBe(1);
  });
});
