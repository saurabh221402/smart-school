import { Injectable } from '@nestjs/common';
import { ATTENDANCE_STATUSES, attendancePct, type AttendanceStatus, isoDate, type MarkAttendance, parseIsoDate, resolveSetting, todayIn } from '@smartschool/contracts';
import { closeActions, enqueueMessages, guardianRecipients, isWorkingDay, openAction, settingLayers, type Tx } from '@smartschool/db';
import { AuditService } from '../../common/audit/audit.service';
import { requireBranch } from '../../common/auth/principal.decorator';
import { ScopeService } from '../../common/auth/scope.service';
import type { Principal } from '../../common/context/request-context';
import { Db } from '../../common/db/db.service';
import { AppError, notFound } from '../../common/errors/app-error';
import { PeriodAttendanceService } from './period-attendance.service';

type Counts = Record<AttendanceStatus, number>;
const zeroCounts = (): Counts => ({ present: 0, absent: 0, late: 0, half_day: 0, on_leave: 0 });

/** Daily attendance (FR-ATT-00..07). Data model supports slots; the UI ships daily mode. */
@Injectable()
export class AttendanceService {
  constructor(private readonly db: Db, private readonly scope: ScopeService, private readonly audit: AuditService, private readonly periods: PeriodAttendanceService) {}

  private async branchCtx(tx: Tx, p: Principal) {
    const branchId = requireBranch(p);
    const branch = await tx.branch.findUniqueOrThrow({ where: { id: branchId } });
    const layers = await settingLayers(tx, p.organizationId, branchId);
    return { branch, layers, today: todayIn(branch.timezone) };
  }

  /** Sections this person marks: class-teacher sections (scope A) or every section (scope B). */
  private async markableSectionIds(tx: Tx, p: Principal, yearId: string): Promise<string[] | null> {
    const scope = p.permissions.get('attendance.mark');
    if (!scope) return [];
    if (scope === 'A') return this.scope.classTeacherSectionIds(tx, p);
    void yearId;
    return null; // all sections in the branch
  }

  private async viewableSectionIds(tx: Tx, p: Principal): Promise<string[] | null> {
    const scope = p.permissions.get('attendance.view');
    if (!scope || scope === 'S') throw new AppError('FORBIDDEN');
    if (scope === 'A') return this.scope.assignedSectionIds(tx, p);
    return null;
  }

  async sections(p: Principal, dateStr?: string) {
    const tx = this.db.tx;
    const { branch, today } = await this.branchCtx(tx, p);
    const date = dateStr ? parseIsoDate(dateStr) : today;
    const year = await tx.academicYear.findFirst({ where: { branchId: branch.id, isCurrent: true } });
    if (!year) return { date: isoDate(date), sections: [] };
    const { mode } = await this.periods.modeFor(tx, p.organizationId, branch.id, date);
    let allowed = p.permissions.has('attendance.mark') ? await this.markableSectionIds(tx, p, year.id) : await this.viewableSectionIds(tx, p);
    if (allowed && mode === 'period_wise') {
      // FR-ATT-00: subject teachers also see the sections they teach that day.
      const mine = await this.periods.myPeriods(p, isoDate(date));
      allowed = [...new Set([...allowed, ...mine.periods.map((x) => x.sectionId)])];
    }
    const sections = await tx.section.findMany({
      where: { academicYearId: year.id, ...(allowed ? { id: { in: allowed } } : {}) },
      include: { class: true, _count: { select: { enrolments: { where: { status: 'active' } } } } },
      orderBy: [{ class: { order: 'asc' } }, { name: 'asc' }],
    });
    const sessions = await tx.attendanceSession.findMany({
      where: { sectionId: { in: sections.map((s) => s.id) }, date, slot: 'day' },
      include: { marks: { select: { status: true } } },
    });
    const bySection = new Map(sessions.map((s) => [s.sectionId, s]));
    return {
      date: isoDate(date),
      mode,
      sections: sections.map((s) => {
        const session = bySection.get(s.id);
        const counts = zeroCounts();
        for (const m of session?.marks ?? []) counts[m.status]++;
        return {
          sectionId: s.id,
          label: `${s.class.name}${s.class.stream !== 'none' ? ` ${s.class.stream}` : ''}-${s.name}`,
          students: s._count.enrolments,
          marked: !!session,
          markedAt: session?.updatedAt ?? null,
          counts,
          pct: session ? attendancePct(counts) : null,
        };
      }),
    };
  }

