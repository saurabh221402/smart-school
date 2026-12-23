import { Injectable } from '@nestjs/common';
import {
  type AttendanceMode,
  type AttendanceStatus,
  attendanceModeOn,
  attendancePct,
  deriveDailyStatus,
  isoDate,
  type MarkAttendance,
  parseIsoDate,
  resolveSetting,
  todayIn,
} from '@smartschool/contracts';
import { closeActions, enqueueMessages, guardianRecipients, isWorkingDay, settingLayers, type Tx } from '@smartschool/db';
import { AuditService } from '../../common/audit/audit.service';
import { requireBranch } from '../../common/auth/principal.decorator';
import type { Principal } from '../../common/context/request-context';
import { Db } from '../../common/db/db.service';
import { AppError, notFound } from '../../common/errors/app-error';

type Counts = Record<AttendanceStatus, number>;
const zeroCounts = (): Counts => ({ present: 0, absent: 0, late: 0, half_day: 0, on_leave: 0 });
/** ISO weekday 1 = Monday … 7 = Sunday, as the bell schedule stores it. */
const weekday = (d: Date) => ((d.getUTCDay() + 6) % 7) + 1;

export interface SlotInfo { slot: string; label: string; time: string | null; subject: string | null; teacherMembershipId: string | null; substituteMembershipId: string | null }

/**
 * FR-ATT-00 twice-daily and period-wise marking (R3 UI). Each part is its own session
 * (`am`/`pm` or `p:<periodId>`); after every save the official `day` session is re-derived from
 * the parts by the school's rule, so reports, alerts and analytics keep reading one daily record.
 */
@Injectable()
export class PeriodAttendanceService {
  constructor(private readonly db: Db, private readonly audit: AuditService) {}

  async modeFor(tx: Tx, organizationId: string, branchId: string, date: Date): Promise<{ mode: AttendanceMode; minPct: number }> {
    const layers = await settingLayers(tx, organizationId, branchId);
    const mode = attendanceModeOn(resolveSetting('attendance.mode', layers) as AttendanceMode, resolveSetting('attendance.modeFrom', layers) as string, isoDate(date));
    return { mode, minPct: mode === 'twice_daily' ? 100 : (resolveSetting('attendance.periodPresentPct', layers) as number) };
  }

  /** The parts of a section's day: morning/afternoon, or the timetabled teaching periods of that weekday. */
  async slotsFor(tx: Tx, section: { id: string; academicYearId: string; branchId: string }, date: Date, mode: AttendanceMode): Promise<SlotInfo[]> {
    if (mode === 'daily') return [];
    if (mode === 'twice_daily') return (['am', 'pm'] as const).map((slot) => ({ slot, label: slot, time: null, subject: null, teacherMembershipId: null, substituteMembershipId: null }));
    const day = weekday(date);
    const schedule = await tx.bellSchedule.findFirst({ where: { academicYearId: section.academicYearId, days: { has: day } }, include: { periods: { where: { isBreak: false }, orderBy: { order: 'asc' } } } });
    if (!schedule) return [];
    const cells = await tx.timetableSlot.findMany({ where: { sectionId: section.id, day, periodId: { in: schedule.periods.map((p) => p.id) } } });
    const subs = await tx.substitution.findMany({ where: { date, slotId: { in: cells.map((c) => c.id) } } });
    const subjects = await tx.subject.findMany({ where: { id: { in: cells.flatMap((c) => (c.subjectId ? [c.subjectId] : [])) } }, select: { id: true, name: true } });
    return schedule.periods.map((p) => {
      const cell = cells.find((c) => c.periodId === p.id);
      return {
        slot: `p:${p.id}`, label: p.name, time: `${p.startTime}–${p.endTime}`,
        subject: subjects.find((s) => s.id === cell?.subjectId)?.name ?? null,
        teacherMembershipId: cell?.teacherMembershipId ?? null,
        substituteMembershipId: subs.find((s) => s.slotId === cell?.id)?.substituteMembershipId ?? null,
      };
    });
  }

  /** Scope B marks any part; a teacher marks the periods they teach (or cover) and, as class teacher, any part of their class. */
  canMarkSlot(p: Principal, slot: SlotInfo, isClassTeacher: boolean) {
    const scope = p.permissions.get('attendance.mark');
    if (scope === 'B' || scope === 'O') return true;
    if (scope !== 'A') return false;
    if (isClassTeacher) return true;
    return slot.substituteMembershipId ? slot.substituteMembershipId === p.membershipId : slot.teacherMembershipId === p.membershipId;
  }

