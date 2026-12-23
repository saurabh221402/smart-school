import { Injectable } from '@nestjs/common';
import { isoDate, parseIsoDate, todayIn, type zBellSchedule, type zSlotSet } from '@smartschool/contracts';
import type { Tx } from '@smartschool/db';
import type { z } from 'zod';
import { AuditService } from '../../common/audit/audit.service';
import { requireBranch } from '../../common/auth/principal.decorator';
import { ScopeService } from '../../common/auth/scope.service';
import type { Principal } from '../../common/context/request-context';
import { Db } from '../../common/db/db.service';
import { AppError, notFound } from '../../common/errors/app-error';

const minutes = (hhmm: string) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5));
/** ISO weekday 1 = Monday … 7 = Sunday for a YYYY-MM-DD date. */
export const weekday = (d: Date) => ((d.getUTCDay() + 6) % 7) + 1;

/** FR-TTB-01 bell schedule, section timetables with clash checks, and derived teacher timetables. */
@Injectable()
export class TimetableService {
  constructor(private readonly db: Db, private readonly scope: ScopeService, private readonly audit: AuditService) {}

  private async year(tx: Tx, p: Principal) {
    const year = await tx.academicYear.findFirst({ where: { branchId: requireBranch(p), isCurrent: true } });
    if (!year) throw new AppError('NOT_FOUND', { entity: 'academic_year' });
    return year;
  }

  async schedule(p: Principal) {
    const tx = this.db.tx;
    const year = await this.year(tx, p);
    const s = await tx.bellSchedule.findFirst({ where: { academicYearId: year.id }, include: { periods: { orderBy: { order: 'asc' } } }, orderBy: { createdAt: 'asc' } });
    return s ? { id: s.id, name: s.name, days: s.days, periods: s.periods.map((x) => ({ id: x.id, order: x.order, name: x.name, startTime: x.startTime, endTime: x.endTime, isBreak: x.isBreak })) } : null;
  }

  async saveSchedule(p: Principal, input: z.infer<typeof zBellSchedule>) {
    const tx = this.db.tx;
    const year = await this.year(tx, p);
    for (const [i, x] of input.periods.entries()) {
      if (minutes(x.endTime) <= minutes(x.startTime)) throw new AppError('VALIDATION_FAILED', { fields: [{ path: `periods.${i}`, message: 'end_before_start' }] });
      const prev = input.periods[i - 1];
      if (prev && minutes(x.startTime) < minutes(prev.endTime)) throw new AppError('VALIDATION_FAILED', { fields: [{ path: `periods.${i}`, message: 'overlaps_previous' }] });
    }
    let s = await tx.bellSchedule.findFirst({ where: { academicYearId: year.id }, include: { periods: true }, orderBy: { createdAt: 'asc' } });
    if (!s) {
      s = { ...(await tx.bellSchedule.create({ data: { organizationId: p.organizationId, branchId: year.branchId, academicYearId: year.id, name: input.name, days: input.days } })), periods: [] };
    } else {
      await tx.bellSchedule.update({ where: { id: s.id }, data: { name: input.name, days: input.days } });
    }
    // Periods keep their ids by position so existing timetable cells stay attached.
    for (const [i, x] of input.periods.entries()) {
      const existing = s.periods.find((e) => e.order === i + 1);
      const data = { name: x.name, startTime: x.startTime, endTime: x.endTime, isBreak: x.isBreak };
      if (existing) await tx.period.update({ where: { id: existing.id }, data });
      else await tx.period.create({ data: { organizationId: p.organizationId, branchId: year.branchId, scheduleId: s.id, order: i + 1, ...data } });
    }
    const removed = s.periods.filter((e) => e.order > input.periods.length).map((e) => e.id);
    const breaks = (await tx.period.findMany({ where: { scheduleId: s.id, isBreak: true } })).map((e) => e.id);
    if (await tx.timetableSlot.count({ where: { periodId: { in: [...removed, ...breaks] } } })) throw new AppError('CONFLICT', { reason: 'periods_in_use' });
    if (removed.length) await tx.period.deleteMany({ where: { id: { in: removed } } });
    if (input.days.length) await tx.timetableSlot.deleteMany({ where: { academicYearId: year.id, day: { notIn: input.days } } });
    await this.audit.record({ action: 'settings.bell_schedule', entityType: 'bell_schedule', entityId: s.id, after: { periods: input.periods.length, days: input.days } });
    return this.schedule(p);
  }

