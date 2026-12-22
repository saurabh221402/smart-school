import { type ErrorCode, httpStatusFor } from '@smartschool/contracts';

/** Domain error carrying a stable API error code (PRD 13). */
export class AppError extends Error {
  readonly status: number;
  constructor(
    readonly code: ErrorCode,
    readonly details?: Record<string, unknown>,
  ) {
    super(code);
    this.status = httpStatusFor(code);
  }
}

export const notFound = (entity?: string) => new AppError('NOT_FOUND', entity ? { entity } : undefined);
export const forbidden = (reason?: string) => new AppError('FORBIDDEN', reason ? { reason } : undefined);