  private async sectionFor(tx: Tx, p: Principal, sectionId: string, forMarking: boolean) {
    const section = await tx.section.findFirst({ where: { id: sectionId, branchId: requireBranch(p) }, include: { class: true } });
    if (!section) throw notFound('section');
    const allowed = forMarking ? await this.markableSectionIds(tx, p, section.academicYearId) : await this.viewableSectionIds(tx, p);
    if (allowed && !allowed.includes(sectionId)) throw notFound('section');
    return section;
  }

  /** Students of the section on that date, with saved marks or defaults (approved leave → on leave). */
  async roster(p: Principal, sectionId: string, dateStr?: string) {
    const tx = this.db.tx;
    const { branch, layers, today } = await this.branchCtx(tx, p);
    const date = dateStr ? parseIsoDate(dateStr) : today;
    const canMark = p.permissions.has('attendance.mark');
    const section = await this.sectionFor(tx, p, sectionId, canMark);
    const working = await isWorkingDay(tx, branch.id, date, resolveSetting('attendance.weeklyOffDays', layers));
    const holiday = await tx.holiday.findFirst({ where: { branchId: branch.id, date, type: 'holiday' } });
    const enrolments = await tx.enrolment.findMany({
      where: { sectionId, status: 'active', student: { status: 'active' } },
      include: { student: { select: { id: true, firstName: true, middleName: true, lastName: true, photoFileId: true } } },
      orderBy: [{ rollNo: 'asc' }],
    });
    const session = await tx.attendanceSession.findUnique({ where: { sectionId_date_slot: { sectionId, date, slot: 'day' } }, include: { marks: true } });
    const markBy = new Map(session?.marks.map((m) => [m.studentId, m.status]));
    const leaves = await tx.studentLeaveRequest.findMany({
      where: { studentId: { in: enrolments.map((e) => e.studentId) }, status: 'approved', fromDate: { lte: date }, toDate: { gte: date } },
      select: { studentId: true },
    });
    const onLeave = new Set(leaves.map((l) => l.studentId));
    const markedBy = session ? await tx.membership.findUnique({ where: { id: session.markedBy }, include: { user: { select: { name: true } } } }) : null;
    const { mode } = await this.periods.modeFor(tx, p.organizationId, branch.id, date);
    const parts = mode === 'daily' ? [] : await this.periods.overview(tx, p, section, date, mode);
    return {
      date: isoDate(date),
      mode,
      parts,
      section: { id: section.id, label: `${section.class.name}-${section.name}` },
      workingDay: working,
      holiday: holiday?.name ?? null,
      // In twice-daily and period-wise modes the day is derived from its parts and not marked directly.
      editable: mode === 'daily' && canMark && working && this.canEdit(p, date, today, !!session),
      session: session ? { markedAt: session.updatedAt, markedBy: markedBy?.user.name ?? null } : null,
      students: enrolments.map((e) => ({
        id: e.studentId,
        rollNo: e.rollNo,
        name: [e.student.firstName, e.student.middleName, e.student.lastName].filter(Boolean).join(' '),
        status: (markBy.get(e.studentId) ?? (onLeave.has(e.studentId) ? 'on_leave' : 'present')) as AttendanceStatus,
        approvedLeave: onLeave.has(e.studentId),
      })),
    };
  }

  /** FR-ATT-04: teachers mark and edit only today; principals and office (scope B) may edit past days. */
  private canEdit(p: Principal, date: Date, today: Date, _exists: boolean): boolean {
    if (date.getTime() > today.getTime()) return false;
    if (date.getTime() === today.getTime()) return true;
    return p.permissions.get('attendance.mark') === 'B';
  }

