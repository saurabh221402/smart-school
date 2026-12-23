import { Inject, Injectable } from '@nestjs/common';
import { localTime, resolveSetting, todayIn, type zCertificateRequest, type zTicketCreate, type zTicketUpdate } from '@smartschool/contracts';
import { closeActions, enqueueMessages, isWorkingDay, openAction, settingLayers, type Tx } from '@smartschool/db';
import type { Providers } from '@smartschool/providers';
import type { z } from 'zod';
import { AuditService } from '../../common/audit/audit.service';
import { requireBranch } from '../../common/auth/principal.decorator';
import { ScopeService } from '../../common/auth/scope.service';
import type { Principal } from '../../common/context/request-context';
import { Db } from '../../common/db/db.service';
import { AppError, notFound } from '../../common/errors/app-error';
import { PROVIDERS } from '../providers/providers.module';

const SLA_MS = 48 * 3600_000;
const name = (s: { firstName: string; lastName: string | null }) => [s.firstName, s.lastName].filter(Boolean).join(' ');

/** FR-COM-04 chat, FR-COM-07 complaints, FR-CRT-02 certificate requests, FR-CRT-03 ID cards. */
@Injectable()
export class EngagementService {
  constructor(private readonly db: Db, private readonly scope: ScopeService, private readonly audit: AuditService, @Inject(PROVIDERS) private readonly providers: Providers) {}

  // ───────────── chat (FR-COM-04) ─────────────

  private isFamily(p: Principal) {
    return p.permissions.get('messages.parent_teacher') === 'S';
  }

  /** Teachers a guardian may write to about a child: the child's class teacher and subject teachers. */
  async contacts(p: Principal, studentId: string) {
    const tx = this.db.tx;
    await this.scope.assertStudent(tx, p, studentId, 'messages.parent_teacher');
    const en = await tx.enrolment.findFirst({ where: { studentId, status: 'active' }, orderBy: { createdAt: 'desc' } });
    if (!en) return [];
    const assignments = await tx.teacherAssignment.findMany({ where: { sectionId: en.sectionId } });
    const ids = [...new Set(assignments.map((a) => a.membershipId))];
    const [members, prefs, subjects] = await Promise.all([
      tx.membership.findMany({ where: { id: { in: ids }, status: 'active' }, include: { user: { select: { name: true } } } }),
      tx.chatPreference.findMany({ where: { membershipId: { in: ids } } }),
      tx.subject.findMany({ where: { id: { in: assignments.map((a) => a.subjectId).filter((x): x is string => !!x) } } }),
    ]);
    return members.map((m) => ({
      membershipId: m.id, name: m.user.name,
      roles: assignments.filter((a) => a.membershipId === m.id).map((a) => (a.isClassTeacher ? 'class_teacher' : subjects.find((s) => s.id === a.subjectId)?.name ?? '')).filter(Boolean),
      chatEnabled: prefs.find((x) => x.membershipId === m.id)?.enabled ?? true,
    }));
  }

  async conversations(p: Principal) {
    const tx = this.db.tx;
    const where = this.isFamily(p) ? { guardianUserId: p.userId } : { teacherMembershipId: p.membershipId };
    const rows = await tx.conversation.findMany({ where, orderBy: { lastMessageAt: { sort: 'desc', nulls: 'last' } }, take: 100 });
    const [students, teachers, guardians, unread] = await Promise.all([
      tx.student.findMany({ where: { id: { in: rows.map((r) => r.studentId) } }, select: { id: true, firstName: true, lastName: true } }),
      tx.membership.findMany({ where: { id: { in: rows.map((r) => r.teacherMembershipId) } }, include: { user: { select: { name: true } } } }),
      tx.user.findMany({ where: { id: { in: rows.map((r) => r.guardianUserId) } }, select: { id: true, name: true } }),
      tx.conversationMessage.groupBy({ by: ['conversationId'], where: { conversationId: { in: rows.map((r) => r.id) }, readAt: null, senderUserId: { not: p.userId } }, _count: { _all: true } }),
    ]);
    return rows.map((c) => ({
      id: c.id, studentId: c.studentId, student: name(students.find((s) => s.id === c.studentId) ?? { firstName: '', lastName: null }),
      with: this.isFamily(p) ? (teachers.find((t) => t.id === c.teacherMembershipId)?.user.name ?? '') : (guardians.find((g) => g.id === c.guardianUserId)?.name ?? ''),
      lastMessageAt: c.lastMessageAt, unread: unread.find((u) => u.conversationId === c.id)?._count._all ?? 0,
    }));
  }

