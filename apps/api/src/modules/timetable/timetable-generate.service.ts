import { Injectable } from '@nestjs/common';
import { generateTimetable, type GenLesson, type GenProblem, todayIn, type zApplyTimetable, type zAvailability, type zGenerate, type zRequirements } from '@smartschool/contracts';
import type { Tx } from '@smartschool/db';
import type { z } from 'zod';
import { AuditService } from '../../common/audit/audit.service';
import { requireBranch } from '../../common/auth/principal.decorator';
import type { Principal } from '../../common/context/request-context';
import { Db } from '../../common/db/db.service';
import { AppError, notFound } from '../../common/errors/app-error';

/** FR-TTB-02 requirements (lessons a week per class subject), teacher availability, draft generation and apply. */
@Injectable()
export class TimetableGenerateService {
  constructor(private readonly db: Db, private readonly audit: AuditService) {}

  private async base(tx: Tx, p: Principal) {
    const branchId = requireBranch(p);
    const year = await tx.academicYear.findFirst({ where: { branchId, isCurrent: true } });
    if (!year) throw new AppError('VALIDATION_FAILED', { reason: 'no_current_year' });
    const schedule = await tx.bellSchedule.findFirst({ where: { academicYearId: year.id }, include: { periods: { where: { isBreak: false }, orderBy: { order: 'asc' } } } });
    if (!schedule) throw new AppError('VALIDATION_FAILED', { reason: 'no_bell_schedule' });
    return { branchId, year, schedule };
  }

  async requirements(p: Principal) {
    const tx = this.db.tx;
    const { year, schedule } = await this.base(tx, p);
    const classes = await tx.class.findMany({ where: { academicYearId: year.id }, include: { sections: { orderBy: { name: 'asc' } }, subjects: { include: { subject: true } } }, orderBy: { order: 'asc' } });
    const assignments = await tx.teacherAssignment.findMany({ where: { sectionId: { in: classes.flatMap((c) => c.sections.map((s) => s.id)) }, subjectId: { not: null } } });
    const names = await this.memberNames(tx, [...new Set(assignments.map((a) => a.membershipId))]);
    return {
      periodsPerWeek: schedule.days.length * schedule.periods.length,
      classes: classes.map((c) => {
        const subjects = c.subjects.filter((cs) => !cs.subject.archivedAt && cs.subject.type !== 'co_scholastic').map((cs) => ({
          subjectId: cs.subjectId, name: cs.subject.name, periodsPerWeek: cs.periodsPerWeek ?? 0,
          teachers: Object.fromEntries(c.sections.map((s) => [s.id, names.get(assignments.find((a) => a.sectionId === s.id && a.subjectId === cs.subjectId)?.membershipId ?? '') ?? null])),
        }));
        return { classId: c.id, name: c.name, sections: c.sections.map((s) => ({ id: s.id, name: s.name })), subjects, total: subjects.reduce((t, s) => t + s.periodsPerWeek, 0) };
      }),
    };
  }

  async setRequirements(p: Principal, classId: string, input: z.infer<typeof zRequirements>) {
    const tx = this.db.tx;
    const { year } = await this.base(tx, p);
    const cls = await tx.class.findFirst({ where: { id: classId, academicYearId: year.id }, include: { subjects: true } });
    if (!cls) throw notFound('class');
    for (const s of input.subjects) {
      const cs = cls.subjects.find((x) => x.subjectId === s.subjectId);
      if (!cs) throw notFound('subject');
      await tx.classSubject.update({ where: { id: cs.id }, data: { periodsPerWeek: s.periodsPerWeek } });
    }
    await this.audit.record({ action: 'timetable.requirements', entityType: 'class', entityId: classId, after: input });
    return { classId };
  }

  private async memberNames(tx: Tx, ids: string[]) {
    const rows = await tx.membership.findMany({ where: { id: { in: ids } }, include: { user: { select: { name: true } } } });
    return new Map(rows.map((m) => [m.id, m.user.name]));
  }

