'use client';

import type { ClassesResponse, StaffRow, StudentSummary } from './people-types';
import { useScopedQuery } from './query';
import { useShellContext } from './use-context';

export const SETUP_STEPS = ['branch', 'year', 'classes', 'subjects', 'staff', 'students', 'parents'] as const;
export type SetupStep = (typeof SETUP_STEPS)[number];

interface Branch { id: string; phone: string | null; address: { line1?: string; city?: string } }

/**
 * FR-ONB-02 progress computed from real data, plus steps the admin skipped or finished
 * (stored server-side in the `onboarding.skippedSteps` setting as `skip:<step>` / `done:<step>`).
 */
export function useSetupSteps() {
  const ctx = useShellContext();
  const on = !!ctx.data?.branchId;
  const branches = useScopedQuery<Branch[]>(['branches'], on ? '/branches' : null);
  const classes = useScopedQuery<ClassesResponse>(['classes'], on && ctx.data?.currentAcademicYear ? '/academics/classes' : null);
  const subjects = useScopedQuery<unknown[]>(['subjects'], on ? '/academics/subjects' : null);
  const staff = useScopedQuery<StaffRow[]>(['staff', ''], on ? '/staff' : null);
  const students = useScopedQuery<{ data: StudentSummary[] }>(['students', 'any'], on ? '/students?limit=1' : null);
  const flags = useScopedQuery<string[]>(['onboarding'], on ? '/settings/onboarding' : null);

  const branch = branches.data?.find((b) => b.id === ctx.data?.branchId);
  const marks = new Set(flags.data ?? []);
  const done: Record<SetupStep, boolean> = {
    branch: !!(branch?.phone || branch?.address?.city),
    year: !!ctx.data?.currentAcademicYear,
    classes: (classes.data?.classes.length ?? 0) > 0,
    subjects: (subjects.data?.length ?? 0) > 0,
    staff: (staff.data?.length ?? 0) > 0,
    students: (students.data?.data.length ?? 0) > 0,
    parents: marks.has('done:parents'),
  };
  const steps = SETUP_STEPS.map((key) => ({ key, done: done[key], skipped: !done[key] && marks.has(`skip:${key}`) }));
  return {
    loading: ctx.isLoading || branches.isLoading || flags.isLoading,
    steps,
    branch,
    marks: [...marks],
    completed: steps.filter((s) => s.done).length,
    current: steps.find((s) => !s.done && !s.skipped)?.key ?? null,
  };
}
