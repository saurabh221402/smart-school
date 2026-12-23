import { randomBytes } from 'node:crypto';
import { Inject, Injectable, Logger } from '@nestjs/common';
import {
  type ApplicationInput,
  ENQUIRY_STAGES,
  type EnquiryStage,
  conversionBySource,
  financialYear,
  isoDate,
  resolveSetting,
  stageRank,
  todayIn,
  type zEnquiryNote,
  type zEnquiryUpdate,
} from '@smartschool/contracts';
import { type Tx, createChargeInvoice, enqueueMessages, nextSequence, openAction, closeActions, recordPayment, settingLayers } from '@smartschool/db';
import type { GatewayEvent, Providers } from '@smartschool/providers';
import type { z } from 'zod';
import { AuditService } from '../../common/audit/audit.service';
import { requireBranch } from '../../common/auth/principal.decorator';
import type { Principal } from '../../common/context/request-context';
import { Db } from '../../common/db/db.service';
import { AppError, notFound } from '../../common/errors/app-error';
import { type Env, ENV } from '../../config/env';
import { StudentsService } from '../people/students.service';
import { PROVIDERS } from '../providers/providers.module';

const n = (v: bigint | number | null | undefined) => Number(v ?? 0);
type Captured = Extract<GatewayEvent, { type: 'payment.captured' | 'payment.failed' }>;

/** FR-ADM-02 pipeline (kanban, history, follow-ups, conversion) and FR-ADM-03 online applications with a registration fee. */
@Injectable()
export class AdmissionsService {
  private readonly logger = new Logger(AdmissionsService.name);

  constructor(
    private readonly db: Db,
    private readonly audit: AuditService,
    private readonly students: StudentsService,
    @Inject(PROVIDERS) private readonly providers: Providers,
    @Inject(ENV) private readonly env: Env,
  ) {}

  private branches(p: Principal) {
    return p.branchId ? [p.branchId] : p.allowedBranchIds;
  }

  // ───────────── pipeline (FR-ADM-02) ─────────────

  async pipeline(p: Principal) {
    const tx = this.db.tx;
    const since = new Date(Date.now() - 180 * 86_400_000);
    const rows = await tx.enquiry.findMany({
      where: { branchId: { in: this.branches(p) }, OR: [{ stage: { notIn: ['admitted', 'lost'] } }, { updatedAt: { gte: since } }] },
      orderBy: [{ nextFollowUpAt: { sort: 'asc', nulls: 'last' } }, { createdAt: 'desc' }],
      take: 1000,
    });
    const owners = await tx.membership.findMany({ where: { organizationId: p.organizationId, status: 'active', AND: [{ OR: [{ branchId: { in: this.branches(p) } }, { branchId: null }] }], role: { OR: [{ key: { in: ['owner', 'principal', 'branch_admin'] } }, { baseRoleKey: { in: ['principal', 'branch_admin'] } }] } }, include: { user: { select: { name: true } } } });
    const now = Date.now();
    return {
      stages: ENQUIRY_STAGES.map((stage) => ({
        stage,
        items: rows.filter((r) => r.stage === stage).map((r) => ({
          id: r.id, childName: r.childName, classSought: r.classSought, guardianName: r.guardianName, mobile: r.mobile, source: r.source, wantsVisit: r.wantsVisit,
          ownerMembershipId: r.ownerMembershipId, nextFollowUpAt: r.nextFollowUpAt, followUpDue: !!r.nextFollowUpAt && r.nextFollowUpAt.getTime() <= now, lostReason: r.lostReason, createdAt: r.createdAt,
        })),
      })),
      owners: owners.map((m) => ({ membershipId: m.id, name: m.user.name })),
    };
  }

  private async findEnquiry(tx: Tx, p: Principal, id: string) {
    const e = await tx.enquiry.findFirst({ where: { id, branchId: { in: this.branches(p) } } });
    if (!e) throw notFound('enquiry');
    return e;
  }

