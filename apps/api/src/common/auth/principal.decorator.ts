import { createParamDecorator } from '@nestjs/common';
import { currentStore, type AuthUser, type Principal } from '../context/request-context';
import { AppError } from '../errors/app-error';

export const CurrentPrincipal = createParamDecorator((): Principal => {
  const p = currentStore()?.principal;
  if (!p) throw new AppError('MEMBERSHIP_REQUIRED');
  return p;
});

export const CurrentUser = createParamDecorator((): AuthUser => {
  const u = currentStore()?.user;
  if (!u) throw new AppError('UNAUTHENTICATED');
  return u;
});

/** The branch a branch-scoped action applies to; owners must pick one via X-Branch-Id. */
export function requireBranch(p: Principal): string {
  if (!p.branchId) throw new AppError('VALIDATION_FAILED', { reason: 'branch_required' });
  return p.branchId;
}
