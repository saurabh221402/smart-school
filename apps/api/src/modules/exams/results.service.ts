import { Inject, Injectable } from '@nestjs/common';
import { resolveSetting, todayIn, type zPublish } from '@smartschool/contracts';
import { enqueueMessages, guardianRecipients, settingLayers, termResults, type TermResults, type Tx } from '@smartschool/db';
import type { Providers } from '@smartschool/providers';
import ExcelJS from 'exceljs';
import type { z } from 'zod';
import { AuditService } from '../../common/audit/audit.service';
import { requireBranch } from '../../common/auth/principal.decorator';
import { ScopeService } from '../../common/auth/scope.service';
import type { Principal } from '../../common/context/request-context';
import { Db } from '../../common/db/db.service';
import { AppError, notFound } from '../../common/errors/app-error';
import { PROVIDERS } from '../providers/providers.module';

const URL_TTL_SEC = 600;
const UNPUBLISH_WINDOW_MS = 24 * 3600_000;
const avg = (xs: number[]) => (xs.length ? Math.round((xs.reduce((a, b) => a + b, 0) / xs.length) * 100) / 100 : null);

/** FR-EXM-05..07 report cards, publishing and analysis; FR-DSH-06 marks for one student. */
@Injectable()
export class ResultsService {
  constructor(
    private readonly db: Db,
    private readonly scope: ScopeService,
    private readonly audit: AuditService,
    @Inject(PROVIDERS) private readonly providers: Providers,
  ) {}

  private async termInBranch(tx: Tx, p: Principal, termId: string) {
    const term = await tx.term.findFirst({ where: { id: termId, branchId: requireBranch(p) }, include: { scheme: { include: { classes: true } } } });
    if (!term) throw notFound('term');
    return term;
  }

  /** Readiness board for a term: marks submitted per section, report card runs, publication. */
  async overview(p: Principal, termId: string) {
    const tx = this.db.tx;
    const term = await this.termInBranch(tx, p, termId);
    const classIds = term.scheme.classes.map((c) => c.classId);
    const [classes, sheets, examSubjects, cards, runs, pubs] = await Promise.all([
      tx.class.findMany({ where: { id: { in: classIds } }, include: { sections: { orderBy: { name: 'asc' }, include: { _count: { select: { enrolments: { where: { status: 'active' } } } } } } }, orderBy: { order: 'asc' } }),
      tx.marksSheet.findMany({ where: { status: 'submitted', examSubject: { exam: { termId } } }, select: { sectionId: true } }),
      tx.examSubject.groupBy({ by: ['classId'], where: { exam: { termId }, classId: { in: classIds } }, _count: { _all: true } }),
      tx.reportCard.groupBy({ by: ['sectionId', 'status'], where: { termId }, _count: { _all: true } }),
      tx.reportCardRun.findMany({ where: { termId }, orderBy: { createdAt: 'desc' } }),
      tx.resultPublication.findMany({ where: { termId } }),
    ]);
    return {
      term: { id: term.id, name: term.name, scheme: term.scheme.name },
      classes: classes.map((c) => {
        const pub = pubs.find((x) => x.classId === c.id && !x.unpublishedAt) ?? null;
        return {
          classId: c.id, name: c.name,
          publication: pub ? { publishedAt: pub.publishedAt, canUnpublish: Date.now() - pub.publishedAt.getTime() < UNPUBLISH_WINDOW_MS, holdForDues: pub.holdForDues } : null,
          sections: c.sections.map((s) => {
            const run = runs.find((r) => r.sectionId === s.id) ?? null;
            return {
              sectionId: s.id, name: s.name, students: s._count.enrolments,
              sheetsSubmitted: sheets.filter((x) => x.sectionId === s.id).length,
              sheetsTotal: examSubjects.find((x) => x.classId === c.id)?._count._all ?? 0,
              reportCards: cards.filter((x) => x.sectionId === s.id).reduce((n, x) => n + x._count._all, 0),
              run: run ? { id: run.id, status: run.status, done: run.done, total: run.total, finishedAt: run.finishedAt } : null,
            };
          }),
        };
      }),
    };
  }

  private async sectionOf(tx: Tx, p: Principal, sectionId: string) {
    const section = await tx.section.findFirst({ where: { id: sectionId, branchId: requireBranch(p) }, include: { class: true } });
    if (!section) throw notFound('section');
    if (p.permissions.get('results.view') === 'A' && !(await this.scope.assignedSectionIds(tx, p)).includes(sectionId)) throw notFound('section');
    return section;
  }

