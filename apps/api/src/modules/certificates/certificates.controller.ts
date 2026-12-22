import { Controller, Get, Param, Post, Query } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { zCertificateIssue } from '@smartschool/contracts';
import type { z } from 'zod';
import { Public, RequirePermission } from '../../common/auth/access.decorators';
import { CurrentPrincipal } from '../../common/auth/principal.decorator';
import type { Principal } from '../../common/context/request-context';
import { Id } from '../../common/validation/uuid.pipe';
import { ApiZodBody, ZBody } from '../../common/validation/zod';
import { CertificatesService } from './certificates.service';

@ApiTags('certificates')
@Controller('certificates')
export class CertificatesController {
  constructor(private readonly svc: CertificatesService) {}

  @Post()
  @RequirePermission('certificates.issue')
  @ApiZodBody(zCertificateIssue)
  issue(@CurrentPrincipal() p: Principal, @ZBody(zCertificateIssue) body: z.infer<typeof zCertificateIssue>) {
    return this.svc.issue(p, body);
  }

  @Get()
  @RequirePermission('certificates.issue')
  list(@CurrentPrincipal() p: Principal, @Query('studentId') studentId?: string) {
    return this.svc.list(p, studentId && /^[0-9a-f-]{36}$/i.test(studentId) ? studentId : undefined);
  }

  @Get('verify/:token')
  @Public()
  verify(@Param('token') token: string) {
    return this.svc.verify(token);
  }

  @Get(':id')
  @RequirePermission('students.view')
  get(@CurrentPrincipal() p: Principal, @Param('id', Id) id: string) {
    return this.svc.get(p, id);
  }
}
