import { Controller, Delete, Get, HttpCode, Param, Post, Put, Query } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { zAttendanceSlot, zDecision, zLeaveRequest, zMarkAttendance } from '@smartschool/contracts';
import { z } from 'zod';
import { RequirePermission } from '../../common/auth/access.decorators';
import { CurrentPrincipal } from '../../common/auth/principal.decorator';
import type { Principal } from '../../common/context/request-context';
import { Id } from '../../common/validation/uuid.pipe';
import { ApiZodBody, ZBody, ZQuery } from '../../common/validation/zod';
import { AttendanceService } from './attendance.service';
import { PeriodAttendanceService } from './period-attendance.service';

const zDateQ = z.object({ date: z.iso.date().optional() });
const zSlotQ = zDateQ.extend({ slot: zAttendanceSlot.optional() });

@ApiTags('attendance')
@Controller('attendance')
export class AttendanceController {
  constructor(private readonly svc: AttendanceService, private readonly periods: PeriodAttendanceService) {}

  /** FR-ATT-00 period-wise: the periods this teacher marks today. */
  @Get('my-periods')
  @RequirePermission('attendance.mark')
  myPeriods(@CurrentPrincipal() p: Principal, @ZQuery(zDateQ) q: z.infer<typeof zDateQ>) {
    return this.periods.myPeriods(p, q.date);
  }

  @Get('sections')
  @RequirePermission('attendance.view')
  sections(@CurrentPrincipal() p: Principal, @ZQuery(zDateQ) q: z.infer<typeof zDateQ>) {
    return this.svc.sections(p, q.date);
  }

  @Get('sections/:sectionId')
  @RequirePermission('attendance.view')
  roster(@CurrentPrincipal() p: Principal, @Param('sectionId', Id) sectionId: string, @ZQuery(zSlotQ) q: z.infer<typeof zSlotQ>) {
    return q.slot && q.slot !== 'day' ? this.periods.roster(p, sectionId, q.date, q.slot) : this.svc.roster(p, sectionId, q.date);
  }

  @Put('sections/:sectionId')
  @RequirePermission('attendance.mark')
  @ApiZodBody(zMarkAttendance)
  mark(@CurrentPrincipal() p: Principal, @Param('sectionId', Id) sectionId: string, @ZQuery(zSlotQ) q: z.infer<typeof zSlotQ>, @ZBody(zMarkAttendance) body: z.infer<typeof zMarkAttendance>) {
    return q.slot && q.slot !== 'day' ? this.periods.mark(p, sectionId, q.date, q.slot, body) : this.svc.mark(p, sectionId, q.date, body);
  }

  @Get('reports/daily')
  @RequirePermission('reports.view')
  daily(@CurrentPrincipal() p: Principal, @ZQuery(zDateQ) q: z.infer<typeof zDateQ>) {
    return this.svc.daily(p, q.date);
  }

  @Get('reports/register')
  @RequirePermission('reports.view')
  register(@CurrentPrincipal() p: Principal, @Query('sectionId', Id) sectionId: string, @Query('month') month: string) {
    return this.svc.register(p, sectionId, month);
  }

  @Get('reports/chronic')
  @RequirePermission('reports.view')
  chronic(@CurrentPrincipal() p: Principal, @Query('threshold') threshold?: string) {
    const t = Number(threshold);
    return this.svc.chronic(p, Number.isFinite(t) && t > 0 && t <= 100 ? t : undefined);
  }

  @Get('students/:studentId')
  @RequirePermission('attendance.view')
  student(@CurrentPrincipal() p: Principal, @Param('studentId', Id) studentId: string) {
    return this.svc.student(p, studentId);
  }

  @Post('leave-requests')
  @RequirePermission('leave.student.apply')
  @ApiZodBody(zLeaveRequest)
  requestLeave(@CurrentPrincipal() p: Principal, @ZBody(zLeaveRequest) body: z.infer<typeof zLeaveRequest>) {
    return this.svc.requestLeave(p, body);
  }

  @Get('leave-requests')
  @RequirePermission('attendance.view')
  listLeave(@CurrentPrincipal() p: Principal, @Query('status') status?: string) {
    return this.svc.listLeave(p, status);
  }

  @Post('leave-requests/:id/decision')
  @RequirePermission('leave.student.approve')
  @HttpCode(200)
  decide(@CurrentPrincipal() p: Principal, @Param('id', Id) id: string, @ZBody(zDecision) body: z.infer<typeof zDecision>) {
    return this.svc.decideLeave(p, id, body.decision, body.comment);
  }

  @Delete('leave-requests/:id')
  @RequirePermission('leave.student.apply')
  @HttpCode(204)
  cancel(@CurrentPrincipal() p: Principal, @Param('id', Id) id: string) {
    return this.svc.cancelLeave(p, id);
  }
}