  async preview(p: Principal, termId: string, sectionId: string): Promise<TermResults> {
    const tx = this.db.tx;
    await this.termInBranch(tx, p, termId);
    const section = await this.sectionOf(tx, p, sectionId);
    return termResults(tx, { termId, classId: section.classId, sectionIds: [sectionId] });
  }

  /** Queues PDF generation for a section; the worker reports progress on the run (FR-EXM-05). */
  async generate(p: Principal, termId: string, sectionId: string) {
    const tx = this.db.tx;
    const term = await this.termInBranch(tx, p, termId);
    const section = await this.sectionOf(tx, p, sectionId);
    if (!term.scheme.classes.some((c) => c.classId === section.classId)) throw notFound('section');
    const pub = await tx.resultPublication.findFirst({ where: { termId, classId: section.classId, unpublishedAt: null } });
    if (pub) throw new AppError('CONFLICT', { reason: 'results_published' });
    const running = await tx.reportCardRun.findFirst({ where: { termId, sectionId, status: { in: ['queued', 'running'] } } });
    if (running) return { runId: running.id, status: running.status };
    const total = await tx.enrolment.count({ where: { sectionId, status: 'active' } });
    const run = await tx.reportCardRun.create({ data: { organizationId: p.organizationId, branchId: section.branchId, termId, sectionId, total, requestedBy: p.userId } });
    await tx.outbox.create({ data: { organizationId: p.organizationId, branchId: section.branchId, eventType: 'report_cards.generate', payload: { runId: run.id } } });
    await this.audit.record({ action: 'results.generate', entityType: 'report_card_run', entityId: run.id, after: { termId, sectionId, total } });
    return { runId: run.id, status: run.status };
  }

  async run(p: Principal, runId: string) {
    const run = await this.db.tx.reportCardRun.findFirst({ where: { id: runId, branchId: requireBranch(p) } });
    if (!run) throw notFound('run');
    return { id: run.id, status: run.status, done: run.done, total: run.total, error: run.error, finishedAt: run.finishedAt };
  }

  /** One tap per class (FR-EXM-06): every section must have report cards; parents are notified. */
  async publish(p: Principal, termId: string, input: z.infer<typeof zPublish>) {
    const tx = this.db.tx;
    const term = await this.termInBranch(tx, p, termId);
    if (!term.scheme.classes.some((c) => c.classId === input.classId)) throw notFound('class');
    const [cls, branch] = await Promise.all([tx.class.findUniqueOrThrow({ where: { id: input.classId } }), tx.branch.findUniqueOrThrow({ where: { id: term.branchId } })]);
    const enrolments = await tx.enrolment.findMany({ where: { section: { classId: input.classId }, status: 'active' }, include: { student: { select: { firstName: true } } } });
    const cards = await tx.reportCard.findMany({ where: { termId, studentId: { in: enrolments.map((e) => e.studentId) } } });
    const missing = enrolments.filter((e) => !cards.some((c) => c.studentId === e.studentId && c.fileId));
    if (missing.length) throw new AppError('CONFLICT', { reason: 'report_cards_missing', missing: missing.length });
    const existing = await tx.resultPublication.findUnique({ where: { termId_classId: { termId, classId: input.classId } } });
    if (existing && !existing.unpublishedAt) return { published: true, already: true };

    const today = todayIn(branch.timezone);
    const withDues = input.holdForDues
      ? new Set((await tx.invoice.findMany({ where: { studentId: { in: enrolments.map((e) => e.studentId) }, status: 'overdue' }, select: { studentId: true } })).map((i) => i.studentId))
      : new Set<string>();
    const now = new Date();
    for (const c of cards) {
      await tx.reportCard.update({ where: { id: c.id }, data: { status: withDues.has(c.studentId) ? 'withheld' : 'published', publishedAt: now } });
    }
    await tx.resultPublication.upsert({
      where: { termId_classId: { termId, classId: input.classId } },
      create: { organizationId: p.organizationId, branchId: branch.id, termId, classId: input.classId, publishedAt: now, publishedBy: p.userId, holdForDues: input.holdForDues },
      update: { publishedAt: now, publishedBy: p.userId, unpublishedAt: null, holdForDues: input.holdForDues },
    });
    const notify = enrolments.filter((e) => !withDues.has(e.studentId));
    const recipients = await guardianRecipients(tx, notify.map((e) => e.studentId));
    const layers = await settingLayers(tx, p.organizationId, branch.id);
    let queued = 0;
    for (const e of notify) {
      queued += await enqueueMessages(tx, {
        organizationId: p.organizationId, branchId: branch.id, templateKey: 'results_published', channels: ['whatsapp', 'in_app'],
        params: { school: branch.name, term: term.name, student: e.student.firstName, link: `/results?student=${e.studentId}` },
        recipients: recipients.get(e.studentId) ?? [], idempotencyPrefix: `results:${termId}:${e.studentId}:${now.getTime()}`,
        quietHours: resolveSetting('communication.quietHours', layers), timeZone: branch.timezone,
      });
    }
    await this.audit.record({ action: 'results.publish', entityType: 'term', entityId: termId, after: { classId: input.classId, className: cls.name, students: enrolments.length, withheld: withDues.size, date: today.toISOString().slice(0, 10) } });
    return { published: true, students: enrolments.length, withheld: withDues.size, notified: queued };
  }

