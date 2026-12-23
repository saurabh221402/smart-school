import { Controller, Get, Header, Param, StreamableFile } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import { RequirePermission } from '../../common/auth/access.decorators';
import { CurrentPrincipal } from '../../common/auth/principal.decorator';
import type { Principal } from '../../common/context/request-context';
import { Id } from '../../common/validation/uuid.pipe';
import { ZQuery } from '../../common/validation/zod';
import { AnalyticsService } from './analytics.service';

const zRange = z.object({ from: z.iso.date(), to: z.iso.date() });
const zPeriod = z.object({ period: z.enum(['weeks', 'months']).default('months') });
const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

@ApiTags('analytics')
@Controller('analytics')
export class AnalyticsController {
  constructor(private readonly svc: AnalyticsService) {}

  @Get('branches') @RequirePermission('reports.view', 'O')
  branches(@CurrentPrincipal() p: Principal, @ZQuery(zRange) q: z.infer<typeof zRange>) { return this.svc.compareBranches(p, q.from, q.to); }

  @Get('branches/xlsx') @RequirePermission('reports.view', 'O') @Header('Content-Type', XLSX)
  async branchesXlsx(@CurrentPrincipal() p: Principal, @ZQuery(zRange) q: z.infer<typeof zRange>) {
    return new StreamableFile(await this.svc.compareXlsx(p, q.from, q.to), { disposition: 'attachment; filename="branches.xlsx"' });
  }

  @Get('chairman') @RequirePermission('reports.view', 'B')
  chairman(@CurrentPrincipal() p: Principal, @ZQuery(zPeriod) q: z.infer<typeof zPeriod>) { return this.svc.chairman(p, q.period); }

  @Get('students/:id') @RequirePermission('students.view')
  student(@CurrentPrincipal() p: Principal, @Param('id', Id) id: string) { return this.svc.student(p, id); }

  @Get('sections/:id/risk') @RequirePermission('students.view', 'A')
  risk(@CurrentPrincipal() p: Principal, @Param('id', Id) id: string) { return this.svc.sectionRisk(p, id); }
}
