import { Injectable } from '@nestjs/common';
import { type BankDetails, maskMobile, type StaffInput, type zStaffUpdate } from '@smartschool/contracts';
import { nextSequence, type Prisma, type Tx } from '@smartschool/db';
import type { z } from 'zod';
import { AuditService } from '../../common/audit/audit.service';
import { IamService } from '../../common/auth/iam.service';
import { requireBranch } from '../../common/auth/principal.decorator';
import { ScopeService } from '../../common/auth/scope.service';
import type { Principal } from '../../common/context/request-context';
import { FieldCrypto } from '../../common/crypto/field-crypto';
import { Db } from '../../common/db/db.service';
import { AppError, notFound } from '../../common/errors/app-error';
import { IdentityService } from './identity.service';

const STAFF_ROLES = new Set(['principal', 'branch_admin', 'accountant', 'teacher', 'staff']);
const asDate = (s?: string) => (s ? new Date(`${s}T00:00:00.000Z`) : undefined);

/** FR-STF-01 staff directory; creates the account, membership and invitation in one step. */
@Injectable()
export class StaffService {
  constructor(
    private readonly db: Db,
    private readonly audit: AuditService,
    private readonly scope: ScopeService,
    private readonly crypto: FieldCrypto,
    private readonly identity: IdentityService,
    private readonly iam: IamService,
  ) {}

  async create(p: Principal, input: StaffInput, opts: { importId?: string; tx?: Tx } = {}) {
    const tx = opts.tx ?? this.db.tx;
    const branchId = requireBranch(p);
    const role = await this.identity.roleId(tx, p.organizationId, input.role);
    if (!STAFF_ROLES.has(role.base)) throw new AppError('VALIDATION_FAILED', { fields: [{ path: 'role', message: 'not a staff role' }] });
    if (role.base === 'principal' && p.permissions.get('staff.manage') !== 'O' && p.baseRoleKey !== 'principal') throw new AppError('FORBIDDEN');

    const user = await this.identity.ensureUser(tx, { mobile: input.mobile, name: input.name, email: input.email ?? null });
    if (await tx.staff.findFirst({ where: { branchId, userId: user.id } })) throw new AppError('CONFLICT', { field: 'mobile' });
    const employeeCode = input.employeeCode ?? `EMP-${String(await nextSequence(tx, { organizationId: p.organizationId, branchId, key: 'employee' })).padStart(4, '0')}`;
    if (await tx.staff.findFirst({ where: { branchId, employeeCode } })) throw new AppError('CONFLICT', { field: 'employeeCode' });

    const membership = await this.identity.ensureMembership(tx, { userId: user.id, organizationId: p.organizationId, branchId, roleId: role.id });
    const staff = await tx.staff.create({
      data: {
        organizationId: p.organizationId,
        branchId,
        userId: user.id,
        membershipId: membership.id,
        employeeCode,
        name: input.name,
        mobile: input.mobile,
        email: input.email ?? null,
        designation: input.designation ?? null,
        department: input.department ?? null,
        type: input.type,
        joinedOn: asDate(input.joinedOn) ?? null,
        qualification: input.qualification ?? null,
        importId: opts.importId ?? null,
      },
    });
    if (input.sendInvite && user.status === 'invited') await this.sendInvite(tx, p, staff.id);
    if (!opts.importId) await this.audit.record({ action: 'staff.create', entityType: 'staff', entityId: staff.id, after: { ...staff, role: role.key } }, tx);
    return { id: staff.id, employeeCode, membershipId: membership.id };
  }

  async sendInvite(tx: Tx, p: Principal, staffId: string) {
    const staff = await tx.staff.findFirst({ where: { id: staffId, branchId: { in: this.scope.branchIds(p, 'staff.manage') } } });
    if (!staff?.membershipId) throw notFound('staff');
    const membership = await tx.membership.findUniqueOrThrow({ where: { id: staff.membershipId } });
    const user = await tx.user.findUniqueOrThrow({ where: { id: staff.userId } });
    const org = await tx.organization.findUniqueOrThrow({ where: { id: p.organizationId } });
    await this.identity.invite(tx, {
      organizationId: p.organizationId,
      branchId: staff.branchId,
      userId: staff.userId,
      membershipId: membership.id,
      roleId: membership.roleId,
      mobile: staff.mobile,
      name: staff.name,
      invitedBy: p.userId,
      schoolName: org.name,
      language: user.preferredLanguage,
    });
    return { sent: true };
  }

