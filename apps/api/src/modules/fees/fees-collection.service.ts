import { Inject, Injectable, Logger } from '@nestjs/common';
import { amountInWords, type CollectInput, isoDate, parseIsoDate, resolveSetting, todayIn } from '@smartschool/contracts';
import { recomputeInvoices, recordPayment, reversePayment, settingLayers, type Tx } from '@smartschool/db';
import type { GatewayEvent, Providers } from '@smartschool/providers';
import { AuditService } from '../../common/audit/audit.service';
import { requireBranch } from '../../common/auth/principal.decorator';
import { ScopeService } from '../../common/auth/scope.service';
import type { Principal } from '../../common/context/request-context';
import { Db } from '../../common/db/db.service';
import { AppError, notFound } from '../../common/errors/app-error';
import { ENV, type Env } from '../../config/env';
import { PROVIDERS } from '../providers/providers.module';
import { AdmissionsService } from '../admissions/admissions.service';
import { BillingService } from '../billing/billing.service';

const n = (v: bigint | number | null | undefined) => Number(v ?? 0);
const OPEN = ['due', 'partially_paid', 'overdue'] as const;

/** Counter and online collection, receipts, cheques and day close (FR-FEE-06..11). */
@Injectable()
export class FeesCollectionService {
  private readonly logger = new Logger(FeesCollectionService.name);

  constructor(
    private readonly db: Db,
    private readonly scope: ScopeService,
    private readonly audit: AuditService,
    @Inject(PROVIDERS) private readonly providers: Providers,
    @Inject(ENV) private readonly env: Env,
    private readonly billing: BillingService,
    private readonly admissions: AdmissionsService,
  ) {}

  /** Everything a counter or a parent needs about one student's fees (FR-FEE-06, FR-DSH-06 fee part). */
  async studentFees(p: Principal, studentId: string) {
    const tx = this.db.tx;
    await this.scope.assertStudent(tx, p, studentId, 'fees.view');
    const student = await tx.student.findUniqueOrThrow({
      where: { id: studentId },
      include: { enrolments: { where: { status: 'active' }, include: { section: { include: { class: true } } } }, guardians: { where: { isPrimary: true }, include: { guardian: true } } },
    });
    const invoices = await tx.invoice.findMany({ where: { studentId, status: { not: 'cancelled' } }, include: { lines: true }, orderBy: [{ dueOn: 'asc' }, { number: 'asc' }] });
    const payments = await tx.payment.findMany({ where: { studentId, status: { in: ['success', 'bounced', 'cancelled'] } }, include: { receipt: true }, orderBy: { createdAt: 'desc' }, take: 50 });
    const open = invoices.filter((i) => (OPEN as readonly string[]).includes(i.status));
    const today = todayIn();
    return {
      student: {
        id: student.id,
        name: [student.firstName, student.lastName].filter(Boolean).join(' '),
        admissionNo: student.admissionNo,
        section: student.enrolments[0] ? `${student.enrolments[0].section.class.name}-${student.enrolments[0].section.name}` : null,
        guardian: student.guardians[0] ? { name: student.guardians[0].guardian.name, mobile: student.guardians[0].guardian.mobile } : null,
        status: student.status,
      },
      totals: {
        due: open.reduce((s, i) => s + n(i.balance), 0),
        overdue: open.filter((i) => i.dueOn < today).reduce((s, i) => s + n(i.balance), 0),
        paid: invoices.reduce((s, i) => s + n(i.paid), 0),
        concession: invoices.reduce((s, i) => s + n(i.concession), 0),
      },
      invoices: invoices.map((i) => ({
        id: i.id, number: i.number, title: i.title, dueOn: isoDate(i.dueOn), status: i.status,
        subtotal: n(i.subtotal), concession: n(i.concession), fine: i.fineWaived ? 0 : n(i.fine), fineWaived: i.fineWaived, total: n(i.total), paid: n(i.paid), balance: n(i.balance),
        lines: i.lines.map((l) => ({ name: l.name, amount: n(l.amount), concession: n(l.concession) })),
      })),
      payments: payments.map((pay) => ({
        id: pay.id, amount: n(pay.amount), mode: pay.mode, status: pay.status, receivedOn: pay.receivedOn ? isoDate(pay.receivedOn) : null, chequeStatus: pay.chequeStatus,
        receipt: pay.receipt ? { id: pay.receipt.id, number: pay.receipt.number, verifyToken: pay.receipt.verifyToken, cancelled: !!pay.receipt.cancelledAt } : null,
      })),
    };
  }

