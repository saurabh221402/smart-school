import { z } from 'zod';
import { zId } from './common';

/** Great-circle distance in metres (haversine), for the staff check-in geofence (FR-STF-02). */
export function distanceMeters(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const R = 6_371_000;
  const rad = (d: number) => (d * Math.PI) / 180;
  const dLat = rad(lat2 - lat1);
  const dLon = rad(lon2 - lon1);
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(rad(lat1)) * Math.cos(rad(lat2)) * Math.sin(dLon / 2) ** 2;
  return Math.round(2 * R * Math.asin(Math.sqrt(a)));
}

/** FR-STF-03 defaults [ASSUMPTION: common Indian school policy; schools edit quotas]. 0 = unlimited. */
export const DEFAULT_LEAVE_TYPES = [
  { code: 'CL', name: 'Casual leave', yearlyQuota: 12, paid: true },
  { code: 'SL', name: 'Sick leave', yearlyQuota: 8, paid: true },
  { code: 'EL', name: 'Earned leave', yearlyQuota: 15, paid: true },
  { code: 'LWP', name: 'Leave without pay', yearlyQuota: 0, paid: false },
] as const;

export const STAFF_ATTENDANCE_STATUSES = ['present', 'absent', 'half_day', 'on_leave'] as const;

export const zCheckIn = z.object({
  latitude: z.number().min(-90).max(90).optional(),
  longitude: z.number().min(-180).max(180).optional(),
});

export const zGeofence = z.object({ latitude: z.number().min(-90).max(90), longitude: z.number().min(-180).max(180) });

export const zStaffMark = z.object({
  date: z.iso.date(),
  entries: z.array(z.object({ staffId: zId, status: z.enum(STAFF_ATTENDANCE_STATUSES) })).min(1).max(500),
});

export const zLeaveTypes = z.object({
  types: z.array(z.object({ code: z.string().trim().toUpperCase().regex(/^[A-Z]{2,6}$/), name: z.string().trim().min(2).max(60), yearlyQuota: z.number().min(0).max(365), paid: z.boolean() })).min(1).max(12),
});

export const zLeaveApply = z.object({
  leaveTypeId: zId,
  fromDate: z.iso.date(),
  toDate: z.iso.date(),
  halfDay: z.boolean().default(false),
  reason: z.string().trim().min(3).max(500),
});

export const zSubstitute = z.object({ date: z.iso.date(), slotId: zId, substituteMembershipId: zId });
