import { Injectable } from '@nestjs/common';
import { isoDate, type Scope, SCOPE_RANK, todayIn } from '@smartschool/contracts';
import type { AiTool } from '@smartschool/providers';
import type { Principal } from '../../common/context/request-context';
import { Db } from '../../common/db/db.service';
import { AdmissionsService } from '../admissions/admissions.service';
import { AttendanceService } from '../attendance/attendance.service';
import { FeesReportsService } from '../fees/fees-reports.service';
import { FeeRiskService } from './fee-risk.service';

/** What a tool returns: a table the UI shows as-is and the model reads as JSON. */
export interface ToolTable { title: string; filters: string; columns: string[]; rows: Array<Array<string | number | null>>; truncated?: boolean }

interface ReportTool extends AiTool {
  permission: string;
  minScope: Scope;
  module?: string;
  run(p: Principal, input: Record<string, unknown>): Promise<ToolTable>;
}

const rupees = (paise: number) => Math.round(paise / 100);
const str = (v: unknown, max = 40) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : undefined);
const date = (v: unknown) => (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : undefined);
const MAX_ROWS = 60;
const cap = (t: ToolTable): ToolTable => (t.rows.length > MAX_ROWS ? { ...t, rows: t.rows.slice(0, MAX_ROWS), truncated: true } : t);
const obj = (properties: Record<string, unknown>) => ({ type: 'object', properties, additionalProperties: false });

/**
 * FR-AI-01 the fixed set of read-only report tools the model may call. Each wraps an existing,
 * scoped report service, so answers only ever contain data the user could open in the app.
 * Tools the user has no permission or module for are never offered. Contact details never leave.
 */
@Injectable()
export class AiTools {
  private readonly tools: ReportTool[];

