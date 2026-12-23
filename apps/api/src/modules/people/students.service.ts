import { Injectable } from '@nestjs/common';
import ExcelJS from 'exceljs';
import { type AdmitInput, type GuardianInput, maskMobile, resolveSetting, type zEnrolmentChange, type zLeave, type zStudentQuery, type zStudentUpdate } from '@smartschool/contracts';
import { formatSequence, nextSequence, type Prisma, type Tx, uuidv7 } from '@smartschool/db';
import type { z } from 'zod';
import { AuditService } from '../../common/audit/audit.service';
import { requireBranch } from '../../common/auth/principal.decorator';
import { ScopeService } from '../../common/auth/scope.service';
import type { Principal } from '../../common/context/request-context';
import { FieldCrypto } from '../../common/crypto/field-crypto';
import { Db } from '../../common/db/db.service';
import { AppError, notFound } from '../../common/errors/app-error';
import { todayIn } from '../../common/time';
import { SettingsService } from '../settings/settings.service';
import { IdentityService } from './identity.service';
import { applyFieldModes, completeness, fieldModes, searchText } from './student-fields';

const asDate = (s?: string) => (s ? new Date(`${s}T00:00:00.000Z`) : undefined);

@Injectable()
export class StudentsService {
  constructor(
    private readonly db: Db,
    private readonly audit: AuditService,
    private readonly scope: ScopeService,
    private readonly crypto: FieldCrypto,
    private readonly identity: IdentityService,
    private readonly settings: SettingsService,
  ) {}

  // ───────────── FR-ADM-04 admit ─────────────

  async admit(p: Principal, raw: AdmitInput, opts: { importId?: string; tx?: Tx } = {}) {
    const tx = opts.tx ?? this.db.tx;
    const branchId = requireBranch(p);
    const input = applyFieldModes(raw, await fieldModes(tx, branchId, 'student'));
    const section = await tx.section.findFirst({ where: { id: input.sectionId, branchId }, include: { class: true } });
    if (!section) throw notFound('section');
    const year = await tx.academicYear.findUniqueOrThrow({ where: { id: section.academicYearId } });
    if (year.status === 'closed') throw new AppError('ACADEMIC_YEAR_CLOSED');
    const branch = await tx.branch.findUniqueOrThrow({ where: { id: branchId } });
    if (branch.archivedAt) throw new AppError('BRANCH_ARCHIVED');

    const admissionNo = input.admissionNo ?? (await this.nextAdmissionNo(tx, p, branch.code, year.name));
    if (await tx.student.findFirst({ where: { branchId, admissionNo }, select: { id: true } })) throw new AppError('DUPLICATE_ADMISSION_NO');

    const student = await tx.student.create({
      data: {
        organizationId: p.organizationId,
        branchId,
        admissionNo,
        firstName: input.firstName,
        middleName: input.middleName ?? null,
        lastName: input.lastName ?? null,
        dob: asDate(input.dob) ?? null,
        gender: input.gender ?? null,
        bloodGroup: input.bloodGroup ?? null,
        category: input.category ?? null,
        religion: input.religion ?? null,
        aadhaarLast4: input.aadhaarLast4 ?? null,
        apaarId: input.apaarId ?? null,
        pen: input.pen ?? null,
        previousSchool: input.previousSchool ?? null,
        address: input.address as Prisma.InputJsonValue,
        medicalNotesEnc: input.medicalNotes ? this.crypto.encrypt(input.medicalNotes) : null,
        admittedOn: asDate(input.admittedOn) ?? todayIn(branch.timezone),
        importId: opts.importId ?? null,
      },
    });

    const guardians = this.normalizePrimary(input.guardians);
    for (const g of guardians) await this.linkGuardian(tx, p, branchId, student.id, g, opts.importId);

    const rollNo = input.rollNo ?? (await this.nextRoll(tx, section.id));
    await tx.enrolment.create({
      data: { organizationId: p.organizationId, branchId, studentId: student.id, academicYearId: year.id, sectionId: section.id, rollNo },
    });
    await tx.student.update({ where: { id: student.id }, data: { searchText: searchText(student, guardians.map((g) => g.mobile)) } });
    await tx.outbox.create({ data: { organizationId: p.organizationId, branchId, eventType: 'student.admitted', payload: { studentId: student.id } } });
    if (!opts.importId) await this.audit.record({ action: 'student.admit', entityType: 'student', entityId: student.id, after: { ...student, guardians: guardians.length } }, tx);
    return { id: student.id, admissionNo, rollNo };
  }

