import { Injectable } from '@nestjs/common';
import { DEFAULT_SUBJECTS, STANDARD_CLASSES, type zAssignment, type zClassBulk, type zClassCreate, type zClassSubjects, type zSectionCreate, type zSectionUpdate, type zSubjectCreate, type zSubjectUpdate } from '@smartschool/contracts';
import type { z } from 'zod';
import { AuditService } from '../../common/audit/audit.service';
import { requireBranch } from '../../common/auth/principal.decorator';
import type { Principal } from '../../common/context/request-context';
import { Db } from '../../common/db/db.service';
import { AppError, notFound } from '../../common/errors/app-error';

const SENIOR = new Set(['11', '12']);

/** Classes, sections, subjects and teacher assignments (FR-ACA-01, FR-ACA-02). */
@Injectable()
export class AcademicsService {
  constructor(private readonly db: Db, private readonly audit: AuditService) {}

  /** The year being edited: explicit, else current. Closed years are read-only (FR-TEN-02). */
  private async year(p: Principal, yearId?: string, forWrite = false) {
    const branchId = requireBranch(p);
    const year = await this.db.tx.academicYear.findFirst({
      where: yearId ? { id: yearId, branchId } : { branchId, isCurrent: true },
    });
    if (!year) throw new AppError('NOT_FOUND', { entity: 'academic_year' });
    if (forWrite && year.status === 'closed') throw new AppError('ACADEMIC_YEAR_CLOSED');
    return year;
  }

  async listClasses(p: Principal, yearId?: string) {
    const year = await this.year(p, yearId);
    const tx = this.db.tx;
    const classes = await tx.class.findMany({
      where: { academicYearId: year.id },
      orderBy: [{ order: 'asc' }, { stream: 'asc' }],
      include: {
        sections: { orderBy: { name: 'asc' }, include: { assignments: { where: { isClassTeacher: true } } } },
        subjects: { include: { subject: true } },
      },
    });
    // Teachers (scope A) see only the sections they are assigned to.
    if (!p.permissions.has('academics.manage') && p.permissions.get('students.view') === 'A') {
      const mine = new Set((await tx.teacherAssignment.findMany({ where: { membershipId: p.membershipId }, select: { sectionId: true } })).map((a) => a.sectionId));
      for (const c of classes) c.sections = c.sections.filter((s) => mine.has(s.id));
      classes.splice(0, classes.length, ...classes.filter((c) => c.sections.length > 0));
    }
    const sectionIds = classes.flatMap((c) => c.sections.map((s) => s.id));
    const counts = await tx.enrolment.groupBy({ by: ['sectionId'], where: { sectionId: { in: sectionIds }, status: 'active' }, _count: true });
    const countBy = new Map(counts.map((c) => [c.sectionId, c._count]));
    const teacherIds = classes.flatMap((c) => c.sections.flatMap((s) => s.assignments.map((a) => a.membershipId)));
    const names = await this.memberNames(teacherIds);
    return {
      academicYear: { id: year.id, name: year.name, status: year.status },
      classes: classes.map((c) => ({
        id: c.id,
        name: c.name,
        nameHi: c.nameHi,
        order: c.order,
        stream: c.stream,
        subjects: c.subjects.map((cs) => ({ subjectId: cs.subjectId, code: cs.subject.code, name: cs.subject.name, isOptional: cs.isOptional })),
        sections: c.sections.map((s) => {
          const ct = s.assignments[0];
          return {
            id: s.id,
            name: s.name,
            capacity: s.capacity,
            room: s.room,
            students: countBy.get(s.id) ?? 0,
            classTeacher: ct ? { membershipId: ct.membershipId, name: names.get(ct.membershipId) ?? null } : null,
          };
        }),
      })),
    };
  }

  async createClass(p: Principal, input: z.infer<typeof zClassCreate>, yearId?: string) {
    const year = await this.year(p, yearId, true);
    const tx = this.db.tx;
    const exists = await tx.class.findFirst({ where: { academicYearId: year.id, name: input.name, stream: input.stream } });
    if (exists) throw new AppError('CONFLICT', { field: 'name' });
    const cls = await tx.class.create({
      data: {
        organizationId: p.organizationId,
        branchId: year.branchId,
        academicYearId: year.id,
        name: input.name,
        nameHi: input.nameHi ?? null,
        order: input.order,
        stream: input.stream,
        sections: {
          create: [...new Set(input.sections)].map((name) => ({ organizationId: p.organizationId, branchId: year.branchId, academicYearId: year.id, name })),
        },
      },
      include: { sections: true },
    });
    await this.audit.record({ action: 'class.create', entityType: 'class', entityId: cls.id, after: cls });
    return cls;
  }

