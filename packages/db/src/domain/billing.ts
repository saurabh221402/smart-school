import { financialYear, type Quote, resolveSetting } from '@smartschool/contracts';
import type { Tx } from '../context';
import { settingLayers } from './settings';

const NIL = '00000000-0000-0000-0000-000000000000';

/** What paying a platform invoice switches on (FR-BIL-02/05/06). */
export interface InvoiceEffect {
  plan?: string;
  students?: Record<string, number>;
  periodStart?: string;
  periodEnd?: string;
  discountPct?: number;
  coupon?: string | null;
  credits?: number;
  branchId?: string;
  addon?: string;
  moduleKey?: string | null;
  /** Mid-year proration: students added to the billed count. */
  extraStudents?: number;
}

export interface Seller { legalName: string; gstin: string; address: string; state: string; sac: string; email: string }

/** smartSchool's own billing details (platform setting). */
export async function sellerInfo(tx: Tx): Promise<Seller> {
  const layers = await settingLayers(tx, NIL, null);
  return resolveSetting('platform.billing.company', layers) as Seller;
}

/**
 * Gap-free invoice number per financial year (FR-BIL-04). A platform-wide counter row (no tenant
 * column, so RLS does not hide other schools' numbers) is incremented under its row lock, in the
 * caller's transaction: a rollback releases the number.
 */
export async function nextInvoiceNumber(tx: Tx, isoToday: string): Promise<string> {
  const fy = financialYear(isoToday);
  const rows = await tx.$queryRaw<Array<{ value: number }>>`
    INSERT INTO platform_counters (key, value) VALUES (${`platform_invoice:${fy}`}, 1)
    ON CONFLICT (key) DO UPDATE SET value = platform_counters.value + 1
    RETURNING value`;
  return `SS/${fy}/${String(rows[0]!.value).padStart(5, '0')}`;
}

export async function createPlatformInvoice(tx: Tx, args: { organizationId: string; kind: string; quote: Quote; effect: InvoiceEffect; periodStart?: Date | null; periodEnd?: Date | null; dueOn: Date; today: Date }) {
  const org = await tx.organization.findUniqueOrThrow({ where: { id: args.organizationId } });
  return tx.platformInvoice.create({
    data: {
      organizationId: org.id, number: await nextInvoiceNumber(tx, args.today.toISOString().slice(0, 10)), kind: args.kind,
      buyerName: org.legalName ?? org.name, buyerGstin: org.gstin, buyerState: org.state,
      lines: args.quote.lines as object[], subtotal: BigInt(args.quote.subtotal), discount: BigInt(args.quote.discount),
      cgst: BigInt(args.quote.cgst), sgst: BigInt(args.quote.sgst), igst: BigInt(args.quote.igst), total: BigInt(args.quote.total),
      periodStart: args.periodStart ?? null, periodEnd: args.periodEnd ?? null, dueOn: args.dueOn, effect: args.effect as object,
    },
  });
}