  /**
   * Set-based admission for imports (FR-ONB-03: 2,000 students in under 60 s). Same rules as
   * `admit`, but each table is written with one batched statement instead of per-row queries.
   */
  async bulkAdmit(p: Principal, inputs: AdmitInput[], importId: string, tx: Tx): Promise<number> {
    if (inputs.length === 0) return 0;
    const branchId = requireBranch(p);
    const orgId = p.organizationId;
    const modes = await fieldModes(tx, branchId, 'student');
    const rows = inputs.map((i) => applyFieldModes(i, modes));

    const sections = await tx.section.findMany({ where: { id: { in: [...new Set(rows.map((r) => r.sectionId))] }, branchId } });
    const sectionBy = new Map(sections.map((s) => [s.id, s]));
    const years = await tx.academicYear.findMany({ where: { id: { in: [...new Set(sections.map((s) => s.academicYearId))] } } });
    if (years.some((y) => y.status === 'closed')) throw new AppError('ACADEMIC_YEAR_CLOSED');
    if (rows.some((r) => !sectionBy.has(r.sectionId))) throw notFound('section');

    const branch = await tx.branch.findUniqueOrThrow({ where: { id: branchId } });
    for (const r of rows) {
      if (!r.admissionNo) r.admissionNo = await this.nextAdmissionNo(tx, p, branch.code, years.find((y) => y.id === sectionBy.get(r.sectionId)!.academicYearId)!.name);
    }
    const taken = await tx.student.findMany({ where: { branchId, admissionNo: { in: rows.map((r) => r.admissionNo!) } }, select: { admissionNo: true } });
    if (taken.length) throw new AppError('DUPLICATE_ADMISSION_NO', { admissionNos: taken.map((x) => x.admissionNo).slice(0, 20) });

    // Users (one account per mobile, FR-AUTH-01) and guardians (one per mobile per organization).
    const guardianInputs = new Map<string, GuardianInput>();
    for (const r of rows) for (const g of r.guardians) if (!guardianInputs.has(g.mobile)) guardianInputs.set(g.mobile, g);
    const mobiles = [...guardianInputs.keys()];
    const chunks = <T>(arr: T[], n = 1000) => Array.from({ length: Math.ceil(arr.length / n) }, (_, i) => arr.slice(i * n, i * n + n));
    const knownUsers = new Set((await tx.user.findMany({ where: { mobile: { in: mobiles } }, select: { mobile: true } })).map((u) => u.mobile));
    for (const part of chunks(mobiles.filter((m) => !knownUsers.has(m)))) {
      await tx.user.createMany({
        data: part.map((m) => ({ id: uuidv7(), mobile: m, name: guardianInputs.get(m)!.name, status: 'invited' as const, preferredLanguage: guardianInputs.get(m)!.preferredLanguage })),
        skipDuplicates: true,
      });
    }
    const userBy = new Map((await tx.user.findMany({ where: { mobile: { in: mobiles } }, select: { id: true, mobile: true } })).map((u) => [u.mobile!, u.id]));
    const knownGuardians = new Set((await tx.guardian.findMany({ where: { organizationId: orgId, mobile: { in: mobiles } }, select: { mobile: true } })).map((g) => g.mobile));
    for (const part of chunks(mobiles.filter((m) => !knownGuardians.has(m)))) {
      await tx.guardian.createMany({
        data: part.map((m) => {
          const g = guardianInputs.get(m)!;
          return { id: uuidv7(), organizationId: orgId, userId: userBy.get(m) ?? null, name: g.name, mobile: m, email: g.email ?? null, occupation: g.occupation ?? null, preferredLanguage: g.preferredLanguage, importId };
        }),
        skipDuplicates: true,
      });
    }
    const guardianBy = new Map((await tx.guardian.findMany({ where: { organizationId: orgId, mobile: { in: mobiles } }, select: { id: true, mobile: true } })).map((g) => [g.mobile!, g.id]));

    // Students, guardian links, enrolments with roll numbers continuing per section.
    const maxRoll = await tx.enrolment.groupBy({ by: ['sectionId'], where: { sectionId: { in: sections.map((s) => s.id) } }, _max: { rollNo: true } });
    const nextRoll = new Map(maxRoll.map((m) => [m.sectionId, (m._max.rollNo ?? 0) + 1]));
    const students: Prisma.StudentCreateManyInput[] = [];
    const links: Prisma.StudentGuardianCreateManyInput[] = [];
    const enrolments: Prisma.EnrolmentCreateManyInput[] = [];
    for (const r of rows) {
      const id = uuidv7();
      const section = sectionBy.get(r.sectionId)!;
      const guardians = this.normalizePrimary(r.guardians);
      students.push({
        id,
        organizationId: orgId,
        branchId,
        admissionNo: r.admissionNo!,
        firstName: r.firstName,
        middleName: r.middleName ?? null,
        lastName: r.lastName ?? null,
        dob: asDate(r.dob) ?? null,
        gender: r.gender ?? null,
        bloodGroup: r.bloodGroup ?? null,
        category: r.category ?? null,
        religion: r.religion ?? null,
        aadhaarLast4: r.aadhaarLast4 ?? null,
        apaarId: r.apaarId ?? null,
        pen: r.pen ?? null,
        previousSchool: r.previousSchool ?? null,
        address: r.address as Prisma.InputJsonValue,
        medicalNotesEnc: r.medicalNotes ? this.crypto.encrypt(r.medicalNotes) : null,
        admittedOn: asDate(r.admittedOn) ?? todayIn(branch.timezone),
        importId,
        searchText: searchText({ ...r, admissionNo: r.admissionNo! }, guardians.map((g) => g.mobile)),
      });
      for (const g of guardians) {
        links.push({ organizationId: orgId, studentId: id, guardianId: guardianBy.get(g.mobile)!, relation: g.relation, isPrimary: g.isPrimary, canPickup: g.canPickup, receivesMessages: g.receivesMessages });
      }
      const roll = r.rollNo ?? nextRoll.get(section.id) ?? 1;
      nextRoll.set(section.id, Math.max(nextRoll.get(section.id) ?? 1, roll + 1));
      enrolments.push({ organizationId: orgId, branchId, studentId: id, academicYearId: section.academicYearId, sectionId: section.id, rollNo: roll });
    }
    for (const part of chunks(students, 500)) await tx.student.createMany({ data: part });
    for (const part of chunks(links)) await tx.studentGuardian.createMany({ data: part, skipDuplicates: true });
    for (const part of chunks(enrolments)) await tx.enrolment.createMany({ data: part });

    // One organization-wide parent membership per person (activated on first OTP login; ADR 0010).
    const parentRole = await this.identity.roleId(tx, orgId, 'parent');
    const userIds = [...new Set(mobiles.map((m) => userBy.get(m)).filter((x): x is string => !!x))];
    const existingParents = new Set((await tx.membership.findMany({ where: { organizationId: orgId, roleId: parentRole.id, userId: { in: userIds } }, select: { userId: true } })).map((m) => m.userId));
    for (const part of chunks(userIds.filter((u) => !existingParents.has(u)))) {
      await tx.membership.createMany({ data: part.map((userId) => ({ userId, organizationId: orgId, branchId: null, roleId: parentRole.id })) });
    }
    for (const part of chunks(students)) {
      await tx.outbox.createMany({ data: part.map((s) => ({ organizationId: orgId, branchId, eventType: 'student.admitted', payload: { studentId: s.id!, importId } })) });
    }
    return students.length;
  }

