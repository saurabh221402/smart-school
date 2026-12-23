import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { IamService } from '../src/common/auth/iam.service';
import { as, buildWorld, fakeMobile, isoDay, login, startApp, type TestApp, type World } from './harness';

let t: TestApp;
let w: World;
const tok: Record<string, string> = {};
const api = (role: keyof World['members'], branch?: string) => as(t, tok[role]!, w.members[role].membershipId, branch);
const month = isoDay().slice(0, 7);
const days = new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0)).getUTCDate();
let teacherStaff: string;
let otherStaff: string;
let structureId: string;
let runId: string;
let teacherSlip: string;

beforeAll(async () => {
  t = await startApp();
  w = await buildWorld(t.owner);
  for (const [k, m] of Object.entries(w.members)) tok[k] = await login(t, m);
  const teacherUser = await t.owner.user.findUniqueOrThrow({ where: { id: w.members.teacher.userId } });
  teacherStaff = (await t.owner.staff.create({ data: { organizationId: w.orgId, branchId: w.branch1, userId: teacherUser.id, membershipId: w.members.teacher.membershipId, employeeCode: 'T-001', name: 'Neha Gupta', mobile: teacherUser.mobile ?? fakeMobile() } })).id;
  otherStaff = (await api('principal').post('/api/v1/staff').send({ name: 'Ravi Shukla', mobile: fakeMobile(), designation: 'Clerk', role: 'staff', sendInvite: false }).expect(201)).body.id;
  await api('principal').put(`/api/v1/staff/${teacherStaff}/bank`).send({ accountName: 'Neha Gupta', accountNumber: '123456789012', ifsc: 'HDFC0001234', bankName: 'HDFC Bank' }).expect(200);
  // Two absent days and a half day this month: 2.5 days without pay.
  const d = (day: number) => new Date(`${month}-${String(day).padStart(2, '0')}T00:00:00Z`);
  await t.owner.staffAttendance.createMany({
    data: [
      { organizationId: w.orgId, branchId: w.branch1, staffId: teacherStaff, date: d(1), status: 'absent', source: 'admin', markedBy: w.members.principal.userId },
      { organizationId: w.orgId, branchId: w.branch1, staffId: teacherStaff, date: d(2), status: 'absent', source: 'admin', markedBy: w.members.principal.userId },
      { organizationId: w.orgId, branchId: w.branch1, staffId: teacherStaff, date: d(3), status: 'half_day', source: 'admin', markedBy: w.members.principal.userId },
      { organizationId: w.orgId, branchId: w.branch1, staffId: otherStaff, date: d(1), status: 'present', source: 'self', markedBy: w.members.principal.userId },
    ],
  });
}, 60_000);
afterAll(async () => t.close());

describe('FR-PAY-01 salary structures', () => {
  it('is an add-on, then configures components per branch', async () => {
    await api('accountant').get('/api/v1/payroll/structures').expect(402);
    for (const branchId of [w.branch1, w.branch2]) await t.owner.branchModule.create({ data: { organizationId: w.orgId, branchId, moduleKey: 'payroll', enabled: true, source: 'addon' } });
    t.app.get(IamService).invalidate();
    const s = (await api('accountant').get('/api/v1/payroll/structures').expect(200)).body;
    expect(s.structures).toEqual([]);
    const reserved = await api('accountant').post('/api/v1/payroll/structures').send({ name: 'Bad', components: [{ code: 'BASIC', name: 'Basic', kind: 'earning', calc: 'fixed', value: 1 }] }).expect(400);
    expect(reserved.body.error.code).toBe('VALIDATION_FAILED');
    structureId = (await api('accountant').post('/api/v1/payroll/structures').send({ name: 'Teaching staff', components: s.defaults }).expect(201)).body.id;
    await api('principal').get('/api/v1/payroll/structures').expect(403); // principals do not run payroll by default
  });

  it('sets salaries with per-person amounts', async () => {
    await api('accountant').put(`/api/v1/payroll/staff/${teacherStaff}`).send({ structureId, monthlyBasic: 20000_00, overrides: { TDS: 500_00 } }).expect(200);
    await api('accountant').put(`/api/v1/payroll/staff/${otherStaff}`).send({ structureId, monthlyBasic: 10000_00 }).expect(200);
    const staff = (await api('accountant').get('/api/v1/payroll/staff').expect(200)).body;
    expect(staff.find((s: { staffId: string }) => s.staffId === teacherStaff)).toMatchObject({ bankLast4: '9012', salary: { monthlyBasic: 2000000, overrides: { TDS: 50000 } } });
  });
});