  async start(p: Principal, studentId: string, teacherMembershipId: string) {
    const tx = this.db.tx;
    if (!this.isFamily(p)) throw new AppError('FORBIDDEN', { reason: 'guardians_start_chats' });
    const contacts = await this.contacts(p, studentId);
    const teacher = contacts.find((c) => c.membershipId === teacherMembershipId);
    if (!teacher) throw notFound('teacher');
    if (!teacher.chatEnabled) throw new AppError('FORBIDDEN', { reason: 'chat_disabled' });
    const student = await tx.student.findUniqueOrThrow({ where: { id: studentId } });
    const c = await tx.conversation.upsert({
      where: { studentId_guardianUserId_teacherMembershipId: { studentId, guardianUserId: p.userId, teacherMembershipId } },
      create: { organizationId: p.organizationId, branchId: student.branchId, studentId, guardianUserId: p.userId, teacherMembershipId },
      update: {},
    });
    return { id: c.id };
  }

  /** Participants only; a principal may read a thread for a complaint with a reason (audited). */
  private async conversationFor(tx: Tx, p: Principal, id: string, reason?: string) {
    const c = await tx.conversation.findFirst({ where: { id, organizationId: p.organizationId } });
    if (!c) throw notFound('conversation');
    const participant = c.guardianUserId === p.userId || c.teacherMembershipId === p.membershipId;
    if (participant) return { c, participant };
    if (p.permissions.get('messages.parent_teacher') === 'B' && c.branchId === p.branchId && reason && reason.trim().length >= 5) {
      await this.audit.record({ action: 'chat.view', entityType: 'conversation', entityId: id, after: { reason } });
      return { c, participant };
    }
    throw notFound('conversation');
  }

  async messages(p: Principal, id: string, reason?: string) {
    const tx = this.db.tx;
    const { c, participant } = await this.conversationFor(tx, p, id, reason);
    const rows = await tx.conversationMessage.findMany({ where: { conversationId: id }, orderBy: { createdAt: 'asc' }, take: 500 });
    if (participant) await tx.conversationMessage.updateMany({ where: { conversationId: id, readAt: null, senderUserId: { not: p.userId } }, data: { readAt: new Date() } });
    const [student, teacher, guardian, pref] = await Promise.all([
      tx.student.findUniqueOrThrow({ where: { id: c.studentId }, select: { firstName: true, lastName: true } }),
      tx.membership.findUniqueOrThrow({ where: { id: c.teacherMembershipId }, include: { user: { select: { id: true, name: true } } } }),
      tx.user.findUniqueOrThrow({ where: { id: c.guardianUserId }, select: { name: true } }),
      tx.chatPreference.findUnique({ where: { membershipId: c.teacherMembershipId } }),
    ]);
    const hours = resolveSetting('communication.chatHours', await settingLayers(tx, p.organizationId, c.branchId)) as { start: string; end: string };
    return {
      id: c.id, student: name(student), teacher: teacher.user.name, guardian: guardian.name, hours, chatEnabled: pref?.enabled ?? true,
      messages: rows.map((m) => ({ id: m.id, body: m.body, mine: m.senderUserId === p.userId, fromTeacher: m.senderUserId === teacher.user.id, createdAt: m.createdAt, readAt: m.readAt })),
    };
  }