  async enquiry(p: Principal, id: string) {
    const tx = this.db.tx;
    const e = await this.findEnquiry(tx, p, id);
    const [events, applications] = await Promise.all([
      tx.enquiryEvent.findMany({ where: { enquiryId: id }, orderBy: { at: 'desc' }, take: 100 }),
      tx.admissionApplication.findMany({ where: { enquiryId: id }, orderBy: { createdAt: 'desc' } }),
    ]);
    const people = await tx.membership.findMany({ where: { id: { in: events.flatMap((x) => (x.by ? [x.by] : [])) } }, include: { user: { select: { name: true } } } });
    return {
      ...e,
      events: events.map((x) => ({ id: x.id, kind: x.kind, fromStage: x.fromStage, toStage: x.toStage, note: x.note, followUpAt: x.followUpAt, at: x.at, by: people.find((m) => m.id === x.by)?.user.name ?? null })),
      applications: applications.map((a) => ({ id: a.id, number: a.number, status: a.status, fee: n(a.fee), paidAt: a.paidAt })),
    };
  }

  /** Drag on the board, owner and follow-up changes; every change is kept in the history. */
  async update(p: Principal, id: string, input: z.infer<typeof zEnquiryUpdate>) {
    const tx = this.db.tx;
    const e = await this.findEnquiry(tx, p, id);
    if (e.stage === 'admitted') throw new AppError('CONFLICT', { reason: 'already_admitted' });
    const events: Array<{ kind: string; fromStage?: string; toStage?: string; note?: string; followUpAt?: Date | null }> = [];
    const data: Record<string, unknown> = {};
    if (input.stage && input.stage !== e.stage) {
      data.stage = input.stage;
      data.lostReason = input.stage === 'lost' ? input.lostReason : null;
      events.push({ kind: 'stage', fromStage: e.stage, toStage: input.stage, note: input.stage === 'lost' ? input.lostReason : undefined });
      if (input.stage === 'lost') data.nextFollowUpAt = null;
    }
    if (input.ownerMembershipId !== undefined && input.ownerMembershipId !== e.ownerMembershipId) {
      if (input.ownerMembershipId && !(await tx.membership.findFirst({ where: { id: input.ownerMembershipId, organizationId: p.organizationId, status: 'active' } }))) throw notFound('membership');
      data.ownerMembershipId = input.ownerMembershipId;
      events.push({ kind: 'owner' });
    }
    if (input.nextFollowUpAt !== undefined) {
      data.nextFollowUpAt = input.nextFollowUpAt ? new Date(input.nextFollowUpAt) : null;
      events.push({ kind: 'follow_up', followUpAt: data.nextFollowUpAt as Date | null });
    }
    if (!events.length) return { id, changed: false };
    await tx.enquiry.update({ where: { id }, data });
    await tx.enquiryEvent.createMany({ data: events.map((ev) => ({ organizationId: e.organizationId, enquiryId: id, by: p.membershipId, kind: ev.kind, fromStage: ev.fromStage ?? null, toStage: ev.toStage ?? null, note: ev.note ?? null, followUpAt: ev.followUpAt ?? null })) });
    if (data.stage === 'lost') await closeActions(tx, { entityType: 'enquiry', entityId: id }, p.userId);
    if (data.stage) await this.audit.record({ action: 'enquiry.stage', entityType: 'enquiry', entityId: id, before: { stage: e.stage }, after: { stage: data.stage, lostReason: data.lostReason ?? null } });
    return { id, changed: true };
  }

  async addNote(p: Principal, id: string, input: z.infer<typeof zEnquiryNote>) {
    const tx = this.db.tx;
    const e = await this.findEnquiry(tx, p, id);
    const followUpAt = input.nextFollowUpAt ? new Date(input.nextFollowUpAt) : input.nextFollowUpAt === null ? null : undefined;
    await tx.enquiryEvent.create({ data: { organizationId: e.organizationId, enquiryId: id, kind: input.kind, note: input.note, followUpAt: followUpAt ?? null, by: p.membershipId } });
    if (followUpAt !== undefined) await tx.enquiry.update({ where: { id }, data: { nextFollowUpAt: followUpAt } });
    else await tx.enquiry.update({ where: { id }, data: { updatedAt: new Date() } });
    return { id };
  }

