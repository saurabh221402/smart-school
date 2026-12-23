import { Injectable } from '@nestjs/common';
import { attendancePct, type AttendanceStatus, isoDate, localTime, parseIsoDate, resolveSetting, todayIn } from '@smartschool/contracts';
import { reports, settingLayers, type Tx } from '@smartschool/db';
import ExcelJS from 'exceljs';
import { AuditService } from '../../common/audit/audit.service';
import { ScopeService } from '../../common/auth/scope.service';
import type { Principal } from '../../common/context/request-context';
import { Db } from '../../common/db/db.service';
import { AppError, notFound } from '../../common/errors/app-error';

const n = (v: unknown) => Number(v ?? 0);
const DAY = 86_400_000;
const avg = (xs: number[]) => (xs.length ? Math.round((xs.reduce((a, b) => a + b, 0) / xs.length) * 10) / 10 : null);
const pct = (a: number, b: number) => (b > 0 ? Math.round((a / b) * 1000) / 10 : null);
const monthKey = (d: string) => d.slice(0, 7);
/** Monday of the ISO week, as YYYY-MM-DD. */
const weekKey = (d: string) => { const x = new Date(`${d}T00:00:00Z`); return isoDate(new Date(x.getTime() - ((x.getUTCDay() + 6) % 7) * DAY)); };

export interface Flag { kind: 'attendance_low' | 'marks_falling' | 'fees_overdue' | 'homework_missing'; detail: Record<string, number | string> }

/** FR-DSH-05 branch comparison, FR-DSH-06 student progress and risk, FR-DSH-07 chairman analytics. */
@Injectable()
export class AnalyticsService {
  constructor(private readonly db: Db, private readonly scope: ScopeService, private readonly audit: AuditService) {}

  private branches(p: Principal) {
    return p.branchId ? [p.branchId] : p.allowedBranchIds;
  }

  // ───────────── FR-DSH-05 ─────────────

  async compareBranches(p: Principal, fromStr: string, toStr: string) {
    if (!p.entitlements.has('branch_comparison')) throw new AppError('MODULE_NOT_IN_PLAN', { module: 'branch_comparison' });
    const tx = this.db.tx;
    const from = parseIsoDate(fromStr);
    const to = parseIsoDate(toStr);
    if (to < from || to.getTime() - from.getTime() > 400 * DAY) throw new AppError('VALIDATION_FAILED', { fields: [{ path: 'to', message: 'bad_range' }] });
    const branchIds = p.allowedBranchIds;
    const s = { organizationId: p.organizationId, branchIds };
    const [branches, collection, adm, att, invoices, staff, cards] = await Promise.all([
      tx.branch.findMany({ where: { id: { in: branchIds } }, select: { id: true, name: true, code: true } }),
      reports.feeCollection(tx, s, from, to),
      reports.admissions(tx, s, from, to),
      reports.metricTrend(tx, s, 'attendance_pct', from, to),
      tx.invoice.groupBy({ by: ['branchId'], where: { branchId: { in: branchIds }, dueOn: { gte: from, lte: to }, status: { not: 'cancelled' } }, _sum: { total: true, balance: true } }),
      tx.staffAttendance.groupBy({ by: ['branchId', 'status'], where: { branchId: { in: branchIds }, date: { gte: from, lte: to } }, _count: { _all: true } }),
      tx.reportCard.findMany({ where: { branchId: { in: branchIds }, status: 'published', publishedAt: { gte: from, lte: new Date(to.getTime() + DAY) } }, select: { branchId: true, data: true } }),
    ]);
    const rows = branches.map((b) => {
      const inv = invoices.find((x) => x.branchId === b.id);
      const billed = n(inv?._sum.total);
      const staffRows = staff.filter((x) => x.branchId === b.id);
      const staffTotal = staffRows.reduce((t, x) => t + x._count._all, 0);
      const staffAway = staffRows.filter((x) => x.status === 'absent' || x.status === 'on_leave').reduce((t, x) => t + x._count._all, 0);
      const results = cards.filter((c) => c.branchId === b.id).map((c) => (c.data as { percent?: number | null }).percent).filter((x): x is number => typeof x === 'number');
      return {
        branchId: b.id, name: b.name, code: b.code,
        collected: collection.find((x) => x.branchId === b.id)?.total ?? 0,
        collectionRate: pct(billed - n(inv?._sum.balance), billed),
        attendance: avg(att.filter((x) => x.branchId === b.id).map((x) => x.value)),
        admissions: adm.find((x) => x.branchId === b.id)?.count ?? 0,
        results: avg(results),
        staffAbsence: pct(staffAway, staffTotal),
      };
    });
    const trend = new Map<string, Record<string, number[]>>();
    for (const x of att) {
      const k = weekKey(x.date);
      const row = trend.get(k) ?? {};
      (row[x.branchId] ??= []).push(x.value);
      trend.set(k, row);
    }
    return {
      from: fromStr, to: toStr, branches: rows,
      attendanceTrend: [...trend.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([week, byBranch]) => ({ week, values: Object.fromEntries(Object.entries(byBranch).map(([k, v]) => [k, avg(v)])) })),
    };
  }

