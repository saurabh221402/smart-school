import { Injectable } from '@nestjs/common';
import {
  CBSE_8_POINT, CO_SCHOLASTIC_3_POINT, isoDate, parseIsoDate, resolveSetting, SCHEME_PRESETS,
  type zCoScholasticSave, type zDateSheet, type zMarksSave, type zRemarksSave, type zSchemeFromPreset, type zSchemeUpdate,
} from '@smartschool/contracts';
import { enqueueMessages, guardianRecipients, settingLayers, type Tx } from '@smartschool/db';
import type { z } from 'zod';
import { AuditService } from '../../common/audit/audit.service';
import { requireBranch } from '../../common/auth/principal.decorator';
import { ScopeService } from '../../common/auth/scope.service';
import type { Principal } from '../../common/context/request-context';
import { Db } from '../../common/db/db.service';
import { AppError, notFound } from '../../common/errors/app-error';

const minutes = (hhmm: string) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5));

/** FR-EXM-01..04: assessment structure, date sheets, marks entry, co-scholastic grades and remarks. */
@Injectable()
export class ExamsService {
  constructor(private readonly db: Db, private readonly scope: ScopeService, private readonly audit: AuditService) {}

  private async currentYear(tx: Tx, p: Principal) {
    const branchId = requireBranch(p);
    const year = await tx.academicYear.findFirst({ where: { branchId, isCurrent: true } });
    if (!year) throw new AppError('NOT_FOUND', { entity: 'academic_year' });
    return year;
  }

  // ───────────── structure (FR-EXM-01) ─────────────

  presets() {
    return SCHEME_PRESETS.map((p) => ({ key: p.key, name: p.name, classes: p.classes, terms: p.terms }));
  }

  async schemes(p: Principal) {
    const tx = this.db.tx;
    const year = await this.currentYear(tx, p);
    const schemes = await tx.assessmentScheme.findMany({
      where: { academicYearId: year.id },
      include: { terms: { orderBy: { order: 'asc' }, include: { exams: { orderBy: { order: 'asc' } } } }, classes: true },
      orderBy: { createdAt: 'asc' },
    });
    const classes = await tx.class.findMany({ where: { academicYearId: year.id }, orderBy: { order: 'asc' }, select: { id: true, name: true, stream: true } });
    const scales = await tx.gradeScale.findMany({ where: { branchId: year.branchId } });
    return {
      schemes: schemes.map((s) => ({
        id: s.id, name: s.name, preset: s.preset, blocks: s.blocks,
        gradeScale: scales.find((g) => g.id === s.gradeScaleId) ?? null,
        classIds: s.classes.map((c) => c.classId),
        terms: s.terms.map((t) => ({ id: t.id, name: t.name, order: t.order, weightage: t.weightage, exams: t.exams.map((e) => ({ id: e.id, name: e.name, order: e.order, weightage: e.weightage, maxMarks: e.maxMarks, schedulePublishedAt: e.schedulePublishedAt })) })),
      })),
      classes,
    };
  }

  private async ensureScales(tx: Tx, p: Principal, branchId: string) {
    const upsert = (name: string, bands: unknown) =>
      tx.gradeScale.upsert({ where: { branchId_name: { branchId, name } }, create: { organizationId: p.organizationId, branchId, name, bands: bands as object }, update: {} });
    return { main: await upsert('CBSE 8-point', CBSE_8_POINT), co: await upsert('Co-scholastic 3-point', CO_SCHOLASTIC_3_POINT) };
  }

