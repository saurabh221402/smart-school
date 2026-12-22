import { z } from 'zod';
import { zId } from './common';

/**
 * Exams and report cards (FR-EXM-01..07). Pure rules shared by the API, worker and web:
 * presets, grade bands and result computation. [ASSUMPTION] CBSE formats per PRD 8.12;
 * schools copy a preset and edit weightages/max marks to match their practice.
 */

export interface GradeBand {
  min: number; // inclusive, percent
  max: number; // inclusive, percent
  grade: string;
  point?: number;
  label?: string;
}

export const CBSE_8_POINT: GradeBand[] = [
  { min: 91, max: 100, grade: 'A1', point: 10 },
  { min: 81, max: 90.99, grade: 'A2', point: 9 },
  { min: 71, max: 80.99, grade: 'B1', point: 8 },
  { min: 61, max: 70.99, grade: 'B2', point: 7 },
  { min: 51, max: 60.99, grade: 'C1', point: 6 },
  { min: 41, max: 50.99, grade: 'C2', point: 5 },
  { min: 33, max: 40.99, grade: 'D', point: 4 },
  { min: 0, max: 32.99, grade: 'E', point: 0, label: 'Needs improvement' },
];

export const CO_SCHOLASTIC_3_POINT: GradeBand[] = [
  { min: 67, max: 100, grade: 'A', label: 'Outstanding' },
  { min: 34, max: 66.99, grade: 'B', label: 'Very good' },
  { min: 0, max: 33.99, grade: 'C', label: 'Fair' },
];

export const CO_SCHOLASTIC_GRADES = ['A', 'B', 'C'] as const;

export interface PresetExam {
  name: string;
  weightage: number;
  maxMarks: number;
}
export interface PresetTerm {
  name: string;
  weightage: number;
  exams: PresetExam[];
}
export interface SchemePreset {
  key: string;
  name: string;
  /** Class names the preset suits (by `classes.name`). */
  classes: string[];
  terms: PresetTerm[];
  blocks: string[];
}

export const SCHEME_PRESETS: SchemePreset[] = [
  {
    key: 'cbse_1_8',
    name: 'CBSE Classes 1–8',
    classes: ['1', '2', '3', '4', '5', '6', '7', '8'],
    blocks: ['self_assessment'],
    terms: [
      { name: 'Term 1', weightage: 50, exams: [
        { name: 'Periodic Test 1', weightage: 10, maxMarks: 20 },
        { name: 'Notebook', weightage: 5, maxMarks: 5 },
        { name: 'Subject Enrichment', weightage: 5, maxMarks: 5 },
        { name: 'Half-yearly', weightage: 80, maxMarks: 80 },
      ] },
      { name: 'Term 2', weightage: 50, exams: [
        { name: 'Periodic Test 2', weightage: 10, maxMarks: 20 },
        { name: 'Notebook', weightage: 5, maxMarks: 5 },
        { name: 'Subject Enrichment', weightage: 5, maxMarks: 5 },
        { name: 'Annual', weightage: 80, maxMarks: 80 },
      ] },
    ],
  },
  {
    key: 'cbse_9_10',
    name: 'CBSE Classes 9–10',
    classes: ['9', '10'],
    blocks: [],
    terms: [
      { name: 'Term 1', weightage: 40, exams: [
        { name: 'Periodic Test 1', weightage: 10, maxMarks: 40 },
        { name: 'Internal Assessment', weightage: 10, maxMarks: 20 },
        { name: 'Half-yearly', weightage: 80, maxMarks: 80 },
      ] },
      { name: 'Term 2', weightage: 60, exams: [
        { name: 'Periodic Test 2', weightage: 10, maxMarks: 40 },
        { name: 'Internal Assessment', weightage: 10, maxMarks: 20 },
        { name: 'Pre-board / Annual', weightage: 80, maxMarks: 80 },
      ] },
    ],
  },
  {
    key: 'cbse_11_12',
    name: 'CBSE Classes 11–12',
    classes: ['11', '12'],
    blocks: [],
    terms: [
      { name: 'Term 1', weightage: 40, exams: [
        { name: 'Unit Test 1', weightage: 20, maxMarks: 25 },
        { name: 'Half-yearly', weightage: 80, maxMarks: 70 },
      ] },
      { name: 'Term 2', weightage: 60, exams: [
        { name: 'Unit Test 2', weightage: 20, maxMarks: 25 },
        { name: 'Annual', weightage: 80, maxMarks: 70 },
      ] },
    ],
  },
];

export function gradeFor(percent: number, bands: GradeBand[]): GradeBand | null {
  const p = Math.round(percent * 100) / 100;
  return bands.find((b) => p >= b.min && p <= b.max) ?? null;
}

export const MARK_CODES = ['AB', 'EX', 'ML'] as const;
export type MarkCode = (typeof MARK_CODES)[number];

export interface MarkInput {
  examId: string;
  subjectId: string;
  maxMarks: number;
  value: number | null;
  code: MarkCode | null;
}

export interface ExamWeight {
  id: string;
  termId: string;
  weightage: number;
}