  /** Source-wise conversion for enquiries created in the period (default: this academic session, from 1 April). */
  async report(p: Principal, from?: string, to?: string) {
    const tx = this.db.tx;
    const today = isoDate(todayIn());
    const start = from && /^\d{4}-\d{2}-\d{2}$/.test(from) ? from : `${financialYear(today).slice(0, 4)}-04-01`;
    const end = to && /^\d{4}-\d{2}-\d{2}$/.test(to) ? to : today;
    const rows = await tx.enquiry.findMany({ where: { branchId: { in: this.branches(p) }, createdAt: { gte: new Date(`${start}T00:00:00+05:30`), lt: new Date(new Date(`${end}T00:00:00+05:30`).getTime() + 86_400_000) } }, select: { id: true, source: true, stage: true } });
    const history = await tx.enquiryEvent.findMany({ where: { enquiryId: { in: rows.map((r) => r.id) }, kind: 'stage' }, select: { enquiryId: true, toStage: true } });
    const furthest = new Map<string, EnquiryStage>();
    for (const h of history) {
      const cur = furthest.get(h.enquiryId) ?? 'enquiry';
      if (h.toStage && stageRank(h.toStage as EnquiryStage) > stageRank(cur)) furthest.set(h.enquiryId, h.toStage as EnquiryStage);
    }
    const lost = await tx.enquiry.groupBy({ by: ['lostReason'], where: { id: { in: rows.map((r) => r.id) }, stage: 'lost' }, _count: { _all: true } });
    return {
      from: start, to: end,
      sources: conversionBySource(rows.map((r) => ({ source: r.source, stage: r.stage as EnquiryStage, furthest: furthest.get(r.id) ?? (r.stage as EnquiryStage) }))),
      lostReasons: lost.map((l) => ({ reason: l.lostReason ?? 'other', count: l._count._all })).sort((a, b) => b.count - a.count),
    };
  }

  // ───────────── online applications (FR-ADM-03) ─────────────

  private async applicationRules(tx: Tx, organizationId: string, branchId: string) {
    const layers = await settingLayers(tx, organizationId, branchId);
    const entitled = await this.entitled(tx, organizationId, branchId);
    return { open: entitled && (resolveSetting('admissions.onlineApplications', layers) as boolean), fee: (resolveSetting('admissions.registrationFee', layers) as number) * 100 };
  }

  private async entitled(tx: Tx, organizationId: string, branchId: string) {
    const sw = await tx.branchModule.findUnique({ where: { branchId_moduleKey: { branchId, moduleKey: 'admissions_crm' } } });
    if (sw && !sw.enabled) return false;
    if (sw?.source === 'addon') return true;
    const org = await tx.organization.findUniqueOrThrow({ where: { id: organizationId }, select: { planKey: true } });
    const plan = await tx.plan.findUnique({ where: { key: org.planKey } });
    return Array.isArray(plan?.entitlements) && (plan.entitlements as string[]).includes('admissions_crm');
  }

  async publicForm(slug: string) {
    return this.db.run({ kind: 'platform' }, async (tx) => {
      const site = await tx.websiteSite.findFirst({ where: { slug, published: true } });
      if (!site) throw notFound();
      const rules = await this.applicationRules(tx, site.organizationId, site.branchId);
      const [branch, org] = await Promise.all([tx.branch.findUniqueOrThrow({ where: { id: site.branchId } }), tx.organization.findUniqueOrThrow({ where: { id: site.organizationId }, select: { name: true } })]);
      const year = await tx.academicYear.findFirst({ where: { branchId: site.branchId, isCurrent: true } });
      const classes = year ? (await tx.class.findMany({ where: { academicYearId: year.id }, orderBy: { order: 'asc' }, select: { name: true } })).map((c) => c.name) : [];
      return { school: org.name, branch: branch.name, open: rules.open, fee: rules.fee, classes };
    });
  }