  /** Copies a preset into an editable scheme for the chosen classes and prepares the date-sheet rows. */
  async createFromPreset(p: Principal, input: z.infer<typeof zSchemeFromPreset>) {
    const tx = this.db.tx;
    const year = await this.currentYear(tx, p);
    if (year.status === 'closed') throw new AppError('ACADEMIC_YEAR_CLOSED');
    const preset = SCHEME_PRESETS.find((x) => x.key === input.preset)!;
    const classes = await tx.class.findMany({ where: { id: { in: input.classIds }, academicYearId: year.id }, include: { subjects: { include: { subject: true } } } });
    if (classes.length !== input.classIds.length) throw notFound('class');
    const taken = await tx.assessmentSchemeClass.findMany({ where: { classId: { in: input.classIds } } });
    if (taken.length) throw new AppError('CONFLICT', { reason: 'class_has_scheme', classIds: taken.map((t) => t.classId) });
    const scales = await this.ensureScales(tx, p, year.branchId);
    let name = input.name ?? preset.name;
    if (await tx.assessmentScheme.findUnique({ where: { academicYearId_name: { academicYearId: year.id, name } } })) name = `${name} (${new Date().toISOString().slice(0, 10)})`;
    const scheme = await tx.assessmentScheme.create({
      data: { organizationId: p.organizationId, branchId: year.branchId, academicYearId: year.id, name, preset: preset.key, gradeScaleId: scales.main.id, coScholasticScaleId: scales.co.id, blocks: preset.blocks },
    });
    await tx.assessmentSchemeClass.createMany({ data: classes.map((c) => ({ organizationId: p.organizationId, schemeId: scheme.id, classId: c.id })) });
    const examSubjectRows: Array<{ organizationId: string; branchId: string; examId: string; classId: string; subjectId: string; maxMarks: number }> = [];
    for (const [ti, t] of preset.terms.entries()) {
      const term = await tx.term.create({ data: { organizationId: p.organizationId, branchId: year.branchId, schemeId: scheme.id, name: t.name, order: ti + 1, weightage: t.weightage } });
      for (const [ei, e] of t.exams.entries()) {
        const exam = await tx.exam.create({ data: { organizationId: p.organizationId, branchId: year.branchId, schemeId: scheme.id, termId: term.id, name: e.name, order: ei + 1, weightage: e.weightage, maxMarks: e.maxMarks } });
        for (const c of classes) {
          for (const cs of c.subjects) {
            if (cs.subject.type === 'co_scholastic' || cs.subject.archivedAt) continue;
            examSubjectRows.push({ organizationId: p.organizationId, branchId: year.branchId, examId: exam.id, classId: c.id, subjectId: cs.subjectId, maxMarks: e.maxMarks });
          }
        }
      }
    }
    if (examSubjectRows.length) await tx.examSubject.createMany({ data: examSubjectRows, skipDuplicates: true });
    await this.audit.record({ action: 'exams.scheme.create', entityType: 'assessment_scheme', entityId: scheme.id, after: { preset: preset.key, classes: classes.length } });
    return { id: scheme.id };
  }