  private async assertDayOpen(tx: Tx, branchId: string, date: Date) {
    if (await tx.dayClose.findUnique({ where: { branchId_date: { branchId, date } } })) throw new AppError('DAY_CLOSED');
  }

  /** FR-FEE-06 counter collection. Idempotent per Idempotency-Key. */
  async collect(p: Principal, input: CollectInput, idempotencyKey: string) {
    const tx = this.db.tx;
    const branchId = requireBranch(p);
    const replay = await tx.payment.findFirst({ where: { idempotencyKey }, include: { receipt: true } });
    if (replay) {
      if (replay.studentId !== input.studentId || n(replay.amount) !== input.amount) throw new AppError('IDEMPOTENCY_KEY_REUSED');
      return { paymentId: replay.id, receiptId: replay.receipt?.id ?? null, receiptNumber: replay.receipt?.number ?? null, verifyToken: replay.receipt?.verifyToken ?? null, replayed: true };
    }
    const student = await tx.student.findFirst({ where: { id: input.studentId, branchId } });
    if (!student) throw notFound('student');
    const branch = await tx.branch.findUniqueOrThrow({ where: { id: branchId } });
    const today = todayIn(branch.timezone);
    await this.assertDayOpen(tx, branchId, today);
    if (input.mode === 'cheque' && !input.cheque) throw new AppError('VALIDATION_FAILED', { fields: [{ path: 'cheque', message: 'required' }] });

    const open = await tx.invoice.findMany({
      where: { studentId: student.id, status: { in: [...OPEN] }, ...(input.invoiceIds.length ? { id: { in: input.invoiceIds } } : {}) },
      orderBy: [{ dueOn: 'asc' }, { number: 'asc' }],
    });
    const due = open.reduce((s, i) => s + n(i.balance), 0);
    if (input.amount > due) throw new AppError('AMOUNT_EXCEEDS_DUE', { due });

    const payment = await tx.payment.create({
      data: {
        organizationId: p.organizationId, branchId, studentId: student.id, amount: BigInt(input.amount), mode: input.mode, status: 'success', idempotencyKey,
        receivedBy: p.membershipId, receivedOn: today, reference: input.reference ?? null, note: input.note ?? null,
        ...(input.cheque ? { chequeNo: input.cheque.number, chequeBank: input.cheque.bank, chequeDate: parseIsoDate(input.cheque.date), chequeStatus: 'received' } : {}),
      },
    });
    const receipt = await recordPayment(tx, { paymentId: payment.id, organizationId: p.organizationId, branchId, studentId: student.id, amount: input.amount, invoiceIds: open.map((i) => i.id), today, webOrigin: this.env.WEB_ORIGIN });
    await this.audit.record({ action: 'fee.collect', entityType: 'payment', entityId: payment.id, after: { studentId: student.id, amount: input.amount, mode: input.mode, receipt: receipt.receiptNumber } });
    const r = await tx.receipt.findUniqueOrThrow({ where: { paymentId: payment.id } });
    return { paymentId: payment.id, receiptId: r.id, receiptNumber: receipt.receiptNumber, verifyToken: receipt.verifyToken, replayed: false };
  }

  /** Cheque lifecycle; a bounce reopens dues and adds the configured charge (FR-FEE-06). */
  async updateCheque(p: Principal, paymentId: string, status: 'deposited' | 'cleared' | 'bounced', note?: string) {
    const tx = this.db.tx;
    const pay = await tx.payment.findFirst({ where: { id: paymentId, branchId: requireBranch(p), mode: 'cheque' } });
    if (!pay) throw notFound('payment');
    if (pay.status !== 'success' || pay.chequeStatus === 'bounced' || pay.chequeStatus === 'cleared') throw new AppError('CONFLICT', { reason: 'cheque_final' });
    const today = todayIn();
    if (status !== 'bounced') {
      await tx.payment.update({ where: { id: paymentId }, data: { chequeStatus: status } });
    } else {
      const reopened = await reversePayment(tx, paymentId, today);
      await tx.payment.update({ where: { id: paymentId }, data: { chequeStatus: 'bounced', status: 'bounced', note: note ?? pay.note } });
      await tx.receipt.updateMany({ where: { paymentId }, data: { cancelledAt: new Date(), cancelReason: 'cheque_bounced' } });
      const layers = await settingLayers(tx, p.organizationId, pay.branchId);
      const charge = resolveSetting('fees.chequeBounceChargePaise', layers);
      const target = await tx.invoice.findFirst({ where: { id: { in: reopened } }, orderBy: { dueOn: 'asc' } });
      if (charge > 0 && target) {
        const head = await tx.feeHead.findFirst({ where: { branchId: pay.branchId, kind: 'fine' } });
        await tx.invoiceLine.create({ data: { organizationId: pay.organizationId, invoiceId: target.id, headId: head?.id ?? null, name: `Cheque bounce charge (${pay.chequeNo ?? ''})`, amount: BigInt(charge) } });
        await recomputeInvoices(tx, [target.id], today);
      }
    }
    await this.audit.record({ action: `cheque.${status}`, entityType: 'payment', entityId: paymentId, before: { chequeStatus: pay.chequeStatus }, after: { chequeStatus: status, note } });
    return { id: paymentId, chequeStatus: status };
  }

