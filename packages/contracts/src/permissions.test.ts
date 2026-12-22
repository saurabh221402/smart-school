import { describe, expect, it } from 'vitest';
import { defaultGrants, defaultScope, PERMISSION_KEYS } from './permissions';
import { moduleForPermission } from './modules';

describe('permission matrix (PRD 6.3)', () => {
  it('owner cannot mark attendance or collect fees', () => {
    expect(defaultScope('owner', 'attendance.mark')).toBeUndefined();
    expect(defaultScope('owner', 'fees.collect')).toBeUndefined();
  });
  it('teacher scope is assigned-sections only', () => {
    expect(defaultScope('teacher', 'attendance.mark')).toBe('A');
    expect(defaultScope('teacher', 'students.view')).toBe('A');
  });
  it('parent can pay online for own children only', () => {
    expect(defaultScope('parent', 'fees.pay_online')).toBe('S');
    expect(defaultScope('parent', 'fees.collect')).toBeUndefined();
  });
  it('accountant sees fees but not marks', () => {
    expect(defaultScope('accountant', 'fees.view')).toBe('B');
    expect(defaultScope('accountant', 'results.view')).toBeUndefined();
  });
  it('only owner manages billing and org settings', () => {
    const roles = ['principal', 'branch_admin', 'accountant', 'teacher', 'staff', 'parent', 'student'] as const;
    for (const r of roles) {
      expect(defaultScope(r, 'billing.manage')).toBeUndefined();
      expect(defaultScope(r, 'org.settings.manage')).toBeUndefined();
    }
  });
  it('every permission maps to a module', () => {
    for (const p of PERMISSION_KEYS) expect(moduleForPermission(p)).toBeTruthy();
    expect(moduleForPermission('fees.concession.approve')).toBe('fees');
    expect(moduleForPermission('leave.staff.apply')).toBe('staff_leave');
    expect(moduleForPermission('students.view')).toBe('core');
  });
  it('defaultGrants returns only granted permissions', () => {
    const grants = defaultGrants('student');
    expect(grants.every((g) => g.scope === 'S')).toBe(true);
  });
});
