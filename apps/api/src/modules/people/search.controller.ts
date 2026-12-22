import { Controller, Get } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import { RequirePermission } from '../../common/auth/access.decorators';
import { CurrentPrincipal } from '../../common/auth/principal.decorator';
import { ScopeService } from '../../common/auth/scope.service';
import type { Principal } from '../../common/context/request-context';
import { Db } from '../../common/db/db.service';
import { ZQuery } from '../../common/validation/zod';
import { StudentsService } from './students.service';

const zSearch = z.object({ q: z.string().trim().min(1).max(80) });

/** FR-STU-04 global search: students by name, admission no, guardian mobile or roll no; staff by name/code. Scope-aware. */
@ApiTags('search')
@Controller('search')
export class SearchController {
  constructor(private readonly db: Db, private readonly scope: ScopeService, private readonly students: StudentsService) {}

  @Get()
  @RequirePermission('dashboard.view')
  async search(@CurrentPrincipal() p: Principal, @ZQuery(zSearch) { q }: z.infer<typeof zSearch>) {
    const tx = this.db.tx;
    const out: { students: unknown[]; staff: unknown[] } = { students: [], staff: [] };
    if (p.permissions.has('students.view')) {
      const res = await this.students.list(p, { q, status: 'all', limit: 8 });
      out.students = res.data;
    }
    if (p.permissions.has('staff.view')) {
      const staff = await tx.staff.findMany({
        where: {
          branchId: { in: this.scope.branchIds(p, 'staff.view') },
          OR: [{ name: { contains: q, mode: 'insensitive' } }, { employeeCode: { contains: q, mode: 'insensitive' } }],
        },
        select: { id: true, name: true, employeeCode: true, designation: true },
        take: 5,
      });
      out.staff = staff;
    }
    return out;
  }
}