  async updateScheme(p: Principal, id: string, input: z.infer<typeof zSchemeUpdate>) {
    const tx = this.db.tx;
    const year = await this.currentYear(tx, p);
    const before = await tx.assessmentScheme.findFirst({ where: { id, academicYearId: year.id }, include: { terms: { include: { exams: true } }, classes: true } });
    if (!before) throw notFound('scheme');
    if (input.terms) {
      const termTotal = input.terms.reduce((s, t) => s + t.weightage, 0);
      if (termTotal !== 100) throw new AppError('VALIDATION_FAILED', { fields: [{ path: 'terms', message: 'errors.weightsMustTotal100' }] });
      for (const t of input.terms) {
        const bt = before.terms.find((x) => x.id === t.id);
        if (!bt) throw notFound('term');
        if (t.exams.reduce((s, e) => s + e.weightage, 0) !== 100) throw new AppError('VALIDATION_FAILED', { fields: [{ path: `terms.${t.id}`, message: 'errors.weightsMustTotal100' }] });
        await tx.term.update({ where: { id: t.id }, data: { name: t.name, weightage: t.weightage } });
        for (const e of t.exams) {
          if (!bt.exams.some((x) => x.id === e.id)) throw notFound('exam');
          await tx.exam.update({ where: { id: e.id }, data: { name: e.name, weightage: e.weightage, maxMarks: e.maxMarks } });
        }
      }
    }
    if (input.classIds) {
      const current = new Set(before.classes.map((c) => c.classId));
      const next = new Set(input.classIds);
      const removed = [...current].filter((c) => !next.has(c));
      const added = [...next].filter((c) => !current.has(c));
      if (removed.length) {
        const hasMarks = await tx.mark.count({ where: { examSubject: { classId: { in: removed }, exam: { schemeId: id } } } });
        if (hasMarks) throw new AppError('CONFLICT', { reason: 'class_has_marks' });
        await tx.examSubject.deleteMany({ where: { classId: { in: removed }, exam: { schemeId: id } } });
        await tx.assessmentSchemeClass.deleteMany({ where: { schemeId: id, classId: { in: removed } } });
      }
      if (added.length) {
        const classes = await tx.class.findMany({ where: { id: { in: added }, academicYearId: year.id }, include: { subjects: { include: { subject: true } } } });
        if (classes.length !== added.length) throw notFound('class');
        if (await tx.assessmentSchemeClass.count({ where: { classId: { in: added } } })) throw new AppError('CONFLICT', { reason: 'class_has_scheme' });
        await tx.assessmentSchemeClass.createMany({ data: added.map((classId) => ({ organizationId: p.organizationId, schemeId: id, classId })) });
        const exams = before.terms.flatMap((t) => t.exams);
        await tx.examSubject.createMany({
          data: exams.flatMap((e) => classes.flatMap((c) => c.subjects.filter((cs) => cs.subject.type !== 'co_scholastic' && !cs.subject.archivedAt).map((cs) => ({ organizationId: p.organizationId, branchId: year.branchId, examId: e.id, classId: c.id, subjectId: cs.subjectId, maxMarks: e.maxMarks })))),
          skipDuplicates: true,
        });
      }
    }
    const after = await tx.assessmentScheme.update({ where: { id }, data: { ...(input.name ? { name: input.name } : {}), ...(input.blocks ? { blocks: input.blocks } : {}) } });
    await this.audit.record({ action: 'exams.scheme.update', entityType: 'assessment_scheme', entityId: id, before: { name: before.name, blocks: before.blocks }, after: { name: after.name, blocks: after.blocks, terms: input.terms?.length, classes: input.classIds?.length } });
    return { id };
  }

  private async examInBranch(tx: Tx, p: Principal, examId: string) {
    const exam = await tx.exam.findFirst({ where: { id: examId, branchId: requireBranch(p) }, include: { scheme: { include: { classes: true } } } });
    if (!exam) throw notFound('exam');
    return exam;
  }

  // ───────────── date sheet (FR-EXM-02) ─────────────

  async dateSheet(p: Principal, examId: string, classId: string) {
    const tx = this.db.tx;
    const exam = await this.examInBranch(tx, p, examId);
    if (!exam.scheme.classes.some((c) => c.classId === classId)) throw notFound('class');
    const rows = await tx.examSubject.findMany({ where: { examId, classId }, orderBy: [{ date: 'asc' }, { startTime: 'asc' }] });
    const subjects = await tx.subject.findMany({ where: { id: { in: rows.map((r) => r.subjectId) } } });
    return {
      exam: { id: exam.id, name: exam.name, publishedAt: exam.schedulePublishedAt },
      items: rows.map((r) => ({ id: r.id, subjectId: r.subjectId, subject: subjects.find((s) => s.id === r.subjectId)?.name ?? '', maxMarks: r.maxMarks, date: r.date ? isoDate(r.date) : null, startTime: r.startTime, durationMin: r.durationMin })),
    };
  }

