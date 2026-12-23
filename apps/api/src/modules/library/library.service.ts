import { Inject, Injectable } from '@nestjs/common';
import { daysLate, isoDate, normalizeIsbn, resolveSetting, todayIn, type zBook } from '@smartschool/contracts';
import { type Prisma, type Tx, createChargeInvoice, settingLayers } from '@smartschool/db';
import type { Providers } from '@smartschool/providers';
import type { z } from 'zod';
import { AuditService } from '../../common/audit/audit.service';
import { requireBranch } from '../../common/auth/principal.decorator';
import { ScopeService } from '../../common/auth/scope.service';
import type { Principal } from '../../common/context/request-context';
import { Db } from '../../common/db/db.service';
import { AppError, notFound } from '../../common/errors/app-error';
import { PROVIDERS } from '../providers/providers.module';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const fullName = (s: { firstName: string; lastName: string | null }) => [s.firstName, s.lastName].filter(Boolean).join(' ');
const addDays = (d: Date, n: number) => new Date(d.getTime() + n * 86_400_000);
type Borrower = { kind: 'student'; id: string; name: string; code: string } | { kind: 'staff'; id: string; name: string; code: string };

/** FR-LIB-01 catalogue, copies by accession number, issue and return at the desk, fines and overdue lists. */
@Injectable()
export class LibraryService {
  constructor(
    private readonly db: Db,
    private readonly scope: ScopeService,
    private readonly audit: AuditService,
    @Inject(PROVIDERS) private readonly providers: Providers,
  ) {}

  private async rules(tx: Tx, organizationId: string, branchId: string) {
    const layers = await settingLayers(tx, organizationId, branchId);
    return {
      loanDays: resolveSetting('library.loanDays', layers) as number,
      finePerDay: (resolveSetting('library.finePerDay', layers) as number) * 100,
      maxBooks: resolveSetting('library.maxBooks', layers) as { student: number; staff: number },
    };
  }

  // ───────────── catalogue ─────────────

  async summary(p: Principal) {
    const tx = this.db.tx;
    const branchId = requireBranch(p);
    const today = todayIn((await tx.branch.findUniqueOrThrow({ where: { id: branchId } })).timezone);
    const [titles, copies, issued, overdue] = await Promise.all([
      tx.book.count({ where: { branchId, archivedAt: null } }),
      tx.bookCopy.count({ where: { branchId, status: { in: ['available', 'issued'] } } }),
      tx.bookLoan.count({ where: { branchId, returnedOn: null } }),
      tx.bookLoan.count({ where: { branchId, returnedOn: null, dueOn: { lt: today } } }),
    ]);
    return { titles, copies, issued, overdue };
  }

  async books(p: Principal, q?: string) {
    const tx = this.db.tx;
    const branchId = requireBranch(p);
    const term = q?.trim();
    const where: Prisma.BookWhereInput = {
      branchId, archivedAt: null,
      ...(term ? { OR: [{ title: { contains: term, mode: 'insensitive' } }, { authors: { has: term } }, { isbn: term.replace(/[\s-]/g, '') }, { copies: { some: { accessionNo: term } } }, { subject: { contains: term, mode: 'insensitive' } }] } : {}),
    };
    const books = await tx.book.findMany({ where, include: { copies: { where: { status: { in: ['available', 'issued'] } }, orderBy: { accessionNo: 'asc' } } }, orderBy: { title: 'asc' }, take: 100 });
    return books.map((b) => ({
      id: b.id, title: b.title, authors: b.authors, isbn: b.isbn, publisher: b.publisher, year: b.year, subject: b.subject, rack: b.rack,
      copies: b.copies.map((c) => ({ id: c.id, accessionNo: c.accessionNo, status: c.status })),
      available: b.copies.filter((c) => c.status === 'available').length,
    }));
  }

  async lookup(isbnRaw: string) {
    const isbn = normalizeIsbn(isbnRaw);
    if (!isbn) throw new AppError('VALIDATION_FAILED', { fields: [{ path: 'isbn', message: 'invalid_isbn' }] });
    const info = await this.providers.books.lookup(isbn);
    return { isbn, found: !!info, ...(info ?? {}) };
  }

  private async assertNewCopies(tx: Tx, branchId: string, copies: string[]) {
    const upper = copies.map((c) => c.toUpperCase());
    if (new Set(upper).size !== upper.length) throw new AppError('VALIDATION_FAILED', { fields: [{ path: 'copies', message: 'duplicate' }] });
    const taken = await tx.bookCopy.findMany({ where: { branchId, accessionNo: { in: upper } }, select: { accessionNo: true } });
    if (taken.length) throw new AppError('CONFLICT', { reason: 'accession_taken', accessionNos: taken.map((t) => t.accessionNo) });
    return upper;
  }