  /** Public submit: creates or advances the enquiry, then (if a fee is set) a gateway order the parent pays at once. */
  async submit(slug: string, input: ApplicationInput, idempotencyKey: string | undefined) {
    if (input.website) return { ok: true };
    return this.db.run({ kind: 'platform' }, async (tx) => {
      const site = await tx.websiteSite.findFirst({ where: { slug, published: true } });
      if (!site) throw notFound();
      const { organizationId, branchId } = site;
      const rules = await this.applicationRules(tx, organizationId, branchId);
      if (!rules.open) throw new AppError('FORBIDDEN', { reason: 'applications_closed' });
      const tokenKey = idempotencyKey && /^[A-Za-z0-9-]{8,64}$/.test(idempotencyKey) ? idempotencyKey : null;
      if (tokenKey) {
        const again = await tx.admissionApplication.findUnique({ where: { idempotencyKey: tokenKey } });
        if (again) return this.publicView(again, again.gatewayOrderId && !again.paidAt ? this.checkout(again.gatewayOrderId, again.fee, again.token) : null);
      }
      const g = input.guardians[0]!;
      const childName = [input.child.firstName, input.child.lastName].filter(Boolean).join(' ');
      let enquiry = await tx.enquiry.findFirst({ where: { branchId, mobile: g.mobile, stage: { notIn: ['admitted', 'lost'] } }, orderBy: { createdAt: 'desc' } });
      if (!enquiry) {
        enquiry = await tx.enquiry.create({ data: { organizationId, branchId, childName, classSought: input.classSought, guardianName: g.name, mobile: g.mobile, email: g.email ?? null, source: 'website', stage: 'application' } });
        await tx.enquiryEvent.create({ data: { organizationId, enquiryId: enquiry.id, kind: 'created', toStage: 'application', note: 'online_application' } });
      } else if (stageRank(enquiry.stage as EnquiryStage) < stageRank('application')) {
        await tx.enquiry.update({ where: { id: enquiry.id }, data: { stage: 'application' } });
        await tx.enquiryEvent.create({ data: { organizationId, enquiryId: enquiry.id, kind: 'stage', fromStage: enquiry.stage, toStage: 'application', note: 'online_application' } });
      }
      const year = await tx.academicYear.findFirst({ where: { branchId, isCurrent: true } });
      const period = year?.name ?? financialYear(isoDate(todayIn()));
      const branch = await tx.branch.findUniqueOrThrow({ where: { id: branchId } });
      const seq = await nextSequence(tx, { organizationId, branchId, key: 'application', period });
      const app = await tx.admissionApplication.create({
        data: {
          organizationId, branchId, enquiryId: enquiry.id, number: `APP/${branch.code}/${period}/${String(seq).padStart(4, '0')}`, token: randomBytes(24).toString('base64url'),
          status: rules.fee > 0 ? 'pending_payment' : 'submitted', classSought: input.classSought, childName, guardianName: g.name, mobile: g.mobile,
          data: { child: input.child, guardians: input.guardians } as object, fee: BigInt(rules.fee), idempotencyKey: tokenKey,
        },
      });
      let checkoutUrl: string | null = null;
      if (rules.fee > 0) {
        const order = await this.providers.payments.createOrder({ amountPaise: rules.fee, currency: 'INR', receipt: app.id, notes: { applicationId: app.id, organizationId, branchId }, linkedAccountId: branch.paymentAccountId ?? undefined });
        await tx.admissionApplication.update({ where: { id: app.id }, data: { gatewayOrderId: order.orderId } });
        checkoutUrl = this.checkout(order.orderId, app.fee, app.token);
      } else await this.received(tx, app.id);
      await tx.auditLog.create({ data: { organizationId, branchId, action: 'application.create', entityType: 'admission_application', entityId: app.id, after: { number: app.number, classSought: input.classSought, fee: rules.fee } } });
      return this.publicView(await tx.admissionApplication.findUniqueOrThrow({ where: { id: app.id } }), checkoutUrl);
    });
  }

  /** Checkout comes back to the application's status page (works from a school's own domain too). */
  private checkout(orderId: string, fee: bigint, token: string) {
    const url = this.providers.payments.checkoutUrl(orderId, n(fee));
    return `${url}${url.includes('?') ? '&' : '?'}return=${encodeURIComponent(`/apply/${token}`)}`;
  }

  private publicView(a: { number: string; token: string; status: string; fee: bigint; childName: string; classSought: string; paidAt: Date | null }, checkoutUrl: string | null) {
    return { number: a.number, token: a.token, status: a.status, fee: n(a.fee), childName: a.childName, classSought: a.classSought, paid: !!a.paidAt, checkoutUrl, statusUrl: `${this.env.WEB_ORIGIN}/apply/${a.token}` };
  }

