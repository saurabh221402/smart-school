import { Controller, Delete, Get, HttpCode, Param, Patch, Post, Put } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import { RequirePermission } from '../../common/auth/access.decorators';
import { CurrentPrincipal } from '../../common/auth/principal.decorator';
import type { Principal } from '../../common/context/request-context';
import { ApiZodBody, ZBody, ZQuery } from '../../common/validation/zod';
import { zAcademicYearCreate, zBranchCreate, zBranchUpdate, zHolidayCreate, zHolidayQuery, zModuleToggle, zPaymentAccount } from './tenancy.schemas';
import { TenancyService } from './tenancy.service';

import { Id } from '../../common/validation/uuid.pipe';

@ApiTags('tenancy')
@Controller()
export class TenancyController {
  constructor(private readonly svc: TenancyService) {}

  /** Active membership context for the web shell: role, branches, permissions, modules. */
  @Get('context')
  @RequirePermission('dashboard.view')
  context(@CurrentPrincipal() p: Principal) {
    return this.svc.context(p);
  }

  @Get('branches')
  @RequirePermission('dashboard.view')
  branches(@CurrentPrincipal() p: Principal) {
    return this.svc.listBranches(p);
  }

  @Post('branches')
  @RequirePermission('org.settings.manage')
  @ApiZodBody(zBranchCreate)
  createBranch(@CurrentPrincipal() p: Principal, @ZBody(zBranchCreate) body: z.infer<typeof zBranchCreate>) {
    return this.svc.createBranch(p, body);
  }

  @Patch('branches/:id')
  @RequirePermission('branch.settings.manage')
  @ApiZodBody(zBranchUpdate)
  updateBranch(@CurrentPrincipal() p: Principal, @Param('id', Id) id: string, @ZBody(zBranchUpdate) body: z.infer<typeof zBranchUpdate>) {
    return this.svc.updateBranch(p, id, body);
  }

  @Put('branches/:id/payment-account')
  @RequirePermission('org.settings.manage')
  @ApiZodBody(zPaymentAccount)
  paymentAccount(@CurrentPrincipal() p: Principal, @Param('id', Id) id: string, @ZBody(zPaymentAccount) body: z.infer<typeof zPaymentAccount>) {
    return this.svc.setPaymentAccount(p, id, body);
  }

  @Post('branches/:id/archive')
  @RequirePermission('org.settings.manage')
  @HttpCode(200)
  archiveBranch(@CurrentPrincipal() p: Principal, @Param('id', Id) id: string) {
    return this.svc.archiveBranch(p, id);
  }

  @Get('academic-years')
  @RequirePermission('dashboard.view')
  years(@CurrentPrincipal() p: Principal) {
    return this.svc.listYears(p);
  }

  @Post('academic-years')
  @RequirePermission('academics.manage')
  @ApiZodBody(zAcademicYearCreate)
  createYear(@CurrentPrincipal() p: Principal, @ZBody(zAcademicYearCreate) body: z.infer<typeof zAcademicYearCreate>) {
    return this.svc.createYear(p, body);
  }

  @Post('academic-years/:id/set-current')
  @RequirePermission('academics.manage')
  @HttpCode(200)
  setCurrent(@CurrentPrincipal() p: Principal, @Param('id', Id) id: string) {
    return this.svc.setCurrentYear(p, id);
  }

  @Post('academic-years/:id/close')
  @RequirePermission('academics.manage')
  @HttpCode(200)
  closeYear(@CurrentPrincipal() p: Principal, @Param('id', Id) id: string) {
    return this.svc.closeYear(p, id);
  }

  @Get('holidays')
  @RequirePermission('dashboard.view')
  holidays(@CurrentPrincipal() p: Principal, @ZQuery(zHolidayQuery) q: z.infer<typeof zHolidayQuery>) {
    return this.svc.listHolidays(p, q.from, q.to);
  }

  @Post('holidays')
  @RequirePermission('academics.manage')
  @ApiZodBody(zHolidayCreate)
  createHoliday(@CurrentPrincipal() p: Principal, @ZBody(zHolidayCreate) body: z.infer<typeof zHolidayCreate>) {
    return this.svc.createHoliday(p, body);
  }

  @Delete('holidays/:id')
  @RequirePermission('academics.manage')
  @HttpCode(204)
  deleteHoliday(@CurrentPrincipal() p: Principal, @Param('id', Id) id: string) {
    return this.svc.deleteHoliday(p, id);
  }

  @Get('modules')
  @RequirePermission('branch.settings.manage')
  modules(@CurrentPrincipal() p: Principal) {
    return this.svc.listModules(p);
  }

  @Put('modules/:key')
  @RequirePermission('branch.settings.manage')
  @ApiZodBody(zModuleToggle)
  setModule(@CurrentPrincipal() p: Principal, @Param('key') key: string, @ZBody(zModuleToggle) body: z.infer<typeof zModuleToggle>) {
    return this.svc.setModule(p, key, body.enabled);
  }
}