  /** Saves the date sheet of one class; refuses overlapping papers for the class across the year's exams. */
  async saveDateSheet(p: Principal, examId: string, input: z.infer<typeof zDateSheet>) {
    const tx = this.db.tx;
    const exam = await this.examInBranch(tx, p, examId);
    if (!exam.scheme.classes.some((c) => c.classId === input.classId)) throw notFound('class');
    const existing = await tx.examSubject.findMany({ where: { examId, classId: input.classId } });
    for (const item of input.items) {
      const row = existing.find((r) => r.subjectId === item.subjectId);
      if (!row) throw notFound('subject');
      if (item.maxMarks < row.maxMarks) {
        const over = await tx.mark.count({ where: { examSubjectId: row.id, value: { gt: item.maxMarks } } });
        if (over) throw new AppError('MARKS_ABOVE_MAX', { subjectId: item.subjectId });
      }
    }
    // Clash detection against this exam's new values and every other dated paper of the class.
    const others = await tx.examSubject.findMany({ where: { classId: input.classId, date: { not: null }, NOT: { examId } } });
    const papers = [
      ...others.map((o) => ({ key: o.id, date: isoDate(o.date!), start: o.startTime, dur: o.durationMin ?? 180 })),
      ...input.items.filter((i) => i.date).map((i) => ({ key: i.subjectId, date: i.date!, start: i.startTime ?? null, dur: i.durationMin ?? 180 })),
    ];
    for (let a = 0; a < papers.length; a++) {
      for (let b = a + 1; b < papers.length; b++) {
        const x = papers[a]!;
        const y = papers[b]!;
        if (x.date !== y.date) continue;
        const overlap = !x.start || !y.start || (minutes(x.start) < minutes(y.start) + y.dur && minutes(y.start) < minutes(x.start) + x.dur);
        if (overlap) throw new AppError('EXAM_SCHEDULE_CLASH', { date: x.date });
      }
    }
    for (const item of input.items) {
      const row = existing.find((r) => r.subjectId === item.subjectId)!;
      await tx.examSubject.update({ where: { id: row.id }, data: { maxMarks: item.maxMarks, date: item.date ? parseIsoDate(item.date) : null, startTime: item.startTime ?? null, durationMin: item.durationMin ?? null } });
    }
    await this.audit.record({ action: 'exams.datesheet.save', entityType: 'exam', entityId: examId, after: { classId: input.classId, items: input.items.length } });
    return this.dateSheet(p, examId, input.classId);
  }

  /** Publishes the date sheet: parents of the scheme's classes see it and get an in-app notice. */
  async publishSchedule(p: Principal, examId: string) {
    const tx = this.db.tx;
    const exam = await this.examInBranch(tx, p, examId);
    await tx.exam.update({ where: { id: examId }, data: { schedulePublishedAt: new Date() } });
    const branch = await tx.branch.findUniqueOrThrow({ where: { id: exam.branchId } });
    const classes = await tx.class.findMany({ where: { id: { in: exam.scheme.classes.map((c) => c.classId) } } });
    const layers = await settingLayers(tx, p.organizationId, branch.id);
    let queued = 0;
    for (const c of classes) {
      const enrolments = await tx.enrolment.findMany({ where: { section: { classId: c.id }, status: 'active' }, select: { studentId: true } });
      const recipients = await guardianRecipients(tx, enrolments.map((e) => e.studentId));
      const all = [...new Map([...recipients.values()].flat().map((r) => [r.key, r])).values()];
      queued += await enqueueMessages(tx, {
        organizationId: p.organizationId, branchId: branch.id, templateKey: 'exam_schedule', channels: ['in_app'],
        params: { school: branch.name, exam: exam.name, cls: c.name, link: '/results' }, recipients: all,
        idempotencyPrefix: `exam_schedule:${examId}:${c.id}`, quietHours: resolveSetting('communication.quietHours', layers), timeZone: branch.timezone,
      });
    }
    await this.audit.record({ action: 'exams.datesheet.publish', entityType: 'exam', entityId: examId, after: { classes: classes.length } });
    return { published: true, notified: queued };
  }

