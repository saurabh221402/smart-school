import { Global, Logger, Module } from '@nestjs/common';
import { createErrorReporter, createProviders, type ErrorReporter, type Providers } from '@smartschool/providers';
import { ENV, type Env } from '../../config/env';

export const PROVIDERS = Symbol('PROVIDERS');
/** Error tracking (PRD 10.6): Sentry-protocol when SENTRY_DSN is set, otherwise off. */
export const ERRORS = Symbol('ERRORS');

/** External services only through adapters (PRD 11.1); chosen by configuration. */
@Global()
@Module({
  providers: [
    {
      provide: PROVIDERS,
      inject: [ENV],
      useFactory: (env: Env): Providers => {
        const logger = new Logger('Providers');
        return createProviders(env, (m) => logger.log(m));
      },
    },
    { provide: ERRORS, inject: [ENV], useFactory: (env: Env): ErrorReporter => createErrorReporter(env, 'api') },
  ],
  exports: [PROVIDERS, ERRORS],
})
export class ProvidersModule {}
