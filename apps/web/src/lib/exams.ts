export interface ExamRow { id: string; name: string; order: number; weightage: number; maxMarks: number; schedulePublishedAt: string | null }
export interface TermRow { id: string; name: string; order: number; weightage: number; exams: ExamRow[] }
export interface Scheme { id: string; name: string; preset: string | null; blocks: string[]; gradeScale: { name: string; bands: Array<{ min: number; max: number; grade: string }> } | null; classIds: string[]; terms: TermRow[] }
export interface Schemes { schemes: Scheme[]; classes: Array<{ id: string; name: string; stream: string }> }
export interface Preset { key: string; name: string; classes: string[] }

/** Every exam with its scheme and term, in order (for pickers). */
export function allExams(s: Schemes | undefined) {
  return (s?.schemes ?? []).flatMap((sc) => sc.terms.flatMap((t) => t.exams.map((e) => ({ ...e, termId: t.id, termName: t.name, schemeId: sc.id, schemeName: sc.name, classIds: sc.classIds }))));
}

export function allTerms(s: Schemes | undefined) {
  return (s?.schemes ?? []).flatMap((sc) => sc.terms.map((t) => ({ id: t.id, name: t.name, schemeName: sc.name, classIds: sc.classIds })));
}

export const MARK_CODES = ['AB', 'EX', 'ML'] as const;

/** Parses a grid cell: a number (halves allowed) or a code; null when empty; 'bad' when invalid. */
export function parseCell(raw: string): { value: number | null; code: (typeof MARK_CODES)[number] | null } | 'bad' {
  const v = raw.trim().toUpperCase();
  if (!v) return { value: null, code: null };
  if ((MARK_CODES as readonly string[]).includes(v)) return { value: null, code: v as (typeof MARK_CODES)[number] };
  if (v === 'A') return { value: null, code: 'AB' };
  const n = Number(v);
  if (!Number.isFinite(n) || n < 0 || Math.round(n * 2) !== n * 2) return 'bad';
  return { value: n, code: null };
}
