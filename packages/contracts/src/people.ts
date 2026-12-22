import { z } from 'zod';
import { zDate, zId, zLanguage, zMobile } from './common';

export const zRelation = z.enum(['father', 'mother', 'guardian', 'grandparent', 'sibling', 'other']);
export const zGender = z.enum(['male', 'female', 'other']);
const optionalText = (max: number) => z.string().trim().max(max).optional().transform((v) => (v ? v : undefined));

export const zGuardianInput = z.object({
  name: z.string().trim().min(2).max(120),
  relation: zRelation,
  mobile: zMobile,
  email: z.email().optional(),
  occupation: optionalText(80),
  preferredLanguage: zLanguage.default('en'),
  isPrimary: z.boolean().default(false),
  canPickup: z.boolean().default(true),
  receivesMessages: z.boolean().default(true),
});
export type GuardianInput = z.infer<typeof zGuardianInput>;

/** Address for Indian schools. */
export const zAddress = z
  .object({
    line1: optionalText(200),
    line2: optionalText(200),
    city: optionalText(80),
    state: optionalText(80),
    pincode: z.string().regex(/^\d{6}$/).optional(),
  })
  .prefault({});

/**
 * FR-STU-01 student fields. Full Aadhaar is rejected: only the last 4 digits are accepted.
 * Optional fields can be made required or hidden per branch (FR-TEN-07); the API applies that.
 */
export const zStudentFields = z.object({
  firstName: z.string().trim().min(1).max(60),
  middleName: optionalText(60),
  lastName: optionalText(60),
  dob: zDate.optional(),
  gender: zGender.optional(),
  bloodGroup: z.enum(['A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-']).optional(),
  category: z.enum(['GEN', 'OBC', 'SC', 'ST', 'EWS']).optional(),
  religion: optionalText(40),
  aadhaarLast4: z.string().regex(/^\d{4}$/, 'errors.aadhaarLast4Only').optional(),
  apaarId: z.string().regex(/^\d{12}$/, 'errors.invalidApaar').optional(),
  pen: z.string().regex(/^\d{11}$/, 'errors.invalidPen').optional(),
  previousSchool: optionalText(160),
  address: zAddress,
  medicalNotes: optionalText(1000),
});

export const zAdmit = zStudentFields.extend({
  /** Leave empty to generate from the branch pattern (FR-ADM-04). */
  admissionNo: z.string().trim().max(40).optional().transform((v) => (v ? v : undefined)),
  sectionId: zId,
  rollNo: z.number().int().min(1).max(999).optional(),
  admittedOn: zDate.optional(),
  guardians: z.array(zGuardianInput).min(1).max(4),
});
export type AdmitInput = z.infer<typeof zAdmit>;

export const zStudentUpdate = zStudentFields.partial();

export const zLeave = z.object({ leftOn: zDate, reason: z.string().trim().min(2).max(300) });

export const zEnrolmentChange = z.object({ sectionId: zId, rollNo: z.number().int().min(1).max(999).optional() });

export const zStudentQuery = z.object({
  q: z.string().trim().max(80).optional(),
  classId: zId.optional(),
  sectionId: zId.optional(),
  status: z.enum(['active', 'left', 'passed_out', 'all']).default('active'),
  limit: z.coerce.number().int().min(1).max(200).default(50),
  cursor: z.string().max(80).optional(),
});

export const zStaffInput = z.object({
  name: z.string().trim().min(2).max(120),
  mobile: zMobile,
  email: z.email().optional(),
  employeeCode: z.string().trim().max(30).optional().transform((v) => (v ? v : undefined)),
  designation: optionalText(80),
  department: optionalText(80),
  type: z.enum(['teaching', 'non_teaching']).default('teaching'),
  joinedOn: zDate.optional(),
  qualification: optionalText(160),
  /** System role key or custom role id: teacher, staff, accountant, branch_admin, principal */
  role: z.string().min(2).max(60).default('teacher'),
  sendInvite: z.boolean().default(true),
});
export type StaffInput = z.infer<typeof zStaffInput>;
export const zStaffUpdate = zStaffInput.omit({ mobile: true, role: true, sendInvite: true }).partial();

export const zBankDetails = z.object({
  accountName: z.string().trim().min(2).max(120),
  accountNumber: z.string().regex(/^\d{9,18}$/),
  ifsc: z.string().regex(/^[A-Z]{4}0[A-Z0-9]{6}$/),
  bankName: optionalText(80),
});
export type BankDetails = z.infer<typeof zBankDetails>;

export const zAcceptInvite = z.object({ password: z.string().min(8).max(200) });
