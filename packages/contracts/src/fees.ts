import { z } from 'zod';
import { zDate, zId, zPaise } from './common';
import { LANGUAGES } from './languages.generated';

/**
 * Pure fee rules (PRD 8.9). All money is integer paise. These functions are shared by the API,
 * the worker and the web previews/simulator so the numbers a school sees are the ones it gets.
 */

export const FEE_PRESETS = {
  quarterly: { months: [4, 7, 10, 1], names: ['Q1 (Apr–Jun)', 'Q2 (Jul–Sep)', 'Q3 (Oct–Dec)', 'Q4 (Jan–Mar)'] },
  monthly: { months: [4, 5, 6, 7, 8, 9, 10, 11, 12, 1, 2, 3], names: ['April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December', 'January', 'February', 'March'] },
  termwise: { months: [4, 10], names: ['Term 1 (Apr–Sep)', 'Term 2 (Oct–Mar)'] },
  annual: { months: [4], names: ['Annual'] },
} as const;
export type FeePreset = keyof typeof FEE_PRESETS;

export interface PlanHead {
  headId: string;
  /** Yearly amount in paise. */
  amount: number;
  /** recurring: split across installments; once: charged in the first installment. */
  frequency: 'recurring' | 'once';
}

export interface PlannedInstallment {
  name: string;
  dueOn: string;
  order: number;
  lines: Array<{ headId: string; amount: number }>;
}

/** Builds installments with due dates from a preset (FR-FEE-00). Rounding remainder goes to the first. */
export function buildPlan(input: { preset: FeePreset; yearStartsOn: string; dueDay: number; heads: PlanHead[] }): PlannedInstallment[] {
  const preset = FEE_PRESETS[input.preset];
  const startYear = Number(input.yearStartsOn.slice(0, 4));
  const n = preset.months.length;
  return preset.months.map((month, i) => {
    const year = month >= 4 ? startYear : startYear + 1;
    const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
    const day = Math.min(input.dueDay, lastDay);
    const lines = input.heads
      .map((h) => {
        if (h.frequency === 'once') return { headId: h.headId, amount: i === 0 ? h.amount : 0 };
        const base = Math.floor(h.amount / n);
        return { headId: h.headId, amount: base + (i === 0 ? h.amount - base * n : 0) };
      })
      .filter((l) => l.amount > 0);
    return { name: preset.names[i]!, dueOn: `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`, order: i + 1, lines };
  });
}

/** Oldest-first allocation (FR-FEE-06). Sum of allocations always equals the payment. */
export function allocatePayment(amount: number, invoices: Array<{ id: string; balance: number }>): Array<{ invoiceId: string; amount: number }> {
  if (!Number.isSafeInteger(amount) || amount <= 0) throw new Error('invalid amount');
  const due = invoices.reduce((s, i) => s + Math.max(0, i.balance), 0);
  if (amount > due) throw new Error('AMOUNT_EXCEEDS_DUE');
  const out: Array<{ invoiceId: string; amount: number }> = [];
  let left = amount;
  for (const inv of invoices) {
    if (left === 0) break;
    const take = Math.min(left, Math.max(0, inv.balance));
    if (take > 0) out.push({ invoiceId: inv.id, amount: take });
    left -= take;
  }
  return out;
}

export interface FineRuleInput {
  type: 'per_day' | 'per_installment' | 'slab';
  amount: number;
  graceDays: number;
  cap?: number | null;
  slabs?: Array<{ afterDays: number; amount: number }>;
}

/** Late fine on an unpaid installment as of a date (FR-FEE-05). */
export function computeFine(rule: FineRuleInput, dueOn: string, asOf: string): number {
  const daysLate = Math.floor((Date.parse(`${asOf}T00:00:00Z`) - Date.parse(`${dueOn}T00:00:00Z`)) / 864e5) - rule.graceDays;
  if (daysLate <= 0) return 0;
  let fine = 0;
  if (rule.type === 'per_day') fine = rule.amount * daysLate;
  else if (rule.type === 'per_installment') fine = rule.amount;
  else {
    const slab = [...(rule.slabs ?? [])].sort((a, b) => b.afterDays - a.afterDays).find((s) => daysLate >= s.afterDays);
    fine = slab?.amount ?? 0;
  }
  return rule.cap ? Math.min(fine, rule.cap) : fine;
}

/** Concession per line (FR-FEE-04): percent (basis points) or a fixed amount spread over eligible lines. */
export function applyConcession(lines: Array<{ headId: string | null; amount: number }>, c: { mode: 'percent' | 'fixed'; value: number; headIds: string[] }): number[] {
  const eligible = (l: { headId: string | null }) => c.headIds.length === 0 || (l.headId !== null && c.headIds.includes(l.headId));
  if (c.mode === 'percent') return lines.map((l) => (eligible(l) ? Math.floor((l.amount * Math.min(c.value, 10_000)) / 10_000) : 0));
  const pool = lines.filter(eligible).reduce((s, l) => s + l.amount, 0);
  if (pool === 0) return lines.map(() => 0);
  const total = Math.min(c.value, pool);
  const shares = lines.map((l) => (eligible(l) ? Math.floor((total * l.amount) / pool) : 0));
  let rest = total - shares.reduce((s, x) => s + x, 0);
  for (let i = 0; rest > 0 && i < lines.length; i++) {
    if (eligible(lines[i]!) && shares[i]! < lines[i]!.amount) {
      shares[i]! += 1;
      rest--;
    }
  }
  return shares;
}