  async list(p: Principal, q: { q?: string; status?: 'active' | 'left' | 'all' }) {
    const tx = this.db.tx;
    const where: Prisma.StaffWhereInput = { branchId: { in: this.scope.branchIds(p, 'staff.view') } };
    if (q.status !== 'all') where.status = q.status ?? 'active';
    if (q.q) {
      const s = q.q.trim();
      where.OR = [{ name: { contains: s, mode: 'insensitive' } }, { employeeCode: { contains: s, mode: 'insensitive' } }, { mobile: { contains: s.replace(/\D/g, '') || s } }];
    }
    const rows = await tx.staff.findMany({ where, orderBy: { name: 'asc' }, take: 500 });
    const memberships = await tx.membership.findMany({ where: { id: { in: rows.map((r) => r.membershipId).filter((x): x is string => !!x) } }, include: { role: true } });
    const roleBy = new Map(memberships.map((m) => [m.id, m.role.baseRoleKey ?? m.role.key]));
    const users = await tx.user.findMany({ where: { id: { in: rows.map((r) => r.userId) } }, select: { id: true, status: true } });
    const activated = new Map(users.map((u) => [u.id, u.status === 'active']));
    return rows.map(({ bankDetailsEnc: _b, ...r }) => ({ ...r, role: r.membershipId ? (roleBy.get(r.membershipId) ?? null) : null, activated: activated.get(r.userId) ?? false }));
  }

  async get(p: Principal, id: string) {
    const tx = this.db.tx;
    const staff = await tx.staff.findFirst({ where: { id, branchId: { in: this.scope.branchIds(p, 'staff.view') } } });
    if (!staff) throw notFound('staff');
    const { bankDetailsEnc, ...rest } = staff;
    const canSeeBank = p.permissions.has('payroll.manage');
    let bank: (BankDetails & { masked: boolean }) | null = null;
    if (bankDetailsEnc) {
      const d = this.crypto.decryptJson<BankDetails>(bankDetailsEnc);
      bank = canSeeBank
        ? { ...d, masked: false }
        : { accountName: d.accountName, accountNumber: `••••${d.accountNumber.slice(-4)}`, ifsc: d.ifsc, bankName: d.bankName, masked: true };
    }
    const assignments = staff.membershipId ? await tx.teacherAssignment.findMany({ where: { membershipId: staff.membershipId }, include: { section: { include: { class: true } } } }) : [];
    const subjects = await tx.subject.findMany({ where: { id: { in: assignments.map((a) => a.subjectId).filter((x): x is string => !!x) } } });
    const subjectName = new Map(subjects.map((s) => [s.id, s.name]));
    const user = await tx.user.findUniqueOrThrow({ where: { id: staff.userId }, select: { status: true } });
    return {
      ...rest,
      activated: user.status === 'active',
      bank,
      assignments: assignments.map((a) => ({ id: a.id, className: a.section.class.name, sectionName: a.section.name, subject: a.subjectId ? subjectName.get(a.subjectId) : null, isClassTeacher: a.isClassTeacher })),
    };
  }

  async update(p: Principal, id: string, input: z.infer<typeof zStaffUpdate>) {
    const tx = this.db.tx;
    const before = await tx.staff.findFirst({ where: { id, branchId: { in: this.scope.branchIds(p, 'staff.manage') } } });
    if (!before) throw notFound('staff');
    const { joinedOn, ...fields } = input;
    const after = await tx.staff.update({ where: { id }, data: { ...fields, ...(joinedOn !== undefined ? { joinedOn: asDate(joinedOn) ?? null } : {}) } });
    await this.audit.record({ action: 'staff.update', entityType: 'staff', entityId: id, before, after, branchId: before.branchId });
    return { id };
  }

  /** Bank details are encrypted at rest; the audit log records that they changed, never the values. */
  async setBank(p: Principal, id: string, details: BankDetails) {
    const tx = this.db.tx;
    const staff = await tx.staff.findFirst({ where: { id, branchId: { in: this.scope.branchIds(p, 'staff.manage') } } });
    if (!staff) throw notFound('staff');
    await tx.staff.update({ where: { id }, data: { bankDetailsEnc: this.crypto.encryptJson(details), bankLast4: details.accountNumber.slice(-4) } });
    await this.audit.record({ action: 'staff.bank_details', entityType: 'staff', entityId: id, after: { bankLast4: details.accountNumber.slice(-4) } });
    return { id };
  }

  async markLeft(p: Principal, id: string) {
    const tx = this.db.tx;
    const staff = await tx.staff.findFirst({ where: { id, branchId: { in: this.scope.branchIds(p, 'staff.manage') } } });
    if (!staff) throw notFound('staff');
    if (staff.userId === p.userId) throw new AppError('VALIDATION_FAILED', { reason: 'cannot_remove_self' });
    await tx.staff.update({ where: { id }, data: { status: 'left' } });
    if (staff.membershipId) {
      await tx.membership.update({ where: { id: staff.membershipId }, data: { status: 'ended' } });
      await tx.teacherAssignment.deleteMany({ where: { membershipId: staff.membershipId } });
      this.iam.invalidate(staff.membershipId);
    }
    await this.audit.record({ action: 'staff.left', entityType: 'staff', entityId: id, before: { status: staff.status, mobile: maskMobile(staff.mobile) } });
    return { id };
  }
}
