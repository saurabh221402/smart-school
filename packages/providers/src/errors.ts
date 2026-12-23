import * as Sentry from '@sentry/node';

/** Error tracking (PRD 10.6). Tags carry ids only (correlation id, event type), never personal data. */
export interface ErrorReporter {
  readonly key: 'sentry' | 'off';
  capture(err: unknown, tags?: Record<string, string>): void;
  flush(timeoutMs?: number): Promise<void>;
}

export class NoErrorReporter implements ErrorReporter {
  readonly key = 'off' as const;
  capture(): void {}
  async flush(): Promise<void> {}
}

/**
 * Sentry protocol (sentry.io, or a self-hosted GlitchTip with the same DSN format). Request bodies, headers, cookies,
 * users and breadcrumbs are dropped before sending, so only the stack trace, message and our tags leave.
 */
export class SentryReporter implements ErrorReporter {
  readonly key = 'sentry' as const;
  constructor(opts: { dsn: string; environment: string; release?: string; service: string }) {
    Sentry.init({
      dsn: opts.dsn,
      environment: opts.environment,
      release: opts.release,
      // SDK v11 collects user info, cookies, bodies and queries by default: switch every category off (DPDP, CLAUDE.md logging rule).
      dataCollection: {
        userInfo: false,
        cookies: false,
        httpHeaders: { request: { deny: ['authorization', 'cookie', 'forwarded', '-ip', 'remote-', 'via', '-user'] }, response: { deny: ['set-cookie', 'forwarded', '-ip', 'remote-', 'via', '-user'] } },
        httpBodies: [],
        urlQueryParams: { deny: ['token', 'sig', 'code', 'otp', 'forwarded', '-ip', 'remote-', 'via', '-user'] },
        genAI: { inputs: false, outputs: false },
        databaseQueryData: false,
        queues: false,
        stackFrameVariables: false,
      },
      tracesSampleRate: 0,
      initialScope: { tags: { service: opts.service } },
      beforeSend: scrub,
    });
  }
  capture(err: unknown, tags: Record<string, string> = {}): void {
    Sentry.captureException(err, { tags });
  }
  async flush(timeoutMs = 2000): Promise<void> {
    await Sentry.flush(timeoutMs);
  }
}

/** Removes everything that could hold personal data from an event. Exported for tests. */
export function scrub<E extends { request?: unknown; user?: unknown; breadcrumbs?: unknown; extra?: unknown; message?: string; exception?: { values?: Array<{ value?: string }> } }>(event: E): E {
  delete event.request;
  delete event.user;
  delete event.breadcrumbs;
  delete event.extra;
  const mask = (s: string) => s.replace(/(\+?91[\s-]?)?[6-9]\d{9}\b/g, '[mobile]').replace(/[\w.+-]+@[\w-]+\.[\w.-]+/g, '[email]');
  if (event.message) event.message = mask(event.message);
  for (const v of event.exception?.values ?? []) if (v.value) v.value = mask(v.value);
  return event;
}

export function createErrorReporter(env: { SENTRY_DSN?: string; SENTRY_ENVIRONMENT?: string; RELEASE?: string; NODE_ENV?: string }, service: string): ErrorReporter {
  if (!env.SENTRY_DSN) return new NoErrorReporter();
  return new SentryReporter({ dsn: env.SENTRY_DSN, environment: env.SENTRY_ENVIRONMENT ?? env.NODE_ENV ?? 'development', release: env.RELEASE, service });
}
