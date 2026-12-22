import { Injectable } from '@nestjs/common';
import { applyConcession, type FineRuleInput, isoDate, parseIsoDate, type StructureCreate, todayIn, type zFeeHead, type zFineRule, type zStructureUpdate } from '@smartschool/contracts';
import { nextSequenceBlock, type Prisma, recomputeInvoices, type Tx, uuidv7 } from '@smartschool/db';
import type { z } from 'zod';
import { AuditService } from '../../common/audit/audit.service';
import { requireBranch } from '../../common/auth/principal.decorator';
import type { Principal } from '../../common/context/request-context';
import { Db } from '../../common/db/db.service';
import { AppError, notFound } from '../../common/errors/app-error';

const n = (v: bigint | number | null | undefined) => Number(v ?? 0);

const DEFAULT_HEADS = [
  { code: 'TUITION', name: 'Tuition fee', nameHi: 'शिक्षण शुल्क', kind: 'tuition' },
  { code: 'ADMISSION', name: 'Admission fee', nameHi: 'प्रवेश शुल्क', kind: 'admission' },
  { code: 'ANNUAL', name: 'Annual charges', nameHi: 'वार्षिक शुल्क', kind: 'annual' },
  { code: 'EXAM', name: 'Examination fee', nameHi: 'परीक्षा शुल्क', kind: 'exam' },
  { code: 'LAB', name: 'Lab and computer fee', nameHi: 'प्रयोगशाला एवं कंप्यूटर शुल्क', kind: 'lab' },
  { code: 'ACTIVITY', name: 'Activity fee', nameHi: 'गतिविधि शुल्क', kind: 'activity' },
  { code: 'TRANSPORT', name: 'Transport fee', nameHi: 'परिवहन शुल्क', kind: 'transport' },
  { code: 'FINE', name: 'Late fine and charges', nameHi: 'विलंब शुल्क', kind: 'fine' },
] as const;

/** Fee setup (FR-FEE-00..05): heads, structures, invoice generation, concessions on invoices, fine rule. */
@Injectable()
export class FeesSetupService {
  constructor(private readonly db: Db, private readonly audit: AuditService) {}

  // ───────────── heads (FR-FEE-01) ─────────────

  heads(p: Principal) {
    return this.db.tx.feeHead.findMany({ where: { branchId: requireBranch(p), archivedAt: null }, orderBy: { createdAt: 'asc' } });
  }

  async ensureDefaultHeads(p: Principal) {
    const branchId = requireBranch(p);
    const res = await this.db.tx.feeHead.createMany({
      data: DEFAULT_HEADS.map((h) => ({ organizationId: p.organizationId, branchId, ...h })),
      skipDuplicates: true,
    });
    return { created: res.count };
  }

  async createHead(p: Principal, input: z.infer<typeof zFeeHead>) {
    const branchId = requireBranch(p);
    if (await this.db.tx.feeHead.findFirst({ where: { branchId, code: input.code } })) throw new AppError('CONFLICT', { field: 'code' });
    const head = await this.db.tx.feeHead.create({ data: { organizationId: p.organizationId, branchId, ...input, nameHi: input.nameHi ?? null } });
    await this.audit.record({ action: 'fee_head.create', entityType: 'fee_head', entityId: head.id, after: head });
    return head;
  }

  // ───────────── structures (FR-FEE-02) ─────────────

  async structures(p: Principal) {
    const branchId = requireBranch(p);
    const year = await this.currentYear(branchId);
    const rows = await this.db.tx.feeStructure.findMany({
      where: { branchId, academicYearId: year.id, archivedAt: null },
      include: { installments: { include: { lines: true }, orderBy: { order: 'asc' } } },
      orderBy: { createdAt: 'asc' },
    });
    const classes = await this.db.tx.class.findMany({ where: { id: { in: rows.map((r) => r.classId).filter((x): x is string => !!x) } } });
    const counts = await this.db.tx.studentFeePlan.groupBy({ by: ['structureId'], where: { structureId: { in: rows.map((r) => r.id) } }, _count: true });
    return rows.map((r) => ({
      ...r,
      className: classes.find((c) => c.id === r.classId)?.name ?? null,
      students: counts.find((c) => c.structureId === r.id)?._count ?? 0,
      annualTotal: r.installments.reduce((s, i) => s + i.lines.reduce((t, l) => t + n(l.amount), 0), 0),
      installments: r.installments.map((i) => ({ ...i, dueOn: isoDate(i.dueOn), total: i.lines.reduce((t, l) => t + n(l.amount), 0) })),
    }));
  }

