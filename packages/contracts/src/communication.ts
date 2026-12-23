import { z } from 'zod';
import { zDate, zId } from './common';
import { LANGUAGES } from './languages.generated';

export const zNoticeTarget = z.object({
  type: z.enum(['branch', 'class', 'section', 'role', 'department', 'user']),
  id: z.string().min(1).max(80),
});

export const zNoticeCreate = z.object({
  title: z.string().trim().min(2).max(150),
  titleHi: z.string().trim().max(150).optional(),
  bodyHi: z.string().trim().max(5000).optional(),
  onWebsite: z.boolean().default(false),
  body: z.string().trim().min(2).max(4000),
  targets: z.array(zNoticeTarget).min(1).max(50),
  channels: z.array(z.enum(['in_app', 'whatsapp', 'sms', 'email'])).min(1).default(['in_app', 'whatsapp']),
  /** Audience within class/section/branch targets. */
  audience: z.enum(['guardians', 'staff', 'both']).default('guardians'),
  scheduledAt: z.iso.datetime().optional(),
  attachmentFileIds: z.array(zId).max(5).default([]),
});
export type NoticeCreate = z.infer<typeof zNoticeCreate>;

/** FR-COM-06: explicit confirmation phrase prevents accidental school-wide alerts. */
export const zEmergency = z.object({
  title: z.string().trim().min(2).max(150),
  body: z.string().trim().min(2).max(1000),
  confirm: z.literal(true),
});

export const zCalendarEvent = z
  .object({
    title: z.string().trim().min(2).max(150),
    description: z.string().trim().max(1000).optional(),
    type: z.enum(['event', 'exam', 'ptm', 'meeting', 'other']).default('event'),
    startsOn: zDate,
    endsOn: zDate,
    notify: z.boolean().default(false),
  })
  .refine((v) => v.startsOn <= v.endsOn, { message: 'endsOn before startsOn', path: ['endsOn'] });

export const zCreditGrant = z.object({ branchId: zId, credits: z.number().int().min(-1_000_000).max(10_000_000), reason: z.enum(['allowance', 'purchase', 'adjustment']) });

/** Platform: onboard a pilot school by hand (FR-PLT-01; self-serve signup is FR-ONB-01, M7). */
export const zCreateSchool = z.object({
  name: z.string().trim().min(3).max(150),
  planKey: z.string().max(40).default('growth'),
  trialDays: z.number().int().min(0).max(365).default(30),
  estimatedStudents: z.number().int().min(1).max(50_000).default(300),
  branch: z.object({
    name: z.string().trim().min(2).max(150),
    code: z.string().trim().toUpperCase().regex(/^[A-Z0-9]{2,10}$/),
    board: z.enum(['CBSE', 'ICSE', 'STATE', 'IB', 'CAMBRIDGE', 'OTHER']).default('CBSE'),
    city: z.string().trim().max(80).optional(),
    state: z.string().trim().max(80).optional(),
  }),
  owner: z.object({
    name: z.string().trim().min(2).max(100),
    mobile: z.string().trim().min(10).max(16),
    email: z.email().optional(),
    language: z.enum(LANGUAGES).default('en'),
  }),
});

export const zEnquiry = z.object({
  childName: z.string().trim().min(2).max(100),
  classSought: z.string().trim().min(1).max(30),
  guardianName: z.string().trim().min(2).max(100),
  mobile: z.string().trim().min(10).max(16),
  email: z.email().optional(),
  message: z.string().trim().max(1000).optional(),
  wantsVisit: z.boolean().default(false),
  source: z.enum(['website', 'walk_in', 'phone', 'google', 'facebook', 'referral']).default('website'),
  /** FR-WEB-03 explicit opt-in to admission updates on WhatsApp. */
  marketingOptIn: z.boolean().default(false),
  /** Landing page (campaign slug), utm_source and a parent's referral code, for attribution. */
  campaign: z.string().trim().max(60).optional(),
  utmSource: z.string().trim().max(40).optional(),
  ref: z.string().trim().toUpperCase().max(20).optional(),
  /** Honeypot: bots fill hidden fields; humans never see it. */
  website: z.string().max(0).optional(),
});

export const zWebsiteUpdate = z.object({
  slug: z.string().trim().toLowerCase().regex(/^[a-z0-9](?:[a-z0-9-]{1,40}[a-z0-9])$/).optional(),
  published: z.boolean().optional(),
  brandColor: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional(),
  tagline: z.string().trim().max(160).optional(),
  about: z.string().trim().max(5000).optional(),
  principalMessage: z.string().trim().max(5000).optional(),
  facilities: z.array(z.string().trim().min(1).max(80)).max(24).optional(),
  admissionInfo: z.string().trim().max(5000).optional(),
  feeInfo: z.string().trim().max(5000).optional(),
  contactEmail: z.email().optional().or(z.literal('')),
  mapUrl: z.url().optional().or(z.literal('')),
  academics: z.string().trim().max(5000).optional(),
  resultsHighlights: z.string().trim().max(3000).optional(),
  /** FR-WEB-04 Google Business Profile and social profile links. */
  googleBusinessUrl: z.url().max(300).optional().or(z.literal('')),
  socialLinks: z.array(z.url().max(300)).max(6).optional(),
});

/** FR-WEB-03 admission-season landing page. */
export const zCampaign = z.object({
  slug: z.string().trim().toLowerCase().regex(/^[a-z0-9](?:[a-z0-9-]{1,40}[a-z0-9])$/),
  title: z.string().trim().min(3).max(120),
  headline: z.string().trim().min(3).max(200),
  body: z.string().trim().max(3000).optional(),
  offer: z.string().trim().max(200).optional(),
  classes: z.array(z.string().trim().min(1).max(30)).max(20).default([]),
  startsOn: z.iso.date(),
  endsOn: z.iso.date(),
  active: z.boolean().default(true),
}).refine((c) => c.endsOn >= c.startsOn, { path: ['endsOn'], message: 'before_start' });

/** FR-WEB-03 WhatsApp campaign to opted-in enquiries. Sending requires confirming the previewed credit cost. */
export const zBroadcast = z.object({
  campaignId: zId.optional(),
  message: z.string().trim().min(10).max(300),
  stages: z.array(z.enum(['enquiry', 'visit_scheduled', 'application', 'test', 'offer', 'lost'])).min(1).default(['enquiry', 'visit_scheduled', 'application', 'test', 'offer', 'lost']),
  months: z.number().int().min(1).max(24).default(12),
  confirmCredits: z.number().int().min(0).optional(),
});

// ───────────── engagement (M7) ─────────────

export const TICKET_CATEGORIES = ['academics', 'fees', 'transport', 'facilities', 'staff', 'data_correction', 'other'] as const;
export const zChatSend = z.object({ body: z.string().trim().min(1).max(1000) });
export const zChatStart = z.object({ studentId: zId, teacherMembershipId: zId });
export const zTicketCreate = z.object({
  category: z.enum(TICKET_CATEGORIES),
  subject: z.string().trim().min(3).max(150),
  description: z.string().trim().min(5).max(3000),
  studentId: zId.optional(),
});
export const zTicketUpdate = z.object({
  status: z.enum(['open', 'in_progress', 'resolved', 'closed']).optional(),
  comment: z.string().trim().min(1).max(2000).optional(),
  internal: z.boolean().default(false),
});
export const zCertificateRequest = z.object({ studentId: zId, type: z.enum(['bonafide', 'character', 'transfer', 'fee']), purpose: z.string().trim().min(3).max(200) });
