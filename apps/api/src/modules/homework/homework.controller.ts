import { Body, Controller, Delete, Get, HttpCode, Param, Patch, Post, Query, UploadedFiles, UseInterceptors } from '@nestjs/common';
import { FilesInterceptor } from '@nestjs/platform-express';
import { ApiTags } from '@nestjs/swagger';
import { zSubmissionCheck } from '@smartschool/contracts';
import type { z } from 'zod';
import { RequirePermission } from '../../common/auth/access.decorators';
import { CurrentPrincipal } from '../../common/auth/principal.decorator';
import type { Principal } from '../../common/context/request-context';
import { MAX_UPLOAD_BYTES, type UploadedFile } from '../../common/files/uploads';
import { Id } from '../../common/validation/uuid.pipe';
import { ApiZodBody, ZBody } from '../../common/validation/zod';
import { HomeworkService } from './homework.service';

const files = () => UseInterceptors(FilesInterceptor('files', 5, { limits: { fileSize: MAX_UPLOAD_BYTES + 1, files: 5 } }));

@ApiTags('homework')
@Controller('homework')
export class HomeworkController {
  constructor(private readonly svc: HomeworkService) {}

  /** Multipart: fields per zHomework plus up to 5 `files` (PDF/JPEG/PNG, 10 MB each). */
  @Post() @RequirePermission('homework.manage') @files()
  create(@CurrentPrincipal() p: Principal, @Body() fields: Record<string, unknown>, @UploadedFiles() f?: UploadedFile[]) { return this.svc.create(p, fields ?? {}, f); }

  @Get('options') @RequirePermission('homework.manage')
  options(@CurrentPrincipal() p: Principal) { return this.svc.options(p); }

  @Get() @RequirePermission('homework.view', 'A')
  list(@CurrentPrincipal() p: Principal, @Query('sectionId') sectionId?: string) { return this.svc.list(p, sectionId && /^[0-9a-f-]{36}$/i.test(sectionId) ? sectionId : undefined); }

  @Delete(':id') @RequirePermission('homework.manage') @HttpCode(200)
  archive(@CurrentPrincipal() p: Principal, @Param('id', Id) id: string) { return this.svc.archive(p, id); }

  @Get(':id/files') @RequirePermission('homework.view')
  files(@CurrentPrincipal() p: Principal, @Param('id', Id) id: string) { return this.svc.fileUrls(p, 'homework', id); }

  @Get('students/:studentId') @RequirePermission('homework.view')
  forStudent(@CurrentPrincipal() p: Principal, @Param('studentId', Id) id: string) { return this.svc.forStudent(p, id); }

  /** Multipart: optional `note` plus up to 5 `files`. */
  @Post(':id/submissions/:studentId') @RequirePermission('homework.submit') @files()
  submit(@CurrentPrincipal() p: Principal, @Param('id', Id) id: string, @Param('studentId', Id) studentId: string, @Body() body: { note?: string }, @UploadedFiles() f?: UploadedFile[]) {
    return this.svc.submit(p, id, studentId, typeof body?.note === 'string' ? body.note : undefined, f);
  }

  @Get(':id/submissions') @RequirePermission('homework.manage')
  submissions(@CurrentPrincipal() p: Principal, @Param('id', Id) id: string) { return this.svc.submissions(p, id); }

  @Patch('submissions/:id') @RequirePermission('homework.manage') @ApiZodBody(zSubmissionCheck)
  check(@CurrentPrincipal() p: Principal, @Param('id', Id) id: string, @ZBody(zSubmissionCheck) b: z.infer<typeof zSubmissionCheck>) { return this.svc.check(p, id, b); }

  @Get('submissions/:id/files') @RequirePermission('homework.view')
  submissionFiles(@CurrentPrincipal() p: Principal, @Param('id', Id) id: string) { return this.svc.fileUrls(p, 'submission', id); }
}
