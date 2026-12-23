import { Injectable } from '@nestjs/common';
import { isoDate, parseIsoDate, todayIn } from '@smartschool/contracts';
import ExcelJS from 'exceljs';
import { requireBranch } from '../../common/auth/principal.decorator';
import type { Principal } from '../../common/context/request-context';
import { Db } from '../../common/db/db.service';

const n = (v: bigint | number | null | undefined) => Number(v ?? 0);
const BUCKETS = [
  { key: '0_30', max: 30 },
  { key: '31_60', max: 60 },
  { key: '61_90', max: 90 },
  { key: '90_plus', max: Infinity },
] as const;

/** FR-FEE-12 reports: collection, outstanding by class, defaulters with ageing, concessions; Excel export. */
@Injectable()
export class FeesReportsService {
  constructor(private readonly db: Db) {}

  private branchIds(p: Principal) {
    return p.branchId ? [p.branchId] : p.allowedBranchIds;
  }

  /** FR-FEE-14 online collections per branch and where they settle (linked account or the school's main account). */
  async settlement(p: Principal, from: string, to: string) {
    const tx = this.db.tx;
    const ids = this.branchIds(p);
    const branches = await tx.branch.findMany({ where: { id: { in: ids } }, select: { id: true, name: true, code: true, paymentAccountId: true }, orderBy: { name: 'asc' } });
    const rows = await tx.payment.groupBy({ by: ['branchId'], where: { branchId: { in: ids }, mode: 'online', status: 'success', receivedOn: { gte: parseIsoDate(from), lte: parseIsoDate(to) } }, _sum: { amount: true, settlementFee: true }, _count: true });
    const out = branches.map((b) => {
      const r = rows.find((x) => x.branchId === b.id);
      const gross = n(r?._sum.amount ?? 0n);
      const fees = n(r?._sum.settlementFee ?? 0n);
      return { branchId: b.id, branch: b.name, code: b.code, settlesTo: b.paymentAccountId ?? null, payments: r?._count ?? 0, gross, gatewayFees: fees, net: gross - fees };
    });
    return { from, to, branches: out, total: out.reduce((t, x) => t + x.gross, 0) };
  }

  async collection(p: Principal, from: string, to: string) {
    const tx = this.db.tx;
    const range = { gte: parseIsoDate(from), lte: parseIsoDate(to) };
    const payments = await tx.payment.findMany({
      where: { branchId: { in: this.branchIds(p) }, receivedOn: range, status: 'success' },
      include: { allocations: { where: { reversedAt: null }, include: { invoice: { include: { lines: true } } } } },
    });
    const byDay = new Map<string, number>();
    const byMode = new Map<string, number>();
    const byHead = new Map<string, number>();
    for (const pay of payments) {
      const day = isoDate(pay.receivedOn!);
      byDay.set(day, (byDay.get(day) ?? 0) + n(pay.amount));
      byMode.set(pay.mode, (byMode.get(pay.mode) ?? 0) + n(pay.amount));
      for (const a of pay.allocations) {
        // Split each allocation across the invoice's lines in proportion to their net amounts.
        const nets = a.invoice.lines.map((l) => ({ name: l.name, net: n(l.amount) - n(l.concession) }));
        const total = nets.reduce((s, x) => s + x.net, 0) || 1;
        for (const l of nets) byHead.set(l.name, (byHead.get(l.name) ?? 0) + Math.round((n(a.amount) * l.net) / total));
      }
    }
    const toRows = (m: Map<string, number>) => [...m.entries()].map(([key, amount]) => ({ key, amount })).sort((a, b) => b.amount - a.amount);
    return {
      from, to,
      total: payments.reduce((s, x) => s + n(x.amount), 0),
      count: payments.length,
      byDay: [...byDay.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([key, amount]) => ({ key, amount })),
      byMode: toRows(byMode),
      byHead: toRows(byHead),
    };
  }

  async outstanding(p: Principal) {
    const tx = this.db.tx;
    const today = todayIn();
    const rows = await tx.$queryRaw<Array<{ className: string; classOrder: number; students: number; due: bigint; overdue: bigint }>>`
      SELECT c.name AS "className", c."order" AS "classOrder", COUNT(DISTINCT i.student_id)::int AS students,
             SUM(i.balance) AS due, SUM(CASE WHEN i.due_on < ${today}::date THEN i.balance ELSE 0 END) AS overdue
      FROM invoices i
      JOIN enrolments e ON e.student_id = i.student_id AND e.academic_year_id = i.academic_year_id
      JOIN sections s ON s.id = e.section_id
      JOIN classes c ON c.id = s.class_id
      WHERE i.branch_id = ANY(${this.branchIds(p)}::uuid[]) AND i.status IN ('due','partially_paid','overdue') AND i.balance > 0
      GROUP BY c.name, c."order" ORDER BY c."order"`;
    return rows.map((r) => ({ className: r.className, students: r.students, due: n(r.due), overdue: n(r.overdue) }));
  }