  /** One structure per class with the same installments (wizard creates many at once). */
  async createStructures(p: Principal, input: StructureCreate) {
    const tx = this.db.tx;
    const branchId = requireBranch(p);
    const year = await this.currentYear(branchId);
    await this.assertHeads(tx, branchId, input.installments.flatMap((i) => i.lines.map((l) => l.headId)));
    const classes = await tx.class.findMany({ where: { id: { in: input.classIds }, academicYearId: year.id } });
    if (classes.length !== new Set(input.classIds).size) throw notFound('class');
    const ids: string[] = [];
    for (const cls of classes) {
      const s = await tx.feeStructure.create({
        data: {
          organizationId: p.organizationId,
          branchId,
          academicYearId: year.id,
          classId: cls.id,
          category: input.category,
          name: input.name,
          plan: input.plan,
          installments: {
            create: input.installments.map((inst, i) => ({
              organizationId: p.organizationId,
              name: inst.name,
              dueOn: parseIsoDate(inst.dueOn),
              order: i + 1,
              lines: { create: inst.lines.filter((l) => l.amount > 0).map((l) => ({ organizationId: p.organizationId, headId: l.headId, amount: BigInt(l.amount) })) },
            })),
          },
        },
      });
      ids.push(s.id);
    }
    await this.audit.record({ action: 'fee_structure.create', entityType: 'fee_structure', after: { ...input, structureIds: ids } });
    return { ids };
  }

  /** FR-FEE-02: changes apply to future unpaid installments only, never to paid history. */
  async updateStructure(p: Principal, id: string, input: z.infer<typeof zStructureUpdate>) {
    const tx = this.db.tx;
    const structure = await tx.feeStructure.findFirst({ where: { id, branchId: requireBranch(p) }, include: { installments: { include: { lines: true }, orderBy: { order: 'asc' } } } });
    if (!structure) throw notFound('fee_structure');
    await this.assertHeads(tx, structure.branchId, input.installments.flatMap((i) => i.lines.map((l) => l.headId)));
    const invoiced = await tx.invoice.count({ where: { structureId: id } });
    if (invoiced > 0 && input.installments.length !== structure.installments.length) throw new AppError('CONFLICT', { reason: 'installment_count_locked' });
    const today = todayIn();
    let updatedInvoices = 0;
    if (invoiced === 0) {
      await tx.feeInstallment.deleteMany({ where: { structureId: id } });
      for (const [i, inst] of input.installments.entries()) {
        await tx.feeInstallment.create({
          data: { organizationId: structure.organizationId, structureId: id, name: inst.name, dueOn: parseIsoDate(inst.dueOn), order: i + 1, lines: { create: inst.lines.filter((l) => l.amount > 0).map((l) => ({ organizationId: structure.organizationId, headId: l.headId, amount: BigInt(l.amount) })) } },
        });
      }
    } else {
      const heads = await tx.feeHead.findMany({ where: { branchId: structure.branchId } });
      for (const [i, inst] of input.installments.entries()) {
        const existing = structure.installments[i]!;
        await tx.feeInstallment.update({ where: { id: existing.id }, data: { name: inst.name, dueOn: parseIsoDate(inst.dueOn) } });
        await tx.feeInstallmentLine.deleteMany({ where: { installmentId: existing.id } });
        await tx.feeInstallmentLine.createMany({ data: inst.lines.filter((l) => l.amount > 0).map((l) => ({ organizationId: structure.organizationId, installmentId: existing.id, headId: l.headId, amount: BigInt(l.amount) })) });
        if (input.applyTo !== 'future_unpaid') continue;
        const invoices = await tx.invoice.findMany({ where: { installmentId: existing.id, paid: 0, status: { in: ['due', 'overdue'] }, dueOn: { gte: today } } });
        for (const inv of invoices) {
          await tx.invoiceLine.deleteMany({ where: { invoiceId: inv.id, headId: { not: null }, NOT: { name: { startsWith: 'Cheque bounce' } } } });
          await tx.invoiceLine.createMany({
            data: inst.lines.filter((l) => l.amount > 0).map((l) => {
              const h = heads.find((x) => x.id === l.headId)!;
              return { organizationId: inv.organizationId, invoiceId: inv.id, headId: l.headId, name: h.name, amount: BigInt(l.amount), gstRateBp: h.gstRateBp };
            }),
          });
          await tx.invoice.update({ where: { id: inv.id }, data: { dueOn: parseIsoDate(inst.dueOn), title: inst.name } });
          await this.applyConcessions(tx, inv.studentId, [inv.id]);
          updatedInvoices++;
        }
      }
    }
    await this.audit.record({ action: 'fee_structure.update', entityType: 'fee_structure', entityId: id, before: structure, after: { ...input, updatedInvoices } });
    return { id, updatedInvoices };
  }