  /** FR-ATT-01/03/04: save marks; alert guardians of new absentees; correction within the window. */
  async mark(p: Principal, sectionId: string, dateStr: string | undefined, body: MarkAttendance) {
    const tx = this.db.tx;
    const { branch, layers, today } = await this.branchCtx(tx, p);
    const date = dateStr ? parseIsoDate(dateStr) : today;
    const section = await this.sectionFor(tx, p, sectionId, true);
    const year = await tx.academicYear.findUniqueOrThrow({ where: { id: section.academicYearId } });
    if (year.status === 'closed') throw new AppError('ACADEMIC_YEAR_CLOSED');
    if (date < year.startsOn || date > year.endsOn) throw new AppError('VALIDATION_FAILED', { reason: 'outside_academic_year' });
    if (!(await isWorkingDay(tx, branch.id, date, resolveSetting('attendance.weeklyOffDays', layers)))) throw new AppError('HOLIDAY_NO_ATTENDANCE');
    if (date > today) throw new AppError('VALIDATION_FAILED', { reason: 'future_date' });
    if ((await this.periods.modeFor(tx, p.organizationId, branch.id, date)).mode !== 'daily') throw new AppError('CONFLICT', { reason: 'mark_by_period' });
    const existing = await tx.attendanceSession.findUnique({ where: { sectionId_date_slot: { sectionId, date, slot: 'day' } }, include: { marks: true } });
    // FR-ATT-02 offline sync: a save made on the day (on the phone) may arrive later.
    const clientAt = body.clientMarkedAt ? new Date(body.clientMarkedAt) : null;
    const markedOnTheDay = !!clientAt && clientAt <= new Date() && isoDate(todayIn(branch.timezone, clientAt)) === isoDate(date);
    if (!this.canEdit(p, date, markedOnTheDay ? date : today, !!existing)) throw new AppError('ATTENDANCE_EDIT_WINDOW_CLOSED');
    // Last write wins: an offline save older than what is already stored is dropped, and recorded.
    if (clientAt && existing && existing.updatedAt > clientAt) {
      await this.audit.record({ action: 'attendance.offline_conflict', entityType: 'attendance_session', entityId: existing.id, after: { clientMarkedAt: body.clientMarkedAt, serverUpdatedAt: existing.updatedAt.toISOString(), kept: 'server' } });
      const counts = zeroCounts();
      for (const m of existing.marks) counts[m.status as AttendanceStatus]++;
      return { sessionId: existing.id, counts, pct: attendancePct(counts), notified: 0, corrected: 0, conflict: true };
    }

    const roster = await tx.enrolment.findMany({ where: { sectionId, status: 'active', student: { status: 'active' } }, select: { studentId: true } });
    const ids = new Set(roster.map((r) => r.studentId));
    const status = new Map<string, AttendanceStatus>();
    for (const id of ids) status.set(id, 'present');
    for (const s of ['on_leave', 'half_day', 'late', 'absent'] as const) {
      for (const id of body[s]) {
        if (!ids.has(id)) throw new AppError('VALIDATION_FAILED', { reason: 'student_not_in_section', studentId: id });
        status.set(id, s);
      }
    }

    const session = existing
      ? await tx.attendanceSession.update({ where: { id: existing.id }, data: { markedBy: p.membershipId, markedAt: clientAt ?? new Date() } })
      : await tx.attendanceSession.create({ data: { organizationId: p.organizationId, branchId: branch.id, academicYearId: year.id, sectionId, date, slot: 'day', markedBy: p.membershipId, ...(clientAt ? { markedAt: clientAt } : {}) } });

    const before = new Map(existing?.marks.map((m) => [m.studentId, m]));
    const correctionWindowMs = resolveSetting('attendance.correctionWindowMinutes', layers) * 60_000;
    const toCreate: Array<{ organizationId: string; sessionId: string; studentId: string; status: AttendanceStatus }> = [];
    const newlyAbsent: string[] = [];
    const corrected: string[] = [];
    const changes: Array<{ studentId: string; from: string; to: string }> = [];
    for (const [studentId, st] of status) {
      const prev = before.get(studentId);
      if (!prev) {
        toCreate.push({ organizationId: p.organizationId, sessionId: session.id, studentId, status: st });
        if (st === 'absent') newlyAbsent.push(studentId);
        continue;
      }
      if (prev.status === st) continue;
      changes.push({ studentId, from: prev.status, to: st });
      await tx.attendanceMark.update({ where: { id: prev.id }, data: { status: st } });
      if (st === 'absent' && !prev.alertedAt) newlyAbsent.push(studentId);
      if (prev.status === 'absent' && prev.alertedAt && st !== 'absent' && Date.now() - prev.alertedAt.getTime() <= correctionWindowMs) corrected.push(studentId);
    }
    if (toCreate.length) await tx.attendanceMark.createMany({ data: toCreate });

    // FR-ATT-03 alerts in the guardian's language, sent by the worker within seconds.
    const dateLabel = isoDate(date).split('-').reverse().join('-');
    const org = await tx.organization.findUniqueOrThrow({ where: { id: p.organizationId }, select: { name: true } });
    let notified = 0;
    const isToday = date.getTime() === today.getTime(); // late offline syncs do not alert parents a day later
    const names = await tx.student.findMany({ where: { id: { in: [...newlyAbsent, ...corrected] } }, select: { id: true, firstName: true } });
    const nameOf = new Map(names.map((n) => [n.id, n.firstName]));
    const recipients = await guardianRecipients(tx, [...newlyAbsent, ...corrected]);
    if (isToday) {
      for (const studentId of newlyAbsent) {
        notified += await enqueueMessages(tx, {
          organizationId: p.organizationId, branchId: branch.id, templateKey: 'absence_alert',
          params: { student: nameOf.get(studentId) ?? '', date: dateLabel, school: org.name },
          recipients: recipients.get(studentId) ?? [], idempotencyPrefix: `absent:${session.id}:${studentId}`,
        });
      }
      if (newlyAbsent.length) await tx.attendanceMark.updateMany({ where: { sessionId: session.id, studentId: { in: newlyAbsent } }, data: { alertedAt: new Date() } });
      for (const studentId of corrected) {
        await enqueueMessages(tx, {
          organizationId: p.organizationId, branchId: branch.id, templateKey: 'absence_correction',
          params: { student: nameOf.get(studentId) ?? '', date: dateLabel, school: org.name },
          recipients: recipients.get(studentId) ?? [], idempotencyPrefix: `corrected:${session.id}:${studentId}:${Date.now()}`,
        });
      }
    }

    await closeActions(tx, { entityType: 'section', entityId: sectionId, type: 'attendance_not_marked' }, p.membershipId);
    const counts = zeroCounts();
    for (const st of status.values()) counts[st]++;
    await tx.outbox.create({ data: { organizationId: p.organizationId, branchId: branch.id, eventType: 'attendance.marked', payload: { sessionId: session.id, sectionId, date: isoDate(date), counts } } });
    if (existing && changes.length) {
      await this.audit.record({ action: 'attendance.edit', entityType: 'attendance_session', entityId: session.id, before: { changes: changes.map((c) => ({ studentId: c.studentId, status: c.from })) }, after: { changes: changes.map((c) => ({ studentId: c.studentId, status: c.to })) } });
    } else if (!existing) {
      await this.audit.record({ action: 'attendance.mark', entityType: 'attendance_session', entityId: session.id, after: { sectionId, date: isoDate(date), counts, ...(clientAt ? { offline: true, clientMarkedAt: body.clientMarkedAt } : {}) } });
    }
    return { sessionId: session.id, counts, pct: attendancePct(counts), notified, corrected: corrected.length };
  }

