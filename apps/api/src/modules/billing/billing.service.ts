import { Inject, Injectable, Logger } from '@nestjs/common';
import {
  annualQuote, commissionFor, isoDate, todayIn, trialStage,
  type AddonPrice, type PlanPrice, type zAddonEdit, type zBillingProfile, type zCheckout, type zCouponEdit, type zPartner, type zPlanEdit,
} from '@smartschool/contracts';
import { createPlatformInvoice, type InvoiceEffect, sellerInfo, type Tx } from '@smartschool/db';
import type { GatewayEvent, Providers } from '@smartschool/providers';
import type { z } from 'zod';
import { ENV, type Env } from '../../config/env';
import { AuditService } from '../../common/audit/audit.service';
import { IamService } from '../../common/auth/iam.service';
import type { Principal } from '../../common/context/request-context';
import { Db } from '../../common/db/db.service';
import { AppError, notFound } from '../../common/errors/app-error';
import { PROVIDERS } from '../providers/providers.module';

const n = (v: unknown) => Number(v ?? 0);
const DAY = 86_400_000;

/** FR-BIL-01..07: plans, quotes, checkout, invoices and what a paid invoice switches on. */
@Injectable()
export class BillingService {
  private readonly logger = new Logger('Billing');

  constructor(
    private readonly db: Db,
    private readonly audit: AuditService,
    private readonly iam: IamService,
    @Inject(PROVIDERS) private readonly providers: Providers,
    @Inject(ENV) private readonly env: Env,
  ) {}

  private planPrice(p: { key: string; name: string; pricePerStudent: bigint; minStudents: number; maxStudents: number | null }): PlanPrice {
    return { key: p.key, name: p.name, pricePerStudent: n(p.pricePerStudent), minStudents: p.minStudents, maxStudents: p.maxStudents };
  }

  private async studentsByBranch(tx: Tx, organizationId: string) {
    const branches = await tx.branch.findMany({ where: { organizationId, archivedAt: null }, select: { id: true, name: true }, orderBy: { createdAt: 'asc' } });
    const counts = await tx.student.groupBy({ by: ['branchId'], where: { organizationId, status: 'active' }, _count: { _all: true } });
    return branches.map((b) => ({ ...b, students: counts.find((c) => c.branchId === b.id)?._count._all ?? 0 }));
  }

  async overview(p: Principal) {
    const tx = this.db.tx;
    const org = await tx.organization.findUniqueOrThrow({ where: { id: p.organizationId } });
    const today = todayIn();
    const [plans, addons, sub, invoices, branches] = await Promise.all([
      tx.plan.findMany({ where: { active: true }, orderBy: [{ sortOrder: 'asc' }, { pricePerStudent: 'asc' }] }),
      tx.addon.findMany({ where: { active: true }, orderBy: [{ kind: 'asc' }, { price: 'asc' }] }),
      tx.subscription.findUnique({ where: { organizationId: org.id }, include: { items: true } }),
      tx.platformInvoice.findMany({ where: { organizationId: org.id }, orderBy: { issuedAt: 'desc' }, take: 50 }),
      this.studentsByBranch(tx, org.id),
    ]);
    return {
      organization: { name: org.name, legalName: org.legalName, gstin: org.gstin, state: org.state },
      plan: org.planKey, status: org.planStatus,
      stage: trialStage(org.planStatus, org.trialEndsOn ? isoDate(org.trialEndsOn) : null, isoDate(today)),
      trialEndsOn: org.trialEndsOn ? isoDate(org.trialEndsOn) : null,
      subscription: sub ? { planKey: sub.planKey, periodStart: sub.periodStart ? isoDate(sub.periodStart) : null, periodEnd: sub.periodEnd ? isoDate(sub.periodEnd) : null, billedStudents: sub.billedStudents, graceUntil: sub.graceUntil ? isoDate(sub.graceUntil) : null } : null,
      branches,
      plans: plans.map((x) => ({ key: x.key, name: x.name, pricePerStudent: n(x.pricePerStudent), minStudents: x.minStudents, maxStudents: x.maxStudents, includedCredits: x.includedCredits, entitlements: x.entitlements })),
      addons: addons.map((a) => ({ key: a.key, name: a.name, kind: a.kind, moduleKey: a.moduleKey, pricing: a.pricing, price: n(a.price), setupFee: n(a.setupFee), credits: a.credits })),
      invoices: invoices.map((i) => ({ id: i.id, number: i.number, kind: i.kind, status: i.status, total: n(i.total), issuedAt: i.issuedAt, dueOn: isoDate(i.dueOn), paidAt: i.paidAt, hasPdf: !!i.fileId })),
    };
  }