  private async memberNames(tx: Tx, ids: string[]) {
    const ms = await tx.membership.findMany({ where: { id: { in: ids } }, include: { user: { select: { name: true } } } });
    return new Map(ms.map((m) => [m.id, m.user.name]));
  }

  async section(p: Principal, sectionId: string) {
    const tx = this.db.tx;
    const section = await tx.section.findFirst({ where: { id: sectionId, branchId: requireBranch(p) }, include: { class: { include: { subjects: { include: { subject: true } } } } } });
    if (!section) throw notFound('section');
    const [schedule, slots, assignments] = await Promise.all([
      this.schedule(p),
      tx.timetableSlot.findMany({ where: { sectionId } }),
      tx.teacherAssignment.findMany({ where: { sectionId, subjectId: { not: null } } }),
    ]);
    const names = await this.memberNames(tx, [...new Set([...slots.map((s) => s.teacherMembershipId), ...assignments.map((a) => a.membershipId)].filter((x): x is string => !!x))]);
    const subjects = section.class.subjects.map((cs) => ({ id: cs.subjectId, name: cs.subject.name, code: cs.subject.code, teachers: assignments.filter((a) => a.subjectId === cs.subjectId).map((a) => ({ membershipId: a.membershipId, name: names.get(a.membershipId) ?? '' })) }));
    return {
      section: { id: section.id, label: `${section.class.name}-${section.name}`, room: section.room },
      schedule, subjects,
      slots: slots.map((s) => ({ id: s.id, day: s.day, periodId: s.periodId, subjectId: s.subjectId, subject: subjects.find((x) => x.id === s.subjectId)?.name ?? null, teacherMembershipId: s.teacherMembershipId, teacher: s.teacherMembershipId ? (names.get(s.teacherMembershipId) ?? null) : null, room: s.room })),
    };
  }

  /** Sets one cell (drag-and-drop drops here). Refuses a busy teacher or room in that period. */
  async setSlot(p: Principal, sectionId: string, input: z.infer<typeof zSlotSet>) {
    const tx = this.db.tx;
    const year = await this.year(tx, p);
    const section = await tx.section.findFirst({ where: { id: sectionId, academicYearId: year.id }, include: { class: true } });
    if (!section) throw notFound('section');
    const period = await tx.period.findFirst({ where: { id: input.periodId, schedule: { academicYearId: year.id } }, include: { schedule: true } });
    if (!period) throw notFound('period');
    if (period.isBreak) throw new AppError('VALIDATION_FAILED', { reason: 'break_period' });
    if (!period.schedule.days.includes(input.day)) throw new AppError('VALIDATION_FAILED', { reason: 'not_a_working_day' });
    const where = { sectionId_day_periodId: { sectionId, day: input.day, periodId: input.periodId } };
    if (!input.subjectId && !input.teacherMembershipId) {
      await tx.timetableSlot.deleteMany({ where: { sectionId, day: input.day, periodId: input.periodId } });
      return { cleared: true };
    }
    if (input.subjectId && !(await tx.classSubject.findFirst({ where: { classId: section.classId, subjectId: input.subjectId } }))) throw notFound('subject');
    if (input.teacherMembershipId) {
      const teacher = await tx.membership.findFirst({ where: { id: input.teacherMembershipId, organizationId: p.organizationId, branchId: year.branchId, status: 'active' } });
      if (!teacher) throw notFound('teacher');
      const busy = await tx.timetableSlot.findFirst({ where: { academicYearId: year.id, teacherMembershipId: input.teacherMembershipId, day: input.day, periodId: input.periodId, NOT: { sectionId } } });
      if (busy) {
        const other = await tx.section.findUniqueOrThrow({ where: { id: busy.sectionId }, include: { class: true } });
        throw new AppError('TIMETABLE_CLASH', { kind: 'teacher', with: `${other.class.name}-${other.name}` });
      }
    }
    const room = input.room ?? null;
    if (room) {
      const busy = await tx.timetableSlot.findFirst({ where: { academicYearId: year.id, room: { equals: room, mode: 'insensitive' }, day: input.day, periodId: input.periodId, NOT: { sectionId } } });
      if (busy) {
        const other = await tx.section.findUniqueOrThrow({ where: { id: busy.sectionId }, include: { class: true } });
        throw new AppError('TIMETABLE_CLASH', { kind: 'room', with: `${other.class.name}-${other.name}` });
      }
    }
    const data = { subjectId: input.subjectId ?? null, teacherMembershipId: input.teacherMembershipId ?? null, room };
    const slot = await tx.timetableSlot.upsert({ where, create: { organizationId: p.organizationId, branchId: year.branchId, academicYearId: year.id, sectionId, day: input.day, periodId: input.periodId, ...data }, update: data });
    return { id: slot.id };
  }

