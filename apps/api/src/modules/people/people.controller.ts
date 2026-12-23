import { Controller, Delete, Get, Header, HttpCode, Param, Patch, Post, Put, Query, StreamableFile, UploadedFile, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiConsumes, ApiTags } from '@nestjs/swagger';
import { type AdmitInput, type GuardianInput, zAdmit, zBankDetails, zEnrolmentChange, zGuardianInput, zLeave, zStaffInput, zStaffUpdate, zStudentQuery, zStudentUpdate, zUdise } from '@smartschool/contracts';
import { z } from 'zod';
import { RequirePermission } from '../../common/auth/access.decorators';
import { CurrentPrincipal } from '../../common/auth/principal.decorator';
import type { Principal } from '../../common/context/request-context';
import { Db } from '../../common/db/db.service';
import { Id } from '../../common/validation/uuid.pipe';
import { ApiZodBody, ZBody, ZQuery } from '../../common/validation/zod';
import { DocumentsService, MAX_FILE_BYTES } from './documents.service';
import { StudentLoginService } from './student-login.service';

const zStudentLogin = z.object({ mobile: z.string().trim().min(10).max(16).optional(), password: z.string().min(8).max(100).optional() });
import { StaffService } from './staff.service';
import { StudentsService } from './students.service';
import { UdiseService } from './udise.service';

@ApiTags('students')
@Controller('students')
export class StudentsController {
  constructor(private readonly svc: StudentsService, private readonly docs: DocumentsService, private readonly login: StudentLoginService, private readonly udiseSvc: UdiseService) {}

  @Get(':id/login')
  @RequirePermission('students.view')
  loginStatus(@CurrentPrincipal() p: Principal, @Param('id', Id) id: string) {
    return this.login.status(p, id);
  }

  @Post(':id/login')
  @RequirePermission('students.manage')
  @ApiZodBody(zStudentLogin)
  createLogin(@CurrentPrincipal() p: Principal, @Param('id', Id) id: string, @ZBody(zStudentLogin) body: z.infer<typeof zStudentLogin>) {
    return this.login.create(p, id, body);
  }

  @Delete(':id/login')
  @RequirePermission('students.manage')
  @HttpCode(200)
  removeLogin(@CurrentPrincipal() p: Principal, @Param('id', Id) id: string) {
    return this.login.remove(p, id);
  }

  @Get()
  @RequirePermission('students.view')
  list(@CurrentPrincipal() p: Principal, @ZQuery(zStudentQuery) q: z.infer<typeof zStudentQuery>) {
    return this.svc.list(p, q);
  }

  @Post()
  @RequirePermission('students.manage')
  @ApiZodBody(zAdmit)
  admit(@CurrentPrincipal() p: Principal, @ZBody(zAdmit) body: AdmitInput) {
    return this.svc.admit(p, body);
  }

  @Post('invite-parents')
  @RequirePermission('students.manage')
  @HttpCode(200)
  inviteParents(@CurrentPrincipal() p: Principal) {
    return this.svc.inviteParents(p);
  }

  @Get('missing-data')
  @RequirePermission('students.manage')
  missing(@CurrentPrincipal() p: Principal) {
    return this.svc.missingData(p);
  }

