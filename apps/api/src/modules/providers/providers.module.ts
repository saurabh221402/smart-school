import { Global, Logger, Module } from '@nestjs/common';
import { createProviders, type Providers } from '@smartschool/providers';
import { ENV, type Env } from '../../config/env';

export const PROVIDERS = Symbol('PROVIDERS');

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
  ],
  exports: [PROVIDERS],
})
export class ProvidersModule {}