  async publicStatus(token: string) {
    if (!/^[A-Za-z0-9_-]{20,64}$/.test(token)) throw notFound();
    return this.db.run({ kind: 'platform' }, async (tx) => {
      const a = await tx.admissionApplication.findUnique({ where: { token } });
      if (!a) throw notFound();
      const org = await tx.organization.findUniqueOrThrow({ where: { id: a.organizationId }, select: { name: true } });
      return { ...this.publicView(a, null), school: org.name, checkoutUrl: a.status === 'pending_payment' && a.gatewayOrderId ? this.checkout(a.gatewayOrderId, a.fee, a.token) : null };
    });
  }

  /** Submitted (and paid, if a fee applies): acknowledge the parent and put it in the office's inbox. */
  private async received(tx: Tx, applicationId: string) {
    const a = await tx.admissionApplication.findUniqueOrThrow({ where: { id: applicationId } });
    const org = await tx.organization.findUniqueOrThrow({ where: { id: a.organizationId }, select: { name: true } });
    const g = (a.data as unknown as ApplicationInput).guardians[0]!;
    await enqueueMessages(tx, {
      organizationId: a.organizationId, branchId: a.branchId, templateKey: 'application_received', channels: ['whatsapp'],
      params: { school: org.name, child: a.childName, number: a.number, link: `${this.env.WEB_ORIGIN}/apply/${a.token}` },
      recipients: [{ key: a.id, mobile: a.mobile, email: g.email ?? null, language: g.preferredLanguage ?? 'en' }], idempotencyPrefix: `application:${a.id}`,
    });
    await openAction(tx, { organizationId: a.organizationId, branchId: a.branchId, type: 'admission_application', entityType: 'admission_application', entityId: a.id, dedupeKey: `application:${a.id}`, assigneeRole: 'branch_admin', payload: { number: a.number, child: a.childName, cls: a.classSought } });
  }

  /** Called from the shared payments webhook for orders that are neither school fees nor smartSchool billing. */
  async handleGatewayEvent(tx: Tx, event: Captured): Promise<boolean> {
    const a = await tx.admissionApplication.findUnique({ where: { gatewayOrderId: event.orderId } });
    if (!a) return false;
    if (a.paidAt || event.type === 'payment.failed') return true;
    if (event.amountPaise !== n(a.fee)) {
      this.logger.error({ applicationId: a.id }, 'application fee amount mismatch');
      return true;
    }
    await tx.admissionApplication.update({ where: { id: a.id }, data: { paidAt: new Date(), gatewayPaymentId: event.paymentId, status: a.status === 'pending_payment' ? 'submitted' : a.status } });
    await tx.auditLog.create({ data: { organizationId: a.organizationId, branchId: a.branchId, action: 'application.fee_paid', entityType: 'admission_application', entityId: a.id, after: { amount: n(a.fee), gatewayPaymentId: event.paymentId } } });
    await this.received(tx, a.id);
    return true;
  }

  async hasOrder(orderId: string) {
    return this.db.run({ kind: 'platform' }, async (tx) => tx.admissionApplication.findUnique({ where: { gatewayOrderId: orderId }, select: { id: true, fee: true } }));
  }

  async applications(p: Principal, status?: string) {
    const rows = await this.db.tx.admissionApplication.findMany({
      where: { branchId: { in: this.branches(p) }, ...(status && ['pending_payment', 'submitted', 'approved', 'rejected'].includes(status) ? { status: status as 'submitted' } : {}) },
      orderBy: { createdAt: 'desc' },
      take: 300,
    });
    return rows.map((a) => ({ id: a.id, number: a.number, status: a.status, childName: a.childName, classSought: a.classSought, guardianName: a.guardianName, mobile: a.mobile, fee: n(a.fee), paidAt: a.paidAt, createdAt: a.createdAt, studentId: a.studentId }));
  }

  async application(p: Principal, id: string) {
    const a = await this.db.tx.admissionApplication.findFirst({ where: { id, branchId: { in: this.branches(p) } } });
    if (!a) throw notFound('application');
    return { id: a.id, number: a.number, status: a.status, classSought: a.classSought, fee: n(a.fee), paidAt: a.paidAt, gatewayPaymentId: a.gatewayPaymentId, data: a.data as unknown as ApplicationInput, studentId: a.studentId, enquiryId: a.enquiryId, comment: a.comment, createdAt: a.createdAt };
  }