  // ───────────── marks entry (FR-EXM-03) ─────────────

  /** Section-subject sheets of an exam this person may enter: own assignments (scope A) or all (B). */
  async sheets(p: Principal, examId: string) {
    const tx = this.db.tx;
    const exam = await this.examInBranch(tx, p, examId);
    const scope = p.permissions.get('marks.enter') ?? (p.permissions.get('exams.configure') ? 'B' : null);
    if (!scope) throw new AppError('FORBIDDEN');
    const classIds = exam.scheme.classes.map((c) => c.classId);
    const sections = await tx.section.findMany({ where: { classId: { in: classIds } }, include: { class: true, _count: { select: { enrolments: { where: { status: 'active' } } } } }, orderBy: [{ class: { order: 'asc' } }, { name: 'asc' }] });
    const rows = await tx.examSubject.findMany({ where: { examId, classId: { in: classIds } } });
    const assignments = scope === 'A' ? await tx.teacherAssignment.findMany({ where: { membershipId: p.membershipId, subjectId: { not: null } } }) : null;
    const subjects = await tx.subject.findMany({ where: { id: { in: rows.map((r) => r.subjectId) } } });
    const sheetRows = await tx.marksSheet.findMany({ where: { examSubjectId: { in: rows.map((r) => r.id) } } });
    const counts = await tx.mark.groupBy({ by: ['examSubjectId', 'sectionId'], where: { examSubjectId: { in: rows.map((r) => r.id) } }, _count: { _all: true } });
    const out = [];
    for (const s of sections) {
      for (const r of rows.filter((x) => x.classId === s.classId)) {
        if (assignments && !assignments.some((a) => a.sectionId === s.id && a.subjectId === r.subjectId)) continue;
        const sheet = sheetRows.find((x) => x.examSubjectId === r.id && x.sectionId === s.id);
        out.push({
          examSubjectId: r.id, sectionId: s.id, className: s.class.name, sectionName: s.name, subjectId: r.subjectId,
          subject: subjects.find((x) => x.id === r.subjectId)?.name ?? '', maxMarks: r.maxMarks,
          students: s._count.enrolments, entered: counts.find((c) => c.examSubjectId === r.id && c.sectionId === s.id)?._count._all ?? 0,
          status: sheet?.status ?? 'draft',
        });
      }
    }
    const ct = scope === 'A' ? new Set(await this.scope.classTeacherSectionIds(tx, p)) : null;
    const holistic = sections.filter((s) => !ct || ct.has(s.id)).map((s) => ({ sectionId: s.id, label: `${s.class.name}-${s.name}` }));
    return { exam: { id: exam.id, name: exam.name, termId: exam.termId }, sheets: out, holisticSections: holistic };
  }

  private async assertSheetAccess(tx: Tx, p: Principal, examSubjectId: string, sectionId: string) {
    const es = await tx.examSubject.findFirst({ where: { id: examSubjectId, branchId: requireBranch(p) }, include: { exam: true } });
    const section = await tx.section.findFirst({ where: { id: sectionId, classId: es?.classId ?? '' }, include: { class: true } });
    if (!es || !section) throw notFound('marks_sheet');
    const scope = p.permissions.get('marks.enter') ?? (p.permissions.get('exams.configure') ? 'B' : null);
    if (!scope) throw new AppError('FORBIDDEN');
    if (scope === 'A') {
      const a = await tx.teacherAssignment.findFirst({ where: { membershipId: p.membershipId, sectionId, subjectId: es.subjectId } });
      if (!a) throw notFound('marks_sheet');
    }
    return { es, section };
  }