  /** Cancel a receipt (wrong entry). After day close only roles with fees.refund may do it (FR-FEE-11). */
  async cancelReceipt(p: Principal, receiptId: string, reason: string) {
    const tx = this.db.tx;
    const r = await tx.receipt.findFirst({ where: { id: receiptId, branchId: requireBranch(p) }, include: { payment: true } });
    if (!r) throw notFound('receipt');
    if (r.cancelledAt) throw new AppError('CONFLICT', { reason: 'already_cancelled' });
    if (r.payment.mode === 'online') throw new AppError('CONFLICT', { reason: 'refund_online_payments' });
    const closed = r.payment.receivedOn ? await tx.dayClose.findUnique({ where: { branchId_date: { branchId: r.branchId, date: r.payment.receivedOn } } }) : null;
    if (closed && !p.permissions.has('fees.refund')) throw new AppError('DAY_CLOSED');
    await reversePayment(tx, r.paymentId, todayIn());
    await tx.payment.update({ where: { id: r.paymentId }, data: { status: 'cancelled' } });
    await tx.receipt.update({ where: { id: receiptId }, data: { cancelledAt: new Date(), cancelReason: reason } });
    await this.audit.record({ action: 'receipt.cancel', entityType: 'receipt', entityId: receiptId, before: { number: r.number, amount: n(r.payment.amount) }, after: { reason, afterDayClose: !!closed } });
    return { id: receiptId, cancelled: true };
  }

  async waiveFine(p: Principal, invoiceId: string, reason: string) {
    const tx = this.db.tx;
    const inv = await tx.invoice.findFirst({ where: { id: invoiceId, branchId: requireBranch(p) } });
    if (!inv) throw notFound('invoice');
    await tx.invoice.update({ where: { id: invoiceId }, data: { fineWaived: true } });
    await recomputeInvoices(tx, [invoiceId], todayIn());
    await this.audit.record({ action: 'fine.waive', entityType: 'invoice', entityId: invoiceId, before: { fine: n(inv.fine) }, after: { reason } });
    return { id: invoiceId };
  }

  // ───────────── online payment (FR-FEE-07) ─────────────

  /** Parent starts a payment; the amount is computed on the server (PRD 10.3 #8). */
  async startOnline(p: Principal, studentId: string, invoiceIds: string[], idempotencyKey: string) {
    const tx = this.db.tx;
    await this.scope.assertStudent(tx, p, studentId, 'fees.pay_online');
    const existing = await tx.payment.findFirst({ where: { idempotencyKey } });
    if (existing?.gatewayOrderId) return { paymentId: existing.id, amount: n(existing.amount), checkoutUrl: this.providers.payments.checkoutUrl(existing.gatewayOrderId, n(existing.amount)) };
    const invoices = await tx.invoice.findMany({ where: { id: { in: invoiceIds }, studentId, status: { in: [...OPEN] } }, orderBy: [{ dueOn: 'asc' }, { number: 'asc' }] });
    if (invoices.length === 0) throw new AppError('FEE_ALREADY_PAID');
    const amount = invoices.reduce((s, i) => s + n(i.balance), 0);
    const student = await tx.student.findUniqueOrThrow({ where: { id: studentId } });
    const payment = await tx.payment.create({
      data: { organizationId: student.organizationId, branchId: student.branchId, studentId, amount: BigInt(amount), mode: 'online', status: 'pending', idempotencyKey, gateway: this.providers.payments.key, payerUserId: p.userId, intendedInvoiceIds: invoices.map((i) => i.id) },
    });
    const branch = await tx.branch.findUniqueOrThrow({ where: { id: student.branchId }, select: { paymentAccountId: true } });
    const order = await this.providers.payments.createOrder({ amountPaise: amount, currency: 'INR', receipt: payment.id, notes: { paymentId: payment.id, organizationId: student.organizationId, branchId: student.branchId }, linkedAccountId: branch.paymentAccountId ?? undefined });
    await tx.payment.update({ where: { id: payment.id }, data: { gatewayOrderId: order.orderId } });
    await this.audit.record({ action: 'fee.online_start', entityType: 'payment', entityId: payment.id, after: { amount, invoices: invoices.length } });
    return { paymentId: payment.id, amount, checkoutUrl: order.checkoutUrl };
  }