const ONES = ['', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten', 'Eleven', 'Twelve', 'Thirteen', 'Fourteen', 'Fifteen', 'Sixteen', 'Seventeen', 'Eighteen', 'Nineteen'];
const TENS = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety'];
const two = (n: number) => (n < 20 ? ONES[n]! : `${TENS[Math.floor(n / 10)]}${n % 10 ? ` ${ONES[n % 10]}` : ''}`);
const three = (n: number) => `${n >= 100 ? `${ONES[Math.floor(n / 100)]} Hundred${n % 100 ? ' ' : ''}` : ''}${n % 100 ? two(n % 100) : ''}`;

/** Amount in words, Indian system (lakh, crore), for receipts (FR-FEE-08). */
export function amountInWords(paise: number): string {
  const rupees = Math.floor(paise / 100);
  const p = paise % 100;
  const parts: string[] = [];
  const crore = Math.floor(rupees / 1e7);
  const lakh = Math.floor((rupees % 1e7) / 1e5);
  const thousand = Math.floor((rupees % 1e5) / 1e3);
  const rest = rupees % 1e3;
  if (crore) parts.push(`${crore > 999 ? amountInWords(crore * 100).replace(/ Rupees.*$/, '') : three(crore)} Crore`);
  if (lakh) parts.push(`${two(lakh)} Lakh`);
  if (thousand) parts.push(`${two(thousand)} Thousand`);
  if (rest) parts.push(three(rest));
  const words = parts.length ? parts.join(' ') : 'Zero';
  return `${words} Rupees${p ? ` and ${two(p)} Paise` : ''} Only`;
}

/** Indian financial year label for numbering (April–March), e.g. "2026-27". */
export function financialYear(isoDay: string): string {
  const y = Number(isoDay.slice(0, 4));
  const start = Number(isoDay.slice(5, 7)) >= 4 ? y : y - 1;
  return `${start}-${String(start + 1).slice(2)}`;
}

// ───────────── request schemas ─────────────

export const zFeeHead = z.object({
  code: z.string().trim().min(1).max(20).regex(/^[A-Za-z0-9_-]+$/),
  name: z.string().trim().min(2).max(80),
  nameHi: z.string().trim().max(80).optional(),
  kind: z.enum(['tuition', 'admission', 'annual', 'transport', 'exam', 'lab', 'activity', 'fine', 'other']).default('other'),
  gstRateBp: z.number().int().min(0).max(2800).default(0),
});

export const zInstallmentInput = z.object({
  name: z.string().trim().min(1).max(60),
  dueOn: zDate,
  lines: z.array(z.object({ headId: zId, amount: zPaise })).min(1),
});

export const zStructureCreate = z.object({
  name: z.string().trim().min(2).max(80),
  classIds: z.array(zId).min(1).max(30),
  category: z.enum(['all', 'new', 'old', 'staff_ward']).default('all'),
  plan: z.enum(['monthly', 'quarterly', 'termwise', 'annual', 'custom']),
  installments: z.array(zInstallmentInput).min(1).max(12),
});
export type StructureCreate = z.infer<typeof zStructureCreate>;

export const zStructureUpdate = z.object({
  name: z.string().trim().min(2).max(80).optional(),
  installments: z.array(zInstallmentInput).min(1).max(12),
  /** FR-FEE-02: changing a structure with invoices asks whether to update future unpaid installments. */
  applyTo: z.enum(['future_unpaid', 'none']).default('future_unpaid'),
});

export const zAssign = z.object({
  /** Students to assign; empty = every active student of the structure's classes (and category). */
  studentIds: z.array(zId).max(5000).default([]),
});

export const zCollect = z.object({
  studentId: zId,
  amount: zPaise.refine((v) => v > 0),
  mode: z.enum(['cash', 'cheque', 'upi', 'card', 'bank_transfer', 'dd']),
  invoiceIds: z.array(zId).max(24).default([]),
  reference: z.string().trim().max(80).optional(),
  note: z.string().trim().max(300).optional(),
  cheque: z.object({ number: z.string().trim().min(3).max(20), bank: z.string().trim().min(2).max(80), date: zDate }).optional(),
});
export type CollectInput = z.infer<typeof zCollect>;

export const zOnlinePay = z.object({ studentId: zId, invoiceIds: z.array(zId).min(1).max(24) });

export const zChequeUpdate = z.object({ status: z.enum(['deposited', 'cleared', 'bounced']), note: z.string().trim().max(300).optional() });

export const zConcessionRequest = z.object({
  studentId: zId,
  type: z.enum(['sibling', 'staff_ward', 'merit', 'need_based', 'custom']),
  mode: z.enum(['percent', 'fixed']),
  /** percent: basis points (1000 = 10%); fixed: paise per installment */
  value: z.number().int().positive(),
  headIds: z.array(zId).max(20).default([]),
  reason: z.string().trim().min(3).max(500),
});

export const zFineRule = z.object({
  type: z.enum(['per_day', 'per_installment', 'slab']),
  amount: zPaise.default(0),
  graceDays: z.number().int().min(0).max(90).default(0),
  cap: zPaise.optional(),
  slabs: z.array(z.object({ afterDays: z.number().int().min(1).max(365), amount: zPaise })).max(10).default([]),
});

export const zDayClose = z.object({ date: zDate, cashCounted: zPaise, note: z.string().trim().max(300).optional() });

export const zCertificateIssue = z.object({
  studentId: zId,
  type: z.enum(['transfer', 'bonafide', 'character', 'fee']),
  language: z.enum(LANGUAGES).default('en'),
  fields: z.record(z.string(), z.string().max(300)).default({}),
});
