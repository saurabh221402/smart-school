import { localTime, resolveSetting, todayIn } from '@smartschool/contracts';
import { enqueueMessages, isWorkingDay, openAction, type PrismaClient, settingLayers, withContext } from '@smartschool/db';

/**
 * FR-ATT-07: after the branch's reminder time on a working day, every section without
 * attendance reminds its class teacher once and shows on the principal's inbox.
 */
export async function attendanceNotMarked(prisma: PrismaClient, now = new Date()): Promise<number> {
  const branches = await withContext(prisma, { kind: 'platform' }, (tx) =>
    tx.branch.findMany({ where: { archivedAt: null, organization: { archivedAt: null } }, select: { id: true, organizationId: true, timezone: true } }),
  );
  let reminders = 0;
  for (const b of branches) {
    reminders += await withContext(prisma, { kind: 'tenant', organizationId: b.organizationId, branchId: b.id }, async (tx) => {
      const layers = await settingLayers(tx, b.organizationId, b.id);
      if (localTime(b.timezone, now) < resolveSetting('attendance.notMarkedReminderAt', layers)) return 0;
      const today = todayIn(b.timezone, now);
      if (!(await isWorkingDay(tx, b.id, today, resolveSetting('attendance.weeklyOffDays', layers)))) return 0;
      const year = await tx.academicYear.findFirst({ where: { branchId: b.id, isCurrent: true, status: 'open' } });
      if (!year || today < year.startsOn || today > year.endsOn) return 0;
      const sections = await tx.section.findMany({
        where: { academicYearId: year.id, enrolments: { some: { status: 'active' } } },
        include: { class: true, assignments: { where: { isClassTeacher: true } } },
      });
      const marked = new Set((await tx.attendanceSession.findMany({ where: { branchId: b.id, date: today, slot: 'day' }, select: { sectionId: true } })).map((s) => s.sectionId));
      const pending = sections.filter((s) => !marked.has(s.id));
      const date = today.toISOString().slice(0, 10);
      for (const s of pending) {
        const label = `${s.class.name}-${s.name}`;
        await openAction(tx, {
          organizationId: b.organizationId, branchId: b.id, type: 'attendance_not_marked', entityType: 'section', entityId: s.id,
          dedupeKey: `att_nm:${s.id}:${date}`, assigneeRole: 'principal', payload: { section: label, date },
        });
        const ct = s.assignments[0];
        if (!ct) continue;
        await openAction(tx, {
          organizationId: b.organizationId, branchId: b.id, type: 'attendance_not_marked', entityType: 'section', entityId: s.id,
          dedupeKey: `att_nm_t:${s.id}:${date}`, assigneeMembershipId: ct.membershipId, payload: { section: label, date },
        });
        const m = await tx.membership.findUnique({ where: { id: ct.membershipId }, include: { user: true } });
        if (!m?.user.mobile) continue;
        await enqueueMessages(tx, {
          organizationId: b.organizationId, branchId: b.id, templateKey: 'attendance_not_marked',
          params: { name: m.user.name.split(' ')[0] ?? '', section: label },
          recipients: [{ key: m.userId, userId: m.userId, mobile: m.user.mobile, language: m.user.preferredLanguage }],
          idempotencyPrefix: `att_nm:${s.id}:${date}`,
        });
      }
      return pending.length;
    });
  }
  return reminders;
}