  async updateProfile(p: Principal, input: z.infer<typeof zBillingProfile>) {
    const tx = this.db.tx;
    const before = await tx.organization.findUniqueOrThrow({ where: { id: p.organizationId } });
    await tx.organization.update({ where: { id: p.organizationId }, data: { ...(input.legalName !== undefined ? { legalName: input.legalName } : {}), ...(input.gstin !== undefined ? { gstin: input.gstin } : {}), ...(input.state !== undefined ? { state: input.state } : {}) } });
    await this.audit.record({ action: 'settings.billing_profile', entityType: 'organization', entityId: p.organizationId, before: { legalName: before.legalName, gstin: before.gstin, state: before.state }, after: input });
    return { ok: true };
  }

  private async coupon(tx: Tx, code: string | undefined, today: Date) {
    if (!code) return { pct: 0, code: null };
    const c = await tx.coupon.findUnique({ where: { code } });
    if (!c || !c.active || (c.validUntil && c.validUntil < today) || (c.maxUses !== null && c.uses >= c.maxUses)) throw new AppError('VALIDATION_FAILED', { fields: [{ path: 'coupon', message: 'invalid_coupon' }] });
    return { pct: c.percentOff, code: c.code };
  }

  /** Builds the quote and the effect for a checkout without creating anything. */
  private async price(tx: Tx, p: Principal, input: z.infer<typeof zCheckout>) {
    const org = await tx.organization.findUniqueOrThrow({ where: { id: p.organizationId } });
    const seller = await sellerInfo(tx);
    const today = todayIn();
    if (input.kind === 'subscription') {
      const plan = await tx.plan.findFirst({ where: { key: input.planKey ?? org.planKey, active: true } });
      if (!plan) throw notFound('plan');
      const branches = await this.studentsByBranch(tx, org.id);
      const total = branches.reduce((s, b) => s + b.students, 0);
      if (plan.maxStudents !== null && total > plan.maxStudents) throw new AppError('VALIDATION_FAILED', { reason: 'plan_student_limit', max: plan.maxStudents });
      if (n(plan.pricePerStudent) === 0) throw new AppError('VALIDATION_FAILED', { reason: 'free_plan' });
      const c = await this.coupon(tx, input.coupon, today);
      const quote = annualQuote({ plan: this.planPrice(plan), branches, discountPct: c.pct, sellerState: seller.state, buyerState: org.state });
      const sub = await tx.subscription.findUnique({ where: { organizationId: org.id } });
      // Renewals continue from the current period end; new subscriptions start today.
      const start = sub?.periodEnd && sub.periodEnd >= today && org.planStatus === 'active' ? new Date(sub.periodEnd.getTime() + DAY) : today;
      const end = new Date(Date.UTC(start.getUTCFullYear() + 1, start.getUTCMonth(), start.getUTCDate()) - DAY);
      const students = Object.fromEntries(branches.map((b) => [b.id, Math.max(b.students, plan.minStudents)]));
      return { quote, kind: sub && org.planStatus === 'active' ? 'renewal' : 'subscription', periodStart: start, periodEnd: end, effect: { plan: plan.key, students, periodStart: isoDate(start), periodEnd: isoDate(end), discountPct: c.pct, coupon: c.code } satisfies InvoiceEffect };
    }
    const addon = await tx.addon.findFirst({ where: { key: input.addonKey ?? '', active: true } });
    if (!addon) throw notFound('addon');
    const branchId = input.branchId ?? (await tx.branch.findFirst({ where: { organizationId: org.id, archivedAt: null }, orderBy: { createdAt: 'asc' } }))?.id;
    const branch = branchId ? await tx.branch.findFirst({ where: { id: branchId, organizationId: org.id } }) : null;
    if (!branch) throw notFound('branch');
    if (input.kind === 'credits') {
      if (addon.kind !== 'credit_pack' || !addon.credits) throw notFound('addon');
      const quote = annualQuote({ plan: { key: 'x', name: '', pricePerStudent: 0, minStudents: 0, maxStudents: null }, branches: [], addons: [{ addon: this.addonPrice(addon), quantity: 1 }], sellerState: seller.state, buyerState: org.state });
      quote.lines[0]!.description = `${addon.name} (${addon.credits.toLocaleString('en-IN')} credits) — ${branch.name}`;
      return { quote, kind: 'credits', periodStart: null, periodEnd: null, effect: { credits: addon.credits, branchId: branch.id } satisfies InvoiceEffect };
    }
    if (addon.kind !== 'module') throw notFound('addon');
    const students = await tx.student.count({ where: { branchId: branch.id, status: 'active' } });
    const qty = addon.pricing === 'per_student' ? Math.max(students, 1) : 1;
    const quote = annualQuote({ plan: { key: 'x', name: '', pricePerStudent: 0, minStudents: 0, maxStudents: null }, branches: [], addons: [{ addon: this.addonPrice(addon), quantity: qty, withSetup: true }], sellerState: seller.state, buyerState: org.state });
    quote.lines[0]!.description = `${addon.name} — ${branch.name}`;
    return { quote, kind: 'addon', periodStart: null, periodEnd: null, effect: { addon: addon.key, moduleKey: addon.moduleKey, branchId: branch.id } satisfies InvoiceEffect };
  }

