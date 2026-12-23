import { createPrismaClient } from '../src/client';
import { seedReference } from '../src/seed/reference';
import { requireEnv } from './env';

/** Syncs reference data (plans, system roles and their permissions) after every deploy. Idempotent. */
async function main() {
  const prisma = createPrismaClient(requireEnv('DATABASE_URL'));
  try {
    await seedReference(prisma);
    console.log('reference data synced');
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((e: unknown) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
