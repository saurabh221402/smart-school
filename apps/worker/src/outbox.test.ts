import { randomUUID } from 'node:crypto';
import { createPrismaClient, type PrismaClient } from '@smartschool/db';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { OutboxDispatcher } from './outbox';

let owner: PrismaClient;
let app: PrismaClient;
const orgId = randomUUID();
const silent = { info: () => {}, error: () => {} };

beforeAll(async () => {
  owner = createPrismaClient(process.env.TEST_DATABASE_URL!);
  app = createPrismaClient(process.env.TEST_DATABASE_APP_URL!);
  await owner.organization.create({ data: { id: orgId, name: 'Outbox org' } });
});
afterAll(async () => {
  await owner.$disconnect();
  await app.$disconnect();
});

describe('outbox dispatcher (PRD 11.6)', () => {
  it('delivers each event once, in its tenant context', async () => {
    const type = `test.${randomUUID()}`;
    await owner.outbox.createMany({ data: [1, 2, 3].map((n) => ({ organizationId: orgId, eventType: type, payload: { n } })) });
    const seen: number[] = [];
    const orgsSeen = new Set<string>();
    const d = new OutboxDispatcher(app, silent).on(type, async (e, tx) => {
      seen.push((e.payload as { n: number }).n);
      const orgs = await tx.organization.findMany(); // RLS: only this tenant visible
      for (const o of orgs) orgsSeen.add(o.id);
    });
    await Promise.all([d.tick(), d.tick()]); // concurrent ticks must not double-process
    while ((await d.tick()) > 0);
    expect(seen.sort()).toEqual([1, 2, 3]);
    expect([...orgsSeen]).toEqual([orgId]);
    const rows = await owner.outbox.findMany({ where: { eventType: type } });
    expect(rows.every((r) => r.status === 'done')).toBe(true);
  });

  it('retries a failing handler with backoff and records the error', async () => {
    const type = `test.${randomUUID()}`;
    const ev = await owner.outbox.create({ data: { organizationId: orgId, eventType: type, payload: {} } });
    const d = new OutboxDispatcher(app, silent).on(type, async () => {
      throw new Error('provider down');
    });
    await d.tick();
    const row = await owner.outbox.findUniqueOrThrow({ where: { id: ev.id } });
    expect(row).toMatchObject({ status: 'pending', attempts: 1, lastError: 'provider down' });
    expect(row.availableAt.getTime()).toBeGreaterThan(Date.now());
  });
});