  private async context(tx: Tx, p: Principal, sectionId: string, dateStr: string | undefined) {
    const branchId = requireBranch(p);
    const branch = await tx.branch.findUniqueOrThrow({ where: { id: branchId } });
    const today = todayIn(branch.timezone);
    const date = dateStr ? parseIsoDate(dateStr) : today;
    const section = await tx.section.findFirst({ where: { id: sectionId, branchId }, include: { class: true } });
    if (!section) throw notFound('section');
    const { mode, minPct } = await this.modeFor(tx, p.organizationId, branchId, date);
    const slots = await this.slotsFor(tx, section, date, mode);
    const isClassTeacher = !!(await tx.teacherAssignment.findFirst({ where: { membershipId: p.membershipId, sectionId, isClassTeacher: true } }));
    return { branch, today, date, section, mode, minPct, slots, isClassTeacher };
  }

  /** Parts of the day with their marked state, for the section page and the teacher's list. */
  async overview(tx: Tx, p: Principal, section: { id: string; academicYearId: string; branchId: string }, date: Date, mode: AttendanceMode) {
    const slots = await this.slotsFor(tx, section, date, mode);
    const sessions = await tx.attendanceSession.findMany({ where: { sectionId: section.id, date, slot: { in: slots.map((s) => s.slot) } }, select: { slot: true, updatedAt: true } });
    const isClassTeacher = !!(await tx.teacherAssignment.findFirst({ where: { membershipId: p.membershipId, sectionId: section.id, isClassTeacher: true } }));
    return slots.map((s) => ({ ...s, marked: sessions.some((x) => x.slot === s.slot), canMark: this.canMarkSlot(p, s, isClassTeacher) }));
  }

  async roster(p: Principal, sectionId: string, dateStr: string | undefined, slot: string) {
    const tx = this.db.tx;
    const c = await this.context(tx, p, sectionId, dateStr);
    if (c.mode === 'daily') throw new AppError('CONFLICT', { reason: 'mode_daily' });
    const info = c.slots.find((s) => s.slot === slot);
    if (!info) throw notFound('slot');
    const canMark = this.canMarkSlot(p, info, c.isClassTeacher);
    if (!canMark && p.permissions.get('attendance.view') === 'A') {
      const assigned = await tx.teacherAssignment.findFirst({ where: { membershipId: p.membershipId, sectionId } });
      if (!assigned) throw notFound('section');
    }
    const layers = await settingLayers(tx, p.organizationId, c.branch.id);
    const working = await isWorkingDay(tx, c.branch.id, c.date, resolveSetting('attendance.weeklyOffDays', layers));
    const enrolments = await tx.enrolment.findMany({ where: { sectionId, status: 'active', student: { status: 'active' } }, include: { student: { select: { firstName: true, middleName: true, lastName: true } } }, orderBy: [{ rollNo: 'asc' }] });
    const session = await tx.attendanceSession.findUnique({ where: { sectionId_date_slot: { sectionId, date: c.date, slot } }, include: { marks: true } });
    const leaves = await tx.studentLeaveRequest.findMany({ where: { studentId: { in: enrolments.map((e) => e.studentId) }, status: 'approved', fromDate: { lte: c.date }, toDate: { gte: c.date } }, select: { studentId: true } });
    const onLeave = new Set(leaves.map((l) => l.studentId));
    const markBy = new Map(session?.marks.map((m) => [m.studentId, m.status]));
    const editableDay = c.date.getTime() === c.today.getTime() || (c.date < c.today && p.permissions.get('attendance.mark') === 'B');
    return {
      date: isoDate(c.date), mode: c.mode, slot, slotLabel: info.label, slotTime: info.time, subject: info.subject,
      section: { id: c.section.id, label: `${c.section.class.name}-${c.section.name}` },
      workingDay: working, holiday: null, editable: canMark && working && editableDay,
      session: session ? { markedAt: session.updatedAt, markedBy: null } : null,
      students: enrolments.map((e) => ({
        id: e.studentId, rollNo: e.rollNo, name: [e.student.firstName, e.student.middleName, e.student.lastName].filter(Boolean).join(' '),
        status: (markBy.get(e.studentId) ?? (onLeave.has(e.studentId) ? 'on_leave' : 'present')) as AttendanceStatus, approvedLeave: onLeave.has(e.studentId),
      })),
    };
  }