  /**
   * Approve: admits the child through the normal admission (number pattern, guardians, parent
   * accounts) and moves the paid registration fee into the new student's fee account with a receipt.
   */
  async approve(p: Principal, id: string, sectionId: string, comment?: string) {
    const tx = this.db.tx;
    const branchId = requireBranch(p);
    const a = await tx.admissionApplication.findFirst({ where: { id, branchId } });
    if (!a) throw notFound('application');
    if (a.status !== 'submitted') throw new AppError('CONFLICT', { reason: a.status === 'pending_payment' ? 'fee_not_paid' : 'already_decided' });
    const data = a.data as unknown as ApplicationInput;
    const today = todayIn((await tx.branch.findUniqueOrThrow({ where: { id: branchId } })).timezone);
    const admitted = await this.students.admit(p, {
      ...data.child, sectionId, admittedOn: isoDate(today),
      guardians: data.guardians.map((g, i) => ({ ...g, preferredLanguage: g.preferredLanguage ?? 'en', isPrimary: i === 0, canPickup: true, receivesMessages: true })),
    } as Parameters<StudentsService['admit']>[1]);
    const studentId = (admitted as { id: string }).id;
    let receiptNumber: string | null = null;
    if (a.paidAt && a.fee > 0n) {
      const head = await tx.feeHead.findFirst({ where: { branchId, OR: [{ kind: 'admission' }, { code: 'ADMISSION' }] } });
      if (!head) throw new AppError('VALIDATION_FAILED', { reason: 'admission_fee_head_missing' });
      const inv = await createChargeInvoice(tx, { organizationId: a.organizationId, branchId, studentId, headId: head.id, title: 'Registration fee', lineName: `Registration fee (${a.number})`, amount: n(a.fee), dueOn: today, today });
      const pay = await tx.payment.create({ data: { organizationId: a.organizationId, branchId, studentId, amount: a.fee, mode: 'online', status: 'success', gateway: this.providers.payments.key, gatewayPaymentId: a.gatewayPaymentId, receivedOn: today, reference: `application ${a.number}`, intendedInvoiceIds: [inv.id], idempotencyKey: `application:${a.id}` } });
      const r = await recordPayment(tx, { paymentId: pay.id, organizationId: a.organizationId, branchId, studentId, amount: n(a.fee), invoiceIds: [inv.id], today, webOrigin: this.env.WEB_ORIGIN });
      receiptNumber = r.receiptNumber;
      const receipt = await tx.receipt.findFirst({ where: { paymentId: pay.id } });
      await tx.admissionApplication.update({ where: { id }, data: { receiptId: receipt?.id ?? null } });
    }
    await tx.admissionApplication.update({ where: { id }, data: { status: 'approved', studentId, decidedBy: p.membershipId, decidedAt: new Date(), comment: comment ?? null } });
    if (a.enquiryId) {
      const e = await tx.enquiry.findUnique({ where: { id: a.enquiryId } });
      if (e) {
        await tx.enquiry.update({ where: { id: e.id }, data: { stage: 'admitted', studentId, nextFollowUpAt: null } });
        await tx.enquiryEvent.create({ data: { organizationId: e.organizationId, enquiryId: e.id, kind: 'stage', fromStage: e.stage, toStage: 'admitted', by: p.membershipId, note: a.number } });
        await closeActions(tx, { entityType: 'enquiry', entityId: e.id }, p.userId);
      }
    }
    await closeActions(tx, { entityType: 'admission_application', entityId: id }, p.userId);
    await this.audit.record({ action: 'application.approve', entityType: 'admission_application', entityId: id, after: { studentId, sectionId, receipt: receiptNumber } });
    return { studentId, receiptNumber };
  }

  async reject(p: Principal, id: string, comment: string) {
    const tx = this.db.tx;
    const a = await tx.admissionApplication.findFirst({ where: { id, branchId: requireBranch(p) } });
    if (!a) throw notFound('application');
    if (a.status === 'approved' || a.status === 'rejected') throw new AppError('CONFLICT', { reason: 'already_decided' });
    await tx.admissionApplication.update({ where: { id }, data: { status: 'rejected', decidedBy: p.membershipId, decidedAt: new Date(), comment } });
    await closeActions(tx, { entityType: 'admission_application', entityId: id }, p.userId);
    await this.audit.record({ action: 'application.reject', entityType: 'admission_application', entityId: id, after: { comment, feePaid: a.paidAt ? n(a.fee) : 0 } });
    return { status: 'rejected' };
  }
}