  private addonPrice(a: { key: string; name: string; pricing: string; price: bigint; setupFee: bigint }): AddonPrice {
    return { key: a.key, name: a.name, pricing: a.pricing as AddonPrice['pricing'], price: n(a.price), setupFee: n(a.setupFee) };
  }

  async quote(p: Principal, input: z.infer<typeof zCheckout>) {
    const r = await this.price(this.db.tx, p, input);
    return { ...r.quote, kind: r.kind, periodStart: r.periodStart ? isoDate(r.periodStart) : null, periodEnd: r.periodEnd ? isoDate(r.periodEnd) : null };
  }

  /** Issues the invoice and opens a gateway order. The same Idempotency-Key returns the same checkout. */
  async checkout(p: Principal, input: z.infer<typeof zCheckout>, idempotencyKey: string) {
    const tx = this.db.tx;
    const existing = await tx.platformPayment.findUnique({ where: { organizationId_idempotencyKey: { organizationId: p.organizationId, idempotencyKey } }, include: { invoice: true } });
    if (existing?.gatewayOrderId) return { invoiceId: existing.invoiceId, number: existing.invoice.number, amount: n(existing.amount), checkoutUrl: this.providers.payments.checkoutUrl(existing.gatewayOrderId, n(existing.amount)) };
    const priced = await this.price(tx, p, input);
    const today = todayIn();
    const invoice = await createPlatformInvoice(tx, { organizationId: p.organizationId, kind: priced.kind, quote: priced.quote, effect: priced.effect, periodStart: priced.periodStart, periodEnd: priced.periodEnd, dueOn: new Date(today.getTime() + 7 * DAY), today });
    return this.pay(tx, p, invoice.id, idempotencyKey);
  }

  /** Pay an existing open invoice (renewals and prorations issued by the billing job). */
  async payInvoice(p: Principal, invoiceId: string, idempotencyKey: string) {
    return this.pay(this.db.tx, p, invoiceId, idempotencyKey);
  }