  async availability(p: Principal) {
    const tx = this.db.tx;
    const { branchId, year, schedule } = await this.base(tx, p);
    const teachers = await tx.membership.findMany({ where: { branchId, status: 'active', role: { OR: [{ key: 'teacher' }, { baseRoleKey: 'teacher' }] } }, include: { user: { select: { name: true } } }, orderBy: { user: { name: 'asc' } } });
    const blocked = await tx.teacherUnavailability.findMany({ where: { academicYearId: year.id } });
    return {
      days: schedule.days, periods: schedule.periods.map((x) => ({ id: x.id, name: x.name })),
      teachers: teachers.map((m) => ({ membershipId: m.id, name: m.user.name, blocked: blocked.filter((b) => b.membershipId === m.id).map((b) => ({ day: b.day, periodId: b.periodId })) })),
    };
  }

  async setAvailability(p: Principal, membershipId: string, input: z.infer<typeof zAvailability>) {
    const tx = this.db.tx;
    const { branchId, year, schedule } = await this.base(tx, p);
    if (!(await tx.membership.findFirst({ where: { id: membershipId, branchId } }))) throw notFound('membership');
    if (input.blocked.some((b) => !schedule.periods.some((x) => x.id === b.periodId))) throw notFound('period');
    await tx.teacherUnavailability.deleteMany({ where: { academicYearId: year.id, membershipId } });
    await tx.teacherUnavailability.createMany({ data: input.blocked.map((b) => ({ organizationId: p.organizationId, branchId, academicYearId: year.id, membershipId, day: b.day, periodId: b.periodId })), skipDuplicates: true });
    return { membershipId, blocked: input.blocked.length };
  }

  /** Builds a draft (nothing is saved). Problems name the class, subject and teacher concerned. */
  async generate(p: Principal, input: z.infer<typeof zGenerate>) {
    const tx = this.db.tx;
    const { year, schedule } = await this.base(tx, p);
    const sections = await tx.section.findMany({ where: { academicYearId: year.id, ...(input.sectionIds.length ? { id: { in: input.sectionIds } } : {}) }, include: { class: { include: { subjects: { include: { subject: true } } } } } });
    if (input.sectionIds.length && sections.length !== input.sectionIds.length) throw notFound('section');
    const ids = sections.map((s) => s.id);
    const assignments = await tx.teacherAssignment.findMany({ where: { sectionId: { in: ids }, subjectId: { not: null } }, orderBy: { createdAt: 'asc' } });
    const lessons: GenLesson[] = sections.flatMap((s) =>
      s.class.subjects.filter((cs) => (cs.periodsPerWeek ?? 0) > 0 && !cs.subject.archivedAt).map((cs) => ({
        sectionId: s.id, subjectId: cs.subjectId, teacherId: assignments.find((a) => a.sectionId === s.id && a.subjectId === cs.subjectId)?.membershipId ?? null, count: cs.periodsPerWeek!,
      })),
    );
    if (!lessons.length) throw new AppError('VALIDATION_FAILED', { reason: 'no_requirements' });
    const periodIds = schedule.periods.map((x) => x.id);
    const existing = await tx.timetableSlot.findMany({ where: { academicYearId: year.id, periodId: { in: periodIds } } });
    // Other sections' timetables always stay; the chosen sections keep theirs only when asked.
    const fixed = existing.filter((x) => !ids.includes(x.sectionId) || input.keepExisting).map((x) => ({ sectionId: x.sectionId, day: x.day, periodId: x.periodId, teacherId: x.teacherMembershipId }));
    if (input.keepExisting) {
      // Lessons already in the timetable count towards the weekly number.
      for (const l of lessons) l.count = Math.max(0, l.count - existing.filter((x) => x.sectionId === l.sectionId && x.subjectId === l.subjectId).length);
    }
    const blockedRows = await tx.teacherUnavailability.findMany({ where: { academicYearId: year.id } });
    const result = generateTimetable({
      days: schedule.days, periodIds, lessons: lessons.filter((l) => l.count > 0), fixed,
      blocked: new Set(blockedRows.map((b) => `${b.membershipId}|${b.day}|${b.periodId}`)), seed: input.seed,
    });
    const names = await this.memberNames(tx, [...new Set(lessons.flatMap((l) => (l.teacherId ? [l.teacherId] : [])))]);
    const sectionLabel = new Map(sections.map((s) => [s.id, `${s.class.name}-${s.name}`]));
    const subjectName = new Map(sections.flatMap((s) => s.class.subjects.map((cs) => [cs.subjectId, cs.subject.name] as const)));
    const describe = (x: GenProblem) => ({
      ...x,
      ...('sectionId' in x ? { section: sectionLabel.get(x.sectionId) ?? '' } : {}),
      ...('subjectId' in x ? { subject: subjectName.get(x.subjectId) ?? '' } : {}),
      ...('teacherId' in x && x.teacherId ? { teacher: names.get(x.teacherId) ?? '' } : {}),
    });
    return {
      sectionIds: ids, keepExisting: input.keepExisting,
      lessons: lessons.reduce((t, l) => t + l.count, 0), placedCount: result.placed.length,
      noTeacher: [...new Set(lessons.filter((l) => !l.teacherId).map((l) => `${sectionLabel.get(l.sectionId)} · ${subjectName.get(l.subjectId)}`))],
      problems: result.problems.map(describe),
      slots: result.placed.map((x) => ({ sectionId: x.sectionId, day: x.day, periodId: x.periodId, subjectId: x.subjectId, teacherMembershipId: x.teacherId })),
    };
  }

