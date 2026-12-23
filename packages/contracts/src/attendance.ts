import { z } from 'zod';
import { zDate, zId } from './common';

export const ATTENDANCE_STATUSES = ['present', 'absent', 'late', 'half_day', 'on_leave'] as const;
export type AttendanceStatus = (typeof ATTENDANCE_STATUSES)[number];

/**
 * FR-ATT-01 save payload: everyone not listed is present. Kept tiny so it saves on 2G (<5 KB
 * for 40 students: only exceptions are sent).
 */
export const zMarkAttendance = z.object({
  absent: z.array(zId).max(200).default([]),
  late: z.array(zId).max(200).default([]),
  half_day: z.array(zId).max(200).default([]),
  on_leave: z.array(zId).max(200).default([]),
  /** FR-ATT-02: when the teacher marked it, for saves queued offline and synced later. */
  clientMarkedAt: z.iso.datetime().optional(),
});
export type MarkAttendance = z.infer<typeof zMarkAttendance>;

export const zLeaveRequest = z
  .object({ studentId: zId, fromDate: zDate, toDate: zDate, reason: z.string().trim().min(3).max(500) })
  .refine((v) => v.fromDate <= v.toDate, { message: 'toDate before fromDate', path: ['toDate'] });

export const zDecision = z.object({ decision: z.enum(['approve', 'reject']), comment: z.string().trim().max(300).optional() });

/** Weight of each status in attendance percentage (ADR 0009). */
export const ATTENDANCE_WEIGHT: Record<AttendanceStatus, number> = { present: 1, late: 1, half_day: 0.5, absent: 0, on_leave: 0 };

export function attendancePct(counts: Partial<Record<AttendanceStatus, number>>): number | null {
  const total = ATTENDANCE_STATUSES.reduce((n, s) => n + (counts[s] ?? 0), 0);
  if (total === 0) return null;
  const score = ATTENDANCE_STATUSES.reduce((n, s) => n + (counts[s] ?? 0) * ATTENDANCE_WEIGHT[s], 0);
  return Math.round((score / total) * 1000) / 10;
}
