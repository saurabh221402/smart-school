import { z } from 'zod';
import { zId } from './common';
import { LANGUAGES } from './languages.generated';

/** FR-AI-01 a question, with up to 6 earlier turns for follow-ups ("and for class 9?"). */
export const zAsk = z.object({
  question: z.string().trim().min(3).max(500),
  history: z.array(z.object({ question: z.string().max(500), answer: z.string().max(4000) })).max(6).default([]),
});

/** FR-EXM-08 draft remarks for a section and term. */
export const zRemarkDrafts = z.object({ termId: zId, sectionId: zId, tone: z.enum(['encouraging', 'balanced', 'formal']).default('encouraging'), language: z.enum(LANGUAGES).default('en') });

/** FR-AI-05 draft question paper from chapters and a blueprint. */
export const zPaperDraft = z.object({
  classId: zId,
  subjectId: zId,
  chapters: z.array(z.string().trim().min(2).max(120)).min(1).max(20),
  blueprint: z.array(z.object({ type: z.enum(['mcq', 'very_short', 'short', 'long', 'case_based']), count: z.number().int().min(1).max(30), marks: z.number().min(0.5).max(20) })).min(1).max(8),
  difficulty: z.enum(['easy', 'mixed', 'hard']).default('mixed'),
  language: z.enum(LANGUAGES).default('en'),
  durationMinutes: z.number().int().min(15).max(240).default(60),
});
/** AI notice draft (R4 "AI drafting: notices"): a short brief in, an editable title and body out. */
export const zNoticeDraft = z.object({ brief: z.string().trim().min(5).max(500), language: z.enum(LANGUAGES).default('en') });

export const zInsights = z.object({ language: z.enum(LANGUAGES).default('en') });

export const INSIGHT_AREAS = ['attendance', 'fees', 'admissions', 'results'] as const;
export const INSIGHT_TONES = ['good', 'watch', 'act'] as const;
export type Insight = { headline: string; detail: string; tone: (typeof INSIGHT_TONES)[number]; area: (typeof INSIGHT_AREAS)[number] };

export const zPaperSave = z.object({
  title: z.string().trim().min(2).max(150),
  content: z.object({
    sections: z.array(z.object({ heading: z.string().max(120), instructions: z.string().max(300).optional(), questions: z.array(z.object({ text: z.string().max(2000), marks: z.number().min(0).max(100), answer: z.string().max(2000).optional() })).max(60) })).max(10),
  }),
  status: z.enum(['draft', 'final']).default('draft'),
});

// ───────────── FR-AI-03 fee-default risk (explainable scoring, no model) ─────────────

export interface FeeHistory {
  /** Invoices due before today in this academic year. */
  pastDue: number;
  /** Of those, paid after the due date (or still unpaid). */
  paidLate: number;
  avgDaysLate: number;
  overdueAmount: number;
  oldestOverdueDays: number;
  bouncedCheques: number;
  /** Amount due in the next 45 days. */
  upcomingAmount: number;
}
export type RiskReason = { key: 'late_history' | 'currently_overdue' | 'long_overdue' | 'bounced' | 'always_late'; value: number };
export interface FeeRisk { score: number; level: 'high' | 'medium' | 'low'; reasons: RiskReason[]; suggestion: 'call' | 'reminder' | 'none' }

/**
 * Likelihood of missing the next instalment from the student's own payment history. Every point
 * comes with a reason shown to staff; the result only suggests an action, never a penalty.
 */
export function feeRisk(h: FeeHistory): FeeRisk {
  const reasons: RiskReason[] = [];
  let score = 0;
  const lateShare = h.pastDue ? h.paidLate / h.pastDue : 0;
  if (h.pastDue >= 2 && lateShare >= 0.5) {
    score += Math.round(30 * lateShare);
    reasons.push({ key: lateShare === 1 ? 'always_late' : 'late_history', value: Math.round(lateShare * 100) });
  }
  if (h.overdueAmount > 0) {
    score += 25;
    reasons.push({ key: 'currently_overdue', value: h.overdueAmount });
  }
  if (h.oldestOverdueDays > 30) {
    score += Math.min(25, Math.round(h.oldestOverdueDays / 6));
    reasons.push({ key: 'long_overdue', value: h.oldestOverdueDays });
  }
  if (h.bouncedCheques > 0) {
    score += 20;
    reasons.push({ key: 'bounced', value: h.bouncedCheques });
  }
  if (h.avgDaysLate > 15 && !reasons.some((r) => r.key === 'long_overdue')) score += 10;
  score = Math.min(100, score);
  const level = score >= 60 ? 'high' : score >= 30 ? 'medium' : 'low';
  return { score, level, reasons, suggestion: level === 'high' ? 'call' : level === 'medium' ? 'reminder' : 'none' };
}

/** Remove phone numbers and email addresses before data leaves for the AI provider. */
export function redactContacts(text: string): string {
  return text.replace(/(\+?91[\s-]?)?[6-9]\d{9}\b/g, '[mobile]').replace(/[\w.+-]+@[\w-]+\.[\w.-]+/g, '[email]');
}
