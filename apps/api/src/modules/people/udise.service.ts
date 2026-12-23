import { Injectable } from '@nestjs/common';
import { isoDate, resolveSetting, UDISE_COLUMNS, type UdiseExtra, udiseMissing, udiseRow, zUdise } from '@smartschool/contracts';
import { settingLayers } from '@smartschool/db';
import ExcelJS from 'exceljs';
import type { z } from 'zod';
import { AuditService } from '../../common/audit/audit.service';
import { requireBranch } from '../../common/auth/principal.decorator';
import { ScopeService } from '../../common/auth/scope.service';
import type { Principal } from '../../common/context/request-context';
import { Db } from '../../common/db/db.service';
import { notFound } from '../../common/errors/app-error';

/** FR-RPT-02 UDISE+ (SDMS) export: mandatory-field coverage, per-student government fields and the Excel file. */
@Injectable()
export class UdiseService {
  constructor(private readonly db: Db, private readonly scope: ScopeService, private readonly audit: AuditService) {}

  private async rows(p: Principal, classId?: string) {
    const tx = this.db.tx;
    const branchId = requireBranch(p);
    const year = await tx.academicYear.findFirst({ where: { branchId, isCurrent: true } });
    const medium = resolveSetting('students.udiseMedium', await settingLayers(tx, p.organizationId, branchId)) as string;
    const where = await this.scope.studentWhere(tx, p, 'students.manage');
    const students = await tx.student.findMany({
      where: { AND: [where, { branchId, status: 'active' }, ...(classId && year ? [{ enrolments: { some: { academicYearId: year.id, status: 'active' as const, section: { classId } } } }] : [])] },
      include: {
        guardians: { include: { guardian: true }, orderBy: { isPrimary: 'desc' } },
        enrolments: { where: { status: 'active', ...(year ? { academicYearId: year.id } : {}) }, include: { section: { include: { class: true } } }, take: 1 },
      },
      take: 5000,
    });
    return students
      .map((s) => {
        const g = (rel: string) => s.guardians.find((x) => x.relation === rel)?.guardian ?? null;
        const primary = s.guardians[0]?.guardian ?? null;
        const other = s.guardians.find((x) => x.relation !== 'father' && x.relation !== 'mother')?.guardian ?? null;
        const en = s.enrolments[0];
        const parsed = zUdise.safeParse(s.udise);
        const row = udiseRow({
          admissionNo: s.admissionNo, firstName: s.firstName, middleName: s.middleName, lastName: s.lastName, dob: s.dob ? isoDate(s.dob) : null, gender: s.gender,
          category: s.category, religion: s.religion, bloodGroup: s.bloodGroup, apaarId: s.apaarId, pen: s.pen, admittedOn: isoDate(s.admittedOn),
          address: (s.address ?? {}) as Record<string, string>, className: en?.section.class.name ?? null, section: en?.section.name ?? null, rollNo: en?.rollNo ?? null,
          father: g('father')?.name ?? null, mother: g('mother')?.name ?? null, guardian: other?.name ?? null, mobile: (primary?.mobile ?? '').replace(/^\+91/, '') || null, email: primary?.email ?? null,
          udise: parsed.success ? parsed.data : {}, defaultMedium: medium,
        });
        return { id: s.id, name: row[0]!, className: en ? `${en.section.class.name}-${en.section.name}` : null, order: en?.section.class.order ?? 99, row, missing: udiseMissing(row), udise: parsed.success ? parsed.data : {} };
      })
      .sort((a, b) => a.order - b.order || (a.className ?? '').localeCompare(b.className ?? '') || a.name.localeCompare(b.name));
  }

  async coverage(p: Principal, classId?: string) {
    const rows = await this.rows(p, classId);
    const byField = new Map<string, number>();
    for (const r of rows) for (const f of r.missing) byField.set(f, (byField.get(f) ?? 0) + 1);
    return {
      students: rows.length,
      complete: rows.filter((r) => !r.missing.length).length,
      byField: [...byField].map(([field, count]) => ({ field, count })).sort((a, b) => b.count - a.count),
      incomplete: rows.filter((r) => r.missing.length).slice(0, 500).map((r) => ({ id: r.id, name: r.name, className: r.className, missing: r.missing, udise: r.udise })),
    };
  }

  /** Same columns as the coverage check; a last column lists what is still missing. Audited (personal data). */
  async xlsx(p: Principal, classId?: string): Promise<Buffer> {
    const rows = await this.rows(p, classId);
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet('UDISE+ students');
    ws.addRow([...UDISE_COLUMNS.map(([name, mandatory]) => (mandatory ? `${name} *` : name)), 'Missing (mandatory)']).font = { bold: true };
    for (const r of rows) ws.addRow([...r.row, r.missing.join('; ')]);
    ws.columns.forEach((c) => { c.width = 18; });
    ws.views = [{ state: 'frozen', ySplit: 1 }];
    await this.audit.record({ action: 'export.udise', entityType: 'student', entityId: null, after: { rows: rows.length, complete: rows.filter((r) => !r.missing.length).length } });
    return Buffer.from(await wb.xlsx.writeBuffer());
  }

  async update(p: Principal, studentId: string, input: z.infer<typeof zUdise>) {
    const tx = this.db.tx;
    await this.scope.assertStudent(tx, p, studentId, 'students.manage');
    const s = await tx.student.findUnique({ where: { id: studentId }, select: { udise: true } });
    if (!s) throw notFound('student');
    const next: UdiseExtra = { ...(s.udise as UdiseExtra), ...input };
    await tx.student.update({ where: { id: studentId }, data: { udise: next } });
    await this.audit.record({ action: 'student.udise', entityType: 'student', entityId: studentId, before: s.udise, after: next });
    return next;
  }
}
