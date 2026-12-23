import { z } from 'zod';
import { zId } from './common';

/**
 * Our own billing (FR-BIL-01..08). Pure rules shared by API, worker and web. Money is paise.
 * Prices and plans are data (plans/addons/coupons tables); only the arithmetic lives here.
 */

export const GST_RATE_BP = 1800; // 18% in basis points
export const TRIAL_DAYS = 30;
export const READ_ONLY_DAYS = 15;
export const RETENTION_DAYS = 90;
export const RENEWAL_GRACE_DAYS = 15;
export const TRIAL_REMINDER_DAYS = [20, 27, 30] as const;
/** Mid-year additions are billed when active students exceed the billed count by this share (FR-BIL-02). */
export const PRORATION_THRESHOLD_PCT = 5;

export interface PlanPrice { key: string; name: string; pricePerStudent: number; minStudents: number; maxStudents: number | null }
export interface AddonPrice { key: string; name: string; pricing: 'per_student' | 'per_branch' | 'flat'; price: number; setupFee: number }
export interface QuoteLine { description: string; quantity: number; unitPrice: number; amount: number; branchId?: string }
export interface Quote { lines: QuoteLine[]; subtotal: number; discount: number; taxable: number; cgst: number; sgst: number; igst: number; total: number }

/** GST split: same state → CGST + SGST (9% + 9%), otherwise IGST 18% (FR-BIL-04). */
export function gst(taxable: number, sellerState: string | null, buyerState: string | null) {
  const tax = Math.round((taxable * GST_RATE_BP) / 10_000);
  const intra = !!sellerState && !!buyerState && sellerState.trim().toLowerCase() === buyerState.trim().toLowerCase();
  if (intra) {
    const half = Math.floor(tax / 2);
    return { cgst: half, sgst: tax - half, igst: 0 };
  }
  return { cgst: 0, sgst: 0, igst: tax };
}

export function totals(lines: QuoteLine[], discountPct: number, sellerState: string | null, buyerState: string | null): Quote {
  const subtotal = lines.reduce((s, l) => s + l.amount, 0);
  const discount = Math.round((subtotal * Math.max(0, Math.min(100, discountPct))) / 100);
  const taxable = subtotal - discount;
  const g = gst(taxable, sellerState, buyerState);
  return { lines, subtotal, discount, taxable, ...g, total: taxable + g.cgst + g.sgst + g.igst };
}

/** Billable students per branch: at least the plan minimum (PRD 5.2: 150 per branch). */
export function billableStudents(plan: PlanPrice, students: number) {
  return plan.pricePerStudent === 0 ? students : Math.max(students, plan.minStudents);
}

/** Annual subscription quote: plan per branch plus add-ons (FR-BIL-02). */
export function annualQuote(args: {
  plan: PlanPrice;
  branches: Array<{ id: string; name: string; students: number }>;
  addons?: Array<{ addon: AddonPrice; branchId?: string; quantity: number; withSetup?: boolean }>;
  discountPct?: number;
  sellerState: string | null;
  buyerState: string | null;
}): Quote {
  const lines: QuoteLine[] = args.branches.map((b) => {
    const qty = billableStudents(args.plan, b.students);
    return { description: `${args.plan.name} — ${b.name} (${qty} students × 1 year)`, quantity: qty, unitPrice: args.plan.pricePerStudent, amount: qty * args.plan.pricePerStudent, branchId: b.id };
  });
  for (const a of args.addons ?? []) {
    lines.push({ description: a.addon.name, quantity: a.quantity, unitPrice: a.addon.price, amount: a.quantity * a.addon.price, ...(a.branchId ? { branchId: a.branchId } : {}) });
    if (a.withSetup && a.addon.setupFee > 0) lines.push({ description: `${a.addon.name} — setup`, quantity: 1, unitPrice: a.addon.setupFee, amount: a.addon.setupFee });
  }
  return totals(lines, args.discountPct ?? 0, args.sellerState, args.buyerState);
}

/** Whole months left in the period from `from` (rounded up), 0–12. */
export function monthsLeft(from: string, periodEnd: string): number {
  const a = new Date(`${from}T00:00:00Z`);
  const b = new Date(`${periodEnd}T00:00:00Z`);
  if (b <= a) return 0;
  const months = (b.getUTCFullYear() - a.getUTCFullYear()) * 12 + (b.getUTCMonth() - a.getUTCMonth()) + (b.getUTCDate() >= a.getUTCDate() ? 1 : 0);
  return Math.min(12, Math.max(0, months));
}

/**
 * FR-BIL-02 mid-year additions: when active students exceed the billed count by 5%, the extra
 * students are billed pro-rata by month for the rest of the period. Returns 0 extra below the threshold.
 */
