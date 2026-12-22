import { todayIn } from '@smartschool/contracts';
import { type PrismaClient, reports, withContext } from '@smartschool/db';

/** FR-RPT-03 read model: yesterday's metrics per branch (and any missing days of the last 60). */
export async function computeMetrics(prisma: PrismaClient, now = new Date(), backfillDays = 60): Promise<number> {
  const branches = await withContext(prisma, { kind: 'platform' }, (tx) => tx.branch.findMany({ where: { archivedAt: null }, select: { id: true, organizationId: true, timezone: true } }));
  let written = 0;
  for (const b of branches) {
    await withContext(prisma, { kind: 'tenant', organizationId: b.organizationId, branchId: b.id }, async (tx) => {
      const today = todayIn(b.timezone, now);
      const have = new Set((await tx.dailyMetric.findMany({ where: { branchId: b.id, key: 'collection_total', date: { gte: new Date(today.getTime() - backfillDays * 864e5) } }, select: { date: true } })).map((m) => m.date.toISOString()));
      for (let i = 1; i <= backfillDays; i++) {
        const d = new Date(today.getTime() - i * 864e5);
        if (i > 1 && have.has(d.toISOString())) continue;
        written += await reports.computeDailyMetrics(tx, b.organizationId, b.id, d);
      }
      // Today, live, so trends include it.
      written += await reports.computeDailyMetrics(tx, b.organizationId, b.id, today);
    }, { timeoutMs: 120_000 });
  }
  return written;
}
