import { Controller, Get, HttpCode, Param, Post, Query } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { zId } from '@smartschool/contracts';
import { z } from 'zod';
import { PlatformOnly, RequirePermission, UserScoped } from '../../common/auth/access.decorators';
import { CurrentPrincipal, CurrentUser } from '../../common/auth/principal.decorator';
import type { AuthUser, Principal } from '../../common/context/request-context';
import { AppError } from '../../common/errors/app-error';
import { Id } from '../../common/validation/uuid.pipe';
import { ApiZodBody, ZBody } from '../../common/validation/zod';
import { ComplianceService } from './compliance.service';

const zImpersonate = z.object({ userId: zId, reason: z.string().trim().min(10).max(300) });
const zNotify = z.object({ organizationIds: z.array(zId).min(1).max(1000), summary: z.string().trim().min(20).max(600) });

@ApiTags('exports')
@Controller()
export class ComplianceController {
  constructor(private readonly svc: ComplianceService) {}

  @Post('exports') @RequirePermission('org.settings.manage') @HttpCode(202)
  request(@CurrentPrincipal() p: Principal) { return this.svc.requestExport(p); }

  @Get('exports') @RequirePermission('org.settings.manage')
  list(@CurrentPrincipal() p: Principal) { return this.svc.exports(p); }

  @Get('exports/:id/url') @RequirePermission('org.settings.manage')
  url(@CurrentPrincipal() p: Principal, @Param('id', Id) id: string) { return this.svc.exportUrl(p, id); }

  @Get('me/data') @UserScoped()
  myData(@CurrentUser() u: AuthUser) {
    if (u.impersonatorId) throw new AppError('FORBIDDEN', { reason: 'impersonation' });
    return this.svc.myData(u);
  }
}

@ApiTags('platform')
@Controller('platform')
export class PlatformComplianceController {
  constructor(private readonly svc: ComplianceService) {}

  @Get('organizations/:id/members') @PlatformOnly('platform.orgs.view')
  members(@Param('id', Id) id: string) { return this.svc.members(id); }

  @Post('impersonate') @PlatformOnly('platform.impersonate') @HttpCode(200) @ApiZodBody(zImpersonate)
  impersonate(@CurrentUser() u: AuthUser, @ZBody(zImpersonate) b: z.infer<typeof zImpersonate>) {
    if (u.impersonatorId) throw new AppError('FORBIDDEN');
    return this.svc.impersonate(u, b.userId, b.reason);
  }

  @Get('breach/impact') @PlatformOnly('platform.orgs.view')
  impact(@Query('organizationIds') ids?: string) {
    const list = (ids ?? '').split(',').map((s) => s.trim()).filter((s) => /^[0-9a-f-]{36}$/i.test(s));
    return this.svc.breachImpact(list);
  }

  @Post('breach/notify') @PlatformOnly('platform.orgs.manage') @HttpCode(200) @ApiZodBody(zNotify)
  notify(@CurrentUser() u: AuthUser, @ZBody(zNotify) b: z.infer<typeof zNotify>) { return this.svc.breachNotify(u, b.organizationIds, b.summary); }
}