  private async nextAdmissionNo(tx: Tx, p: Principal, branchCode: string, yearName: string) {
    const layers = await this.settings.layers(tx, p.organizationId, p.branchId);
    const pattern = resolveSetting('students.admissionNoPattern', layers);
    const yearPart = yearName.slice(0, 4);
    const seq = await nextSequence(tx, { organizationId: p.organizationId, branchId: p.branchId!, key: 'admission', period: yearPart });
    return formatSequence(pattern, { branch: branchCode, year: yearPart, seq });
  }

  private async nextRoll(tx: Tx, sectionId: string) {
    const max = await tx.enrolment.aggregate({ where: { sectionId }, _max: { rollNo: true } });
    return (max._max.rollNo ?? 0) + 1;
  }

  private normalizePrimary(gs: GuardianInput[]): GuardianInput[] {
    const primaryIdx = Math.max(0, gs.findIndex((g) => g.isPrimary));
    return gs.map((g, i) => ({ ...g, isPrimary: i === primaryIdx }));
  }

  /**
   * Guardian = one row per person per organization (unique mobile), linked to the global
   * user and given a parent membership in this branch (FR-STU-02, FR-AUTH-07).
   */
  private async linkGuardian(tx: Tx, p: Principal, branchId: string, studentId: string, g: GuardianInput, importId?: string) {
    const user = await this.identity.ensureUser(tx, { mobile: g.mobile, name: g.name, email: g.email ?? null, preferredLanguage: g.preferredLanguage });
    let guardian = await tx.guardian.findFirst({ where: { organizationId: p.organizationId, mobile: g.mobile } });
    guardian ??= await tx.guardian.create({
      data: {
        organizationId: p.organizationId,
        userId: user.id,
        name: g.name,
        mobile: g.mobile,
        email: g.email ?? null,
        occupation: g.occupation ?? null,
        preferredLanguage: g.preferredLanguage,
        importId: importId ?? null,
      },
    });
    if (g.isPrimary) await tx.studentGuardian.updateMany({ where: { studentId, isPrimary: true }, data: { isPrimary: false } });
    await tx.studentGuardian.upsert({
      where: { studentId_guardianId: { studentId, guardianId: guardian.id } },
      create: { organizationId: p.organizationId, studentId, guardianId: guardian.id, relation: g.relation, isPrimary: g.isPrimary, canPickup: g.canPickup, receivesMessages: g.receivesMessages },
      update: { relation: g.relation, isPrimary: g.isPrimary, canPickup: g.canPickup, receivesMessages: g.receivesMessages },
    });
    // One organization-wide parent membership: access follows the child links, across branches (ADR 0010).
    const parentRole = await this.identity.roleId(tx, p.organizationId, 'parent');
    await this.identity.ensureMembership(tx, { userId: user.id, organizationId: p.organizationId, branchId: null, roleId: parentRole.id });
    void branchId;
    return guardian;
  }

