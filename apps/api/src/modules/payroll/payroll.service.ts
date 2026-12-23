import { Injectable } from '@nestjs/common';
import {
  type BankDetails,
  DEFAULT_PAY_COMPONENTS,
  type PayComponent,
  type PayLine,
  bankCsv,
  computePay,
  daysInMonth,
  type zPayAdjustment,
  type zPayslipEdit,
  type zSalaryStructure,
  type zStaffSalary,
} from '@smartschool/contracts';
import { type Tx, enqueueMessages } from '@smartschool/db';
import { formatINR } from '@smartschool/i18n';
import type { z } from 'zod';
import { AuditService } from '../../common/audit/audit.service';
import { requireBranch } from '../../common/auth/principal.decorator';
import type { Principal } from '../../common/context/request-context';
import { FieldCrypto } from '../../common/crypto/field-crypto';
import { Db } from '../../common/db/db.service';
import { AppError, notFound } from '../../common/errors/app-error';

const n = (v: bigint | number) => Number(v);
const monthRange = (month: string) => {
  const from = new Date(`${month}-01T00:00:00Z`);
  const to = new Date(Date.UTC(from.getUTCFullYear(), from.getUTCMonth() + 1, 1));
  return { from, to };
};

/** FR-PAY-01..03 salary structures, monthly runs with lock, payslips and the bank transfer file. */
@Injectable()
export class PayrollService {
  constructor(
    private readonly db: Db,
    private readonly audit: AuditService,
    private readonly crypto: FieldCrypto,
  ) {}

  // ───────────── structures ─────────────

  async structures(p: Principal) {
    const tx = this.db.tx;
    const branchId = requireBranch(p);
    const rows = await tx.salaryStructure.findMany({ where: { branchId, archivedAt: null }, orderBy: { name: 'asc' } });
    const counts = await tx.staffSalary.groupBy({ by: ['structureId'], where: { branchId }, _count: { _all: true } });
    return { defaults: DEFAULT_PAY_COMPONENTS, structures: rows.map((s) => ({ id: s.id, name: s.name, components: s.components as PayComponent[], staff: counts.find((c) => c.structureId === s.id)?._count._all ?? 0 })) };
  }

  async createStructure(p: Principal, input: z.infer<typeof zSalaryStructure>) {
    const tx = this.db.tx;
    const branchId = requireBranch(p);
    if (await tx.salaryStructure.findFirst({ where: { branchId, name: input.name } })) throw new AppError('CONFLICT', { reason: 'duplicate_name' });
    const s = await tx.salaryStructure.create({ data: { organizationId: p.organizationId, branchId, name: input.name, components: input.components } });
    await this.audit.record({ action: 'payroll.structure.create', entityType: 'salary_structure', entityId: s.id, after: input });
    return { id: s.id };
  }

  /** Changes apply to the next run computed; locked payslips keep the lines they were computed with. */
  async updateStructure(p: Principal, id: string, input: z.infer<typeof zSalaryStructure>) {
    const tx = this.db.tx;
    const s = await tx.salaryStructure.findFirst({ where: { id, branchId: requireBranch(p), archivedAt: null } });
    if (!s) throw notFound('salary_structure');
    if (input.name !== s.name && (await tx.salaryStructure.findFirst({ where: { branchId: s.branchId, name: input.name } }))) throw new AppError('CONFLICT', { reason: 'duplicate_name' });
    await tx.salaryStructure.update({ where: { id }, data: { name: input.name, components: input.components } });
    await this.audit.record({ action: 'payroll.structure.update', entityType: 'salary_structure', entityId: id, before: { name: s.name, components: s.components }, after: input });
    return { id };
  }

  // ───────────── staff salaries ─────────────

  async staff(p: Principal) {
    const tx = this.db.tx;
    const branchId = requireBranch(p);
    const staff = await tx.staff.findMany({ where: { branchId, status: 'active' }, orderBy: { name: 'asc' } });
    const salaries = await tx.staffSalary.findMany({ where: { branchId } });
    return staff.map((s) => {
      const sal = salaries.find((x) => x.staffId === s.id);
      return {
        staffId: s.id, name: s.name, employeeCode: s.employeeCode, designation: s.designation, bankLast4: s.bankLast4,
        salary: sal ? { structureId: sal.structureId, monthlyBasic: n(sal.monthlyBasic), overrides: sal.overrides as Record<string, number> } : null,
      };
    });
  }

