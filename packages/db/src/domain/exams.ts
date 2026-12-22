import { attendancePct, type AttendanceStatus, cumulativePercent, type GradeBand, type MarkCode, type MarkInput, termResult } from '@smartschool/contracts';
import type { Tx } from '../context';

export interface StudentTermResult {
  studentId: string;
  name: string;
  admissionNo: string;
  rollNo: number | null;
  sectionId: string;
  subjects: Array<{
    subjectId: string;
    code: string;
    name: string;
    nameHi: string | null;
    percent: number | null;
    grade: string | null;
    exams: Array<{ examId: string; value: number | null; code: MarkCode | null; maxMarks: number }>;
  }>;
  percent: number | null;
  grade: string | null;
  /** Weighted over this term and earlier terms (FR-EXM-05 cumulative). */
  cumulative: number | null;
  cumulativeGrade: string | null;
  coScholastic: Array<{ subjectId: string; name: string; grade: string | null }>;
  remarks: Record<string, string>;
  attendance: { present: number; total: number; pct: number | null };
}

export interface TermResults {
  term: { id: string; name: string; order: number; weightage: number };
  scheme: { id: string; name: string; blocks: string[] };
  exams: Array<{ id: string; name: string; termId: string; weightage: number; order: number }>;
  classId: string;
  className: string;
  bands: GradeBand[];
  students: StudentTermResult[];
}

/**
 * Computes the term results of every active student in the given sections (one class) from
 * marks, co-scholastic grades, remarks and attendance. Pure reads inside the caller's RLS
 * transaction, shared by the API (preview, analysis, parent view) and the worker (report cards).
 */
export async function termResults(tx: Tx, args: { termId: string; classId: string; sectionIds?: string[]; studentIds?: string[] }): Promise<TermResults> {
  const term = await tx.term.findUniqueOrThrow({ where: { id: args.termId }, include: { scheme: { include: { terms: { orderBy: { order: 'asc' } }, exams: { orderBy: [{ order: 'asc' }] } } } } });
  const scheme = term.scheme;
  const [scale, cls] = await Promise.all([
    tx.gradeScale.findUniqueOrThrow({ where: { id: scheme.gradeScaleId } }),
    tx.class.findUniqueOrThrow({ where: { id: args.classId }, include: { subjects: { include: { subject: true } } } }),
  ]);
  const bands = scale.bands as unknown as GradeBand[];
  const scholastic = cls.subjects.filter((cs) => cs.subject.type !== 'co_scholastic' && !cs.subject.archivedAt).map((cs) => cs.subject).sort((a, b) => a.code.localeCompare(b.code));
  const coSubjects = cls.subjects.filter((cs) => cs.subject.type === 'co_scholastic' && !cs.subject.archivedAt).map((cs) => cs.subject);

  const enrolments = await tx.enrolment.findMany({
    where: { section: { classId: args.classId }, status: 'active', ...(args.sectionIds ? { sectionId: { in: args.sectionIds } } : {}), ...(args.studentIds ? { studentId: { in: args.studentIds } } : {}) },
    include: { student: { select: { id: true, firstName: true, lastName: true, admissionNo: true } } },
    orderBy: [{ sectionId: 'asc' }, { rollNo: 'asc' }, { student: { firstName: 'asc' } }],
  });
  const studentIds = enrolments.map((e) => e.studentId);
  const examIds = scheme.exams.map((e) => e.id);
  const examSubjects = await tx.examSubject.findMany({ where: { examId: { in: examIds }, classId: args.classId } });
  const esById = new Map(examSubjects.map((es) => [es.id, es]));
  const [marks, co, remarks, attendance] = await Promise.all([
    studentIds.length ? tx.mark.findMany({ where: { examSubjectId: { in: examSubjects.map((e) => e.id) }, studentId: { in: studentIds } } }) : [],
    studentIds.length ? tx.coScholasticGrade.findMany({ where: { termId: term.id, studentId: { in: studentIds } } }) : [],
    studentIds.length ? tx.remark.findMany({ where: { termId: term.id, studentId: { in: studentIds } } }) : [],
    studentIds.length
      ? tx.attendanceMark.groupBy({ by: ['studentId', 'status'], where: { studentId: { in: studentIds }, session: { academicYearId: scheme.academicYearId } }, _count: { _all: true } })
      : [],
  ]);

  const marksByStudent = new Map<string, MarkInput[]>();
  for (const mk of marks) {
    const es = esById.get(mk.examSubjectId);
    if (!es) continue;
    const list = marksByStudent.get(mk.studentId) ?? [];
    list.push({ examId: es.examId, subjectId: es.subjectId, maxMarks: es.maxMarks, value: mk.value === null ? null : Number(mk.value), code: mk.code as MarkCode | null });
    marksByStudent.set(mk.studentId, list);
  }
  const examWeights = scheme.exams.map((e) => ({ id: e.id, termId: e.termId, weightage: e.weightage }));
  const subjectIds = scholastic.map((s) => s.id);
  const earlierTerms = scheme.terms.filter((t) => t.order <= term.order);

  const students: StudentTermResult[] = enrolments.map((en) => {
    const sm = marksByStudent.get(en.studentId) ?? [];
    const r = termResult(term.id, examWeights, subjectIds, sm, bands);
    const cumulative = cumulativePercent(earlierTerms.map((t) => ({ weightage: t.weightage, percent: t.id === term.id ? r.percent : termResult(t.id, examWeights, subjectIds, sm, bands).percent })));
    const counts: Partial<Record<AttendanceStatus, number>> = {};
    for (const a of attendance) if (a.studentId === en.studentId) counts[a.status as AttendanceStatus] = a._count._all;
    const total = Object.values(counts).reduce((s, n) => s + (n ?? 0), 0);
    const present = (counts.present ?? 0) + (counts.late ?? 0) + (counts.half_day ?? 0);
    return {
      studentId: en.studentId,
      name: [en.student.firstName, en.student.lastName].filter(Boolean).join(' '),
      admissionNo: en.student.admissionNo,
      rollNo: en.rollNo,
      sectionId: en.sectionId,
      subjects: r.subjects.map((s) => {
        const sub = scholastic.find((x) => x.id === s.subjectId)!;
        return { ...s, code: sub.code, name: sub.name, nameHi: sub.nameHi };
      }),
      percent: r.percent,
      grade: r.grade,
      cumulative,
      cumulativeGrade: cumulative === null ? null : (bands.find((b) => cumulative >= b.min && cumulative <= b.max)?.grade ?? null),
      coScholastic: coSubjects.map((s) => ({ subjectId: s.id, name: s.name, grade: co.find((g) => g.studentId === en.studentId && g.subjectId === s.id)?.grade ?? null })),
      remarks: Object.fromEntries(remarks.filter((x) => x.studentId === en.studentId).map((x) => [x.kind, x.text])),
      attendance: { present, total, pct: attendancePct(counts) },
    };
  });

  return {
    term: { id: term.id, name: term.name, order: term.order, weightage: term.weightage },
    scheme: { id: scheme.id, name: scheme.name, blocks: scheme.blocks },
    exams: scheme.exams.filter((e) => e.termId === term.id).map((e) => ({ id: e.id, name: e.name, termId: e.termId, weightage: e.weightage, order: e.order })),
    classId: cls.id,
    className: cls.name,
    bands,
    students,
  };
}
