import { z } from 'zod';
import { zId } from './common';

/** ISBN-10 or ISBN-13 with a valid check digit; hyphens and spaces are ignored. */
export function normalizeIsbn(raw: string): string | null {
  const s = raw.replace(/[\s-]/g, '').toUpperCase();
  if (/^\d{13}$/.test(s)) {
    const sum = [...s.slice(0, 12)].reduce((t, c, i) => t + Number(c) * (i % 2 ? 3 : 1), 0);
    return (10 - (sum % 10)) % 10 === Number(s[12]) ? s : null;
  }
  if (/^\d{9}[\dX]$/.test(s)) {
    const sum = [...s].reduce((t, c, i) => t + (c === 'X' ? 10 : Number(c)) * (10 - i), 0);
    return sum % 11 === 0 ? s : null;
  }
  return null;
}

/** Whole days late (calendar days after the due date). */
export function daysLate(dueOn: string, returnedOn: string): number {
  return Math.max(0, Math.round((Date.parse(`${returnedOn}T00:00:00Z`) - Date.parse(`${dueOn}T00:00:00Z`)) / 86_400_000));
}

export const zBook = z.object({
  title: z.string().trim().min(1).max(200),
  authors: z.array(z.string().trim().min(1).max(100)).max(10).default([]),
  isbn: z.string().trim().max(20).optional(),
  publisher: z.string().trim().max(120).optional(),
  year: z.number().int().min(1500).max(2100).optional(),
  subject: z.string().trim().max(60).optional(),
  rack: z.string().trim().max(30).optional(),
  /** Accession numbers / barcodes of the physical copies to add. */
  copies: z.array(z.string().trim().min(1).max(30).regex(/^[A-Za-z0-9/-]+$/)).max(200).default([]),
});

export const zCopies = z.object({ copies: z.array(z.string().trim().min(1).max(30).regex(/^[A-Za-z0-9/-]+$/)).min(1).max(200) });

/** Borrower by admission number / employee code as scanned at the desk, or by id. */
export const zIssue = z.object({
  borrower: z.string().trim().min(1).max(40),
  accessionNo: z.string().trim().min(1).max(30),
});
export const zReturn = z.object({ accessionNo: z.string().trim().min(1).max(30), lost: z.boolean().default(false) });
export const zFineDecision = z.object({ waive: z.boolean(), reason: z.string().trim().min(3).max(200) });
export const zBookQuery = z.object({ q: z.string().trim().max(80).optional(), studentId: zId.optional() });