  async setSalary(p: Principal, staffId: string, input: z.infer<typeof zStaffSalary>) {
    const tx = this.db.tx;
    const branchId = requireBranch(p);
    const staff = await tx.staff.findFirst({ where: { id: staffId, branchId } });
    if (!staff) throw notFound('staff');
    if (!(await tx.salaryStructure.findFirst({ where: { id: input.structureId, branchId, archivedAt: null } }))) throw notFound('salary_structure');
    const before = await tx.staffSalary.findUnique({ where: { staffId } });
    const data = { structureId: input.structureId, monthlyBasic: BigInt(input.monthlyBasic), overrides: input.overrides };
    await tx.staffSalary.upsert({ where: { staffId }, create: { organizationId: p.organizationId, branchId, staffId, ...data }, update: data });
    await this.audit.record({ action: 'payroll.salary.set', entityType: 'staff', entityId: staffId, before: before && { structureId: before.structureId, monthlyBasic: n(before.monthlyBasic), overrides: before.overrides }, after: input });
    return { staffId };
  }

  // ───────────── runs ─────────────

  async runs(p: Principal) {
    const rows = await this.db.tx.payrollRun.findMany({ where: { branchId: requireBranch(p) }, orderBy: { month: 'desc' }, include: { _count: { select: { payslips: true } } } });
    return rows.map((r) => ({ id: r.id, month: r.month, status: r.status, staff: r._count.payslips, gross: n(r.gross), deductions: n(r.deductions), net: n(r.net), lockedAt: r.lockedAt }));
  }

  /**
   * Leave without pay from staff attendance: absent = 1 day, half day = ½, and days on approved
   * unpaid leave (LWP type). Unmarked days count as present.
   */
  private async lopDays(tx: Tx, branchId: string, month: string, staffIds: string[]) {
    const { from, to } = monthRange(month);
    const marks = await tx.staffAttendance.findMany({ where: { branchId, staffId: { in: staffIds }, date: { gte: from, lt: to } } });
    const unpaid = await tx.staffLeaveRequest.findMany({ where: { branchId, staffId: { in: staffIds }, status: 'approved', fromDate: { lt: to }, toDate: { gte: from }, leaveTypeId: { in: (await tx.leaveType.findMany({ where: { branchId, paid: false } })).map((t) => t.id) } } });
    const out = new Map<string, number>();
    for (const m of marks) {
      let d = 0;
      if (m.source !== 'leave') d = m.status === 'absent' ? 1 : m.status === 'half_day' ? 0.5 : 0;
      else if (unpaid.some((l) => l.staffId === m.staffId && l.fromDate <= m.date && l.toDate >= m.date)) d = m.status === 'half_day' ? 0.5 : 1;
      if (d) out.set(m.staffId, (out.get(m.staffId) ?? 0) + d);
    }
    return out;
  }

  private async computeSlips(tx: Tx, run: { id: string; organizationId: string; branchId: string; month: string }, keepManual: Map<string, { lopDays: number; lopAuto: number; note: string | null }>) {
    const salaries = await tx.staffSalary.findMany({ where: { branchId: run.branchId } });
    const active = await tx.staff.findMany({ where: { id: { in: salaries.map((s) => s.staffId) }, status: 'active' }, select: { id: true } });
    const staffIds = active.map((s) => s.id);
    const structures = await tx.salaryStructure.findMany({ where: { id: { in: salaries.map((s) => s.structureId) } } });
    const lop = await this.lopDays(tx, run.branchId, run.month, staffIds);
    const adjustments = await tx.payAdjustment.groupBy({ by: ['staffId'], where: { branchId: run.branchId, month: run.month }, _sum: { amount: true } });
    const days = daysInMonth(run.month);
    await tx.payslip.deleteMany({ where: { runId: run.id } });
    let gross = 0;
    let deductions = 0;
    let net = 0;
    for (const staffId of staffIds) {
      const sal = salaries.find((s) => s.staffId === staffId)!;
      const st = structures.find((s) => s.id === sal.structureId)!;
      const auto = lop.get(staffId) ?? 0;
      const manual = keepManual.get(staffId);
      // A reviewer's LOP edit survives recomputation unless attendance changed underneath it.
      const lopDays = manual && manual.lopAuto === auto ? manual.lopDays : auto;
      const arrears = n(adjustments.find((a) => a.staffId === staffId)?._sum.amount ?? 0n);
      const r = computePay({ monthlyBasic: n(sal.monthlyBasic), components: st.components as PayComponent[], overrides: sal.overrides as Record<string, number>, daysInMonth: days, lopDays, arrears });
      await tx.payslip.create({
        data: {
          organizationId: run.organizationId, branchId: run.branchId, runId: run.id, staffId, daysInMonth: days, lopDays, lopAuto: auto,
          lines: r.lines as unknown as object[], gross: BigInt(r.gross), deductions: BigInt(r.deductions), net: BigInt(r.net), arrears: BigInt(arrears), note: manual?.note ?? null,
        },
      });
      gross += r.gross;
      deductions += r.deductions;
      net += r.net;
    }
    await tx.payrollRun.update({ where: { id: run.id }, data: { gross: BigInt(gross), deductions: BigInt(deductions), net: BigInt(net) } });
    return { staff: staffIds.length, gross, deductions, net };
  }

