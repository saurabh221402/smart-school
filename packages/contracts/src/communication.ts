import { z } from 'zod';
import { zDate, zId } from './common';

export const zNoticeTarget = z.object({
  type: z.enum(['branch', 'class', 'section', 'role', 'department', 'user']),
  id: z.string().min(1).max(80),
});

export const zNoticeCreate = z.object({
  title: z.string().trim().min(2).max(150),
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
