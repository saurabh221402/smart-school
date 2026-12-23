import { describe, expect, it } from 'vitest';
import { generateTimetable, type GenLesson } from './timetable';

const days = [1, 2, 3, 4, 5, 6];
const periodIds = ['p1', 'p2', 'p3', 'p4', 'p5', 'p6', 'p7'];

function clashFree(placed: Array<{ sectionId: string; teacherId: string | null; day: number; periodId: string }>) {
  const sec = new Set<string>();
  const tea = new Set<string>();
  for (const p of placed) {
    const s = `${p.sectionId}|${p.day}|${p.periodId}`;
    if (sec.has(s)) return false;
    sec.add(s);
    if (p.teacherId) {
      const t = `${p.teacherId}|${p.day}|${p.periodId}`;
      if (tea.has(t)) return false;
      tea.add(t);
    }
  }
  return true;
}

describe('FR-TTB-02 auto-generate', () => {
  it('builds a clash-free week for 6 sections sharing teachers, spread over days', () => {
    const subjects: Array<[string, number]> = [['ENG', 7], ['MATH', 8], ['SCI', 7], ['SST', 6], ['HIN', 6], ['COMP', 3], ['PE', 3]];
    const lessons: GenLesson[] = [];
    for (let s = 0; s < 6; s++) for (const [sub, n] of subjects) lessons.push({ sectionId: `S${s}`, subjectId: sub, teacherId: `${sub}-${s % 2}`, count: n });
    const r = generateTimetable({ days, periodIds, lessons, blocked: new Set(['MATH-0|1|p1', 'MATH-0|1|p2']), fixed: [], seed: 7 });
    expect(r.problems).toEqual([]);
    expect(r.placed).toHaveLength(6 * 40);
    expect(clashFree(r.placed)).toBe(true);
    expect(r.placed.some((p) => p.teacherId === 'MATH-0' && p.day === 1 && (p.periodId === 'p1' || p.periodId === 'p2'))).toBe(false);
    // ENG (7 a week over 6 days) never more than twice a day.
    const engDay = new Map<string, number>();
    for (const p of r.placed.filter((x) => x.subjectId === 'ENG')) engDay.set(`${p.sectionId}|${p.day}`, (engDay.get(`${p.sectionId}|${p.day}`) ?? 0) + 1);
    expect(Math.max(...engDay.values())).toBeLessThanOrEqual(2);
  });

  it('explains instead of building when there is not enough room', () => {
    const over = generateTimetable({ days: [1], periodIds: ['p1', 'p2'], lessons: [{ sectionId: 'A', subjectId: 'M', teacherId: 'T', count: 3 }], blocked: new Set(), fixed: [] });
    expect(over.placed).toEqual([]);
    expect(over.problems).toEqual(expect.arrayContaining([{ kind: 'section_overfull', sectionId: 'A', needed: 3, available: 2 }]));
    const busy = generateTimetable({ days: [1], periodIds: ['p1', 'p2'], lessons: [{ sectionId: 'A', subjectId: 'M', teacherId: 'T', count: 2 }, { sectionId: 'B', subjectId: 'M', teacherId: 'T', count: 1 }], blocked: new Set(), fixed: [] });
    expect(busy.problems).toEqual([{ kind: 'teacher_overloaded', teacherId: 'T', needed: 3, available: 2 }]);
  });

  it('keeps fixed cells and is repeatable for a seed', () => {
    const lessons: GenLesson[] = [{ sectionId: 'A', subjectId: 'M', teacherId: 'T', count: 2 }];
    const fixed = [{ sectionId: 'A', day: 1, periodId: 'p1', teacherId: 'X' }];
    const a = generateTimetable({ days: [1], periodIds: ['p1', 'p2', 'p3'], lessons, blocked: new Set(), fixed, seed: 3 });
    const b = generateTimetable({ days: [1], periodIds: ['p1', 'p2', 'p3'], lessons, blocked: new Set(), fixed, seed: 3 });
    expect(a).toEqual(b);
    expect(a.placed.map((p) => p.periodId).sort()).toEqual(['p2', 'p3']);
  });
});
