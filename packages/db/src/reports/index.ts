import type { Tx } from '../context';

/**
 * FR-RPT-03 reporting layer: named, read-only, scoped report functions. Dashboards, exports and
 * (in R4) the AI assistant call only these. Every function takes the branches the caller may see;
 * organization isolation is also enforced by RLS on the transaction.
 */
export interface ReportScope {
  organizationId: string;
  branchIds: string[];
}

const n = (v: bigint | number | null | undefined) => Number(v ?? 0);
const day = (d: Date) => d.toISOString().slice(0, 10);

export interface BranchAttendance { branchId: string; sectionsTotal: number; sectionsMarked: number; present: number; absent: number; late: number; halfDay: number; onLeave: number; pct: number | null }

/** Attendance on a date per branch: sections marked and the weighted percentage. */
export async function attendanceSummary(tx: Tx, s: ReportScope, date: Date): Promise<BranchAttendance[]> {
  const rows = await tx.$queryRaw<Array<{ branchId: string; status: string; c: number }>>`
    SELECT a.branch_id AS "branchId", m.status::text AS status, COUNT(*)::int AS c
    FROM attendance_sessions a JOIN attendance_marks m ON m.session_id = a.id
    WHERE a.branch_id = ANY(${s.branchIds}::uuid[]) AND a.date = ${date}::date AND a.slot = 'day'
    GROUP BY 1, 2`;
  const marked = await tx.$queryRaw<Array<{ branchId: string; c: number }>>`
    SELECT branch_id AS "branchId", COUNT(*)::int AS c FROM attendance_sessions
    WHERE branch_id = ANY(${s.branchIds}::uuid[]) AND date = ${date}::date AND slot = 'day' GROUP BY 1`;
  const totals = await tx.$queryRaw<Array<{ branchId: string; c: number }>>`
    SELECT s.branch_id AS "branchId", COUNT(DISTINCT s.id)::int AS c
    FROM sections s JOIN academic_years y ON y.id = s.academic_year_id AND y.is_current
    WHERE s.branch_id = ANY(${s.branchIds}::uuid[])
      AND EXISTS (SELECT 1 FROM enrolments e WHERE e.section_id = s.id AND e.status = 'active')
    GROUP BY 1`;
  return s.branchIds.map((branchId) => {
    const get = (st: string) => rows.find((r) => r.branchId === branchId && r.status === st)?.c ?? 0;
    const present = get('present');
    const late = get('late');
    const halfDay = get('half_day');
    const absent = get('absent');
    const onLeave = get('on_leave');
    const total = present + late + halfDay + absent + onLeave;
    return {
      branchId,
      sectionsTotal: totals.find((t) => t.branchId === branchId)?.c ?? 0,
      sectionsMarked: marked.find((m) => m.branchId === branchId)?.c ?? 0,
      present, absent, late, halfDay, onLeave,
      pct: total ? Math.round(((present + late + halfDay * 0.5) / total) * 1000) / 10 : null,
    };
  });
}

export interface BranchCollection { branchId: string; total: number; count: number; byMode: Record<string, number> }

/** Successful fee collection per branch in a date range (inclusive). */
export async function feeCollection(tx: Tx, s: ReportScope, from: Date, to: Date): Promise<BranchCollection[]> {
  const rows = await tx.payment.groupBy({
    by: ['branchId', 'mode'],
    where: { branchId: { in: s.branchIds }, status: 'success', receivedOn: { gte: from, lte: to } },
    _sum: { amount: true },
    _count: true,
  });
  return s.branchIds.map((branchId) => {
    const mine = rows.filter((r) => r.branchId === branchId);
    return { branchId, total: mine.reduce((t, r) => t + n(r._sum.amount), 0), count: mine.reduce((t, r) => t + r._count, 0), byMode: Object.fromEntries(mine.map((r) => [r.mode, n(r._sum.amount)])) };
  });
}

export interface BranchOutstanding { branchId: string; due: number; overdue: number; defaulters: number; dueThisWeek: number }

