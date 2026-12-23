import { Inject, Injectable } from '@nestjs/common';
import { isoDate, type NoticeCreate, parseIsoDate, resolveSetting } from '@smartschool/contracts';
import { creditBalance, deliverNotice, settingLayers } from '@smartschool/db';
import type { Providers } from '@smartschool/providers';
import { AuditService } from '../../common/audit/audit.service';
import { requireBranch } from '../../common/auth/principal.decorator';
import { ScopeService } from '../../common/auth/scope.service';
import type { Principal } from '../../common/context/request-context';
import { Db } from '../../common/db/db.service';
import { AppError, notFound } from '../../common/errors/app-error';
import { PROVIDERS } from '../providers/providers.module';

/** Notices, emergency broadcasts, calendar, inbox and credits (FR-COM-01..06, FR-DSH-02). */
@Injectable()
export class CommunicationService {
  constructor(private readonly db: Db, private readonly scope: ScopeService, private readonly audit: AuditService, @Inject(PROVIDERS) private readonly providers: Providers) {}

  // ───────────── notices ─────────────

  async createNotice(p: Principal, input: NoticeCreate) {
    const tx = this.db.tx;
    const branchId = requireBranch(p);
    const scope = p.permissions.get('notices.send');
    if (scope === 'A') {
      // Teachers can only reach guardians of their own sections (FR-COM-01).
      const mine = new Set(await this.scope.assignedSectionIds(tx, p));
      if (input.targets.some((t) => t.type !== 'section' || !mine.has(t.id)) || input.audience !== 'guardians') throw new AppError('FORBIDDEN', { reason: 'target_outside_scope' });
    }
    await this.validateTargets(branchId, input.targets);
    const user = await tx.user.findUniqueOrThrow({ where: { id: p.userId }, select: { name: true } });
    const scheduled = input.scheduledAt && new Date(input.scheduledAt) > new Date(Date.now() + 60_000);
    const notice = await tx.notice.create({
      data: {
        organizationId: p.organizationId,
        branchId,
        title: input.title,
        body: input.body,
        titleHi: input.titleHi || null,
        bodyHi: input.bodyHi || null,
        onWebsite: input.onWebsite,
        channels: [...new Set(input.channels)],
        status: scheduled ? 'scheduled' : 'sending',
        scheduledAt: scheduled ? new Date(input.scheduledAt!) : null,
        attachmentFileIds: input.attachmentFileIds,
        createdBy: p.membershipId,
        createdByName: user.name,
        targets: { create: input.targets.map((t) => ({ organizationId: p.organizationId, targetType: t.type, targetId: t.id })) },
      },
    });
    // Audience is stored on the targets' notice payload via the outbox for scheduled sends.
    let recipients = 0;
    if (scheduled) {
      await tx.outbox.create({ data: { organizationId: p.organizationId, branchId, eventType: 'notice.scheduled', payload: { noticeId: notice.id, audience: input.audience }, availableAt: notice.scheduledAt! } });
    } else {
      const layers = await settingLayers(tx, p.organizationId, branchId);
      recipients = await deliverNotice(tx, notice.id, input.audience, resolveSetting('communication.quietHours', layers));
    }
    await this.audit.record({ action: 'notice.create', entityType: 'notice', entityId: notice.id, after: { title: input.title, targets: input.targets, channels: input.channels, recipients, scheduled: !!scheduled } });
    return { id: notice.id, status: scheduled ? 'scheduled' : 'sent', recipients };
  }

  private async validateTargets(branchId: string, targets: Array<{ type: string; id: string }>) {
    const tx = this.db.tx;
    for (const t of targets) {
      if (t.type === 'branch' && t.id !== branchId) throw notFound('branch');
      if (t.type === 'class' && !(await tx.class.findFirst({ where: { id: t.id, branchId } }))) throw notFound('class');
      if (t.type === 'section' && !(await tx.section.findFirst({ where: { id: t.id, branchId } }))) throw notFound('section');
      if (t.type === 'user' && !(await tx.membership.findFirst({ where: { userId: t.id, branchId } }))) throw notFound('user');
    }
  }