  async createBook(p: Principal, input: z.infer<typeof zBook>) {
    const tx = this.db.tx;
    const branchId = requireBranch(p);
    let isbn: string | null = null;
    if (input.isbn) {
      isbn = normalizeIsbn(input.isbn);
      if (!isbn) throw new AppError('VALIDATION_FAILED', { fields: [{ path: 'isbn', message: 'invalid_isbn' }] });
      const same = await tx.book.findFirst({ where: { branchId, isbn, archivedAt: null } });
      if (same) throw new AppError('CONFLICT', { reason: 'isbn_exists', bookId: same.id });
    }
    const copies = await this.assertNewCopies(tx, branchId, input.copies);
    const book = await tx.book.create({
      data: {
        organizationId: p.organizationId, branchId, title: input.title, authors: input.authors, isbn, publisher: input.publisher ?? null, year: input.year ?? null, subject: input.subject ?? null, rack: input.rack ?? null,
        copies: { create: copies.map((accessionNo) => ({ organizationId: p.organizationId, branchId, accessionNo })) },
      },
    });
    return { id: book.id, copies: copies.length };
  }

  async addCopies(p: Principal, bookId: string, copiesIn: string[]) {
    const tx = this.db.tx;
    const branchId = requireBranch(p);
    const book = await tx.book.findFirst({ where: { id: bookId, branchId, archivedAt: null } });
    if (!book) throw notFound('book');
    const copies = await this.assertNewCopies(tx, branchId, copiesIn);
    await tx.bookCopy.createMany({ data: copies.map((accessionNo) => ({ organizationId: p.organizationId, branchId, bookId, accessionNo })) });
    return { added: copies.length };
  }

  async withdrawCopy(p: Principal, copyId: string) {
    const tx = this.db.tx;
    const copy = await tx.bookCopy.findFirst({ where: { id: copyId, branchId: requireBranch(p) } });
    if (!copy) throw notFound('copy');
    if (copy.status === 'issued') throw new AppError('CONFLICT', { reason: 'copy_issued' });
    await tx.bookCopy.update({ where: { id: copyId }, data: { status: 'withdrawn' } });
    return { withdrawn: true };
  }

  // ───────────── desk ─────────────

  /** Scanned admission number / employee code (or an id) to a borrower of this branch. */
  private async borrower(tx: Tx, branchId: string, code: string): Promise<Borrower> {
    const c = code.trim();
    const student = await tx.student.findFirst({ where: { branchId, status: 'active', OR: [{ admissionNo: { equals: c, mode: 'insensitive' } }, ...(UUID.test(c) ? [{ id: c }] : [])] } });
    if (student) return { kind: 'student', id: student.id, name: fullName(student), code: student.admissionNo };
    const staff = await tx.staff.findFirst({ where: { branchId, status: 'active', OR: [{ employeeCode: { equals: c, mode: 'insensitive' } }, ...(UUID.test(c) ? [{ id: c }] : [])] } });
    if (staff) return { kind: 'staff', id: staff.id, name: staff.name, code: staff.employeeCode };
    throw notFound('borrower');
  }

  private async openLoans(tx: Tx, b: Borrower, today: Date) {
    const loans = await tx.bookLoan.findMany({ where: { returnedOn: null, ...(b.kind === 'student' ? { studentId: b.id } : { staffId: b.id }) }, orderBy: { dueOn: 'asc' } });
    const copies = await tx.bookCopy.findMany({ where: { id: { in: loans.map((l) => l.copyId) } }, include: { book: true } });
    return loans.map((l) => {
      const c = copies.find((x) => x.id === l.copyId)!;
      return { id: l.id, accessionNo: c.accessionNo, title: c.book.title, issuedOn: isoDate(l.issuedOn), dueOn: isoDate(l.dueOn), overdue: l.dueOn < today };
    });
  }

  async borrowerCard(p: Principal, code: string) {
    const tx = this.db.tx;
    const branchId = requireBranch(p);
    const today = todayIn((await tx.branch.findUniqueOrThrow({ where: { id: branchId } })).timezone);
    const b = await this.borrower(tx, branchId, code);
    const rules = await this.rules(tx, p.organizationId, branchId);
    const loans = await this.openLoans(tx, b, today);
    return { ...b, loans, limit: rules.maxBooks[b.kind] };
  }