  // ───────────── reports (FR-ATT-06) ─────────────

  async daily(p: Principal, dateStr?: string) {
    const data = await this.sections(p, dateStr);
    const totals = zeroCounts();
    for (const s of data.sections) for (const k of ATTENDANCE_STATUSES) totals[k] += s.counts[k];
    return { ...data, totals, pct: attendancePct(totals), marked: data.sections.filter((s) => s.marked).length, total: data.sections.length };
  }

  /** Monthly register: students × working days (printable). */
  async register(p: Principal, sectionId: string, month: string) {
    const tx = this.db.tx;
    if (!/^\d{4}-\d{2}$/.test(month)) throw new AppError('VALIDATION_FAILED', { reason: 'month' });
    const section = await this.sectionFor(tx, p, sectionId, false);
    const from = parseIsoDate(`${month}-01`);
    const to = new Date(Date.UTC(from.getUTCFullYear(), from.getUTCMonth() + 1, 0));
    const sessions = await tx.attendanceSession.findMany({ where: { sectionId, date: { gte: from, lte: to }, slot: 'day' }, include: { marks: true }, orderBy: { date: 'asc' } });
    const holidays = await tx.holiday.findMany({ where: { branchId: section.branchId, date: { gte: from, lte: to }, type: 'holiday' } });
    const enrolments = await tx.enrolment.findMany({ where: { sectionId }, include: { student: true }, orderBy: { rollNo: 'asc' } });
    const days = sessions.map((s) => isoDate(s.date));
    return {
      section: `${section.class.name}-${section.name}`,
      month,
      days,
      holidays: holidays.map((h) => ({ date: isoDate(h.date), name: h.name })),
      students: enrolments.map((e) => {
        const counts = zeroCounts();
        const cells = sessions.map((s) => {
          const st = s.marks.find((m) => m.studentId === e.studentId)?.status;
          if (st) counts[st]++;
          return st ?? null;
        });
        return { id: e.studentId, rollNo: e.rollNo, name: [e.student.firstName, e.student.lastName].filter(Boolean).join(' '), status: e.status, cells, counts, pct: attendancePct(counts) };
      }),
    };
  }

