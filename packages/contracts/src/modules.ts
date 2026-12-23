/**
 * Product modules (PRD 7, FR-TEN-05). Entitlement comes from the plan/add-ons;
 * a school can then switch optional modules on/off. Core modules are always on.
 */
export const MODULES = {
  core: { optional: false, release: 'R1' },
  academics: { optional: false, release: 'R1' },
  students: { optional: false, release: 'R1' },
  staff: { optional: false, release: 'R1' },
  attendance: { optional: false, release: 'R1' },
  fees: { optional: false, release: 'R1' },
  communication: { optional: false, release: 'R1' },
  dashboards: { optional: false, release: 'R1' },
  certificates: { optional: false, release: 'R1' },
  website: { optional: true, release: 'R1' },
  admissions: { optional: true, release: 'R2' },
  exams: { optional: true, release: 'R2' },
  timetable: { optional: true, release: 'R2' },
  homework: { optional: true, release: 'R2' },
  staff_leave: { optional: true, release: 'R2' },
  branch_comparison: { optional: true, release: 'R2' },
  transport: { optional: true, release: 'R3' },
  payroll: { optional: true, release: 'R3' },
  library: { optional: true, release: 'R3' },
  admissions_crm: { optional: true, release: 'R3' },
  period_attendance: { optional: true, release: 'R3' },
  tally: { optional: true, release: 'R3' },
  ai: { optional: true, release: 'R4' },
} as const satisfies Record<string, { optional: boolean; release: 'R1' | 'R2' | 'R3' | 'R4' }>;

export type ModuleKey = keyof typeof MODULES;
export const MODULE_KEYS = Object.keys(MODULES) as ModuleKey[];

/** Which module gates a permission prefix. Unlisted prefixes belong to `core`. */
export const PERMISSION_MODULE: Record<string, ModuleKey> = {
  attendance: 'attendance',
  'leave.student': 'attendance',
  fees: 'fees',
  exams: 'exams',
  marks: 'exams',
  results: 'exams',
  timetable: 'timetable',
  homework: 'homework',
  notices: 'communication',
  messages: 'communication',
  complaints: 'communication',
  'leave.staff': 'staff_leave',
  payroll: 'payroll',
  payslips: 'payroll',
  transport: 'transport',
  library: 'library',
  tally: 'tally',
  admissions_crm: 'admissions_crm',
  website: 'website',
  admissions: 'admissions',
  certificates: 'certificates',
  ai: 'ai',
};

export function moduleForPermission(permission: string): ModuleKey {
  const parts = permission.split('.');
  for (let i = parts.length - 1; i > 0; i--) {
    const prefix = parts.slice(0, i).join('.');
    const m = PERMISSION_MODULE[prefix];
    if (m) return m;
  }
  return 'core';
}