  /** A teacher's week, derived from section timetables, plus today's substitutions (FR-TTB-01, FR-STF-04). */
  async mine(p: Principal, dateStr?: string) {
    const tx = this.db.tx;
    const year = await tx.academicYear.findFirst({ where: { branchId: p.branchId ?? undefined, isCurrent: true } });
    if (!year || !p.branchId) return { schedule: null, slots: [], substitutions: [] };
    const branch = await tx.branch.findUniqueOrThrow({ where: { id: p.branchId } });
    const date = dateStr ? parseIsoDate(dateStr) : todayIn(branch.timezone);
    const [schedule, slots, subs] = await Promise.all([
      this.schedule(p),
      tx.timetableSlot.findMany({ where: { academicYearId: year.id, teacherMembershipId: p.membershipId } }),
      tx.substitution.findMany({ where: { date, substituteMembershipId: p.membershipId } }),
    ]);
    const subSlots = subs.length ? await tx.timetableSlot.findMany({ where: { id: { in: subs.map((s) => s.slotId) } } }) : [];
    const sectionIds = [...new Set([...slots, ...subSlots].map((s) => s.sectionId))];
    const subjectIds = [...new Set([...slots, ...subSlots].map((s) => s.subjectId).filter((x): x is string => !!x))];
    const [sections, subjects] = await Promise.all([
      tx.section.findMany({ where: { id: { in: sectionIds } }, include: { class: true } }),
      tx.subject.findMany({ where: { id: { in: subjectIds } } }),
    ]);
    const label = (id: string) => { const s = sections.find((x) => x.id === id); return s ? `${s.class.name}-${s.name}` : ''; };
    return {
      date: isoDate(date), today: weekday(date), schedule,
      slots: slots.map((s) => ({ day: s.day, periodId: s.periodId, section: label(s.sectionId), subject: subjects.find((x) => x.id === s.subjectId)?.name ?? null, room: s.room })),
      substitutions: subs.map((s) => { const slot = subSlots.find((x) => x.id === s.slotId); return { periodId: s.periodId, section: slot ? label(slot.sectionId) : '', subject: subjects.find((x) => x.id === slot?.subjectId)?.name ?? null }; }),
    };
  }

  /** Family view: the timetable of a child's current section. */
  async student(p: Principal, studentId: string) {
    const tx = this.db.tx;
    await this.scope.assertStudent(tx, p, studentId);
    const en = await tx.enrolment.findFirst({ where: { studentId, status: 'active' }, orderBy: { createdAt: 'desc' } });
    if (!en) throw notFound('enrolment');
    const s = await tx.bellSchedule.findFirst({ where: { academicYearId: en.academicYearId }, include: { periods: { orderBy: { order: 'asc' } } } });
    const slots = await tx.timetableSlot.findMany({ where: { sectionId: en.sectionId } });
    const subjects = await tx.subject.findMany({ where: { id: { in: slots.map((x) => x.subjectId).filter((x): x is string => !!x) } } });
    const names = await this.memberNames(tx, slots.map((x) => x.teacherMembershipId).filter((x): x is string => !!x));
    return {
      schedule: s ? { days: s.days, periods: s.periods.map((x) => ({ id: x.id, name: x.name, startTime: x.startTime, endTime: x.endTime, isBreak: x.isBreak })) } : null,
      slots: slots.map((x) => ({ day: x.day, periodId: x.periodId, subject: subjects.find((y) => y.id === x.subjectId)?.name ?? null, teacher: x.teacherMembershipId ? (names.get(x.teacherMembershipId) ?? null) : null, room: x.room })),
    };
  }
}
