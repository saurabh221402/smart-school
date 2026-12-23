import { Inject, Injectable } from '@nestjs/common';
import { isoDate, parseIsoDate, todayIn, zHomework, type zSubmissionCheck } from '@smartschool/contracts';
import type { Tx } from '@smartschool/db';
import type { Providers } from '@smartschool/providers';
import type { z } from 'zod';
import { AuditService } from '../../common/audit/audit.service';
import { requireBranch } from '../../common/auth/principal.decorator';
import { ScopeService } from '../../common/auth/scope.service';
import type { Principal } from '../../common/context/request-context';
import { Db } from '../../common/db/db.service';
import { AppError, notFound } from '../../common/errors/app-error';
import { storeUpload, type UploadedFile } from '../../common/files/uploads';
import { PROVIDERS } from '../providers/providers.module';

const URL_TTL_SEC = 600;
const MAX_FILES = 5;

/** FR-HW-01/02 homework per section-subject, submissions by families and checking by teachers. */
@Injectable()
export class HomeworkService {
  constructor(
    private readonly db: Db,
    private readonly scope: ScopeService,
    private readonly audit: AuditService,
    @Inject(PROVIDERS) private readonly providers: Providers,
  ) {}

  /** Teachers (scope A) post for sections they teach the subject in, or where they are class teacher. */
  private async assertTeaches(tx: Tx, p: Principal, sectionId: string, subjectId: string) {
    const section = await tx.section.findFirst({ where: { id: sectionId, branchId: requireBranch(p) }, include: { class: true } });
    if (!section) throw notFound('section');
    if (!(await tx.classSubject.findFirst({ where: { classId: section.classId, subjectId } }))) throw notFound('subject');
    if (p.permissions.get('homework.manage') === 'A') {
      const a = await tx.teacherAssignment.findFirst({ where: { membershipId: p.membershipId, sectionId, OR: [{ subjectId }, { isClassTeacher: true }] } });
      if (!a) throw notFound('section');
    }
    return section;
  }

  private async attachments(tx: Tx, p: Principal, files: UploadedFile[] | undefined, prefix: string) {
    if ((files?.length ?? 0) > MAX_FILES) throw new AppError('VALIDATION_FAILED', { fields: [{ path: 'files', message: 'too_many_files' }] });
    const out: string[] = [];
    for (const f of files ?? []) out.push((await storeUpload(tx, this.providers.files, p, f, prefix)).id);
    return out;
  }

