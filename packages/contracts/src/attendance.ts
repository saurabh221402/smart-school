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

// ───────────── FR-ATT-00 modes (R3 UI) ─────────────

export type AttendanceMode = 'daily' | 'twice_daily' | 'period_wise';
/** `day` is the official daily record; `am`/`pm` and `p:<periodId>` are the parts it is derived from. */
export const zAttendanceSlot = z.string().regex(/^(day|am|pm|p:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/);

/** A mode applies from its start date; earlier days stay as they were recorded (daily). */
export function attendanceModeOn(mode: AttendanceMode, modeFrom: string, isoDay: string): AttendanceMode {
  return isoDay >= modeFrom ? mode : 'daily';
}

/**
 * The day's status from the parts marked so far. Leave periods are left out; present if the
 * attended share (late counts, half day counts half) reaches `minPct`, half day if some, absent if none.
 * Twice-daily uses minPct 100: absent in one half makes a half day.
 */
export function deriveDailyStatus(parts: AttendanceStatus[], minPct: number): AttendanceStatus | null {
  if (!parts.length) return null;
  const counted = parts.filter((s) => s !== 'on_leave');
  if (!counted.length) return 'on_leave';
  const attended = counted.reduce((t, s) => t + (s === 'present' || s === 'late' ? 1 : s === 'half_day' ? 0.5 : 0), 0);
  const pct = (attended / counted.length) * 100;
  if (pct >= minPct) return counted.every((s) => s === 'late') ? 'late' : 'present';
  return attended > 0 ? 'half_day' : 'absent';
}