  async sheet(p: Principal, examSubjectId: string, sectionId: string) {
    const tx = this.db.tx;
    const { es, section } = await this.assertSheetAccess(tx, p, examSubjectId, sectionId);
    const [enrolments, marks, sheet, subject] = await Promise.all([
      tx.enrolment.findMany({ where: { sectionId, status: 'active' }, include: { student: { select: { id: true, firstName: true, lastName: true, admissionNo: true } } }, orderBy: [{ rollNo: 'asc' }, { student: { firstName: 'asc' } }] }),
      tx.mark.findMany({ where: { examSubjectId, sectionId } }),
      tx.marksSheet.findUnique({ where: { examSubjectId_sectionId: { examSubjectId, sectionId } } }),
      tx.subject.findUniqueOrThrow({ where: { id: es.subjectId } }),
    ]);
    return {
      examSubjectId, sectionId, exam: es.exam.name, subject: subject.name, className: section.class.name, sectionName: section.name, maxMarks: es.maxMarks,
      status: sheet?.status ?? 'draft', submittedAt: sheet?.submittedAt ?? null,
      canUnlock: p.permissions.has('exams.configure'),
      students: enrolments.map((e) => {
        const m = marks.find((x) => x.studentId === e.studentId);
        return { studentId: e.studentId, rollNo: e.rollNo, name: [e.student.firstName, e.student.lastName].filter(Boolean).join(' '), admissionNo: e.student.admissionNo, value: m?.value === undefined || m?.value === null ? null : Number(m.value), code: m?.code ?? null };
      }),
    };
  }

  async saveSheet(p: Principal, input: z.infer<typeof zMarksSave>) {
    const tx = this.db.tx;
    const { es } = await this.assertSheetAccess(tx, p, input.examSubjectId, input.sectionId);
    const sheet = await tx.marksSheet.findUnique({ where: { examSubjectId_sectionId: { examSubjectId: es.id, sectionId: input.sectionId } } });
    if (sheet?.status === 'submitted') throw new AppError('MARKS_LOCKED');
    const enrolled = new Set((await tx.enrolment.findMany({ where: { sectionId: input.sectionId, status: 'active' }, select: { studentId: true } })).map((e) => e.studentId));
    for (const m of input.marks) {
      if (!enrolled.has(m.studentId)) throw notFound('student');
      if (m.value !== null && m.value > es.maxMarks) throw new AppError('MARKS_ABOVE_MAX', { studentId: m.studentId, max: es.maxMarks });
      if (m.value !== null && m.code !== null) throw new AppError('VALIDATION_FAILED', { fields: [{ path: m.studentId, message: 'value_or_code' }] });
      if (m.value !== null && Math.round(m.value * 2) !== m.value * 2) throw new AppError('VALIDATION_FAILED', { fields: [{ path: m.studentId, message: 'half_marks_only' }] });
    }
    const before = await tx.mark.findMany({ where: { examSubjectId: es.id, sectionId: input.sectionId } });
    let changed = 0;
    for (const m of input.marks) {
      const old = before.find((b) => b.studentId === m.studentId);
      const oldValue = old?.value === undefined || old?.value === null ? null : Number(old.value);
      if (m.value === null && m.code === null) {
        if (old) { await tx.mark.delete({ where: { id: old.id } }); changed++; }
        continue;
      }
      if (old && oldValue === m.value && old.code === m.code) continue;
      await tx.mark.upsert({
        where: { examSubjectId_studentId: { examSubjectId: es.id, studentId: m.studentId } },
        create: { organizationId: p.organizationId, branchId: es.branchId, examSubjectId: es.id, studentId: m.studentId, sectionId: input.sectionId, value: m.value, code: m.code, enteredBy: p.userId },
        update: { value: m.value, code: m.code, enteredBy: p.userId },
      });
      changed++;
    }
    if (input.submit) {
      const count = await tx.mark.count({ where: { examSubjectId: es.id, sectionId: input.sectionId, studentId: { in: [...enrolled] } } });
      if (count < enrolled.size) throw new AppError('VALIDATION_FAILED', { reason: 'incomplete', missing: enrolled.size - count });
    }
    await tx.marksSheet.upsert({
      where: { examSubjectId_sectionId: { examSubjectId: es.id, sectionId: input.sectionId } },
      create: { organizationId: p.organizationId, branchId: es.branchId, examSubjectId: es.id, sectionId: input.sectionId, status: input.submit ? 'submitted' : 'draft', submittedBy: input.submit ? p.userId : null, submittedAt: input.submit ? new Date() : null },
      update: input.submit ? { status: 'submitted', submittedBy: p.userId, submittedAt: new Date() } : {},
    });
    if (changed || input.submit) {
      await this.audit.record({
        action: input.submit ? 'marks.submit' : 'marks.save', entityType: 'marks_sheet', entityId: es.id,
        before: { entries: before.length }, after: { sectionId: input.sectionId, changed, submitted: input.submit },
      });
    }
    return this.sheet(p, input.examSubjectId, input.sectionId);
  }

