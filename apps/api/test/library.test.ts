import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { IamService } from '../src/common/auth/iam.service';
import { as, buildSchool, buildWorld, fakeMobile, isoDay, login, startApp, type School, type TestApp, type World } from './harness';

let t: TestApp;
let w: World;
let s: School;
const tok: Record<string, string> = {};
const api = (role: keyof World['members'], branch?: string) => as(t, tok[role]!, w.members[role].membershipId, branch);
let admissionNo: string;
let bookId: string;

beforeAll(async () => {
  t = await startApp();
  w = await buildWorld(t.owner);
  for (const [k, m] of Object.entries(w.members)) tok[k] = await login(t, m);
  s = await buildSchool(t, w, tok.principal!, 2, w.members.parent.mobile);
  admissionNo = (await t.owner.student.findUniqueOrThrow({ where: { id: s.students[0]!.id } })).admissionNo;
  await api('accountant').post('/api/v1/fees/heads/defaults').expect(201);
  await api('principal').post('/api/v1/staff').send({ name: 'Sunil Librarian', mobile: fakeMobile(), designation: 'Librarian', role: 'staff', sendInvite: false }).expect(201);
}, 60_000);
afterAll(async () => t.close());

describe('FR-LIB-01 catalogue', () => {
  it('is an add-on; ISBN lookup fills the form; copies get accession numbers', async () => {
    await api('principal').get('/api/v1/library/summary').expect(402);
    for (const branchId of [w.branch1, w.branch2]) await t.owner.branchModule.create({ data: { organizationId: w.orgId, branchId, moduleKey: 'library', enabled: true, source: 'addon' } });
    t.app.get(IamService).invalidate();
    const found = (await api('principal').get('/api/v1/library/isbn/978-81-7450-497-5').expect(200)).body;
    expect(found).toMatchObject({ isbn: '9788174504975', found: true, title: 'Wings of Fire', authors: ['A. P. J. Abdul Kalam', 'Arun Tiwari'] });
    await api('principal').get('/api/v1/library/isbn/9788174504976').expect(400);
    const created = await api('principal').post('/api/v1/library/books').send({ title: found.title, authors: found.authors, isbn: found.isbn, publisher: found.publisher, rack: 'B-2', copies: ['lib-0001', 'LIB-0002'] }).expect(201);
    bookId = created.body.id;
    expect(created.body.copies).toBe(2);
    await api('principal').post('/api/v1/library/books').send({ title: 'Dup', isbn: '9788174504975' }).expect(409);
    const taken = await api('principal').post(`/api/v1/library/books/${bookId}/copies`).send({ copies: ['LIB-0002', 'LIB-0003'] }).expect(409);
    expect(taken.body.error.details.accessionNos).toEqual(['LIB-0002']);
    await api('principal').post(`/api/v1/library/books/${bookId}/copies`).send({ copies: ['LIB-0003'] }).expect(201);
    const list = (await api('principal').get('/api/v1/library/books?q=wings').expect(200)).body;
    expect(list[0]).toMatchObject({ title: 'Wings of Fire', available: 3 });
    expect((await api('principal').get('/api/v1/library/books?q=LIB-0003').expect(200)).body).toHaveLength(1);
    await api('teacher').post('/api/v1/library/books').send({ title: 'X' }).expect(403);
  });
});