  private async pay(tx: Tx, p: Principal, invoiceId: string, idempotencyKey: string) {
    const invoice = await tx.platformInvoice.findFirst({ where: { id: invoiceId, organizationId: p.organizationId } });
    if (!invoice) throw notFound('invoice');
    if (invoice.status !== 'issued') throw new AppError('FEE_ALREADY_PAID');
    const prior = await tx.platformPayment.findUnique({ where: { organizationId_idempotencyKey: { organizationId: p.organizationId, idempotencyKey } } });
    if (prior?.gatewayOrderId) return { invoiceId, number: invoice.number, amount: n(prior.amount), checkoutUrl: this.providers.payments.checkoutUrl(prior.gatewayOrderId, n(prior.amount)) };
    const payment = await tx.platformPayment.create({ data: { organizationId: p.organizationId, invoiceId, amount: invoice.total, gateway: this.providers.payments.key, idempotencyKey, createdBy: p.userId } });
    const order = await this.providers.payments.createOrder({ amountPaise: n(invoice.total), currency: 'INR', receipt: payment.id, notes: { platformPaymentId: payment.id, invoice: invoice.number } });
    await tx.platformPayment.update({ where: { id: payment.id }, data: { gatewayOrderId: order.orderId } });
    await this.audit.record({ action: 'billing.checkout', entityType: 'platform_invoice', entityId: invoiceId, after: { number: invoice.number, total: n(invoice.total), kind: invoice.kind } });
    return { invoiceId, number: invoice.number, amount: n(invoice.total), checkoutUrl: order.checkoutUrl };
  }

  async invoiceStatus(p: Principal, invoiceId: string) {
    const inv = await this.db.tx.platformInvoice.findFirst({ where: { id: invoiceId, organizationId: p.organizationId } });
    if (!inv) throw notFound('invoice');
    return { id: inv.id, number: inv.number, status: inv.status, total: n(inv.total), paidAt: inv.paidAt, hasPdf: !!inv.fileId };
  }

  async invoiceUrl(p: Principal, invoiceId: string) {
    const tx = this.db.tx;
    const inv = await tx.platformInvoice.findFirst({ where: { id: invoiceId, organizationId: p.organizationId } });
    if (!inv?.fileId) throw notFound('invoice');
    const file = await tx.file.findUniqueOrThrow({ where: { id: inv.fileId } });
    return { url: await this.providers.files.signedUrl(file.bucketKey, 600) };
  }

  /**
   * Gateway webhook for a platform order (called by the payments webhook when the order is not a
   * school fee). Marks paid once and applies the invoice effect (FR-BIL-05/06).
   */
  async handleGatewayEvent(tx: Tx, event: Extract<GatewayEvent, { type: 'payment.captured' | 'payment.failed' }>): Promise<boolean> {
    const pay = await tx.platformPayment.findUnique({ where: { gatewayOrderId: event.orderId }, include: { invoice: true } });
    if (!pay) return false;
    if (pay.status === 'success') return true;
    if (event.type === 'payment.failed') {
      if (pay.status === 'pending') await tx.platformPayment.update({ where: { id: pay.id }, data: { status: 'failed', gatewayPaymentId: event.paymentId } });
      return true;
    }
    if (event.amountPaise !== n(pay.amount)) {
      await tx.platformPayment.update({ where: { id: pay.id }, data: { status: 'failed', gatewayPaymentId: event.paymentId } });
      this.logger.error({ paymentId: pay.id }, 'platform payment amount mismatch');
      return true;
    }
    await tx.platformPayment.update({ where: { id: pay.id }, data: { status: 'success', gatewayPaymentId: event.paymentId } });
    if (pay.invoice.status === 'paid') return true;
    await tx.platformInvoice.update({ where: { id: pay.invoiceId }, data: { status: 'paid', paidAt: new Date() } });
    await this.applyEffect(tx, pay.organizationId, pay.invoice.effect as InvoiceEffect);
    await this.partnerCommission(tx, pay.organizationId, pay.invoice);
    await tx.outbox.create({ data: { organizationId: pay.organizationId, eventType: 'platform_invoice.render', payload: { invoiceId: pay.invoiceId } } });
    await this.audit.record({ action: 'billing.paid', entityType: 'platform_invoice', entityId: pay.invoiceId, organizationId: pay.organizationId, after: { number: pay.invoice.number, total: n(pay.amount) } }, tx);
    this.iam.invalidate();
    return true;
  }

