import { Controller, Delete, Get, HttpCode, Param, Patch, Post, Put, Query } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { zAssignment, zClassBulk, zClassCreate, zClassSubjects, zSectionCreate, zSectionUpdate, zSubjectCreate, zSubjectUpdate } from '@smartschool/contracts';
import { z } from 'zod';
import { RequirePermission } from '../../common/auth/access.decorators';
import { CurrentPrincipal } from '../../common/auth/principal.decorator';
import type { Principal } from '../../common/context/request-context';
import { Id } from '../../common/validation/uuid.pipe';
import { ApiZodBody, ZBody } from '../../common/validation/zod';
import { AcademicsService } from './academics.service';
import { RolloverService } from './rollover.service';
import { TxTimeout } from '../../common/db/tenant-transaction.interceptor';

const zRollover = z.object({ name: z.string().trim().regex(/^\d{4}-\d{2}$/), startsOn: z.iso.date(), endsOn: z.iso.date(), detainedStudentIds: z.array(z.uuid()).max(5000).default([]) });

const optionalId = (v?: string) => (v && /^[0-9a-f-]{36}$/i.test(v) ? v : undefined);

@ApiTags('academics')
@Controller('academics')
export class AcademicsController {
  constructor(private readonly svc: AcademicsService, private readonly rollover: RolloverService) {}

  @Get('classes')
  @RequirePermission('dashboard.view')
  classes(@CurrentPrincipal() p: Principal, @Query('yearId') yearId?: string) {
    return this.svc.listClasses(p, optionalId(yearId));
  }

  @Post('classes')
  @RequirePermission('academics.manage')
  @ApiZodBody(zClassCreate)
  createClass(@CurrentPrincipal() p: Principal, @ZBody(zClassCreate) body: z.infer<typeof zClassCreate>, @Query('yearId') yearId?: string) {
    return this.svc.createClass(p, body, optionalId(yearId));
  }

  @Post('classes/bulk')
  @RequirePermission('academics.manage')
  @ApiZodBody(zClassBulk)
  bulk(@CurrentPrincipal() p: Principal, @ZBody(zClassBulk) body: z.infer<typeof zClassBulk>, @Query('yearId') yearId?: string) {
    return this.svc.bulkCreate(p, body, optionalId(yearId));
  }

  @Delete('classes/:id')
  @RequirePermission('academics.manage')
  @HttpCode(204)
  deleteClass(@CurrentPrincipal() p: Principal, @Param('id', Id) id: string) {
    return this.svc.deleteClass(p, id);
  }

  @Put('classes/:id/subjects')
  @RequirePermission('academics.manage')
  @ApiZodBody(zClassSubjects)
  setSubjects(@CurrentPrincipal() p: Principal, @Param('id', Id) id: string, @ZBody(zClassSubjects) body: z.infer<typeof zClassSubjects>) {
    return this.svc.setClassSubjects(p, id, body);
  }

  @Post('sections')
  @RequirePermission('academics.manage')
  @ApiZodBody(zSectionCreate)
  createSection(@CurrentPrincipal() p: Principal, @ZBody(zSectionCreate) body: z.infer<typeof zSectionCreate>) {
    return this.svc.createSection(p, body);
  }

  @Patch('sections/:id')
  @RequirePermission('academics.manage')
  @ApiZodBody(zSectionUpdate)
  updateSection(@CurrentPrincipal() p: Principal, @Param('id', Id) id: string, @ZBody(zSectionUpdate) body: z.infer<typeof zSectionUpdate>) {
    return this.svc.updateSection(p, id, body);
  }

  @Delete('sections/:id')
  @RequirePermission('academics.manage')
  @HttpCode(204)
  deleteSection(@CurrentPrincipal() p: Principal, @Param('id', Id) id: string) {
    return this.svc.deleteSection(p, id);
  }

  @Get('sections/:id/assignments')
  @RequirePermission('academics.manage')
  assignments(@CurrentPrincipal() p: Principal, @Param('id', Id) id: string) {
    return this.svc.listAssignments(p, id);
  }

  @Get('subjects')
  @RequirePermission('dashboard.view')
  subjects(@CurrentPrincipal() p: Principal) {
    return this.svc.listSubjects(p);
  }

  @Post('subjects')
  @RequirePermission('academics.manage')
  @ApiZodBody(zSubjectCreate)
  createSubject(@CurrentPrincipal() p: Principal, @ZBody(zSubjectCreate) body: z.infer<typeof zSubjectCreate>) {
    return this.svc.createSubject(p, body);
  }

  @Post('subjects/defaults')
  @RequirePermission('academics.manage')
  defaults(@CurrentPrincipal() p: Principal) {
    return this.svc.addDefaultSubjects(p);
  }

  @Patch('subjects/:id')
  @RequirePermission('academics.manage')
  @ApiZodBody(zSubjectUpdate)
  updateSubject(@CurrentPrincipal() p: Principal, @Param('id', Id) id: string, @ZBody(zSubjectUpdate) body: z.infer<typeof zSubjectUpdate>) {
    return this.svc.updateSubject(p, id, body);
  }

  @Get('teachers')
  @RequirePermission('academics.manage')
  teachers(@CurrentPrincipal() p: Principal) {
    return this.svc.teachers(p);
  }

  @Post('assignments')
  @RequirePermission('academics.manage')
  @ApiZodBody(zAssignment)
  assign(@CurrentPrincipal() p: Principal, @ZBody(zAssignment) body: z.infer<typeof zAssignment>) {
    return this.svc.assign(p, body);
  }

  @Delete('assignments/:id')
  @RequirePermission('academics.manage')
  @HttpCode(204)
  unassign(@CurrentPrincipal() p: Principal, @Param('id', Id) id: string) {
    return this.svc.unassign(p, id);
  }

  @Post('rollover/preview')
  @RequirePermission('academics.manage')
  @HttpCode(200)
  @ApiZodBody(zRollover)
  rolloverPreview(@CurrentPrincipal() p: Principal, @ZBody(zRollover) body: z.infer<typeof zRollover>) {
    return this.rollover.preview(p, body);
  }

  /** FR-TEN-03: one transaction; detained students stay in their class. */
  @Post('rollover')
  @RequirePermission('academics.manage')
  @TxTimeout(120_000)
  @ApiZodBody(zRollover)
  rolloverRun(@CurrentPrincipal() p: Principal, @ZBody(zRollover) body: z.infer<typeof zRollover>) {
    return this.rollover.run(p, body);
  }
}
