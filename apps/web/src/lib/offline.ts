'use client';

import type { MarkAttendance } from '@smartschool/contracts';
import { api } from './api';

/**
 * FR-ATT-02 offline attendance: the roster is kept on the phone, saves made without a network
 * are queued with the time they were made, and sent when the connection returns. The server
 * applies last-write-wins and records conflicts.
 */
const QUEUE_KEY = 'ss.attendanceQueue';
export interface QueuedMark { sectionId: string; date: string; slot?: string; body: MarkAttendance; clientMarkedAt: string }
const same = (a: QueuedMark, b: QueuedMark) => a.sectionId === b.sectionId && a.date === b.date && (a.slot ?? 'day') === (b.slot ?? 'day');

const read = <T,>(key: string): T | null => {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : null;
  } catch {
    return null;
  }
};

export const rosterKey = (sectionId: string, date: string, slot = 'day') => `ss.roster.${sectionId}.${date}${slot === 'day' ? '' : `.${slot}`}`;
export function cacheRoster(sectionId: string, date: string, data: unknown, slot = 'day') {
  try {
    localStorage.setItem(rosterKey(sectionId, date, slot), JSON.stringify(data));
  } catch {
    /* storage full: offline copy is best effort */
  }
}
export const cachedRoster = <T,>(sectionId: string, date: string, slot = 'day') => read<T>(rosterKey(sectionId, date, slot));

export const queuedMarks = () => read<QueuedMark[]>(QUEUE_KEY) ?? [];
export function queueMark(m: QueuedMark) {
  // One pending save per section and day: the latest replaces the earlier one.
  const rest = queuedMarks().filter((q) => !same(q, m));
  localStorage.setItem(QUEUE_KEY, JSON.stringify([...rest, m]));
}

let flushing = false;
export async function flushMarks(): Promise<{ sent: number; conflicts: number }> {
  if (flushing || typeof navigator !== 'undefined' && !navigator.onLine) return { sent: 0, conflicts: 0 };
  flushing = true;
  let sent = 0;
  let conflicts = 0;
  try {
    for (const m of queuedMarks()) {
      try {
        const r = await api<{ conflict?: boolean }>(`/attendance/sections/${m.sectionId}?date=${m.date}${m.slot && m.slot !== 'day' ? `&slot=${m.slot}` : ''}`, { method: 'PUT', body: { ...m.body, clientMarkedAt: m.clientMarkedAt } });
        if (r.conflict) conflicts++;
        else sent++;
      } catch (e) {
        if ((e as { code?: string }).code === 'NETWORK') break; // still offline: keep the rest
      }
      localStorage.setItem(QUEUE_KEY, JSON.stringify(queuedMarks().filter((q) => !same(q, m))));
    }
  } finally {
    flushing = false;
  }
  return { sent, conflicts };
}