/** Outstanding dues per branch as of a date. */
export async function feeOutstanding(tx: Tx, s: ReportScope, asOf: Date): Promise<BranchOutstanding[]> {
  const week = new Date(asOf.getTime() + 7 * 864e5);
  const rows = await tx.$queryRaw<Array<{ branchId: string; due: bigint; overdue: bigint; defaulters: number; week: bigint }>>`
    SELECT branch_id AS "branchId", SUM(balance) AS due,
           SUM(CASE WHEN due_on < ${asOf}::date THEN balance ELSE 0 END) AS overdue,
           COUNT(DISTINCT CASE WHEN due_on < ${asOf}::date THEN student_id END)::int AS defaulters,
           SUM(CASE WHEN due_on >= ${asOf}::date AND due_on <= ${week}::date THEN balance ELSE 0 END) AS week
    FROM invoices
    WHERE branch_id = ANY(${s.branchIds}::uuid[]) AND status IN ('due','partially_paid','overdue') AND balance > 0
    GROUP BY 1`;
  return s.branchIds.map((branchId) => {
    const r = rows.find((x) => x.branchId === branchId);
    return { branchId, due: n(r?.due), overdue: n(r?.overdue), defaulters: r?.defaulters ?? 0, dueThisWeek: n(r?.week) };
  });
}

/** Students admitted per branch in a date range. */
export async function admissions(tx: Tx, s: ReportScope, from: Date, to: Date): Promise<Array<{ branchId: string; count: number }>> {
  const rows = await tx.student.groupBy({ by: ['branchId'], where: { branchId: { in: s.branchIds }, admittedOn: { gte: from, lte: to } }, _count: true });
  return s.branchIds.map((branchId) => ({ branchId, count: rows.find((r) => r.branchId === branchId)?._count ?? 0 }));
}

/** Open inbox items per branch by type (approvals, attendance not marked, …). */
export async function pendingActions(tx: Tx, s: ReportScope): Promise<Array<{ branchId: string; type: string; count: number }>> {
  const rows = await tx.actionItem.groupBy({ by: ['branchId', 'type'], where: { branchId: { in: s.branchIds }, status: 'open' }, _count: true });
  return rows.map((r) => ({ branchId: r.branchId ?? '', type: r.type, count: r._count }));
}

/** New enquiries per branch since a time. */
export async function newEnquiries(tx: Tx, s: ReportScope, since: Date): Promise<Array<{ branchId: string; count: number }>> {
  const rows = await tx.enquiry.groupBy({ by: ['branchId'], where: { branchId: { in: s.branchIds }, createdAt: { gte: since } }, _count: true });
  return s.branchIds.map((branchId) => ({ branchId, count: rows.find((r) => r.branchId === branchId)?._count ?? 0 }));
}

/** Upcoming calendar events (exams, PTMs, events) in the next `days`. */
export async function upcomingEvents(tx: Tx, s: ReportScope, from: Date, days: number) {
  const to = new Date(from.getTime() + days * 864e5);
  const rows = await tx.calendarEvent.findMany({ where: { branchId: { in: s.branchIds }, endsOn: { gte: from }, startsOn: { lte: to } }, orderBy: { startsOn: 'asc' }, take: 10 });
  return rows.map((e) => ({ id: e.id, branchId: e.branchId, title: e.title, type: e.type, startsOn: day(e.startsOn), endsOn: day(e.endsOn) }));
}

/** Daily metric trend per branch from the read model (FR-DSH-05/07 base). */
export async function metricTrend(tx: Tx, s: ReportScope, key: string, from: Date, to: Date): Promise<Array<{ branchId: string; date: string; value: number }>> {
  const rows = await tx.dailyMetric.findMany({ where: { branchId: { in: s.branchIds }, key, date: { gte: from, lte: to } }, orderBy: { date: 'asc' } });
  return rows.map((r) => ({ branchId: r.branchId, date: day(r.date), value: r.value }));
}

/** Pre-computes one day of metrics for a branch (nightly job and backfill). */
export async function computeDailyMetrics(tx: Tx, organizationId: string, branchId: string, date: Date): Promise<number> {
  const s = { organizationId, branchIds: [branchId] };
  const [att] = await attendanceSummary(tx, s, date);
  const [col] = await feeCollection(tx, s, date, date);
  const [out] = await feeOutstanding(tx, s, date);
  const [adm] = await admissions(tx, s, date, date);
  const values: Record<string, number | null> = {
    attendance_pct: att?.pct ?? null,
    sections_marked: att?.sectionsMarked ?? 0,
    absent: att?.absent ?? 0,
    collection_total: col?.total ?? 0,
    collection_online: col?.byMode.online ?? 0,
    outstanding_due: out?.due ?? 0,
    overdue_amount: out?.overdue ?? 0,
    defaulters: out?.defaulters ?? 0,
    admissions: adm?.count ?? 0,
  };
  let written = 0;
  for (const [key, value] of Object.entries(values)) {
    if (value === null) continue;
    await tx.dailyMetric.upsert({
      where: { branchId_date_key: { branchId, date, key } },
      create: { organizationId, branchId, date, key, value },
      update: { value },
    });
    written++;
  }
  return written;
}