  async mark(p: Principal, sectionId: string, dateStr: string | undefined, slot: string, body: MarkAttendance) {
    const tx = this.db.tx;
    const c = await this.context(tx, p, sectionId, dateStr);
    if (c.mode === 'daily') throw new AppError('CONFLICT', { reason: 'mode_daily' });
    const info = c.slots.find((s) => s.slot === slot);
    if (!info) throw notFound('slot');
    if (!this.canMarkSlot(p, info, c.isClassTeacher)) throw notFound('slot');
    const year = await tx.academicYear.findUniqueOrThrow({ where: { id: c.section.academicYearId } });
    if (year.status === 'closed') throw new AppError('ACADEMIC_YEAR_CLOSED');
    const layers = await settingLayers(tx, p.organizationId, c.branch.id);
    if (!(await isWorkingDay(tx, c.branch.id, c.date, resolveSetting('attendance.weeklyOffDays', layers)))) throw new AppError('HOLIDAY_NO_ATTENDANCE');
    if (c.date > c.today) throw new AppError('VALIDATION_FAILED', { reason: 'future_date' });
    const clientAt = body.clientMarkedAt ? new Date(body.clientMarkedAt) : null;
    const onTheDay = !!clientAt && clientAt <= new Date() && isoDate(todayIn(c.branch.timezone, clientAt)) === isoDate(c.date);
    if (c.date < c.today && !onTheDay && p.permissions.get('attendance.mark') !== 'B') throw new AppError('ATTENDANCE_EDIT_WINDOW_CLOSED');

    const roster = await tx.enrolment.findMany({ where: { sectionId, status: 'active', student: { status: 'active' } }, select: { studentId: true } });
    const ids = new Set(roster.map((r) => r.studentId));
    const status = new Map<string, AttendanceStatus>([...ids].map((id) => [id, 'present']));
    for (const s of ['on_leave', 'half_day', 'late', 'absent'] as const) {
      for (const id of body[s]) {
        if (!ids.has(id)) throw new AppError('VALIDATION_FAILED', { reason: 'student_not_in_section', studentId: id });
        status.set(id, s);
      }
    }
    const existing = await tx.attendanceSession.findUnique({ where: { sectionId_date_slot: { sectionId, date: c.date, slot } } });
    if (clientAt && existing && existing.updatedAt > clientAt) {
      await this.audit.record({ action: 'attendance.offline_conflict', entityType: 'attendance_session', entityId: existing.id, after: { slot, clientMarkedAt: body.clientMarkedAt, kept: 'server' } });
      return { sessionId: existing.id, conflict: true, counts: zeroCounts(), pct: null, notified: 0 };
    }
    const session = existing
      ? await tx.attendanceSession.update({ where: { id: existing.id }, data: { markedBy: p.membershipId, markedAt: clientAt ?? new Date() } })
      : await tx.attendanceSession.create({ data: { organizationId: p.organizationId, branchId: c.branch.id, academicYearId: year.id, sectionId, date: c.date, slot, markedBy: p.membershipId, ...(clientAt ? { markedAt: clientAt } : {}) } });
    await tx.attendanceMark.deleteMany({ where: { sessionId: session.id } });
    await tx.attendanceMark.createMany({ data: [...status].map(([studentId, st]) => ({ organizationId: p.organizationId, sessionId: session.id, studentId, status: st })) });

    const notified = await this.deriveDay(tx, p, c, year.id, [...status].filter(([, st]) => st === 'absent').map(([id]) => id));
    const counts = zeroCounts();
    for (const st of status.values()) counts[st]++;
    await this.audit.record({ action: existing ? 'attendance.edit' : 'attendance.mark', entityType: 'attendance_session', entityId: session.id, after: { sectionId, date: isoDate(c.date), slot, counts } });
    return { sessionId: session.id, counts, pct: attendancePct(counts), notified };
  }