  async unlock(p: Principal, examSubjectId: string, sectionId: string, reason: string) {
    const tx = this.db.tx;
    const es = await tx.examSubject.findFirst({ where: { id: examSubjectId, branchId: requireBranch(p) }, include: { exam: true } });
    const sheet = es ? await tx.marksSheet.findUnique({ where: { examSubjectId_sectionId: { examSubjectId, sectionId } } }) : null;
    if (!sheet) throw notFound('marks_sheet');
    if (sheet.status !== 'submitted') return { status: sheet.status };
    const published = await tx.resultPublication.findFirst({ where: { classId: es!.classId, termId: es!.exam.termId, unpublishedAt: null } });
    if (published) throw new AppError('CONFLICT', { reason: 'results_published' });
    await tx.marksSheet.update({ where: { id: sheet.id }, data: { status: 'draft', submittedAt: null, submittedBy: null } });
    await this.audit.record({ action: 'marks.unlock', entityType: 'marks_sheet', entityId: sheet.id, before: { status: 'submitted' }, after: { status: 'draft', reason } });
    return { status: 'draft' };
  }

  // ───────────── co-scholastic and remarks (FR-EXM-04) ─────────────

  private async assertClassTeacher(tx: Tx, p: Principal, sectionId: string) {
    const section = await tx.section.findFirst({ where: { id: sectionId, branchId: requireBranch(p) }, include: { class: true } });
    if (!section) throw notFound('section');
    const scope = p.permissions.get('marks.enter') ?? (p.permissions.get('exams.configure') ? 'B' : null);
    if (!scope) throw new AppError('FORBIDDEN');
    if (scope === 'A' && !(await this.scope.classTeacherSectionIds(tx, p)).includes(sectionId)) throw notFound('section');
    return section;
  }

  private async termForClass(tx: Tx, termId: string, classId: string) {
    const term = await tx.term.findFirst({ where: { id: termId, scheme: { classes: { some: { classId } } } }, include: { scheme: true } });
    if (!term) throw notFound('term');
    return term;
  }

  async holistic(p: Principal, termId: string, sectionId: string) {
    const tx = this.db.tx;
    const section = await this.assertClassTeacher(tx, p, sectionId);
    const term = await this.termForClass(tx, termId, section.classId);
    const coSubjects = await tx.classSubject.findMany({ where: { classId: section.classId, subject: { type: 'co_scholastic', archivedAt: null } }, include: { subject: true } });
    const enrolments = await tx.enrolment.findMany({ where: { sectionId, status: 'active' }, include: { student: { select: { firstName: true, lastName: true } } }, orderBy: [{ rollNo: 'asc' }, { student: { firstName: 'asc' } }] });
    const ids = enrolments.map((e) => e.studentId);
    const [grades, remarks] = await Promise.all([tx.coScholasticGrade.findMany({ where: { termId, studentId: { in: ids } } }), tx.remark.findMany({ where: { termId, studentId: { in: ids } } })]);
    return {
      term: { id: term.id, name: term.name }, blocks: ['teacher', ...term.scheme.blocks],
      subjects: coSubjects.map((c) => ({ id: c.subjectId, name: c.subject.name })),
      students: enrolments.map((e) => ({
        studentId: e.studentId, rollNo: e.rollNo, name: [e.student.firstName, e.student.lastName].filter(Boolean).join(' '),
        grades: Object.fromEntries(grades.filter((g) => g.studentId === e.studentId).map((g) => [g.subjectId, g.grade])),
        remarks: Object.fromEntries(remarks.filter((r) => r.studentId === e.studentId).map((r) => [r.kind, r.text])),
      })),
    };
  }

