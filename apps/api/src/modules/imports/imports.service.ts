import { Injectable } from '@nestjs/common';
import { type AdmitInput, type StaffInput, zAdmit, zMobile, zStaffInput } from '@smartschool/contracts';
import type { Prisma, Tx } from '@smartschool/db';
import { AuditService } from '../../common/audit/audit.service';
import { IamService } from '../../common/auth/iam.service';
import { requireBranch } from '../../common/auth/principal.decorator';
import type { Principal } from '../../common/context/request-context';
import { Db } from '../../common/db/db.service';
import { AppError, notFound } from '../../common/errors/app-error';
import { StaffService } from '../people/staff.service';
import { applyFieldModes, fieldModes } from '../people/student-fields';
import { StudentsService } from '../people/students.service';
import { type ColumnDef, STAFF_COLUMNS, STUDENT_COLUMNS } from './columns';
import { type RawRow, readSheet } from './spreadsheet';

export interface RowError {
  row: number;
  column: string;
  code: 'required' | 'invalid' | 'duplicate' | 'exists' | 'unknownClass' | 'invalidDate' | 'invalidMobile' | 'noGuardian' | 'missingColumn';
  value?: string;
}

const UNDO_WINDOW_MS = 24 * 60 * 60_000; // FR-ONB-03
const MAX_ROWS = 5000;
const ROMAN: Record<string, string> = { i: '1', ii: '2', iii: '3', iv: '4', v: '5', vi: '6', vii: '7', viii: '8', ix: '9', x: '10', xi: '11', xii: '12' };

/** DD-MM-YYYY, DD/MM/YYYY or YYYY-MM-DD → YYYY-MM-DD; null if invalid. */
export function parseDate(v: string): string | null {
  const s = v.trim();
  let y: number, m: number, d: number;
  let mt = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})$/.exec(s);
  if (mt) [d, m, y] = [Number(mt[1]), Number(mt[2]), Number(mt[3])];
  else if ((mt = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s))) [y, m, d] = [Number(mt[1]), Number(mt[2]), Number(mt[3])];
  else return null;
  const date = new Date(Date.UTC(y, m - 1, d));
  if (date.getUTCFullYear() !== y || date.getUTCMonth() !== m - 1 || date.getUTCDate() !== d) return null;
  return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

export function normalizeClass(v: string): string {
  const s = v.toLowerCase().replace(/^(class|std\.?|grade)\s*/, '').trim();
  if (ROMAN[s]) return ROMAN[s];
  if (s.startsWith('nur') || s === 'pre-nursery') return 'nursery';
  return s;
}

const header = (cols: ColumnDef[], key: string) => cols.find((c) => c.key === key)?.header ?? key;
const blank = (v?: string) => (v && v.trim() ? v.trim() : undefined);

@Injectable()
export class ImportsService {
  constructor(
    private readonly db: Db,
    private readonly audit: AuditService,
    private readonly students: StudentsService,
    private readonly staff: StaffService,
    private readonly iam: IamService,
  ) {}

  // ───────────── validate (upload) ─────────────

  async validate(p: Principal, kind: 'students' | 'staff', file: { buffer: Buffer; originalname: string } | undefined) {
    if (!file) throw new AppError('VALIDATION_FAILED', { fields: [{ path: 'file', message: 'errors.fileRequired' }] });
    if (!/\.(xlsx|csv)$/i.test(file.originalname)) throw new AppError('VALIDATION_FAILED', { fields: [{ path: 'file', message: 'errors.fileType' }] });
    const branchId = requireBranch(p);
    const columns = kind === 'students' ? STUDENT_COLUMNS : STAFF_COLUMNS;
    let sheet: Awaited<ReturnType<typeof readSheet>>;
    try {
      sheet = await readSheet(file.buffer, file.originalname, columns);
    } catch {
      throw new AppError('VALIDATION_FAILED', { fields: [{ path: 'file', message: 'errors.fileUnreadable' }] });
    }
    if (sheet.rows.length > MAX_ROWS) throw new AppError('VALIDATION_FAILED', { fields: [{ path: 'file', message: 'errors.tooManyRows' }] });

    const errors: RowError[] = sheet.missingHeaders.map((h) => ({ row: 1, column: h, code: 'missingColumn' as const }));
    const valid: Array<{ row: number; data: AdmitInput | StaffInput }> = [];
    if (errors.length === 0) {
      const result = kind === 'students' ? await this.validateStudents(branchId, sheet.rows) : await this.validateStaff(branchId, sheet.rows);
      errors.push(...result.errors);
      valid.push(...result.valid);
    }
    const tx = this.db.tx;
    const imp = await tx.import.create({
      data: {
        organizationId: p.organizationId,
        branchId,
        kind,
        fileName: file.originalname.slice(0, 200),
        totalRows: sheet.rows.length,
        validRows: valid.length,
        rows: valid as unknown as Prisma.InputJsonValue,
        errors: errors as unknown as Prisma.InputJsonValue,
        createdBy: p.userId,
      },
    });
    await this.audit.record({ action: 'import.validate', entityType: 'import', entityId: imp.id, after: { kind, total: sheet.rows.length, valid: valid.length, errors: errors.length } });
    return this.view(imp);
  }