  /**
   * FR-BIL-09: the first partner coupon a school pays with attributes it (if not already attributed);
   * every paid subscription or renewal of an attributed school earns the partner its commission once.
   */
  private async partnerCommission(tx: Tx, organizationId: string, invoice: { id: string; kind: string; subtotal: bigint; discount: bigint; effect: unknown }) {
    const e = invoice.effect as InvoiceEffect;
    let referral = await tx.partnerReferral.findUnique({ where: { orgId: organizationId } });
    if (!referral && e.coupon) {
      const c = await tx.coupon.findUnique({ where: { code: e.coupon } });
      if (c?.partnerId) referral = await tx.partnerReferral.create({ data: { partnerId: c.partnerId, orgId: organizationId, code: c.code } });
    }
    if (!referral || !['subscription', 'renewal'].includes(invoice.kind)) return;
    const partner = await tx.partner.findUnique({ where: { id: referral.partnerId } });
    if (!partner?.active || partner.commissionBp <= 0) return;
    const amount = commissionFor(n(invoice.subtotal), n(invoice.discount), partner.commissionBp);
    if (amount <= 0) return;
    await tx.partnerCommission.createMany({ data: [{ partnerId: partner.id, orgId: organizationId, invoiceId: invoice.id, base: invoice.subtotal - invoice.discount, amount: BigInt(amount) }], skipDuplicates: true });
  }

  // ───────────── partners (FR-BIL-09) ─────────────

  async partners() {
    const tx = this.db.tx;
    const [partners, referrals, commissions, coupons] = await Promise.all([
      tx.partner.findMany({ orderBy: { name: 'asc' } }),
      tx.partnerReferral.groupBy({ by: ['partnerId'], _count: { _all: true } }),
      tx.partnerCommission.groupBy({ by: ['partnerId', 'status'], _sum: { amount: true }, _count: { _all: true } }),
      tx.coupon.findMany({ where: { partnerId: { not: null } }, select: { code: true, partnerId: true, percentOff: true, active: true } }),
    ]);
    return partners.map((x) => ({
      id: x.id, name: x.name, kind: x.kind, email: x.email, mobile: x.mobile, commissionBp: x.commissionBp, active: x.active,
      codes: coupons.filter((c) => c.partnerId === x.id).map((c) => ({ code: c.code, percentOff: c.percentOff, active: c.active })),
      schools: referrals.find((r) => r.partnerId === x.id)?._count._all ?? 0,
      due: n(commissions.find((c) => c.partnerId === x.id && c.status === 'due')?._sum.amount ?? 0n),
      paid: n(commissions.find((c) => c.partnerId === x.id && c.status === 'paid')?._sum.amount ?? 0n),
    }));
  }

  async savePartner(id: string | null, input: z.infer<typeof zPartner>) {
    const tx = this.db.tx;
    const data = { name: input.name, kind: input.kind, email: input.email ?? null, mobile: input.mobile ?? null, commissionBp: input.commissionBp, active: input.active };
    const saved = id ? await tx.partner.update({ where: { id }, data }) : await tx.partner.create({ data });
    await this.audit.record({ action: 'platform.partner.save', entityType: 'partner', entityId: saved.id, after: { name: saved.name, commissionBp: saved.commissionBp, active: saved.active } });
    return { id: saved.id };
  }

