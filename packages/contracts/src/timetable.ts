import { z } from 'zod';
import { zId } from './common';

const hhmm = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);

/** FR-TTB-01 bell schedule: ordered periods; days are ISO weekdays (1 = Monday … 6 = Saturday). */
export const zBellSchedule = z.object({
  name: z.string().trim().min(1).max(60).default('Regular'),
  days: z.array(z.number().int().min(1).max(7)).min(1).max(7),
  periods: z.array(z.object({ name: z.string().trim().min(1).max(30), startTime: hhmm, endTime: hhmm, isBreak: z.boolean().default(false) })).min(1).max(16),
});

export const zSlotSet = z.object({
  day: z.number().int().min(1).max(7),
  periodId: zId,
  subjectId: zId.nullable().optional(),
  teacherMembershipId: zId.nullable().optional(),
  room: z.string().trim().max(30).nullable().optional(),
});

/** FR-HW-01 homework fields (sent as multipart fields alongside attachments). */
export const zHomework = z.object({
  sectionId: zId,
  subjectId: zId,
  title: z.string().trim().min(2).max(150),
  details: z.string().trim().max(3000).optional(),
  dueOn: z.iso.date(),
  allowSubmission: z.coerce.boolean().default(true),
});

export const zSubmissionCheck = z.object({ status: z.enum(['checked', 'redo']), remark: z.string().trim().max(500).optional() });
