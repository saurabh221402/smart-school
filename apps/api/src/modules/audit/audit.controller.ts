import { Controller, Get } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { zPagination } from '@smartschool/contracts';
import { z } from 'zod';
import { RequirePermission } from '../../common/auth/access.decorators';
import { CurrentPrincipal } from '../../common/auth/principal.decorator';
import type { Principal } from '../../common/context/request-context';
import { Db } from '../../common/db/db.service';
import { ZQuery } from '../../common/validation/zod';

const zAuditQuery = zPagination.extend({
  entityType: z.string().max(60).optional(),
  entityId: z.string().max(60).optional(),
  action: z.string().max(80).optional(),
});

/** FR-AUD-01: viewable by audit.view; scope B sees only its branch's entries. */
@ApiTags('audit')
@Controller('audit')
export class AuditController {
  constructor(private readonly db: Db) {}

  @Get()
  @RequirePermission('audit.view')
  async list(@CurrentPrincipal() p: Principal, @ZQuery(zAuditQuery) q: z.infer<typeof zAuditQuery>) {
    const scope = p.permissions.get('audit.view');
    const rows = await this.db.tx.auditLog.findMany({
      where: {
        ...(scope === 'O' ? {} : { branchId: p.branchId }),
        ...(q.entityType ? { entityType: q.entityType } : {}),
        ...(q.entityId ? { entityId: q.entityId } : {}),
        ...(q.action ? { action: { startsWith: q.action } } : {}),
      },
      orderBy: { id: 'desc' },
      take: q.limit + 1,
      ...(q.cursor ? { cursor: { id: q.cursor }, skip: 1 } : {}),
    });
    const hasMore = rows.length > q.limit;
    const data = hasMore ? rows.slice(0, q.limit) : rows;
    const actorIds = [...new Set(data.map((r) => r.actorUserId).filter((id): id is string => !!id))];
    const actors = actorIds.length
      ? await this.db.tx.user.findMany({ where: { id: { in: actorIds } }, select: { id: true, name: true } })
      : [];
    const names = new Map(actors.map((a) => [a.id, a.name]));
    return {
      data: data.map((r) => ({ ...r, actorName: r.actorUserId ? (names.get(r.actorUserId) ?? null) : null })),
      nextCursor: hasMore ? (data.at(-1)?.id ?? null) : null,
    };
  }
}