  async createRun(p: Principal, month: string) {
    const tx = this.db.tx;
    const branchId = requireBranch(p);
    const branch = await tx.branch.findUniqueOrThrow({ where: { id: branchId } });
    const now = new Intl.DateTimeFormat('en-CA', { timeZone: branch.timezone, year: 'numeric', month: '2-digit' }).format(new Date()).slice(0, 7);
    if (month > now) throw new AppError('VALIDATION_FAILED', { fields: [{ path: 'month', message: 'future_month' }] });
    if (await tx.payrollRun.findUnique({ where: { branchId_month: { branchId, month } } })) throw new AppError('CONFLICT', { reason: 'run_exists' });
    if (!(await tx.staffSalary.count({ where: { branchId } }))) throw new AppError('VALIDATION_FAILED', { reason: 'no_salaries' });
    const run = await tx.payrollRun.create({ data: { organizationId: p.organizationId, branchId, month, createdBy: p.membershipId } });
    const totals = await this.computeSlips(tx, run, new Map());
    await this.audit.record({ action: 'payroll.run.create', entityType: 'payroll_run', entityId: run.id, after: { month, ...totals } });
    return { id: run.id, ...totals };
  }

  private async draft(tx: Tx, p: Principal, id: string) {
    const run = await tx.payrollRun.findFirst({ where: { id, branchId: requireBranch(p) } });
    if (!run) throw notFound('payroll_run');
    if (run.status === 'locked') throw new AppError('CONFLICT', { reason: 'run_locked' });
    return run;
  }

  async recompute(p: Principal, id: string) {
    const tx = this.db.tx;
    const run = await this.draft(tx, p, id);
    const slips = await tx.payslip.findMany({ where: { runId: id } });
    const keep = new Map(slips.map((s) => [s.staffId, { lopDays: Number(s.lopDays), lopAuto: Number(s.lopAuto), note: s.note }]));
    const totals = await this.computeSlips(tx, run, keep);
    await this.audit.record({ action: 'payroll.run.recompute', entityType: 'payroll_run', entityId: id, after: totals });
    return totals;
  }

  async deleteRun(p: Principal, id: string) {
    const tx = this.db.tx;
    const run = await this.draft(tx, p, id);
    await tx.payrollRun.delete({ where: { id: run.id } });
    await this.audit.record({ action: 'payroll.run.delete', entityType: 'payroll_run', entityId: id, before: { month: run.month } });
    return { deleted: true };
  }

  async run(p: Principal, id: string) {
    const tx = this.db.tx;
    const run = await tx.payrollRun.findFirst({ where: { id, branchId: requireBranch(p) }, include: { payslips: true } });
    if (!run) throw notFound('payroll_run');
    const staff = await tx.staff.findMany({ where: { id: { in: run.payslips.map((s) => s.staffId) } }, select: { id: true, name: true, employeeCode: true, designation: true, bankLast4: true } });
    return {
      id: run.id, month: run.month, status: run.status, lockedAt: run.lockedAt, gross: n(run.gross), deductions: n(run.deductions), net: n(run.net),
      payslips: run.payslips
        .map((s) => {
          const st = staff.find((x) => x.id === s.staffId)!;
          return { id: s.id, staffId: s.staffId, name: st.name, employeeCode: st.employeeCode, designation: st.designation, hasBank: !!st.bankLast4, number: s.number, lopDays: Number(s.lopDays), lopAuto: Number(s.lopAuto), arrears: n(s.arrears), gross: n(s.gross), deductions: n(s.deductions), net: n(s.net), note: s.note };
        })
        .sort((a, b) => a.name.localeCompare(b.name)),
    };
  }