export function proration(args: { billed: number; active: number; pricePerStudent: number; today: string; periodEnd: string }) {
  const extra = args.active - args.billed;
  if (args.billed <= 0 || extra <= 0 || (extra / args.billed) * 100 < PRORATION_THRESHOLD_PCT) return { extra: 0, months: 0, amount: 0 };
  const months = monthsLeft(args.today, args.periodEnd);
  return { extra, months, amount: Math.round((extra * args.pricePerStudent * months) / 12) };
}

export type TrialStage = { kind: 'active' } | { kind: 'trial'; daysLeft: number } | { kind: 'read_only'; daysLeft: number } | { kind: 'cancelled' };

/** FR-BIL-03 trial lifecycle: 30-day trial → 15 days read-only → cancelled (data kept 90 days). */
export function trialStage(status: string, trialEndsOn: string | null, today: string): TrialStage {
  if (status === 'active' || status === 'past_due') return { kind: 'active' };
  if (status === 'cancelled') return { kind: 'cancelled' };
  if (!trialEndsOn) return { kind: 'active' };
  const days = Math.round((Date.parse(`${trialEndsOn}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86_400_000);
  if (status === 'trial' && days >= 0) return { kind: 'trial', daysLeft: days };
  const ro = READ_ONLY_DAYS + days;
  return ro >= 0 ? { kind: 'read_only', daysLeft: ro } : { kind: 'cancelled' };
}

// ───────────── schemas ─────────────

export const zCheckout = z.object({
  kind: z.enum(['subscription', 'credits', 'addon']),
  planKey: z.string().max(40).optional(),
  addonKey: z.string().max(60).optional(),
  branchId: zId.optional(),
  coupon: z.string().trim().toUpperCase().max(40).optional(),
});

export const zBillingProfile = z.object({
  legalName: z.string().trim().min(2).max(150).optional(),
  gstin: z.string().trim().toUpperCase().regex(/^\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/).nullable().optional(),
  state: z.string().trim().min(2).max(60).optional(),
});

export const zPlanEdit = z.object({
  name: z.string().trim().min(2).max(60),
  pricePerStudent: z.number().int().min(0).max(10_000_00),
  minStudents: z.number().int().min(0).max(5000),
  maxStudents: z.number().int().min(1).max(100_000).nullable(),
  includedCredits: z.number().int().min(0).max(1000),
  entitlements: z.array(z.string().max(40)).max(40),
  active: z.boolean(),
});

export const zAddonEdit = z.object({
  key: z.string().trim().regex(/^[a-z0-9_]{2,40}$/),
  name: z.string().trim().min(2).max(80),
  kind: z.enum(['module', 'credit_pack', 'service']),
  moduleKey: z.string().max(40).nullable().optional(),
  pricing: z.enum(['per_student', 'per_branch', 'flat']),
  price: z.number().int().min(0).max(100_000_000),
  setupFee: z.number().int().min(0).max(100_000_000).default(0),
  credits: z.number().int().min(1).max(10_000_000).nullable().optional(),
  active: z.boolean().default(true),
});

export const zCouponEdit = z.object({
  code: z.string().trim().toUpperCase().regex(/^[A-Z0-9-]{3,40}$/),
  percentOff: z.number().int().min(1).max(100),
  validUntil: z.iso.date().nullable().optional(),
  maxUses: z.number().int().min(1).max(100_000).nullable().optional(),
  active: z.boolean().default(true),
  /** FR-BIL-09 attribute schools using this code to a partner. */
  partnerId: z.uuid().nullable().optional(),
});

/** FR-BIL-09 resellers and referring schools. */
export const zPartner = z.object({
  name: z.string().trim().min(2).max(120),
  kind: z.enum(['reseller', 'school']).default('reseller'),
  email: z.email().nullable().optional(),
  mobile: z.string().trim().regex(/^[6-9]\d{9}$/).nullable().optional(),
  commissionBp: z.number().int().min(0).max(5000),
  active: z.boolean().default(true),
});
export const zPartnerPayout = z.object({ reference: z.string().trim().min(3).max(120) });

/** Commission on the pre-GST amount after discount; integer paise, rounded down. */
export function commissionFor(subtotal: number, discount: number, bp: number): number {
  return Math.floor((Math.max(0, subtotal - discount) * bp) / 10_000);
}

/** FR-ONB-01 self-serve signup (with the OTP sent to the admin mobile). */
export const zSignup = z.object({
  schoolName: z.string().trim().min(3).max(150),
  city: z.string().trim().min(2).max(80),
  state: z.string().trim().min(2).max(60),
  board: z.enum(['CBSE', 'ICSE', 'STATE', 'IB', 'CAMBRIDGE', 'OTHER']),
  students: z.number().int().min(1).max(50_000),
  adminName: z.string().trim().min(2).max(100),
  mobile: z.string().trim().min(10).max(16),
  code: z.string().trim().regex(/^\d{6}$/),
  password: z.string().min(8).max(200),
  /** FR-BIL-09 partner or referral code (a partner coupon); the discount applies at the first payment. */
  referralCode: z.string().trim().toUpperCase().max(40).optional(),
  website: z.string().max(0).optional(), // honeypot
});
