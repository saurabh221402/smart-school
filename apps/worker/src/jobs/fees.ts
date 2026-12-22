import { computeFine, type FineRuleInput, resolveSetting, todayIn } from '@smartschool/contracts';
import { openAction, type PrismaClient, queueFeeReminders, recomputeInvoices, settingLayers, withContext } from '@smartschool/db';
import type { PaymentGateway } from '@smartschool/providers';

const n = (v: bigint | number | null | undefined) => Number(v ?? 0);

async function branches(prisma: PrismaClient) {
  return withContext(prisma, { kind: 'platform' }, (tx) =>
    tx.branch.findMany({ where: { archivedAt: null, organization: { archivedAt: null } }, select: { id: true, organizationId: true, timezone: true } }),
  );
}

/** FR-FEE-05: recompute late fines on overdue invoices once a day (waived fines stay waived). */
export async function applyFines(prisma: PrismaClient, now = new Date()): Promise<number> {
  let updated = 0;
  for (const b of await branches(prisma)) {
    updated += await withContext(prisma, { kind: 'tenant', organizationId: b.organizationId, branchId: b.id }, async (tx) => {
      const rule = await tx.fineRule.findFirst({ where: { branchId: b.id, active: true } });
      if (!rule) return 0;
      const today = todayIn(b.timezone, now);
      const asOf = today.toISOString().slice(0, 10);
      const input: FineRuleInput = { type: rule.type as FineRuleInput['type'], amount: n(rule.amount), graceDays: rule.graceDays, cap: rule.cap === null ? null : n(rule.cap), slabs: (rule.slabs as FineRuleInput['slabs']) ?? [] };
      const overdue = await tx.invoice.findMany({ where: { branchId: b.id, fineWaived: false, balance: { gt: 0 }, dueOn: { lt: today }, status: { in: ['due', 'partially_paid', 'overdue'] } }, select: { id: true, dueOn: true, fine: true } });
      const changed: string[] = [];
      for (const inv of overdue) {
        const fine = computeFine(input, inv.dueOn.toISOString().slice(0, 10), asOf);
        if (fine !== n(inv.fine)) {
          await tx.invoice.update({ where: { id: inv.id }, data: { fine: BigInt(fine) } });
          changed.push(inv.id);
        }
      }
      // Status moves from due to overdue even without a fine rule change.
      await recomputeInvoices(tx, [...changed, ...overdue.map((i) => i.id)], today);
      return changed.length;
    });
  }
  return updated;
}

/** FR-FEE-09 daily reminders per branch settings. */
export async function sendFeeReminders(prisma: PrismaClient, webOrigin: string, now = new Date()): Promise<number> {
  let queued = 0;
  for (const b of await branches(prisma)) {
    queued += await withContext(prisma, { kind: 'tenant', organizationId: b.organizationId, branchId: b.id }, async (tx) => {
      const layers = await settingLayers(tx, b.organizationId, b.id);
      return queueFeeReminders(tx, {
        organizationId: b.organizationId, branchId: b.id, today: todayIn(b.timezone, now), webOrigin,
        daysBefore: resolveSetting('fees.reminder.daysBefore', layers), repeatEveryDays: resolveSetting('fees.reminder.repeatEveryDays', layers), quietHours: resolveSetting('communication.quietHours', layers),
      });
    });
  }
  return queued;
}

/**
 * FR-FEE-07 daily reconciliation: match gateway settlements to payments, flag settlements with no
 * successful payment and successful payments not settled within 3 days.
 */
export async function reconcileSettlements(prisma: PrismaClient, gateway: PaymentGateway, now = new Date()): Promise<{ matched: number; mismatches: number }> {
  const from = new Date(now.getTime() - 4 * 864e5);
  const settlements = await gateway.listSettlements(from, now);
  let matched = 0;
  let mismatches = 0;
  await withContext(prisma, { kind: 'platform' }, async (tx) => {
    for (const s of settlements) {
      const pay = await tx.payment.findUnique({ where: { gatewayPaymentId: s.paymentId } });
      if (pay && pay.status === 'success' && n(pay.amount) === s.amountPaise) {
        if (!pay.settledAt) await tx.payment.update({ where: { id: pay.id }, data: { settledAt: s.settledAt, settlementFee: BigInt(s.feePaise) } });
        matched++;
      } else if (pay) {
        mismatches++;
        await openAction(tx, { organizationId: pay.organizationId, branchId: pay.branchId, type: 'reconciliation_mismatch', entityType: 'payment', entityId: pay.id, dedupeKey: `recon:${s.settlementId}`, assigneeRole: 'accountant', payload: { settlement: s.settlementId, amount: s.amountPaise } });
      }
    }
    const unsettled = await tx.payment.findMany({ where: { mode: 'online', status: 'success', settledAt: null, updatedAt: { lt: new Date(now.getTime() - 3 * 864e5) } }, take: 500 });
    for (const pay of unsettled) {
      mismatches++;
      await openAction(tx, { organizationId: pay.organizationId, branchId: pay.branchId, type: 'reconciliation_mismatch', entityType: 'payment', entityId: pay.id, dedupeKey: `recon_unsettled:${pay.id}`, assigneeRole: 'accountant', payload: { amount: n(pay.amount), reason: 'not_settled' } });
    }
  });
  return { matched, mismatches };
}