export interface SubjectTermResult {
  subjectId: string;
  /** 0–100, null when every exam of the term was exempt/not entered. */
  percent: number | null;
  grade: string | null;
  /** Per exam: raw value as entered (or code) and max marks. */
  exams: Array<{ examId: string; value: number | null; code: MarkCode | null; maxMarks: number }>;
}

const round2 = (n: number) => Math.round(n * 100) / 100;

/**
 * Term score of one subject: Σ(mark/max × exam weight) over exams that count, renormalised when
 * some are exempt (EX/ML) or not yet entered. Absent (AB) counts as zero.
 */
export function subjectTermPercent(exams: ExamWeight[], marks: MarkInput[], subjectId: string): number | null {
  let earned = 0;
  let weight = 0;
  for (const e of exams) {
    const m = marks.find((x) => x.examId === e.id && x.subjectId === subjectId);
    if (!m || m.code === 'EX' || m.code === 'ML' || (m.value === null && m.code !== 'AB')) continue;
    const value = m.code === 'AB' ? 0 : (m.value ?? 0);
    earned += (Math.min(value, m.maxMarks) / m.maxMarks) * e.weightage;
    weight += e.weightage;
  }
  return weight > 0 ? round2((earned / weight) * 100) : null;
}

export interface TermResult {
  subjects: SubjectTermResult[];
  percent: number | null;
  grade: string | null;
}

export function termResult(termId: string, exams: ExamWeight[], subjectIds: string[], marks: MarkInput[], bands: GradeBand[]): TermResult {
  const termExams = exams.filter((e) => e.termId === termId);
  const subjects: SubjectTermResult[] = subjectIds.map((subjectId) => {
    const percent = subjectTermPercent(termExams, marks, subjectId);
    return {
      subjectId,
      percent,
      grade: percent === null ? null : (gradeFor(percent, bands)?.grade ?? null),
      exams: termExams.map((e) => {
        const m = marks.find((x) => x.examId === e.id && x.subjectId === subjectId);
        return { examId: e.id, value: m?.value ?? null, code: m?.code ?? null, maxMarks: m?.maxMarks ?? 0 };
      }),
    };
  });
  const counted = subjects.filter((s) => s.percent !== null);
  const percent = counted.length ? round2(counted.reduce((s, x) => s + x.percent!, 0) / counted.length) : null;
  return { subjects, percent, grade: percent === null ? null : (gradeFor(percent, bands)?.grade ?? null) };
}

/** Final (cumulative) result: term percents weighted by term weightage, renormalised over terms with data. */
export function cumulativePercent(terms: Array<{ weightage: number; percent: number | null }>): number | null {
  let earned = 0;
  let weight = 0;
  for (const t of terms) {
    if (t.percent === null) continue;
    earned += t.percent * t.weightage;
    weight += t.weightage;
  }
  return weight > 0 ? round2(earned / weight) : null;
}

// ───────────── API schemas ─────────────

export const zGradeBand = z.object({ min: z.number().min(0).max(100), max: z.number().min(0).max(100), grade: z.string().trim().min(1).max(10), point: z.number().optional(), label: z.string().max(40).optional() });

export const zSchemeFromPreset = z.object({
  preset: z.enum(SCHEME_PRESETS.map((p) => p.key) as [string, ...string[]]),
  name: z.string().trim().min(2).max(80).optional(),
  classIds: z.array(zId).min(1).max(40),
});

export const zSchemeUpdate = z.object({
  name: z.string().trim().min(2).max(80).optional(),
  blocks: z.array(z.enum(['self_assessment', 'peer_feedback'])).optional(),
  classIds: z.array(zId).max(40).optional(),
  terms: z
    .array(
      z.object({
        id: zId,
        name: z.string().trim().min(1).max(40),
        weightage: z.number().int().min(0).max(100),
        exams: z.array(z.object({ id: zId, name: z.string().trim().min(1).max(60), weightage: z.number().int().min(0).max(100), maxMarks: z.number().int().min(1).max(1000) })),
      }),
    )
    .optional(),
});

export const zDateSheet = z.object({
  classId: zId,
  items: z
    .array(
      z.object({
        subjectId: zId,
        maxMarks: z.number().int().min(1).max(1000),
        date: z.iso.date().nullable().optional(),
        startTime: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/).nullable().optional(),
        durationMin: z.number().int().min(10).max(360).nullable().optional(),
      }),
    )
    .max(30),
});

export const zMarksSave = z.object({
  examSubjectId: zId,
  sectionId: zId,
  marks: z.array(z.object({ studentId: zId, value: z.number().min(0).max(1000).nullable(), code: z.enum(MARK_CODES).nullable() })).max(200),
  submit: z.boolean().default(false),
});

export const zCoScholasticSave = z.object({
  sectionId: zId,
  grades: z.array(z.object({ studentId: zId, subjectId: zId, grade: z.enum(CO_SCHOLASTIC_GRADES).nullable() })).max(2000),
});

export const zRemarksSave = z.object({
  sectionId: zId,
  remarks: z.array(z.object({ studentId: zId, kind: z.enum(['teacher', 'self_assessment', 'peer_feedback']), text: z.string().trim().max(600) })).max(400),
});

export const zPublish = z.object({ classId: zId, holdForDues: z.boolean().default(false) });