  private async validateStudents(branchId: string, rows: RawRow[]) {
    const tx = this.db.tx;
    const cols = STUDENT_COLUMNS;
    const year = await tx.academicYear.findFirst({ where: { branchId, isCurrent: true } });
    if (!year) throw new AppError('VALIDATION_FAILED', { reason: 'no_current_year' });
    const sections = await tx.section.findMany({ where: { academicYearId: year.id }, include: { class: true } });
    const sectionKey = (cls: string, stream: string, sec: string) => `${normalizeClass(cls)}|${stream}|${sec.toLowerCase()}`;
    const sectionBy = new Map(sections.map((s) => [sectionKey(s.class.name, s.class.stream, s.name), s.id]));
    const existing = new Set((await tx.student.findMany({ where: { branchId }, select: { admissionNo: true } })).map((s) => s.admissionNo.toLowerCase()));
    const modes = await fieldModes(tx, branchId, 'student');
    const seen = new Set<string>();
    const errors: RowError[] = [];
    const valid: Array<{ row: number; data: AdmitInput }> = [];

    for (const { rowNumber: row, values: v } of rows) {
      const rowErrors: RowError[] = [];
      const err = (key: string, code: RowError['code'], value?: string) => rowErrors.push({ row, column: header(cols, key), code, ...(value ? { value } : {}) });

      const admissionNo = blank(v.admissionNo);
      if (!admissionNo) err('admissionNo', 'required');
      else if (seen.has(admissionNo.toLowerCase())) err('admissionNo', 'duplicate', admissionNo);
      else if (existing.has(admissionNo.toLowerCase())) err('admissionNo', 'exists', admissionNo);
      if (admissionNo) seen.add(admissionNo.toLowerCase());

      const streamRaw = (blank(v.stream) ?? 'none').toLowerCase();
      const stream = ['science', 'commerce', 'humanities'].includes(streamRaw) ? streamRaw : 'none';
      const sectionId = v.className && v.sectionName ? sectionBy.get(sectionKey(v.className, stream, v.sectionName)) : undefined;
      if (!v.className) err('className', 'required');
      else if (!v.sectionName) err('sectionName', 'required');
      else if (!sectionId) err('className', 'unknownClass', `${v.className}-${v.sectionName}`);

      let dob: string | undefined;
      if (blank(v.dob)) {
        dob = parseDate(v.dob!) ?? undefined;
        if (!dob) err('dob', 'invalidDate', v.dob);
      }
      const g = (blank(v.gender) ?? '').toLowerCase();
      const gender = g.startsWith('m') ? 'male' : g.startsWith('f') ? 'female' : g.startsWith('o') ? 'other' : undefined;

      // Guardians from Father / Mother / Guardian columns.
      const lang = v.language?.toLowerCase().startsWith('h') ? 'hi' : 'en';
      const primary = (blank(v.primaryContact) ?? '').toLowerCase();
      const candidates = [
        { name: v.fatherName, mobile: v.fatherMobile, relation: 'father', nameKey: 'fatherName', mobileKey: 'fatherMobile', isPrimary: primary.startsWith('f') },
        { name: v.motherName, mobile: v.motherMobile, relation: 'mother', nameKey: 'motherName', mobileKey: 'motherMobile', isPrimary: primary.startsWith('m') },
        { name: v.guardianName, mobile: v.guardianMobile, relation: (blank(v.guardianRelation)?.toLowerCase() ?? 'guardian'), nameKey: 'guardianName', mobileKey: 'guardianMobile', isPrimary: primary.startsWith('g') },
      ];
      const guardians: AdmitInput['guardians'] = [];
      for (const c of candidates) {
        if (!blank(c.name) && !blank(c.mobile)) continue;
        const mobile = zMobile.safeParse(c.mobile ?? '');
        if (!mobile.success) {
          err(c.mobileKey, blank(c.mobile) ? 'invalidMobile' : 'required', c.mobile);
          continue;
        }
        if (!blank(c.name)) {
          err(c.nameKey, 'required');
          continue;
        }
        const relation = ['father', 'mother', 'guardian', 'grandparent', 'sibling', 'other'].includes(c.relation) ? c.relation : 'guardian';
        guardians.push({ name: c.name!.trim(), mobile: mobile.data, relation: relation as 'father', occupation: undefined, preferredLanguage: lang, isPrimary: c.isPrimary, canPickup: true, receivesMessages: true });
      }
      if (guardians.length === 0 && !rowErrors.some((e) => e.column.includes('Mobile'))) err('fatherMobile', 'noGuardian');

      const candidate = {
        admissionNo,
        firstName: v.firstName ?? '',
        middleName: blank(v.middleName),
        lastName: blank(v.lastName),
        dob,
        gender,
        sectionId: sectionId ?? '00000000-0000-7000-8000-000000000000',
        rollNo: blank(v.rollNo) ? Number(v.rollNo) : undefined,
        bloodGroup: blank(v.bloodGroup)?.toUpperCase(),
        category: blank(v.category)?.toUpperCase(),
        apaarId: blank(v.apaarId)?.replace(/\s/g, ''),
        pen: blank(v.pen)?.replace(/\s/g, ''),
        aadhaarLast4: blank(v.aadhaarLast4),
        previousSchool: blank(v.previousSchool),
        address: { line1: blank(v.addressLine1), city: blank(v.city), state: blank(v.state), pincode: blank(v.pincode) },
        guardians,
      };
      const parsed = zAdmit.safeParse(candidate);
      if (!parsed.success) {
        for (const issue of parsed.error.issues) {
          const [first, , sub] = issue.path.map(String);
          if (first === 'guardians' || first === 'sectionId') continue; // reported above
          const key = first === 'address' ? ({ line1: 'addressLine1', city: 'city', state: 'state', pincode: 'pincode' } as Record<string, string>)[sub ?? issue.path[1] as string] ?? 'addressLine1' : first ?? '';
          if (!rowErrors.some((e) => e.column === header(cols, key))) err(key, key === 'firstName' && !v.firstName ? 'required' : 'invalid', v[key]);
        }
      }
      if (parsed.success && rowErrors.length === 0) {
        // FR-TEN-07: the branch's required fields apply to imports too.
        try {
          applyFieldModes(parsed.data, modes);
        } catch (e) {
          const fields = ((e as AppError).details?.fields ?? []) as Array<{ path: string }>;
          for (const f of fields) rowErrors.push({ row, column: header(cols, f.path === 'address' ? 'addressLine1' : f.path), code: 'required' });
        }
      }
      if (rowErrors.length) errors.push(...rowErrors);
      else if (parsed.success) valid.push({ row, data: parsed.data });
    }
    return { errors, valid };
  }

