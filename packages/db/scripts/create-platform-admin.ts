import { hash } from '@node-rs/argon2';
import { createPrismaClient } from '../src/client';
import { seedReference } from '../src/seed/reference';
import { requireEnv } from './env';

/**
 * Production bootstrap: reference data (plans, roles, permissions) + one platform admin.
 * Idempotent. Usage (values from the environment, never from the command line history):
 *   PLATFORM_ADMIN_EMAIL=… PLATFORM_ADMIN_MOBILE=+91… PLATFORM_ADMIN_PASSWORD=… tsx scripts/create-platform-admin.ts
 */
async function main() {
  const email = requireEnv('PLATFORM_ADMIN_EMAIL').toLowerCase();
  const mobile = requireEnv('PLATFORM_ADMIN_MOBILE');
  const password = requireEnv('PLATFORM_ADMIN_PASSWORD');
  if (password.length < 12) throw new Error('PLATFORM_ADMIN_PASSWORD must be at least 12 characters');
  if (!/^\+91[6-9]\d{9}$/.test(mobile)) throw new Error('PLATFORM_ADMIN_MOBILE must be +91 followed by 10 digits');
  const prisma = createPrismaClient(requireEnv('DATABASE_URL'));
  try {
    await seedReference(prisma);
    const passwordHash = await hash(password, { memoryCost: 19_456, timeCost: 2, parallelism: 1 });
    const existing = await prisma.user.findFirst({ where: { OR: [{ email }, { mobile }] } });
    if (existing) {
      await prisma.user.update({ where: { id: existing.id }, data: { isPlatformAdmin: true, status: 'active' } });
      console.log('Existing user promoted to platform admin (password unchanged).');
    } else {
      await prisma.user.create({ data: { name: 'smartSchool Support', email, mobile, passwordHash, isPlatformAdmin: true, status: 'active' } });
      console.log('Platform admin created.');
    }
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((e: unknown) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