  async compareXlsx(p: Principal, from: string, to: string) {
    const r = await this.compareBranches(p, from, to);
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet('Branches');
    ws.addRow(['Branch', 'Collected (₹)', 'Collection rate %', 'Attendance %', 'Admissions', 'Results %', 'Staff absence %']).font = { bold: true };
    for (const b of r.branches) ws.addRow([b.name, b.collected / 100, b.collectionRate, b.attendance, b.admissions, b.results, b.staffAbsence]);
    ws.columns.forEach((c) => { c.width = 18; });
    await this.audit.record({ action: 'export.branch_comparison', entityType: 'organization', entityId: p.organizationId, after: { from, to } });
    return Buffer.from(await wb.xlsx.writeBuffer());
  }

  // ───────────── FR-DSH-07 ─────────────

  /** Trends by week/month, dues ageing, admissions funnel, results by class/subject, teacher activity. */
  async chairman(p: Principal, period: 'weeks' | 'months') {
    const tx = this.db.tx;
    const branchIds = this.branches(p);
    const s = { organizationId: p.organizationId, branchIds };
    const tz = 'Asia/Kolkata';
    const today = todayIn(tz);
    const from = new Date(today.getTime() - (period === 'weeks' ? 12 * 7 : 365) * DAY);
    const bucket = period === 'weeks' ? weekKey : monthKey;
    const canFees = p.permissions.has('fees.view') || p.permissions.has('reports.view');
    const canResults = p.permissions.has('results.view');
    const [metrics, enquiries, overdue] = await Promise.all([
      tx.dailyMetric.findMany({ where: { branchId: { in: branchIds }, date: { gte: from, lte: today }, key: { in: ['attendance_pct', 'collection_total', 'admissions', 'overdue_amount'] } }, orderBy: { date: 'asc' } }),
      tx.enquiry.groupBy({ by: ['stage'], where: { branchId: { in: branchIds }, createdAt: { gte: new Date(today.getTime() - 365 * DAY) } }, _count: { _all: true } }),
      canFees ? tx.invoice.findMany({ where: { branchId: { in: branchIds }, status: 'overdue', balance: { gt: 0 } }, select: { dueOn: true, balance: true } }) : [],
    ]);
    const series = new Map<string, { attendance: number[]; collection: number; admissions: number; overdue: Map<string, number> }>();
    for (const m of metrics) {
      const k = bucket(isoDate(m.date));
      const row = series.get(k) ?? { attendance: [] as number[], collection: 0, admissions: 0, overdue: new Map<string, number>() };
      if (m.key === 'attendance_pct') row.attendance.push(m.value);
      if (m.key === 'collection_total') row.collection += m.value;
      if (m.key === 'admissions') row.admissions += m.value;
      if (m.key === 'overdue_amount') row.overdue.set(m.branchId, m.value); // last value in the bucket per branch
      series.set(k, row);
    }
    const ageing = { '0_30': 0, '31_60': 0, '61_90': 0, '90_plus': 0 };
    for (const inv of overdue) {
      const days = Math.floor((today.getTime() - inv.dueOn.getTime()) / DAY);
      ageing[days <= 30 ? '0_30' : days <= 60 ? '31_60' : days <= 90 ? '61_90' : '90_plus'] += n(inv.balance);
    }
    const STAGES = ['enquiry', 'visit_scheduled', 'application', 'test', 'offer', 'admitted', 'lost'] as const;
    return {
      period,
      series: [...series.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([key, v]) => ({
        key, attendance: avg(v.attendance), collection: canFees ? v.collection : null, admissions: v.admissions, overdue: canFees ? [...v.overdue.values()].reduce((a, b) => a + b, 0) : null,
      })),
      ageing: canFees ? ageing : null,
      funnel: STAGES.map((stage) => ({ stage, count: enquiries.find((e) => e.stage === stage)?._count._all ?? 0 })),
      results: canResults ? await this.resultsBreakdown(tx, branchIds) : null,
      teachers: p.permissions.has('staff.view') || p.permissions.has('staff.manage') ? await this.teacherActivity(tx, p, branchIds, today) : null,
      upcoming: await reports.upcomingEvents(tx, s, today, 14),
    };
  }