  private async validateStaff(branchId: string, rows: RawRow[]) {
    const tx = this.db.tx;
    const cols = STAFF_COLUMNS;
    const existingStaff = await tx.staff.findMany({ where: { branchId }, select: { employeeCode: true, mobile: true } });
    const codes = new Set(existingStaff.map((s) => s.employeeCode.toLowerCase()));
    const mobiles = new Set(existingStaff.map((s) => s.mobile));
    const seenCodes = new Set<string>();
    const seenMobiles = new Set<string>();
    const errors: RowError[] = [];
    const valid: Array<{ row: number; data: StaffInput }> = [];

    for (const { rowNumber: row, values: v } of rows) {
      const rowErrors: RowError[] = [];
      const err = (key: string, code: RowError['code'], value?: string) => rowErrors.push({ row, column: header(cols, key), code, ...(value ? { value } : {}) });
      const mobile = zMobile.safeParse(v.mobile ?? '');
      if (!blank(v.mobile)) err('mobile', 'required');
      else if (!mobile.success) err('mobile', 'invalidMobile', v.mobile);
      else if (seenMobiles.has(mobile.data)) err('mobile', 'duplicate', v.mobile);
      else if (mobiles.has(mobile.data)) err('mobile', 'exists', v.mobile);
      if (mobile.success) seenMobiles.add(mobile.data);
      const code = blank(v.employeeCode);
      if (code && seenCodes.has(code.toLowerCase())) err('employeeCode', 'duplicate', code);
      else if (code && codes.has(code.toLowerCase())) err('employeeCode', 'exists', code);
      if (code) seenCodes.add(code.toLowerCase());
      let joinedOn: string | undefined;
      if (blank(v.joinedOn)) {
        joinedOn = parseDate(v.joinedOn!) ?? undefined;
        if (!joinedOn) err('joinedOn', 'invalidDate', v.joinedOn);
      }
      const role = (blank(v.role) ?? 'teacher').toLowerCase().replace(/\s+/g, '_');
      const type = (blank(v.type) ?? '').toLowerCase().startsWith('non') ? 'non_teaching' : 'teaching';
      const parsed = zStaffInput.safeParse({
        name: v.name ?? '',
        mobile: v.mobile ?? '',
        email: blank(v.email),
        employeeCode: code,
        designation: blank(v.designation),
        department: blank(v.department),
        type,
        role: ['teacher', 'staff', 'accountant', 'branch_admin'].includes(role) ? role : (err('role', 'invalid', v.role), 'teacher'),
        joinedOn,
        qualification: blank(v.qualification),
        sendInvite: true,
      });
      if (!parsed.success) {
        for (const issue of parsed.error.issues) {
          const key = String(issue.path[0] ?? '');
          if (!rowErrors.some((e) => e.column === header(cols, key))) err(key, key === 'name' && !v.name ? 'required' : 'invalid', v[key]);
        }
      }
      if (rowErrors.length) errors.push(...rowErrors);
      else if (parsed.success) valid.push({ row, data: parsed.data });
    }
    return { errors, valid };
  }