  // ───────────── FR-STU-04 list/search ─────────────

  async list(p: Principal, q: z.infer<typeof zStudentQuery>) {
    const tx = this.db.tx;
    const scopeWhere = await this.scope.studentWhere(tx, p);
    const branchIds = p.branchId ? [p.branchId] : p.allowedBranchIds;
    const yearIds = (await tx.academicYear.findMany({ where: { branchId: { in: branchIds }, isCurrent: true }, select: { id: true } })).map((y) => y.id);
    const filters: Prisma.StudentWhereInput[] = [scopeWhere];
    if (q.status !== 'all') filters.push({ status: q.status });
    if (q.q) filters.push(this.searchWhere(q.q));
    if (q.sectionId || q.classId) {
      filters.push({ enrolments: { some: { academicYearId: { in: yearIds }, ...(q.sectionId ? { sectionId: q.sectionId } : { section: { classId: q.classId } }) } } });
    }
    const rows = await tx.student.findMany({
      where: { AND: filters },
      orderBy: [{ firstName: 'asc' }, { id: 'asc' }],
      take: q.limit + 1,
      ...(q.cursor ? { cursor: { id: q.cursor }, skip: 1 } : {}),
      include: {
        enrolments: { where: { academicYearId: { in: yearIds } }, include: { section: { include: { class: true } } } },
        guardians: { where: { isPrimary: true }, include: { guardian: true } },
      },
    });
    const hasMore = rows.length > q.limit;
    const page = hasMore ? rows.slice(0, q.limit) : rows;
    const maskPhones = p.permissions.get('students.view') === 'A';
    return {
      data: page.map((s) => this.summary(s, maskPhones)),
      nextCursor: hasMore ? (page.at(-1)?.id ?? null) : null,
    };
  }

  searchWhere(raw: string): Prisma.StudentWhereInput {
    const q = raw.trim().toLowerCase();
    const digits = q.replace(/\D/g, '');
    const or: Prisma.StudentWhereInput[] = [{ searchText: { contains: q } }];
    if (digits.length >= 4 && digits !== q) or.push({ searchText: { contains: digits.slice(-10) } });
    if (/^\d{1,3}$/.test(q)) or.push({ enrolments: { some: { rollNo: Number(q), status: 'active' } } });
    return { OR: or };
  }