  /** Latest published term per class: class average and subject averages. */
  private async resultsBreakdown(tx: Tx, branchIds: string[]) {
    const cards = await tx.reportCard.findMany({ where: { branchId: { in: branchIds }, status: 'published' }, select: { termId: true, data: true }, orderBy: { publishedAt: 'desc' }, take: 5000 });
    const byClass = new Map<string, { term: string; pcts: number[]; subjects: Map<string, number[]> }>();
    for (const c of cards) {
      const d = c.data as { className?: string; term?: { name: string }; percent?: number | null; subjects?: Array<{ name: string; percent: number | null }> };
      if (!d.className) continue;
      const key = d.className;
      const row = byClass.get(key) ?? { term: d.term?.name ?? '', pcts: [] as number[], subjects: new Map<string, number[]>() };
      if (row.term !== (d.term?.name ?? '')) continue; // keep the latest term only
      if (typeof d.percent === 'number') row.pcts.push(d.percent);
      for (const sub of d.subjects ?? []) if (typeof sub.percent === 'number') row.subjects.set(sub.name, [...(row.subjects.get(sub.name) ?? []), sub.percent]);
      byClass.set(key, row);
    }
    const subjectTotals = new Map<string, number[]>();
    for (const v of byClass.values()) for (const [k, xs] of v.subjects) subjectTotals.set(k, [...(subjectTotals.get(k) ?? []), ...xs]);
    return {
      byClass: [...byClass.entries()].map(([cls, v]) => ({ className: cls, term: v.term, average: avg(v.pcts), students: v.pcts.length })),
      bySubject: [...subjectTotals.entries()].map(([name, xs]) => ({ name, average: avg(xs) })).sort((a, b) => (a.average ?? 0) - (b.average ?? 0)),
    };
  }

  /** Last 30 days per teacher: attendance marked on time, homework posted, marks sheets submitted. */
  private async teacherActivity(tx: Tx, p: Principal, branchIds: string[], today: Date) {
    const since = new Date(today.getTime() - 30 * DAY);
    const teachers = await tx.membership.findMany({ where: { branchId: { in: branchIds }, status: 'active', role: { OR: [{ key: 'teacher' }, { baseRoleKey: 'teacher' }] } }, include: { user: { select: { name: true } } } });
    const ids = teachers.map((t) => t.id);
    const userIds = teachers.map((t) => t.userId);
    const [sessions, homework, sheets] = await Promise.all([
      tx.attendanceSession.findMany({ where: { branchId: { in: branchIds }, date: { gte: since }, markedBy: { in: ids } }, select: { markedBy: true, markedAt: true, branchId: true } }),
      tx.homework.groupBy({ by: ['createdBy'], where: { branchId: { in: branchIds }, assignedOn: { gte: since }, createdBy: { in: ids } }, _count: { _all: true } }),
      tx.marksSheet.groupBy({ by: ['submittedBy'], where: { branchId: { in: branchIds }, status: 'submitted', submittedAt: { gte: since }, submittedBy: { in: userIds } }, _count: { _all: true } }),
    ]);
    const cutoffs = new Map<string, string>();
    for (const b of branchIds) cutoffs.set(b, resolveSetting('attendance.notMarkedReminderAt', await settingLayers(tx, p.organizationId, b)) as string);
    return teachers.map((t) => {
      const mine = sessions.filter((s) => s.markedBy === t.id);
      const onTime = mine.filter((s) => localTime('Asia/Kolkata', s.markedAt) <= (cutoffs.get(s.branchId) ?? '10:30')).length;
      return { membershipId: t.id, name: t.user.name, attendanceMarked: mine.length, onTimePct: pct(onTime, mine.length), homework: homework.find((h) => h.createdBy === t.id)?._count._all ?? 0, marksSubmitted: sheets.find((x) => x.submittedBy === t.userId)?._count._all ?? 0 };
    }).sort((a, b) => a.name.localeCompare(b.name));
  }