  /** Defaulters: students with overdue balance, aged by their oldest unpaid due date. */
  async defaulters(p: Principal, bucket?: string) {
    const tx = this.db.tx;
    const today = todayIn();
    const invoices = await tx.invoice.findMany({
      where: { branchId: { in: this.branchIds(p) }, status: { in: ['partially_paid', 'overdue', 'due'] }, balance: { gt: 0 }, dueOn: { lt: today } },
      select: { studentId: true, balance: true, dueOn: true },
    });
    const byStudent = new Map<string, { overdue: number; oldest: Date }>();
    for (const i of invoices) {
      const cur = byStudent.get(i.studentId) ?? { overdue: 0, oldest: i.dueOn };
      cur.overdue += n(i.balance);
      if (i.dueOn < cur.oldest) cur.oldest = i.dueOn;
      byStudent.set(i.studentId, cur);
    }
    const students = await tx.student.findMany({
      where: { id: { in: [...byStudent.keys()] } },
      include: { enrolments: { where: { status: 'active' }, include: { section: { include: { class: true } } } }, guardians: { where: { isPrimary: true }, include: { guardian: true } } },
    });
    const rows = students.map((s) => {
      const d = byStudent.get(s.id)!;
      const days = Math.floor((today.getTime() - d.oldest.getTime()) / 864e5);
      const b = BUCKETS.find((x) => days <= x.max)!.key;
      return {
        id: s.id, name: [s.firstName, s.lastName].filter(Boolean).join(' '), admissionNo: s.admissionNo,
        section: s.enrolments[0] ? `${s.enrolments[0].section.class.name}-${s.enrolments[0].section.name}` : null,
        guardian: s.guardians[0]?.guardian.name ?? null, mobile: s.guardians[0]?.guardian.mobile ?? null,
        overdue: d.overdue, oldestDueOn: isoDate(d.oldest), daysOverdue: days, bucket: b,
      };
    });
    const summary = BUCKETS.map((x) => ({ bucket: x.key, students: rows.filter((r) => r.bucket === x.key).length, amount: rows.filter((r) => r.bucket === x.key).reduce((s, r) => s + r.overdue, 0) }));
    return { summary, students: rows.filter((r) => !bucket || r.bucket === bucket).sort((a, b) => b.overdue - a.overdue) };
  }

  async concessions(p: Principal) {
    const tx = this.db.tx;
    const rows = await tx.invoiceLine.groupBy({ by: ['name'], where: { invoice: { branchId: { in: this.branchIds(p) }, status: { not: 'cancelled' } }, concession: { gt: 0 } }, _sum: { concession: true }, _count: true });
    const byType = await tx.concession.groupBy({ by: ['type', 'status'], where: { branchId: { in: this.branchIds(p) } }, _count: true, _sum: { estimatedAmount: true } });
    return {
      byHead: rows.map((r) => ({ head: r.name, amount: n(r._sum.concession), lines: r._count })),
      byType: byType.map((r) => ({ type: r.type, status: r.status, count: r._count, amount: n(r._sum.estimatedAmount) })),
    };
  }

  /** Excel export (FR-FEE-12). Amounts in rupees with two decimals. */
  async toXlsx(kind: 'defaulters' | 'collection', p: Principal, q: { from?: string; to?: string; bucket?: string }): Promise<Buffer> {
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet(kind === 'defaulters' ? 'Defaulters' : 'Collection');
    const rupees = (v: number) => Math.round(v) / 100;
    if (kind === 'defaulters') {
      const d = await this.defaulters(p, q.bucket);
      ws.columns = [
        { header: 'Student', key: 'name', width: 26 }, { header: 'Admission No', key: 'admissionNo', width: 18 }, { header: 'Class', key: 'section', width: 10 },
        { header: 'Parent', key: 'guardian', width: 22 }, { header: 'Mobile', key: 'mobile', width: 16 }, { header: 'Overdue (₹)', key: 'overdue', width: 14 },
        { header: 'Oldest due', key: 'oldestDueOn', width: 12 }, { header: 'Days overdue', key: 'daysOverdue', width: 12 },
      ];
      for (const r of d.students) ws.addRow({ ...r, overdue: rupees(r.overdue) });
    } else {
      const c = await this.collection(p, q.from ?? isoDate(todayIn()), q.to ?? isoDate(todayIn()));
      ws.columns = [{ header: 'Group', key: 'group', width: 14 }, { header: 'Key', key: 'key', width: 30 }, { header: 'Amount (₹)', key: 'amount', width: 16 }];
      for (const r of c.byDay) ws.addRow({ group: 'Day', key: r.key, amount: rupees(r.amount) });
      for (const r of c.byMode) ws.addRow({ group: 'Mode', key: r.key, amount: rupees(r.amount) });
      for (const r of c.byHead) ws.addRow({ group: 'Fee head', key: r.key, amount: rupees(r.amount) });
      ws.addRow({ group: 'Total', key: '', amount: rupees(c.total) });
    }
    ws.getRow(1).font = { bold: true };
    return Buffer.from(await wb.xlsx.writeBuffer());
  }
}
