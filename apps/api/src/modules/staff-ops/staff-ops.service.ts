import { Injectable } from '@nestjs/common';
import {
  DEFAULT_LEAVE_TYPES, distanceMeters, isoDate, parseIsoDate, resolveSetting, todayIn,
  type zCheckIn, type zGeofence, type zLeaveApply, type zLeaveTypes, type zStaffMark, type zSubstitute,
} from '@smartschool/contracts';
import { closeActions, enqueueMessages, isWorkingDay, openAction, settingLayers, type Tx } from '@smartschool/db';
import type { z } from 'zod';
import { AuditService } from '../../common/audit/audit.service';
import { requireBranch } from '../../common/auth/principal.decorator';
import type { Principal } from '../../common/context/request-context';
import { Db } from '../../common/db/db.service';
import { AppError, notFound } from '../../common/errors/app-error';
import { weekday } from '../timetable/timetable.service';

const n = (v: unknown) => Number(v ?? 0);
const DAY = 86_400_000;

/** FR-STF-02 staff attendance, FR-STF-03 leave, FR-STF-04 substitutes. */
@Injectable()
export class StaffOpsService {
  constructor(private readonly db: Db, private readonly audit: AuditService) {}

  private async branch(tx: Tx, p: Principal) {
    const branch = await tx.branch.findUniqueOrThrow({ where: { id: requireBranch(p) } });
    const layers = await settingLayers(tx, p.organizationId, branch.id);
    return { branch, layers, today: todayIn(branch.timezone) };
  }

  /** The caller's own staff record in this branch. */
  private async me(tx: Tx, p: Principal) {
    const staff = await tx.staff.findFirst({ where: { branchId: requireBranch(p), status: 'active', OR: [{ membershipId: p.membershipId }, { userId: p.userId }] } });
    if (!staff) throw new AppError('NOT_FOUND', { entity: 'staff', reason: 'no_staff_record' });
    return staff;
  }

  // ───────────── attendance (FR-STF-02) ─────────────

  /** Self check-in from the phone; outside the geofence (or without location) is flagged, not blocked. */
  async checkIn(p: Principal, input: z.infer<typeof zCheckIn>) {
    const tx = this.db.tx;
    const { branch, layers, today } = await this.branch(tx, p);
    const staff = await this.me(tx, p);
    const existing = await tx.staffAttendance.findUnique({ where: { staffId_date: { staffId: staff.id, date: today } } });
    if (existing?.checkInAt) return this.view(existing);
    let distanceM: number | null = null;
    if (input.latitude !== undefined && input.longitude !== undefined && branch.latitude !== null && branch.longitude !== null) {
      distanceM = distanceMeters(input.latitude, input.longitude, n(branch.latitude), n(branch.longitude));
    }
    const radius = resolveSetting('staff.geofenceMeters', layers);
    const outside = branch.latitude !== null && (distanceM === null || distanceM > radius);
    const data = { status: 'present' as const, checkInAt: new Date(), latitude: input.latitude ?? null, longitude: input.longitude ?? null, distanceM, outsideGeofence: outside, source: 'self', markedBy: p.userId };
    const row = existing
      ? await tx.staffAttendance.update({ where: { id: existing.id }, data })
      : await tx.staffAttendance.create({ data: { organizationId: p.organizationId, branchId: branch.id, staffId: staff.id, date: today, ...data } });
    if (outside) {
      await openAction(tx, { organizationId: p.organizationId, branchId: branch.id, type: 'checkin_outside', entityType: 'staff_attendance', entityId: row.id, dedupeKey: `checkin_out:${row.id}`, assigneeRole: 'principal', payload: { name: staff.name, distance: distanceM ?? -1 } });
    }
    return this.view(row);
  }

  async checkOut(p: Principal) {
    const tx = this.db.tx;
    const { today } = await this.branch(tx, p);
    const staff = await this.me(tx, p);
    const row = await tx.staffAttendance.findUnique({ where: { staffId_date: { staffId: staff.id, date: today } } });
    if (!row?.checkInAt) throw new AppError('CONFLICT', { reason: 'not_checked_in' });
    return this.view(await tx.staffAttendance.update({ where: { id: row.id }, data: { checkOutAt: new Date() } }));
  }

