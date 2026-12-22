import type { Scope } from '@smartschool/contracts';

export interface ShellContext {
  membershipId: string;
  role: string;
  organization: { id: string; name: string; planKey: string; planStatus: string; trialEndsOn: string | null };
  branchId: string | null;
  branches: Array<{ id: string; name: string; code: string; board: string }>;
  currentAcademicYear: { id: string; name: string } | null;
  permissions: Record<string, Scope>;
  entitlements: string[];
  disabledModules: string[];
}
