import { randomBytes, randomInt } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { resolveSetting, zMobile } from '@smartschool/contracts';
import { settingLayers } from '@smartschool/db';
import { AuditService } from '../../common/audit/audit.service';
import { ScopeService } from '../../common/auth/scope.service';
import type { Principal } from '../../common/context/request-context';
import { Db } from '../../common/db/db.service';
import { AppError, notFound } from '../../common/errors/app-error';
import { hashPassword, passwordProblem } from '../auth/password';
import { IdentityService } from './identity.service';

const mask = (m: string | null) => (m ? `••••••${m.slice(-4)}` : null);
const slug = (s: string) => s.toLowerCase().normalize('NFKD').replace(/[^a-z]/g, '').slice(0, 12) || 'student';

/**
 * FR-AUTH-08 student login: off by default; when the school enables it for the class, a student
 * signs in with their own mobile (OTP) or a school-created username and password. Parents see
 * the account and when the child last signed in.
 */
@Injectable()
export class StudentLoginService {
  constructor(private readonly db: Db, private readonly scope: ScopeService, private readonly audit: AuditService, private readonly identity: IdentityService) {}

  private async context(p: Principal, studentId: string, permission: string) {
    const tx = this.db.tx;
    await this.scope.assertStudent(tx, p, studentId, permission);
    const student = await tx.student.findUniqueOrThrow({ where: { id: studentId } });
    const enrolment = await tx.enrolment.findFirst({ where: { studentId, status: 'active' }, include: { section: { include: { class: true } } }, orderBy: { createdAt: 'desc' } });
    const layers = await settingLayers(tx, student.organizationId, student.branchId);
    const allowed = resolveSetting('students.login.enabled', layers) && !!enrolment && (resolveSetting('students.login.classes', layers) as string[]).includes(enrolment.section.class.name);
    return { tx, student, allowed };
  }

  async status(p: Principal, studentId: string) {
    const { tx, student, allowed } = await this.context(p, studentId, 'students.view');
    const user = student.userId ? await tx.user.findUnique({ where: { id: student.userId } }) : null;
    const membership = user ? await tx.membership.findFirst({ where: { userId: user.id, organizationId: student.organizationId, status: 'active', role: { key: 'student' } } }) : null;
    return { allowed, hasLogin: !!membership, username: user?.username ?? null, mobile: mask(user?.mobile ?? null), lastLoginAt: user?.lastLoginAt ?? null };
  }

  async create(p: Principal, studentId: string, input: { mobile?: string; password?: string }) {
    const { tx, student, allowed } = await this.context(p, studentId, 'students.manage');
    if (!allowed) throw new AppError('CONFLICT', { reason: 'student_login_disabled' });
    const name = [student.firstName, student.lastName].filter(Boolean).join(' ');
    let user;
    let password: string | null = null;
    if (input.mobile) {
      const m = zMobile.safeParse(input.mobile);
      if (!m.success) throw new AppError('VALIDATION_FAILED', { fields: [{ path: 'mobile', message: 'errors.invalidMobile' }] });
      // A guardian's number cannot become the child's login (one person, one account).
      if (await tx.guardian.findFirst({ where: { mobile: m.data, students: { some: { studentId } } } })) throw new AppError('CONFLICT', { reason: 'guardian_mobile' });
      user = await this.identity.ensureUser(tx, { mobile: m.data, name });
    } else {
      password = input.password ?? `${randomBytes(4).toString('hex')}-${randomInt(1000, 9999)}`;
      const problem = passwordProblem(password);
      if (problem) throw new AppError('VALIDATION_FAILED', { fields: [{ path: 'password', message: problem }] });
      let username = '';
      for (let i = 0; i < 10 && !username; i++) {
        const candidate = `${slug(student.firstName)}${randomInt(1000, 99999)}`;
        if (!(await tx.user.findUnique({ where: { username: candidate } }))) username = candidate;
      }
      user = student.userId ? await tx.user.findUniqueOrThrow({ where: { id: student.userId } }) : null;
      user = user
        ? await tx.user.update({ where: { id: user.id }, data: { username: user.username ?? username, passwordHash: await hashPassword(password), status: 'active' } })
        : await tx.user.create({ data: { name, username, passwordHash: await hashPassword(password), status: 'active' } });
    }
    const role = await this.identity.roleId(tx, student.organizationId, 'student');
    await this.identity.ensureMembership(tx, { userId: user.id, organizationId: student.organizationId, branchId: student.branchId, roleId: role.id });
    await tx.student.update({ where: { id: studentId }, data: { userId: user.id } });
    await this.audit.record({ action: 'student.login.create', entityType: 'student', entityId: studentId, after: { mode: input.mobile ? 'mobile' : 'username', username: user.username } });
    return { username: user.username, password, mobile: mask(user.mobile) };
  }

  async remove(p: Principal, studentId: string) {
    const { tx, student } = await this.context(p, studentId, 'students.manage');
    if (!student.userId) return { removed: false };
    await tx.membership.updateMany({ where: { userId: student.userId, organizationId: student.organizationId, role: { key: 'student' } }, data: { status: 'ended' } });
    await this.audit.record({ action: 'student.login.remove', entityType: 'student', entityId: studentId });
    return { removed: true };
  }
}
