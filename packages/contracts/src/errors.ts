/**
 * Error codes returned by the API (PRD section 13).
 * Shape: { error: { code, message, details?, correlationId } }.
 * `message` is an i18n key under `errors.*`; the web app translates it.
 */
export const ERROR_CODES = {
  VALIDATION_FAILED: 400,
  UNAUTHENTICATED: 401,
  INVALID_CREDENTIALS: 401,
  TOKEN_EXPIRED: 401,
  TOKEN_REUSED: 401,
  OTP_INVALID: 401,
  OTP_EXPIRED: 401,
  OTP_ATTEMPTS_EXCEEDED: 429,
  RATE_LIMITED: 429,
  MODULE_NOT_IN_PLAN: 402,
  FORBIDDEN: 403,
  MODULE_DISABLED: 403,
  MEMBERSHIP_REQUIRED: 403,
  NOT_FOUND: 404,
  CONFLICT: 409,
  IDEMPOTENCY_KEY_REQUIRED: 400,
  IDEMPOTENCY_KEY_REUSED: 409,
  ACADEMIC_YEAR_CLOSED: 409,
  BRANCH_ARCHIVED: 409,
  INSTITUTION_TYPE_NOT_SUPPORTED: 422,
  DUPLICATE_ADMISSION_NO: 409,
  HOLIDAY_NO_ATTENDANCE: 422,
  ATTENDANCE_EDIT_WINDOW_CLOSED: 403,
  FEE_ALREADY_PAID: 409,
  AMOUNT_EXCEEDS_DUE: 422,
  DAY_CLOSED: 409,
  MARKS_LOCKED: 409,
  MARKS_ABOVE_MAX: 422,
  EXAM_SCHEDULE_CLASH: 409,
  UNPUBLISH_WINDOW_CLOSED: 409,
  TIMETABLE_CLASH: 409,
  LEAVE_BALANCE_EXCEEDED: 422,
  UPLOAD_SCAN_UNAVAILABLE: 503,
  INTERNAL_ERROR: 500,
} as const;

export type ErrorCode = keyof typeof ERROR_CODES;

export interface ApiErrorBody {
  error: {
    code: ErrorCode;
    message: string;
    details?: Record<string, unknown>;
    correlationId: string;
  };
}

export function httpStatusFor(code: ErrorCode): number {
  return ERROR_CODES[code];
}
