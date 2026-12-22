import { Controller, Get, Param, Patch, Put } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { MODULE_KEYS, zCreditGrant } from '@smartschool/contracts';
import { z } from 'zod';
import { AuditService } from '../../common/audit/audit.service';
import { PlatformOnly } from '../../common/auth/access.decorators';
import { Db } from '../../common/db/db.service';
import { AppError, notFound } from '../../common/errors/app-error';
import { Id } from '../../common/validation/uuid.pipe';
import { ZBody, ZQuery } from '../../common/validation/zod';
import { IamService } from '../../common/auth/iam.service';
import { SettingsService } from '../settings/settings.service';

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
  constructor(private readonly db: Db, private readonly audit: AuditService, private readonly settings: SettingsService, private readonly iam: IamService) {}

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
