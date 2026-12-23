import { LOCATION_RETENTION_DAYS, TRIP_MAX_HOURS } from '@smartschool/contracts';
import { type PrismaClient, withContext } from '@smartschool/db';

/**
 * FR-TRN-02 (DPDP, PRD 2.3): trips left running are closed after TRIP_MAX_HOURS so tracking stops,
 * and location history older than LOCATION_RETENTION_DAYS is deleted.
 */
export async function transportHousekeeping(prisma: PrismaClient, now = new Date()): Promise<{ closed: number; purged: number }> {
  return withContext(prisma, { kind: 'platform' }, async (tx) => {
    const closed = await tx.trip.updateMany({ where: { endedAt: null, startedAt: { lt: new Date(now.getTime() - TRIP_MAX_HOURS * 3_600_000) } }, data: { endedAt: now } });
    const purged = await tx.tripLocation.deleteMany({ where: { at: { lt: new Date(now.getTime() - LOCATION_RETENTION_DAYS * 86_400_000) } } });
    return { closed: closed.count, purged: purged.count };
  });
}
