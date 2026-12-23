import { AsyncLocalStorage } from 'node:async_hooks';
import type { Scope } from '@smartschool/contracts';
import type { Tx } from '@smartschool/db';

export interface AuthUser {
  userId: string;
  familyId: string;
  isPlatformAdmin: boolean;
  impersonatorId?: string;
}

/** The active membership with its resolved permissions (PRD 11.5 step 3). */
export interface Principal {
  membershipId: string;
  userId: string;
  organizationId: string;
  /** null for organization-wide memberships (owner). */
  branchId: string | null;
  /** Branches this membership may act in; for owners, all org branches (or the limited set). */
  allowedBranchIds: string[];
  roleKey: string;
  baseRoleKey: string;
  permissions: Map<string, Scope>;
  entitlements: Set<string>;
  disabledModules: Set<string>;
  /** organizations.plan_status, with an expired trial shown as read_only (FR-BIL-03). */
  planStatus: string;
}

export interface RequestStore {
  correlationId: string;
  ip?: string;
  userAgent?: string;
  user?: AuthUser;
  principal?: Principal;
  tx?: Tx;
}

export const requestContext = new AsyncLocalStorage<RequestStore>();

export function currentStore(): RequestStore | undefined {
  return requestContext.getStore();
}

export function correlationId(): string {
  return requestContext.getStore()?.correlationId ?? 'none';
}