  /** One student's attendance (attendance.view: parents see own children). */
  async student(p: Principal, studentId: string) {
    const tx = this.db.tx;
    await this.scope.assertStudent(tx, p, studentId, 'attendance.view');
    const year = await tx.enrolment.findFirst({ where: { studentId }, orderBy: { createdAt: 'desc' }, select: { academicYearId: true } });
    const marks = await tx.attendanceMark.findMany({
      where: { studentId, session: year ? { academicYearId: year.academicYearId } : {} },
      include: { session: { select: { date: true } } },
    });
    const counts = zeroCounts();
    const months = new Map<string, Counts>();
    for (const m of marks) {
      counts[m.status]++;
      const key = isoDate(m.session.date).slice(0, 7);
      const c = months.get(key) ?? zeroCounts();
      c[m.status]++;
      months.set(key, c);
    }
    const recent = marks
      .filter((m) => m.status !== 'present')
      .sort((a, b) => b.session.date.getTime() - a.session.date.getTime())
      .slice(0, 15)
      .map((m) => ({ date: isoDate(m.session.date), status: m.status }));
    return {
      counts,
      pct: attendancePct(counts),
      days: marks.length,
      months: [...months.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([month, c]) => ({ month, pct: attendancePct(c), counts: c })),
      recent,
    };
  }

