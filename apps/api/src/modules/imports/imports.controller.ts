import { Controller, Get, Header, HttpCode, Param, Post, Query, StreamableFile, UploadedFile, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiConsumes, ApiTags } from '@nestjs/swagger';
import { RequirePermission } from '../../common/auth/access.decorators';
import { CurrentPrincipal } from '../../common/auth/principal.decorator';
import type { Principal } from '../../common/context/request-context';
import { TxTimeout } from '../../common/db/tenant-transaction.interceptor';
import { AppError } from '../../common/errors/app-error';
import { Id } from '../../common/validation/uuid.pipe';
import { STAFF_COLUMNS, STUDENT_COLUMNS } from './columns';
import { ImportsService } from './imports.service';
import { buildTemplate } from './spreadsheet';

const kindOf = (k: string) => {
  if (k !== 'students' && k !== 'staff') throw new AppError('NOT_FOUND');
  return k;
};
const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

/** FR-ONB-03 Excel/CSV import: template → validate → confirm → undo (24 h). */
@ApiTags('imports')
@Controller('imports')
export class ImportsController {
  constructor(private readonly svc: ImportsService) {}

  @Get('templates/:kind')
  @RequirePermission('students.manage')
  @Header('Content-Type', XLSX)
  async template(@Param('kind') kind: string) {
    const k = kindOf(kind);
    const buf = await buildTemplate(k === 'students' ? STUDENT_COLUMNS : STAFF_COLUMNS, k === 'students' ? 'Students' : 'Staff');
    return new StreamableFile(buf, { disposition: `attachment; filename="smartschool-${k}-template.xlsx"` });
  }

  @Get()
  @RequirePermission('students.manage')
  list(@CurrentPrincipal() p: Principal) {
    return this.svc.list(p);
  }

  @Post()
  @RequirePermission('students.manage')
  @ApiConsumes('multipart/form-data')
  @TxTimeout(60_000)
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 5 * 1024 * 1024, files: 1 } }))
  validate(@CurrentPrincipal() p: Principal, @Query('kind') kind: string, @UploadedFile() file?: { buffer: Buffer; originalname: string }) {
    const k = kindOf(kind);
    if (k === 'staff' && !p.permissions.has('staff.manage')) throw new AppError('FORBIDDEN');
    return this.svc.validate(p, k, file);
  }

  @Get(':id')
  @RequirePermission('students.manage')
  get(@CurrentPrincipal() p: Principal, @Param('id', Id) id: string) {
    return this.svc.get(p, id);
  }

  @Post(':id/confirm')
  @RequirePermission('students.manage')
  @HttpCode(200)
  @TxTimeout(180_000)
  confirm(@CurrentPrincipal() p: Principal, @Param('id', Id) id: string) {
    return this.svc.confirm(p, id);
  }

  @Post(':id/undo')
  @RequirePermission('students.manage')
  @HttpCode(200)
  @TxTimeout(120_000)
  undo(@CurrentPrincipal() p: Principal, @Param('id', Id) id: string) {
    return this.svc.undo(p, id);
  }
}
