/**
 * Permission catalogue and default system-role matrix (PRD 6.2, 6.3).
 * Scope: O = whole organization, B = own branch, A = assigned sections, S = self / own children.
 * This file is the single source of truth: the DB seed writes it to `permissions` and
 * `role_permissions`, and the API guard and web menus read it.
 */
export const SCOPES = ['O', 'B', 'A', 'S'] as const;
export type Scope = (typeof SCOPES)[number];

/** Breadth order: O covers B covers A covers S. */
export const SCOPE_RANK: Record<Scope, number> = { O: 4, B: 3, A: 2, S: 1 };

export const SYSTEM_ROLES = [
  'platform_admin',
  'owner',
  'principal',
  'branch_admin',
  'accountant',
  'teacher',
  'staff',
  'parent',
  'student',
] as const;
export type SystemRole = (typeof SYSTEM_ROLES)[number];

/** Roles assigned within a school (platform_admin is internal and global). */
export type SchoolRole = Exclude<SystemRole, 'platform_admin'>;

type Row = Partial<Record<SchoolRole, Scope>>;

/**
 * Default matrix, copied from PRD 6.3. Column order:
 * owner, principal, branch_admin, accountant, teacher, staff, parent, student.
 */
const M = (
  owner: Scope | '-',
  principal: Scope | '-',
  branch_admin: Scope | '-',
  accountant: Scope | '-',
  teacher: Scope | '-',
  staff: Scope | '-',
  parent: Scope | '-',
  student: Scope | '-',
): Row => {
  const row: Row = {};
  const cells = { owner, principal, branch_admin, accountant, teacher, staff, parent, student };
  for (const [role, scope] of Object.entries(cells) as [SchoolRole, Scope | '-'][]) {
    if (scope !== '-') row[role] = scope;
  }
  return row;
};