  /** Chronic absentees below the threshold (default from settings, 75%). */
  async chronic(p: Principal, thresholdParam?: number) {
    const tx = this.db.tx;
    const { branch, layers } = await this.branchCtx(tx, p);
    const threshold = thresholdParam ?? resolveSetting('attendance.chronicAbsenteeThresholdPct', layers);
    const year = await tx.academicYear.findFirst({ where: { branchId: branch.id, isCurrent: true } });
    if (!year) return { threshold, students: [] };
    const allowed = await this.viewableSectionIds(tx, p);
    const rows = await tx.$queryRaw<Array<{ studentId: string; total: number; score: number }>>`
      SELECT m.student_id AS "studentId", COUNT(*)::int AS total,
             SUM(CASE m.status WHEN 'present' THEN 1 WHEN 'late' THEN 1 WHEN 'half_day' THEN 0.5 ELSE 0 END)::float AS score
      FROM attendance_marks m JOIN attendance_sessions s ON s.id = m.session_id
      WHERE s.academic_year_id = ${year.id}::uuid AND s.branch_id = ${branch.id}::uuid
      GROUP BY m.student_id HAVING COUNT(*) >= 5`;
    const below = rows.map((r) => ({ ...r, pct: Math.round((r.score / r.total) * 1000) / 10 })).filter((r) => r.pct < threshold);
    const students = await tx.student.findMany({
      where: { id: { in: below.map((b) => b.studentId) }, status: 'active', ...(allowed ? { enrolments: { some: { sectionId: { in: allowed }, status: 'active' } } } : {}) },
      include: { enrolments: { where: { academicYearId: year.id }, include: { section: { include: { class: true } } } } },
    });
    const pctBy = new Map(below.map((b) => [b.studentId, b]));
    return {
      threshold,
      students: students
        .map((s) => ({
          id: s.id,
          name: [s.firstName, s.lastName].filter(Boolean).join(' '),
          section: s.enrolments[0] ? `${s.enrolments[0].section.class.name}-${s.enrolments[0].section.name}` : null,
          pct: pctBy.get(s.id)!.pct,
          days: pctBy.get(s.id)!.total,
        }))
        .sort((a, b) => a.pct - b.pct),
    };
  }

  // ───────────── student leave (FR-ATT-05) ─────────────

  async requestLeave(p: Principal, input: { studentId: string; fromDate: string; toDate: string; reason: string }) {
    const tx = this.db.tx;
    await this.scope.assertStudent(tx, p, input.studentId, 'leave.student.apply');
    const from = parseIsoDate(input.fromDate);
    const to = parseIsoDate(input.toDate);
    const overlap = await tx.studentLeaveRequest.findFirst({ where: { studentId: input.studentId, status: { in: ['pending', 'approved'] }, fromDate: { lte: to }, toDate: { gte: from } } });
    if (overlap) throw new AppError('CONFLICT', { reason: 'overlapping_leave' });
    const student = await tx.student.findUniqueOrThrow({ where: { id: input.studentId }, include: { enrolments: { where: { status: 'active' }, include: { section: { include: { assignments: { where: { isClassTeacher: true } }, class: true } } } } } });
    const req = await tx.studentLeaveRequest.create({
      data: { organizationId: p.organizationId, branchId: student.branchId, studentId: student.id, fromDate: from, toDate: to, reason: input.reason, requestedBy: p.userId },
    });
    const section = student.enrolments[0]?.section;
    const classTeacher = section?.assignments[0]?.membershipId;
    await openAction(tx, {
      organizationId: p.organizationId, branchId: student.branchId, type: 'student_leave', entityType: 'student_leave_request', entityId: req.id,
      dedupeKey: `leave:${req.id}`, ...(classTeacher ? { assigneeMembershipId: classTeacher } : { assigneeRole: 'principal' }),
      payload: { student: [student.firstName, student.lastName].filter(Boolean).join(' '), section: section ? `${section.class.name}-${section.name}` : null, from: input.fromDate, to: input.toDate, reason: input.reason },
    });
    await this.audit.record({ action: 'student_leave.request', entityType: 'student_leave_request', entityId: req.id, after: req, branchId: student.branchId });
    return req;
  }

