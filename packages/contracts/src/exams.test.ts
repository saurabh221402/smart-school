import { describe, expect, it } from 'vitest';
import { CBSE_8_POINT, cumulativePercent, gradeFor, SCHEME_PRESETS, subjectTermPercent, termResult, type MarkInput } from './exams';

const exams = [
  { id: 'pt1', termId: 't1', weightage: 10 },
  { id: 'nb', termId: 't1', weightage: 10 },
  { id: 'hy', termId: 't1', weightage: 80 },
];
const m = (examId: string, value: number | null, maxMarks: number, code: MarkInput['code'] = null, subjectId = 'math'): MarkInput => ({ examId, subjectId, maxMarks, value, code });

describe('FR-EXM-01 presets and grades', () => {
  it('every preset has term weights and exam weights summing to 100', () => {
    for (const p of SCHEME_PRESETS) {
      expect(p.terms.reduce((s, t) => s + t.weightage, 0)).toBe(100);
      for (const t of p.terms) expect(t.exams.reduce((s, e) => s + e.weightage, 0)).toBe(100);
    }
  });

  it('maps percentages to CBSE 8-point grades at the boundaries', () => {
    expect(gradeFor(100, CBSE_8_POINT)?.grade).toBe('A1');
    expect(gradeFor(91, CBSE_8_POINT)?.grade).toBe('A1');
    expect(gradeFor(90.99, CBSE_8_POINT)?.grade).toBe('A2');
    expect(gradeFor(33, CBSE_8_POINT)?.grade).toBe('D');
    expect(gradeFor(32.5, CBSE_8_POINT)?.grade).toBe('E');
    expect(gradeFor(0, CBSE_8_POINT)?.grade).toBe('E');
  });
});

describe('FR-EXM-05 result computation', () => {
  it('weights exams by weightage after scaling to max marks', () => {
    // 15/20 → 75% × 10 + 5/5 → 100% × 10 + 60/80 → 75% × 80 = 7.5 + 10 + 60 = 77.5
    expect(subjectTermPercent(exams, [m('pt1', 15, 20), m('nb', 5, 5), m('hy', 60, 80)], 'math')).toBe(77.5);
  });

  it('absent counts as zero; exempt and medical are left out and the rest renormalised', () => {
    expect(subjectTermPercent(exams, [m('pt1', 20, 20), m('nb', 5, 5), m('hy', null, 80, 'AB')], 'math')).toBe(20);
    expect(subjectTermPercent(exams, [m('pt1', 20, 20), m('nb', 5, 5), m('hy', null, 80, 'ML')], 'math')).toBe(100);
    expect(subjectTermPercent(exams, [m('pt1', null, 20, 'EX')], 'math')).toBeNull();
  });

  it('ignores exams not entered yet and never exceeds the maximum', () => {
    expect(subjectTermPercent(exams, [m('hy', 90, 80)], 'math')).toBe(100);
  });

  it('term result averages subjects and grades the total', () => {
    const r = termResult('t1', exams, ['math', 'eng'], [m('hy', 72, 80), m('hy', 40, 80, null, 'eng')], CBSE_8_POINT);
    expect(r.subjects.map((s) => [s.subjectId, s.percent, s.grade])).toEqual([['math', 90, 'A2'], ['eng', 50, 'C2']]);
    expect(r.percent).toBe(70);
    expect(r.grade).toBe('B2');
  });

  it('cumulative result weights terms and skips terms without data', () => {
    expect(cumulativePercent([{ weightage: 50, percent: 80 }, { weightage: 50, percent: 60 }])).toBe(70);
    expect(cumulativePercent([{ weightage: 40, percent: 80 }, { weightage: 60, percent: null }])).toBe(80);
    expect(cumulativePercent([{ weightage: 40, percent: null }])).toBeNull();
  });
});
