import { type ArgumentsHost, Catch, type ExceptionFilter, HttpException, Inject, Logger, Optional } from '@nestjs/common';
import type { ApiErrorBody, ErrorCode } from '@smartschool/contracts';
import type { ErrorReporter } from '@smartschool/providers';
import type { Response } from 'express';
import { ZodError } from 'zod';
import { correlationId } from '../context/request-context';
import { ERRORS } from '../../modules/providers/providers.module';
import { AppError } from './app-error';

const HTTP_TO_CODE: Record<number, ErrorCode> = {
  400: 'VALIDATION_FAILED',
  401: 'UNAUTHENTICATED',
  403: 'FORBIDDEN',
  404: 'NOT_FOUND',
  409: 'CONFLICT',
  429: 'RATE_LIMITED',
};

/** Every error leaves the API in the standard shape (PRD 13). Internals are never leaked. */
@Catch()
export class AllExceptionsFilter implements ExceptionFilter {
  private readonly logger = new Logger('Errors');

  constructor(@Optional() @Inject(ERRORS) private readonly reporter?: ErrorReporter) {}

  catch(exception: unknown, host: ArgumentsHost): void {
    const res = host.switchToHttp().getResponse<Response>();
    const { status, code, details } = this.map(exception);
    if (status >= 500) {
      this.logger.error({ err: exception, correlationId: correlationId() }, 'unhandled error');
      this.reporter?.capture(exception, { correlationId: correlationId(), code });
    }
    const body: ApiErrorBody = {
      error: { code, message: `errors.${code}`, ...(details ? { details } : {}), correlationId: correlationId() },
    };
    res.status(status).json(body);
  }

  private map(e: unknown): { status: number; code: ErrorCode; details?: Record<string, unknown> } {
    if (e instanceof AppError) return { status: e.status, code: e.code, details: e.details };
    if (e instanceof ZodError) {
      return {
        status: 400,
        code: 'VALIDATION_FAILED',
        details: { fields: e.issues.map((i) => ({ path: i.path.join('.'), message: i.message })) },
      };
    }
    if (e instanceof HttpException) {
      const status = e.getStatus();
      return { status, code: HTTP_TO_CODE[status] ?? (status >= 500 ? 'INTERNAL_ERROR' : 'VALIDATION_FAILED') };
    }
    const pgCode = (e as { code?: string; meta?: { code?: string } })?.code;
    if (pgCode === 'P2002') return { status: 409, code: 'CONFLICT' };
    if (pgCode === 'P2025') return { status: 404, code: 'NOT_FOUND' };
    return { status: 500, code: 'INTERNAL_ERROR' };
  }
}
