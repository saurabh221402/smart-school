import { hash } from '@node-rs/argon2';
import { createPrismaClient } from '../src/client';
import { seedReference } from '../src/seed/reference';
import { requireEnv } from './env';

/**
 * Development seed (PRD 17.6, FR-ONB-04). Reference data + a demo organization flagged
 * `is_demo` (excluded from business metrics). Phones use the reserved fake range +91 60000xxxxx.
 * Idempotent: re-running leaves an existing demo school untouched.
 */
export const DEMO_PASSWORD = 'Demo@School2026';
const DEMO_ORG = 'Green Valley Public School (Demo)';

const PEOPLE = [
  { key: 'owner', name: 'Rajesh Malhotra', branch: null, mobile: '+916000000001' },
  { key: 'principal', name: 'Sunita Sharma', branch: 'MAIN', mobile: '+916000000002' },
  { key: 'branch_admin', name: 'Amit Verma', branch: 'MAIN', mobile: '+916000000003' },
  { key: 'accountant', name: 'Pooja Agarwal', branch: 'MAIN', mobile: '+916000000004' },
  { key: 'teacher', name: 'Neha Gupta', branch: 'MAIN', mobile: '+916000000005' },
  { key: 'staff', name: 'Ramesh Kumar', branch: 'MAIN', mobile: '+916000000006' },
  { key: 'parent', name: 'Vikram Singh', branch: 'MAIN', mobile: '+916000000007' },
  { key: 'principal', name: 'Anil Kapoor', branch: 'EAST', mobile: '+916000000008' },
] as const;

const HOLIDAYS_2026 = [
  ['2026-08-15', 'Independence Day'], ['2026-08-28', 'Raksha Bandhan'], ['2026-09-04', 'Janmashtami'],
  ['2026-10-02', 'Gandhi Jayanti'], ['2026-10-20', 'Dussehra'], ['2026-11-08', 'Diwali'], ['2026-11-09', 'Govardhan Puja'],
  ['2026-11-24', 'Guru Nanak Jayanti'], ['2026-12-25', 'Christmas'], ['2027-01-26', 'Republic Day'], ['2027-03-04', 'Holi'],
] as const;

async function main() {
  const prisma = createPrismaClient(requireEnv('DATABASE_URL'));
  await seedReference(prisma);

  const passwordHash = await hash(DEMO_PASSWORD, { memoryCost: 19_456, timeCost: 2, parallelism: 1 });
  const admin = await prisma.user.upsert({
    where: { email: 'platform@smartschool.in' },
    create: { name: 'smartSchool Support', email: 'platform@smartschool.in', mobile: '+916000000099', passwordHash, isPlatformAdmin: true },
    update: {},
  });

  let org = await prisma.organization.findFirst({ where: { name: DEMO_ORG, isDemo: true } });
  if (!org) {
    org = await prisma.organization.create({
      data: { name: DEMO_ORG, legalName: 'Green Valley Education Trust', state: 'Delhi', planKey: 'premium', planStatus: 'active', isDemo: true },
    });
    const main = await prisma.branch.create({
      data: { organizationId: org.id, code: 'MAIN', name: 'Green Valley – Dwarka', board: 'CBSE', address: { line1: 'Sector 12', city: 'New Delhi', state: 'Delhi', pincode: '110075' }, phone: '+911140000000' },
    });
    const east = await prisma.branch.create({
      data: { organizationId: org.id, code: 'EAST', name: 'Green Valley – Noida', board: 'CBSE', address: { line1: 'Sector 62', city: 'Noida', state: 'Uttar Pradesh', pincode: '201309' } },
    });
    const branchByCode = { MAIN: main.id, EAST: east.id } as const;
    for (const b of [main, east]) {
      await prisma.academicYear.create({
        data: { organizationId: org.id, branchId: b.id, name: '2026-27', startsOn: new Date('2026-04-01'), endsOn: new Date('2027-03-31'), isCurrent: true },
      });
      await prisma.holiday.createMany({
        data: HOLIDAYS_2026.map(([d, name]) => ({ organizationId: org!.id, branchId: b.id, date: new Date(d), name })),
      });
    }
    const roles = await prisma.role.findMany({ where: { organizationId: null } });
    for (const p of PEOPLE) {
      const user = await prisma.user.upsert({
        where: { mobile: p.mobile },
        create: { name: p.name, mobile: p.mobile, email: `${p.key}.${p.branch?.toLowerCase() ?? 'org'}@demo.smartschool.in`, passwordHash },
        update: {},
      });
      await prisma.membership.create({
        data: { userId: user.id, organizationId: org.id, branchId: p.branch ? branchByCode[p.branch] : null, roleId: roles.find((r) => r.key === p.key)!.id },
      });
    }
    // The owner is also a parent at the main branch: one account, many memberships (FR-AUTH-01).
    const owner = await prisma.user.findUniqueOrThrow({ where: { mobile: '+916000000001' } });
    await prisma.membership.create({ data: { userId: owner.id, organizationId: org.id, branchId: main.id, roleId: roles.find((r) => r.key === 'parent')!.id } });
  }

  await prisma.$disconnect();
  console.log(`\nDemo school ready: ${DEMO_ORG}`);
  console.log(`Password for every demo user: ${DEMO_PASSWORD}`);
  for (const p of PEOPLE) console.log(`  ${p.key.padEnd(13)} ${p.branch ?? 'ALL '}  ${p.key}.${p.branch?.toLowerCase() ?? 'org'}@demo.smartschool.in`);
  console.log(`  platform admin       ${admin.email}\n`);
}

main().catch((e: unknown) => {
  console.error(e);
  process.exit(1);
});
