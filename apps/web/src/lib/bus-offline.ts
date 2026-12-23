'use client';

import { ApiError, api } from './api';

/**
 * FR-TRN-03 offline boarding log and FR-TRN-02 location buffer. Marks and GPS points are kept on
 * the phone with the time they happened and sent when the network returns; the server keeps the
 * newest mark per student (last write wins by event time).
 */
export interface BoardingMark { studentId: string; kind: 'boarded' | 'dropped' | 'absent'; at: string }
export interface GpsPoint { latitude: number; longitude: number; speedKmh?: number; at: string }

const key = (tripId: string, what: 'marks' | 'points' | 'trip') => `ss.bus.${what}.${tripId}`;
const read = <T,>(k: string, fallback: T): T => {
  try {
    const raw = localStorage.getItem(k);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
};
const write = (k: string, v: unknown) => {
  try {
    localStorage.setItem(k, JSON.stringify(v));
  } catch {
    /* storage full: best effort */
  }
};

export const cachedTrip = <T,>(tripId: string) => read<T | null>(key(tripId, 'trip'), null);
export const cacheTrip = (tripId: string, data: unknown) => write(key(tripId, 'trip'), data);

export const pendingMarks = (tripId: string) => read<BoardingMark[]>(key(tripId, 'marks'), []);
export function queueMark(tripId: string, m: BoardingMark) {
  // The latest mark per student and kind replaces an older unsent one.
  write(key(tripId, 'marks'), [...pendingMarks(tripId).filter((x) => !(x.studentId === m.studentId && x.kind === m.kind)), m]);
}

const MAX_POINTS = 600;
export function queuePoint(tripId: string, p: GpsPoint) {
  write(key(tripId, 'points'), [...read<GpsPoint[]>(key(tripId, 'points'), []), p].slice(-MAX_POINTS));
}

const busy = new Set<string>();
/** Sends queued marks and points. Returns 'ended' when the server says the trip is over. */
export async function flushTrip(tripId: string): Promise<{ sentMarks: number; pending: number; ended: boolean }> {
  if (busy.has(tripId) || (typeof navigator !== 'undefined' && !navigator.onLine)) return { sentMarks: 0, pending: pendingMarks(tripId).length, ended: false };
  busy.add(tripId);
  let sentMarks = 0;
  let ended = false;
  try {
    const marks = pendingMarks(tripId);
    for (let i = 0; i < marks.length; i += 200) {
      const batch = marks.slice(i, i + 200);
      try {
        await api(`/transport/trips/${tripId}/boarding`, { method: 'POST', body: { events: batch } });
        sentMarks += batch.length;
      } catch (e) {
        // A rejected batch (student moved off the route, bad time) is dropped, not retried forever.
        if (!(e instanceof ApiError && [400, 404, 409, 422].includes(e.status))) throw e;
      }
      write(key(tripId, 'marks'), pendingMarks(tripId).filter((x) => !batch.some((b) => b.studentId === x.studentId && b.kind === x.kind && b.at === x.at)));
    }
    const points = read<GpsPoint[]>(key(tripId, 'points'), []);
    for (let i = 0; i < points.length && !ended; i += 200) {
      const batch = points.slice(i, i + 200);
      try {
        await api(`/transport/trips/${tripId}/locations`, { method: 'POST', body: { points: batch } });
      } catch (e) {
        if (e instanceof ApiError && e.code === 'CONFLICT') ended = true;
        else if (!(e instanceof ApiError && [400, 404, 409, 422].includes(e.status))) throw e;
      }
      write(key(tripId, 'points'), read<GpsPoint[]>(key(tripId, 'points'), []).filter((x) => !batch.some((b) => b.at === x.at)));
    }
    if (ended) write(key(tripId, 'points'), []);
  } catch (e) {
    if (!(e instanceof ApiError && e.code === 'NETWORK')) throw e;
  } finally {
    busy.delete(tripId);
  }
  return { sentMarks, pending: pendingMarks(tripId).length, ended };
}
