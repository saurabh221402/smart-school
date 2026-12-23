import { Injectable } from '@nestjs/common';
import { isoDate, parseIsoDate } from '@smartschool/contracts';
import type { Tx } from '@smartschool/db';
import { AuditService } from '../../common/audit/audit.service';
import { requireBranch } from '../../common/auth/principal.decorator';
import type { Principal } from '../../common/context/request-context';
import { Db } from '../../common/db/db.service';
import { AppError } from '../../common/errors/app-error';

export interface RolloverInput { name: string; startsOn: string; endsOn: string; detainedStudentIds: string[] }

const addYear = (d: Date) => new Date(Date.UTC(d.getUTCFullYear() + 1, d.getUTCMonth(), d.getUTCDate()));

/**
 * FR-TEN-03 year rollover: copies classes, sections, subjects and fee structures into the new
 * year, promotes every active student one class up (detained stay, the last class passes out),
 * and makes the new year current — in one transaction. Unpaid invoices are untouched and stay
 * payable, so they carry forward as arrears automatically.
 */
@Injectable()
export class RolloverService {
  constructor(private readonly db: Db, private readonly audit: AuditService) {}

  private async plan(tx: Tx, p: Principal, input: RolloverInput) {
    const branchId = requireBranch(p);
    const from = await tx.academicYear.findFirst({ where: { branchId, isCurrent: true } });
    if (!from) throw new AppError('NOT_FOUND', { entity: 'academic_year' });
    const startsOn = parseIsoDate(input.startsOn);
    const endsOn = parseIsoDate(input.endsOn);
    if (endsOn <= startsOn || startsOn <= from.startsOn) throw new AppError('VALIDATION_FAILED', { fields: [{ path: 'startsOn', message: 'must_follow_current_year' }] });
    if (await tx.academicYear.findFirst({ where: { branchId, name: input.name } })) throw new AppError('CONFLICT', { reason: 'year_exists' });
    const classes = await tx.class.findMany({ where: { academicYearId: from.id }, include: { sections: true, subjects: true }, orderBy: { order: 'asc' } });
    const enrolments = await tx.enrolment.findMany({ where: { academicYearId: from.id, status: 'active', student: { status: 'active' } }, include: { section: true } });
    const structures = await tx.feeStructure.findMany({ where: { academicYearId: from.id, archivedAt: null }, include: { installments: { include: { lines: true } } } });
    const detained = new Set(input.detainedStudentIds);
    const byOrder = [...new Set(classes.map((c) => c.order))].sort((a, b) => a - b);
    const nextOf = (cls: (typeof classes)[number]) => {
      const nextOrder = byOrder[byOrder.indexOf(cls.order) + 1];
      if (nextOrder === undefined) return null; // last class: passes out
      return classes.find((c) => c.order === nextOrder && c.stream === cls.stream) ?? classes.find((c) => c.order === nextOrder) ?? null;
    };
    const moves = enrolments.map((e) => {
      const cls = classes.find((c) => c.id === e.section.classId)!;
      if (detained.has(e.studentId)) return { e, target: cls, kind: 'detained' as const };
      const next = nextOf(cls);
      return next ? { e, target: next, kind: 'promoted' as const } : { e, target: null, kind: 'passed_out' as const };
    });
    const dues = await tx.invoice.aggregate({ where: { branchId, studentId: { in: enrolments.map((e) => e.studentId) }, status: { in: ['due', 'partially_paid', 'overdue'] } }, _sum: { balance: true }, _count: { _all: true } });
    return { from, branchId, startsOn, endsOn, classes, structures, moves, dues };
  }

  async preview(p: Principal, input: RolloverInput) {
    const r = await this.plan(this.db.tx, p, input);
    const perClass = r.classes.map((c) => ({
      className: c.name,
      students: r.moves.filter((m) => m.e.section.classId === c.id).length,
      promotedTo: r.moves.find((m) => m.e.section.classId === c.id && m.kind === 'promoted')?.target?.name ?? null,
      detained: r.moves.filter((m) => m.e.section.classId === c.id && m.kind === 'detained').length,
      passOut: r.moves.filter((m) => m.e.section.classId === c.id && m.kind === 'passed_out').length,
    }));
    return {
      from: { name: r.from.name }, to: { name: input.name, startsOn: input.startsOn, endsOn: input.endsOn },
      classes: r.classes.length, sections: r.classes.reduce((t, c) => t + c.sections.length, 0), subjectLinks: r.classes.reduce((t, c) => t + c.subjects.length, 0), feeStructures: r.structures.length,
      promoted: r.moves.filter((m) => m.kind === 'promoted').length, detained: r.moves.filter((m) => m.kind === 'detained').length, passedOut: r.moves.filter((m) => m.kind === 'passed_out').length,
      arrears: { invoices: r.dues._count._all, amount: Number(r.dues._sum.balance ?? 0) }, perClass,
    };
  }

