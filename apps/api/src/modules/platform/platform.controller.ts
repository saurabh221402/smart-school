import { Controller, Get, Param, Patch, Post, Put } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { MODULE_KEYS, zCreateSchool, zCreditGrant, zMobile } from '@smartschool/contracts';
import { z } from 'zod';
import { AuditService } from '../../common/audit/audit.service';
import { PlatformOnly } from '../../common/auth/access.decorators';
import { Db } from '../../common/db/db.service';
import { AppError, notFound } from '../../common/errors/app-error';
import { Id } from '../../common/validation/uuid.pipe';
import { ZBody, ZQuery } from '../../common/validation/zod';
import { IamService } from '../../common/auth/iam.service';
import { SettingsService } from '../settings/settings.service';
import { IdentityService } from '../people/identity.service';
import { CurrentUser } from '../../common/auth/principal.decorator';
import type { AuthUser } from '../../common/context/request-context';
import { ApiZodBody } from '../../common/validation/zod';

const zOrgQuery = z.object({ q: z.string().max(100).optional(), limit: z.coerce.number().int().min(1).max(100).default(50) });
const zOrgUpdate = z.object({
  planKey: z.string().max(40).optional(),
  planStatus: z.enum(['trial', 'active', 'past_due', 'read_only', 'cancelled']).optional(),
  trialEndsOn: z.iso.date().optional(),
});
const zAddon = z.object({ enabled: z.boolean() });

/**
 * Platform admin console API (FR-PLT-01, basic). Every change is audited against the
 * affected organization. Impersonation arrives with FR-AUTH-06 2FA (ADR 0006).
 */
@ApiTags('platform')
@Controller('platform')
export class PlatformController {
  constructor(
    private readonly db: Db,
    private readonly audit: AuditService,
    private readonly settings: SettingsService,
    private readonly iam: IamService,
    private readonly identity: IdentityService,
  ) {}

  /**
   * Onboards a school: organization on a trial, its first branch with the plan's message credits,
   * and an organization-wide owner invited by WhatsApp. The owner then runs the setup wizard.
   */
  @Post('organizations')
  @PlatformOnly('platform.orgs.manage')
  @ApiZodBody(zCreateSchool)
  async createOrganization(@CurrentUser() u: AuthUser, @ZBody(zCreateSchool) body: z.infer<typeof zCreateSchool>) {
    const tx = this.db.tx;
    const mobile = zMobile.safeParse(body.owner.mobile);
    if (!mobile.success) throw new AppError('VALIDATION_FAILED', { fields: [{ path: 'owner.mobile', message: 'errors.invalidMobile' }] });
    const plan = await tx.plan.findUnique({ where: { key: body.planKey } });
    if (!plan) throw new AppError('VALIDATION_FAILED', { reason: 'unknown_plan' });
    const trialEndsOn = new Date(Date.now() + body.trialDays * 86_400_000);
    const org = await tx.organization.create({
      data: { name: body.name, state: body.branch.state ?? null, planKey: plan.key, planStatus: body.trialDays > 0 ? 'trial' : 'active', trialEndsOn: body.trialDays > 0 ? new Date(`${trialEndsOn.toISOString().slice(0, 10)}T00:00:00Z`) : null },
    });
    const branch = await tx.branch.create({
      data: { organizationId: org.id, name: body.branch.name, code: body.branch.code, board: body.branch.board, address: { city: body.branch.city ?? null, state: body.branch.state ?? null } },
    });
    const credits = plan.includedCredits * body.estimatedStudents;
    if (credits > 0) await tx.creditLedger.create({ data: { organizationId: org.id, branchId: branch.id, delta: credits, reason: 'allowance' } });
    const user = await this.identity.ensureUser(tx, { mobile: mobile.data, name: body.owner.name, email: body.owner.email, preferredLanguage: body.owner.language });
    const role = await this.identity.roleId(tx, org.id, 'owner');
    const membership = await this.identity.ensureMembership(tx, { userId: user.id, organizationId: org.id, branchId: null, roleId: role.id });
    if (user.status === 'invited') {
      await this.identity.invite(tx, { organizationId: org.id, branchId: null, userId: user.id, membershipId: membership.id, roleId: role.id, mobile: mobile.data, name: body.owner.name, invitedBy: u.userId, schoolName: body.name, language: body.owner.language });
    }
    await this.audit.record({ action: 'platform.organization.create', entityType: 'organization', entityId: org.id, after: { name: org.name, plan: plan.key, branch: branch.code, credits }, organizationId: org.id });
    this.iam.invalidate();
    return { id: org.id, branchId: branch.id, ownerUserId: user.id, invited: user.status === 'invited', credits };
  }

