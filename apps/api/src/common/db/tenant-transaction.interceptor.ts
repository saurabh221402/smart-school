import { type CallHandler, type ExecutionContext, Injectable, type NestInterceptor, SetMetadata } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { DbContext } from '@smartschool/db';
import { from, lastValueFrom, type Observable } from 'rxjs';
import { ACCESS_KEY, type RouteAccess } from '../auth/access.decorators';
import { currentStore } from '../context/request-context';
import { Db } from './db.service';

export const TX_TIMEOUT_KEY = 'smartschool:tx-timeout';
/** Longer request transaction for bulk operations such as imports (default 15 s). */
export const TxTimeout = (ms: number) => SetMetadata(TX_TIMEOUT_KEY, ms);

/**
 * Opens one transaction per authenticated request with RLS settings from the principal
 * (PRD 11.5 step 3). Public routes manage their own explicit contexts.
 */
@Injectable()
export class TenantTransactionInterceptor implements NestInterceptor {
  constructor(private readonly db: Db, private readonly reflector: Reflector) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    const access = this.reflector.getAllAndOverride<RouteAccess | undefined>(ACCESS_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    const store = currentStore();
    if (!access || access.kind === 'public' || !store?.user) return next.handle();

    let ctx: DbContext;
    if (access.kind === 'platform') ctx = { kind: 'platform', userId: store.user.userId };
    else if (store.principal) {
      ctx = {
        kind: 'tenant',
        organizationId: store.principal.organizationId,
        branchId: store.principal.branchId,
        userId: store.user.userId,
      };
    } else ctx = { kind: 'user', userId: store.user.userId };

    const timeoutMs = this.reflector.get<number | undefined>(TX_TIMEOUT_KEY, context.getHandler());
    return from(
      this.db.run(ctx, async (tx) => {
        store.tx = tx;
        try {
          return await lastValueFrom(next.handle(), { defaultValue: undefined });
        } finally {
          store.tx = undefined;
        }
      }, timeoutMs ? { timeoutMs } : undefined),
    );
  }
}
