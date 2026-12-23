import { type CanActivate, type ExecutionContext, Injectable, Logger } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { MEMBERSHIP_HEADER, moduleForPermission, SCOPE_RANK } from '@smartschool/contracts';
import type { Request } from 'express';
import { AppError } from '../errors/app-error';
import { currentStore } from '../context/request-context';
import { ACCESS_KEY, type RouteAccess } from './access.decorators';
import { IamService } from './iam.service';
import { TokenService } from './token.service';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * PRD 11.5 steps 2, 4, 5 in one ordered guard: authenticate → membership → permission
 * → entitlement. Fails closed: a route with no access declaration is rejected.
 */
@Injectable()
export class AccessGuard implements CanActivate {
  private readonly logger = new Logger(AccessGuard.name);

  constructor(
    private readonly reflector: Reflector,
    private readonly tokens: TokenService,
    private readonly iam: IamService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const access = this.reflector.getAllAndOverride<RouteAccess | undefined>(ACCESS_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (!access) {
      this.logger.error(`Route without access declaration: ${context.getClass().name}.${context.getHandler().name}`);
      throw new AppError('FORBIDDEN', { reason: 'undeclared_route' });
    }
    if (access.kind === 'public') return true;

    const req = context.switchToHttp().getRequest<Request>();
    const store = currentStore();
    if (!store) throw new Error('request context missing');

    const header = req.header('authorization');
    if (!header?.startsWith('Bearer ')) throw new AppError('UNAUTHENTICATED');
    store.user = await this.tokens.verifyAccess(header.slice(7));

    if (access.kind === 'user') return true;
    if (access.kind === 'platform') {
      if (!store.user.isPlatformAdmin) throw new AppError('FORBIDDEN');
      return true;
    }

    const membershipId = req.header(MEMBERSHIP_HEADER);
    if (!membershipId || !UUID.test(membershipId)) throw new AppError('MEMBERSHIP_REQUIRED');
    const branchHeader = req.header('x-branch-id');
    const requestedBranch = branchHeader && UUID.test(branchHeader) ? branchHeader : undefined;
    const principal = await this.iam.loadPrincipal(store.user.userId, membershipId, requestedBranch);

    const scope = principal.permissions.get(access.permission);
    if (!scope) throw new AppError('FORBIDDEN');
    if (access.minScope && SCOPE_RANK[scope] < SCOPE_RANK[access.minScope]) throw new AppError('FORBIDDEN');

    const module = moduleForPermission(access.permission);
    if (!principal.entitlements.has(module)) throw new AppError('MODULE_NOT_IN_PLAN', { module });
    if (principal.disabledModules.has(module)) throw new AppError('MODULE_DISABLED', { module });

    // FR-BIL-03 read-only after the trial: reading and paying still work, changes do not.
    if (principal.planStatus === 'read_only' && req.method !== 'GET' && !req.path.startsWith('/api/v1/billing')) {
      throw new AppError('FORBIDDEN', { reason: 'read_only' });
    }

    store.principal = principal;
    return true;
  }
}