  /** Review step: correct leave without pay for one person before the lock. */
  async editPayslip(p: Principal, runId: string, payslipId: string, input: z.infer<typeof zPayslipEdit>) {
    const tx = this.db.tx;
    const run = await this.draft(tx, p, runId);
    const slip = await tx.payslip.findFirst({ where: { id: payslipId, runId } });
    if (!slip) throw notFound('payslip');
    if (input.lopDays > slip.daysInMonth) throw new AppError('VALIDATION_FAILED', { fields: [{ path: 'lopDays', message: 'too_many_days' }] });
    const sal = await tx.staffSalary.findUniqueOrThrow({ where: { staffId: slip.staffId } });
    const st = await tx.salaryStructure.findUniqueOrThrow({ where: { id: sal.structureId } });
    const r = computePay({ monthlyBasic: n(sal.monthlyBasic), components: st.components as PayComponent[], overrides: sal.overrides as Record<string, number>, daysInMonth: slip.daysInMonth, lopDays: input.lopDays, arrears: n(slip.arrears) });
    await tx.payslip.update({ where: { id: slip.id }, data: { lopDays: input.lopDays, note: input.note ?? null, lines: r.lines as unknown as object[], gross: BigInt(r.gross), deductions: BigInt(r.deductions), net: BigInt(r.net) } });
    const all = await tx.payslip.aggregate({ where: { runId }, _sum: { gross: true, deductions: true, net: true } });
    await tx.payrollRun.update({ where: { id: run.id }, data: { gross: all._sum.gross ?? 0n, deductions: all._sum.deductions ?? 0n, net: all._sum.net ?? 0n } });
    await this.audit.record({ action: 'payroll.payslip.edit', entityType: 'payslip', entityId: slip.id, before: { lopDays: Number(slip.lopDays), net: n(slip.net) }, after: { ...input, net: r.net } });
    return { net: r.net };
  }

  /** FR-PAY-02 lock: numbers the payslips and tells each person. Nothing in a locked run changes again. */
  async lock(p: Principal, id: string) {
    const tx = this.db.tx;
    const run = await this.draft(tx, p, id);
    const branch = await tx.branch.findUniqueOrThrow({ where: { id: run.branchId } });
    const slips = await tx.payslip.findMany({ where: { runId: id } });
    const staff = await tx.staff.findMany({ where: { id: { in: slips.map((s) => s.staffId) } } });
    const users = await tx.user.findMany({ where: { id: { in: staff.map((s) => s.userId) } }, select: { id: true, preferredLanguage: true } });
    const ordered = slips.map((s) => ({ s, st: staff.find((x) => x.id === s.staffId)! })).sort((a, b) => a.st.employeeCode.localeCompare(b.st.employeeCode));
    for (const [i, { s }] of ordered.entries()) await tx.payslip.update({ where: { id: s.id }, data: { number: `PS/${branch.code}/${run.month}/${String(i + 1).padStart(4, '0')}` } });
    await tx.payrollRun.update({ where: { id }, data: { status: 'locked', lockedAt: new Date(), lockedBy: p.membershipId } });
    for (const { s, st } of ordered) {
      await enqueueMessages(tx, {
        organizationId: run.organizationId, branchId: run.branchId, templateKey: 'payslip_ready', channels: ['in_app'],
        params: { school: branch.name, month: run.month, amount: formatINR(s.net), link: `/payslips/${s.id}` },
        recipients: [{ key: st.userId, userId: st.userId, mobile: st.mobile, language: users.find((u) => u.id === st.userId)?.preferredLanguage ?? 'en' }], idempotencyPrefix: `payslip:${s.id}`,
      });
    }
    await this.audit.record({ action: 'payroll.run.lock', entityType: 'payroll_run', entityId: id, after: { month: run.month, payslips: slips.length, net: n(run.net) } });
    return { locked: true, payslips: slips.length };
  }

