import { formatINR } from '@smartschool/i18n';
import type { Locale } from '@smartschool/i18n';

export const inr = (paise: number, locale: Locale = 'en') => formatINR(paise, locale);
/** Rupees typed by a person → paise (never floats in storage). */
export const toPaise = (rupees: string) => Math.round(Number(rupees.replace(/[,\s₹]/g, '')) * 100);

export interface InvoiceView {
  id: string;
  number: string;
  title: string;
  dueOn: string;
  status: 'due' | 'partially_paid' | 'paid' | 'overdue' | 'waived' | 'cancelled';
  subtotal: number;
  concession: number;
  fine: number;
  fineWaived: boolean;
  total: number;
  paid: number;
  balance: number;
  lines: Array<{ name: string; amount: number; concession: number }>;
}
export interface StudentFees {
  student: { id: string; name: string; admissionNo: string; section: string | null; guardian: { name: string; mobile: string | null } | null; status: string };
  totals: { due: number; overdue: number; paid: number; concession: number };
  invoices: InvoiceView[];
  payments: Array<{ id: string; amount: number; mode: string; status: string; receivedOn: string | null; chequeStatus: string | null; receipt: { id: string; number: string; verifyToken: string; cancelled: boolean } | null }>;
}
export const isOpen = (i: InvoiceView) => i.status === 'due' || i.status === 'overdue' || i.status === 'partially_paid';
export const newKey = () => (typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2)}`);

/** Compact Indian format for tiles: ₹2.01 Cr, ₹66.8 L, ₹45,000 (full value in the title tooltip). */
export function inrCompact(paise: number): string {
  const rupees = paise / 100;
  if (Math.abs(rupees) >= 1e7) return `₹${(rupees / 1e7).toFixed(2).replace(/\.?0+$/, '')} Cr`;
  if (Math.abs(rupees) >= 1e5) return `₹${(rupees / 1e5).toFixed(1).replace(/\.0$/, '')} L`;
  return inr(paise);
}