  private summary(
    s: Prisma.StudentGetPayload<{ include: { enrolments: { include: { section: { include: { class: true } } } }; guardians: { include: { guardian: true } } } }>,
    maskPhones: boolean,
  ) {
    const e = s.enrolments[0];
    const g = s.guardians[0]?.guardian;
    return {
      id: s.id,
      admissionNo: s.admissionNo,
      name: [s.firstName, s.middleName, s.lastName].filter(Boolean).join(' '),
      status: s.status,
      photoFileId: s.photoFileId,
      className: e ? e.section.class.name : null,
      sectionName: e ? e.section.name : null,
      sectionId: e?.sectionId ?? null,
      rollNo: e?.rollNo ?? null,
      guardianName: g?.name ?? null,
      guardianMobile: g?.mobile ? (maskPhones ? maskMobile(g.mobile) : g.mobile) : null,
    };
  }

  // ───────────── profile ─────────────

  async get(p: Principal, id: string) {
    const tx = this.db.tx;
    await this.scope.assertStudent(tx, p, id);
    const s = await tx.student.findUniqueOrThrow({
      where: { id },
      include: {
        guardians: { include: { guardian: true }, orderBy: { isPrimary: 'desc' } },
        enrolments: { include: { section: { include: { class: true } } }, orderBy: { createdAt: 'desc' } },
        documents: { orderBy: { createdAt: 'desc' } },
      },
    });
    const years = await tx.academicYear.findMany({ where: { id: { in: s.enrolments.map((e) => e.academicYearId) } } });
    const yearName = new Map(years.map((y) => [y.id, { name: y.name, isCurrent: y.isCurrent }]));
    const scope = p.permissions.get('students.view');
    const maskPhones = scope === 'A';
    const guardianUserIds = s.guardians.map((g) => g.guardian.userId).filter((x): x is string => !!x);
    const activeUsers = new Set((await tx.user.findMany({ where: { id: { in: guardianUserIds }, status: 'active' }, select: { id: true } })).map((u) => u.id));
    const { medicalNotesEnc, searchText: _s, ...rest } = s;
    return {
      ...rest,
      medicalNotes: medicalNotesEnc ? this.crypto.decrypt(medicalNotesEnc) : null,
      completeness: completeness(s as unknown as Record<string, unknown>, s.guardians.length),
      guardians: s.guardians.map((link) => ({
        linkId: link.id,
        guardianId: link.guardianId,
        name: link.guardian.name,
        relation: link.relation,
        mobile: link.guardian.mobile ? (maskPhones ? maskMobile(link.guardian.mobile) : link.guardian.mobile) : null,
        email: maskPhones ? null : link.guardian.email,
        occupation: link.guardian.occupation,
        preferredLanguage: link.guardian.preferredLanguage,
        isPrimary: link.isPrimary,
        canPickup: link.canPickup,
        receivesMessages: link.receivesMessages,
        activated: !!link.guardian.userId && activeUsers.has(link.guardian.userId),
      })),
      enrolments: s.enrolments.map((e) => ({
        id: e.id,
        academicYear: yearName.get(e.academicYearId)?.name ?? null,
        isCurrent: yearName.get(e.academicYearId)?.isCurrent ?? false,
        className: e.section.class.name,
        sectionName: e.section.name,
        sectionId: e.sectionId,
        rollNo: e.rollNo,
        status: e.status,
      })),
      canManage: !!p.permissions.get('students.manage') && scope !== 'S' && scope !== 'A',
    };
  }

  async update(p: Principal, id: string, raw: z.infer<typeof zStudentUpdate>) {
    const tx = this.db.tx;
    await this.scope.assertStudent(tx, p, id, 'students.manage');
    const before = await tx.student.findUniqueOrThrow({ where: { id }, include: { guardians: { include: { guardian: true } } } });
    const input = applyFieldModes(raw, await fieldModes(tx, before.branchId, 'student'), true);
    const { medicalNotes, dob, address, ...fields } = input;
    const data: Prisma.StudentUpdateInput = {
      ...fields,
      ...(dob !== undefined ? { dob: asDate(dob) ?? null } : {}),
      ...(address !== undefined ? { address: address as Prisma.InputJsonValue } : {}),
      ...(medicalNotes !== undefined ? { medicalNotesEnc: medicalNotes ? this.crypto.encrypt(medicalNotes) : null } : {}),
    };
    const merged = { ...before, ...fields };
    data.searchText = searchText(merged, before.guardians.map((g) => g.guardian.mobile ?? ''));
    const after = await tx.student.update({ where: { id }, data });
    await this.audit.record({ action: 'student.update', entityType: 'student', entityId: id, before, after, branchId: before.branchId });
    return { id };
  }