  @Get('missing-data/xlsx')
  @RequirePermission('students.manage')
  @Header('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
  async missingXlsx(@CurrentPrincipal() p: Principal) {
    return new StreamableFile(await this.svc.missingDataXlsx(p), { disposition: 'attachment; filename="missing-data.xlsx"' });
  }

  /** FR-RPT-02 UDISE+: mandatory-field coverage and the SDMS-style Excel file. */
  @Get('udise')
  @RequirePermission('students.manage')
  udise(@CurrentPrincipal() p: Principal, @Query('classId') classId?: string) {
    return this.udiseSvc.coverage(p, classId && /^[0-9a-f-]{36}$/i.test(classId) ? classId : undefined);
  }

  @Get('udise/xlsx')
  @RequirePermission('students.manage')
  @Header('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
  async udiseXlsx(@CurrentPrincipal() p: Principal, @Query('classId') classId?: string) {
    return new StreamableFile(await this.udiseSvc.xlsx(p, classId && /^[0-9a-f-]{36}$/i.test(classId) ? classId : undefined), { disposition: 'attachment; filename="udise-students.xlsx"' });
  }

  @Put(':id/udise')
  @RequirePermission('students.manage')
  @ApiZodBody(zUdise)
  setUdise(@CurrentPrincipal() p: Principal, @Param('id', Id) id: string, @ZBody(zUdise) body: z.infer<typeof zUdise>) {
    return this.udiseSvc.update(p, id, body);
  }

  @Get(':id')
  @RequirePermission('students.view')
  get(@CurrentPrincipal() p: Principal, @Param('id', Id) id: string) {
    return this.svc.get(p, id);
  }

  @Patch(':id')
  @RequirePermission('students.manage')
  @ApiZodBody(zStudentUpdate)
  update(@CurrentPrincipal() p: Principal, @Param('id', Id) id: string, @ZBody(zStudentUpdate) body: z.infer<typeof zStudentUpdate>) {
    return this.svc.update(p, id, body);
  }

  @Post(':id/leave')
  @RequirePermission('students.manage')
  @HttpCode(200)
  leave(@CurrentPrincipal() p: Principal, @Param('id', Id) id: string, @ZBody(zLeave) body: z.infer<typeof zLeave>) {
    return this.svc.markLeft(p, id, body);
  }

  @Put(':id/section')
  @RequirePermission('students.manage')
  section(@CurrentPrincipal() p: Principal, @Param('id', Id) id: string, @ZBody(zEnrolmentChange) body: z.infer<typeof zEnrolmentChange>) {
    return this.svc.changeSection(p, id, body);
  }

  @Post(':id/guardians')
  @RequirePermission('students.manage')
  addGuardian(@CurrentPrincipal() p: Principal, @Param('id', Id) id: string, @ZBody(zGuardianInput) body: GuardianInput) {
    return this.svc.addGuardian(p, id, body);
  }

  @Delete(':id/guardians/:linkId')
  @RequirePermission('students.manage')
  @HttpCode(204)
  removeGuardian(@CurrentPrincipal() p: Principal, @Param('id', Id) id: string, @Param('linkId', Id) linkId: string) {
    return this.svc.removeGuardian(p, id, linkId);
  }

  @Get(':id/documents')
  @RequirePermission('students.view')
  documents(@CurrentPrincipal() p: Principal, @Param('id', Id) id: string) {
    return this.docs.list(p, id);
  }

  @Post(':id/documents')
  @RequirePermission('students.manage')
  @ApiConsumes('multipart/form-data')
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: MAX_FILE_BYTES + 1, files: 1 } }))
  upload(@CurrentPrincipal() p: Principal, @Param('id', Id) id: string, @Query('type') type: string, @UploadedFile() file?: { buffer: Buffer; originalname: string }) {
    return this.docs.upload(p, id, type, file);
  }

  @Get(':id/documents/:docId/url')
  @RequirePermission('students.view')
  documentUrl(@CurrentPrincipal() p: Principal, @Param('id', Id) id: string, @Param('docId', Id) docId: string) {
    return this.docs.url(p, id, docId);
  }

  @Get(':id/photo')
  @RequirePermission('students.view')
  photo(@CurrentPrincipal() p: Principal, @Param('id', Id) id: string) {
    return this.docs.photoUrl(p, id);
  }

  @Delete(':id/documents/:docId')
  @RequirePermission('students.manage')
  @HttpCode(204)
  removeDocument(@CurrentPrincipal() p: Principal, @Param('id', Id) id: string, @Param('docId', Id) docId: string) {
    return this.docs.remove(p, id, docId);
  }
}

const zStaffQuery = z.object({ q: z.string().max(80).optional(), status: z.enum(['active', 'left', 'all']).default('active') });

@ApiTags('staff')
@Controller('staff')
export class StaffController {
  constructor(private readonly svc: StaffService, private readonly db: Db) {}

  @Get()
  @RequirePermission('staff.view')
  list(@CurrentPrincipal() p: Principal, @ZQuery(zStaffQuery) q: z.infer<typeof zStaffQuery>) {
    return this.svc.list(p, q);
  }

  @Post()
  @RequirePermission('staff.manage')
  @ApiZodBody(zStaffInput)
  create(@CurrentPrincipal() p: Principal, @ZBody(zStaffInput) body: z.infer<typeof zStaffInput>) {
    return this.svc.create(p, body);
  }

  @Get(':id')
  @RequirePermission('staff.view')
  get(@CurrentPrincipal() p: Principal, @Param('id', Id) id: string) {
    return this.svc.get(p, id);
  }

  @Patch(':id')
  @RequirePermission('staff.manage')
  update(@CurrentPrincipal() p: Principal, @Param('id', Id) id: string, @ZBody(zStaffUpdate) body: z.infer<typeof zStaffUpdate>) {
    return this.svc.update(p, id, body);
  }

  @Put(':id/bank')
  @RequirePermission('staff.manage')
  bank(@CurrentPrincipal() p: Principal, @Param('id', Id) id: string, @ZBody(zBankDetails) body: z.infer<typeof zBankDetails>) {
    return this.svc.setBank(p, id, body);
  }

  @Post(':id/invite')
  @RequirePermission('staff.manage')
  @HttpCode(200)
  invite(@CurrentPrincipal() p: Principal, @Param('id', Id) id: string) {
    return this.svc.sendInvite(this.db.tx, p, id);
  }

  @Post(':id/leave')
  @RequirePermission('staff.manage')
  @HttpCode(200)
  leave(@CurrentPrincipal() p: Principal, @Param('id', Id) id: string) {
    return this.svc.markLeft(p, id);
  }
}