  /** Issue in one step from two scans: borrower, then the copy's barcode. */
  async issue(p: Principal, borrowerCode: string, accessionNo: string) {
    const tx = this.db.tx;
    const branchId = requireBranch(p);
    const branch = await tx.branch.findUniqueOrThrow({ where: { id: branchId } });
    const today = todayIn(branch.timezone);
    const b = await this.borrower(tx, branchId, borrowerCode);
    const rules = await this.rules(tx, p.organizationId, branchId);
    const open = await this.openLoans(tx, b, today);
    if (open.some((l) => l.overdue)) throw new AppError('CONFLICT', { reason: 'has_overdue' });
    if (open.length >= rules.maxBooks[b.kind]) throw new AppError('CONFLICT', { reason: 'limit_reached', limit: rules.maxBooks[b.kind] });
    const copy = await tx.bookCopy.findFirst({ where: { branchId, accessionNo: accessionNo.trim().toUpperCase() }, include: { book: true } });
    if (!copy || copy.status === 'withdrawn') throw notFound('copy');
    // Conditional update: two desks scanning the same copy cannot both issue it.
    const taken = await tx.bookCopy.updateMany({ where: { id: copy.id, status: 'available' }, data: { status: 'issued' } });
    if (taken.count !== 1) throw new AppError('CONFLICT', { reason: 'not_available', status: copy.status });
    const dueOn = addDays(today, rules.loanDays);
    const loan = await tx.bookLoan.create({
      data: { organizationId: p.organizationId, branchId, copyId: copy.id, studentId: b.kind === 'student' ? b.id : null, staffId: b.kind === 'staff' ? b.id : null, issuedOn: today, dueOn, issuedBy: p.membershipId },
    });
    return { loanId: loan.id, borrower: { kind: b.kind, name: b.name, code: b.code }, title: copy.book.title, accessionNo: copy.accessionNo, dueOn: isoDate(dueOn) };
  }

  /**
   * Return by barcode. A late return is fined per day: for students the fine becomes a fee invoice
   * (FINE head), so it is collected and receipted like any fee; staff fines are recorded as owed.
   */
  async return(p: Principal, accessionNo: string, lost: boolean) {
    const tx = this.db.tx;
    const branchId = requireBranch(p);
    const branch = await tx.branch.findUniqueOrThrow({ where: { id: branchId } });
    const today = todayIn(branch.timezone);
    const copy = await tx.bookCopy.findFirst({ where: { branchId, accessionNo: accessionNo.trim().toUpperCase() }, include: { book: true } });
    if (!copy) throw notFound('copy');
    const loan = await tx.bookLoan.findFirst({ where: { copyId: copy.id, returnedOn: null } });
    if (!loan) throw new AppError('CONFLICT', { reason: 'not_issued' });
    const rules = await this.rules(tx, p.organizationId, branchId);
    const late = daysLate(isoDate(loan.dueOn), isoDate(today));
    const fine = late * rules.finePerDay;
    let fineStatus = 'none';
    let invoice: { id: string; number: string } | null = null;
    if (fine > 0 && loan.studentId) {
      const head = await tx.feeHead.findFirst({ where: { branchId, kind: 'fine' } });
      if (head) {
        invoice = await createChargeInvoice(tx, { organizationId: p.organizationId, branchId, studentId: loan.studentId, headId: head.id, title: 'Library fine', lineName: `Library fine: ${copy.book.title} (${late} days late)`, amount: fine, dueOn: today, today });
        fineStatus = 'invoiced';
      } else fineStatus = 'owed';
    } else if (fine > 0) fineStatus = 'owed';
    await tx.bookLoan.update({ where: { id: loan.id }, data: { returnedOn: today, returnedBy: p.membershipId, lost, fine: BigInt(fine), fineStatus, invoiceId: invoice?.id ?? null } });
    await tx.bookCopy.update({ where: { id: copy.id }, data: { status: lost ? 'lost' : 'available' } });
    if (fine > 0 || lost) await this.audit.record({ action: lost ? 'library.copy.lost' : 'library.fine.charge', entityType: 'book_loan', entityId: loan.id, after: { accessionNo: copy.accessionNo, late, fine, fineStatus, invoice: invoice?.number ?? null } });
    let name = '';
    if (loan.studentId) name = fullName(await tx.student.findUniqueOrThrow({ where: { id: loan.studentId } }));
    else if (loan.staffId) name = (await tx.staff.findUniqueOrThrow({ where: { id: loan.staffId } })).name;
    return { title: copy.book.title, accessionNo: copy.accessionNo, borrower: name, daysLate: late, fine, fineStatus, invoiceNumber: invoice?.number ?? null };
  }