  /** FR-STU-06: dues remain; student leaves attendance lists and future invoicing. */
  async markLeft(p: Principal, id: string, input: z.infer<typeof zLeave>) {
    const tx = this.db.tx;
    await this.scope.assertStudent(tx, p, id, 'students.manage');
    const before = await tx.student.findUniqueOrThrow({ where: { id } });
    if (before.status === 'left') return { id };
    await tx.student.update({ where: { id }, data: { status: 'left', leftOn: asDate(input.leftOn), leftReason: input.reason } });
    await tx.enrolment.updateMany({ where: { studentId: id, status: 'active' }, data: { status: 'left' } });
    await tx.outbox.create({ data: { organizationId: p.organizationId, branchId: before.branchId, eventType: 'student.left', payload: { studentId: id } } });
    await this.audit.record({ action: 'student.left', entityType: 'student', entityId: id, before: { status: before.status }, after: input, branchId: before.branchId });
    return { id };
  }

  async changeSection(p: Principal, id: string, input: z.infer<typeof zEnrolmentChange>) {
    const tx = this.db.tx;
    await this.scope.assertStudent(tx, p, id, 'students.manage');
    const section = await tx.section.findFirst({ where: { id: input.sectionId, branchId: requireBranch(p) } });
    if (!section) throw notFound('section');
    const enrolment = await tx.enrolment.findFirst({ where: { studentId: id, academicYearId: section.academicYearId } });
    if (!enrolment) throw notFound('enrolment');
    const after = await tx.enrolment.update({ where: { id: enrolment.id }, data: { sectionId: section.id, rollNo: input.rollNo ?? (await this.nextRoll(tx, section.id)) } });
    await this.audit.record({ action: 'enrolment.change_section', entityType: 'enrolment', entityId: enrolment.id, before: enrolment, after });
    return after;
  }

  // ───────────── guardians ─────────────

  async addGuardian(p: Principal, studentId: string, g: GuardianInput) {
    const tx = this.db.tx;
    await this.scope.assertStudent(tx, p, studentId, 'students.manage');
    const count = await tx.studentGuardian.count({ where: { studentId } });
    if (count >= 4) throw new AppError('VALIDATION_FAILED', { reason: 'max_guardians' });
    const student = await tx.student.findUniqueOrThrow({ where: { id: studentId } });
    const guardian = await this.linkGuardian(tx, p, student.branchId, studentId, { ...g, isPrimary: g.isPrimary || count === 0 });
    await this.refreshSearch(tx, studentId);
    await this.audit.record({ action: 'guardian.link', entityType: 'student', entityId: studentId, after: { guardianId: guardian.id, relation: g.relation } });
    return { guardianId: guardian.id };
  }

  async removeGuardian(p: Principal, studentId: string, linkId: string) {
    const tx = this.db.tx;
    await this.scope.assertStudent(tx, p, studentId, 'students.manage');
    const link = await tx.studentGuardian.findFirst({ where: { id: linkId, studentId } });
    if (!link) throw notFound('guardian');
    if ((await tx.studentGuardian.count({ where: { studentId } })) <= 1) throw new AppError('VALIDATION_FAILED', { reason: 'min_one_guardian' });
    await tx.studentGuardian.delete({ where: { id: linkId } });
    if (link.isPrimary) {
      const next = await tx.studentGuardian.findFirst({ where: { studentId } });
      if (next) await tx.studentGuardian.update({ where: { id: next.id }, data: { isPrimary: true } });
    }
    await this.refreshSearch(tx, studentId);
    await this.audit.record({ action: 'guardian.unlink', entityType: 'student', entityId: studentId, before: link });
  }

  private async refreshSearch(tx: Tx, studentId: string) {
    const s = await tx.student.findUniqueOrThrow({ where: { id: studentId }, include: { guardians: { include: { guardian: true } } } });
    await tx.student.update({ where: { id: studentId }, data: { searchText: searchText(s, s.guardians.map((g) => g.guardian.mobile ?? '')) } });
  }

