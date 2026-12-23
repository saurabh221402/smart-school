import { z } from 'zod';
import { zId } from './common';

const hhmm = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);

/** FR-TTB-01 bell schedule: ordered periods; days are ISO weekdays (1 = Monday … 6 = Saturday). */
export const zBellSchedule = z.object({
  name: z.string().trim().min(1).max(60).default('Regular'),
  days: z.array(z.number().int().min(1).max(7)).min(1).max(7),
  periods: z.array(z.object({ name: z.string().trim().min(1).max(30), startTime: hhmm, endTime: hhmm, isBreak: z.boolean().default(false) })).min(1).max(16),
});

export const zSlotSet = z.object({
  day: z.number().int().min(1).max(7),
  periodId: zId,
  subjectId: zId.nullable().optional(),
  teacherMembershipId: zId.nullable().optional(),
  room: z.string().trim().max(30).nullable().optional(),
});

/** FR-HW-01 homework fields (sent as multipart fields alongside attachments). */
export const zHomework = z.object({
  sectionId: zId,
  subjectId: zId,
  title: z.string().trim().min(2).max(150),
  details: z.string().trim().max(3000).optional(),
  dueOn: z.iso.date(),
  allowSubmission: z.coerce.boolean().default(true),
});

export const zSubmissionCheck = z.object({ status: z.enum(['checked', 'redo']), remark: z.string().trim().max(500).optional() });

// ───────────── FR-TTB-02 auto-generate ─────────────

export const zRequirements = z.object({
  subjects: z.array(z.object({ subjectId: zId, periodsPerWeek: z.number().int().min(0).max(20) })).max(30),
});
export const zAvailability = z.object({
  /** Periods the teacher cannot teach. */
  blocked: z.array(z.object({ day: z.number().int().min(1).max(7), periodId: zId })).max(100),
});
export const zGenerate = z.object({ sectionIds: z.array(zId).max(200).default([]), keepExisting: z.boolean().default(false), seed: z.number().int().min(0).max(1_000_000).default(1) });
export const zApplyTimetable = z.object({
  sectionIds: z.array(zId).min(1).max(200),
  slots: z.array(z.object({ sectionId: zId, day: z.number().int().min(1).max(7), periodId: zId, subjectId: zId, teacherMembershipId: zId.nullable() })).max(6000),
});

export interface GenLesson { sectionId: string; subjectId: string; teacherId: string | null; count: number }
export interface GenInput {
  days: number[];
  periodIds: string[];
  lessons: GenLesson[];
  /** `${teacherId}|${day}|${periodId}` the teacher cannot take. */
  blocked: Set<string>;
  /** Cells already taken (kept from the current timetable): section and teacher. */
  fixed: Array<{ sectionId: string; day: number; periodId: string; teacherId: string | null }>;
  seed?: number;
}
export interface GenPlaced { sectionId: string; subjectId: string; teacherId: string | null; day: number; periodId: string }
export type GenProblem =
  | { kind: 'section_overfull'; sectionId: string; needed: number; available: number }
  | { kind: 'teacher_overloaded'; teacherId: string; needed: number; available: number }
  | { kind: 'unplaced'; sectionId: string; subjectId: string; teacherId: string | null; missing: number };

/** Small deterministic PRNG so the same inputs and seed give the same draft. */
function rng(seed: number) {
  let s = seed >>> 0 || 1;
  return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32);
}

/**
 * FR-TTB-02 draft timetable. Checks capacity first (and explains), then places the most
 * constrained lessons first, spreading each subject over the week (at most ceil(n/days) a day),
 * never double-booking a section or teacher and honouring blocked periods. When a lesson finds no
 * free cell it tries to move one lesson of the same section elsewhere (one-step repair).
 */