  // ───────────── confirm ─────────────

  /** Imports valid rows only, in one transaction: all or nothing (FR-ONB-03). */
  async confirm(p: Principal, id: string) {
    const tx = this.db.tx;
    const imp = await this.find(p, id);
    if (imp.status !== 'validated') throw new AppError('CONFLICT', { reason: 'not_pending' });
    const rows = imp.rows as unknown as Array<{ row: number; data: AdmitInput | StaffInput }>;
    if (imp.kind === 'students') {
      await this.students.bulkAdmit(p, rows.map((r) => r.data as AdmitInput), imp.id, tx);
    } else {
      for (const r of rows) await this.staff.create(p, r.data as StaffInput, { importId: imp.id, tx });
    }
    const after = await tx.import.update({ where: { id }, data: { status: 'imported', importedRows: rows.length, importedAt: new Date(), rows: [] } });
    await this.audit.record({ action: 'import.confirm', entityType: 'import', entityId: id, after: { kind: imp.kind, imported: rows.length } });
    return this.view(after);
  }

  // ───────────── undo ─────────────

  /** Undo within 24 hours (FR-ONB-03): removes what the import created, nothing else. */
  async undo(p: Principal, id: string) {
    const tx = this.db.tx;
    const imp = await this.find(p, id);
    if (imp.status !== 'imported' || !imp.importedAt) throw new AppError('CONFLICT', { reason: 'not_imported' });
    if (Date.now() - imp.importedAt.getTime() > UNDO_WINDOW_MS) throw new AppError('CONFLICT', { reason: 'undo_window_passed' });
    let removed = 0;
    if (imp.kind === 'students') removed = await this.undoStudents(tx, p, imp.id);
    else removed = await this.undoStaff(tx, p, imp.id);
    const after = await tx.import.update({ where: { id }, data: { status: 'undone', undoneAt: new Date() } });
    await this.audit.record({ action: 'import.undo', entityType: 'import', entityId: id, after: { removed } });
    this.iam.invalidate();
    return this.view(after);
  }