  /** Payout report: commissions per partner with the schools and invoices behind them. */
  async partnerStatement(id: string) {
    const tx = this.db.tx;
    const partner = await tx.partner.findUnique({ where: { id } });
    if (!partner) throw notFound('partner');
    const rows = await tx.partnerCommission.findMany({ where: { partnerId: id }, orderBy: { createdAt: 'desc' }, take: 500 });
    const [orgs, invoices] = await Promise.all([
      tx.organization.findMany({ where: { id: { in: [...new Set(rows.map((r) => r.orgId))] } }, select: { id: true, name: true } }),
      tx.platformInvoice.findMany({ where: { id: { in: rows.map((r) => r.invoiceId) } }, select: { id: true, number: true, paidAt: true } }),
    ]);
    return {
      partner: { id: partner.id, name: partner.name, commissionBp: partner.commissionBp },
      rows: rows.map((r) => ({ id: r.id, school: orgs.find((o) => o.id === r.orgId)?.name ?? '', invoice: invoices.find((i) => i.id === r.invoiceId)?.number ?? '', paidOn: invoices.find((i) => i.id === r.invoiceId)?.paidAt ?? null, base: n(r.base), amount: n(r.amount), status: r.status, payoutRef: r.payoutRef })),
    };
  }

  /** Marks every due commission of the partner as paid out with the bank reference (audited). */
  async payPartner(id: string, reference: string) {
    const tx = this.db.tx;
    const due = await tx.partnerCommission.findMany({ where: { partnerId: id, status: 'due' } });
    if (!due.length) throw new AppError('CONFLICT', { reason: 'nothing_due' });
    await tx.partnerCommission.updateMany({ where: { id: { in: due.map((d) => d.id) } }, data: { status: 'paid', paidAt: new Date(), payoutRef: reference } });
    const total = due.reduce((t, d) => t + n(d.amount), 0);
    await this.audit.record({ action: 'platform.partner.payout', entityType: 'partner', entityId: id, after: { commissions: due.length, total, reference } });
    return { paid: due.length, total };
  }

  private async applyEffect(tx: Tx, organizationId: string, e: InvoiceEffect) {
    if (e.plan && e.students) {
      const plan = await tx.plan.findUniqueOrThrow({ where: { key: e.plan } });
      await tx.organization.update({ where: { id: organizationId }, data: { planKey: e.plan, planStatus: 'active', trialEndsOn: null } });
      const billed = Object.values(e.students).reduce((a, b) => a + b, 0);
      const sub = await tx.subscription.upsert({
        where: { organizationId },
        create: { organizationId, planKey: e.plan, periodStart: new Date(`${e.periodStart}T00:00:00Z`), periodEnd: new Date(`${e.periodEnd}T00:00:00Z`), billedStudents: billed, discountPct: e.discountPct ?? 0, couponCode: e.coupon ?? null },
        update: { planKey: e.plan, periodStart: new Date(`${e.periodStart}T00:00:00Z`), periodEnd: new Date(`${e.periodEnd}T00:00:00Z`), billedStudents: billed, discountPct: e.discountPct ?? 0, couponCode: e.coupon ?? null, graceUntil: null },
      });
      await tx.subscriptionItem.deleteMany({ where: { subscriptionId: sub.id, kind: 'plan' } });
      await tx.subscriptionItem.createMany({ data: Object.entries(e.students).map(([branchId, qty]) => ({ organizationId, subscriptionId: sub.id, branchId, kind: 'plan', key: e.plan!, quantity: qty, unitPrice: plan.pricePerStudent })) });
      // FR-COM-03 yearly allowance with the plan.
      await tx.creditLedger.createMany({ data: Object.entries(e.students).map(([branchId, qty]) => ({ organizationId, branchId, delta: plan.includedCredits * qty, reason: 'allowance', ref: `subscription:${e.periodStart}` })) });
      if (e.coupon) await tx.coupon.updateMany({ where: { code: e.coupon }, data: { uses: { increment: 1 } } });
    }
    if (e.extraStudents) {
      await tx.subscription.updateMany({ where: { organizationId }, data: { billedStudents: { increment: e.extraStudents } } });
    }
    if (e.credits && e.branchId) {
      await tx.creditLedger.create({ data: { organizationId, branchId: e.branchId, delta: e.credits, reason: 'purchase' } });
    }
    if (e.addon && e.branchId && e.moduleKey) {
      await tx.branchModule.upsert({ where: { branchId_moduleKey: { branchId: e.branchId, moduleKey: e.moduleKey } }, create: { organizationId, branchId: e.branchId, moduleKey: e.moduleKey, enabled: true, source: 'addon' }, update: { enabled: true, source: 'addon' } });
      const sub = await tx.subscription.findUnique({ where: { organizationId } });
      if (sub) await tx.subscriptionItem.create({ data: { organizationId, subscriptionId: sub.id, branchId: e.branchId, kind: 'addon', key: e.addon, quantity: 1, unitPrice: 0n } });
    }
  }

