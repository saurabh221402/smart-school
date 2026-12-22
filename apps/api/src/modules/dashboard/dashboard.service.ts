import { Injectable } from '@nestjs/common';
import { isoDate, localTime, resolveSetting, todayIn } from '@smartschool/contracts';
import { reports, settingLayers } from '@smartschool/db';
import type { Principal } from '../../common/context/request-context';
import { ScopeService } from '../../common/auth/scope.service';
import { Db } from '../../common/db/db.service';
import { AttendanceService } from '../attendance/attendance.service';

const n = (v: bigint | number | null | undefined) => Number(v ?? 0);

/**
 * FR-DSH-01 role home screens. Every number comes from the FR-RPT-03 reporting layer and is
 * scoped to the membership. One request per home screen keeps phones under the 2-second budget.
 */
@Injectable()
export class DashboardService {
  constructor(private readonly db: Db, private readonly scope: ScopeService, private readonly attendance: AttendanceService) {}

  async home(p: Principal) {
    const tx = this.db.tx;
    const today = todayIn();
    const branchIds = p.branchId ? [p.branchId] : p.allowedBranchIds;
    const s = { organizationId: p.organizationId, branchIds };
    const role = p.baseRoleKey;
    const has = (perm: string) => p.permissions.has(perm);
    const out: Record<string, unknown> = { role, date: isoDate(today) };

    if (role === 'parent' || role === 'student') {
      out.children = await this.children(p, today);
      return out;
    }

    const branches = await tx.branch.findMany({ where: { id: { in: branchIds } }, select: { id: true, name: true, code: true } });
    const monthStart = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), 1));
    const [att, col, outst, adm, pending, events] = await Promise.all([
      has('attendance.view') || has('reports.view') ? reports.attendanceSummary(tx, s, today) : null,
      has('fees.view') ? reports.feeCollection(tx, s, today, today) : null,
      has('fees.view') ? reports.feeOutstanding(tx, s, today) : null,
      has('students.view') ? reports.admissions(tx, s, monthStart, today) : null,
      reports.pendingActions(tx, s),
      reports.upcomingEvents(tx, s, today, 21),
    ]);

    // Per-branch tiles (the chairman's at-a-glance view, PRD 4 #1).
    out.branches = await Promise.all(
      branches.map(async (b) => {
        const a = att?.find((x) => x.branchId === b.id);
        const layers = await settingLayers(tx, p.organizationId, b.id);
        const reminderAt = resolveSetting('attendance.notMarkedReminderAt', layers);
        const attentionAttendance = !!a && a.sectionsTotal > 0 && a.sectionsMarked < a.sectionsTotal && localTime() >= reminderAt;
        const o = outst?.find((x) => x.branchId === b.id);
        const balance = has('branch.settings.manage') || role === 'owner' ? await tx.creditLedger.aggregate({ where: { branchId: b.id }, _sum: { delta: true } }) : null;
        const alerts: string[] = [];
        if (attentionAttendance) alerts.push('attendance_not_marked');
        if (o && o.overdue > 0 && o.due > 0 && o.overdue / o.due > 0.4) alerts.push('high_overdue');
        if (balance && n(balance._sum.delta) < 500) alerts.push('low_credits');
        return {
          id: b.id,
          name: b.name,
          code: b.code,
          attendance: a ?? null,
          collectionToday: col?.find((x) => x.branchId === b.id) ?? null,
          outstanding: o ?? null,
          admissionsMonth: adm?.find((x) => x.branchId === b.id)?.count ?? null,
          pendingApprovals: pending.filter((x) => x.branchId === b.id && ['concession', 'student_leave', 'reconciliation_mismatch'].includes(x.type)).reduce((t, x) => t + x.count, 0),
          alerts,
        };
      }),
    );
    out.events = events;

    // Trends for owners and principals (FR-DSH-07 base): last 14 days from the read model.
    if (role === 'owner' || role === 'principal') {
      const from = new Date(today.getTime() - 14 * 864e5);
      const [collection, attendancePct] = await Promise.all([reports.metricTrend(tx, s, 'collection_total', from, today), reports.metricTrend(tx, s, 'attendance_pct', from, today)]);
      out.trends = { collection, attendancePct };
    }
    if (role === 'principal' || role === 'branch_admin' || role === 'teacher') {
      if (p.branchId && (has('attendance.mark') || has('reports.view'))) out.sections = (await this.attendance.sections(p)).sections;
    }
    if (role === 'accountant' && p.branchId) {
      const [concessions, cheques] = await Promise.all([
        tx.concession.count({ where: { branchId: p.branchId, status: 'pending' } }),
        tx.payment.count({ where: { branchId: p.branchId, mode: 'cheque', chequeStatus: 'received', status: 'success' } }),
      ]);
      out.accountant = { concessionsPending: concessions, chequesToDeposit: cheques };
    }
    if (role === 'branch_admin' && p.branchId) {
      const since = new Date(Date.now() - 7 * 864e5);
      const [enq, missing] = await Promise.all([reports.newEnquiries(tx, s, since), tx.student.count({ where: { branchId: p.branchId, status: 'active', OR: [{ apaarId: null }, { pen: null }] } })]);
      out.office = { enquiriesThisWeek: enq[0]?.count ?? 0, missingIds: missing };
    }
    out.unreadNotices = await tx.noticeRecipient.count({ where: { userId: p.userId, readAt: null } });
    return out;
  }

  /** Parent home: per child today's attendance, fees due, latest notice, next exam (FR-DSH-01). */
  private async children(p: Principal, today: Date) {
    const tx = this.db.tx;
    const where = await this.scope.studentWhere(tx, p, 'students.view');
    const kids = await tx.student.findMany({
      where: { AND: [where, { status: 'active' }] },
      include: { enrolments: { where: { status: 'active' }, include: { section: { include: { class: true } } } } },
      orderBy: { firstName: 'asc' },
    });
    const latest = await tx.noticeRecipient.findFirst({ where: { userId: p.userId }, include: { notice: { select: { id: true, title: true, sentAt: true, emergency: true } } }, orderBy: { notice: { sentAt: 'desc' } } });
    return Promise.all(
      kids.map(async (k) => {
        const e = k.enrolments[0];
        const mark = e ? await tx.attendanceMark.findFirst({ where: { studentId: k.id, session: { sectionId: e.sectionId, date: today } }, select: { status: true } }) : null;
        const dues = await tx.invoice.aggregate({ where: { studentId: k.id, status: { in: ['due', 'partially_paid', 'overdue'] } }, _sum: { balance: true } });
        const overdue = await tx.invoice.aggregate({ where: { studentId: k.id, status: { in: ['due', 'partially_paid', 'overdue'] }, dueOn: { lt: today } }, _sum: { balance: true } });
        const nextDue = await tx.invoice.findFirst({ where: { studentId: k.id, status: { in: ['due', 'partially_paid', 'overdue'] } }, orderBy: { dueOn: 'asc' }, select: { dueOn: true } });
        const exam = await tx.calendarEvent.findFirst({ where: { branchId: k.branchId, type: 'exam', endsOn: { gte: today } }, orderBy: { startsOn: 'asc' } });
        return {
          id: k.id,
          name: [k.firstName, k.lastName].filter(Boolean).join(' '),
          section: e ? `${e.section.class.name}-${e.section.name}` : null,
          today: mark?.status ?? null,
          feeDue: n(dues._sum.balance),
          feeOverdue: n(overdue._sum.balance),
          nextDueOn: nextDue ? isoDate(nextDue.dueOn) : null,
          nextExam: exam ? { title: exam.title, startsOn: isoDate(exam.startsOn) } : null,
          latestNotice: latest ? { id: latest.notice.id, title: latest.notice.title, emergency: latest.notice.emergency, read: !!latest.readAt } : null,
        };
      }),
    );
  }
}
