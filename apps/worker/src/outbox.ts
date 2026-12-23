import { type PrismaClient, type Tx, withContext } from '@smartschool/db';

export interface OutboxEvent {
  id: string;
  organizationId: string;
  branchId: string | null;
  eventType: string;
  payload: unknown;
  attempts: number;
}

/** Runs inside the event's own tenant context (RLS applies). Must be idempotent. */
export type EventHandler = (event: OutboxEvent, tx: Tx) => Promise<void>;

const MAX_ATTEMPTS = 8;
const BATCH = 50;
const STUCK_AFTER_MIN = 10;

/**
 * Transactional outbox dispatcher (PRD 11.6). Rows are claimed with SKIP LOCKED so several
 * workers can run; failures retry with exponential backoff (2^attempts seconds, capped).
 */
export class OutboxDispatcher {
  private readonly handlers = new Map<string, EventHandler[]>();

  constructor(
    private readonly prisma: PrismaClient,
    private readonly log: { info: (o: object, m: string) => void; error: (o: object, m: string) => void },
    private readonly report: (err: unknown, tags: Record<string, string>) => void = () => {},
  ) {}

  on(eventType: string, handler: EventHandler): this {
    this.handlers.set(eventType, [...(this.handlers.get(eventType) ?? []), handler]);
    return this;
  }

  /** Claims and processes one batch. Returns the number of events processed. */
  async tick(): Promise<number> {
    const events = await withContext(this.prisma, { kind: 'platform' }, async (tx) => {
      await tx.$executeRaw`
        UPDATE outbox SET status = 'pending'
        WHERE status = 'processing' AND available_at < now() - make_interval(mins => ${STUCK_AFTER_MIN})`;
      return tx.$queryRaw<OutboxEvent[]>`
        UPDATE outbox SET status = 'processing', attempts = attempts + 1, available_at = now()
        WHERE id IN (
          SELECT id FROM outbox
          WHERE status = 'pending' AND available_at <= now()
          ORDER BY created_at
          LIMIT ${BATCH}
          FOR UPDATE SKIP LOCKED)
        RETURNING id, organization_id AS "organizationId", branch_id AS "branchId",
                  event_type AS "eventType", payload, attempts`;
    });

    for (const event of events) await this.process(event);
    return events.length;
  }

  private async process(event: OutboxEvent): Promise<void> {
    const handlers = this.handlers.get(event.eventType) ?? [];
    try {
      for (const handler of handlers) {
        await withContext(
          this.prisma,
          { kind: 'tenant', organizationId: event.organizationId, branchId: event.branchId },
          (tx) => handler(event, tx),
          { timeoutMs: 60_000 },
        );
      }
      await this.finish(event.id, { status: 'done', processedAt: new Date(), lastError: null });
    } catch (err) {
      const message = err instanceof Error ? err.message.slice(0, 500) : 'unknown error';
      const failed = event.attempts >= MAX_ATTEMPTS;
      const delaySec = Math.min(2 ** event.attempts, 3600);
      this.log.error({ eventId: event.id, eventType: event.eventType, attempts: event.attempts, err: message }, 'outbox handler failed');
      if (failed) this.report(err, { eventId: event.id, eventType: event.eventType });
      await this.finish(event.id, {
        status: failed ? 'failed' : 'pending',
        lastError: message,
        availableAt: new Date(Date.now() + delaySec * 1000),
      });
    }
  }

  private finish(id: string, data: { status: 'done' | 'pending' | 'failed'; processedAt?: Date; lastError: string | null; availableAt?: Date }) {
    return withContext(this.prisma, { kind: 'platform' }, (tx) => tx.outbox.update({ where: { id }, data }));
  }
}
