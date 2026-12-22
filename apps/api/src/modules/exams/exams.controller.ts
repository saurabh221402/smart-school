import { Controller, Get, Header, HttpCode, Param, Patch, Post, Put, Query, StreamableFile } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { zCoScholasticSave, zDateSheet, zId, zMarksSave, zPublish, zRemarksSave, zSchemeFromPreset, zSchemeUpdate } from '@smartschool/contracts';
import { z } from 'zod';
import { RequirePermission } from '../../common/auth/access.decorators';
import { CurrentPrincipal } from '../../common/auth/principal.decorator';
import type { Principal } from '../../common/context/request-context';
import { Id } from '../../common/validation/uuid.pipe';
import { ApiZodBody, ZBody, ZQuery } from '../../common/validation/zod';
import { ExamsService } from './exams.service';
import { ResultsService } from './results.service';

const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
const zClassQ = z.object({ classId: zId });
const zSheetQ = z.object({ examSubjectId: zId, sectionId: zId });
const zSectionQ = z.object({ sectionId: zId });
const zUnlock = z.object({ examSubjectId: zId, sectionId: zId, reason: z.string().trim().min(3).max(300) });

@ApiTags('exams')
@Controller('exams')
export class ExamsController {
  constructor(private readonly svc: ExamsService) {}

  @Get('presets') @RequirePermission('exams.configure')
  presets() { return this.svc.presets(); }

  @Get('schemes') @RequirePermission('results.view', 'A')
  schemes(@CurrentPrincipal() p: Principal) { return this.svc.schemes(p); }

  @Post('schemes') @RequirePermission('exams.configure') @ApiZodBody(zSchemeFromPreset)
  create(@CurrentPrincipal() p: Principal, @ZBody(zSchemeFromPreset) b: z.infer<typeof zSchemeFromPreset>) { return this.svc.createFromPreset(p, b); }

  @Patch('schemes/:id') @RequirePermission('exams.configure') @ApiZodBody(zSchemeUpdate)
  update(@CurrentPrincipal() p: Principal, @Param('id', Id) id: string, @ZBody(zSchemeUpdate) b: z.infer<typeof zSchemeUpdate>) { return this.svc.updateScheme(p, id, b); }

  @Get(':examId/date-sheet') @RequirePermission('results.view', 'A')
  dateSheet(@CurrentPrincipal() p: Principal, @Param('examId', Id) examId: string, @ZQuery(zClassQ) q: z.infer<typeof zClassQ>) { return this.svc.dateSheet(p, examId, q.classId); }

  @Put(':examId/date-sheet') @RequirePermission('exams.configure') @ApiZodBody(zDateSheet)
  saveDateSheet(@CurrentPrincipal() p: Principal, @Param('examId', Id) examId: string, @ZBody(zDateSheet) b: z.infer<typeof zDateSheet>) { return this.svc.saveDateSheet(p, examId, b); }

  @Post(':examId/date-sheet/publish') @RequirePermission('exams.configure') @HttpCode(200)
  publishSchedule(@CurrentPrincipal() p: Principal, @Param('examId', Id) examId: string) { return this.svc.publishSchedule(p, examId); }

  @Get(':examId/sheets') @RequirePermission('marks.enter')
  sheets(@CurrentPrincipal() p: Principal, @Param('examId', Id) examId: string) { return this.svc.sheets(p, examId); }

  @Get('marks') @RequirePermission('marks.enter')
  sheet(@CurrentPrincipal() p: Principal, @ZQuery(zSheetQ) q: z.infer<typeof zSheetQ>) { return this.svc.sheet(p, q.examSubjectId, q.sectionId); }

  @Put('marks') @RequirePermission('marks.enter') @ApiZodBody(zMarksSave)
  saveMarks(@CurrentPrincipal() p: Principal, @ZBody(zMarksSave) b: z.infer<typeof zMarksSave>) { return this.svc.saveSheet(p, b); }

  @Post('marks/unlock') @RequirePermission('exams.configure') @HttpCode(200) @ApiZodBody(zUnlock)
  unlock(@CurrentPrincipal() p: Principal, @ZBody(zUnlock) b: z.infer<typeof zUnlock>) { return this.svc.unlock(p, b.examSubjectId, b.sectionId, b.reason); }

