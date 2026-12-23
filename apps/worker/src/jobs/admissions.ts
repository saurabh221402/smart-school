import { openAction, type PrismaClient, withContext } from '@smartschool/db';

/** FR-ADM-02 follow-up reminders: an inbox item for the owner (or branch admins) when a follow-up falls due. */
export async function enquiryFollowUps(prisma: PrismaClient, now = new Date()): Promise<number> {
  const due = await withContext(prisma, { kind: 'platform' }, (tx) =>
    tx.enquiry.findMany({ where: { nextFollowUpAt: { lte: now }, stage: { notIn: ['admitted', 'lost'] } }, take: 2000 }),
  );
  for (const e of due) {
    await withContext(prisma, { kind: 'tenant', organizationId: e.organizationId, branchId: e.branchId }, (tx) =>
      openAction(tx, {
        organizationId: e.organizationId, branchId: e.branchId, type: 'enquiry_follow_up', entityType: 'enquiry', entityId: e.id,
        dedupeKey: `followup:${e.id}:${e.nextFollowUpAt!.toISOString()}`, assigneeMembershipId: e.ownerMembershipId, assigneeRole: e.ownerMembershipId ? null : 'branch_admin',
        payload: { child: e.childName, cls: e.classSought }, dueAt: e.nextFollowUpAt,
      }),
    );
  }
  return due.length;
}