export function generateTimetable(input: GenInput): { placed: GenPlaced[]; problems: GenProblem[] } {
  const { days, periodIds, blocked } = input;
  const rand = rng(input.seed ?? 1);
  const cells = days.flatMap((day) => periodIds.map((periodId) => ({ day, periodId })));
  const key = (a: string, d: number, p: string) => `${a}|${d}|${p}`;
  const sectionBusy = new Set<string>();
  const teacherBusy = new Set<string>();
  for (const f of input.fixed) {
    sectionBusy.add(key(f.sectionId, f.day, f.periodId));
    if (f.teacherId) teacherBusy.add(key(f.teacherId, f.day, f.periodId));
  }
  const problems: GenProblem[] = [];
  // Capacity checks: a clear reason beats a half-built timetable.
  const bySection = new Map<string, number>();
  const byTeacher = new Map<string, number>();
  for (const l of input.lessons) {
    bySection.set(l.sectionId, (bySection.get(l.sectionId) ?? 0) + l.count);
    if (l.teacherId) byTeacher.set(l.teacherId, (byTeacher.get(l.teacherId) ?? 0) + l.count);
  }
  for (const [sectionId, needed] of bySection) {
    const available = cells.filter((c) => !sectionBusy.has(key(sectionId, c.day, c.periodId))).length;
    if (needed > available) problems.push({ kind: 'section_overfull', sectionId, needed, available });
  }
  for (const [teacherId, needed] of byTeacher) {
    const available = cells.filter((c) => !blocked.has(key(teacherId, c.day, c.periodId)) && !teacherBusy.has(key(teacherId, c.day, c.periodId))).length;
    if (needed > available) problems.push({ kind: 'teacher_overloaded', teacherId, needed, available });
  }
  if (problems.length) return { placed: [], problems };

  // One unit per lesson period, hardest first: busy teachers, then subjects with many periods.
  const units = input.lessons.flatMap((l) => Array.from({ length: l.count }, () => l));
  const teacherLoad = (t: string | null) => (t ? (byTeacher.get(t) ?? 0) : 0);
  units.sort((a, b) => teacherLoad(b.teacherId) - teacherLoad(a.teacherId) || b.count - a.count || (rand() < 0.5 ? -1 : 1));
  const placed: GenPlaced[] = [];
  const perDay = new Map<string, number>(); // section|subject|day
  const pdKey = (l: { sectionId: string; subjectId: string }, d: number) => `${l.sectionId}|${l.subjectId}|${d}`;
  const free = (l: { sectionId: string; teacherId: string | null }, d: number, p: string) =>
    !sectionBusy.has(key(l.sectionId, d, p)) && (!l.teacherId || (!teacherBusy.has(key(l.teacherId, d, p)) && !blocked.has(key(l.teacherId, d, p))));
  const put = (l: GenLesson, d: number, p: string) => {
    sectionBusy.add(key(l.sectionId, d, p));
    if (l.teacherId) teacherBusy.add(key(l.teacherId, d, p));
    perDay.set(pdKey(l, d), (perDay.get(pdKey(l, d)) ?? 0) + 1);
    placed.push({ sectionId: l.sectionId, subjectId: l.subjectId, teacherId: l.teacherId, day: d, periodId: p });
  };
  const take = (g: GenPlaced) => {
    sectionBusy.delete(key(g.sectionId, g.day, g.periodId));
    if (g.teacherId) teacherBusy.delete(key(g.teacherId, g.day, g.periodId));
    perDay.set(pdKey(g, g.day), (perDay.get(pdKey(g, g.day)) ?? 1) - 1);
    placed.splice(placed.indexOf(g), 1);
  };
  const candidates = (l: GenLesson, strictSpread: boolean) => {
    const cap = Math.ceil(l.count / days.length);
    return cells
      .filter((c) => free(l, c.day, c.periodId) && (!strictSpread || (perDay.get(pdKey(l, c.day)) ?? 0) < cap))
      // Prefer days with the fewest lessons of this subject, then earlier periods for core subjects, then shuffle.
      .map((c) => ({ c, score: (perDay.get(pdKey(l, c.day)) ?? 0) * 100 + periodIds.indexOf(c.periodId) + rand() * 3 }))
      .sort((a, b) => a.score - b.score)
      .map((x) => x.c);
  };
  const missing = new Map<GenLesson, number>();
  for (const u of units) {
    const spot = candidates(u, true)[0] ?? candidates(u, false)[0];
    if (spot) {
      put(u, spot.day, spot.periodId);
      continue;
    }
    // Repair: free a cell this lesson could use by moving another lesson of the section elsewhere.
    let repaired = false;
    for (const c of cells) {
      if (u.teacherId && (teacherBusy.has(key(u.teacherId, c.day, c.periodId)) || blocked.has(key(u.teacherId, c.day, c.periodId)))) continue;
      const other = placed.find((g) => g.sectionId === u.sectionId && g.day === c.day && g.periodId === c.periodId);
      if (!other) continue;
      const otherLesson = input.lessons.find((l) => l.sectionId === other.sectionId && l.subjectId === other.subjectId)!;
      take(other);
      const alt = candidates(otherLesson, false).find((x) => !(x.day === c.day && x.periodId === c.periodId));
      if (alt) {
        put(otherLesson, alt.day, alt.periodId);
        put(u, c.day, c.periodId);
        repaired = true;
        break;
      }
      put(otherLesson, other.day, other.periodId);
    }
    if (!repaired) missing.set(u, (missing.get(u) ?? 0) + 1);
  }
  for (const [l, n] of missing) problems.push({ kind: 'unplaced', sectionId: l.sectionId, subjectId: l.subjectId, teacherId: l.teacherId, missing: n });
  return { placed, problems };
}