describe('FR-LIB-01 desk', () => {
  it('issues from two scans quickly and enforces availability and limits', async () => {
    const card = (await api('principal').get(`/api/v1/library/borrower?code=${encodeURIComponent(admissionNo.toLowerCase())}`).expect(200)).body;
    expect(card).toMatchObject({ kind: 'student', code: admissionNo, loans: [], limit: 2 });
    const started = Date.now();
    const issued = await api('principal').post('/api/v1/library/issue').send({ borrower: admissionNo, accessionNo: 'lib-0001' }).expect(201);
    expect(Date.now() - started).toBeLessThan(2000);
    expect(issued.body).toMatchObject({ title: 'Wings of Fire', accessionNo: 'LIB-0001', dueOn: isoDay(14), borrower: { kind: 'student', code: admissionNo } });
    const again = await api('principal').post('/api/v1/library/issue').send({ borrower: admissionNo, accessionNo: 'LIB-0001' }).expect(409);
    expect(again.body.error.details.reason).toBe('not_available');
    await api('principal').post('/api/v1/library/issue').send({ borrower: admissionNo, accessionNo: 'LIB-0002' }).expect(201);
    const limit = await api('principal').post('/api/v1/library/issue').send({ borrower: admissionNo, accessionNo: 'LIB-0003' }).expect(409);
    expect(limit.body.error.details).toMatchObject({ reason: 'limit_reached', limit: 2 });
    await api('principal').post('/api/v1/library/issue').send({ borrower: 'NOPE-1', accessionNo: 'LIB-0003' }).expect(404);
    await api('principal2', w.branch2).post('/api/v1/library/issue').send({ borrower: admissionNo, accessionNo: 'LIB-0003' }).expect(404);
    expect((await api('principal').get('/api/v1/library/summary').expect(200)).body).toEqual({ titles: 1, copies: 3, issued: 2, overdue: 0 });
  });

  it('a late return becomes a fee invoice; families see the history', async () => {
    const first = await t.owner.bookCopy.findFirstOrThrow({ where: { organizationId: w.orgId, accessionNo: 'LIB-0001' } });
    const loan = await t.owner.bookLoan.findFirstOrThrow({ where: { copyId: first.id, returnedOn: null } });
    await t.owner.bookLoan.update({ where: { id: loan.id }, data: { dueOn: new Date(`${isoDay(-5)}T00:00:00Z`) } });
    expect((await api('principal').get('/api/v1/library/loans?status=overdue').expect(200)).body).toEqual([expect.objectContaining({ title: 'Wings of Fire', overdueDays: 5, borrowerCode: admissionNo })]);
    const blocked = await api('principal').post('/api/v1/library/issue').send({ borrower: admissionNo, accessionNo: 'LIB-0003' }).expect(409);
    expect(blocked.body.error.details.reason).toBe('has_overdue');
    const kidView = (await api('parent').get(`/api/v1/library/students/${s.students[0]!.id}`).expect(200)).body;
    expect(kidView.filter((l: { overdue: boolean }) => l.overdue)).toHaveLength(1);
    await api('parent').get(`/api/v1/library/students/${s.students[1]!.id}`).expect(404);
    const copy = await t.owner.bookCopy.findUniqueOrThrow({ where: { id: loan.copyId } });
    const r = await api('principal').post('/api/v1/library/return').send({ accessionNo: copy.accessionNo }).expect(200);
    expect(r.body).toMatchObject({ daysLate: 5, fine: 500, fineStatus: 'invoiced' });
    const inv = await t.owner.invoice.findFirstOrThrow({ where: { organizationId: w.orgId, number: r.body.invoiceNumber }, include: { lines: true } });
    expect(inv).toMatchObject({ studentId: s.students[0]!.id, title: 'Library fine', total: 500n, balance: 500n });
    expect(inv.lines[0]!.name).toContain('5 days late');
    await api('principal').post('/api/v1/library/return').send({ accessionNo: copy.accessionNo }).expect(409);
    // On-time return: no fine.
    const other = await api('principal').post('/api/v1/library/return').send({ accessionNo: 'LIB-0002' }).expect(200);
    expect(other.body).toMatchObject({ daysLate: 0, fine: 0, fineStatus: 'none' });
  });

  it('staff borrow by employee code; their fines are owed and can be waived with a reason', async () => {
    const staff = await t.owner.staff.findFirstOrThrow({ where: { organizationId: w.orgId, name: 'Sunil Librarian' } });
    await api('principal').post('/api/v1/library/issue').send({ borrower: staff.employeeCode, accessionNo: 'LIB-0003' }).expect(201);
    const loan = await t.owner.bookLoan.findFirstOrThrow({ where: { staffId: staff.id, returnedOn: null } });
    await t.owner.bookLoan.update({ where: { id: loan.id }, data: { dueOn: new Date(`${isoDay(-2)}T00:00:00Z`) } });
    const r = await api('principal').post('/api/v1/library/return').send({ accessionNo: 'LIB-0003', lost: true }).expect(200);
    expect(r.body).toMatchObject({ fine: 200, fineStatus: 'owed' });
    expect((await t.owner.bookCopy.findFirstOrThrow({ where: { organizationId: w.orgId, accessionNo: 'LIB-0003' } })).status).toBe('lost');
    await api('principal').post(`/api/v1/library/loans/${loan.id}/fine`).send({ waive: true, reason: 'Book was damaged by rain in the staff room' }).expect(200);
    await api('principal').post(`/api/v1/library/loans/${loan.id}/fine`).send({ waive: true, reason: 'again' }).expect(409);
    expect(await t.owner.auditLog.count({ where: { organizationId: w.orgId, action: { in: ['library.fine.charge', 'library.copy.lost', 'library.fine.waived'] } } })).toBe(3);
  });
});
