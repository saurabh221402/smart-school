import {
  defaultGrants,
  moduleForPermission,
  PERMISSION_KEYS,
  SYSTEM_ROLES,
  type ModuleKey,
} from '@smartschool/contracts';
import type { PrismaClient } from '../../generated/prisma/client';

const ROLE_NAMES: Record<(typeof SYSTEM_ROLES)[number], string> = {
  platform_admin: 'Platform admin',
  owner: 'Chairman / Owner',
  principal: 'Principal',
  branch_admin: 'Office admin',
  accountant: 'Accountant',
  teacher: 'Teacher',
  staff: 'Non-teaching staff',
  parent: 'Parent',
  student: 'Student',
};

const CORE: ModuleKey[] = [
  'core', 'academics', 'students', 'staff', 'attendance', 'fees', 'communication', 'dashboards', 'certificates', 'website',
];

/** PRD 5.2 starting plans. Prices in paise/student/year. Configuration, not code (FR-BIL-01). */
const PLANS = [
  { key: 'free', name: 'Free for small schools', pricePerStudent: 0n, minStudents: 0, includedCredits: 10, entitlements: CORE },
  { key: 'starter', name: 'Starter', pricePerStudent: 9_900n, minStudents: 150, includedCredits: 20, entitlements: CORE },
  {
    key: 'growth', name: 'Growth', pricePerStudent: 17_900n, minStudents: 150, includedCredits: 40,
    entitlements: [...CORE, 'admissions', 'exams', 'timetable', 'homework', 'staff_leave'],
  },
  {
    key: 'premium', name: 'Premium', pricePerStudent: 29_900n, minStudents: 150, includedCredits: 80,
    entitlements: [...CORE, 'admissions', 'exams', 'timetable', 'homework', 'staff_leave', 'payroll', 'branch_comparison'],
  },
] as const;

/** PRD 5.2 add-ons and FR-BIL-06 credit packs [ASSUMPTION: starting prices]. Created once, then edited as data. */
const ADDONS = [
  { key: 'credits_5k', name: 'Messaging credits 5,000', kind: 'credit_pack', moduleKey: null, pricing: 'flat', price: 1_500_00n, setupFee: 0n, credits: 5_000 },
  { key: 'credits_25k', name: 'Messaging credits 25,000', kind: 'credit_pack', moduleKey: null, pricing: 'flat', price: 6_500_00n, setupFee: 0n, credits: 25_000 },
  { key: 'credits_100k', name: 'Messaging credits 1,00,000', kind: 'credit_pack', moduleKey: null, pricing: 'flat', price: 22_000_00n, setupFee: 0n, credits: 100_000 },
  { key: 'admissions_crm', name: 'Admissions CRM', kind: 'module', moduleKey: 'admissions_crm', pricing: 'per_branch', price: 15_000_00n, setupFee: 0n, credits: null },
  { key: 'transport', name: 'Transport with live GPS', kind: 'module', moduleKey: 'transport', pricing: 'per_student', price: 40_00n, setupFee: 0n, credits: null },
  { key: 'tally', name: 'Tally sync', kind: 'module', moduleKey: 'tally', pricing: 'per_branch', price: 10_000_00n, setupFee: 0n, credits: null },
  { key: 'payroll', name: 'Payroll', kind: 'module', moduleKey: 'payroll', pricing: 'per_student', price: 30_00n, setupFee: 0n, credits: null },
] as const;

/**
 * Reference data every environment needs: permission catalogue, system roles with the default
 * matrix (PRD 6.3) and the plan catalogue. Idempotent; runs as owner (bypasses RLS).
 */
export async function seedReference(prisma: PrismaClient): Promise<void> {
  for (const key of PERMISSION_KEYS) {
    await prisma.permission.upsert({
      where: { key },
      create: { key, module: moduleForPermission(key), description: key },
      update: { module: moduleForPermission(key) },
    });
  }

  for (const roleKey of SYSTEM_ROLES) {
    const existing = await prisma.role.findFirst({ where: { organizationId: null, key: roleKey } });
    const role =
      existing ??
      (await prisma.role.create({
        data: { key: roleKey, name: ROLE_NAMES[roleKey], isSystem: true, organizationId: null },
      }));
    if (roleKey === 'platform_admin') continue;
    const grants = defaultGrants(roleKey);
    await prisma.rolePermission.deleteMany({ where: { roleId: role.id } });
    await prisma.rolePermission.createMany({
      data: grants.map((g) => ({ roleId: role.id, permissionKey: g.permission, scope: g.scope, organizationId: null })),
    });
  }

  for (const a of ADDONS) {
    await prisma.addon.upsert({ where: { key: a.key }, create: { ...a }, update: {} });
  }
  for (const plan of PLANS) {
    await prisma.plan.upsert({
      where: { key: plan.key },
      create: { ...plan, entitlements: [...plan.entitlements] },
      update: {},
    });
  }
  await prisma.plan.updateMany({ where: { key: 'free', maxStudents: null }, data: { maxStudents: 100 } });
}
