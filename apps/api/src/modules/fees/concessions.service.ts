import { Injectable } from '@nestjs/common';
import { applyConcession, resolveSetting, type zConcessionRequest } from '@smartschool/contracts';
import { closeActions, openAction, settingLayers } from '@smartschool/db';
import type { z } from 'zod';
import { AuditService } from '../../common/audit/audit.service';
import { requireBranch } from '../../common/auth/principal.decorator';
import type { Principal } from '../../common/context/request-context';
import { Db } from '../../common/db/db.service';
import { AppError, notFound } from '../../common/errors/app-error';
import { FeesSetupService } from './fees-setup.service';

const n = (v: bigint | number | null | undefined) => Number(v ?? 0);

/** FR-FEE-04: requested by office/accountant, approved by principal or (above a limit) the owner. */
@Injectable()
export class ConcessionsService {
  constructor(private readonly db: Db, private readonly audit: AuditService, private readonly setup: FeesSetupService) {}

  async request(p: Principal, input: z.infer<typeof zConcessionRequest>) {
    const tx = this.db.tx;
    const branchId = requireBranch(p);
    const student = await tx.student.findFirst({ where: { id: input.studentId, branchId } });
    if (!student) throw notFound('student');
    if (input.mode === 'percent' && input.value > 10_000) throw new AppError('VALIDATION_FAILED', { reason: 'percent_over_100' });
    const year = await tx.academicYear.findFirstOrThrow({ where: { branchId, isCurrent: true } });
    const open = await tx.invoice.findMany({ where: { studentId: student.id, academicYearId: year.id, paid: 0, status: { in: ['due', 'overdue'] } }, include: { lines: true } });
    const estimated = open.reduce((s, inv) => s + applyConcession(inv.lines.map((l) => ({ headId: l.headId, amount: n(l.amount) })), { mode: input.mode, value: input.value, headIds: input.headIds }).reduce((a, b) => a + b, 0), 0);
    const layers = await settingLayers(tx, p.organizationId, branchId);
    const level = estimated > resolveSetting('fees.concession.ownerApprovalAbovePaise', layers) ? 'owner' : 'principal';
    const c = await tx.concession.create({
      data: { organizationId: p.organizationId, branchId, studentId: student.id, academicYearId: year.id, type: input.type, mode: input.mode, value: BigInt(input.value), headIds: input.headIds, reason: input.reason, estimatedAmount: BigInt(estimated), approvalLevel: level, requestedBy: p.membershipId },
    });
    await openAction(tx, {
      organizationId: p.organizationId, branchId, type: 'concession', entityType: 'concession', entityId: c.id, dedupeKey: `concession:${c.id}`, assigneeRole: level,
      payload: { student: [student.firstName, student.lastName].filter(Boolean).join(' '), amount: estimated, type: input.type, reason: input.reason },
    });
    await this.audit.record({ action: 'concession.request', entityType: 'concession', entityId: c.id, after: c });
    return { ...c, value: n(c.value), estimatedAmount: estimated };
  }

  async decide(p: Principal, id: string, decision: 'approve' | 'reject', comment?: string) {
    const tx = this.db.tx;
    const branchIds = p.branchId ? [p.branchId] : p.allowedBranchIds;
    const c = await tx.concession.findFirst({ where: { id, branchId: { in: branchIds } } });
    if (!c) throw notFound('concession');
    if (c.status !== 'pending') throw new AppError('CONFLICT', { reason: 'already_decided' });
    if (c.approvalLevel === 'owner' && p.baseRoleKey !== 'owner') throw new AppError('FORBIDDEN', { reason: 'owner_approval_required' });
    const status = decision === 'approve' ? 'approved' : 'rejected';
    await tx.concession.update({ where: { id }, data: { status, decidedBy: p.membershipId, decidedAt: new Date(), comment: comment ?? null } });
    if (status === 'approved') await this.setup.applyConcessions(tx, c.studentId);
    await closeActions(tx, { entityType: 'concession', entityId: id }, p.membershipId);
    await this.audit.record({ action: `concession.${status}`, entityType: 'concession', entityId: id, before: { status: c.status }, after: { status, comment } });
    return { id, status };
  }

  async list(p: Principal, q: { studentId?: string; status?: string }) {
    const tx = this.db.tx;
    const rows = await tx.concession.findMany({
      where: { branchId: { in: p.branchId ? [p.branchId] : p.allowedBranchIds }, ...(q.studentId ? { studentId: q.studentId } : {}), ...(q.status && q.status !== 'all' ? { status: q.status as 'pending' } : {}) },
      orderBy: { createdAt: 'desc' },
      take: 200,
    });
    const students = await tx.student.findMany({ where: { id: { in: rows.map((r) => r.studentId) } }, select: { id: true, firstName: true, lastName: true, admissionNo: true } });
    const by = new Map(students.map((s) => [s.id, s]));
    return rows.map((r) => ({ ...r, value: n(r.value), estimatedAmount: n(r.estimatedAmount), studentName: [by.get(r.studentId)?.firstName, by.get(r.studentId)?.lastName].filter(Boolean).join(' '), admissionNo: by.get(r.studentId)?.admissionNo }));
  }
}