  /**
   * Wizard step "invite parents" (FR-ONB-02, FR-AUTH-07): one WhatsApp message to every guardian
   * of an active student in the branch who has not signed in yet. Idempotent per day.
   */
  async inviteParents(p: Principal) {
    const tx = this.db.tx;
    const branchId = requireBranch(p);
    const org = await tx.organization.findUniqueOrThrow({ where: { id: p.organizationId }, select: { name: true } });
    const guardians = await tx.guardian.findMany({
      where: { students: { some: { receivesMessages: true, student: { branchId, status: 'active' } } } },
      select: { id: true, userId: true, mobile: true, name: true, preferredLanguage: true },
    });
    const users = await tx.user.findMany({ where: { id: { in: guardians.map((g) => g.userId).filter((x): x is string => !!x) } }, select: { id: true, status: true } });
    const active = new Set(users.filter((u) => u.status === 'active').map((u) => u.id));
    const pending = guardians.filter((g) => g.mobile && !(g.userId && active.has(g.userId)));
    for (const g of pending) {
      await tx.outbox.create({
        data: { organizationId: p.organizationId, branchId, eventType: 'parent.invite', payload: { guardianId: g.id, mobile: g.mobile, name: g.name, language: g.preferredLanguage, school: org.name } },
      });
    }
    await this.audit.record({ action: 'parents.invite', entityType: 'branch', entityId: branchId, after: { count: pending.length } });
    return { queued: pending.length, alreadyActive: guardians.length - pending.length };
  }

  /** FR-STU-07 preview data (full report in R2): students missing key identifiers. */
  /** FR-STU-07: active students missing APAAR ID, PEN, photo or a guardian mobile. */
  async missingData(p: Principal) {
    const tx = this.db.tx;
    const where = await this.scope.studentWhere(tx, p);
    const rows = await tx.student.findMany({
      where: { AND: [where, { status: 'active' }, { OR: [{ apaarId: null }, { pen: null }, { photoFileId: null }, { guardians: { none: { guardian: { mobile: { not: null } } } } }] }] },
      select: {
        id: true, firstName: true, lastName: true, admissionNo: true, apaarId: true, pen: true, photoFileId: true,
        guardians: { select: { guardian: { select: { mobile: true } } } },
        enrolments: { where: { status: 'active' }, select: { rollNo: true, section: { select: { name: true, class: { select: { name: true, order: true } } } } }, take: 1 },
      },
      take: 5000,
    });
    const students = rows.map((r) => {
      const missing = [!r.apaarId && 'apaar', !r.pen && 'pen', !r.photoFileId && 'photo', !r.guardians.some((g) => g.guardian.mobile) && 'guardian_mobile'].filter((x): x is string => !!x);
      const en = r.enrolments[0];
      return { id: r.id, name: [r.firstName, r.lastName].filter(Boolean).join(' '), admissionNo: r.admissionNo, className: en ? `${en.section.class.name}-${en.section.name}` : null, order: en?.section.class.order ?? 99, missing };
    }).sort((a, b) => a.order - b.order || (a.className ?? '').localeCompare(b.className ?? '') || a.name.localeCompare(b.name));
    return {
      total: students.length,
      missingApaar: students.filter((r) => r.missing.includes('apaar')).length,
      missingPen: students.filter((r) => r.missing.includes('pen')).length,
      missingPhoto: students.filter((r) => r.missing.includes('photo')).length,
      missingGuardianMobile: students.filter((r) => r.missing.includes('guardian_mobile')).length,
      students: students.map(({ order: _o, ...rest }) => rest),
    };
  }

  async missingDataXlsx(p: Principal): Promise<Buffer> {
    const r = await this.missingData(p);
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet('Missing data');
    ws.addRow(['Admission no', 'Name', 'Class', 'APAAR ID', 'PEN', 'Photo', 'Guardian mobile']).font = { bold: true };
    for (const s of r.students) ws.addRow([s.admissionNo, s.name, s.className ?? '', s.missing.includes('apaar') ? 'Missing' : '', s.missing.includes('pen') ? 'Missing' : '', s.missing.includes('photo') ? 'Missing' : '', s.missing.includes('guardian_mobile') ? 'Missing' : '']);
    ws.columns.forEach((c) => { c.width = 18; });
    await this.audit.record({ action: 'export.missing_data', entityType: 'student', entityId: null, after: { rows: r.students.length } });
    return Buffer.from(await wb.xlsx.writeBuffer());
  }
}