  // ───────────── FR-DSH-06 ─────────────

  /** One student's progress; each part only when the caller may see it. */
  async student(p: Principal, studentId: string) {
    const tx = this.db.tx;
    await this.scope.assertStudent(tx, p, studentId);
    const student = await tx.student.findUniqueOrThrow({ where: { id: studentId } });
    const enrolment = await tx.enrolment.findFirst({ where: { studentId, status: 'active' }, include: { section: { include: { class: true } } }, orderBy: { createdAt: 'desc' } });
    const layers = await settingLayers(tx, student.organizationId, student.branchId);
    const threshold = resolveSetting('attendance.chronicAbsenteeThresholdPct', layers) as number;
    const family = p.permissions.get('students.view') === 'S';
    const flags: Flag[] = [];
    const out: Record<string, unknown> = { student: { id: student.id, name: [student.firstName, student.lastName].filter(Boolean).join(' '), admissionNo: student.admissionNo, section: enrolment ? `${enrolment.section.class.name}-${enrolment.section.name}` : null } };

    if (p.permissions.has('attendance.view')) {
      const marks = await tx.attendanceMark.findMany({ where: { studentId, ...(enrolment ? { session: { academicYearId: enrolment.academicYearId } } : {}) }, include: { session: { select: { date: true } } } });
      const byMonth = new Map<string, Partial<Record<AttendanceStatus, number>>>();
      const total: Partial<Record<AttendanceStatus, number>> = {};
      for (const m of marks) {
        const k = monthKey(isoDate(m.session.date));
        const row = byMonth.get(k) ?? {};
        row[m.status as AttendanceStatus] = (row[m.status as AttendanceStatus] ?? 0) + 1;
        total[m.status as AttendanceStatus] = (total[m.status as AttendanceStatus] ?? 0) + 1;
        byMonth.set(k, row);
      }
      const overall = attendancePct(total);
      if (overall !== null && overall < threshold) flags.push({ kind: 'attendance_low', detail: { pct: overall, threshold } });
      out.attendance = { pct: overall, days: marks.length, absent: total.absent ?? 0, trend: [...byMonth.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([month, c]) => ({ month, pct: attendancePct(c) })) };
    }

    if (p.permissions.has('results.view') && enrolment) {
      const link = await tx.assessmentSchemeClass.findUnique({ where: { classId: enrolment.section.classId } });
      if (link) {
        let exams = await tx.exam.findMany({ where: { schemeId: link.schemeId }, orderBy: [{ term: { order: 'asc' } }, { order: 'asc' }] });
        if (family) {
          const published = await tx.reportCard.findMany({ where: { studentId, status: 'published' }, select: { termId: true } });
          exams = exams.filter((e) => published.some((x) => x.termId === e.termId));
        }
        const es = await tx.examSubject.findMany({ where: { examId: { in: exams.map((e) => e.id) }, classId: enrolment.section.classId } });
        const classMarks = await tx.mark.findMany({ where: { examSubjectId: { in: es.map((x) => x.id) }, sectionId: enrolment.sectionId } });
        const subjects = await tx.subject.findMany({ where: { id: { in: [...new Set(es.map((x) => x.subjectId))] } } });
        const score = (m: { value: unknown; code: string | null }, max: number) => (m.code === 'EX' || m.code === 'ML' ? null : m.code === 'AB' ? 0 : (n(m.value) / max) * 100);
        const perExam = exams.map((e) => {
          const rows = es.filter((x) => x.examId === e.id).map((x) => {
            const mine = classMarks.find((m) => m.examSubjectId === x.id && m.studentId === studentId);
            const all = classMarks.filter((m) => m.examSubjectId === x.id).map((m) => score(m, x.maxMarks)).filter((v): v is number => v !== null);
            return { subject: subjects.find((s) => s.id === x.subjectId)?.name ?? '', percent: mine ? score(mine, x.maxMarks) : null, classAverage: avg(all) };
          }).filter((r) => r.percent !== null || r.classAverage !== null);
          const mine = rows.map((r) => r.percent).filter((v): v is number => v !== null);
          return { examId: e.id, name: e.name, percent: avg(mine), classAverage: avg(rows.map((r) => r.classAverage).filter((v): v is number => v !== null)), subjects: rows };
        }).filter((e) => e.percent !== null);
        const last = perExam.at(-1);
        const prev = perExam.at(-2);
        if (last && prev && last.percent !== null && prev.percent !== null && prev.percent - last.percent >= 10) flags.push({ kind: 'marks_falling', detail: { from: prev.percent, to: last.percent } });
        out.marks = perExam;
      }
    }

    if (p.permissions.has('homework.view') && enrolment) {
      const today = todayIn();
      const due = await tx.homework.findMany({ where: { sectionId: enrolment.sectionId, allowSubmission: true, archivedAt: null, dueOn: { lt: today } }, select: { id: true } });
      const done = due.length ? await tx.homeworkSubmission.count({ where: { studentId, homeworkId: { in: due.map((h) => h.id) } } }) : 0;
      const rate = pct(done, due.length);
      if (rate !== null && due.length >= 5 && rate < 60) flags.push({ kind: 'homework_missing', detail: { rate } });
      out.homework = { due: due.length, submitted: done, rate };
    }

    if (p.permissions.has('fees.view')) {
      const inv = await tx.invoice.findMany({ where: { studentId, status: { notIn: ['cancelled', 'paid'] } }, select: { balance: true, status: true } });
      const overdue = inv.filter((i) => i.status === 'overdue').reduce((t, i) => t + n(i.balance), 0);
      if (overdue > 0) flags.push({ kind: 'fees_overdue', detail: { amount: overdue } });
      out.fees = { due: inv.reduce((t, i) => t + n(i.balance), 0), overdue };
    }

    if (p.permissions.has('results.view')) {
      const latest = await tx.remark.findFirst({ where: { studentId, kind: 'teacher', ...(family ? { termId: { in: (await tx.reportCard.findMany({ where: { studentId, status: 'published' }, select: { termId: true } })).map((x) => x.termId) } } : {}) }, orderBy: { updatedAt: 'desc' } });
      out.remark = latest?.text ?? null;
    }
    out.flags = flags;
    return out;
  }