  /**
   * FR-FEE-03: assigns a structure and creates one invoice per installment per student, with
   * gap-free invoice numbers reserved in one block. Left students and existing plans are skipped.
   */
  async assign(p: Principal, structureId: string, studentIds: string[]) {
    const tx = this.db.tx;
    const s = await tx.feeStructure.findFirst({ where: { id: structureId, branchId: requireBranch(p) }, include: { installments: { include: { lines: true }, orderBy: { order: 'asc' } } } });
    if (!s) throw notFound('fee_structure');
    const year = await tx.academicYear.findUniqueOrThrow({ where: { id: s.academicYearId } });
    if (year.status === 'closed') throw new AppError('ACADEMIC_YEAR_CLOSED');
    const where: Prisma.StudentWhereInput = {
      branchId: s.branchId,
      status: 'active',
      enrolments: { some: { academicYearId: s.academicYearId, status: 'active', ...(s.classId ? { section: { classId: s.classId } } : {}) } },
      ...(studentIds.length ? { id: { in: studentIds } } : {}),
      ...(s.category === 'new' ? { admittedOn: { gte: year.startsOn } } : s.category === 'old' ? { admittedOn: { lt: year.startsOn } } : {}),
    };
    const students = await tx.student.findMany({ where, select: { id: true } });
    const already = new Set((await tx.studentFeePlan.findMany({ where: { structureId, studentId: { in: students.map((x) => x.id) } }, select: { studentId: true } })).map((x) => x.studentId));
    const targets = students.map((x) => x.id).filter((id) => !already.has(id));
    if (targets.length === 0) return { assigned: 0, invoices: 0 };
    const heads = await tx.feeHead.findMany({ where: { branchId: s.branchId } });
    const branch = await tx.branch.findUniqueOrThrow({ where: { id: s.branchId } });
    const count = targets.length * s.installments.length;
    const first = await nextSequenceBlock(tx, { organizationId: s.organizationId, branchId: s.branchId, key: 'invoice', period: year.name, count });
    const today = todayIn(branch.timezone);
    const invoices: Prisma.InvoiceCreateManyInput[] = [];
    const lines: Prisma.InvoiceLineCreateManyInput[] = [];
    let seq = first;
    for (const studentId of targets) {
      for (const inst of s.installments) {
        const id = uuidv7();
        const subtotal = inst.lines.reduce((t, l) => t + n(l.amount), 0);
        invoices.push({
          id, organizationId: s.organizationId, branchId: s.branchId, academicYearId: s.academicYearId, studentId, structureId: s.id, installmentId: inst.id,
          number: `INV/${branch.code}/${year.name}/${String(seq++).padStart(6, '0')}`, title: inst.name, dueOn: inst.dueOn,
          subtotal: BigInt(subtotal), total: BigInt(subtotal), balance: BigInt(subtotal), status: inst.dueOn < today ? 'overdue' : 'due',
        });
        for (const l of inst.lines) {
          const h = heads.find((x) => x.id === l.headId)!;
          lines.push({ organizationId: s.organizationId, invoiceId: id, headId: l.headId, name: h.name, amount: l.amount, gstRateBp: h.gstRateBp });
        }
      }
    }
    for (let i = 0; i < invoices.length; i += 1000) await tx.invoice.createMany({ data: invoices.slice(i, i + 1000) });
    for (let i = 0; i < lines.length; i += 2000) await tx.invoiceLine.createMany({ data: lines.slice(i, i + 2000) });
    await tx.studentFeePlan.createMany({ data: targets.map((studentId) => ({ organizationId: s.organizationId, studentId, structureId: s.id, assignedBy: p.membershipId })) });
    for (const studentId of targets) {
      if (await tx.concession.count({ where: { studentId, status: 'approved' } })) await this.applyConcessions(tx, studentId, invoices.filter((x) => x.studentId === studentId).map((x) => x.id!));
    }
    await this.audit.record({ action: 'fee_structure.assign', entityType: 'fee_structure', entityId: s.id, after: { students: targets.length, invoices: invoices.length } });
    return { assigned: targets.length, invoices: invoices.length };
  }

