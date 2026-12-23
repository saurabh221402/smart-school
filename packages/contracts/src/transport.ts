import { z } from 'zod';
import { zId } from './common';
import { zInstallmentInput } from './fees';
import { distanceMeters } from './staff';

const zMobile = z.string().trim().regex(/^[6-9]\d{9}$/);
const zHhmm = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);
const zLat = z.number().min(-90).max(90);
const zLng = z.number().min(-180).max(180);

/** FR-TRN-02: "bus is 10 minutes away" alert threshold and the speed assumed when GPS gives none. */
export const BUS_ALERT_MINUTES = 10;
export const DEFAULT_BUS_KMH = 20;
/** Location history retention (DPDP condition, PRD 2.3). */
export const LOCATION_RETENTION_DAYS = 30;
/** A trip left running is closed after this many hours, which also stops tracking. */
export const TRIP_MAX_HOURS = 4;

export const BOARDING_KINDS = ['boarded', 'dropped', 'absent'] as const;
export type BoardingKind = (typeof BOARDING_KINDS)[number];

export const zVehicle = z.object({
  registration: z.string().trim().toUpperCase().min(4).max(20).regex(/^[A-Z0-9 -]+$/),
  capacity: z.number().int().min(1).max(120),
  driverName: z.string().trim().max(80).optional(),
  driverMobile: zMobile.optional(),
  attendantName: z.string().trim().max(80).optional(),
  attendantMobile: zMobile.optional(),
});

export const zRouteStop = z.object({
  name: z.string().trim().min(2).max(80),
  pickupTime: zHhmm.optional(),
  dropTime: zHhmm.optional(),
  latitude: zLat.optional(),
  longitude: zLng.optional(),
  distanceKm: z.number().min(0).max(200).default(0),
});

export const zRoute = z.object({
  name: z.string().trim().min(2).max(60),
  vehicleId: zId.nullable().optional(),
  stops: z.array(zRouteStop).min(1).max(60),
});

/** FR-TRN-01 distance slab: up to maxKm, billed with these installments (lines on a transport fee head). */
export const zFeeSlab = z.object({
  name: z.string().trim().min(2).max(60),
  maxKm: z.number().positive().max(200),
  plan: z.enum(['monthly', 'quarterly', 'termwise', 'annual', 'custom']).default('quarterly'),
  installments: z.array(zInstallmentInput).min(1).max(12),
});

export const zStudentTransport = z.object({
  routeId: zId,
  pickupStopId: zId,
  dropStopId: zId,
  /** Assign the matching distance-slab fee now (FR-TRN-01). */
  assignFee: z.boolean().default(true),
});

export const zTripStart = z.object({ routeId: zId, kind: z.enum(['pickup', 'drop']) });

export const zLocations = z.object({
  points: z.array(z.object({ latitude: zLat, longitude: zLng, speedKmh: z.number().min(0).max(150).optional(), at: z.iso.datetime() })).min(1).max(200),
});

export const zBoarding = z.object({
  events: z.array(z.object({ studentId: zId, kind: z.enum(BOARDING_KINDS), at: z.iso.datetime() })).min(1).max(200),
});

/** Smallest slab that covers the distance; null when the stop is beyond every slab. */
export function slabFor<T extends { maxKm: number }>(slabs: T[], km: number): T | null {
  return [...slabs].sort((a, b) => a.maxKm - b.maxKm).find((s) => km <= s.maxKm) ?? null;
}

/** Minutes to a point at the given speed (straight line × 1.3 road factor), rounded up. */
export function etaMinutes(from: { latitude: number; longitude: number }, to: { latitude: number; longitude: number }, speedKmh?: number): number {
  const km = (distanceMeters(from.latitude, from.longitude, to.latitude, to.longitude) / 1000) * 1.3;
  const v = speedKmh && speedKmh >= 5 ? speedKmh : DEFAULT_BUS_KMH;
  return Math.ceil((km / v) * 60);
}

/** Students mapped beyond capacity on a route's vehicle (FR-TRN-01 acceptance: capacity warnings). */
export function capacityWarning(mapped: number, capacity: number | null | undefined): 'over' | 'near' | null {
  if (!capacity) return null;
  if (mapped > capacity) return 'over';
  return mapped >= Math.floor(capacity * 0.9) ? 'near' : null;
}

/** Google Maps link (no paid map SDK; parents open it in their maps app). */
export function mapsLink(latitude: number, longitude: number): string {
  return `https://www.google.com/maps?q=${latitude.toFixed(6)},${longitude.toFixed(6)}`;
}