export const PERMISSION_MATRIX = {
  'dashboard.view': M('O', 'B', 'B', 'B', 'A', 'S', 'S', 'S'),
  'org.settings.manage': M('O', '-', '-', '-', '-', '-', '-', '-'),
  'branch.settings.manage': M('O', 'B', 'B', '-', '-', '-', '-', '-'),
  'users.manage': M('O', 'B', 'B', '-', '-', '-', '-', '-'),
  'roles.manage': M('O', 'B', '-', '-', '-', '-', '-', '-'),
  'academics.manage': M('O', 'B', 'B', '-', '-', '-', '-', '-'),
  'students.view': M('O', 'B', 'B', 'B', 'A', '-', 'S', 'S'),
  'students.manage': M('O', 'B', 'B', '-', '-', '-', '-', '-'),
  'admissions.manage': M('O', 'B', 'B', '-', '-', '-', '-', '-'),
  'certificates.issue': M('O', 'B', 'B', '-', '-', '-', '-', '-'),
  'attendance.mark': M('-', 'B', 'B', '-', 'A', '-', '-', '-'),
  'attendance.view': M('O', 'B', 'B', '-', 'A', 'S', 'S', 'S'),
  'leave.student.approve': M('-', 'B', '-', '-', 'A', '-', '-', '-'),
  'leave.student.apply': M('-', '-', '-', '-', '-', '-', 'S', '-'),
  'fees.configure': M('O', 'B', '-', 'B', '-', '-', '-', '-'),
  'fees.collect': M('-', 'B', '-', 'B', '-', '-', '-', '-'),
  'fees.view': M('O', 'B', 'B', 'B', '-', '-', 'S', 'S'),
  'fees.concession.request': M('-', 'B', 'B', 'B', '-', '-', '-', '-'),
  'fees.concession.approve': M('O', 'B', '-', '-', '-', '-', '-', '-'),
  'fees.refund': M('O', 'B', '-', '-', '-', '-', '-', '-'),
  'fees.pay_online': M('-', '-', '-', '-', '-', '-', 'S', '-'),
  'exams.configure': M('O', 'B', 'B', '-', '-', '-', '-', '-'),
  'marks.enter': M('-', 'B', '-', '-', 'A', '-', '-', '-'),
  'results.publish': M('O', 'B', '-', '-', '-', '-', '-', '-'),
  'results.view': M('O', 'B', 'B', '-', 'A', '-', 'S', 'S'),
  'timetable.manage': M('-', 'B', 'B', '-', '-', '-', '-', '-'),
  'homework.manage': M('-', 'B', '-', '-', 'A', '-', '-', '-'),
  'homework.view': M('-', 'B', 'B', '-', 'A', '-', 'S', 'S'),
  'homework.submit': M('-', '-', '-', '-', '-', '-', 'S', 'S'),
  'notices.send': M('O', 'B', 'B', '-', 'A', '-', '-', '-'),
  'notices.view': M('O', 'B', 'B', 'B', 'A', 'S', 'S', 'S'),
  'messages.parent_teacher': M('-', 'B', '-', '-', 'A', '-', 'S', '-'),
  'complaints.raise': M('-', '-', '-', '-', '-', '-', 'S', 'S'),
  'complaints.manage': M('O', 'B', 'B', '-', '-', '-', '-', '-'),
  'certificates.request': M('-', '-', '-', '-', '-', '-', 'S', '-'),
  'staff.manage': M('O', 'B', 'B', '-', '-', '-', '-', '-'),
  'staff.view': M('O', 'B', 'B', 'B', '-', '-', '-', '-'),
  'leave.staff.apply': M('-', 'B', 'B', 'B', 'S', 'S', '-', '-'),
  'staff.checkin': M('-', 'S', 'S', 'S', 'S', 'S', '-', '-'),
  'leave.staff.approve': M('O', 'B', '-', '-', '-', '-', '-', '-'),
  'payroll.manage': M('O', '-', '-', 'B', '-', '-', '-', '-'),
  'payslips.view': M('O', 'B', '-', 'B', 'S', 'S', '-', '-'),
  'transport.manage': M('O', 'B', 'B', '-', '-', '-', '-', '-'),
  'transport.track': M('O', 'B', 'B', '-', '-', '-', 'S', 'S'),
  'transport.operate': M('-', 'B', 'B', '-', '-', 'B', '-', '-'),
  'admissions_crm.manage': M('O', 'B', 'B', '-', '-', '-', '-', '-'),
  'tally.export': M('O', 'B', '-', 'B', '-', '-', '-', '-'),
  'library.manage': M('O', 'B', 'B', '-', '-', 'B', '-', '-'),
  'library.view': M('O', 'B', 'B', '-', 'A', 'B', 'S', 'S'),
  'reports.view': M('O', 'B', 'B', 'B', 'A', '-', '-', '-'),
  'audit.view': M('O', 'B', '-', '-', '-', '-', '-', '-'),
  'billing.manage': M('O', '-', '-', '-', '-', '-', '-', '-'),
  'website.manage': M('O', 'B', 'B', '-', '-', '-', '-', '-'),
  'ai.ask': M('O', 'B', 'B', 'B', 'A', '-', '-', '-'),
  'ai.fee_risk': M('O', 'B', '-', 'B', '-', '-', '-', '-'),
  'ai.remarks': M('-', 'B', '-', '-', 'A', '-', '-', '-'),
  'ai.papers': M('-', 'B', 'B', '-', 'A', '-', '-', '-'),
  'ai.notices': M('O', 'B', 'B', '-', 'A', '-', '-', '-'),
} as const satisfies Record<string, Row>;

export type PermissionKey = keyof typeof PERMISSION_MATRIX;
export const PERMISSION_KEYS = Object.keys(PERMISSION_MATRIX) as PermissionKey[];

/** Permissions reserved for platform staff; never granted through school roles. */
export const PLATFORM_PERMISSIONS = [
  'platform.orgs.view',
  'platform.orgs.manage',
  'platform.impersonate',
  'platform.billing.manage',
] as const;
export type PlatformPermission = (typeof PLATFORM_PERMISSIONS)[number];

export function defaultScope(role: SchoolRole, permission: PermissionKey): Scope | undefined {
  const row: Row = PERMISSION_MATRIX[permission];
  return row[role];
}

/** All permissions with scope for a system role, from the default matrix. */
export function defaultGrants(role: SchoolRole): Array<{ permission: PermissionKey; scope: Scope }> {
  const out: Array<{ permission: PermissionKey; scope: Scope }> = [];
  for (const permission of PERMISSION_KEYS) {
    const scope = defaultScope(role, permission);
    if (scope) out.push({ permission, scope });
  }
  return out;
}

export function moduleOfPermission(permission: string): string {
  const [head] = permission.split('.');
  return head ?? permission;
}