  async paymentStatus(p: Principal, paymentId: string) {
    const pay = await this.db.tx.payment.findFirst({ where: { id: paymentId }, include: { receipt: true } });
    if (!pay || (pay.payerUserId !== p.userId && !p.permissions.has('fees.collect'))) throw notFound('payment');
    return { id: pay.id, status: pay.status, amount: n(pay.amount), receipt: pay.receipt ? { number: pay.receipt.number, verifyToken: pay.receipt.verifyToken } : null };
  }

  /**
   * Verified webhook (FR-FEE-07): store the raw event, then mark paid. Never trusts the browser
   * redirect. Safe to receive the same event many times.
   */
  async handleWebhook(provider: string, rawBody: Buffer, headers: Record<string, string | string[] | undefined>) {
    let event: GatewayEvent;
    try {
      event = this.providers.payments.verifyWebhook(rawBody, headers);
    } catch {
      throw new AppError('FORBIDDEN', { reason: 'bad_signature' });
    }
    const eventKey = `${event.type}:${'paymentId' in event ? event.paymentId : ''}:${'orderId' in event ? event.orderId : ''}`;
    return this.db.run({ kind: 'platform' }, async (tx) => {
      const stored = await tx.webhookEvent.createMany({ data: [{ provider, eventKey, payload: JSON.parse(rawBody.toString('utf8')) as object }], skipDuplicates: true });
      if (stored.count === 0) return { duplicate: true };
      if (event.type === 'payment.captured' || event.type === 'payment.failed') {
        const pay = await tx.payment.findUnique({ where: { gatewayOrderId: event.orderId } });
        if (!pay) {
          // Not a school fee: maybe a smartSchool subscription/credits order (FR-BIL-05).
          if (!(await this.billing.handleGatewayEvent(tx, event)) && !(await this.admissions.handleGatewayEvent(tx, event))) {
            this.logger.warn({ orderId: event.orderId }, 'webhook for unknown order');
            return { ignored: true };
          }
          await tx.webhookEvent.updateMany({ where: { provider, eventKey }, data: { processedAt: new Date() } });
          return { processed: true };
        }
        // A failed attempt can be followed by a successful retry on the same order (gateway checkout
        // retries), so only success is final; never let a capture be dropped.
        if ((pay.status !== 'pending' && pay.status !== 'failed') || pay.note === 'amount_mismatch') return { alreadyFinal: true };
        if (event.type === 'payment.failed') {
          if (pay.status !== 'pending') return { alreadyFinal: true };
          await tx.payment.update({ where: { id: pay.id }, data: { status: 'failed', note: event.reason, gatewayPaymentId: event.paymentId } });
        } else if (event.amountPaise !== n(pay.amount)) {
          await tx.payment.update({ where: { id: pay.id }, data: { status: 'failed', note: 'amount_mismatch', gatewayPaymentId: event.paymentId } });
          this.logger.error({ paymentId: pay.id }, 'gateway amount mismatch');
        } else {
          const branch = await tx.branch.findUniqueOrThrow({ where: { id: pay.branchId } });
          const today = todayIn(branch.timezone);
          await tx.payment.update({ where: { id: pay.id }, data: { status: 'success', gatewayPaymentId: event.paymentId, receivedOn: today, reference: event.method } });
          // Invoices may have changed since checkout: pay what is still open, oldest first; any excess stays as advance.
          const open = await tx.invoice.findMany({ where: { id: { in: pay.intendedInvoiceIds }, status: { in: [...OPEN] } }, orderBy: [{ dueOn: 'asc' }] });
          const due = open.reduce((s, i) => s + n(i.balance), 0);
          const allocate = Math.min(due, n(pay.amount));
          if (allocate > 0) {
            await recordPayment(tx, { paymentId: pay.id, organizationId: pay.organizationId, branchId: pay.branchId, studentId: pay.studentId, amount: allocate, invoiceIds: open.map((i) => i.id), today, webOrigin: this.env.WEB_ORIGIN });
          }
          await this.audit.record({ action: 'fee.online_success', entityType: 'payment', entityId: pay.id, organizationId: pay.organizationId, branchId: pay.branchId, after: { amount: n(pay.amount), allocated: allocate } }, tx);
        }
      }
      await tx.webhookEvent.updateMany({ where: { provider, eventKey }, data: { processedAt: new Date() } });
      return { processed: true };
    });
  }

