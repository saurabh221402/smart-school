import { z } from 'zod';
import { zId } from './common';

/**
 * FR-PAY-01 salary components. Every rule is data so each branch configures its own:
 * - `fixed`: a monthly amount (paise); for earnings it is reduced for leave without pay.
 * - `percent_basic` / `percent_gross`: basis points of the earned basic or earned gross.
 * - `cap`: upper limit (e.g. PF on a ₹15,000 wage ceiling = ₹1,800).
 * - `maxGross`: applies only while earned gross is at or below this (e.g. ESI up to ₹21,000).
 */
export const PAY_CALCS = ['fixed', 'percent_basic', 'percent_gross'] as const;
export const zPayComponent = z.object({
  code: z.string().trim().toUpperCase().regex(/^[A-Z][A-Z0-9_]{1,11}$/),
  name: z.string().trim().min(2).max(60),
  kind: z.enum(['earning', 'deduction']),
  calc: z.enum(PAY_CALCS),
  /** Paise for fixed, basis points (1% = 100) for percentages. */
  value: z.number().int().min(0).max(1_000_000_00),
  cap: z.number().int().positive().nullable().optional(),
  maxGross: z.number().int().positive().nullable().optional(),
});
export type PayComponent = z.infer<typeof zPayComponent>;

export const zSalaryStructure = z.object({
  name: z.string().trim().min(2).max(60),
  components: z.array(zPayComponent).max(30).refine((c) => new Set(c.map((x) => x.code)).size === c.length && !c.some((x) => x.code === 'BASIC' || x.code === 'LWP' || x.code === 'ARREARS'), 'duplicate_or_reserved_code'),
});

/** [ASSUMPTION] Common Indian private-school template; schools edit every value. */
export const DEFAULT_PAY_COMPONENTS: PayComponent[] = [
  { code: 'HRA', name: 'House rent allowance', kind: 'earning', calc: 'percent_basic', value: 4000 },
  { code: 'DA', name: 'Dearness allowance', kind: 'earning', calc: 'percent_basic', value: 1000 },
  { code: 'CONV', name: 'Conveyance allowance', kind: 'earning', calc: 'fixed', value: 1600_00 },
  { code: 'PF', name: 'Provident fund (employee)', kind: 'deduction', calc: 'percent_basic', value: 1200, cap: 1800_00 },
  { code: 'ESI', name: 'ESI (employee)', kind: 'deduction', calc: 'percent_gross', value: 75, maxGross: 21000_00 },
  { code: 'PT', name: 'Professional tax', kind: 'deduction', calc: 'fixed', value: 200_00 },
  { code: 'TDS', name: 'Income tax (TDS)', kind: 'deduction', calc: 'fixed', value: 0 },
  { code: 'LOAN', name: 'Loan EMI', kind: 'deduction', calc: 'fixed', value: 0 },
];

export const zStaffSalary = z.object({
  structureId: zId,
  monthlyBasic: z.number().int().min(0).max(100_00_000_00),
  /** Per-person amounts for fixed components (paise), e.g. TDS or loan EMI. */
  overrides: z.record(z.string().regex(/^[A-Z][A-Z0-9_]{1,11}$/), z.number().int().min(0).max(100_00_000_00)).default({}),
});

export const zMonth = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/);
export const zPayrollRun = z.object({ month: zMonth });
export const zPayslipEdit = z.object({
  lopDays: z.number().min(0).max(31).multipleOf(0.5),
  note: z.string().trim().max(200).optional(),
});
export const zPayAdjustment = z.object({
  staffId: zId,
  month: zMonth,
  /** Signed paise: positive arrears, negative recovery. */
  amount: z.number().int().min(-100_00_000_00).max(100_00_000_00).refine((v) => v !== 0, 'zero'),
  reason: z.string().trim().min(3).max(200),
});

export interface PayLine { code: string; name: string; kind: 'earning' | 'deduction'; amount: number }
export interface PayResult { lines: PayLine[]; gross: number; deductions: number; net: number; earnedGross: number }

const pct = (base: number, bp: number) => Math.round((base * bp) / 10_000);

/**
 * FR-PAY-01/02 one month's pay. Earnings are computed for the full month, leave without pay is
 * deducted pro rata from gross, statutory percentages use earned amounts, and fixed deductions
 * are not prorated. All amounts are integer paise; net never goes below zero.
 */
export function computePay(input: { monthlyBasic: number; components: PayComponent[]; overrides?: Record<string, number>; daysInMonth: number; lopDays: number; arrears?: number }): PayResult {
  const { monthlyBasic, components, daysInMonth } = input;
  const lop = Math.min(Math.max(0, input.lopDays), daysInMonth);
  const amountOf = (c: PayComponent) => input.overrides?.[c.code] ?? c.value;
  const lines: PayLine[] = [{ code: 'BASIC', name: 'Basic', kind: 'earning', amount: monthlyBasic }];
  for (const c of components.filter((x) => x.kind === 'earning')) {
    const raw = c.calc === 'fixed' ? amountOf(c) : c.calc === 'percent_basic' ? pct(monthlyBasic, amountOf(c)) : 0;
    lines.push({ code: c.code, name: c.name, kind: 'earning', amount: c.cap ? Math.min(raw, c.cap) : raw });
  }
  const gross = lines.reduce((t, l) => t + l.amount, 0);
  const lopAmount = Math.round((gross * lop) / daysInMonth);
  const factor = (daysInMonth - lop) / daysInMonth;
  const earnedBasic = Math.round(monthlyBasic * factor);
  const earnedGross = gross - lopAmount;
  if (lopAmount > 0) lines.push({ code: 'LWP', name: 'Leave without pay', kind: 'deduction', amount: lopAmount });
  if (input.arrears) lines.push({ code: 'ARREARS', name: input.arrears > 0 ? 'Arrears' : 'Recovery', kind: input.arrears > 0 ? 'earning' : 'deduction', amount: Math.abs(input.arrears) });
  for (const c of components.filter((x) => x.kind === 'deduction')) {
    if (c.maxGross && earnedGross > c.maxGross) continue;
    const raw = c.calc === 'fixed' ? amountOf(c) : pct(c.calc === 'percent_basic' ? earnedBasic : earnedGross, amountOf(c));
    const amount = c.cap ? Math.min(raw, c.cap) : raw;
    if (amount > 0) lines.push({ code: c.code, name: c.name, kind: 'deduction', amount });
  }
  const earnings = lines.filter((l) => l.kind === 'earning').reduce((t, l) => t + l.amount, 0);
  const deductions = lines.filter((l) => l.kind === 'deduction').reduce((t, l) => t + l.amount, 0);
  return { lines, gross: earnings, deductions, net: Math.max(0, earnings - deductions), earnedGross };
}

export const daysInMonth = (month: string) => new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0)).getUTCDate();

/** Generic NEFT bulk-upload CSV accepted by most Indian banks' corporate portals [ASSUMPTION; per-bank layouts can be added]. */
export function bankCsv(rows: Array<{ name: string; accountNumber: string; ifsc: string; amount: number; narration: string }>): string {
  const esc = (v: string) => (/[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);
  const out = ['Beneficiary Name,Account Number,IFSC,Amount,Narration'];
  for (const r of rows) out.push([esc(r.name), r.accountNumber, r.ifsc, (r.amount / 100).toFixed(2), esc(r.narration)].join(','));
  return out.join('\r\n') + '\r\n';
}
