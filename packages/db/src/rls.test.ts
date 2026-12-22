import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createPrismaClient, type PrismaClient } from './client';
import { withContext } from './context';
import { nextSequence } from './sequence';

/**
 * PRD 10.3 #1 / 17.4 "Database" tests. Runs against TEST_DATABASE_* prepared by
 * `pnpm db:test:prepare`. Fixtures are written as the owner role (bypasses RLS);
 * assertions run as the app role (subject to RLS).
 */
let owner: PrismaClient;
let app: PrismaClient;
const orgA = randomUUID();
const orgB = randomUUID();
const branchA = randomUUID();
const branchB = randomUUID();
const userA = randomUUID();

beforeAll(async () => {
  owner = createPrismaClient(process.env.TEST_DATABASE_URL!);
  app = createPrismaClient(process.env.TEST_DATABASE_APP_URL!);
  await owner.organization.createMany({ data: [{ id: orgA, name: 'Org A' }, { id: orgB, name: 'Org B' }] });
  await owner.branch.createMany({
    data: [
      { id: branchA, organizationId: orgA, code: 'A1', name: 'Branch A' },
      { id: branchB, organizationId: orgB, code: 'B1', name: 'Branch B' },
    ],
  });
  const role = await owner.role.findFirstOrThrow({ where: { key: 'teacher', organizationId: null } });
  await owner.user.create({ data: { id: userA, name: 'Teacher A', mobile: `+9190000${Math.floor(Math.random() * 1e5)}` } });
  await owner.membership.create({ data: { userId: userA, organizationId: orgA, branchId: branchA, roleId: role.id } });
});

afterAll(async () => {
  await owner.$disconnect();
  await app.$disconnect();
});

describe('row-level security (PRD 10.3 #1)', () => {
  it('fails a tenant query with no context at all', async () => {
    await expect(app.branch.findMany()).rejects.toThrow(/tenant context missing/);
  });

  it('org A context sees only org A rows', async () => {
    const rows = await withContext(app, { kind: 'tenant', organizationId: orgA }, (tx) => tx.branch.findMany());
    expect(rows.map((r) => r.id)).toEqual([branchA]);
  });

  it('org A context gets zero rows for an org B id (so the API can answer 404)', async () => {
    const row = await withContext(app, { kind: 'tenant', organizationId: orgA }, (tx) =>
      tx.branch.findUnique({ where: { id: branchB } }),
    );
    expect(row).toBeNull();
  });

  it('cannot write a row into another organization', async () => {
    await expect(
      withContext(app, { kind: 'tenant', organizationId: orgA }, (tx) =>
        tx.branch.create({ data: { organizationId: orgB, code: 'X', name: 'Sneaky' } }),
      ),
    ).rejects.toThrow(/row-level security/);
  });

  it('cannot update another organization rows (update matches nothing)', async () => {
    const res = await withContext(app, { kind: 'tenant', organizationId: orgA }, (tx) =>
      tx.branch.updateMany({ where: { id: branchB }, data: { name: 'hacked' } }),
    );
    expect(res.count).toBe(0);
  });

  it('system roles are readable by tenants but not writable', async () => {
    const roles = await withContext(app, { kind: 'tenant', organizationId: orgA }, (tx) =>
      tx.role.findMany({ where: { organizationId: null } }),
    );
    expect(roles.length).toBeGreaterThanOrEqual(8);
    const res = await withContext(app, { kind: 'tenant', organizationId: orgA }, (tx) =>
      tx.role.updateMany({ where: { organizationId: null }, data: { name: 'x' } }),
    );
    expect(res.count).toBe(0);
  });

  it('user mode sees only own memberships and those organizations', async () => {
    const result = await withContext(app, { kind: 'user', userId: userA }, async (tx) => ({
      memberships: await tx.membership.findMany(),
      orgs: await tx.organization.findMany(),
      branches: await tx.branch.findMany(),
    }));
    expect(result.memberships.every((m) => m.userId === userA)).toBe(true);
    expect(result.orgs.map((o) => o.id)).toEqual([orgA]);
    expect(result.branches.map((b) => b.id)).toEqual([branchA]);
  });

  it('platform mode sees all organizations', async () => {
    const orgs = await withContext(app, { kind: 'platform' }, (tx) =>
      tx.organization.findMany({ where: { id: { in: [orgA, orgB] } } }),
    );
    expect(orgs).toHaveLength(2);
  });

  it('audit log is append-only for the app role (FR-AUD-01)', async () => {
    const ctx = { kind: 'tenant', organizationId: orgA } as const;
    const log = await withContext(app, ctx, (tx) =>
      tx.auditLog.create({ data: { organizationId: orgA, action: 'test', entityType: 'test' } }),
    );
    await expect(
      withContext(app, ctx, (tx) => tx.auditLog.update({ where: { id: log.id }, data: { action: 'x' } })),
    ).rejects.toThrow(/permission denied/);
    await expect(
      withContext(app, ctx, (tx) => tx.auditLog.delete({ where: { id: log.id } })),
    ).rejects.toThrow(/permission denied/);
  });

  it('every table with organization_id has RLS enabled', async () => {
    const rows = await owner.$queryRaw<Array<{ table_name: string; rls: boolean }>>`
      SELECT c.table_name, cl.relrowsecurity AS rls
      FROM information_schema.columns c
      JOIN pg_class cl ON cl.relname = c.table_name AND cl.relkind = 'r'
      JOIN pg_namespace n ON n.oid = cl.relnamespace AND n.nspname = 'public'
      WHERE c.table_schema = 'public' AND c.column_name = 'organization_id'`;
    expect(rows.length).toBeGreaterThan(10);
    expect(rows.filter((r) => !r.rls).map((r) => r.table_name)).toEqual([]);
  });

  it('app role cannot bypass RLS', async () => {
    const rows = await owner.$queryRaw<Array<{ rolbypassrls: boolean; rolsuper: boolean }>>`
      SELECT rolbypassrls, rolsuper FROM pg_roles WHERE rolname = ${new URL(process.env.TEST_DATABASE_APP_URL!).username}`;
    expect(rows[0]).toEqual({ rolbypassrls: false, rolsuper: false });
  });
});

describe('sequences (PRD 12)', () => {
  it('hands out unique, gap-free numbers under concurrency', async () => {
    const ctx = { kind: 'tenant', organizationId: orgA } as const;
    const results = await Promise.all(
      Array.from({ length: 20 }, () =>
        withContext(app, ctx, (tx) =>
          nextSequence(tx, { organizationId: orgA, branchId: branchA, key: 'test', period: '2026' }),
        ),
      ),
    );
    expect([...results].sort((a, b) => a - b)).toEqual(Array.from({ length: 20 }, (_, i) => i + 1));
  });

  it('gives a number back when the transaction rolls back', async () => {
    const ctx = { kind: 'tenant', organizationId: orgA } as const;
    const key = 'rollback';
    await withContext(app, ctx, (tx) => nextSequence(tx, { organizationId: orgA, branchId: branchA, key }));
    await expect(
      withContext(app, ctx, async (tx) => {
        await nextSequence(tx, { organizationId: orgA, branchId: branchA, key });
        throw new Error('boom');
      }),
    ).rejects.toThrow('boom');
    const n = await withContext(app, ctx, (tx) => nextSequence(tx, { organizationId: orgA, branchId: branchA, key }));
    expect(n).toBe(2);
  });
});