  /** FR-COM-06: every guardian and staff member, all channels, quiet hours bypassed. */
  async emergency(p: Principal, input: { title: string; body: string }) {
    if (!['owner', 'principal'].includes(p.baseRoleKey)) throw new AppError('FORBIDDEN');
    const tx = this.db.tx;
    const branchIds = p.branchId ? [p.branchId] : p.allowedBranchIds;
    const user = await tx.user.findUniqueOrThrow({ where: { id: p.userId }, select: { name: true } });
    let recipients = 0;
    for (const branchId of branchIds) {
      const notice = await tx.notice.create({
        data: {
          organizationId: p.organizationId, branchId, title: input.title, body: input.body, channels: ['in_app', 'whatsapp', 'sms'], emergency: true,
          status: 'sending', createdBy: p.membershipId, createdByName: user.name,
          targets: { create: [{ organizationId: p.organizationId, targetType: 'branch', targetId: branchId }] },
        },
      });
      recipients += await deliverNotice(tx, notice.id, 'both');
    }
    await this.audit.record({ action: 'notice.emergency', entityType: 'notice', after: { title: input.title, branches: branchIds.length, recipients } });
    return { recipients, branches: branchIds.length };
  }

  async sentNotices(p: Principal) {
    const tx = this.db.tx;
    const scope = p.permissions.get('notices.send');
    const rows = await tx.notice.findMany({
      where: { branchId: { in: p.branchId ? [p.branchId] : p.allowedBranchIds }, ...(scope === 'A' ? { createdBy: p.membershipId } : {}) },
      orderBy: { createdAt: 'desc' },
      take: 100,
      include: { _count: { select: { recipients: { where: { readAt: { not: null } } } } } },
    });
    return rows.map(({ _count, ...n }) => ({ ...n, readCount: _count.recipients }));
  }

  async noticeStats(p: Principal, id: string) {
    const tx = this.db.tx;
    const notice = await tx.notice.findFirst({ where: { id, branchId: { in: p.branchId ? [p.branchId] : p.allowedBranchIds } }, include: { targets: true } });
    if (!notice) throw notFound('notice');
    if (p.permissions.get('notices.send') === 'A' && notice.createdBy !== p.membershipId) throw notFound('notice');
    const [read, inApp, byStatus] = await Promise.all([
      tx.noticeRecipient.count({ where: { noticeId: id, readAt: { not: null } } }),
      tx.noticeRecipient.count({ where: { noticeId: id } }),
      tx.message.groupBy({ by: ['channel', 'status'], where: { noticeId: id }, _count: true }),
    ]);
    return { ...notice, stats: { recipients: notice.recipientCount, inApp, read, messages: byStatus.map((b) => ({ channel: b.channel, status: b.status, count: b._count })) } };
  }

  /** Notices addressed to me (FR-COM-01 in-app channel). */
  async feed(p: Principal) {
    const rows = await this.db.tx.noticeRecipient.findMany({
      where: { userId: p.userId, notice: { status: 'sent' } },
      include: { notice: { select: { id: true, title: true, body: true, emergency: true, sentAt: true, createdByName: true, attachmentFileIds: true } } },
      orderBy: { notice: { sentAt: 'desc' } },
      take: 100,
    });
    return rows.map((r) => ({ ...r.notice, readAt: r.readAt }));
  }

  async markRead(p: Principal, noticeId: string) {
    await this.db.tx.noticeRecipient.updateMany({ where: { noticeId, userId: p.userId, readAt: null }, data: { readAt: new Date() } });
    await this.db.tx.message.updateMany({ where: { noticeId, recipientUserId: p.userId, channel: 'in_app', readAt: null }, data: { readAt: new Date(), status: 'read' } });
  }

  // ───────────── calendar (FR-COM-05) ─────────────

  async calendar(p: Principal, from: string, to: string) {
    const tx = this.db.tx;
    const branchIds = p.branchId ? [p.branchId] : p.allowedBranchIds;
    const range = { gte: parseIsoDate(from), lte: parseIsoDate(to) };
    const [holidays, events] = await Promise.all([
      tx.holiday.findMany({ where: { branchId: { in: branchIds }, date: range }, orderBy: { date: 'asc' } }),
      tx.calendarEvent.findMany({ where: { branchId: { in: branchIds }, startsOn: { lte: range.lte }, endsOn: { gte: range.gte } }, orderBy: { startsOn: 'asc' } }),
    ]);
    return [
      ...holidays.map((h) => ({ id: h.id, kind: 'holiday' as const, type: h.type, title: h.name, startsOn: isoDate(h.date), endsOn: isoDate(h.date), description: null })),
      ...events.map((e) => ({ id: e.id, kind: 'event' as const, type: e.type, title: e.title, startsOn: isoDate(e.startsOn), endsOn: isoDate(e.endsOn), description: e.description })),
    ].sort((a, b) => a.startsOn.localeCompare(b.startsOn));
  }

