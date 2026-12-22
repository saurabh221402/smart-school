import type { Params } from 'nestjs-pino';
import type { Env } from '../config/env';

/**
 * Structured logs with redaction (PRD 10.3 #6): tokens, OTPs, passwords, cookies and
 * phone numbers never reach log output.
 */
export function loggerOptions(env: Env): Params {
  return {
    pinoHttp: {
      level: env.NODE_ENV === 'test' ? 'silent' : env.LOG_LEVEL,
      genReqId: (req) => (req as { id?: string }).id ?? 'none',
      redact: {
        paths: [
          'req.headers.authorization',
          'req.headers.cookie',
          'res.headers["set-cookie"]',
          '*.password',
          '*.newPassword',
          '*.code',
          '*.otp',
          '*.token',
          '*.accessToken',
          '*.refreshToken',
          '*.mobile',
          '*.phone',
          '*.email',
        ],
        censor: '[redacted]',
      },
      serializers: {
        req: (req: { id: string; method: string; url: string }) => ({ id: req.id, method: req.method, url: req.url?.split('?')[0] }),
      },
      ...(env.NODE_ENV === 'development' ? { transport: { target: 'pino-pretty', options: { singleLine: true } } } : {}),
    },
  };
}
