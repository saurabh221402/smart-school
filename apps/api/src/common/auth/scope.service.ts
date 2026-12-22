import { Injectable } from '@nestjs/common';
import type { Prisma, Tx } from '@smartschool/db';
import type { Principal } from '../context/request-context';
import { AppError } from '../errors/app-error';

/**
 * Turns a permission's scope (O/B/A/S, PRD 6.3) into concrete data filters. Organization
 * isolation is already guaranteed by RLS; this narrows to branch, assigned sections or self.
 */
@Injectable()
export class ScopeService {
  /** Branch ids the principal may touch for a branch-scoped (O or B) permission. */
  branchIds(p: Principal, permission: string): string[] {
    const scope = p.permissions.get(permission);
    if (!scope) throw new AppError('FORBIDDEN');
    if (scope === 'O') return p.branchId ? [p.branchId] : p.allowedBranchIds;
    return p.branchId ? [p.branchId] : [];
  }

  async currentYearId(tx: Tx, branchId: string): Promise<string | null> {
    const y = await tx.academicYear.findFirst({ where: { branchId, isCurrent: true }, select: { id: true } });
    return y?.id ?? null;
  }

  /** Sections a teacher is assigned to (scope A), from teacher_assignments (FR-ACA-02). */
  async assignedSectionIds(tx: Tx, p: Principal): Promise<string[]> {
    const rows = await tx.teacherAssignment.findMany({ where: { membershipId: p.membershipId }, select: { sectionId: true } });
    return [...new Set(rows.map((r) => r.sectionId))];
  }

  async classTeacherSectionIds(tx: Tx, p: Principal): Promise<string[]> {
    const rows = await tx.teacherAssignment.findMany({ where: { membershipId: p.membershipId, isClassTeacher: true }, select: { sectionId: true } });
    return rows.map((r) => r.sectionId);
  }

  /** Prisma `where` for students visible under `permission` (students.view, attendance.view, …). */
  async studentWhere(tx: Tx, p: Principal, permission = 'students.view'): Promise<Prisma.StudentWhereInput> {
    const scope = p.permissions.get(permission);
    if (!scope) throw new AppError('FORBIDDEN');
    switch (scope) {
      case 'O':
      case 'B':
        return { branchId: { in: this.branchIds(p, permission) } };
      case 'A': {
        const sectionIds = await this.assignedSectionIds(tx, p);
        return { branchId: p.branchId ?? '', enrolments: { some: { sectionId: { in: sectionIds }, status: 'active' } } };
      }
      case 'S':
        return { OR: [{ userId: p.userId }, { guardians: { some: { guardian: { userId: p.userId } } } }] };
    }
  }

  /** Throws 404 when a student id is outside the principal's scope (never 403, PRD 17.4). */
  async assertStudent(tx: Tx, p: Principal, studentId: string, permission = 'students.view'): Promise<void> {
    const where = await this.studentWhere(tx, p, permission);
    const found = await tx.student.findFirst({ where: { AND: [{ id: studentId }, where] }, select: { id: true } });
    if (!found) throw new AppError('NOT_FOUND', { entity: 'student' });
  }
}