  private view(r: { date: Date; status: string; checkInAt: Date | null; checkOutAt: Date | null; outsideGeofence: boolean; distanceM: number | null; source: string }) {
    return { date: isoDate(r.date), status: r.status, checkInAt: r.checkInAt, checkOutAt: r.checkOutAt, outsideGeofence: r.outsideGeofence, distanceM: r.distanceM, source: r.source };
  }

  async myDay(p: Principal) {
    const tx = this.db.tx;
    const { branch, today } = await this.branch(tx, p);
    const staff = await this.me(tx, p).catch(() => null);
    if (!staff) return { hasStaffRecord: false, today: null, geofence: branch.latitude !== null, month: null };
    const monthStart = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), 1));
    const [row, month] = await Promise.all([
      tx.staffAttendance.findUnique({ where: { staffId_date: { staffId: staff.id, date: today } } }),
      tx.staffAttendance.groupBy({ by: ['status'], where: { staffId: staff.id, date: { gte: monthStart, lte: today } }, _count: { _all: true } }),
    ]);
    return { hasStaffRecord: true, today: row ? this.view(row) : null, geofence: branch.latitude !== null, month: Object.fromEntries(month.map((m) => [m.status, m._count._all])) };
  }

  async setGeofence(p: Principal, input: z.infer<typeof zGeofence>) {
    const tx = this.db.tx;
    const branchId = requireBranch(p);
    const before = await tx.branch.findUniqueOrThrow({ where: { id: branchId } });
    await tx.branch.update({ where: { id: branchId }, data: { latitude: input.latitude, longitude: input.longitude } });
    await this.audit.record({ action: 'settings.geofence', entityType: 'branch', entityId: branchId, before: { latitude: n(before.latitude), longitude: n(before.longitude) }, after: input });
    return { ok: true };
  }

  /** Register for a day: every active staff member with status, check-in time and flags. */
  async day(p: Principal, dateStr?: string) {
    const tx = this.db.tx;
    const { branch, today } = await this.branch(tx, p);
    const date = dateStr ? parseIsoDate(dateStr) : today;
    const [staff, rows] = await Promise.all([
      tx.staff.findMany({ where: { branchId: branch.id, status: 'active' }, orderBy: { name: 'asc' } }),
      tx.staffAttendance.findMany({ where: { branchId: branch.id, date } }),
    ]);
    return {
      date: isoDate(date),
      staff: staff.map((s) => {
        const r = rows.find((x) => x.staffId === s.id);
        return { staffId: s.id, name: s.name, employeeCode: s.employeeCode, designation: s.designation, status: r?.status ?? null, checkInAt: r?.checkInAt ?? null, checkOutAt: r?.checkOutAt ?? null, outsideGeofence: r?.outsideGeofence ?? false, distanceM: r?.distanceM ?? null, source: r?.source ?? null };
      }),
    };
  }

  async mark(p: Principal, input: z.infer<typeof zStaffMark>) {
    const tx = this.db.tx;
    const { branch, today } = await this.branch(tx, p);
    const date = parseIsoDate(input.date);
    if (date > today) throw new AppError('VALIDATION_FAILED', { fields: [{ path: 'date', message: 'future_date' }] });
    const ids = new Set((await tx.staff.findMany({ where: { branchId: branch.id, id: { in: input.entries.map((e) => e.staffId) } }, select: { id: true } })).map((s) => s.id));
    for (const e of input.entries) {
      if (!ids.has(e.staffId)) throw notFound('staff');
      await tx.staffAttendance.upsert({
        where: { staffId_date: { staffId: e.staffId, date } },
        create: { organizationId: p.organizationId, branchId: branch.id, staffId: e.staffId, date, status: e.status, source: 'admin', markedBy: p.userId },
        update: { status: e.status, source: 'admin', markedBy: p.userId },
      });
    }
    await this.audit.record({ action: 'attendance.staff.mark', entityType: 'branch', entityId: branch.id, after: { date: input.date, entries: input.entries.length } });
    return this.day(p, input.date);
  }

  /** Biometric device CSV: employee_code,date(YYYY-MM-DD or DD-MM-YYYY),in(HH:mm),out(HH:mm). */
  async importCsv(p: Principal, csv: string) {
    const tx = this.db.tx;
    const { branch } = await this.branch(tx, p);
    const staff = await tx.staff.findMany({ where: { branchId: branch.id } });
    const byCode = new Map(staff.map((s) => [s.employeeCode.toUpperCase(), s]));
    const errors: Array<{ line: number; reason: string }> = [];
    let imported = 0;
    const lines = csv.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    for (const [i, line] of lines.entries()) {
      const [code, d, tin, tout] = line.split(',').map((c) => c.trim().replace(/^"|"$/g, ''));
      if (i === 0 && /code/i.test(code ?? '')) continue;
      const s = code ? byCode.get(code.toUpperCase()) : undefined;
      const iso = d && /^\d{2}-\d{2}-\d{4}$/.test(d) ? d.split('-').reverse().join('-') : d;
      if (!s) { errors.push({ line: i + 1, reason: 'unknown_employee' }); continue; }
      if (!iso || !/^\d{4}-\d{2}-\d{2}$/.test(iso)) { errors.push({ line: i + 1, reason: 'bad_date' }); continue; }
      const at = (hhmm?: string) => (hhmm && /^\d{1,2}:\d{2}$/.test(hhmm) ? new Date(`${iso}T${hhmm.padStart(5, '0')}:00+05:30`) : null);
      const date = parseIsoDate(iso);
      await tx.staffAttendance.upsert({
        where: { staffId_date: { staffId: s.id, date } },
        create: { organizationId: p.organizationId, branchId: branch.id, staffId: s.id, date, status: 'present', checkInAt: at(tin), checkOutAt: at(tout), source: 'biometric', markedBy: p.userId },
        update: { status: 'present', checkInAt: at(tin), checkOutAt: at(tout), source: 'biometric', markedBy: p.userId },
      });
      imported++;
      if (lines.length > 5000) break;
    }
    await this.audit.record({ action: 'attendance.staff.import', entityType: 'branch', entityId: branch.id, after: { imported, errors: errors.length } });
    return { imported, errors: errors.slice(0, 50) };
  }

  // ───────────── leave (FR-STF-03) ─────────────

  private async ensureTypes(tx: Tx, p: Principal, branchId: string) {
    const types = await tx.leaveType.findMany({ where: { branchId, archivedAt: null }, orderBy: { code: 'asc' } });
    if (types.length) return types;
    await tx.leaveType.createMany({ data: DEFAULT_LEAVE_TYPES.map((x) => ({ organizationId: p.organizationId, branchId, ...x })), skipDuplicates: true });
    return tx.leaveType.findMany({ where: { branchId, archivedAt: null }, orderBy: { code: 'asc' } });
  }

  async types(p: Principal) {
    const types = await this.ensureTypes(this.db.tx, p, requireBranch(p));
    return types.map((x) => ({ id: x.id, code: x.code, name: x.name, yearlyQuota: n(x.yearlyQuota), paid: x.paid }));
  }

  async saveTypes(p: Principal, input: z.infer<typeof zLeaveTypes>) {
    const tx = this.db.tx;
    const branchId = requireBranch(p);
    const before = await this.ensureTypes(tx, p, branchId);
    for (const x of input.types) {
      await tx.leaveType.upsert({ where: { branchId_code: { branchId, code: x.code } }, create: { organizationId: p.organizationId, branchId, ...x }, update: { name: x.name, yearlyQuota: x.yearlyQuota, paid: x.paid, archivedAt: null } });
    }
    const keep = new Set(input.types.map((x) => x.code));
    await tx.leaveType.updateMany({ where: { branchId, code: { notIn: [...keep] } }, data: { archivedAt: new Date() } });
    await this.audit.record({ action: 'settings.leave_types', entityType: 'branch', entityId: branchId, before: before.map((x) => ({ code: x.code, quota: n(x.yearlyQuota) })), after: input.types });
    return this.types(p);
  }

  private async yearWindow(tx: Tx, branchId: string) {
    const year = await tx.academicYear.findFirst({ where: { branchId, isCurrent: true } });
    return year ? { from: year.startsOn, to: year.endsOn } : { from: new Date(Date.UTC(new Date().getUTCFullYear(), 0, 1)), to: new Date(Date.UTC(new Date().getUTCFullYear(), 11, 31)) };
  }

  private async balances(tx: Tx, p: Principal, staffId: string, branchId: string) {
    const types = await this.ensureTypes(tx, p, branchId);
    const { from, to } = await this.yearWindow(tx, branchId);
    const used = await tx.staffLeaveRequest.groupBy({ by: ['leaveTypeId', 'status'], where: { staffId, status: { in: ['approved', 'pending'] }, fromDate: { gte: from, lte: to } }, _sum: { days: true } });
    return types.map((x) => {
      const approved = n(used.find((u) => u.leaveTypeId === x.id && u.status === 'approved')?._sum.days);
      const pending = n(used.find((u) => u.leaveTypeId === x.id && u.status === 'pending')?._sum.days);
      const quota = n(x.yearlyQuota);
      return { leaveTypeId: x.id, code: x.code, name: x.name, quota, used: approved, pending, available: quota === 0 ? null : Math.max(0, quota - approved - pending) };
    });
  }

  async myLeave(p: Principal) {
    const tx = this.db.tx;
    const staff = await this.me(tx, p);
    const [balances, requests] = await Promise.all([
      this.balances(tx, p, staff.id, staff.branchId),
      tx.staffLeaveRequest.findMany({ where: { staffId: staff.id }, orderBy: { fromDate: 'desc' }, take: 30 }),
    ]);
    const types = await tx.leaveType.findMany({ where: { branchId: staff.branchId } });
    return { balances, requests: requests.map((r) => this.requestView(r, types, staff.name)) };
  }

  private requestView(r: { id: string; leaveTypeId: string; fromDate: Date; toDate: Date; halfDay: boolean; days: unknown; reason: string; status: string; comment: string | null; createdAt: Date }, types: Array<{ id: string; code: string; name: string }>, name: string) {
    const ty = types.find((x) => x.id === r.leaveTypeId);
    return { id: r.id, name, type: ty?.code ?? '', typeName: ty?.name ?? '', from: isoDate(r.fromDate), to: isoDate(r.toDate), halfDay: r.halfDay, days: n(r.days), reason: r.reason, status: r.status, comment: r.comment, createdAt: r.createdAt };
  }

  /** Working days in the range per the branch calendar (holidays and weekly offs excluded). */
  private async workingDays(tx: Tx, branchId: string, from: Date, to: Date, offDays: number[]) {
    const out: Date[] = [];
    for (let d = from; d <= to; d = new Date(d.getTime() + DAY)) if (await isWorkingDay(tx, branchId, d, offDays)) out.push(d);
    return out;
  }

  async apply(p: Principal, input: z.infer<typeof zLeaveApply>) {
    const tx = this.db.tx;
    const { branch, layers, today } = await this.branch(tx, p);
    const staff = await this.me(tx, p);
    const from = parseIsoDate(input.fromDate);
    const to = parseIsoDate(input.toDate);
    if (to < from) throw new AppError('VALIDATION_FAILED', { fields: [{ path: 'toDate', message: 'before_from' }] });
    if (to.getTime() - from.getTime() > 60 * DAY) throw new AppError('VALIDATION_FAILED', { fields: [{ path: 'toDate', message: 'too_long' }] });
    if (from < new Date(today.getTime() - 30 * DAY)) throw new AppError('VALIDATION_FAILED', { fields: [{ path: 'fromDate', message: 'too_old' }] });
    if (input.halfDay && from.getTime() !== to.getTime()) throw new AppError('VALIDATION_FAILED', { fields: [{ path: 'halfDay', message: 'single_day_only' }] });
    const type = await tx.leaveType.findFirst({ where: { id: input.leaveTypeId, branchId: branch.id, archivedAt: null } });
    if (!type) throw notFound('leave_type');
    const working = await this.workingDays(tx, branch.id, from, to, resolveSetting('attendance.weeklyOffDays', layers));
    if (!working.length) throw new AppError('VALIDATION_FAILED', { reason: 'no_working_days' });
    const days = input.halfDay ? 0.5 : working.length;
    const overlap = await tx.staffLeaveRequest.findFirst({ where: { staffId: staff.id, status: { in: ['pending', 'approved'] }, fromDate: { lte: to }, toDate: { gte: from } } });
    if (overlap) throw new AppError('CONFLICT', { reason: 'overlapping_leave' });
    const bal = (await this.balances(tx, p, staff.id, branch.id)).find((b) => b.leaveTypeId === type.id)!;
    if (bal.available !== null && days > bal.available) throw new AppError('LEAVE_BALANCE_EXCEEDED', { available: bal.available, requested: days });
    const req = await tx.staffLeaveRequest.create({ data: { organizationId: p.organizationId, branchId: branch.id, staffId: staff.id, leaveTypeId: type.id, fromDate: from, toDate: to, halfDay: input.halfDay, days, reason: input.reason, requestedBy: p.userId } });
    await openAction(tx, { organizationId: p.organizationId, branchId: branch.id, type: 'staff_leave', entityType: 'staff_leave_request', entityId: req.id, dedupeKey: `staff_leave:${req.id}`, assigneeRole: 'principal', payload: { name: staff.name, type: type.code, from: input.fromDate, to: input.toDate, days, reason: input.reason } });
    return { id: req.id, days };
  }

  async cancel(p: Principal, id: string) {
    const tx = this.db.tx;
    const staff = await this.me(tx, p);
    const req = await tx.staffLeaveRequest.findFirst({ where: { id, staffId: staff.id } });
    if (!req) throw notFound('leave_request');
    if (req.status !== 'pending') throw new AppError('CONFLICT', { reason: 'not_pending' });
    await tx.staffLeaveRequest.update({ where: { id }, data: { status: 'cancelled' } });
    await closeActions(tx, { entityType: 'staff_leave_request', entityId: id }, p.userId, 'dismissed');
    return { status: 'cancelled' };
  }

  async requests(p: Principal, status?: string) {
    const tx = this.db.tx;
    const branchId = requireBranch(p);
    const rows = await tx.staffLeaveRequest.findMany({ where: { branchId, ...(status ? { status: status as 'pending' } : {}) }, orderBy: [{ status: 'asc' }, { fromDate: 'desc' }], take: 100 });
    const [staff, types] = await Promise.all([tx.staff.findMany({ where: { id: { in: rows.map((r) => r.staffId) } } }), tx.leaveType.findMany({ where: { branchId } })]);
    return rows.map((r) => this.requestView(r, types, staff.find((s) => s.id === r.staffId)?.name ?? ''));
  }

  /**
   * Approve/reject (FR-STF-03). Approval marks the days on leave and, for teachers with a
   * timetable, opens "needs substitute" items for each affected day.
   */
  async decide(p: Principal, id: string, decision: 'approve' | 'reject', comment?: string) {
    const tx = this.db.tx;
    const { branch, layers } = await this.branch(tx, p);
    const req = await tx.staffLeaveRequest.findFirst({ where: { id, branchId: branch.id } });
    if (!req) throw notFound('leave_request');
    if (req.status !== 'pending') throw new AppError('CONFLICT', { reason: 'not_pending' });
    const staff = await tx.staff.findUniqueOrThrow({ where: { id: req.staffId } });
    if (staff.userId === p.userId) throw new AppError('FORBIDDEN', { reason: 'own_request' });
    const status = decision === 'approve' ? 'approved' : 'rejected';
    await tx.staffLeaveRequest.update({ where: { id }, data: { status, decidedBy: p.userId, decidedAt: new Date(), comment: comment ?? null } });
    await closeActions(tx, { entityType: 'staff_leave_request', entityId: id }, p.userId);
    let substituteDays = 0;
    if (status === 'approved') {
      const days = await this.workingDays(tx, branch.id, req.fromDate, req.toDate, resolveSetting('attendance.weeklyOffDays', layers));
      for (const d of days) {
        await tx.staffAttendance.upsert({
          where: { staffId_date: { staffId: staff.id, date: d } },
          create: { organizationId: p.organizationId, branchId: branch.id, staffId: staff.id, date: d, status: req.halfDay ? 'half_day' : 'on_leave', source: 'leave', markedBy: p.userId },
          update: { status: req.halfDay ? 'half_day' : 'on_leave', source: 'leave', markedBy: p.userId },
        });
      }
      if (staff.membershipId && !req.halfDay) {
        const year = await tx.academicYear.findFirst({ where: { branchId: branch.id, isCurrent: true } });
        const slots = year ? await tx.timetableSlot.findMany({ where: { academicYearId: year.id, teacherMembershipId: staff.membershipId } }) : [];
        for (const d of days) {
          const periods = slots.filter((s) => s.day === weekday(d)).length;
          if (!periods) continue;
          substituteDays++;
          await openAction(tx, { organizationId: p.organizationId, branchId: branch.id, type: 'needs_substitute', entityType: 'staff_leave_request', entityId: id, dedupeKey: `needs_sub:${staff.id}:${isoDate(d)}`, assigneeRole: 'principal', payload: { name: staff.name, date: isoDate(d), periods } });
        }
      }
    }
    const user = await tx.user.findUnique({ where: { id: staff.userId } });
    if (user) {
      await enqueueMessages(tx, {
        organizationId: p.organizationId, branchId: branch.id, templateKey: 'staff_leave_decision', channels: ['in_app', 'whatsapp'],
        params: { name: staff.name, from: isoDate(req.fromDate), to: isoDate(req.toDate), status, comment: comment ?? '' },
        recipients: [{ key: user.id, userId: user.id, mobile: user.mobile, language: user.preferredLanguage }], idempotencyPrefix: `staff_leave:${id}:${status}`,
      });
    }
    await this.audit.record({ action: `leave.staff.${status}`, entityType: 'staff_leave_request', entityId: id, before: { status: 'pending' }, after: { status, comment, substituteDays } });
    return { status, substituteDays };
  }

  // ───────────── substitutes (FR-STF-04) ─────────────

  /** Absent teachers' periods for a date with free teachers to cover each one. */
  async substitutionBoard(p: Principal, dateStr?: string) {
    const tx = this.db.tx;
    const { branch, today } = await this.branch(tx, p);
    const date = dateStr ? parseIsoDate(dateStr) : today;
    const year = await tx.academicYear.findFirst({ where: { branchId: branch.id, isCurrent: true } });
    if (!year) return { date: isoDate(date), periods: [], uncovered: [] };
    const absentStaff = await tx.staffAttendance.findMany({ where: { branchId: branch.id, date, status: { in: ['absent', 'on_leave'] } } });
    const staffRows = await tx.staff.findMany({ where: { id: { in: absentStaff.map((a) => a.staffId) }, membershipId: { not: null } } });
    const absentMemberships = staffRows.map((s) => s.membershipId!);
    const day = weekday(date);
    const [slots, allSlots, subs, periods, teachers] = await Promise.all([
      tx.timetableSlot.findMany({ where: { academicYearId: year.id, day, teacherMembershipId: { in: absentMemberships } } }),
      tx.timetableSlot.findMany({ where: { academicYearId: year.id, day, teacherMembershipId: { not: null } }, select: { teacherMembershipId: true, periodId: true } }),
      tx.substitution.findMany({ where: { branchId: branch.id, date } }),
      tx.period.findMany({ where: { schedule: { academicYearId: year.id } }, orderBy: { order: 'asc' } }),
      tx.membership.findMany({ where: { branchId: branch.id, status: 'active', role: { OR: [{ key: 'teacher' }, { baseRoleKey: 'teacher' }] } }, include: { user: { select: { name: true } } } }),
    ]);
    const sections = await tx.section.findMany({ where: { id: { in: slots.map((s) => s.sectionId) } }, include: { class: true } });
    const subjects = await tx.subject.findMany({ where: { id: { in: slots.map((s) => s.subjectId).filter((x): x is string => !!x) } } });
    const name = (mid: string) => teachers.find((t) => t.id === mid)?.user.name ?? staffRows.find((s) => s.membershipId === mid)?.name ?? '';
    const loadOf = (mid: string) => allSlots.filter((s) => s.teacherMembershipId === mid).length + subs.filter((s) => s.substituteMembershipId === mid).length;
    const busyAt = (mid: string, periodId: string) => allSlots.some((s) => s.teacherMembershipId === mid && s.periodId === periodId) || subs.some((s) => s.substituteMembershipId === mid && s.periodId === periodId);
    return {
      date: isoDate(date),
      absent: staffRows.map((s) => ({ name: s.name, membershipId: s.membershipId })),
      periods: slots
        .map((s) => {
          const sec = sections.find((x) => x.id === s.sectionId);
          const period = periods.find((x) => x.id === s.periodId);
          const sub = subs.find((x) => x.slotId === s.id);
          return {
            slotId: s.id, periodId: s.periodId, period: period?.name ?? '', order: period?.order ?? 0, startTime: period?.startTime ?? '',
            section: sec ? `${sec.class.name}-${sec.name}` : '', subject: subjects.find((x) => x.id === s.subjectId)?.name ?? null, absentTeacher: name(s.teacherMembershipId!),
            substitute: sub ? { id: sub.id, membershipId: sub.substituteMembershipId, name: name(sub.substituteMembershipId) } : null,
            candidates: sub ? [] : teachers.filter((t) => !absentMemberships.includes(t.id) && !busyAt(t.id, s.periodId)).map((t) => ({ membershipId: t.id, name: t.user.name, load: loadOf(t.id) })).sort((a, b) => a.load - b.load || a.name.localeCompare(b.name)),
          };
        })
        .sort((a, b) => a.order - b.order),
    };
  }

  async assignSubstitute(p: Principal, input: z.infer<typeof zSubstitute>) {
    const tx = this.db.tx;
    const { branch } = await this.branch(tx, p);
    const date = parseIsoDate(input.date);
    const slot = await tx.timetableSlot.findFirst({ where: { id: input.slotId, branchId: branch.id } });
    if (!slot || !slot.teacherMembershipId) throw notFound('slot');
    if (slot.day !== weekday(date)) throw new AppError('VALIDATION_FAILED', { reason: 'wrong_day' });
    const sub = await tx.membership.findFirst({ where: { id: input.substituteMembershipId, branchId: branch.id, status: 'active' }, include: { user: true } });
    if (!sub) throw notFound('teacher');
    const ownLesson = await tx.timetableSlot.findFirst({ where: { academicYearId: slot.academicYearId, teacherMembershipId: sub.id, day: slot.day, periodId: slot.periodId } });
    if (ownLesson) throw new AppError('TIMETABLE_CLASH', { kind: 'teacher' });
    const clash = await tx.substitution.findFirst({ where: { date, periodId: slot.periodId, substituteMembershipId: sub.id } });
    if (clash) throw new AppError('TIMETABLE_CLASH', { kind: 'teacher' });
    const existing = await tx.substitution.findUnique({ where: { date_slotId: { date, slotId: slot.id } } });
    if (existing) throw new AppError('CONFLICT', { reason: 'already_covered' });
    const row = await tx.substitution.create({ data: { organizationId: p.organizationId, branchId: branch.id, date, slotId: slot.id, periodId: slot.periodId, absentMembershipId: slot.teacherMembershipId, substituteMembershipId: sub.id, assignedBy: p.userId } });
    const [section, period] = await Promise.all([tx.section.findUniqueOrThrow({ where: { id: slot.sectionId }, include: { class: true } }), tx.period.findUniqueOrThrow({ where: { id: slot.periodId } })]);
    await enqueueMessages(tx, {
      organizationId: p.organizationId, branchId: branch.id, templateKey: 'substitute_assigned', channels: ['in_app', 'whatsapp'],
      params: { name: sub.user.name, section: `${section.class.name}-${section.name}`, period: `${period.name} (${period.startTime})`, date: input.date },
      recipients: [{ key: sub.user.id, userId: sub.user.id, mobile: sub.user.mobile, language: sub.user.preferredLanguage }], idempotencyPrefix: `substitute:${row.id}`,
    });
    // Close the day's "needs substitute" item once every period of that teacher is covered.
    const absentStaff = await tx.staff.findFirst({ where: { membershipId: slot.teacherMembershipId } });
    if (absentStaff) {
      const teacherSlots = await tx.timetableSlot.count({ where: { academicYearId: slot.academicYearId, teacherMembershipId: slot.teacherMembershipId, day: slot.day } });
      const covered = await tx.substitution.count({ where: { date, absentMembershipId: slot.teacherMembershipId } });
      if (covered >= teacherSlots) {
        await tx.actionItem.updateMany({ where: { dedupeKey: `needs_sub:${absentStaff.id}:${input.date}`, status: 'open' }, data: { status: 'done', resolvedAt: new Date(), resolvedBy: p.userId } });
      }
    }
    return { id: row.id };
  }

  async removeSubstitute(p: Principal, id: string) {
    const tx = this.db.tx;
    const row = await tx.substitution.findFirst({ where: { id, branchId: requireBranch(p) } });
    if (!row) throw notFound('substitution');
    await tx.substitution.delete({ where: { id } });
    return { removed: true };
  }
}
