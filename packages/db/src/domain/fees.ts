import { randomBytes } from 'node:crypto';
import { allocatePayment, financialYear } from '@smartschool/contracts';
import type { Tx } from '../context';
import { nextSequence } from '../sequence';
import { enqueueMessages, guardianRecipients } from './messaging';

const n = (v: bigint | number | null | undefined) => Number(v ?? 0);

/** Recomputes totals and status of invoices from their lines and live allocations. */
export async function recomputeInvoices(tx: Tx, invoiceIds: string[], today: Date): Promise<void> {
  for (const id of new Set(invoiceIds)) {
    const inv = await tx.invoice.findUniqueOrThrow({ where: { id }, include: { lines: true, allocations: { where: { reversedAt: null } } } });
    if (inv.status === 'cancelled' || inv.status === 'waived') continue;
    const subtotal = inv.lines.reduce((s, l) => s + n(l.amount), 0);
    const concession = inv.lines.reduce((s, l) => s + n(l.concession), 0);
    const fine = inv.fineWaived ? 0 : n(inv.fine);
    const total = Math.max(0, subtotal - concession + fine);
    const paid = inv.allocations.reduce((s, a) => s + n(a.amount), 0);
    const balance = total - paid;
    const status = balance <= 0 ? 'paid' : inv.dueOn < today ? 'overdue' : paid > 0 ? 'partially_paid' : 'due';
    await tx.invoice.update({
      where: { id },
      data: { subtotal: BigInt(subtotal), concession: BigInt(concession), total: BigInt(total), paid: BigInt(paid), balance: BigInt(balance), status },
    });
  }
}

export interface PaymentToRecord {
  paymentId: string;
  organizationId: string;
  branchId: string;
  studentId: string;
  amount: number;
  /** Invoices to pay, in the order to pay them (oldest first). */
  invoiceIds: string[];
  today: Date;
  webOrigin: string;
}

/**
 * Allocates a successful payment, issues the receipt (gap-free per branch per FY) and queues the
 * WhatsApp receipt to the primary guardian (FR-FEE-06/07/08). Idempotent per payment.
 */
export async function recordPayment(tx: Tx, p: PaymentToRecord): Promise<{ receiptNumber: string; verifyToken: string }> {
  const existing = await tx.receipt.findUnique({ where: { paymentId: p.paymentId } });
  if (existing) return { receiptNumber: existing.number, verifyToken: existing.verifyToken };
  const invoices = await tx.invoice.findMany({ where: { id: { in: p.invoiceIds }, studentId: p.studentId, status: { notIn: ['cancelled', 'waived', 'paid'] } } });
  const ordered = p.invoiceIds.map((id) => invoices.find((i) => i.id === id)).filter((i): i is NonNullable<typeof i> => !!i);
  const allocations = allocatePayment(p.amount, ordered.map((i) => ({ id: i.id, balance: n(i.balance) })));
  await tx.paymentAllocation.createMany({ data: allocations.map((a) => ({ organizationId: p.organizationId, paymentId: p.paymentId, invoiceId: a.invoiceId, amount: BigInt(a.amount) })) });
  await recomputeInvoices(tx, allocations.map((a) => a.invoiceId), p.today);

  const branch = await tx.branch.findUniqueOrThrow({ where: { id: p.branchId } });
  const fy = financialYear(p.today.toISOString().slice(0, 10));
  const seq = await nextSequence(tx, { organizationId: p.organizationId, branchId: p.branchId, key: 'receipt', period: fy });
  const number = `RCPT/${branch.code}/${fy}/${String(seq).padStart(5, '0')}`;
  const verifyToken = randomBytes(12).toString('base64url');
  await tx.receipt.create({ data: { organizationId: p.organizationId, branchId: p.branchId, paymentId: p.paymentId, number, verifyToken } });

  const student = await tx.student.findUniqueOrThrow({ where: { id: p.studentId }, select: { firstName: true } });
  const org = await tx.organization.findUniqueOrThrow({ where: { id: p.organizationId }, select: { name: true } });
  const primary = await tx.studentGuardian.findFirst({ where: { studentId: p.studentId, isPrimary: true }, select: { guardianId: true } });
  const recipients = ((await guardianRecipients(tx, [p.studentId])).get(p.studentId) ?? []).filter((r) => !primary || r.key === primary.guardianId);
  await enqueueMessages(tx, {
    organizationId: p.organizationId,
    branchId: p.branchId,
    templateKey: 'payment_receipt',
    params: { amount: (p.amount / 100).toLocaleString('en-IN'), student: student.firstName, school: org.name, receipt: number, link: `${p.webOrigin}/r/${verifyToken}` },
    recipients,
    idempotencyPrefix: `receipt:${p.paymentId}`,
  });
  await tx.outbox.create({ data: { organizationId: p.organizationId, branchId: p.branchId, eventType: 'payment.received', payload: { paymentId: p.paymentId, studentId: p.studentId, amount: p.amount } } });
  return { receiptNumber: number, verifyToken };
}

/** Reverses a payment's allocations (bounced cheque, cancelled receipt) and reopens the dues. */
export async function reversePayment(tx: Tx, paymentId: string, today: Date): Promise<string[]> {
  const allocations = await tx.paymentAllocation.findMany({ where: { paymentId, reversedAt: null } });
  await tx.paymentAllocation.updateMany({ where: { paymentId, reversedAt: null }, data: { reversedAt: new Date() } });
  const ids = allocations.map((a) => a.invoiceId);
  await recomputeInvoices(tx, ids, today);
  return ids;
}