  /** Saves a draft for the given sections in one transaction; the database still refuses any clash. */
  async apply(p: Principal, input: z.infer<typeof zApplyTimetable>) {
    const tx = this.db.tx;
    const { branchId, year, schedule } = await this.base(tx, p);
    const sections = await tx.section.findMany({ where: { id: { in: input.sectionIds }, academicYearId: year.id } });
    if (sections.length !== new Set(input.sectionIds).size) throw notFound('section');
    if (input.slots.some((x) => !input.sectionIds.includes(x.sectionId) || !schedule.periods.some((pp) => pp.id === x.periodId) || !schedule.days.includes(x.day))) throw new AppError('VALIDATION_FAILED', { reason: 'slot_outside_draft' });
    const old = await tx.timetableSlot.findMany({ where: { sectionId: { in: input.sectionIds } }, select: { id: true } });
    const keep = new Set((await tx.timetableSlot.findMany({ where: { sectionId: { in: input.sectionIds } }, select: { sectionId: true, day: true, periodId: true } })).map((x) => `${x.sectionId}|${x.day}|${x.periodId}`));
    const replaceAll = !input.slots.some((x) => keep.has(`${x.sectionId}|${x.day}|${x.periodId}`));
    // Drafts made with "keep existing" add to the current cells; full drafts replace them.
    if (replaceAll) {
      await tx.substitution.deleteMany({ where: { slotId: { in: old.map((o) => o.id) }, date: { gte: todayIn() } } });
      await tx.timetableSlot.deleteMany({ where: { sectionId: { in: input.sectionIds } } });
    }
    try {
      await tx.timetableSlot.createMany({ data: input.slots.map((x) => ({ organizationId: p.organizationId, branchId, academicYearId: year.id, sectionId: x.sectionId, day: x.day, periodId: x.periodId, subjectId: x.subjectId, teacherMembershipId: x.teacherMembershipId })) });
    } catch (e) {
      if ((e as { code?: string }).code === 'P2002') throw new AppError('CONFLICT', { reason: 'timetable_clash' });
      throw e;
    }
    await this.audit.record({ action: 'timetable.generate.apply', entityType: 'timetable', after: { sections: input.sectionIds.length, slots: input.slots.length, replaced: replaceAll } });
    return { saved: input.slots.length, replaced: replaceAll };
  }
}