  async create(p: Principal, fields: Record<string, unknown>, files: UploadedFile[] | undefined) {
    const parsed = zHomework.safeParse(fields);
    if (!parsed.success) throw new AppError('VALIDATION_FAILED', { fields: parsed.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })) });
    const input = parsed.data;
    const tx = this.db.tx;
    const section = await this.assertTeaches(tx, p, input.sectionId, input.subjectId);
    const branch = await tx.branch.findUniqueOrThrow({ where: { id: section.branchId } });
    const today = todayIn(branch.timezone);
    const dueOn = parseIsoDate(input.dueOn);
    if (dueOn < today) throw new AppError('VALIDATION_FAILED', { fields: [{ path: 'dueOn', message: 'past_date' }] });
    const fileIds = await this.attachments(tx, p, files, 'homework');
    const hw = await tx.homework.create({
      data: { organizationId: p.organizationId, branchId: section.branchId, sectionId: input.sectionId, subjectId: input.subjectId, title: input.title, details: input.details ?? null, fileIds, assignedOn: today, dueOn, allowSubmission: input.allowSubmission, createdBy: p.membershipId },
    });
    return { id: hw.id };
  }

  /** Section-subject pairs this person may post homework for (the new-homework form). */
  async options(p: Principal) {
    const tx = this.db.tx;
    const year = await tx.academicYear.findFirst({ where: { branchId: requireBranch(p), isCurrent: true } });
    if (!year) return [];
    const sections = await tx.section.findMany({ where: { academicYearId: year.id }, include: { class: { include: { subjects: { include: { subject: true } } } } }, orderBy: [{ class: { order: 'asc' } }, { name: 'asc' }] });
    const scoped = p.permissions.get('homework.manage') === 'A' ? await tx.teacherAssignment.findMany({ where: { membershipId: p.membershipId } }) : null;
    return sections.flatMap((sec) => {
      const all = sec.class.subjects.filter((cs) => !cs.subject.archivedAt && cs.subject.type !== 'co_scholastic');
      const mine = scoped ? (scoped.some((a) => a.sectionId === sec.id && a.isClassTeacher) ? all : all.filter((cs) => scoped.some((a) => a.sectionId === sec.id && a.subjectId === cs.subjectId))) : all;
      return mine.length ? [{ sectionId: sec.id, label: `${sec.class.name}-${sec.name}`, subjects: mine.map((cs) => ({ id: cs.subjectId, name: cs.subject.name })) }] : [];
    });
  }

  async archive(p: Principal, id: string) {
    const tx = this.db.tx;
    const hw = await tx.homework.findFirst({ where: { id, branchId: requireBranch(p), archivedAt: null } });
    if (!hw) throw notFound('homework');
    if (p.permissions.get('homework.manage') === 'A' && hw.createdBy !== p.membershipId) throw notFound('homework');
    await tx.homework.update({ where: { id }, data: { archivedAt: new Date() } });
    return { archived: true };
  }

  private async withNames(tx: Tx, rows: Array<{ subjectId: string; createdBy: string; sectionId: string }>) {
    const [subjects, members, sections] = await Promise.all([
      tx.subject.findMany({ where: { id: { in: [...new Set(rows.map((r) => r.subjectId))] } } }),
      tx.membership.findMany({ where: { id: { in: [...new Set(rows.map((r) => r.createdBy))] } }, include: { user: { select: { name: true } } } }),
      tx.section.findMany({ where: { id: { in: [...new Set(rows.map((r) => r.sectionId))] } }, include: { class: true } }),
    ]);
    return {
      subject: (id: string) => subjects.find((s) => s.id === id)?.name ?? '',
      teacher: (id: string) => members.find((m) => m.id === id)?.user.name ?? '',
      section: (id: string) => { const s = sections.find((x) => x.id === id); return s ? `${s.class.name}-${s.name}` : ''; },
    };
  }

  /** Staff list: own sections for teachers, all for the principal; newest first. */
  async list(p: Principal, sectionId?: string) {
    const tx = this.db.tx;
    const branchId = requireBranch(p);
    const scope = p.permissions.get('homework.view');
    const allowed = scope === 'A' ? await this.scope.assignedSectionIds(tx, p) : null;
    if (sectionId && allowed && !allowed.includes(sectionId)) throw notFound('section');
    const rows = await tx.homework.findMany({
      where: { branchId, archivedAt: null, ...(sectionId ? { sectionId } : allowed ? { sectionId: { in: allowed } } : {}) },
      include: { _count: { select: { submissions: true } } },
      orderBy: [{ assignedOn: 'desc' }, { createdAt: 'desc' }], take: 100,
    });
    const n = await this.withNames(tx, rows);
    const counts = await tx.enrolment.groupBy({ by: ['sectionId'], where: { sectionId: { in: rows.map((r) => r.sectionId) }, status: 'active' }, _count: { _all: true } });
    return rows.map((r) => ({
      id: r.id, title: r.title, details: r.details, section: n.section(r.sectionId), sectionId: r.sectionId, subject: n.subject(r.subjectId), teacher: n.teacher(r.createdBy),
      assignedOn: isoDate(r.assignedOn), dueOn: isoDate(r.dueOn), attachments: r.fileIds.length, allowSubmission: r.allowSubmission,
      submitted: r._count.submissions, students: counts.find((c) => c.sectionId === r.sectionId)?._count._all ?? 0, mine: r.createdBy === p.membershipId,
    }));
  }

  /** Family view: the child's homework with their own submission status. */
  async forStudent(p: Principal, studentId: string) {
    const tx = this.db.tx;
    await this.scope.assertStudent(tx, p, studentId, 'homework.view');
    const en = await tx.enrolment.findFirst({ where: { studentId, status: 'active' }, orderBy: { createdAt: 'desc' } });
    if (!en) return [];
    const branch = await tx.branch.findUniqueOrThrow({ where: { id: en.branchId } });
    const since = new Date(todayIn(branch.timezone).getTime() - 30 * 86_400_000);
    const rows = await tx.homework.findMany({ where: { sectionId: en.sectionId, archivedAt: null, dueOn: { gte: since } }, include: { submissions: { where: { studentId } } }, orderBy: [{ dueOn: 'asc' }] });
    const n = await this.withNames(tx, rows);
    return rows.map((r) => ({
      id: r.id, title: r.title, details: r.details, subject: n.subject(r.subjectId), teacher: n.teacher(r.createdBy),
      assignedOn: isoDate(r.assignedOn), dueOn: isoDate(r.dueOn), attachments: r.fileIds.length, allowSubmission: r.allowSubmission,
      submission: r.submissions[0] ? { status: r.submissions[0].status, remark: r.submissions[0].remark, submittedAt: r.submissions[0].submittedAt, files: r.submissions[0].fileIds.length } : null,
    }));
  }

  private async homeworkFor(tx: Tx, p: Principal, id: string) {
    const hw = await tx.homework.findFirst({ where: { id, archivedAt: null } });
    if (!hw) throw notFound('homework');
    return hw;
  }

  async submit(p: Principal, id: string, studentId: string, note: string | undefined, files: UploadedFile[] | undefined) {
    const tx = this.db.tx;
    await this.scope.assertStudent(tx, p, studentId, 'homework.submit');
    const hw = await this.homeworkFor(tx, p, id);
    const en = await tx.enrolment.findFirst({ where: { studentId, sectionId: hw.sectionId, status: 'active' } });
    if (!en) throw notFound('homework');
    if (!hw.allowSubmission) throw new AppError('VALIDATION_FAILED', { reason: 'submission_off' });
    if (!files?.length && !note?.trim()) throw new AppError('VALIDATION_FAILED', { fields: [{ path: 'files', message: 'errors.fileRequired' }] });
    const existing = await tx.homeworkSubmission.findUnique({ where: { homeworkId_studentId: { homeworkId: id, studentId } } });
    if (existing?.status === 'checked') throw new AppError('CONFLICT', { reason: 'already_checked' });
    const fileIds = await this.attachments(tx, p, files, `students/${studentId}/homework`);
    const s = await tx.homeworkSubmission.upsert({
      where: { homeworkId_studentId: { homeworkId: id, studentId } },
      create: { organizationId: p.organizationId, branchId: hw.branchId, homeworkId: id, studentId, fileIds, note: note?.trim().slice(0, 1000) || null, submittedBy: p.userId },
      update: { fileIds, note: note?.trim().slice(0, 1000) || null, status: 'submitted', submittedBy: p.userId, submittedAt: new Date(), remark: null, checkedAt: null, checkedBy: null },
    });
    return { id: s.id, status: s.status };
  }

  /** FR-HW-02 teacher's submitted / not-submitted list. */
  async submissions(p: Principal, id: string) {
    const tx = this.db.tx;
    const hw = await this.homeworkFor(tx, p, id);
    if (hw.branchId !== requireBranch(p)) throw notFound('homework');
    if (p.permissions.get('homework.manage') === 'A' && !(await this.scope.assignedSectionIds(tx, p)).includes(hw.sectionId)) throw notFound('homework');
    const [enrolments, subs] = await Promise.all([
      tx.enrolment.findMany({ where: { sectionId: hw.sectionId, status: 'active' }, include: { student: { select: { firstName: true, lastName: true } } }, orderBy: [{ rollNo: 'asc' }, { student: { firstName: 'asc' } }] }),
      tx.homeworkSubmission.findMany({ where: { homeworkId: id } }),
    ]);
    return {
      homework: { id: hw.id, title: hw.title, dueOn: isoDate(hw.dueOn), allowSubmission: hw.allowSubmission },
      students: enrolments.map((e) => {
        const s = subs.find((x) => x.studentId === e.studentId);
        return { studentId: e.studentId, rollNo: e.rollNo, name: [e.student.firstName, e.student.lastName].filter(Boolean).join(' '), submission: s ? { id: s.id, status: s.status, note: s.note, remark: s.remark, files: s.fileIds.length, submittedAt: s.submittedAt, late: isoDate(s.submittedAt) > isoDate(hw.dueOn) } : null };
      }),
    };
  }

  async check(p: Principal, submissionId: string, input: z.infer<typeof zSubmissionCheck>) {
    const tx = this.db.tx;
    const s = await tx.homeworkSubmission.findFirst({ where: { id: submissionId, branchId: requireBranch(p) }, include: { homework: true } });
    if (!s) throw notFound('submission');
    if (p.permissions.get('homework.manage') === 'A' && !(await this.scope.assignedSectionIds(tx, p)).includes(s.homework.sectionId)) throw notFound('submission');
    await tx.homeworkSubmission.update({ where: { id: submissionId }, data: { status: input.status, remark: input.remark ?? null, checkedBy: p.membershipId, checkedAt: new Date() } });
    return { status: input.status };
  }

  /** Signed URLs for a homework's attachments, or a submission's files. */
  async fileUrls(p: Principal, kind: 'homework' | 'submission', id: string) {
    const tx = this.db.tx;
    let fileIds: string[];
    if (kind === 'homework') {
      const hw = await this.homeworkFor(tx, p, id);
      if (p.permissions.get('homework.view') === 'S') {
        const where = await this.scope.studentWhere(tx, p, 'homework.view');
        const ok = await tx.student.count({ where: { AND: [where, { enrolments: { some: { sectionId: hw.sectionId, status: 'active' } } }] } });
        if (!ok) throw notFound('homework');
      } else if (hw.branchId !== requireBranch(p)) throw notFound('homework');
      fileIds = hw.fileIds;
    } else {
      const s = await tx.homeworkSubmission.findUnique({ where: { id } });
      if (!s) throw notFound('submission');
      if (p.permissions.get('homework.view') === 'S') await this.scope.assertStudent(tx, p, s.studentId, 'homework.view');
      else if (s.branchId !== requireBranch(p)) throw notFound('submission');
      fileIds = s.fileIds;
    }
    const files = await tx.file.findMany({ where: { id: { in: fileIds } } });
    return Promise.all(files.map(async (f) => ({ name: f.originalName, mime: f.mime, url: await this.providers.files.signedUrl(f.bucketKey, URL_TTL_SEC) })));
  }
}