describe('FR-PAY-02 monthly run', () => {
  it('computes from attendance, allows review edits and keeps them on recompute', async () => {
    const next = new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 1)).toISOString().slice(0, 7);
    await api('accountant').post('/api/v1/payroll/runs').send({ month: next }).expect(400);
    const r = await api('accountant').post('/api/v1/payroll/runs').send({ month }).expect(201);
    runId = r.body.id;
    expect(r.body.staff).toBe(2);
    await api('accountant').post('/api/v1/payroll/runs').send({ month }).expect(409);
    const run = (await api('accountant').get(`/api/v1/payroll/runs/${runId}`).expect(200)).body;
    const slip = run.payslips.find((s: { staffId: string }) => s.staffId === teacherStaff);
    teacherSlip = slip.id;
    expect(slip).toMatchObject({ lopDays: 2.5, lopAuto: 2.5, hasBank: true });
    const gross = 31600_00;
    expect(slip.gross).toBe(gross);
    expect(slip.deductions).toBe(Math.round((gross * 2.5) / days) + 1800_00 + 200_00 + 500_00);
    const edited = await api('accountant').patch(`/api/v1/payroll/runs/${runId}/payslips/${teacherSlip}`).send({ lopDays: 2, note: 'One absence was a school visit' }).expect(200);
    expect(edited.body.net).toBe(gross - Math.round((gross * 2) / days) - 2500_00);
    await api('accountant').post(`/api/v1/payroll/runs/${runId}/recompute`).expect(200);
    const again = (await api('accountant').get(`/api/v1/payroll/runs/${runId}`).expect(200)).body;
    expect(again.payslips.find((s: { staffId: string }) => s.staffId === teacherStaff)).toMatchObject({ lopDays: 2, note: 'One absence was a school visit' });
    expect(again.net).toBe(again.payslips.reduce((t: number, s: { net: number }) => t + s.net, 0));
    // Another branch's manager cannot see it.
    await api('owner', w.branch2).get(`/api/v1/payroll/runs/${runId}`).expect(404);
  });

  it('staff cannot see a draft payslip; the bank file needs a lock', async () => {
    teacherSlip = (await api('accountant').get(`/api/v1/payroll/runs/${runId}`).expect(200)).body.payslips.find((s: { staffId: string }) => s.staffId === teacherStaff).id;
    await api('teacher').get(`/api/v1/payroll/payslips/${teacherSlip}`).expect(404);
    expect((await api('teacher').get('/api/v1/payroll/payslips/mine').expect(200)).body).toEqual([]);
    await api('accountant').get(`/api/v1/payroll/runs/${runId}/bank-file`).expect(409);
  });

  it('locks: numbered payslips, staff told, nothing changes afterwards; corrections go to a later month', async () => {
    await api('accountant').post(`/api/v1/payroll/runs/${runId}/lock`).expect(200);
    await api('accountant').patch(`/api/v1/payroll/runs/${runId}/payslips/${teacherSlip}`).send({ lopDays: 0 }).expect(409);
    await api('accountant').post(`/api/v1/payroll/runs/${runId}/recompute`).expect(409);
    await api('accountant').delete(`/api/v1/payroll/runs/${runId}`).expect(409);
    await api('accountant').post(`/api/v1/payroll/runs/${runId}/lock`).expect(409);
    await api('accountant').post('/api/v1/payroll/adjustments').send({ staffId: teacherStaff, month, amount: 1000_00, reason: 'Missed allowance' }).expect(409);
    const next = new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 1)).toISOString().slice(0, 7);
    await api('accountant').post('/api/v1/payroll/adjustments').send({ staffId: teacherStaff, month: next, amount: 1000_00, reason: 'Missed allowance' }).expect(201);
    expect(await t.owner.message.count({ where: { organizationId: w.orgId, templateKey: 'payslip_ready', channel: 'in_app' } })).toBe(2);
    const run = (await api('accountant').get(`/api/v1/payroll/runs/${runId}`).expect(200)).body;
    expect(run.status).toBe('locked');
    expect(run.payslips.map((s: { number: string }) => s.number).sort()).toEqual([`PS/MAIN/${month}/0001`, `PS/MAIN/${month}/0002`]);
  });

  it('writes the bank transfer file and lists people without bank details', async () => {
    const res = await api('accountant').get(`/api/v1/payroll/runs/${runId}/bank-file`).expect(200);
    expect(res.headers['content-type']).toContain('text/csv');
    const lines = res.text.trim().split('\r\n');
    expect(lines[0]).toBe('Beneficiary Name,Account Number,IFSC,Amount,Narration');
    expect(lines).toHaveLength(2);
    expect(lines[1]).toMatch(/^Neha Gupta,123456789012,HDFC0001234,\d+\.\d{2},Salary /);
    expect((await api('accountant').get(`/api/v1/payroll/runs/${runId}/bank-file/missing`).expect(200)).body.missing).toEqual(['Ravi Shukla']);
    expect(await t.owner.auditLog.count({ where: { organizationId: w.orgId, action: 'payroll.bank_file.export' } })).toBeGreaterThanOrEqual(1);
  });
});

describe('FR-PAY-03 payslips', () => {
  it('staff see only their own; other roles get 404', async () => {
    const mine = (await api('teacher').get('/api/v1/payroll/payslips/mine').expect(200)).body;
    expect(mine).toHaveLength(1);
    expect(mine[0]).toMatchObject({ id: teacherSlip, month });
    const slip = (await api('teacher').get(`/api/v1/payroll/payslips/${teacherSlip}`).expect(200)).body;
    expect(slip).toMatchObject({ staff: { name: 'Neha Gupta', employeeCode: 'T-001', bankLast4: '9012' }, lopDays: 2, daysInMonth: days });
    expect(slip.lines.map((l: { code: string }) => l.code)).toEqual(expect.arrayContaining(['BASIC', 'HRA', 'LWP', 'PF', 'PT', 'TDS']));
    const other = (await api('accountant').get(`/api/v1/payroll/runs/${runId}`).expect(200)).body.payslips.find((s: { staffId: string }) => s.staffId === otherStaff).id;
    await api('teacher').get(`/api/v1/payroll/payslips/${other}`).expect(404);
    await api('principal').get(`/api/v1/payroll/payslips/${teacherSlip}`).expect(404);
    await api('parent').get(`/api/v1/payroll/payslips/${teacherSlip}`).expect(403);
    await api('accountant').get(`/api/v1/payroll/payslips/${teacherSlip}`).expect(200);
  });
});
