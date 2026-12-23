import { z } from 'zod';
import { zId } from './common';
import { zGuardianInput, zStudentFields } from './people';

/** FR-ADM-02 pipeline stages in order; `lost` can be reached from any open stage. */
export const ENQUIRY_STAGES = ['enquiry', 'visit_scheduled', 'application', 'test', 'offer', 'admitted', 'lost'] as const;
export type EnquiryStage = (typeof ENQUIRY_STAGES)[number];
export const ENQUIRY_SOURCES = ['website', 'walk_in', 'phone', 'google', 'facebook', 'referral'] as const;
export const LOST_REASONS = ['fees', 'distance', 'chose_other_school', 'no_seat', 'no_response', 'other'] as const;

export const zEnquiryUpdate = z
  .object({
    stage: z.enum(ENQUIRY_STAGES).optional(),
    lostReason: z.enum(LOST_REASONS).optional(),
    ownerMembershipId: zId.nullable().optional(),
    nextFollowUpAt: z.iso.datetime().nullable().optional(),
  })
  .refine((v) => v.stage !== 'lost' || !!v.lostReason, { path: ['lostReason'], message: 'required' })
  .refine((v) => v.stage !== 'admitted', { path: ['stage'], message: 'admit_through_application' });

export const zEnquiryNote = z.object({
  note: z.string().trim().min(2).max(1000),
  kind: z.enum(['note', 'call', 'visit']).default('note'),
  nextFollowUpAt: z.iso.datetime().nullable().optional(),
});

/** FR-ADM-03 public online application: the child and up to two guardians. */
export const zApplication = z.object({
  classSought: z.string().trim().min(1).max(30),
  child: zStudentFields.pick({ firstName: true, middleName: true, lastName: true, dob: true, gender: true, previousSchool: true, address: true }).extend({ dob: zStudentFields.shape.dob.unwrap() }),
  guardians: z.array(zGuardianInput.pick({ name: true, relation: true, mobile: true, email: true, occupation: true, preferredLanguage: true })).min(1).max(2),
  /** Honeypot. */
  website: z.string().max(0).optional(),
});
export type ApplicationInput = z.infer<typeof zApplication>;

export const zApplicationApprove = z.object({ sectionId: zId, comment: z.string().trim().max(300).optional() });
export const zApplicationReject = z.object({ comment: z.string().trim().min(3).max(300) });

export interface ConversionRow { source: string; enquiries: number; visits: number; applications: number; admitted: number; lost: number; conversionPct: number | null }

const REACHED: Record<EnquiryStage, number> = { enquiry: 0, visit_scheduled: 1, application: 2, test: 3, offer: 4, admitted: 5, lost: -1 };

/**
 * FR-ADM-02 source-wise conversion. `furthest` is the furthest stage an enquiry reached (from its
 * history), so a lost enquiry that had applied still counts as an application.
 */
export function conversionBySource(rows: Array<{ source: string; stage: EnquiryStage; furthest: EnquiryStage }>): ConversionRow[] {
  const by = new Map<string, ConversionRow>();
  for (const r of rows) {
    const c = by.get(r.source) ?? { source: r.source, enquiries: 0, visits: 0, applications: 0, admitted: 0, lost: 0, conversionPct: null };
    const reach = Math.max(REACHED[r.furthest], REACHED[r.stage]);
    c.enquiries++;
    if (reach >= 1) c.visits++;
    if (reach >= 2) c.applications++;
    if (r.stage === 'admitted') c.admitted++;
    if (r.stage === 'lost') c.lost++;
    by.set(r.source, c);
  }
  return [...by.values()].map((c) => ({ ...c, conversionPct: c.enquiries ? Math.round((c.admitted / c.enquiries) * 1000) / 10 : null })).sort((a, b) => b.enquiries - a.enquiries);
}

export const stageRank = (s: EnquiryStage) => REACHED[s];
