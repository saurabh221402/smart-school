import type { Prisma } from '../../generated/prisma/client';
import type { Tx } from '../context';

export interface ActionInput {
  organizationId: string;
  branchId: string | null;
  type: string;
  entityType: string;
  entityId: string;
  dedupeKey: string;
  assigneeMembershipId?: string | null;
  assigneeRole?: string | null;
  payload?: Record<string, unknown>;
  dueAt?: Date | null;
}

/** Creates an inbox item once (FR-DSH-02); repeated calls with the same dedupe key are no-ops. */
export async function openAction(tx: Tx, a: ActionInput): Promise<void> {
  await tx.actionItem.createMany({
    data: [
      {
        organizationId: a.organizationId,
        branchId: a.branchId,
        type: a.type,
        entityType: a.entityType,
        entityId: a.entityId,
        dedupeKey: a.dedupeKey,
        assigneeMembershipId: a.assigneeMembershipId ?? null,
        assigneeRole: a.assigneeRole ?? null,
        payload: (a.payload ?? {}) as Prisma.InputJsonValue,
        dueAt: a.dueAt ?? null,
      },
    ],
    skipDuplicates: true,
  });
}

export async function closeActions(tx: Tx, where: { entityType: string; entityId: string; type?: string }, resolvedBy: string | null, status: 'done' | 'dismissed' = 'done') {
  await tx.actionItem.updateMany({
    where: { entityType: where.entityType, entityId: where.entityId, ...(where.type ? { type: where.type } : {}), status: 'open' },
    data: { status, resolvedBy, resolvedAt: new Date() },
  });
}
