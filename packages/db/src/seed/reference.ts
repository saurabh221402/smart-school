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

  for (const plan of PLANS) {
    await prisma.plan.upsert({
      where: { key: plan.key },
      create: { ...plan, entitlements: [...plan.entitlements] },
      update: {},
    });
  }
}
