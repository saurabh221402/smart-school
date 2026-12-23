import { Controller, Get, Param, Put, Query } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { zBellSchedule, zSlotSet } from '@smartschool/contracts';
import type { z } from 'zod';
import { RequirePermission } from '../../common/auth/access.decorators';
import { CurrentPrincipal } from '../../common/auth/principal.decorator';
import type { Principal } from '../../common/context/request-context';
import { Id } from '../../common/validation/uuid.pipe';
import { ApiZodBody, ZBody } from '../../common/validation/zod';
import { TimetableService } from './timetable.service';

@ApiTags('timetable')
@Controller('timetable')
export class TimetableController {
  constructor(private readonly svc: TimetableService) {}

  @Get('bell-schedule') @RequirePermission('dashboard.view', 'A')
  schedule(@CurrentPrincipal() p: Principal) { return this.svc.schedule(p); }

  @Put('bell-schedule') @RequirePermission('timetable.manage') @ApiZodBody(zBellSchedule)
  saveSchedule(@CurrentPrincipal() p: Principal, @ZBody(zBellSchedule) b: z.infer<typeof zBellSchedule>) { return this.svc.saveSchedule(p, b); }

  @Get('sections/:sectionId') @RequirePermission('dashboard.view', 'A')
  section(@CurrentPrincipal() p: Principal, @Param('sectionId', Id) id: string) { return this.svc.section(p, id); }

  @Put('sections/:sectionId/slots') @RequirePermission('timetable.manage') @ApiZodBody(zSlotSet)
  setSlot(@CurrentPrincipal() p: Principal, @Param('sectionId', Id) id: string, @ZBody(zSlotSet) b: z.infer<typeof zSlotSet>) { return this.svc.setSlot(p, id, b); }

  @Get('me') @RequirePermission('dashboard.view', 'A')
  mine(@CurrentPrincipal() p: Principal, @Query('date') date?: string) { return this.svc.mine(p, date && /^\d{4}-\d{2}-\d{2}$/.test(date) ? date : undefined); }

  @Get('students/:studentId') @RequirePermission('students.view')
  student(@CurrentPrincipal() p: Principal, @Param('studentId', Id) id: string) { return this.svc.student(p, id); }
}
