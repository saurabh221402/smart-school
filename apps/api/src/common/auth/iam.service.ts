import { Injectable } from '@nestjs/common';
import { MODULES, type ModuleKey, resolveSetting, type Scope, todayIn, trialStage } from '@smartschool/contracts';
import { settingLayers } from '@smartschool/db';
import { AppError } from '../errors/app-error';
import type { Principal } from '../context/request-context';
import { Db } from '../db/db.service';

const CACHE_TTL_MS = 60_000;

/**
 * Resolves a membership into a Principal: role permissions with scopes, allowed branches,
 * plan entitlements and switched-off modules. Cached per membership (PRD 11.2 cache row).
 */
@Injectable()
export class IamService {
  private readonly cache = new Map<string, { at: number; principal: Principal }>();

  constructor(private readonly db: Db) {}

  invalidate(membershipId?: string): void {
    if (membershipId) {
      for (const k of this.cache.keys()) if (k.startsWith(`${membershipId}:`)) this.cache.delete(k);
    } else this.cache.clear();
  }

  async loadPrincipal(userId: string, membershipId: string, requestedBranchId?: string): Promise<Principal> {
    const cacheKey = `${membershipId}:${userId}:${requestedBranchId ?? ''}`;
    const hit = this.cache.get(cacheKey);
    if (hit && Date.now() - hit.at < CACHE_TTL_MS) return hit.principal;

    // Step 1, user mode: the membership must belong to this user (RLS self_read).
    const membership = await this.db.run({ kind: 'user', userId }, (tx) =>
      tx.membership.findFirst({ where: { id: membershipId, userId, status: 'active' } }),
    );
    if (!membership) throw new AppError('MEMBERSHIP_REQUIRED');

    // Step 2, tenant mode: role, permissions, branches, plan.
    const principal = await this.db.run(
      { kind: 'tenant', organizationId: membership.organizationId, userId },
      async (tx) => {
        const role = await tx.role.findUniqueOrThrow({ where: { id: membership.roleId }, include: { permissions: true } });
        const org = await tx.organization.findUniqueOrThrow({ where: { id: membership.organizationId } });
        if (org.archivedAt || org.planStatus === 'cancelled') throw new AppError('FORBIDDEN', { reason: 'organization_inactive' });
        // FR-BIL-03: an expired trial is read-only for 15 days, then the school is switched off.
        const stage = trialStage(org.planStatus, org.trialEndsOn ? org.trialEndsOn.toISOString().slice(0, 10) : null, todayIn().toISOString().slice(0, 10));
        if (stage.kind === 'cancelled') throw new AppError('FORBIDDEN', { reason: 'organization_inactive' });
        const planStatus = stage.kind === 'read_only' ? 'read_only' : org.planStatus;

        const orgBranches = await tx.branch.findMany({
          where: { organizationId: org.id, archivedAt: null },
          select: { id: true },
        });
        const orgBranchIds = orgBranches.map((b) => b.id);
        const allowedBranchIds = membership.branchId
          ? [membership.branchId]
          : membership.branchIds.length > 0
            ? membership.branchIds.filter((id) => orgBranchIds.includes(id))
            : orgBranchIds;

        let branchId = membership.branchId;
        if (!branchId && requestedBranchId) {
          if (!allowedBranchIds.includes(requestedBranchId)) throw new AppError('NOT_FOUND', { entity: 'branch' });
          branchId = requestedBranchId;
        }

        const plan = await tx.plan.findUnique({ where: { key: org.planKey } });
        const entitlements = new Set<string>(Array.isArray(plan?.entitlements) ? (plan.entitlements as string[]) : ['core']);
        entitlements.add('core');

        const disabledModules = new Set<string>();
        if (branchId) {
          const switches = await tx.branchModule.findMany({ where: { branchId } });
          for (const s of switches) {
            if (s.source === 'addon' && s.enabled) entitlements.add(s.moduleKey);
            const optional = MODULES[s.moduleKey as ModuleKey]?.optional ?? false;
            if (!s.enabled && optional) disabledModules.add(s.moduleKey);
          }
        } else {
          // ADR 0010 org-wide memberships (parents, owners on "All branches"): an add-on bought for any
          // allowed branch is usable; endpoints check the student's or record's own branch.
          const addons = await tx.branchModule.findMany({ where: { branchId: { in: allowedBranchIds }, source: 'addon', enabled: true } });
          for (const s of addons) entitlements.add(s.moduleKey);
        }

        // FR-AUTH-08: student sign-in only while the school allows it for the student's class.
        if ((role.baseRoleKey ?? role.key) === 'student' && branchId) {
          const layers = await settingLayers(tx, org.id, branchId);
          const enrolment = await tx.enrolment.findFirst({ where: { student: { userId }, status: 'active' }, include: { section: { include: { class: true } } }, orderBy: { createdAt: 'desc' } });
          const classes = resolveSetting('students.login.classes', layers) as string[];
          if (!resolveSetting('students.login.enabled', layers) || !enrolment || !classes.includes(enrolment.section.class.name)) {
            throw new AppError('FORBIDDEN', { reason: 'student_login_disabled' });
          }
        }

        const permissions = new Map<string, Scope>();
        for (const p of role.permissions) permissions.set(p.permissionKey, p.scope as Scope);

        return {
          membershipId: membership.id,
          userId,
          organizationId: membership.organizationId,
          branchId,
          allowedBranchIds,
          roleKey: role.key,
          baseRoleKey: role.baseRoleKey ?? role.key,
          permissions,
          entitlements,
          disabledModules,
          planStatus,
        } satisfies Principal;
      },
    );

    this.cache.set(cacheKey, { at: Date.now(), principal });
    return principal;
  }
}
