import { randomUUID } from 'node:crypto';
import { createPrismaClient, type PrismaClient } from '@smartschool/db';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { transportHousekeeping } from './jobs/transport';

let owner: PrismaClient;
let app: PrismaClient;
const orgId = randomUUID();
const branchId = randomUUID();
const routeId = randomUUID();

beforeAll(async () => {
  owner = createPrismaClient(process.env.TEST_DATABASE_URL!);
  app = createPrismaClient(process.env.TEST_DATABASE_APP_URL!);
  await owner.organization.create({ data: { id: orgId, name: 'Bus School', planStatus: 'active' } });
  await owner.branch.create({ data: { id: branchId, organizationId: orgId, code: 'B', name: 'Bus Main' } });
  await owner.transportRoute.create({ data: { id: routeId, organizationId: orgId, branchId, name: 'R1' } });
});
afterAll(async () => {
  await owner.$disconnect();
  await app.$disconnect();
});

describe('FR-TRN-02 housekeeping', () => {
  it('closes trips left running and purges location history older than 30 days', async () => {
    const now = new Date();
    const day = (d: number) => new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() - d));
    const stale = await owner.trip.create({ data: { organizationId: orgId, branchId, routeId, kind: 'pickup', date: day(1), startedBy: randomUUID(), startedAt: new Date(now.getTime() - 5 * 3_600_000) } });
    const fresh = await owner.trip.create({ data: { organizationId: orgId, branchId, routeId, kind: 'drop', date: day(0), startedBy: randomUUID(), startedAt: new Date(now.getTime() - 600_000) } });
    await owner.tripLocation.createMany({
      data: [
        { organizationId: orgId, tripId: stale.id, latitude: 26.8, longitude: 80.9, at: new Date(now.getTime() - 31 * 86_400_000) },
        { organizationId: orgId, tripId: stale.id, latitude: 26.8, longitude: 80.9, at: new Date(now.getTime() - 29 * 86_400_000) },
      ],
    });
    const r = await transportHousekeeping(app, now);
    expect(r.closed).toBeGreaterThanOrEqual(1);
    expect(r.purged).toBeGreaterThanOrEqual(1);
    expect((await owner.trip.findUniqueOrThrow({ where: { id: stale.id } })).endedAt).not.toBeNull();
    expect((await owner.trip.findUniqueOrThrow({ where: { id: fresh.id } })).endedAt).toBeNull();
    expect(await owner.tripLocation.count({ where: { tripId: stale.id } })).toBe(1);
  });
});