  async listLeave(p: Principal, status?: string) {
    const tx = this.db.tx;
    const where: Record<string, unknown> = status && status !== 'all' ? { status } : {};
    if (p.permissions.has('leave.student.approve')) {
      const scope = p.permissions.get('leave.student.approve');
      const studentIds =
        scope === 'A'
          ? (await tx.enrolment.findMany({ where: { sectionId: { in: await this.scope.classTeacherSectionIds(tx, p) }, status: 'active' }, select: { studentId: true } })).map((e) => e.studentId)
          : null;
      Object.assign(where, { branchId: requireBranch(p), ...(studentIds ? { studentId: { in: studentIds } } : {}) });
    } else {
      const mine = await tx.student.findMany({ where: await this.scope.studentWhere(tx, p, 'leave.student.apply'), select: { id: true } });
      Object.assign(where, { studentId: { in: mine.map((s) => s.id) } });
    }
    const rows = await tx.studentLeaveRequest.findMany({ where, orderBy: { createdAt: 'desc' }, take: 100 });
    const students = await tx.student.findMany({ where: { id: { in: rows.map((r) => r.studentId) } }, select: { id: true, firstName: true, lastName: true } });
    const nameOf = new Map(students.map((s) => [s.id, [s.firstName, s.lastName].filter(Boolean).join(' ')]));
    return rows.map((r) => ({ ...r, fromDate: isoDate(r.fromDate), toDate: isoDate(r.toDate), studentName: nameOf.get(r.studentId) ?? '' }));
  }

  async decideLeave(p: Principal, id: string, decision: 'approve' | 'reject', comment?: string) {
    const tx = this.db.tx;
    const req = await tx.studentLeaveRequest.findFirst({ where: { id, branchId: requireBranch(p) } });
    if (!req) throw notFound('leave_request');
    if (p.permissions.get('leave.student.approve') === 'A') {
      const mine = await this.scope.classTeacherSectionIds(tx, p);
      const inMine = await tx.enrolment.findFirst({ where: { studentId: req.studentId, sectionId: { in: mine }, status: 'active' } });
      if (!inMine) throw notFound('leave_request');
    }
    if (req.status !== 'pending') throw new AppError('CONFLICT', { reason: 'already_decided' });
    const status = decision === 'approve' ? 'approved' : 'rejected';
    const after = await tx.studentLeaveRequest.update({ where: { id }, data: { status, decidedBy: p.membershipId, decidedAt: new Date(), comment: comment ?? null } });
    if (status === 'approved') {
      // Already-marked days in the range become "on leave".
      const sessions = await tx.attendanceSession.findMany({ where: { date: { gte: req.fromDate, lte: req.toDate }, marks: { some: { studentId: req.studentId } } }, select: { id: true } });
      await tx.attendanceMark.updateMany({ where: { sessionId: { in: sessions.map((s) => s.id) }, studentId: req.studentId }, data: { status: 'on_leave' } });
    }
    await closeActions(tx, { entityType: 'student_leave_request', entityId: id }, p.membershipId);
    const student = await tx.student.findUniqueOrThrow({ where: { id: req.studentId }, select: { firstName: true } });
    const recipients = (await guardianRecipients(tx, [req.studentId])).get(req.studentId) ?? [];
    await enqueueMessages(tx, {
      organizationId: p.organizationId, branchId: req.branchId, templateKey: status === 'approved' ? 'leave_approved' : 'leave_rejected',
      params: { student: student.firstName, from: isoDate(req.fromDate).split('-').reverse().join('-'), to: isoDate(req.toDate).split('-').reverse().join('-'), comment: comment ?? '' },
      recipients, idempotencyPrefix: `leave:${id}:${status}`,
    });
    await this.audit.record({ action: `student_leave.${status}`, entityType: 'student_leave_request', entityId: id, before: req, after });
    return { ...after, fromDate: isoDate(after.fromDate), toDate: isoDate(after.toDate) };
  }

  async cancelLeave(p: Principal, id: string) {
    const tx = this.db.tx;
    const req = await tx.studentLeaveRequest.findUnique({ where: { id } });
    if (!req || req.requestedBy !== p.userId) throw notFound('leave_request');
    if (req.status !== 'pending') throw new AppError('CONFLICT', { reason: 'already_decided' });
    await tx.studentLeaveRequest.update({ where: { id }, data: { status: 'cancelled' } });
    await closeActions(tx, { entityType: 'student_leave_request', entityId: id }, null, 'dismissed');
  }
}