  /**
   * Recomputes concession on unpaid invoices from all approved concessions of the student
   * (FR-FEE-04). Partly paid invoices are left as they are.
   */
  async applyConcessions(tx: Tx, studentId: string, invoiceIds?: string[]) {
    const concessions = await tx.concession.findMany({ where: { studentId, status: 'approved' } });
    const invoices = await tx.invoice.findMany({
      where: { studentId, paid: 0, status: { in: ['due', 'overdue'] }, ...(invoiceIds ? { id: { in: invoiceIds } } : {}) },
      include: { lines: true },
    });
    for (const inv of invoices) {
      const feeLines = inv.lines.map((l) => ({ headId: l.headId, amount: n(l.amount) }));
      const perLine = feeLines.map(() => 0);
      for (const c of concessions.filter((x) => x.academicYearId === inv.academicYearId)) {
        const add = applyConcession(feeLines, { mode: c.mode as 'percent' | 'fixed', value: n(c.value), headIds: c.headIds });
        add.forEach((v, i) => (perLine[i] = Math.min(feeLines[i]!.amount, perLine[i]! + v)));
      }
      for (const [i, line] of inv.lines.entries()) {
        if (n(line.concession) !== perLine[i]) await tx.invoiceLine.update({ where: { id: line.id }, data: { concession: BigInt(perLine[i]!) } });
      }
    }
    await recomputeInvoices(tx, invoices.map((i) => i.id), todayIn());
  }

  // ───────────── fine rule (FR-FEE-05) ─────────────

  async fineRule(p: Principal) {
    return this.db.tx.fineRule.findFirst({ where: { branchId: requireBranch(p), active: true } });
  }

  async setFineRule(p: Principal, input: z.infer<typeof zFineRule>) {
    const tx = this.db.tx;
    const branchId = requireBranch(p);
    const before = await tx.fineRule.findFirst({ where: { branchId, active: true } });
    await tx.fineRule.updateMany({ where: { branchId, active: true }, data: { active: false } });
    const rule = await tx.fineRule.create({
      data: { organizationId: p.organizationId, branchId, type: input.type, amount: BigInt(input.amount), graceDays: input.graceDays, cap: input.cap !== undefined ? BigInt(input.cap) : null, slabs: input.slabs },
    });
    await this.audit.record({ action: 'fine_rule.set', entityType: 'fine_rule', entityId: rule.id, before, after: rule });
    return rule;
  }

  static ruleInput(rule: { type: string; amount: bigint; graceDays: number; cap: bigint | null; slabs: unknown }): FineRuleInput {
    return { type: rule.type as FineRuleInput['type'], amount: n(rule.amount), graceDays: rule.graceDays, cap: rule.cap === null ? null : n(rule.cap), slabs: (rule.slabs as FineRuleInput['slabs']) ?? [] };
  }

  // ───────────── helpers ─────────────

  private async currentYear(branchId: string) {
    const year = await this.db.tx.academicYear.findFirst({ where: { branchId, isCurrent: true } });
    if (!year) throw new AppError('VALIDATION_FAILED', { reason: 'no_current_year' });
    return year;
  }

  private async assertHeads(tx: Tx, branchId: string, headIds: string[]) {
    const ids = [...new Set(headIds)];
    if ((await tx.feeHead.count({ where: { id: { in: ids }, branchId } })) !== ids.length) throw notFound('fee_head');
  }
}