  /** One action to create the standard ladder with sections (wizard step "classes and sections"). */
  async bulkCreate(p: Principal, input: z.infer<typeof zClassBulk>, yearId?: string) {
    const year = await this.year(p, yearId, true);
    const tx = this.db.tx;
    const existing = await tx.class.findMany({ where: { academicYearId: year.id }, select: { name: true, stream: true } });
    const has = new Set(existing.map((c) => `${c.name}|${c.stream}`));
    let created = 0;
    for (const name of input.classes) {
      const std = STANDARD_CLASSES.find((c) => c.name === name);
      if (!std) throw new AppError('VALIDATION_FAILED', { fields: [{ path: 'classes', message: `unknown class ${name}` }] });
      const streams = SENIOR.has(name) && input.seniorStreams.length > 0 ? input.seniorStreams : (['none'] as const);
      for (const stream of streams) {
        if (has.has(`${name}|${stream}`)) continue;
        await tx.class.create({
          data: {
            organizationId: p.organizationId,
            branchId: year.branchId,
            academicYearId: year.id,
            name: std.name,
            nameHi: std.nameHi,
            order: std.order,
            stream,
            sections: {
              create: input.sections.map((s) => ({ organizationId: p.organizationId, branchId: year.branchId, academicYearId: year.id, name: s, capacity: input.capacity })),
            },
          },
        });
        created++;
      }
    }
    await this.audit.record({ action: 'class.bulk_create', entityType: 'class', after: { ...input, created } });
    return { created };
  }

  async deleteClass(p: Principal, id: string) {
    const cls = await this.classInBranch(p, id);
    const enrolled = await this.db.tx.enrolment.count({ where: { section: { classId: id } } });
    if (enrolled > 0) throw new AppError('CONFLICT', { reason: 'class_has_students' });
    await this.db.tx.class.delete({ where: { id } });
    await this.audit.record({ action: 'class.delete', entityType: 'class', entityId: id, before: cls });
  }

  async createSection(p: Principal, input: z.infer<typeof zSectionCreate>) {
    const cls = await this.classInBranch(p, input.classId);
    await this.assertYearOpen(cls.academicYearId);
    const exists = await this.db.tx.section.findFirst({ where: { classId: cls.id, name: input.name } });
    if (exists) throw new AppError('CONFLICT', { field: 'name' });
    const section = await this.db.tx.section.create({
      data: { organizationId: p.organizationId, branchId: cls.branchId, academicYearId: cls.academicYearId, classId: cls.id, name: input.name, capacity: input.capacity, room: input.room ?? null },
    });
    await this.audit.record({ action: 'section.create', entityType: 'section', entityId: section.id, after: section });
    return section;
  }

  async updateSection(p: Principal, id: string, input: z.infer<typeof zSectionUpdate>) {
    const before = await this.sectionInBranch(p, id);
    await this.assertYearOpen(before.academicYearId);
    const after = await this.db.tx.section.update({ where: { id }, data: input });
    await this.audit.record({ action: 'section.update', entityType: 'section', entityId: id, before, after });
    return after;
  }

  async deleteSection(p: Principal, id: string) {
    const before = await this.sectionInBranch(p, id);
    if ((await this.db.tx.enrolment.count({ where: { sectionId: id } })) > 0) throw new AppError('CONFLICT', { reason: 'section_has_students' });
    await this.db.tx.section.delete({ where: { id } });
    await this.audit.record({ action: 'section.delete', entityType: 'section', entityId: id, before });
  }

  // ─────────── Subjects ───────────

  listSubjects(p: Principal) {
    return this.db.tx.subject.findMany({ where: { branchId: requireBranch(p), archivedAt: null }, orderBy: { name: 'asc' } });
  }

  async createSubject(p: Principal, input: z.infer<typeof zSubjectCreate>) {
    const branchId = requireBranch(p);
    if (await this.db.tx.subject.findFirst({ where: { branchId, code: input.code } })) throw new AppError('CONFLICT', { field: 'code' });
    const subject = await this.db.tx.subject.create({ data: { organizationId: p.organizationId, branchId, ...input, nameHi: input.nameHi ?? null } });
    await this.audit.record({ action: 'subject.create', entityType: 'subject', entityId: subject.id, after: subject });
    return subject;
  }

  async updateSubject(p: Principal, id: string, input: z.infer<typeof zSubjectUpdate>) {
    const before = await this.db.tx.subject.findFirst({ where: { id, branchId: requireBranch(p) } });
    if (!before) throw notFound('subject');
    const after = await this.db.tx.subject.update({ where: { id }, data: input });
    await this.audit.record({ action: 'subject.update', entityType: 'subject', entityId: id, before, after });
    return after;
  }

  async addDefaultSubjects(p: Principal) {
    const branchId = requireBranch(p);
    const res = await this.db.tx.subject.createMany({
      data: DEFAULT_SUBJECTS.map((s) => ({ organizationId: p.organizationId, branchId, code: s.code, name: s.name, nameHi: s.nameHi, type: s.type })),
      skipDuplicates: true,
    });
    await this.audit.record({ action: 'subject.defaults', entityType: 'subject', after: { created: res.count } });
    return { created: res.count };
  }