  async send(p: Principal, id: string, body: string) {
    const tx = this.db.tx;
    const { c, participant } = await this.conversationFor(tx, p, id);
    if (!participant) throw notFound('conversation');
    const fromGuardian = c.guardianUserId === p.userId;
    const branch = await tx.branch.findUniqueOrThrow({ where: { id: c.branchId } });
    if (fromGuardian) {
      const pref = await tx.chatPreference.findUnique({ where: { membershipId: c.teacherMembershipId } });
      if (pref && !pref.enabled) throw new AppError('FORBIDDEN', { reason: 'chat_disabled' });
      const layers = await settingLayers(tx, p.organizationId, branch.id);
      const hours = resolveSetting('communication.chatHours', layers) as { start: string; end: string };
      const now = localTime(branch.timezone);
      const working = await isWorkingDay(tx, branch.id, todayIn(branch.timezone), resolveSetting('attendance.weeklyOffDays', layers) as number[]);
      if (!working || now < hours.start || now >= hours.end) throw new AppError('FORBIDDEN', { reason: 'outside_chat_hours', ...hours });
    }
    const msg = await tx.conversationMessage.create({ data: { organizationId: p.organizationId, conversationId: id, senderUserId: p.userId, body } });
    await tx.conversation.update({ where: { id }, data: { lastMessageAt: msg.createdAt } });
    // In-app push only (free); no phone numbers, no WhatsApp for chat.
    const recipientId = fromGuardian ? (await tx.membership.findUniqueOrThrow({ where: { id: c.teacherMembershipId } })).userId : c.guardianUserId;
    const [sender, student, recipient] = await Promise.all([tx.user.findUniqueOrThrow({ where: { id: p.userId } }), tx.student.findUniqueOrThrow({ where: { id: c.studentId } }), tx.user.findUniqueOrThrow({ where: { id: recipientId } })]);
    await enqueueMessages(tx, {
      organizationId: p.organizationId, branchId: branch.id, templateKey: 'chat_message', channels: ['in_app'],
      params: { from: sender.name, student: student.firstName, link: `/chat/${id}` },
      recipients: [{ key: recipient.id, userId: recipient.id, language: recipient.preferredLanguage }], idempotencyPrefix: `chat:${msg.id}`,
    });
    return { id: msg.id, createdAt: msg.createdAt };
  }

  async setChatEnabled(p: Principal, enabled: boolean) {
    await this.db.tx.chatPreference.upsert({ where: { membershipId: p.membershipId }, create: { organizationId: p.organizationId, membershipId: p.membershipId, enabled }, update: { enabled } });
    return { enabled };
  }

  // ───────────── complaints (FR-COM-07) ─────────────

