import { isoDate, todayIn } from '@smartschool/contracts';
import { enqueueMessages, guardianRecipients, type PrismaClient, withContext } from '@smartschool/db';

const REMIND_EVERY_MS = 7 * 86_400_000;

/**
 * FR-LIB-01 overdue reminders: once when a book becomes overdue, then weekly, to the student's
 * guardians or to the staff member (in the app).
 */
export async function libraryOverdue(prisma: PrismaClient, appUrl: string, now = new Date()): Promise<number> {
  const due = await withContext(prisma, { kind: 'platform' }, (tx) =>
    tx.bookLoan.findMany({ where: { returnedOn: null, dueOn: { lt: todayIn('Asia/Kolkata', now) }, OR: [{ remindedAt: null }, { remindedAt: { lt: new Date(now.getTime() - REMIND_EVERY_MS) } }] }, take: 2000 }),
  );
  let queued = 0;
  for (const l of due) {
    queued += await withContext(prisma, { kind: 'tenant', organizationId: l.organizationId, branchId: l.branchId }, async (tx) => {
      const branch = await tx.branch.findUniqueOrThrow({ where: { id: l.branchId } });
      if (l.dueOn >= todayIn(branch.timezone, now)) return 0;
      const copy = await tx.bookCopy.findUniqueOrThrow({ where: { id: l.copyId }, include: { book: { select: { title: true } } } });
      const base = { organizationId: l.organizationId, branchId: l.branchId, templateKey: 'library_overdue' as const, idempotencyPrefix: `lib_overdue:${l.id}:${isoDate(todayIn(branch.timezone, now))}` };
      let n = 0;
      if (l.studentId) {
        const student = await tx.student.findUniqueOrThrow({ where: { id: l.studentId }, select: { firstName: true } });
        const recipients = (await guardianRecipients(tx, [l.studentId])).get(l.studentId) ?? [];
        n = await enqueueMessages(tx, { ...base, channels: ['in_app', 'whatsapp'], params: { school: branch.name, title: copy.book.title, student: student.firstName, due: isoDate(l.dueOn), link: `${appUrl}/students/${l.studentId}` }, recipients });
      } else if (l.staffId) {
        const staff = await tx.staff.findUniqueOrThrow({ where: { id: l.staffId } });
        n = await enqueueMessages(tx, { ...base, channels: ['in_app'], params: { school: branch.name, title: copy.book.title, student: staff.name, due: isoDate(l.dueOn), link: '' }, recipients: [{ key: staff.userId, userId: staff.userId, mobile: staff.mobile, language: 'en' }] });
      }
      await tx.bookLoan.update({ where: { id: l.id }, data: { remindedAt: now } });
      return n;
    });
  }
  return queued;
}