  /** Development: the mock gateway's "pay" button for platform orders. */
  async simulate(orderId: string, outcome: 'success' | 'failure') {
    if ((this.env.NODE_ENV === 'production' && this.env.ALLOW_MOCK_PROVIDERS !== 'true') || this.providers.payments.key !== 'mock') throw new AppError('NOT_FOUND');
    return this.db.run({ kind: 'platform' }, async (tx) => {
      const pay = await tx.platformPayment.findUnique({ where: { gatewayOrderId: orderId } });
      if (!pay) throw new AppError('NOT_FOUND');
      const ev = outcome === 'success'
        ? { type: 'payment.captured' as const, orderId, paymentId: `pay_mock_${pay.id.slice(-12)}`, amountPaise: n(pay.amount), method: 'upi', raw: {} }
        : { type: 'payment.failed' as const, orderId, paymentId: `pay_mock_${pay.id.slice(-12)}`, reason: 'declined', raw: {} };
      return this.handleGatewayEvent(tx, ev);
    });
  }

  // ───────────── platform catalogue (FR-BIL-01) and revenue (FR-BIL-08) ─────────────

  async catalogue() {
    const tx = this.db.tx;
    const [plans, addons, coupons] = await Promise.all([tx.plan.findMany({ orderBy: [{ sortOrder: 'asc' }, { pricePerStudent: 'asc' }] }), tx.addon.findMany({ orderBy: { name: 'asc' } }), tx.coupon.findMany({ orderBy: { createdAt: 'desc' } })]);
    return {
      plans: plans.map((x) => ({ key: x.key, name: x.name, pricePerStudent: n(x.pricePerStudent), minStudents: x.minStudents, maxStudents: x.maxStudents, includedCredits: x.includedCredits, entitlements: x.entitlements, active: x.active })),
      addons: addons.map((a) => ({ key: a.key, name: a.name, kind: a.kind, moduleKey: a.moduleKey, pricing: a.pricing, price: n(a.price), setupFee: n(a.setupFee), credits: a.credits, active: a.active })),
      coupons: coupons.map((c) => ({ code: c.code, percentOff: c.percentOff, validUntil: c.validUntil ? isoDate(c.validUntil) : null, maxUses: c.maxUses, uses: c.uses, active: c.active, partnerId: c.partnerId })),
    };
  }

  async savePlan(key: string, input: z.infer<typeof zPlanEdit>) {
    const tx = this.db.tx;
    const before = await tx.plan.findUnique({ where: { key } });
    if (!before) throw notFound('plan');
    const after = await tx.plan.update({ where: { key }, data: { ...input, pricePerStudent: BigInt(input.pricePerStudent) } });
    await this.audit.record({ action: 'platform.plan.update', entityType: 'plan', entityId: null, before: { key, price: n(before.pricePerStudent) }, after: { key, price: n(after.pricePerStudent), active: after.active } });
    this.iam.invalidate();
    return { key };
  }

  async saveAddon(input: z.infer<typeof zAddonEdit>) {
    const tx = this.db.tx;
    const data = { name: input.name, kind: input.kind, moduleKey: input.moduleKey ?? null, pricing: input.pricing, price: BigInt(input.price), setupFee: BigInt(input.setupFee), credits: input.credits ?? null, active: input.active };
    await tx.addon.upsert({ where: { key: input.key }, create: { key: input.key, ...data }, update: data });
    await this.audit.record({ action: 'platform.addon.save', entityType: 'addon', entityId: null, after: { key: input.key, price: input.price, active: input.active } });
    return { key: input.key };
  }