  /** Development only: what the mock gateway's checkout page does after "Pay". */
  async simulateMockPayment(orderId: string, outcome: 'success' | 'failure') {
    if ((this.env.NODE_ENV === 'production' && this.env.ALLOW_MOCK_PROVIDERS !== 'true') || this.providers.payments.key !== 'mock') throw new AppError('NOT_FOUND');
    const pay = await this.db.run({ kind: 'platform' }, (tx) => tx.payment.findUnique({ where: { gatewayOrderId: orderId } }));
    if (!pay) {
      const app = await this.admissions.hasOrder(orderId);
      if (!app) return this.billing.simulate(orderId, outcome);
      const gw = this.providers.payments as unknown as { sign: (b: string) => string };
      const ev = JSON.stringify(outcome === 'success' ? { type: 'payment.captured', orderId, paymentId: `pay_mock_${app.id.slice(-12)}`, amountPaise: n(app.fee), method: 'upi' } : { type: 'payment.failed', orderId, paymentId: `pay_mock_${app.id.slice(-12)}`, reason: 'declined' });
      return this.handleWebhook('mock', Buffer.from(ev), { 'x-mock-signature': gw.sign(ev) });
    }
    const gateway = this.providers.payments as unknown as { sign: (b: string) => string };
    const body = JSON.stringify(
      outcome === 'success'
        ? { type: 'payment.captured', orderId, paymentId: `pay_mock_${pay.id.slice(-12)}`, amountPaise: n(pay.amount), method: 'upi' }
        : { type: 'payment.failed', orderId, paymentId: `pay_mock_${pay.id.slice(-12)}`, reason: 'declined' },
    );
    return this.handleWebhook('mock', Buffer.from(body), { 'x-mock-signature': gateway.sign(body) });
  }

  // ───────────── day close (FR-FEE-11) ─────────────

  async dayTotals(p: Principal, dateStr?: string) {
    const tx = this.db.tx;
    const branchId = requireBranch(p);
    const date = dateStr ? parseIsoDate(dateStr) : todayIn();
    const rows = await tx.payment.groupBy({ by: ['mode'], where: { branchId, receivedOn: date, status: { in: ['success', 'bounced'] } }, _sum: { amount: true }, _count: true });
    const close = await tx.dayClose.findUnique({ where: { branchId_date: { branchId, date } } });
    const byMode = Object.fromEntries(rows.map((r) => [r.mode, { amount: n(r._sum.amount), count: r._count }]));
    return {
      date: isoDate(date),
      byMode,
      total: rows.reduce((s, r) => s + n(r._sum.amount), 0),
      cashExpected: byMode.cash?.amount ?? 0,
      closed: close ? { cashCounted: n(close.cashCounted), difference: n(close.difference), note: close.note, at: close.createdAt } : null,
    };
  }

  async closeDay(p: Principal, input: { date: string; cashCounted: number; note?: string }) {
    const tx = this.db.tx;
    const branchId = requireBranch(p);
    const date = parseIsoDate(input.date);
    if (date > todayIn()) throw new AppError('VALIDATION_FAILED', { reason: 'future_date' });
    const totals = await this.dayTotals(p, input.date);
    if (totals.closed) throw new AppError('DAY_CLOSED');
    const difference = input.cashCounted - totals.cashExpected;
    const close = await tx.dayClose.create({
      data: { organizationId: p.organizationId, branchId, date, totals: totals.byMode, cashExpected: BigInt(totals.cashExpected), cashCounted: BigInt(input.cashCounted), difference: BigInt(difference), note: input.note ?? null, closedBy: p.membershipId },
    });
    await this.audit.record({ action: 'day.close', entityType: 'day_close', entityId: close.id, after: { date: input.date, cashExpected: totals.cashExpected, cashCounted: input.cashCounted, difference } });
    return { ...totals, closed: { cashCounted: input.cashCounted, difference, note: input.note ?? null, at: close.createdAt } };
  }

