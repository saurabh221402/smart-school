import { Inject, Injectable, type OnModuleDestroy } from '@nestjs/common';
import { createPrismaClient, type DbContext, type PrismaClient, type Tx, withContext } from '@smartschool/db';
import { ENV, type Env } from '../../config/env';
import { currentStore } from '../context/request-context';

/**
 * Single data-access entry point (PRD 10.3 #1). Repositories use `db.tx`, the request's
 * RLS-scoped transaction opened by TenantTransactionInterceptor. There is no unscoped path:
 * code that needs another context calls `db.run(ctx, fn)` explicitly.
 */
@Injectable()
export class Db implements OnModuleDestroy {
  readonly client: PrismaClient;

  constructor(@Inject(ENV) env: Env) {
    this.client = createPrismaClient(env.DATABASE_APP_URL, { max: 20 });
  }

  get tx(): Tx {
    const tx = currentStore()?.tx;
    if (!tx) throw new Error('No request transaction: route is missing tenant context');
    return tx;
  }

  run<T>(ctx: DbContext, fn: (tx: Tx) => Promise<T>, opts?: { timeoutMs?: number }): Promise<T> {
    return withContext(this.client, ctx, fn, opts);
  }

  async onModuleDestroy(): Promise<void> {
    await this.client.$disconnect();
  }
}