  @Get('terms/:termId/holistic') @RequirePermission('marks.enter')
  holistic(@CurrentPrincipal() p: Principal, @Param('termId', Id) termId: string, @ZQuery(zSectionQ) q: z.infer<typeof zSectionQ>) { return this.svc.holistic(p, termId, q.sectionId); }

  @Put('terms/:termId/co-scholastic') @RequirePermission('marks.enter') @ApiZodBody(zCoScholasticSave)
  coScholastic(@CurrentPrincipal() p: Principal, @Param('termId', Id) termId: string, @ZBody(zCoScholasticSave) b: z.infer<typeof zCoScholasticSave>) { return this.svc.saveCoScholastic(p, termId, b); }

  @Put('terms/:termId/remarks') @RequirePermission('marks.enter') @ApiZodBody(zRemarksSave)
  remarks(@CurrentPrincipal() p: Principal, @Param('termId', Id) termId: string, @ZBody(zRemarksSave) b: z.infer<typeof zRemarksSave>) { return this.svc.saveRemarks(p, termId, b); }
}

@ApiTags('results')
@Controller('results')
export class ResultsController {
  constructor(private readonly svc: ResultsService) {}

  @Get('terms/:termId') @RequirePermission('exams.configure')
  overview(@CurrentPrincipal() p: Principal, @Param('termId', Id) termId: string) { return this.svc.overview(p, termId); }

  @Get('terms/:termId/sections/:sectionId/preview') @RequirePermission('results.view', 'A')
  preview(@CurrentPrincipal() p: Principal, @Param('termId', Id) termId: string, @Param('sectionId', Id) sectionId: string) { return this.svc.preview(p, termId, sectionId); }

  @Post('terms/:termId/sections/:sectionId/generate') @RequirePermission('exams.configure') @HttpCode(202)
  generate(@CurrentPrincipal() p: Principal, @Param('termId', Id) termId: string, @Param('sectionId', Id) sectionId: string) { return this.svc.generate(p, termId, sectionId); }

  @Get('runs/:runId') @RequirePermission('exams.configure')
  run(@CurrentPrincipal() p: Principal, @Param('runId', Id) runId: string) { return this.svc.run(p, runId); }

  @Post('terms/:termId/publish') @RequirePermission('results.publish') @HttpCode(200) @ApiZodBody(zPublish)
  publish(@CurrentPrincipal() p: Principal, @Param('termId', Id) termId: string, @ZBody(zPublish) b: z.infer<typeof zPublish>) { return this.svc.publish(p, termId, b); }

  @Post('terms/:termId/unpublish') @RequirePermission('results.publish') @HttpCode(200) @ApiZodBody(zClassQ)
  unpublish(@CurrentPrincipal() p: Principal, @Param('termId', Id) termId: string, @ZBody(zClassQ) b: z.infer<typeof zClassQ>) { return this.svc.unpublish(p, termId, b.classId); }

  @Get('terms/:termId/analysis') @RequirePermission('results.view', 'A')
  analysis(@CurrentPrincipal() p: Principal, @Param('termId', Id) termId: string, @ZQuery(zClassQ) q: z.infer<typeof zClassQ>) { return this.svc.analysis(p, termId, q.classId); }

  @Get('terms/:termId/analysis/xlsx') @RequirePermission('reports.view') @Header('Content-Type', XLSX)
  async analysisXlsx(@CurrentPrincipal() p: Principal, @Param('termId', Id) termId: string, @ZQuery(zClassQ) q: z.infer<typeof zClassQ>) {
    return new StreamableFile(await this.svc.analysisXlsx(p, termId, q.classId), { disposition: 'attachment; filename="results.xlsx"' });
  }

  @Get('students/:studentId') @RequirePermission('results.view')
  student(@CurrentPrincipal() p: Principal, @Param('studentId', Id) studentId: string) { return this.svc.student(p, studentId); }

  @Get('report-cards/:id/url') @RequirePermission('results.view')
  url(@CurrentPrincipal() p: Principal, @Param('id', Id) id: string) { return this.svc.reportCardUrl(p, id); }
}
