import { localTime, resolveSetting, todayIn } from '@smartschool/contracts';
import { enqueueMessages, guardianRecipients, type PrismaClient, settingLayers, withContext } from '@smartschool/db';

/**
 * FR-HW-01: one message per child per day with all of the day's homework, at the branch's
 * digest time (never one per homework). Runs every 15 minutes; each homework is digested once.
 */
export async function homeworkDigest(prisma: PrismaClient, appUrl: string, now = new Date()): Promise<number> {
  const branches = await withContext(prisma, { kind: 'platform' }, (tx) =>
    tx.branch.findMany({ where: { archivedAt: null, organization: { archivedAt: null } }, select: { id: true, organizationId: true, timezone: true, name: true } }),
  );
  let queued = 0;
  for (const b of branches) {
    queued += await withContext(prisma, { kind: 'tenant', organizationId: b.organizationId, branchId: b.id }, async (tx) => {
      const layers = await settingLayers(tx, b.organizationId, b.id);
      if (localTime(b.timezone, now) < resolveSetting('homework.digestAt', layers)) return 0;
      const today = todayIn(b.timezone, now);
      const pending = await tx.homework.findMany({ where: { branchId: b.id, assignedOn: today, digestedAt: null, archivedAt: null }, select: { id: true, sectionId: true } });
      if (!pending.length) return 0;
      const perSection = new Map<string, number>();
      for (const h of pending) perSection.set(h.sectionId, (perSection.get(h.sectionId) ?? 0) + 1);
      const enrolments = await tx.enrolment.findMany({ where: { sectionId: { in: [...perSection.keys()] }, status: 'active' }, include: { student: { select: { firstName: true } } } });
      const recipients = await guardianRecipients(tx, enrolments.map((e) => e.studentId));
      const date = today.toISOString().slice(0, 10);
      let n = 0;
      for (const e of enrolments) {
        n += await enqueueMessages(tx, {
          organizationId: b.organizationId, branchId: b.id, templateKey: 'homework_digest', channels: ['whatsapp', 'in_app'],
          params: { school: b.name, student: e.student.firstName, count: String(perSection.get(e.sectionId) ?? 0), link: `${appUrl}/homework` },
          recipients: recipients.get(e.studentId) ?? [], idempotencyPrefix: `hw_digest:${date}:${e.studentId}`,
        });
      }
      await tx.homework.updateMany({ where: { id: { in: pending.map((h) => h.id) } }, data: { digestedAt: now } });
      return n;
    });
  }
  return queued;
}
