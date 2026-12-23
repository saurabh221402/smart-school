import type { Tx } from '../context';
import { enqueueMessages, type Recipient } from './messaging';

const STAFF_ROLES = ['principal', 'branch_admin', 'accountant', 'teacher', 'staff'];

/**
 * Resolves a notice's targets to people (FR-COM-01): guardians of students in branch/class/
 * section targets, staff by role/department, or named users. One entry per person.
 */
export async function resolveNoticeRecipients(
  tx: Tx,
  notice: { branchId: string; targets: Array<{ targetType: string; targetId: string }> },
  audience: 'guardians' | 'staff' | 'both',
): Promise<Recipient[]> {
  const byKey = new Map<string, Recipient>();
  const add = (r: Recipient) => {
    if (!byKey.has(r.key)) byKey.set(r.key, r);
  };
  const year = await tx.academicYear.findFirst({ where: { branchId: notice.branchId, isCurrent: true } });
  const wantGuardians = audience !== 'staff';
  const wantStaff = audience !== 'guardians';

  const sectionIds = new Set<string>();
  let wholeBranch = false;
  for (const t of notice.targets) {
    if (t.targetType === 'branch') wholeBranch = true;
    if (t.targetType === 'section') sectionIds.add(t.targetId);
    if (t.targetType === 'class') {
      for (const s of await tx.section.findMany({ where: { classId: t.targetId }, select: { id: true } })) sectionIds.add(s.id);
    }
  }

  if (wantGuardians && year && (wholeBranch || sectionIds.size)) {
    const links = await tx.studentGuardian.findMany({
      where: {
        receivesMessages: true,
        student: {
          status: 'active',
          branchId: notice.branchId,
          enrolments: { some: { academicYearId: year.id, status: 'active', ...(wholeBranch ? {} : { sectionId: { in: [...sectionIds] } }) } },
        },
      },
      include: { guardian: true },
    });
    for (const l of links) {
      const g = l.guardian;
      add({ key: g.userId ?? g.id, userId: g.userId, mobile: g.mobile, email: g.email, language: g.preferredLanguage });
    }
  }

  const staffWhere = async (extra: object) =>
    tx.membership.findMany({
      where: { branchId: notice.branchId, status: 'active', role: { OR: [{ key: { in: STAFF_ROLES } }, { baseRoleKey: { in: STAFF_ROLES } }] }, ...extra },
      include: { user: true },
    });
  const addMembers = (ms: Awaited<ReturnType<typeof staffWhere>>) => {
    for (const m of ms) add({ key: m.userId, userId: m.userId, mobile: m.user.mobile, email: m.user.email, language: m.user.preferredLanguage });
  };
  if (wantStaff && wholeBranch) addMembers(await staffWhere({}));
  if (wantStaff && sectionIds.size) {
    const assigned = await tx.teacherAssignment.findMany({ where: { sectionId: { in: [...sectionIds] } }, select: { membershipId: true } });
    addMembers(await staffWhere({ id: { in: assigned.map((a) => a.membershipId) } }));
  }
  for (const t of notice.targets) {
    if (t.targetType === 'role') {
      const ms = await tx.membership.findMany({ where: { branchId: notice.branchId, status: 'active', role: { OR: [{ key: t.targetId }, { baseRoleKey: t.targetId }] } }, include: { user: true } });
      addMembers(ms);
    }
    if (t.targetType === 'department') {
      const staff = await tx.staff.findMany({ where: { branchId: notice.branchId, department: t.targetId, status: 'active' }, select: { membershipId: true } });
      addMembers(await staffWhere({ id: { in: staff.map((s) => s.membershipId).filter((x): x is string => !!x) } }));
    }
    if (t.targetType === 'user') {
      const u = await tx.user.findUnique({ where: { id: t.targetId } });
      if (u) add({ key: u.id, userId: u.id, mobile: u.mobile, email: u.email, language: u.preferredLanguage });
    }
  }
  return [...byKey.values()];
}

/** Sends a notice now: in-app receipts plus queued WhatsApp/SMS/email (FR-COM-01, FR-COM-06). */
export async function deliverNotice(tx: Tx, noticeId: string, audience: 'guardians' | 'staff' | 'both', quietHours?: { start: string; end: string }): Promise<number> {
  const notice = await tx.notice.findUniqueOrThrow({ where: { id: noticeId }, include: { targets: true } });
  const recipients = await resolveNoticeRecipients(tx, notice, audience);
  const withUser = recipients.filter((r) => r.userId);
  for (let i = 0; i < withUser.length; i += 1000) {
    await tx.noticeRecipient.createMany({
      data: withUser.slice(i, i + 1000).map((r) => ({ organizationId: notice.organizationId, noticeId, userId: r.userId! })),
      skipDuplicates: true,
    });
  }
  const org = await tx.organization.findUniqueOrThrow({ where: { id: notice.organizationId }, select: { name: true } });
  // In-app is also queued so the worker can push it to installed apps (free, no credits).
  const external = notice.channels;
  if (external.length) {
    // FR-I18N-04: Hindi readers get the Hindi version when the school wrote one, English otherwise.
    const groups: Array<{ list: typeof recipients; title: string; body: string }> = [
      { list: recipients.filter((r) => r.language !== 'hi' || !notice.titleHi), title: notice.title, body: notice.body },
      { list: recipients.filter((r) => r.language === 'hi' && !!notice.titleHi), title: notice.titleHi ?? notice.title, body: notice.bodyHi ?? notice.body },
    ];
    for (const g of groups) {
      if (!g.list.length) continue;
      await enqueueMessages(tx, {
        organizationId: notice.organizationId,
        branchId: notice.branchId,
        templateKey: notice.emergency ? 'emergency' : 'notice',
        params: { title: g.title, body: g.body.slice(0, 600), school: org.name },
        recipients: g.list,
        channels: external,
        idempotencyPrefix: `notice:${noticeId}`,
        noticeId,
        ...(quietHours ? { quietHours } : {}),
      });
    }
  }
  await tx.notice.update({ where: { id: noticeId }, data: { status: 'sent', sentAt: new Date(), recipientCount: recipients.length } });
  return recipients.length;
}
