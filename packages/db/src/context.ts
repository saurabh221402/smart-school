import type { Prisma, PrismaClient } from '../generated/prisma/client';

/**
 * Database context for row-level security (PRD 10.3 #1, 11.5 step 3).
 * - tenant:   normal request with an active membership
 * - user:     signed in, no membership chosen yet (can read own memberships only)
 * - platform: smartSchool staff console and system jobs (audited at the app layer)
 */
export type DbContext =
  | { kind: 'tenant'; organizationId: string; branchId?: string | null; userId?: string | null }
  | { kind: 'user'; userId: string }
  | { kind: 'platform'; userId?: string | null };

export type Tx = Prisma.TransactionClient;

export interface ContextOptions {
  timeoutMs?: number;
}

/**
 * Runs `fn` in one transaction with transaction-local RLS settings. Settings use
 * set_config(..., true) so they never leak to the next user of a pooled connection.
 */
export async function withContext<T>(
  prisma: PrismaClient,
  ctx: DbContext,
  fn: (tx: Tx) => Promise<T>,
  opts: ContextOptions = {},
): Promise<T> {
  const org = ctx.kind === 'tenant' ? ctx.organizationId : '';
  const branch = ctx.kind === 'tenant' ? (ctx.branchId ?? '') : '';
  const user = ctx.userId ?? '';
  const platform = ctx.kind === 'platform' ? 'on' : '';
  return prisma.$transaction(
    async (tx) => {
      await tx.$queryRaw`SELECT set_config('app.org_id', ${org}, true),
                                set_config('app.branch_id', ${branch}, true),
                                set_config('app.user_id', ${user}, true),
                                set_config('app.platform', ${platform}, true)`;
      return fn(tx);
    },
    { maxWait: 5_000, timeout: opts.timeoutMs ?? 15_000 },
  );
}