  async saveCoupon(input: z.infer<typeof zCouponEdit>) {
    const tx = this.db.tx;
    if (input.partnerId && !(await tx.partner.findUnique({ where: { id: input.partnerId } }))) throw notFound('partner');
    const data = { percentOff: input.percentOff, validUntil: input.validUntil ? new Date(`${input.validUntil}T00:00:00Z`) : null, maxUses: input.maxUses ?? null, active: input.active, ...(input.partnerId !== undefined ? { partnerId: input.partnerId } : {}) };
    await tx.coupon.upsert({ where: { code: input.code }, create: { code: input.code, ...data }, update: data });
    await this.audit.record({ action: 'platform.coupon.save', entityType: 'coupon', entityId: null, after: { code: input.code, percentOff: input.percentOff } });
    return { code: input.code };
  }

  /** FR-BIL-08: live MRR/ARR and funnel numbers plus the daily snapshot history. */
  async revenue() {
    const tx = this.db.tx;
    const today = todayIn();
    const d30 = new Date(today.getTime() - 30 * DAY);
    const d90 = new Date(today.getTime() - 90 * DAY);
    const [subs, orgs, paid30, creditInvoices, schoolOnline, schoolAll, history] = await Promise.all([
      tx.subscription.findMany({ where: { periodEnd: { gte: today } }, include: { items: true } }),
      tx.organization.findMany({ where: { isDemo: false }, select: { id: true, planStatus: true, createdAt: true, trialEndsOn: true } }),
      tx.platformInvoice.findMany({ where: { status: 'paid', paidAt: { gte: d30 } }, select: { kind: true, total: true, subtotal: true, discount: true, organizationId: true } }),
      tx.platformInvoice.findMany({ where: { status: 'paid', kind: 'credits', paidAt: { gte: d30 } }, select: { effect: true } }),
      tx.payment.aggregate({ where: { mode: 'online', status: 'success', createdAt: { gte: d30 } }, _sum: { amount: true } }),
      tx.payment.aggregate({ where: { status: 'success', createdAt: { gte: d30 } }, _sum: { amount: true } }),
      tx.platformMetric.findMany({ where: { date: { gte: d90 } }, orderBy: { date: 'asc' } }),
    ]);
    const realOrgs = new Set(orgs.map((o) => o.id));
    const arr = subs.filter((s) => realOrgs.has(s.organizationId)).reduce((t, s) => t + Math.round(s.items.filter((i) => i.kind === 'plan').reduce((a, i) => a + i.quantity * n(i.unitPrice), 0) * (1 - s.discountPct / 100)), 0);
    const trials = orgs.filter((o) => o.planStatus === 'trial').length;
    const converted90 = orgs.filter((o) => o.planStatus === 'active' && o.createdAt >= d90).length;
    const expired90 = orgs.filter((o) => (o.planStatus === 'read_only' || o.planStatus === 'cancelled') && o.createdAt >= d90).length;
    return {
      arr, mrr: Math.round(arr / 12),
      active: orgs.filter((o) => o.planStatus === 'active').length, trials, pastDue: orgs.filter((o) => o.planStatus === 'past_due').length,
      churned: orgs.filter((o) => o.planStatus === 'cancelled').length,
      conversionPct: converted90 + expired90 ? Math.round((converted90 / (converted90 + expired90)) * 100) : null,
      new30: paid30.filter((i) => i.kind === 'subscription').length,
      expansion30: paid30.filter((i) => i.kind === 'addon' || i.kind === 'proration').reduce((t, i) => t + n(i.subtotal) - n(i.discount), 0),
      creditsSold30: creditInvoices.reduce((t, i) => t + n((i.effect as InvoiceEffect).credits), 0),
      onlineShare30: n(schoolAll._sum.amount) ? Math.round((n(schoolOnline._sum.amount) / n(schoolAll._sum.amount)) * 100) : null,
      paymentVolume30: n(schoolOnline._sum.amount),
      history: history.map((h) => ({ date: isoDate(h.date), key: h.key, value: h.value })),
    };
  }
}