  async setClassSubjects(p: Principal, classId: string, input: z.infer<typeof zClassSubjects>) {
    const cls = await this.classInBranch(p, classId);
    await this.assertYearOpen(cls.academicYearId);
    const tx = this.db.tx;
    const ids = input.subjects.map((s) => s.subjectId);
    const valid = await tx.subject.count({ where: { id: { in: ids }, branchId: cls.branchId } });
    if (valid !== new Set(ids).size) throw notFound('subject');
    await tx.classSubject.deleteMany({ where: { classId } });
    await tx.classSubject.createMany({ data: input.subjects.map((s) => ({ organizationId: p.organizationId, classId, subjectId: s.subjectId, isOptional: s.isOptional })) });
    await this.audit.record({ action: 'class.subjects', entityType: 'class', entityId: classId, after: input });
    return { count: ids.length };
  }

  // ─────────── Teacher assignments ───────────

  /** Teaching memberships of the branch, for pickers. */
  async teachers(p: Principal) {
    const branchId = requireBranch(p);
    const rows = await this.db.tx.membership.findMany({
      where: { branchId, status: 'active', role: { OR: [{ key: 'teacher' }, { baseRoleKey: 'teacher' }, { key: 'principal' }] } },
      include: { user: { select: { name: true } }, role: { select: { key: true } } },
    });
    return rows.map((m) => ({ membershipId: m.id, name: m.user.name, role: m.role.key })).sort((a, b) => a.name.localeCompare(b.name));
  }

  async listAssignments(p: Principal, sectionId: string) {
    await this.sectionInBranch(p, sectionId);
    const rows = await this.db.tx.teacherAssignment.findMany({ where: { sectionId } });
    const names = await this.memberNames(rows.map((r) => r.membershipId));
    const subjects = await this.db.tx.subject.findMany({ where: { id: { in: rows.map((r) => r.subjectId).filter((x): x is string => !!x) } } });
    const subjectName = new Map(subjects.map((s) => [s.id, s.name]));
    return rows.map((r) => ({ ...r, teacherName: names.get(r.membershipId) ?? null, subjectName: r.subjectId ? (subjectName.get(r.subjectId) ?? null) : null }));
  }

  async assign(p: Principal, input: z.infer<typeof zAssignment>) {
    const section = await this.sectionInBranch(p, input.sectionId);
    await this.assertYearOpen(section.academicYearId);
    const tx = this.db.tx;
    const member = await tx.membership.findFirst({ where: { id: input.membershipId, branchId: section.branchId, status: 'active' } });
    if (!member) throw notFound('membership');
    if (input.subjectId && !(await tx.classSubject.findFirst({ where: { classId: section.classId, subjectId: input.subjectId } }))) {
      throw new AppError('VALIDATION_FAILED', { reason: 'subject_not_in_class' });
    }
    if (input.isClassTeacher) {
      // One class teacher per section.
      await tx.teacherAssignment.updateMany({ where: { sectionId: section.id, isClassTeacher: true }, data: { isClassTeacher: false } });
      await tx.teacherAssignment.deleteMany({ where: { sectionId: section.id, subjectId: null, isClassTeacher: false } });
    }
    const existing = await tx.teacherAssignment.findFirst({ where: { membershipId: input.membershipId, sectionId: section.id, subjectId: input.subjectId } });
    const row = existing
      ? await tx.teacherAssignment.update({ where: { id: existing.id }, data: { isClassTeacher: input.isClassTeacher || existing.isClassTeacher } })
      : await tx.teacherAssignment.create({ data: { organizationId: p.organizationId, branchId: section.branchId, ...input } });
    await this.audit.record({ action: 'teacher_assignment.set', entityType: 'teacher_assignment', entityId: row.id, after: row });
    return row;
  }

  async unassign(p: Principal, id: string) {
    const before = await this.db.tx.teacherAssignment.findFirst({ where: { id, branchId: requireBranch(p) } });
    if (!before) throw notFound('teacher_assignment');
    await this.db.tx.teacherAssignment.delete({ where: { id } });
    await this.audit.record({ action: 'teacher_assignment.remove', entityType: 'teacher_assignment', entityId: id, before });
  }

  // ─────────── helpers ───────────

  private async classInBranch(p: Principal, id: string) {
    const cls = await this.db.tx.class.findFirst({ where: { id, branchId: requireBranch(p) } });
    if (!cls) throw notFound('class');
    return cls;
  }

  private async sectionInBranch(p: Principal, id: string) {
    const section = await this.db.tx.section.findFirst({ where: { id, branchId: requireBranch(p) } });
    if (!section) throw notFound('section');
    return section;
  }

  private async assertYearOpen(yearId: string) {
    const y = await this.db.tx.academicYear.findUnique({ where: { id: yearId }, select: { status: true } });
    if (y?.status === 'closed') throw new AppError('ACADEMIC_YEAR_CLOSED');
  }

  private async memberNames(membershipIds: string[]) {
    if (membershipIds.length === 0) return new Map<string, string>();
    const rows = await this.db.tx.membership.findMany({ where: { id: { in: [...new Set(membershipIds)] } }, include: { user: { select: { name: true } } } });
    return new Map(rows.map((m) => [m.id, m.user.name]));
  }
}
