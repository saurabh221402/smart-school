import { Injectable } from '@nestjs/common';
import { MODULE_KEYS, MODULES, type ModuleKey, SCOPE_RANK } from '@smartschool/contracts';
import { z } from 'zod';
import { AuditService } from '../../common/audit/audit.service';
import { IamService } from '../../common/auth/iam.service';
import { requireBranch } from '../../common/auth/principal.decorator';
import type { Principal } from '../../common/context/request-context';
import { Db } from '../../common/db/db.service';
import { AppError, notFound } from '../../common/errors/app-error';
import { zAcademicYearCreate, zBranchCreate, zBranchUpdate, zHolidayCreate, type zPaymentAccount } from './tenancy.schemas';

const asDate = (s: string) => new Date(`${s}T00:00:00.000Z`);

@Injectable()
export class TenancyService {
  constructor(private readonly db: Db, private readonly audit: AuditService, private readonly iam: IamService) {}

  async context(p: Principal) {
    const tx = this.db.tx;
    const [org, branches, year] = await Promise.all([
      tx.organization.findUniqueOrThrow({ where: { id: p.organizationId }, select: { id: true, name: true, planKey: true, planStatus: true, trialEndsOn: true } }),
      tx.branch.findMany({ where: { id: { in: p.allowedBranchIds } }, select: { id: true, name: true, code: true, board: true }, orderBy: { name: 'asc' } }),
      p.branchId ? tx.academicYear.findFirst({ where: { branchId: p.branchId, isCurrent: true }, select: { id: true, name: true } }) : null,
    ]);
    return {
      membershipId: p.membershipId,
      role: p.baseRoleKey,
      organization: org,
      branchId: p.branchId,
      branches,
      currentAcademicYear: year,
      permissions: Object.fromEntries(p.permissions),
      entitlements: [...p.entitlements],
      disabledModules: [...p.disabledModules],
    };
  }

  // ─────────── Branches (FR-TEN-01) ───────────

  listBranches(p: Principal) {
    return this.db.tx.branch.findMany({
      where: { id: { in: p.allowedBranchIds } },
      orderBy: { name: 'asc' },
    });
  }

  async createBranch(p: Principal, input: z.infer<typeof zBranchCreate>) {
    if (input.institutionType !== 'school') throw new AppError('INSTITUTION_TYPE_NOT_SUPPORTED');
    const tx = this.db.tx;
    const exists = await tx.branch.findFirst({ where: { organizationId: p.organizationId, code: input.code } });
    if (exists) throw new AppError('CONFLICT', { field: 'code' });
    const branch = await tx.branch.create({ data: { ...input, organizationId: p.organizationId } });
    await this.audit.record({ action: 'branch.create', entityType: 'branch', entityId: branch.id, after: branch, branchId: branch.id });
    this.iam.invalidate();
    return branch;
  }

  async updateBranch(p: Principal, id: string, input: z.infer<typeof zBranchUpdate>) {
    const before = await this.branchInScope(p, id, 'branch.settings.manage');
    if (before.archivedAt) throw new AppError('BRANCH_ARCHIVED');
    if (input.institutionType && input.institutionType !== 'school') throw new AppError('INSTITUTION_TYPE_NOT_SUPPORTED');
    const after = await this.db.tx.branch.update({ where: { id }, data: input });
    await this.audit.record({ action: 'branch.update', entityType: 'branch', entityId: id, before, after, branchId: id });
    return after;
  }

  /** FR-FEE-14: online fee collections of this branch settle to its own linked account. Owner only, audited. */
  async setPaymentAccount(p: Principal, id: string, input: z.infer<typeof zPaymentAccount>) {
    const before = await this.branchInScope(p, id, 'org.settings.manage');
    if (before.archivedAt) throw new AppError('BRANCH_ARCHIVED');
    const after = await this.db.tx.branch.update({ where: { id }, data: { paymentAccountId: input.accountId } });
    await this.audit.record({ action: 'branch.payment_account', entityType: 'branch', entityId: id, before: { paymentAccountId: before.paymentAccountId }, after: { paymentAccountId: after.paymentAccountId }, branchId: id });
    return { id, paymentAccountId: after.paymentAccountId };
  }

  async archiveBranch(p: Principal, id: string) {
    const before = await this.branchInScope(p, id, 'org.settings.manage');
    if (before.archivedAt) return before;
    const after = await this.db.tx.branch.update({ where: { id }, data: { archivedAt: new Date() } });
    await this.audit.record({ action: 'branch.archive', entityType: 'branch', entityId: id, before, after, branchId: id });
    this.iam.invalidate();
    return after;
  }

  // ─────────── Academic years (FR-TEN-02) ───────────

  listYears(p: Principal) {
    return this.db.tx.academicYear.findMany({ where: { branchId: requireBranch(p) }, orderBy: { startsOn: 'desc' } });
  }

  async createYear(p: Principal, input: z.infer<typeof zAcademicYearCreate>) {
    const branchId = requireBranch(p);
    await this.assertBranchWritable(branchId);
    const tx = this.db.tx;
    if (input.isCurrent) await this.lockBranch(branchId);
    if (input.isCurrent) await tx.academicYear.updateMany({ where: { branchId, isCurrent: true }, data: { isCurrent: false } });
    const year = await tx.academicYear.create({
      data: { organizationId: p.organizationId, branchId, name: input.name, startsOn: asDate(input.startsOn), endsOn: asDate(input.endsOn), isCurrent: input.isCurrent },
    });
    await this.audit.record({ action: 'academic_year.create', entityType: 'academic_year', entityId: year.id, after: year });
    return year;
  }