  async raise(p: Principal, input: z.infer<typeof zTicketCreate>) {
    const tx = this.db.tx;
    let branchId = p.branchId;
    if (input.studentId) {
      await this.scope.assertStudent(tx, p, input.studentId, 'complaints.raise');
      branchId = (await tx.student.findUniqueOrThrow({ where: { id: input.studentId } })).branchId;
    }
    if (!branchId) {
      const kids = await tx.student.findMany({ where: await this.scope.studentWhere(tx, p, 'complaints.raise'), select: { branchId: true }, take: 1 });
      branchId = kids[0]?.branchId ?? null;
    }
    if (!branchId) throw new AppError('VALIDATION_FAILED', { reason: 'branch_required' });
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`ticket:${branchId}`}))`;
    const last = await tx.ticket.findFirst({ where: { branchId }, orderBy: { number: 'desc' }, select: { number: true } });
    const ticket = await tx.ticket.create({
      data: { organizationId: p.organizationId, branchId, number: (last?.number ?? 0) + 1, raisedBy: p.userId, studentId: input.studentId ?? null, category: input.category, subject: input.subject, description: input.description, slaDueAt: new Date(Date.now() + SLA_MS) },
    });
    await openAction(tx, { organizationId: p.organizationId, branchId, type: 'ticket', entityType: 'ticket', entityId: ticket.id, dedupeKey: `ticket:${ticket.id}`, assigneeRole: 'branch_admin', payload: { number: ticket.number, subject: input.subject, category: input.category }, dueAt: ticket.slaDueAt });
    return { id: ticket.id, number: ticket.number };
  }

  async tickets(p: Principal, status?: string) {
    const tx = this.db.tx;
    const manage = p.permissions.has('complaints.manage');
    const where = manage ? { branchId: { in: p.branchId ? [p.branchId] : p.allowedBranchIds } } : { raisedBy: p.userId };
    const rows = await tx.ticket.findMany({ where: { ...where, ...(status ? { status: status as 'open' } : {}) }, orderBy: [{ status: 'asc' }, { createdAt: 'desc' }], take: 200 });
    const raisers = await tx.user.findMany({ where: { id: { in: rows.map((r) => r.raisedBy) } }, select: { id: true, name: true } });
    return rows.map((r) => ({ id: r.id, number: r.number, category: r.category, subject: r.subject, status: r.status, createdAt: r.createdAt, slaDueAt: r.slaDueAt, overdue: r.status === 'open' && r.slaDueAt < new Date(), escalated: !!r.escalatedAt, raisedBy: manage ? (raisers.find((u) => u.id === r.raisedBy)?.name ?? '') : null }));
  }

  private async ticketFor(tx: Tx, p: Principal, id: string) {
    const t = await tx.ticket.findFirst({ where: { id, organizationId: p.organizationId } });
    if (!t) throw notFound('ticket');
    const manage = p.permissions.has('complaints.manage') && (p.branchId ? t.branchId === p.branchId : p.allowedBranchIds.includes(t.branchId));
    if (!manage && t.raisedBy !== p.userId) throw notFound('ticket');
    return { t, manage };
  }

  async ticket(p: Principal, id: string) {
    const tx = this.db.tx;
    const { t, manage } = await this.ticketFor(tx, p, id);
    const events = await tx.ticketEvent.findMany({ where: { ticketId: id, ...(manage ? {} : { internal: false }) }, orderBy: { createdAt: 'asc' } });
    const users = await tx.user.findMany({ where: { id: { in: [t.raisedBy, ...events.map((e) => e.byUserId).filter((x): x is string => !!x)] } }, select: { id: true, name: true } });
    const student = t.studentId ? await tx.student.findUnique({ where: { id: t.studentId }, select: { firstName: true, lastName: true } }) : null;
    return {
      id: t.id, number: t.number, category: t.category, subject: t.subject, description: t.description, status: t.status, createdAt: t.createdAt, slaDueAt: t.slaDueAt, escalatedAt: t.escalatedAt,
      raisedBy: users.find((u) => u.id === t.raisedBy)?.name ?? '', student: student ? name(student) : null, canManage: manage,
      events: events.map((e) => ({ id: e.id, kind: e.kind, body: e.body, status: e.status, internal: e.internal, by: users.find((u) => u.id === e.byUserId)?.name ?? null, mine: e.byUserId === p.userId, createdAt: e.createdAt })),
    };
  }

  async updateTicket(p: Principal, id: string, input: z.infer<typeof zTicketUpdate>) {
    const tx = this.db.tx;
    const { t, manage } = await this.ticketFor(tx, p, id);
    if (input.status && !manage && !(input.status === 'closed' && t.raisedBy === p.userId)) throw new AppError('FORBIDDEN');
    if (input.internal && !manage) throw new AppError('FORBIDDEN');
    if (input.comment) await tx.ticketEvent.create({ data: { organizationId: t.organizationId, ticketId: id, byUserId: p.userId, kind: 'comment', body: input.comment, internal: input.internal } });
    if (input.status && input.status !== t.status) {
      await tx.ticket.update({ where: { id }, data: { status: input.status, ...(input.status === 'resolved' || input.status === 'closed' ? { resolvedAt: new Date() } : {}) } });
      await tx.ticketEvent.create({ data: { organizationId: t.organizationId, ticketId: id, byUserId: p.userId, kind: 'status', status: input.status } });
      if (input.status === 'resolved' || input.status === 'closed') await closeActions(tx, { entityType: 'ticket', entityId: id }, p.userId);
      await this.audit.record({ action: 'ticket.status', entityType: 'ticket', entityId: id, before: { status: t.status }, after: { status: input.status } });
    }
    // Tell the parent about staff replies and status changes (not internal notes).
    if (manage && !input.internal && t.raisedBy !== p.userId && (input.comment || input.status)) {
      const raiser = await tx.user.findUniqueOrThrow({ where: { id: t.raisedBy } });
      const branch = await tx.branch.findUniqueOrThrow({ where: { id: t.branchId } });
      await enqueueMessages(tx, {
        organizationId: t.organizationId, branchId: t.branchId, templateKey: 'ticket_update', channels: ['in_app', 'whatsapp'],
        params: { school: branch.name, number: String(t.number), status: input.status ?? t.status, link: `/complaints/${id}` },
        recipients: [{ key: raiser.id, userId: raiser.id, mobile: raiser.mobile, language: raiser.preferredLanguage }], idempotencyPrefix: `ticket:${id}:${Date.now()}`,
      });
    }
    return this.ticket(p, id);
  }

  // ───────────── certificate requests (FR-CRT-02) ─────────────

  async requestCertificate(p: Principal, input: z.infer<typeof zCertificateRequest>) {
    const tx = this.db.tx;
    await this.scope.assertStudent(tx, p, input.studentId, 'certificates.request');
    const student = await tx.student.findUniqueOrThrow({ where: { id: input.studentId } });
    const open = await tx.certificateRequest.findFirst({ where: { studentId: input.studentId, type: input.type, status: 'pending' } });
    if (open) return { id: open.id, status: open.status };
    const r = await tx.certificateRequest.create({ data: { organizationId: p.organizationId, branchId: student.branchId, studentId: student.id, type: input.type, purpose: input.purpose, requestedBy: p.userId } });
    await openAction(tx, { organizationId: p.organizationId, branchId: student.branchId, type: 'certificate_request', entityType: 'certificate_request', entityId: r.id, dedupeKey: `cert_req:${r.id}`, assigneeRole: 'branch_admin', payload: { student: name(student), type: input.type, purpose: input.purpose, studentId: student.id } });
    return { id: r.id, status: r.status };
  }

  async certificateRequests(p: Principal, studentId?: string) {
    const tx = this.db.tx;
    const family = !p.permissions.has('certificates.issue');
    const where = family ? { requestedBy: p.userId } : { branchId: requireBranch(p), ...(studentId ? { studentId } : {}) };
    const rows = await tx.certificateRequest.findMany({ where, orderBy: { createdAt: 'desc' }, take: 100 });
    const [students, certs] = await Promise.all([
      tx.student.findMany({ where: { id: { in: rows.map((r) => r.studentId) } }, select: { id: true, firstName: true, lastName: true } }),
      tx.certificate.findMany({ where: { id: { in: rows.map((r) => r.certificateId).filter((x): x is string => !!x) } }, select: { id: true, verifyToken: true } }),
    ]);
    return rows.map((r) => ({ id: r.id, studentId: r.studentId, student: name(students.find((s) => s.id === r.studentId) ?? { firstName: '', lastName: null }), type: r.type, purpose: r.purpose, status: r.status, comment: r.comment, createdAt: r.createdAt, certificateId: r.certificateId, verifyToken: certs.find((c) => c.id === r.certificateId)?.verifyToken ?? null }));
  }

  /** Links an issued certificate to the request and tells the parent (the certificate itself is issued by CertificatesService). */
  async fulfil(p: Principal, requestId: string, certificateId: string | null, comment?: string) {
    const tx = this.db.tx;
    const r = await tx.certificateRequest.findFirst({ where: { id: requestId, branchId: requireBranch(p) } });
    if (!r) throw notFound('certificate_request');
    if (r.status !== 'pending') throw new AppError('CONFLICT', { reason: 'not_pending' });
    let token: string | null = null;
    if (certificateId) {
      const cert = await tx.certificate.findFirst({ where: { id: certificateId, studentId: r.studentId } });
      if (!cert) throw notFound('certificate');
      token = cert.verifyToken;
    }
    await tx.certificateRequest.update({ where: { id: requestId }, data: { status: certificateId ? 'approved' : 'rejected', certificateId, decidedBy: p.userId, comment: comment ?? null } });
    await closeActions(tx, { entityType: 'certificate_request', entityId: requestId }, p.userId);
    const [requester, student, branch] = await Promise.all([tx.user.findUniqueOrThrow({ where: { id: r.requestedBy } }), tx.student.findUniqueOrThrow({ where: { id: r.studentId } }), tx.branch.findUniqueOrThrow({ where: { id: r.branchId } })]);
    if (token) {
      await enqueueMessages(tx, {
        organizationId: p.organizationId, branchId: r.branchId, templateKey: 'certificate_ready', channels: ['whatsapp', 'in_app'],
        params: { school: branch.name, type: r.type, student: student.firstName, link: `/certificates/${certificateId}` },
        recipients: [{ key: requester.id, userId: requester.id, mobile: requester.mobile, language: requester.preferredLanguage }], idempotencyPrefix: `cert_ready:${requestId}`,
      });
    }
    await this.audit.record({ action: certificateId ? 'certificate.request.fulfilled' : 'certificate.request.rejected', entityType: 'certificate_request', entityId: requestId, after: { certificateId, comment } });
    return { status: certificateId ? 'approved' : 'rejected' };
  }

  // ───────────── ID cards (FR-CRT-03) ─────────────

  async idCards(p: Principal, kind: 'students' | 'staff', sectionId?: string) {
    const tx = this.db.tx;
    const branchId = requireBranch(p);
    const branch = await tx.branch.findUniqueOrThrow({ where: { id: branchId } });
    const org = await tx.organization.findUniqueOrThrow({ where: { id: p.organizationId } });
    const year = await tx.academicYear.findFirst({ where: { branchId, isCurrent: true } });
    const photo = async (fileId: string | null) => {
      if (!fileId) return null;
      const f = await tx.file.findUnique({ where: { id: fileId } });
      return f ? this.providers.files.signedUrl(f.bucketKey, 3600) : null;
    };
    const school = { name: org.name, branch: branch.name, phone: branch.phone, year: year?.name ?? '' };
    if (kind === 'staff') {
      const staff = await tx.staff.findMany({ where: { branchId, status: 'active' }, orderBy: { name: 'asc' }, take: 500 });
      return { school, cards: await Promise.all(staff.map(async (s) => ({ id: s.id, name: s.name, line1: s.designation ?? '', line2: s.employeeCode, photoUrl: null as string | null, qr: `staff:${s.employeeCode}` }))) };
    }
    if (!sectionId) throw new AppError('VALIDATION_FAILED', { fields: [{ path: 'sectionId', message: 'required' }] });
    const section = await tx.section.findFirst({ where: { id: sectionId, branchId }, include: { class: true } });
    if (!section) throw notFound('section');
    const rows = await tx.enrolment.findMany({ where: { sectionId, status: 'active' }, include: { student: { include: { guardians: { where: { isPrimary: true }, include: { guardian: { select: { name: true } } } } } } }, orderBy: [{ rollNo: 'asc' }, { student: { firstName: 'asc' } }] });
    await this.audit.record({ action: 'export.id_cards', entityType: 'section', entityId: sectionId, after: { count: rows.length } });
    return {
      school,
      cards: await Promise.all(rows.map(async (e) => ({
        id: e.studentId, name: name(e.student), line1: `${section.class.name}-${section.name}${e.rollNo ? ` · Roll ${e.rollNo}` : ''}`, line2: e.student.admissionNo,
        guardian: e.student.guardians[0]?.guardian.name ?? null, photoUrl: await photo(e.student.photoFileId), qr: `student:${e.student.admissionNo}`,
      }))),
    };
  }
}