  async saveCoScholastic(p: Principal, termId: string, input: z.infer<typeof zCoScholasticSave>) {
    const tx = this.db.tx;
    const section = await this.assertClassTeacher(tx, p, input.sectionId);
    await this.termForClass(tx, termId, section.classId);
    const enrolled = new Set((await tx.enrolment.findMany({ where: { sectionId: input.sectionId, status: 'active' }, select: { studentId: true } })).map((e) => e.studentId));
    const subjects = new Set((await tx.classSubject.findMany({ where: { classId: section.classId, subject: { type: 'co_scholastic' } } })).map((c) => c.subjectId));
    for (const g of input.grades) {
      if (!enrolled.has(g.studentId) || !subjects.has(g.subjectId)) throw notFound('student_or_subject');
      if (g.grade === null) {
        await tx.coScholasticGrade.deleteMany({ where: { termId, studentId: g.studentId, subjectId: g.subjectId } });
      } else {
        await tx.coScholasticGrade.upsert({
          where: { termId_studentId_subjectId: { termId, studentId: g.studentId, subjectId: g.subjectId } },
          create: { organizationId: p.organizationId, branchId: section.branchId, termId, studentId: g.studentId, subjectId: g.subjectId, grade: g.grade, enteredBy: p.userId },
          update: { grade: g.grade, enteredBy: p.userId },
        });
      }
    }
    await this.audit.record({ action: 'marks.co_scholastic', entityType: 'term', entityId: termId, after: { sectionId: input.sectionId, grades: input.grades.length } });
    return { saved: input.grades.length };
  }

  async saveRemarks(p: Principal, termId: string, input: z.infer<typeof zRemarksSave>) {
    const tx = this.db.tx;
    const section = await this.assertClassTeacher(tx, p, input.sectionId);
    const term = await this.termForClass(tx, termId, section.classId);
    const allowed = new Set(['teacher', ...term.scheme.blocks]);
    const enrolled = new Set((await tx.enrolment.findMany({ where: { sectionId: input.sectionId, status: 'active' }, select: { studentId: true } })).map((e) => e.studentId));
    for (const r of input.remarks) {
      if (!enrolled.has(r.studentId)) throw notFound('student');
      if (!allowed.has(r.kind)) throw new AppError('VALIDATION_FAILED', { fields: [{ path: 'kind', message: 'block_not_enabled' }] });
      if (!r.text) {
        await tx.remark.deleteMany({ where: { termId, studentId: r.studentId, kind: r.kind } });
      } else {
        await tx.remark.upsert({
          where: { termId_studentId_kind: { termId, studentId: r.studentId, kind: r.kind } },
          create: { organizationId: p.organizationId, branchId: section.branchId, termId, studentId: r.studentId, kind: r.kind, text: r.text, enteredBy: p.userId },
          update: { text: r.text, enteredBy: p.userId },
        });
      }
    }
    await this.audit.record({ action: 'marks.remarks', entityType: 'term', entityId: termId, after: { sectionId: input.sectionId, remarks: input.remarks.length } });
    return { saved: input.remarks.length };
  }
}