  /** Staff fines are settled or waived here; student fines are handled in Fees (concession or collection). */
  async decideFine(p: Principal, loanId: string, waive: boolean, reason: string) {
    const tx = this.db.tx;
    const loan = await tx.bookLoan.findFirst({ where: { id: loanId, branchId: requireBranch(p) } });
    if (!loan) throw notFound('loan');
    if (loan.fineStatus !== 'owed') throw new AppError('CONFLICT', { reason: loan.fineStatus === 'invoiced' ? 'fine_in_fees' : 'no_fine' });
    const status = waive ? 'waived' : 'settled';
    await tx.bookLoan.update({ where: { id: loanId }, data: { fineStatus: status } });
    await this.audit.record({ action: `library.fine.${status}`, entityType: 'book_loan', entityId: loanId, after: { fine: Number(loan.fine), reason } });
    return { fineStatus: status };
  }

  async loans(p: Principal, status: 'open' | 'overdue' | 'returned') {
    const tx = this.db.tx;
    const branchId = requireBranch(p);
    const today = todayIn((await tx.branch.findUniqueOrThrow({ where: { id: branchId } })).timezone);
    const loans = await tx.bookLoan.findMany({
      where: { branchId, ...(status === 'returned' ? { returnedOn: { not: null } } : { returnedOn: null }), ...(status === 'overdue' ? { dueOn: { lt: today } } : {}) },
      orderBy: status === 'returned' ? { returnedOn: 'desc' } : { dueOn: 'asc' },
      take: 300,
    });
    const [copies, students, staff] = await Promise.all([
      tx.bookCopy.findMany({ where: { id: { in: loans.map((l) => l.copyId) } }, include: { book: { select: { title: true } } } }),
      tx.student.findMany({ where: { id: { in: loans.flatMap((l) => (l.studentId ? [l.studentId] : [])) } }, select: { id: true, firstName: true, lastName: true, admissionNo: true } }),
      tx.staff.findMany({ where: { id: { in: loans.flatMap((l) => (l.staffId ? [l.staffId] : [])) } }, select: { id: true, name: true, employeeCode: true } }),
    ]);
    return loans.map((l) => {
      const c = copies.find((x) => x.id === l.copyId)!;
      const s = students.find((x) => x.id === l.studentId);
      const st = staff.find((x) => x.id === l.staffId);
      return {
        id: l.id, title: c.book.title, accessionNo: c.accessionNo, borrower: s ? fullName(s) : (st?.name ?? ''), borrowerCode: s?.admissionNo ?? st?.employeeCode ?? '', kind: s ? 'student' : 'staff',
        issuedOn: isoDate(l.issuedOn), dueOn: isoDate(l.dueOn), returnedOn: l.returnedOn ? isoDate(l.returnedOn) : null, overdueDays: l.returnedOn ? 0 : daysLate(isoDate(l.dueOn), isoDate(today)),
        fine: Number(l.fine), fineStatus: l.fineStatus, lost: l.lost,
      };
    });
  }

  /** Families and teachers: a child's current and recent library books. */
  async forStudent(p: Principal, studentId: string) {
    const tx = this.db.tx;
    await this.scope.assertStudent(tx, p, studentId, 'library.view');
    const student = await tx.student.findUniqueOrThrow({ where: { id: studentId }, select: { branchId: true } });
    const today = todayIn((await tx.branch.findUniqueOrThrow({ where: { id: student.branchId } })).timezone);
    const loans = await tx.bookLoan.findMany({ where: { studentId, OR: [{ returnedOn: null }, { returnedOn: { gte: addDays(today, -90) } }] }, orderBy: { issuedOn: 'desc' }, take: 20 });
    const copies = await tx.bookCopy.findMany({ where: { id: { in: loans.map((l) => l.copyId) } }, include: { book: { select: { title: true, authors: true } } } });
    return loans.map((l) => {
      const c = copies.find((x) => x.id === l.copyId)!;
      return { id: l.id, title: c.book.title, authors: c.book.authors, issuedOn: isoDate(l.issuedOn), dueOn: isoDate(l.dueOn), returnedOn: l.returnedOn ? isoDate(l.returnedOn) : null, overdue: !l.returnedOn && l.dueOn < today, fine: Number(l.fine) };
    });
  }

}
