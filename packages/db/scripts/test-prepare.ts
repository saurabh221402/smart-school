import { execSync } from 'node:child_process';
import path from 'node:path';
import { requireEnv } from './env';
import { postMigrate } from './post-migrate';
import { seedReference } from '../src/seed/reference';
import { createPrismaClient } from '../src/client';

/** Resets the test database to the latest schema + reference data. */
async function main() {
  const ownerUrl = requireEnv('TEST_DATABASE_URL');
  const appUrl = requireEnv('TEST_DATABASE_APP_URL');
  execSync('pnpm prisma migrate reset --force', {
    cwd: path.resolve(__dirname, '..'),
    stdio: 'inherit',
    env: { ...process.env, DATABASE_URL: ownerUrl, PRISMA_USER_CONSENT_FOR_DANGEROUS_AI_ACTION: 'test database reset' },
  });
  await postMigrate(ownerUrl, appUrl);
  const prisma = createPrismaClient(ownerUrl);
  await seedReference(prisma);
  await prisma.$disconnect();
  console.log('test database ready');
}

main().catch((e: unknown) => {
  console.error(e);
  process.exit(1);
});
