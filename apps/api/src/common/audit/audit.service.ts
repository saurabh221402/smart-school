import { Injectable } from '@nestjs/common';
import type { Prisma } from '@smartschool/db';
import { currentStore } from '../context/request-context';
import { Db } from '../db/db.service';

export interface AuditEntry {
  action: string;
  entityType: string;
  entityId?: string | null;
  before?: unknown;
  after?: unknown;
  organizationId?: string | null;
  branchId?: string | null;
  actorUserId?: string | null;
}

const REDACT_KEYS = new Set(['passwordHash', 'password', 'codeHash', 'tokenHash', 'bankDetails', 'medicalNotes']);

function sanitize(value: unknown): Prisma.InputJsonValue | undefined {
  if (value === undefined || value === null) return undefined;
  return JSON.parse(
    JSON.stringify(value, (k, v: unknown) => (REDACT_KEYS.has(k) ? '[redacted]' : typeof v === 'bigint' ? Number(v) : v)),
  ) as Prisma.InputJsonValue;
}

/** Append-only audit trail (FR-AUD-01), written in the request's own transaction. */
@Injectable()
export class AuditService {
  constructor(private readonly db: Db) {}

  async record(entry: AuditEntry, tx = this.db.tx): Promise<void> {
    const store = currentStore();
    await tx.auditLog.create({
      data: {
        organizationId: entry.organizationId ?? store?.principal?.organizationId ?? null,
        branchId: entry.branchId ?? store?.principal?.branchId ?? null,
        actorUserId: entry.actorUserId ?? store?.user?.userId ?? null,
        membershipId: store?.principal?.membershipId ?? null,
        impersonatorId: store?.user?.impersonatorId ?? null,
        action: entry.action,
        entityType: entry.entityType,
        entityId: entry.entityId ?? null,
        before: sanitize(entry.before),
        after: sanitize(entry.after),
        ip: store?.ip ?? null,
        userAgent: store?.userAgent?.slice(0, 300) ?? null,
        correlationId: store?.correlationId ?? null,
      },
    });
  }
}