  private async undoStudents(tx: Tx, p: Principal, importId: string) {
    const students = await tx.student.findMany({ where: { importId }, select: { id: true } });
    const ids = students.map((s) => s.id);
    // Dependent records from later modules (attendance, invoices) block undo once they exist.
    const res = await tx.student.deleteMany({ where: { id: { in: ids } } }); // cascades links, enrolments, documents
    const orphans = await tx.guardian.findMany({ where: { importId, students: { none: {} } }, select: { id: true, userId: true } });
    await tx.guardian.deleteMany({ where: { id: { in: orphans.map((g) => g.id) } } });
    const parentRole = await tx.role.findFirstOrThrow({ where: { key: 'parent', organizationId: null } });
    for (const g of orphans) {
      if (!g.userId) continue;
      const stillGuardian = await tx.guardian.count({ where: { userId: g.userId } });
      if (stillGuardian === 0) await tx.membership.deleteMany({ where: { userId: g.userId, organizationId: p.organizationId, roleId: parentRole.id } });
    }
    // Global user accounts are kept: they may belong to other schools (ADR 0008).
    return res.count;
  }

  private async undoStaff(tx: Tx, p: Principal, importId: string) {
    const rows = await tx.staff.findMany({ where: { importId } });
    for (const s of rows) {
      if (s.membershipId) {
        await tx.teacherAssignment.deleteMany({ where: { membershipId: s.membershipId } });
        await tx.invitation.updateMany({ where: { membershipId: s.membershipId, status: 'pending' }, data: { status: 'revoked' } });
        await tx.membership.delete({ where: { id: s.membershipId } });
      }
      await tx.staff.delete({ where: { id: s.id } });
    }
    return rows.length;
  }

  // ───────────── read ─────────────

  async list(p: Principal) {
    const rows = await this.db.tx.import.findMany({
      where: { branchId: requireBranch(p) },
      orderBy: { createdAt: 'desc' },
      take: 20,
      omit: { rows: true, errors: true },
    });
    return rows.map((r) => ({ ...r, canUndo: r.status === 'imported' && !!r.importedAt && Date.now() - r.importedAt.getTime() < UNDO_WINDOW_MS }));
  }

  async get(p: Principal, id: string) {
    return this.view(await this.find(p, id));
  }

  private async find(p: Principal, id: string) {
    const imp = await this.db.tx.import.findFirst({ where: { id, branchId: requireBranch(p) } });
    if (!imp) throw notFound('import');
    return imp;
  }

  private view(imp: { id: string; kind: string; status: string; fileName: string; totalRows: number; validRows: number; importedRows: number; errors: unknown; rows?: unknown; createdAt: Date; importedAt: Date | null; undoneAt: Date | null }) {
    const preview = Array.isArray(imp.rows) ? (imp.rows as Array<{ row: number; data: Record<string, unknown> }>).slice(0, 20) : [];
    return {
      id: imp.id,
      kind: imp.kind,
      status: imp.status,
      fileName: imp.fileName,
      totalRows: imp.totalRows,
      validRows: imp.validRows,
      importedRows: imp.importedRows,
      errors: imp.errors as RowError[],
      preview: preview.map((r) => ({ row: r.row, name: [r.data.firstName ?? r.data.name, r.data.lastName].filter(Boolean).join(' '), ref: (r.data.admissionNo ?? r.data.employeeCode ?? r.data.mobile ?? '') as string })),
      createdAt: imp.createdAt,
      importedAt: imp.importedAt,
      undoneAt: imp.undoneAt,
      canUndo: imp.status === 'imported' && !!imp.importedAt && Date.now() - imp.importedAt.getTime() < UNDO_WINDOW_MS,
    };
  }
}
