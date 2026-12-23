import { Controller, Delete, Get, HttpCode, Param, Post, Put, Query, UploadedFile, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiTags } from '@nestjs/swagger';
import { zCheckIn, zGeofence, zLeaveApply, zLeaveTypes, zStaffMark, zSubstitute } from '@smartschool/contracts';
import { z } from 'zod';
import { RequirePermission } from '../../common/auth/access.decorators';
import { CurrentPrincipal } from '../../common/auth/principal.decorator';
import type { Principal } from '../../common/context/request-context';
import { AppError } from '../../common/errors/app-error';
import { Id } from '../../common/validation/uuid.pipe';
import { ApiZodBody, ZBody } from '../../common/validation/zod';
import { StaffOpsService } from './staff-ops.service';

const isoOrUndefined = (d?: string) => (d && /^\d{4}-\d{2}-\d{2}$/.test(d) ? d : undefined);
const zDecision = z.object({ decision: z.enum(['approve', 'reject']), comment: z.string().trim().max(300).optional() });

@ApiTags('staff-attendance')
@Controller('staff-attendance')
export class StaffAttendanceController {
  constructor(private readonly svc: StaffOpsService) {}

  @Get('me') @RequirePermission('staff.checkin')
  me(@CurrentPrincipal() p: Principal) { return this.svc.myDay(p); }

  @Post('check-in') @RequirePermission('staff.checkin') @HttpCode(200) @ApiZodBody(zCheckIn)
  checkIn(@CurrentPrincipal() p: Principal, @ZBody(zCheckIn) b: z.infer<typeof zCheckIn>) { return this.svc.checkIn(p, b); }

  @Post('check-out') @RequirePermission('staff.checkin') @HttpCode(200)
  checkOut(@CurrentPrincipal() p: Principal) { return this.svc.checkOut(p); }

  @Get() @RequirePermission('staff.manage')
  day(@CurrentPrincipal() p: Principal, @Query('date') date?: string) { return this.svc.day(p, isoOrUndefined(date)); }

  @Put() @RequirePermission('staff.manage') @ApiZodBody(zStaffMark)
  mark(@CurrentPrincipal() p: Principal, @ZBody(zStaffMark) b: z.infer<typeof zStaffMark>) { return this.svc.mark(p, b); }

  @Put('geofence') @RequirePermission('branch.settings.manage') @ApiZodBody(zGeofence)
  geofence(@CurrentPrincipal() p: Principal, @ZBody(zGeofence) b: z.infer<typeof zGeofence>) { return this.svc.setGeofence(p, b); }

  @Post('import') @RequirePermission('staff.manage') @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 2 * 1024 * 1024, files: 1 } }))
  import(@CurrentPrincipal() p: Principal, @UploadedFile() file?: { buffer: Buffer; originalname: string }) {
    if (!file || !/\.csv$/i.test(file.originalname)) throw new AppError('VALIDATION_FAILED', { fields: [{ path: 'file', message: 'errors.fileType' }] });
    return this.svc.importCsv(p, file.buffer.toString('utf8'));
  }
}

@ApiTags('leave')
@Controller('leave')
export class LeaveController {
  constructor(private readonly svc: StaffOpsService) {}

  @Get('types') @RequirePermission('leave.staff.apply')
  types(@CurrentPrincipal() p: Principal) { return this.svc.types(p); }

  @Put('types') @RequirePermission('leave.staff.approve') @ApiZodBody(zLeaveTypes)
  saveTypes(@CurrentPrincipal() p: Principal, @ZBody(zLeaveTypes) b: z.infer<typeof zLeaveTypes>) { return this.svc.saveTypes(p, b); }

  @Get('me') @RequirePermission('leave.staff.apply')
  mine(@CurrentPrincipal() p: Principal) { return this.svc.myLeave(p); }

  @Post('requests') @RequirePermission('leave.staff.apply') @ApiZodBody(zLeaveApply)
  apply(@CurrentPrincipal() p: Principal, @ZBody(zLeaveApply) b: z.infer<typeof zLeaveApply>) { return this.svc.apply(p, b); }

  @Post('requests/:id/cancel') @RequirePermission('leave.staff.apply') @HttpCode(200)
  cancel(@CurrentPrincipal() p: Principal, @Param('id', Id) id: string) { return this.svc.cancel(p, id); }

  @Get('requests') @RequirePermission('leave.staff.approve')
  requests(@CurrentPrincipal() p: Principal, @Query('status') status?: string) { return this.svc.requests(p, ['pending', 'approved', 'rejected', 'cancelled'].includes(status ?? '') ? status : undefined); }

  @Post('requests/:id/decision') @RequirePermission('leave.staff.approve') @HttpCode(200) @ApiZodBody(zDecision)
  decide(@CurrentPrincipal() p: Principal, @Param('id', Id) id: string, @ZBody(zDecision) b: z.infer<typeof zDecision>) { return this.svc.decide(p, id, b.decision, b.comment); }
}

@ApiTags('substitutions')
@Controller('substitutions')
export class SubstitutionsController {
  constructor(private readonly svc: StaffOpsService) {}

  @Get() @RequirePermission('timetable.manage')
  board(@CurrentPrincipal() p: Principal, @Query('date') date?: string) { return this.svc.substitutionBoard(p, isoOrUndefined(date)); }

  @Post() @RequirePermission('timetable.manage') @ApiZodBody(zSubstitute)
  assign(@CurrentPrincipal() p: Principal, @ZBody(zSubstitute) b: z.infer<typeof zSubstitute>) { return this.svc.assignSubstitute(p, b); }

  @Delete(':id') @RequirePermission('timetable.manage') @HttpCode(200)
  remove(@CurrentPrincipal() p: Principal, @Param('id', Id) id: string) { return this.svc.removeSubstitute(p, id); }
}
