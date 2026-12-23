import { type PrismaClient, withContext } from '@smartschool/db';

export const AI_QUESTION_RETENTION_DAYS = 90;

/** ADR 0015 (DPDP): question text in ai_usage is cleared after 90 days; the row stays for usage counts. */
export async function aiHousekeeping(prisma: PrismaClient, now = new Date()): Promise<number> {
  return withContext(prisma, { kind: 'platform' }, async (tx) => {
    const r = await tx.aiUsage.updateMany({ where: { question: { not: null }, createdAt: { lt: new Date(now.getTime() - AI_QUESTION_RETENTION_DAYS * 86_400_000) } }, data: { question: null } });
    return r.count;
  });
}