  async unpublish(p: Principal, termId: string, classId: string) {
    const tx = this.db.tx;
    await this.termInBranch(tx, p, termId);
    const pub = await tx.resultPublication.findUnique({ where: { termId_classId: { termId, classId } } });
    if (!pub || pub.unpublishedAt) throw notFound('publication');
    if (Date.now() - pub.publishedAt.getTime() > UNPUBLISH_WINDOW_MS) throw new AppError('UNPUBLISH_WINDOW_CLOSED');
    await tx.resultPublication.update({ where: { id: pub.id }, data: { unpublishedAt: new Date() } });
    const sectionIds = (await tx.section.findMany({ where: { classId }, select: { id: true } })).map((s) => s.id);
    await tx.reportCard.updateMany({ where: { termId, sectionId: { in: sectionIds } }, data: { status: 'generated', publishedAt: null } });
    await this.audit.record({ action: 'results.unpublish', entityType: 'term', entityId: termId, before: { publishedAt: pub.publishedAt }, after: { classId } });
    return { unpublished: true };
  }

  // ───────────── analysis (FR-EXM-07) ─────────────

  async analysis(p: Principal, termId: string, classId: string) {
    const tx = this.db.tx;
    const term = await this.termInBranch(tx, p, termId);
    if (!term.scheme.classes.some((c) => c.classId === classId)) throw notFound('class');
    const allowed = p.permissions.get('results.view') === 'A' ? await this.scope.assignedSectionIds(tx, p) : null;
    const r = await termResults(tx, { termId, classId, ...(allowed ? { sectionIds: allowed } : {}) });
    const sections = await tx.section.findMany({ where: { classId, ...(allowed ? { id: { in: allowed } } : {}) }, orderBy: { name: 'asc' } });
    const subjects = r.students[0]?.subjects.map((s) => ({ id: s.subjectId, name: s.name })) ?? [];
    const withPct = r.students.filter((s) => s.percent !== null);
    return {
      term: r.term, className: r.className,
      subjects: subjects.map((sub) => {
        const vals = (secId?: string) => r.students.filter((s) => !secId || s.sectionId === secId).map((s) => s.subjects.find((x) => x.subjectId === sub.id)?.percent).filter((v): v is number => v !== null && v !== undefined);
        return { subjectId: sub.id, name: sub.name, average: avg(vals()), highest: vals().length ? Math.max(...vals()) : null, bySection: sections.map((sec) => ({ sectionId: sec.id, name: sec.name, average: avg(vals(sec.id)) })) };
      }),
      sections: sections.map((sec) => ({ sectionId: sec.id, name: sec.name, students: r.students.filter((s) => s.sectionId === sec.id).length, average: avg(withPct.filter((s) => s.sectionId === sec.id).map((s) => s.percent!)) })),
      gradeDistribution: r.bands.map((b) => ({ grade: b.grade, count: withPct.filter((s) => s.grade === b.grade).length })),
      toppers: [...withPct].sort((a, b) => b.percent! - a.percent!).slice(0, 5).map((s) => ({ studentId: s.studentId, name: s.name, section: sections.find((x) => x.id === s.sectionId)?.name ?? '', percent: s.percent, grade: s.grade })),
      average: avg(withPct.map((s) => s.percent!)),
      students: r.students.length,
    };
  }

  async analysisXlsx(p: Principal, termId: string, classId: string): Promise<Buffer> {
    const tx = this.db.tx;
    await this.termInBranch(tx, p, termId);
    const allowed = p.permissions.get('results.view') === 'A' ? await this.scope.assignedSectionIds(tx, p) : null;
    const r = await termResults(tx, { termId, classId, ...(allowed ? { sectionIds: allowed } : {}) });
    const sections = new Map((await tx.section.findMany({ where: { classId } })).map((s) => [s.id, s.name]));
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet(`${r.className} ${r.term.name}`.slice(0, 31));
    const subjects = r.students[0]?.subjects ?? [];
    ws.addRow(['Admission no', 'Name', 'Section', ...subjects.map((s) => s.name), 'Percent', 'Grade', 'Attendance %']).font = { bold: true };
    for (const s of r.students) ws.addRow([s.admissionNo, s.name, sections.get(s.sectionId) ?? '', ...s.subjects.map((x) => x.percent), s.percent, s.grade, s.attendance.pct]);
    ws.columns.forEach((c) => { c.width = 14; });
    await this.audit.record({ action: 'export.results', entityType: 'term', entityId: termId, after: { classId, rows: r.students.length } });
    return Buffer.from(await wb.xlsx.writeBuffer());
  }