  async createEvent(p: Principal, input: { title: string; description?: string; type: 'event' | 'exam' | 'ptm' | 'meeting' | 'other'; startsOn: string; endsOn: string; notify: boolean }) {
    const tx = this.db.tx;
    const branchId = requireBranch(p);
    const event = await tx.calendarEvent.create({
      data: { organizationId: p.organizationId, branchId, title: input.title, description: input.description ?? null, type: input.type, startsOn: parseIsoDate(input.startsOn), endsOn: parseIsoDate(input.endsOn), createdBy: p.membershipId },
    });
    await this.audit.record({ action: 'calendar.create', entityType: 'calendar_event', entityId: event.id, after: event });
    if (input.notify) {
      const when = input.startsOn === input.endsOn ? input.startsOn.split('-').reverse().join('-') : `${input.startsOn.split('-').reverse().join('-')} – ${input.endsOn.split('-').reverse().join('-')}`;
      await this.createNotice(p, { title: input.title, body: `${when}${input.description ? `\n${input.description}` : ''}`, targets: [{ type: 'branch', id: branchId }], channels: ['in_app', 'whatsapp'], audience: 'both', attachmentFileIds: [], onWebsite: false });
    }
    return event;
  }

  async deleteEvent(p: Principal, id: string) {
    const tx = this.db.tx;
    const event = await tx.calendarEvent.findFirst({ where: { id, branchId: requireBranch(p) } });
    if (!event) throw notFound('calendar_event');
    await tx.calendarEvent.delete({ where: { id } });
    await this.audit.record({ action: 'calendar.delete', entityType: 'calendar_event', entityId: id, before: event });
  }

  // ───────────── inbox (FR-DSH-02) ─────────────

  private inboxWhere(p: Principal) {
    const branchIds = p.branchId ? [p.branchId] : p.allowedBranchIds;
    return {
      status: 'open' as const,
      OR: [{ assigneeMembershipId: p.membershipId }, { assigneeRole: p.baseRoleKey, branchId: { in: branchIds } }],
    };
  }

  async inbox(p: Principal) {
    return this.db.tx.actionItem.findMany({ where: this.inboxWhere(p), orderBy: { createdAt: 'desc' }, take: 200 });
  }

  async inboxCount(p: Principal) {
    return { count: await this.db.tx.actionItem.count({ where: this.inboxWhere(p) }) };
  }

  async dismiss(p: Principal, id: string) {
    const res = await this.db.tx.actionItem.updateMany({ where: { id, ...this.inboxWhere(p) }, data: { status: 'dismissed', resolvedBy: p.membershipId, resolvedAt: new Date() } });
    if (res.count === 0) throw notFound('action');
  }

  // ───────────── credits (FR-COM-03) ─────────────

  async credits(p: Principal) {
    const tx = this.db.tx;
    const branchId = requireBranch(p);
    const since = new Date(Date.now() - 365 * 24 * 3600_000);
    const [balance, allowance, used, recent] = await Promise.all([
      creditBalance(tx, branchId),
      tx.creditLedger.aggregate({ where: { branchId, reason: { in: ['allowance', 'purchase'] }, createdAt: { gte: since } }, _sum: { delta: true } }),
      tx.creditLedger.aggregate({ where: { branchId, reason: { in: ['message', 'overage'] }, createdAt: { gte: new Date(Date.now() - 30 * 24 * 3600_000) } }, _sum: { delta: true } }),
      tx.creditLedger.findMany({ where: { branchId, reason: { notIn: ['message'] } }, orderBy: { createdAt: 'desc' }, take: 20 }),
    ]);
    return { balance, allowance: allowance._sum.delta ?? 0, usedLast30Days: -(used._sum.delta ?? 0), recent, provider: this.providers.whatsapp.key };
  }
}