  // ───────────── receipts (FR-FEE-08) ─────────────

  private async receiptView(tx: Tx, where: { id?: string; verifyToken?: string }) {
    const r = await tx.receipt.findFirst({ where, include: { payment: { include: { allocations: { include: { invoice: { include: { lines: true } } } } } } } });
    if (!r) return null;
    const [student, branch, org] = await Promise.all([
      tx.student.findUniqueOrThrow({ where: { id: r.payment.studentId }, include: { enrolments: { where: { status: { in: ['active', 'left'] } }, include: { section: { include: { class: true } } }, orderBy: { createdAt: 'desc' }, take: 1 } } }),
      tx.branch.findUniqueOrThrow({ where: { id: r.branchId } }),
      tx.organization.findUniqueOrThrow({ where: { id: r.organizationId } }),
    ]);
    const amount = n(r.payment.amount);
    return {
      id: r.id,
      number: r.number,
      verifyToken: r.verifyToken,
      issuedAt: r.issuedAt,
      cancelled: !!r.cancelledAt,
      cancelReason: r.cancelReason,
      school: { name: org.name, branch: branch.name, address: branch.address, phone: branch.phone, gstin: org.gstin },
      student: { name: [student.firstName, student.lastName].filter(Boolean).join(' '), admissionNo: student.admissionNo, section: student.enrolments[0] ? `${student.enrolments[0].section.class.name}-${student.enrolments[0].section.name}` : null },
      payment: { amount, amountInWords: amountInWords(amount), mode: r.payment.mode, reference: r.payment.reference, chequeNo: r.payment.chequeNo, chequeBank: r.payment.chequeBank, receivedOn: r.payment.receivedOn ? isoDate(r.payment.receivedOn) : null },
      items: r.payment.allocations.filter((a) => !a.reversedAt).map((a) => ({ invoice: a.invoice.number, title: a.invoice.title, amount: n(a.amount) })),
    };
  }

  async receipt(p: Principal, id: string) {
    const view = await this.receiptView(this.db.tx, { id });
    if (!view) throw notFound('receipt');
    const pay = await this.db.tx.receipt.findUniqueOrThrow({ where: { id }, include: { payment: { select: { studentId: true } } } });
    await this.scope.assertStudent(this.db.tx, p, pay.payment.studentId, 'fees.view');
    return view;
  }

  /** Public verification page behind the QR code: authenticity, not personal detail. */
  async verifyReceipt(token: string) {
    const view = await this.db.run({ kind: 'platform' }, (tx) => this.receiptView(tx, { verifyToken: token }));
    if (!view) throw new AppError('NOT_FOUND');
    const [first, ...rest] = view.student.name.split(' ');
    return { ...view, student: { ...view.student, name: [first, ...rest.map((x) => `${x.slice(0, 1)}.`)].join(' '), admissionNo: undefined } };
  }

  async listPayments(p: Principal, q: { date?: string; mode?: string; chequeStatus?: string }) {
    const tx = this.db.tx;
    const rows = await tx.payment.findMany({
      where: {
        branchId: requireBranch(p),
        status: { not: 'pending' },
        ...(q.date ? { receivedOn: parseIsoDate(q.date) } : {}),
        ...(q.mode ? { mode: q.mode as 'cash' } : {}),
        ...(q.chequeStatus ? { mode: 'cheque' as const, chequeStatus: q.chequeStatus } : {}),
      },
      include: { receipt: true },
      orderBy: { createdAt: 'desc' },
      take: 200,
    });
    const students = await tx.student.findMany({ where: { id: { in: rows.map((r) => r.studentId) } }, select: { id: true, firstName: true, lastName: true, admissionNo: true } });
    const by = new Map(students.map((s) => [s.id, s]));
    return rows.map((r) => ({
      id: r.id, amount: n(r.amount), mode: r.mode, status: r.status, chequeStatus: r.chequeStatus, chequeNo: r.chequeNo, receivedOn: r.receivedOn ? isoDate(r.receivedOn) : null, createdAt: r.createdAt,
      student: { id: r.studentId, name: [by.get(r.studentId)?.firstName, by.get(r.studentId)?.lastName].filter(Boolean).join(' '), admissionNo: by.get(r.studentId)?.admissionNo },
      receipt: r.receipt ? { id: r.receipt.id, number: r.receipt.number, cancelled: !!r.receipt.cancelledAt } : null,
    }));
  }
}