  // ───────────── one student (parents, FR-DSH-06) ─────────────

  /** Published (or staff-visible) results for one student, with report card links and the exam trend. */
  async student(p: Principal, studentId: string) {
    const tx = this.db.tx;
    await this.scope.assertStudent(tx, p, studentId, 'results.view');
    const isFamily = p.permissions.get('results.view') === 'S';
    const enrolment = await tx.enrolment.findFirst({ where: { studentId, status: 'active' }, include: { section: { include: { class: true } } }, orderBy: { createdAt: 'desc' } });
    if (!enrolment) return { terms: [], trend: [], schedule: [] };
    const link = await tx.assessmentSchemeClass.findUnique({ where: { classId: enrolment.section.classId } });
    if (!link) return { terms: [], trend: [], schedule: [] };
    const scheme = await tx.assessmentScheme.findUniqueOrThrow({ where: { id: link.schemeId }, include: { terms: { orderBy: { order: 'asc' } }, exams: { orderBy: [{ order: 'asc' }] } } });
    const cards = await tx.reportCard.findMany({ where: { studentId, termId: { in: scheme.terms.map((t) => t.id) } } });
    const overdue = await tx.invoice.count({ where: { studentId, status: 'overdue' } });
    const visible = (c: (typeof cards)[number]) => !isFamily || c.status === 'published' || (c.status === 'withheld' && overdue === 0);
    const terms = scheme.terms.map((t) => {
      const c = cards.find((x) => x.termId === t.id);
      const show = c && visible(c);
      return { termId: t.id, name: t.name, reportCardId: show ? c.id : null, status: c ? (show ? c.status === 'withheld' ? 'published' : c.status : 'withheld') : null, result: show ? (c.data as object) : null };
    });
    // Exam-by-exam trend from marks; families see only exams of published terms.
    const publishedTerms = new Set(terms.filter((t) => t.reportCardId).map((t) => t.termId));
    const exams = scheme.exams.filter((e) => !isFamily || publishedTerms.has(e.termId));
    const marks = await tx.mark.findMany({ where: { studentId, examSubject: { examId: { in: exams.map((e) => e.id) } } }, include: { examSubject: true } });
    const trend = exams.map((e) => {
      const ms = marks.filter((m) => m.examSubject.examId === e.id && m.code !== 'EX' && m.code !== 'ML');
      const pct = ms.map((m) => (m.code === 'AB' ? 0 : (Number(m.value ?? 0) / m.examSubject.maxMarks) * 100));
      return { examId: e.id, name: e.name, percent: avg(pct) };
    }).filter((x) => x.percent !== null);
    const schedule = await tx.examSubject.findMany({ where: { classId: enrolment.section.classId, date: { not: null, gte: todayIn() }, exam: { schemeId: scheme.id, schedulePublishedAt: { not: null } } }, include: { exam: true }, orderBy: [{ date: 'asc' }, { startTime: 'asc' }], take: 30 });
    const subjects = await tx.subject.findMany({ where: { id: { in: schedule.map((s) => s.subjectId) } } });
    return {
      terms, trend,
      schedule: schedule.map((s) => ({ exam: s.exam.name, subject: subjects.find((x) => x.id === s.subjectId)?.name ?? '', date: s.date!.toISOString().slice(0, 10), startTime: s.startTime, maxMarks: s.maxMarks })),
    };
  }

  async reportCardUrl(p: Principal, reportCardId: string) {
    const tx = this.db.tx;
    const card = await tx.reportCard.findUnique({ where: { id: reportCardId } });
    if (!card || !card.fileId) throw notFound('report_card');
    await this.scope.assertStudent(tx, p, card.studentId, 'results.view');
    if (p.permissions.get('results.view') === 'S') {
      const overdue = await tx.invoice.count({ where: { studentId: card.studentId, status: 'overdue' } });
      if (!(card.status === 'published' || (card.status === 'withheld' && overdue === 0))) throw notFound('report_card');
    }
    const file = await tx.file.findUniqueOrThrow({ where: { id: card.fileId } });
    return { url: await this.providers.files.signedUrl(file.bucketKey, URL_TTL_SEC), expiresIn: URL_TTL_SEC };
  }
}
