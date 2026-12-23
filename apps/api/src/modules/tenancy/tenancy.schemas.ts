import { zDate } from '@smartschool/contracts';
import { z } from 'zod';

export const zBranchCreate = z.object({
  code: z.string().trim().min(1).max(20).regex(/^[A-Za-z0-9-]+$/),
  name: z.string().trim().min(2).max(120),
  board: z.enum(['CBSE', 'ICSE', 'STATE', 'IB', 'CAMBRIDGE', 'OTHER']).default('CBSE'),
  institutionType: z.enum(['school', 'college']).default('school'),
  address: z
    .object({ line1: z.string().max(200).optional(), city: z.string().max(80).optional(), state: z.string().max(80).optional(), pincode: z.string().regex(/^\d{6}$/).optional() })
    .default({}),
  phone: z.string().max(20).optional(),
  email: z.email().optional(),
  timezone: z.string().default('Asia/Kolkata'),
});
export const zBranchUpdate = zBranchCreate.partial().omit({ code: true });

export const zAcademicYearCreate = z
  .object({ name: z.string().trim().regex(/^\d{4}-\d{2}$/), startsOn: zDate, endsOn: zDate, isCurrent: z.boolean().default(false) })
  .refine((v) => v.startsOn < v.endsOn, { message: 'endsOn must be after startsOn', path: ['endsOn'] });

export const zHolidayCreate = z.object({
  date: zDate,
  name: z.string().trim().min(1).max(120),
  type: z.enum(['holiday', 'working_saturday', 'event']).default('holiday'),
});
export const zHolidayQuery = z.object({ from: zDate, to: zDate });
export const zModuleToggle = z.object({ enabled: z.boolean() });

/** FR-FEE-14 Razorpay Route linked account for the branch; null stops routing (school's main account). */
export const zPaymentAccount = z.object({ accountId: z.string().trim().regex(/^acc_[A-Za-z0-9]{8,24}$/, 'errors.invalidLinkedAccount').nullable() });
