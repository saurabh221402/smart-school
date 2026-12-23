import { z } from 'zod';
import { zId, zLanguage, zMobile } from './common';

export const zPasswordLogin = z.object({
  identifier: z.string().trim().min(3).max(254),
  password: z.string().min(1).max(200),
});
export type PasswordLogin = z.infer<typeof zPasswordLogin>;

export const zOtpRequest = z.object({ mobile: zMobile, purpose: z.enum(['login', 'reset']) });
export type OtpRequest = z.infer<typeof zOtpRequest>;

export const zOtpVerify = z.object({
  mobile: zMobile,
  code: z.string().regex(/^\d{6}$/),
  purpose: z.enum(['login', 'reset']),
});
export type OtpVerify = z.infer<typeof zOtpVerify>;

export const zPasswordReset = z.object({
  mobile: zMobile,
  code: z.string().regex(/^\d{6}$/),
  newPassword: z.string().min(8).max(200),
});

export const zMembershipSummary = z.object({
  id: zId,
  organizationId: zId,
  organizationName: z.string(),
  branchId: zId.nullable(),
  branchName: z.string().nullable(),
  role: z.string(),
  roleName: z.string(),
});
export type MembershipSummary = z.infer<typeof zMembershipSummary>;

export const zSessionUser = z.object({
  id: zId,
  name: z.string(),
  preferredLanguage: zLanguage,
  isPlatformAdmin: z.boolean(),
  /** Set while a platform admin is impersonating this user (FR-PLT-01). */
  impersonatedBy: z.string().optional(),
  twoFactorEnabled: z.boolean().optional(),
});
export type SessionUser = z.infer<typeof zSessionUser>;

export const zAuthResponse = z.object({
  accessToken: z.string(),
  expiresIn: z.number().int(),
  user: zSessionUser,
  memberships: z.array(zMembershipSummary),
});
export type AuthResponse = z.infer<typeof zAuthResponse>;

/** FR-AUTH-06: password accepted, a code sent to the registered mobile completes sign-in. */
export const zSecondFactorChallenge = z.object({ twoFactorRequired: z.literal(true), challenge: z.string(), mobile: z.string() });
export type SecondFactorChallenge = z.infer<typeof zSecondFactorChallenge>;
export const zSecondFactorVerify = z.object({ challenge: z.string().min(20).max(2000), code: z.string().trim().regex(/^\d{6}$/) });
export const zTwoFactorSet = z.object({ enabled: z.boolean(), code: z.string().trim().regex(/^\d{6}$/) });

/** Roles that may turn on two-factor sign-in (platform admins always have it). */
export const TWO_FACTOR_ROLES = ['owner', 'principal', 'accountant'] as const;

/** Header carrying the active membership on every tenant request (PRD 11.5). */
export const MEMBERSHIP_HEADER = 'x-membership-id';
export const CORRELATION_HEADER = 'x-correlation-id';
export const IDEMPOTENCY_HEADER = 'idempotency-key';