  /** Exactly one current year per branch: switching is serialized on the branch row. */
  async setCurrentYear(p: Principal, id: string) {
    const branchId = requireBranch(p);
    const tx = this.db.tx;
    const year = await tx.academicYear.findFirst({ where: { id, branchId } });
    if (!year) throw notFound('academic_year');
    if (year.status === 'closed') throw new AppError('ACADEMIC_YEAR_CLOSED');
    await this.lockBranch(branchId);
    await tx.academicYear.updateMany({ where: { branchId, isCurrent: true }, data: { isCurrent: false } });
    const after = await tx.academicYear.update({ where: { id }, data: { isCurrent: true } });
    await this.audit.record({ action: 'academic_year.set_current', entityType: 'academic_year', entityId: id, before: year, after });
    return after;
  }

  /** Closing locks attendance, fees and marks for editing except by owner (checked in those modules). */
  async closeYear(p: Principal, id: string) {
    const branchId = requireBranch(p);
    const tx = this.db.tx;
    const year = await tx.academicYear.findFirst({ where: { id, branchId } });
    if (!year) throw notFound('academic_year');
    if (year.status === 'closed') return year;
    const after = await tx.academicYear.update({ where: { id }, data: { status: 'closed', isCurrent: false } });
    await this.audit.record({ action: 'academic_year.close', entityType: 'academic_year', entityId: id, before: year, after });
    return after;
  }

  // ─────────── Holidays (FR-TEN-04) ───────────

  listHolidays(p: Principal, from: string, to: string) {
    return this.db.tx.holiday.findMany({
      where: { branchId: requireBranch(p), date: { gte: asDate(from), lte: asDate(to) } },
      orderBy: { date: 'asc' },
    });
  }

  async createHoliday(p: Principal, input: z.infer<typeof zHolidayCreate>) {
    const branchId = requireBranch(p);
    await this.assertBranchWritable(branchId);
    const holiday = await this.db.tx.holiday.create({
      data: { organizationId: p.organizationId, branchId, date: asDate(input.date), name: input.name, type: input.type },
    });
    await this.audit.record({ action: 'holiday.create', entityType: 'holiday', entityId: holiday.id, after: holiday });
    return holiday;
  }

  async deleteHoliday(p: Principal, id: string) {
    const branchId = requireBranch(p);
    const before = await this.db.tx.holiday.findFirst({ where: { id, branchId } });
    if (!before) throw notFound('holiday');
    await this.db.tx.holiday.delete({ where: { id } });
    await this.audit.record({ action: 'holiday.delete', entityType: 'holiday', entityId: id, before });
  }

  // ─────────── Module switches (FR-TEN-05) ───────────

  async listModules(p: Principal) {
    const branchId = requireBranch(p);
    const switches = await this.db.tx.branchModule.findMany({ where: { branchId } });
    const byKey = new Map(switches.map((s) => [s.moduleKey, s]));
    return MODULE_KEYS.map((key) => ({
      key,
      optional: MODULES[key].optional,
      release: MODULES[key].release,
      entitled: p.entitlements.has(key),
      enabled: p.entitlements.has(key) && (byKey.get(key)?.enabled ?? true),
    }));
  }

  async setModule(p: Principal, key: string, enabled: boolean) {
    const branchId = requireBranch(p);
    if (!(key in MODULES)) throw notFound('module');
    const moduleKey = key as ModuleKey;
    if (!MODULES[moduleKey].optional) throw new AppError('VALIDATION_FAILED', { reason: 'core_module' });
    if (!p.entitlements.has(moduleKey)) throw new AppError('MODULE_NOT_IN_PLAN', { module: moduleKey });
    const tx = this.db.tx;
    const before = await tx.branchModule.findUnique({ where: { branchId_moduleKey: { branchId, moduleKey } } });
    const after = await tx.branchModule.upsert({
      where: { branchId_moduleKey: { branchId, moduleKey } },
      create: { organizationId: p.organizationId, branchId, moduleKey, enabled },
      update: { enabled },
    });
    await this.audit.record({ action: 'module.toggle', entityType: 'branch_module', entityId: after.id, before, after });
    this.iam.invalidate();
    return after;
  }

  // ─────────── helpers ───────────

  private async branchInScope(p: Principal, id: string, permission: string) {
    const scope = p.permissions.get(permission);
    const branch = await this.db.tx.branch.findFirst({ where: { id } });
    if (!branch || !scope) throw notFound('branch');
    const allowed = SCOPE_RANK[scope] >= SCOPE_RANK.O ? p.allowedBranchIds.includes(id) : p.branchId === id;
    if (!allowed) throw notFound('branch'); // 404, never 403, for out-of-scope ids (PRD 17.4)
    return branch;
  }

  private async assertBranchWritable(branchId: string) {
    const b = await this.db.tx.branch.findUnique({ where: { id: branchId }, select: { archivedAt: true } });
    if (!b) throw notFound('branch');
    if (b.archivedAt) throw new AppError('BRANCH_ARCHIVED');
  }

  private async lockBranch(branchId: string) {
    await this.db.tx.$queryRaw`SELECT id FROM branches WHERE id = ${branchId}::uuid FOR UPDATE`;
  }
}