  constructor(
    private readonly db: Db,
    fees: FeesReportsService,
    attendance: AttendanceService,
    admissions: AdmissionsService,
    risk: FeeRiskService,
  ) {
    this.tools = [
      {
        name: 'fee_outstanding', permission: 'reports.view', minScope: 'B',
        description: 'Fees still to be collected, by class: number of students with dues, total due and the overdue part (in rupees). Optional class filter.',
        input_schema: obj({ className: { type: 'string', description: 'Class name such as "8" or "Nursery"; omit for all classes' } }),
        run: async (p, i) => {
          const cls = str(i.className);
          const rows = (await fees.outstanding(p)).filter((r) => !cls || r.className.toLowerCase() === cls.toLowerCase());
          return { title: 'Outstanding fees by class', filters: cls ? `Class ${cls}` : 'All classes', columns: ['Class', 'Students with dues', 'Due (₹)', 'Overdue (₹)'], rows: rows.map((r) => [r.className, r.students, rupees(r.due), rupees(r.overdue)]) };
        },
      },
      {
        name: 'fee_collection', permission: 'reports.view', minScope: 'B',
        description: 'Fees collected between two dates: total, by payment mode and by fee head (rupees). Dates are YYYY-MM-DD; default this month so far.',
        input_schema: obj({ from: { type: 'string', description: 'YYYY-MM-DD' }, to: { type: 'string', description: 'YYYY-MM-DD' } }),
        run: async (p, i) => {
          const today = isoDate(todayIn());
          const from = date(i.from) ?? `${today.slice(0, 7)}-01`;
          const to = date(i.to) ?? today;
          const r = await fees.collection(p, from, to);
          return {
            title: 'Fee collection', filters: `${from} to ${to}`, columns: ['Group', 'Item', 'Amount (₹)'],
            rows: [['Total', `${r.count} receipts`, rupees(r.total)], ...r.byMode.map((m) => ['Mode', m.key, rupees(m.amount)] as Array<string | number>), ...r.byHead.map((h) => ['Fee head', h.key, rupees(h.amount)] as Array<string | number>)],
          };
        },
      },
      {
        name: 'fee_defaulters', permission: 'reports.view', minScope: 'B',
        description: 'Students with overdue fees, largest first: section, overdue amount (rupees) and days overdue. Optional ageing bucket.',
        input_schema: obj({ bucket: { type: 'string', enum: ['0-30', '31-60', '61-90', '90+'] } }),
        run: async (p, i) => {
          const bucket = str(i.bucket, 8);
          const r = await fees.defaulters(p, bucket);
          return { title: 'Fee defaulters', filters: bucket ? `Overdue ${bucket} days` : 'All overdue', columns: ['Student', 'Admission no', 'Section', 'Overdue (₹)', 'Days overdue'], rows: r.students.map((s) => [s.name, s.admissionNo, s.section, rupees(s.overdue), s.daysOverdue]) };
        },
      },
      {
        name: 'attendance_today', permission: 'reports.view', minScope: 'A',
        description: "Attendance by section for a day (default today): students, present, absent, attendance %, and whether it was marked. The user's own sections only for teachers.",
        input_schema: obj({ date: { type: 'string', description: 'YYYY-MM-DD; default today' } }),
        run: async (p, i) => {
          const d = await attendance.daily(p, date(i.date));
          return {
            title: 'Attendance', filters: `${d.date}${d.marked < d.total ? ` · ${d.total - d.marked} of ${d.total} sections not marked yet` : ''}`, columns: ['Section', 'Students', 'Present', 'Absent', 'Attendance %'],
            rows: [...d.sections.map((s) => [s.label, s.students, s.marked ? s.counts.present + s.counts.late : null, s.marked ? s.counts.absent : null, s.pct] as Array<string | number | null>), ['All', d.sections.reduce((t, s) => t + s.students, 0), d.totals.present + d.totals.late, d.totals.absent, d.pct]],
          };
        },
      },
      {
        name: 'chronic_absentees', permission: 'reports.view', minScope: 'A',
        description: "Students whose attendance this academic year is below the school's chronic-absence threshold, lowest first.",
        input_schema: obj({}),
        run: async (p) => {
          const r = await attendance.chronic(p);
          return { title: 'Chronically absent students', filters: `Below ${r.threshold}% this year`, columns: ['Student', 'Section', 'Attendance %', 'Days counted'], rows: r.students.map((s: { name: string; section: string | null; pct: number; days: number }) => [s.name, s.section, s.pct, s.days]) };
        },
      },
      {
        name: 'student_counts', permission: 'students.view', minScope: 'B',
        description: 'Number of active students by class and section this academic year, with boys and girls.',
        input_schema: obj({}),
        run: async (p) => {
          const tx = this.db.tx;
          const branchId = p.branchId ?? p.allowedBranchIds[0]!;
          const year = await tx.academicYear.findFirst({ where: { branchId, isCurrent: true } });
          if (!year) return { title: 'Students', filters: 'No current academic year', columns: [], rows: [] };
          const en = await tx.enrolment.findMany({ where: { academicYearId: year.id, status: 'active', student: { status: 'active' } }, select: { student: { select: { gender: true } }, section: { select: { name: true, class: { select: { name: true, order: true } } } } } });
          const by = new Map<string, { order: number; total: number; boys: number; girls: number }>();
          for (const e of en) {
            const k = `${e.section.class.name}-${e.section.name}`;
            const r = by.get(k) ?? { order: e.section.class.order, total: 0, boys: 0, girls: 0 };
            r.total++;
            if (e.student.gender === 'male') r.boys++;
            if (e.student.gender === 'female') r.girls++;
            by.set(k, r);
          }
          const rows = [...by].sort((a, b) => a[1].order - b[1].order || a[0].localeCompare(b[0])).map(([k, r]) => [k, r.total, r.boys, r.girls] as Array<string | number>);
          return { title: 'Students by section', filters: year.name, columns: ['Section', 'Students', 'Boys', 'Girls'], rows: [...rows, ['All', en.length, rows.reduce((t, r) => t + (r[2] as number), 0), rows.reduce((t, r) => t + (r[3] as number), 0)]] };
        },
      },
      {
        name: 'admissions_funnel', permission: 'admissions_crm.manage', minScope: 'B', module: 'admissions_crm',
        description: 'Admission enquiries this session by source: enquiries, visits, applications, admitted, lost and conversion %, plus why enquiries were lost.',
        input_schema: obj({ from: { type: 'string', description: 'YYYY-MM-DD' }, to: { type: 'string', description: 'YYYY-MM-DD' } }),
        run: async (p, i) => {
          const r = await admissions.report(p, date(i.from), date(i.to));
          return { title: 'Admissions by source', filters: `${r.from} to ${r.to}`, columns: ['Source', 'Enquiries', 'Visits', 'Applied', 'Admitted', 'Lost', 'Conversion %'], rows: r.sources.map((s) => [s.source, s.enquiries, s.visits, s.applications, s.admitted, s.lost, s.conversionPct]) };
        },
      },
      {
        name: 'fee_risk', permission: 'ai.fee_risk', minScope: 'B', module: 'ai',
        description: 'Students likely to miss their next fee instalment, from their own payment history, with the reasons and a suggested action (reminder or call).',
        input_schema: obj({ level: { type: 'string', enum: ['medium', 'high'] } }),
        run: async (p, i) => {
          const r = await risk.list(p, i.level === 'high' ? 'high' : 'medium');
          return { title: 'Fee-default risk', filters: `As of ${r.asOf}`, columns: ['Student', 'Section', 'Risk', 'Score', 'Overdue (₹)', 'Next 45 days (₹)', 'Suggested'], rows: r.students.map((s) => [s.name, s.section, s.level, s.score, rupees(s.overdue), rupees(s.upcoming), s.suggestion]) };
        },
      },
    ];
  }

  /** Tools this person may use (permission at the required breadth and the module on). */
  available(p: Principal): ReportTool[] {
    return this.tools.filter((t) => {
      const scope = p.permissions.get(t.permission);
      if (!scope || SCOPE_RANK[scope] < SCOPE_RANK[t.minScope]) return false;
      return !t.module || (p.entitlements.has(t.module) && !p.disabledModules.has(t.module));
    });
  }

  async run(p: Principal, name: string, input: Record<string, unknown>): Promise<ToolTable> {
    const tool = this.available(p).find((t) => t.name === name);
    if (!tool) throw new Error('tool_not_allowed');
    return cap(await tool.run(p, input ?? {}));
  }
}