  @Get('organizations')
  @PlatformOnly('platform.orgs.view')
  async organizations(@ZQuery(zOrgQuery) q: z.infer<typeof zOrgQuery>) {
    const tx = this.db.tx;
    const orgs = await tx.organization.findMany({
      where: q.q ? { name: { contains: q.q, mode: 'insensitive' } } : {},
      orderBy: { createdAt: 'desc' },
      take: q.limit,
      include: { _count: { select: { branches: true, memberships: true } } },
    });
    return orgs.map((o) => ({
      id: o.id,
      name: o.name,
      planKey: o.planKey,
      planStatus: o.planStatus,
      trialEndsOn: o.trialEndsOn,
      isDemo: o.isDemo,
      branches: o._count.branches,
      members: o._count.memberships,
      createdAt: o.createdAt,
    }));
  }

  @Patch('organizations/:id')
  @PlatformOnly('platform.orgs.manage')
  async updateOrganization(@Param('id', Id) id: string, @ZBody(zOrgUpdate) body: z.infer<typeof zOrgUpdate>) {
    const tx = this.db.tx;
    const before = await tx.organization.findUnique({ where: { id } });
    if (!before) throw notFound('organization');
    if (body.planKey && !(await tx.plan.findUnique({ where: { key: body.planKey } }))) throw new AppError('VALIDATION_FAILED', { reason: 'unknown_plan' });
    const after = await tx.organization.update({
      where: { id },
      data: { ...body, ...(body.trialEndsOn ? { trialEndsOn: new Date(`${body.trialEndsOn}T00:00:00Z`) } : {}) },
    });
    await this.audit.record({ action: 'platform.organization.update', entityType: 'organization', entityId: id, before, after, organizationId: id });
    this.iam.invalidate();
    return after;
  }

  @Put('branches/:branchId/addons/:module')
  @PlatformOnly('platform.billing.manage')
  async setAddon(@Param('branchId', Id) branchId: string, @Param('module') module: string, @ZBody(zAddon) body: z.infer<typeof zAddon>) {
    if (!(MODULE_KEYS as string[]).includes(module)) throw notFound('module');
    const tx = this.db.tx;
    const branch = await tx.branch.findUnique({ where: { id: branchId } });
    if (!branch) throw notFound('branch');
    const saved = await tx.branchModule.upsert({
      where: { branchId_moduleKey: { branchId, moduleKey: module } },
      create: { organizationId: branch.organizationId, branchId, moduleKey: module, enabled: body.enabled, source: 'addon' },
      update: { enabled: body.enabled, source: 'addon' },
    });
    await this.audit.record({ action: 'platform.addon.set', entityType: 'branch_module', entityId: saved.id, after: saved, organizationId: branch.organizationId, branchId });
    this.iam.invalidate();
    return saved;
  }

  /** FR-COM-03: grant the plan's yearly allowance, a purchased pack or an adjustment. */
  @Put('credits')
  @PlatformOnly('platform.billing.manage')
  async grantCredits(@ZBody(zCreditGrant) body: z.infer<typeof zCreditGrant>) {
    const tx = this.db.tx;
    const branch = await tx.branch.findUnique({ where: { id: body.branchId } });
    if (!branch) throw notFound('branch');
    const row = await tx.creditLedger.create({ data: { organizationId: branch.organizationId, branchId: branch.id, delta: body.credits, reason: body.reason } });
    await this.audit.record({ action: 'platform.credits.grant', entityType: 'branch', entityId: branch.id, after: row, organizationId: branch.organizationId, branchId: branch.id });
    return row;
  }

  @Put('settings/:key')
  @PlatformOnly('platform.orgs.manage')
  setPlatformSetting(@Param('key') key: string, @ZBody(z.object({ value: z.unknown() })) body: { value: unknown }) {
    return this.settings.set(null, 'platform', key, body.value);
  }
}