  /**
   * Rebuilds the `day` session from all parts marked so far. Students absent in a part who have not
   * been alerted today get the absence alert (on the day only).
   */
  private async deriveDay(tx: Tx, p: Principal, c: Awaited<ReturnType<PeriodAttendanceService['context']>>, yearId: string, absentNow: string[]) {
    const parts = await tx.attendanceSession.findMany({ where: { sectionId: c.section.id, date: c.date, slot: { in: c.slots.map((s) => s.slot) } }, include: { marks: true } });
    const byStudent = new Map<string, AttendanceStatus[]>();
    for (const part of parts) for (const m of part.marks) byStudent.set(m.studentId, [...(byStudent.get(m.studentId) ?? []), m.status as AttendanceStatus]);
    let day = await tx.attendanceSession.findUnique({ where: { sectionId_date_slot: { sectionId: c.section.id, date: c.date, slot: 'day' } }, include: { marks: true } });
    if (!day) day = await tx.attendanceSession.create({ data: { organizationId: p.organizationId, branchId: c.branch.id, academicYearId: yearId, sectionId: c.section.id, date: c.date, slot: 'day', markedBy: p.membershipId }, include: { marks: true } });
    else await tx.attendanceSession.update({ where: { id: day.id }, data: { markedBy: p.membershipId, markedAt: new Date() } });
    const counts = zeroCounts();
    for (const [studentId, sts] of byStudent) {
      const derived = deriveDailyStatus(sts, c.minPct)!;
      counts[derived]++;
      const prev = day.marks.find((m) => m.studentId === studentId);
      if (!prev) await tx.attendanceMark.create({ data: { organizationId: p.organizationId, sessionId: day.id, studentId, status: derived } });
      else if (prev.status !== derived) await tx.attendanceMark.update({ where: { id: prev.id }, data: { status: derived } });
    }
    let notified = 0;
    if (c.date.getTime() === c.today.getTime() && absentNow.length) {
      const fresh = await tx.attendanceMark.findMany({ where: { sessionId: day.id, studentId: { in: absentNow }, alertedAt: null } });
      if (fresh.length) {
        const org = await tx.organization.findUniqueOrThrow({ where: { id: p.organizationId }, select: { name: true } });
        const names = await tx.student.findMany({ where: { id: { in: fresh.map((f) => f.studentId) } }, select: { id: true, firstName: true } });
        const recipients = await guardianRecipients(tx, fresh.map((f) => f.studentId));
        const dateLabel = isoDate(c.date).split('-').reverse().join('-');
        for (const f of fresh) {
          notified += await enqueueMessages(tx, {
            organizationId: p.organizationId, branchId: c.branch.id, templateKey: 'absence_alert',
            params: { student: names.find((n) => n.id === f.studentId)?.firstName ?? '', date: dateLabel, school: org.name },
            recipients: recipients.get(f.studentId) ?? [], idempotencyPrefix: `absent:${day.id}:${f.studentId}`,
          });
        }
        await tx.attendanceMark.updateMany({ where: { id: { in: fresh.map((f) => f.id) } }, data: { alertedAt: new Date() } });
      }
    }
    await closeActions(tx, { entityType: 'section', entityId: c.section.id, type: 'attendance_not_marked' }, p.membershipId);
    await tx.outbox.create({ data: { organizationId: p.organizationId, branchId: c.branch.id, eventType: 'attendance.marked', payload: { sessionId: day.id, sectionId: c.section.id, date: isoDate(c.date), counts } } });
    return notified;
  }

  /** A teacher's periods to mark today (their timetable plus cover), with the marked state. */
  async myPeriods(p: Principal, dateStr?: string) {
    const tx = this.db.tx;
    const branchId = requireBranch(p);
    const branch = await tx.branch.findUniqueOrThrow({ where: { id: branchId } });
    const date = dateStr ? parseIsoDate(dateStr) : todayIn(branch.timezone);
    const { mode } = await this.modeFor(tx, p.organizationId, branchId, date);
    if (mode !== 'period_wise') return { date: isoDate(date), mode, periods: [] };
    const day = weekday(date);
    const subs = await tx.substitution.findMany({ where: { date, substituteMembershipId: p.membershipId } });
    const mine = await tx.timetableSlot.findMany({ where: { branchId, day, OR: [{ teacherMembershipId: p.membershipId }, { id: { in: subs.map((s) => s.slotId) } }] } });
    const coveredAway = new Set((await tx.substitution.findMany({ where: { date, slotId: { in: mine.map((m) => m.id) }, absentMembershipId: p.membershipId } })).map((s) => s.slotId));
    const cells = mine.filter((m) => !coveredAway.has(m.id));
    const [periods, sections, subjects, sessions] = await Promise.all([
      tx.period.findMany({ where: { id: { in: cells.map((c) => c.periodId) } } }),
      tx.section.findMany({ where: { id: { in: cells.map((c) => c.sectionId) } }, include: { class: true } }),
      tx.subject.findMany({ where: { id: { in: cells.flatMap((c) => (c.subjectId ? [c.subjectId] : [])) } }, select: { id: true, name: true } }),
      tx.attendanceSession.findMany({ where: { date, sectionId: { in: cells.map((c) => c.sectionId) }, slot: { in: cells.map((c) => `p:${c.periodId}`) } }, select: { sectionId: true, slot: true } }),
    ]);
    return {
      date: isoDate(date), mode,
      periods: cells
        .map((c) => {
          const per = periods.find((x) => x.id === c.periodId)!;
          const sec = sections.find((x) => x.id === c.sectionId)!;
          return { sectionId: c.sectionId, section: `${sec.class.name}-${sec.name}`, slot: `p:${c.periodId}`, period: per.name, order: per.order, time: `${per.startTime}–${per.endTime}`, subject: subjects.find((s) => s.id === c.subjectId)?.name ?? null, cover: subs.some((s) => s.slotId === c.id), marked: sessions.some((s) => s.sectionId === c.sectionId && s.slot === `p:${c.periodId}`) };
        })
        .sort((a, b) => a.order - b.order),
    };
  }
}