  /** Class/section view sorted by risk (FR-DSH-06): staff only. */
  async sectionRisk(p: Principal, sectionId: string) {
    const tx = this.db.tx;
    const section = await tx.section.findFirst({ where: { id: sectionId, branchId: { in: this.branches(p) } }, include: { class: true } });
    if (!section) throw notFound('section');
    if (p.permissions.get('students.view') === 'A' && !(await this.scope.assignedSectionIds(tx, p)).includes(sectionId)) throw notFound('section');
    const enrolments = await tx.enrolment.findMany({ where: { sectionId, status: 'active' }, select: { studentId: true } });
    const rows = [];
    for (const e of enrolments) {
      const r = (await this.student(p, e.studentId)) as { student: { id: string; name: string; admissionNo: string }; flags: Flag[]; attendance?: { pct: number | null }; fees?: { overdue: number } };
      const weight = { attendance_low: 3, marks_falling: 2, fees_overdue: 1, homework_missing: 1 } as const;
      rows.push({ ...r.student, attendancePct: r.attendance?.pct ?? null, overdue: r.fees?.overdue ?? null, flags: r.flags.map((f) => f.kind), risk: r.flags.reduce((t, f) => t + weight[f.kind], 0) });
    }
    rows.sort((a, b) => b.risk - a.risk || a.name.localeCompare(b.name));
    return { section: `${section.class.name}-${section.name}`, students: rows };
  }
}