  async run(p: Principal, input: RolloverInput) {
    const tx = this.db.tx;
    const r = await this.plan(tx, p, input);
    const year = await tx.academicYear.create({ data: { organizationId: p.organizationId, branchId: r.branchId, name: input.name, startsOn: r.startsOn, endsOn: r.endsOn, isCurrent: false } });
    const classMap = new Map<string, string>();
    const sectionMap = new Map<string, Map<string, string>>(); // new classId → section name → new sectionId
    for (const c of r.classes) {
      const nc = await tx.class.create({ data: { organizationId: p.organizationId, branchId: r.branchId, academicYearId: year.id, name: c.name, nameHi: c.nameHi, order: c.order, stream: c.stream } });
      classMap.set(c.id, nc.id);
      const secs = new Map<string, string>();
      for (const s of c.sections) {
        const ns = await tx.section.create({ data: { organizationId: p.organizationId, branchId: r.branchId, academicYearId: year.id, classId: nc.id, name: s.name, capacity: s.capacity, room: s.room } });
        secs.set(s.name, ns.id);
      }
      sectionMap.set(nc.id, secs);
      if (c.subjects.length) await tx.classSubject.createMany({ data: c.subjects.map((cs) => ({ organizationId: p.organizationId, classId: nc.id, subjectId: cs.subjectId, isOptional: cs.isOptional })) });
    }
    for (const s of r.structures) {
      const ns = await tx.feeStructure.create({ data: { organizationId: p.organizationId, branchId: r.branchId, academicYearId: year.id, classId: s.classId ? (classMap.get(s.classId) ?? null) : null, category: s.category, name: s.name, plan: s.plan } });
      for (const inst of s.installments) {
        await tx.feeInstallment.create({ data: { organizationId: p.organizationId, structureId: ns.id, name: inst.name, dueOn: addYear(inst.dueOn), order: inst.order, lines: { create: inst.lines.map((l) => ({ organizationId: p.organizationId, headId: l.headId, amount: l.amount })) } } });
      }
    }
    const newEnrolments: Array<{ organizationId: string; branchId: string; studentId: string; academicYearId: string; sectionId: string; rollNo: number | null }> = [];
    const passedOut: string[] = [];
    for (const m of r.moves) {
      if (m.kind === 'passed_out' || !m.target) { passedOut.push(m.e.studentId); continue; }
      const newClassId = classMap.get(m.target.id)!;
      const secs = sectionMap.get(newClassId)!;
      const sectionId = secs.get(m.e.section.name) ?? [...secs.values()][0];
      if (!sectionId) throw new AppError('VALIDATION_FAILED', { reason: 'class_without_sections', className: m.target.name });
      newEnrolments.push({ organizationId: p.organizationId, branchId: r.branchId, studentId: m.e.studentId, academicYearId: year.id, sectionId, rollNo: m.kind === 'detained' ? m.e.rollNo : null });
    }
    if (newEnrolments.length) await tx.enrolment.createMany({ data: newEnrolments });
    const detainedIds = r.moves.filter((m) => m.kind === 'detained').map((m) => m.e.id);
    if (detainedIds.length) await tx.enrolment.updateMany({ where: { id: { in: detainedIds } }, data: { status: 'detained' } });
    if (passedOut.length) {
      await tx.enrolment.updateMany({ where: { academicYearId: r.from.id, studentId: { in: passedOut } }, data: { status: 'passed_out' } });
      await tx.student.updateMany({ where: { id: { in: passedOut } }, data: { status: 'passed_out' } });
    }
    await tx.academicYear.update({ where: { id: r.from.id }, data: { isCurrent: false, status: 'closed' } });
    await tx.academicYear.update({ where: { id: year.id }, data: { isCurrent: true } });
    const summary = { from: r.from.name, to: input.name, promoted: newEnrolments.length - detainedIds.length, detained: detainedIds.length, passedOut: passedOut.length, classes: r.classes.length, feeStructures: r.structures.length, arrearsInvoices: r.dues._count._all };
    await this.audit.record({ action: 'settings.year_rollover', entityType: 'academic_year', entityId: year.id, before: { year: r.from.name }, after: summary });
    return { yearId: year.id, ...summary, startsOn: isoDate(r.startsOn) };
  }
}