  /** Bank transfer file for a locked run; people without bank details are listed, not paid. */
  async bankFile(p: Principal, id: string) {
    const tx = this.db.tx;
    const run = await tx.payrollRun.findFirst({ where: { id, branchId: requireBranch(p) }, include: { payslips: true } });
    if (!run) throw notFound('payroll_run');
    if (run.status !== 'locked') throw new AppError('CONFLICT', { reason: 'run_not_locked' });
    const staff = await tx.staff.findMany({ where: { id: { in: run.payslips.map((s) => s.staffId) } } });
    const rows: Parameters<typeof bankCsv>[0] = [];
    const missing: string[] = [];
    for (const s of run.payslips.filter((x) => x.net > 0n)) {
      const st = staff.find((x) => x.id === s.staffId)!;
      if (!st.bankDetailsEnc) {
        missing.push(st.name);
        continue;
      }
      const b = this.crypto.decryptJson<BankDetails>(st.bankDetailsEnc);
      rows.push({ name: b.accountName, accountNumber: b.accountNumber, ifsc: b.ifsc, amount: n(s.net), narration: `Salary ${run.month} ${st.employeeCode}` });
    }
    await this.audit.record({ action: 'payroll.bank_file.export', entityType: 'payroll_run', entityId: id, after: { rows: rows.length, missing: missing.length } });
    return { csv: bankCsv(rows), missing };
  }

  async addAdjustment(p: Principal, input: z.infer<typeof zPayAdjustment>) {
    const tx = this.db.tx;
    const branchId = requireBranch(p);
    if (!(await tx.staff.findFirst({ where: { id: input.staffId, branchId } }))) throw notFound('staff');
    const run = await tx.payrollRun.findUnique({ where: { branchId_month: { branchId, month: input.month } } });
    if (run?.status === 'locked') throw new AppError('CONFLICT', { reason: 'run_locked' });
    const a = await tx.payAdjustment.create({ data: { organizationId: p.organizationId, branchId, staffId: input.staffId, month: input.month, amount: BigInt(input.amount), reason: input.reason, createdBy: p.membershipId } });
    await this.audit.record({ action: 'payroll.adjustment.create', entityType: 'staff', entityId: input.staffId, after: input });
    return { id: a.id, recomputeNeeded: run?.status === 'draft' };
  }

  // ───────────── payslips (FR-PAY-03) ─────────────

  async myPayslips(p: Principal) {
    const tx = this.db.tx;
    const staff = await tx.staff.findMany({ where: { userId: p.userId, organizationId: p.organizationId }, select: { id: true } });
    const slips = await tx.payslip.findMany({ where: { staffId: { in: staff.map((s) => s.id) }, run: { status: 'locked' } }, include: { run: { select: { month: true } } }, orderBy: { run: { month: 'desc' } } });
    return slips.map((s) => ({ id: s.id, month: s.run.month, number: s.number, net: n(s.net), gross: n(s.gross), deductions: n(s.deductions) }));
  }

  /** Visible only to the person and to payroll managers (FR-PAY-03); others get 404. */
  async payslip(p: Principal, id: string) {
    const tx = this.db.tx;
    const slip = await tx.payslip.findFirst({ where: { id }, include: { run: true } });
    if (!slip) throw notFound('payslip');
    const staff = await tx.staff.findUniqueOrThrow({ where: { id: slip.staffId } });
    const own = staff.userId === p.userId;
    const manages = p.permissions.has('payroll.manage') && (p.permissions.get('payroll.manage') === 'O' ? p.allowedBranchIds.includes(slip.branchId) : p.branchId === slip.branchId);
    if (!(own && slip.run.status === 'locked') && !manages) throw notFound('payslip');
    const branch = await tx.branch.findUniqueOrThrow({ where: { id: slip.branchId }, include: { organization: true } });
    return {
      id: slip.id, number: slip.number, month: slip.run.month, status: slip.run.status, school: branch.organization.name, branch: branch.name, address: branch.address,
      staff: { name: staff.name, employeeCode: staff.employeeCode, designation: staff.designation, department: staff.department, bankLast4: staff.bankLast4 },
      daysInMonth: slip.daysInMonth, lopDays: Number(slip.lopDays), lines: slip.lines as unknown as PayLine[], gross: n(slip.gross), deductions: n(slip.deductions), net: n(slip.net), note: slip.note,
    };
  }
}