export interface ReminderOptions {
  organizationId: string;
  branchId: string;
  today: Date;
  daysBefore: number;
  repeatEveryDays: number;
  webOrigin: string;
  quietHours?: { start: string; end: string };
  /** Manual bulk reminder from the dashboard: every overdue invoice, regardless of schedule. */
  manual?: 'overdue' | 'due_this_week';
}

/**
 * FR-FEE-09 reminders: N days before due, on the due date and every M days after, with a pay
 * link; never for paid invoices; at most one per invoice per day; quiet hours respected.
 */
export async function queueFeeReminders(tx: Tx, o: ReminderOptions): Promise<number> {
  const day = 864e5;
  const t = o.today.getTime();
  const invoices = await tx.invoice.findMany({
    where: {
      branchId: o.branchId,
      status: { in: ['due', 'partially_paid', 'overdue'] },
      balance: { gt: 0 },
      ...(o.manual === 'overdue' ? { dueOn: { lt: o.today } } : o.manual === 'due_this_week' ? { dueOn: { gte: o.today, lte: new Date(t + 7 * day) } } : { dueOn: { lte: new Date(t + o.daysBefore * day) } }),
    },
    select: { id: true, studentId: true, balance: true, dueOn: true, lastReminderAt: true, title: true },
  });
  const active = new Set((await tx.student.findMany({ where: { id: { in: [...new Set(invoices.map((i) => i.studentId))] }, status: 'active' }, select: { id: true } })).map((x) => x.id));
  const due = invoices.filter((i) => {
    if (!active.has(i.studentId)) return false;
    if (i.lastReminderAt && i.lastReminderAt.getTime() >= t) return false; // once a day
    if (o.manual) return true;
    const diff = Math.round((i.dueOn.getTime() - t) / day);
    return diff === o.daysBefore || diff === 0 || (diff < 0 && -diff % o.repeatEveryDays === 0);
  });
  if (due.length === 0) return 0;
  const org = await tx.organization.findUniqueOrThrow({ where: { id: o.organizationId }, select: { name: true } });
  const students = await tx.student.findMany({ where: { id: { in: [...new Set(due.map((i) => i.studentId))] } }, select: { id: true, firstName: true } });
  const nameOf = new Map(students.map((s) => [s.id, s.firstName]));
  const primaries = await tx.studentGuardian.findMany({ where: { studentId: { in: students.map((s) => s.id) }, isPrimary: true, receivesMessages: true }, include: { guardian: true } });
  const date = o.today.toISOString().slice(0, 10);
  let queued = 0;
  // One message per student per day, summing their due invoices.
  const byStudent = new Map<string, typeof due>();
  for (const i of due) byStudent.set(i.studentId, [...(byStudent.get(i.studentId) ?? []), i]);
  for (const [studentId, list] of byStudent) {
    const g = primaries.find((x) => x.studentId === studentId)?.guardian;
    if (!g?.mobile) continue;
    const amount = list.reduce((s, i) => s + Number(i.balance), 0);
    const earliest = list.reduce((a, b) => (a.dueOn < b.dueOn ? a : b));
    queued += await enqueueMessages(tx, {
      organizationId: o.organizationId,
      branchId: o.branchId,
      templateKey: 'fee_reminder',
      params: { amount: (amount / 100).toLocaleString('en-IN'), student: nameOf.get(studentId) ?? '', school: org.name, due: earliest.dueOn.toISOString().slice(0, 10).split('-').reverse().join('-'), link: `${o.webOrigin}/pay?student=${studentId}` },
      recipients: [{ key: g.id, userId: g.userId, mobile: g.mobile, language: g.preferredLanguage }],
      idempotencyPrefix: `fee_reminder:${studentId}:${date}`,
      ...(o.quietHours ? { quietHours: o.quietHours } : {}),
    });
  }
  await tx.invoice.updateMany({ where: { id: { in: due.map((i) => i.id) } }, data: { lastReminderAt: new Date() } });
  return queued;
}

/**
 * One-off charge (library fine, lost book, admission registration) as an ordinary invoice, so it is
 * collected, receipted and reminded like any fee. Numbered from the branch's invoice sequence for the
 * current academic year; the head must belong to the branch.
 */
export async function createChargeInvoice(
  tx: Tx,
  c: { organizationId: string; branchId: string; studentId: string; headId: string; title: string; lineName: string; amount: number; dueOn: Date; today: Date },
): Promise<{ id: string; number: string }> {
  if (!Number.isInteger(c.amount) || c.amount <= 0) throw new Error('charge amount must be positive paise');
  const [branch, year, head] = await Promise.all([
    tx.branch.findUniqueOrThrow({ where: { id: c.branchId } }),
    tx.academicYear.findFirstOrThrow({ where: { branchId: c.branchId, isCurrent: true } }),
    tx.feeHead.findFirstOrThrow({ where: { id: c.headId, branchId: c.branchId } }),
  ]);
  const seq = await nextSequence(tx, { organizationId: c.organizationId, branchId: c.branchId, key: 'invoice', period: year.name });
  const inv = await tx.invoice.create({
    data: {
      organizationId: c.organizationId, branchId: c.branchId, academicYearId: year.id, studentId: c.studentId,
      number: `INV/${branch.code}/${year.name}/${String(seq).padStart(6, '0')}`, title: c.title, dueOn: c.dueOn,
      subtotal: BigInt(c.amount), total: BigInt(c.amount), balance: BigInt(c.amount), status: c.dueOn < c.today ? 'overdue' : 'due',
      lines: { create: [{ organizationId: c.organizationId, headId: head.id, name: c.lineName, amount: BigInt(c.amount), gstRateBp: head.gstRateBp }] },
    },
  });
  return { id: inv.id, number: inv.number };
}
